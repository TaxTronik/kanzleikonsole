'use server';

import { z } from 'zod';
import { revalidatePath } from 'next/cache';
import { withTenantContext, type TxClient } from '@taxtronik/db';
import { prismaBytes } from '@/server/db/prisma-bytes';
import { toActionError, assertClientAccessTx } from '@/server/auth/rbac';
import {
  staffAction,
  withStaffModule,
  ActionError,
  type ActionResult as BaseActionResult,
  type StaffCtx,
} from '@/server/actions/staff-action';
import { runJournaledUpload, uploadFailureCause } from '@/server/documents/journaled-upload';
import { assertDocumentReleaseTx } from '@/server/gwg/document-release';
import { readUploadFile } from '@/server/documents/upload-file';
import { audit } from '@/server/actions/audit';
import { assertFormRevision } from '@/server/actions/form-revision';
import { taxFilingState } from '@/server/actions/record-states';
import { PORTAL_ABRUF_SELECT, portalAbruf } from '@/server/documents/delivery-readiness';
import { betragOptional } from '@/server/actions/betrag-schema';
import { NOTICE_KINDS } from '@/lib/domain-labels';

const withTaxNoticesStaff = withStaffModule('taxNotices');

export interface ActionResult extends BaseActionResult {
  id?: string;
  /** Erfolg mit Folge für das Portal, den die Kanzlei kennen muss. */
  hinweis?: string;
}

/** Spaltengrenze DECIMAL(12,2). */
const MAX_SPALTE = 9_999_999_999.99;
const betrag = (bezeichnung: string) =>
  betragOptional({ min: -MAX_SPALTE, max: MAX_SPALTE, bezeichnung });

const SaveSchema = z.object({
  filingId: z.string().uuid().nullable(),
  /** Stand, aus dem die Vorbelegung einer bestehenden Erklärung stammt. */
  expectedRevision: z.string().optional(),
  clientId: z.string().uuid(),
  kind: z.enum(NOTICE_KINDS),
  period: z.string().min(4).max(20),
  filingDate: z.iso.date('Bitte ein gültiges Abgabedatum angeben.').nullable(),
  // Beträge liest der Server wie das Eingabefeld; Unlesbares wird mit dem
  // Feldnamen abgewiesen, nicht als leer gespeichert.
  expectedAssessed: betrag('Festgesetzte Steuer (Soll)'),
  expectedPrepaid: betrag('Bisherige VZ'),
  expectedRefund: betrag('Erwartete Erstattung'),
  expectedPay: betrag('Erwartete Nachzahlung'),
  clientNote: z.string().max(5000).nullable(),
  internalNote: z.string().max(5000).nullable(),
});

/** Metadaten der Berechnungs-PDF (vom File, F-09). */
const FilingPdfMetaSchema = z.object({
  fileName: z.string().min(1).max(200),
  mimeType: z.string().min(1).max(100),
});

type SaveInput = z.infer<typeof SaveSchema>;

/**
 * Gemeinsame Vor- und Nachprüfung (K-06 / DOC-UPLOAD-JOURNAL-001): Zugriff,
 * Mandantenbindung und Stand einer bestehenden Erklärung und freier Zeitraum
 * werden vor dem irreversiblen Object-Lock-Write und erneut in der
 * Commit-Transaktion geprüft. Die Sperre hält den verglichenen Stand bis zum
 * Speichern.
 */
async function checkTaxFilingTx(
  tx: TxClient,
  session: StaffCtx['session'],
  tenantId: string,
  data: SaveInput,
): Promise<void> {
  await assertClientAccessTx(tx, session, data.clientId);
  if (data.filingId) {
    await tx.$queryRaw`SELECT id FROM tax_filing WHERE id = ${data.filingId}::uuid FOR NO KEY UPDATE`;
    const before = await tx.taxFiling.findUnique({ where: { id: data.filingId } });
    if (before?.clientId !== data.clientId) throw new ActionError('Erklärung nicht gefunden.');
    assertFormRevision(
      data.expectedRevision,
      taxFilingState(before),
      'Die Angaben der Steuererklärung',
    );
    return;
  }
  const existing = await tx.taxFiling.findUnique({
    where: {
      tenantId_clientId_kind_period: {
        tenantId,
        clientId: data.clientId,
        kind: data.kind,
        period: data.period,
      },
    },
    select: { id: true },
  });
  if (existing) throw new ActionError('Es gibt bereits eine Erklärung für diesen Zeitraum.');
}

/**
 * F-09: Die optionale Berechnungs-PDF kommt als `File` in `upload`
 * (FormData-Feld `pdf`), nicht als base64-String im Action-Body.
 */
export async function saveTaxFilingAction(
  input: z.input<typeof SaveSchema>,
  upload?: FormData | null,
): Promise<ActionResult> {
  return staffAction({
    guard: { module: 'taxNotices' },
    run: async ({ tenantId, staffId, ctx, session }) => {
      const parsed = SaveSchema.safeParse(input);
      if (!parsed.success)
        return { ok: false, error: parsed.error.issues[0]?.message ?? 'Validierungsfehler.' };
      const data = parsed.data;

      let pdf: z.infer<typeof FilingPdfMetaSchema> | null = null;
      let fileData: Buffer | null = null;
      if (upload?.get('pdf') != null) {
        const read = await readUploadFile(upload, 'pdf', 'taxFilingPdf', {
          tooLarge: 'PDF zu groß',
        });
        if (!read.ok) return { ok: false, error: read.error };
        const meta = FilingPdfMetaSchema.safeParse({
          fileName: read.fileName,
          mimeType: read.mimeType || 'application/pdf',
        });
        if (!meta.success)
          return { ok: false, error: 'Dateiname oder Dateityp der PDF ist ungültig.' };
        pdf = meta.data;
        fileData = read.bytes;
      }

      const saveFilingTx = async (tx: TxClient, documentId?: string): Promise<string> => {
        const baseData = {
          kind: data.kind,
          period: data.period,
          filingDate: data.filingDate ? new Date(data.filingDate) : null,
          expectedAssessed: data.expectedAssessed,
          expectedPrepaid: data.expectedPrepaid,
          expectedRefund: data.expectedRefund,
          expectedPay: data.expectedPay,
          clientNote: data.clientNote?.trim() || null,
          internalNote: data.internalNote?.trim() || null,
        };

        if (data.filingId) {
          const before = await tx.taxFiling.findUnique({ where: { id: data.filingId } });
          // Mandantenbindung: assertClientAccessTx (oben) autorisiert die
          // MITGESENDETE data.clientId, das Update greift aber allein über
          // data.filingId. Ohne diesen Abgleich könnte ein Mitarbeiter mit
          // Zugriff auf Mandant A per bekannter filingId die Erklärung eines
          // anderen, ihm ebenfalls zugänglichen Mandanten B überschreiben; das hält
          // die Datenbank nicht auf. Vgl. shareTaxFilingAction, die genau so bindet.
          if (before?.clientId !== data.clientId)
            throw new ActionError('Erklärung nicht gefunden.');
          // Steuerart und Zeitraum benennen die Erklärung (eindeutiger Schlüssel,
          // Zuordnung des Bescheids) und bleiben beim Bearbeiten, wie sie sind.
          const after = { ...baseData, kind: before.kind, period: before.period };
          await tx.taxFiling.update({
            where: { id: data.filingId },
            data: { ...after, ...(documentId ? { documentId } : {}) },
          });
          await audit(tx, ctx, {
            action: 'tax_filing.update',
            resourceType: 'tax_filing',
            resourceId: data.filingId,
            before,
            after,
          });
          return data.filingId;
        }

        // Auf vorhandene Erklärung für (client, kind, period) prüfen
        const existing = await tx.taxFiling.findUnique({
          where: {
            tenantId_clientId_kind_period: {
              tenantId,
              clientId: data.clientId,
              kind: data.kind,
              period: data.period,
            },
          },
        });
        if (existing) {
          throw new ActionError('Es gibt bereits eine Erklärung für diesen Zeitraum.');
        }

        const created = await tx.taxFiling.create({
          data: {
            tenantId,
            clientId: data.clientId,
            ...baseData,
            documentId: documentId ?? null,
            createdByStaff: staffId,
          },
        });
        await audit(tx, ctx, {
          action: 'tax_filing.create',
          resourceType: 'tax_filing',
          resourceId: created.id,
          after: { ...baseData, clientId: data.clientId },
        });
        return created.id;
      };

      let resultId: string;
      if (pdf && fileData) {
        const pdfBytes = fileData;
        const { result } = await runJournaledUpload({
          context: ctx,
          source: 'staff.tax_filing.pdf',
          check: async (tx) => {
            await checkTaxFilingTx(tx, session, tenantId, data);
            // GWG-ACTIVATION-GATE-001: nur das PDF ist ein Dokument.
            await assertDocumentReleaseTx(tx, {
              clientId: data.clientId,
              classification: 'GOBD_TAX',
            });
          },
          readBytes: async () => pdfBytes,
          storage: () => ({ tier: 'GOBD', classification: 'GOBD_TAX' }),
          commitTx: async (tx, { commit: committed }) => {
            const doc = await tx.document.create({
              data: {
                tenantId,
                clientId: data.clientId,
                title: pdf.fileName,
                classification: 'GOBD_TAX',
                mimeType: committed.detectedMime ?? pdf.mimeType,
                retentionUntil: committed.retentionUntil,
              },
            });
            await tx.documentVersion.create({
              data: {
                documentId: doc.id,
                versionNo: 1,
                storageBucket: committed.targetBucket,
                storageKey: committed.targetKey,
                storageVersionId: committed.storageVersionId,
                sha256: prismaBytes(committed.sha256),
                sizeBytes: committed.sizeBytes,
                immutable: committed.immutable,
                scanStatus: 'CLEAN',
                scanCompletedAt: new Date(),
                mimeType: committed.detectedMime ?? pdf.mimeType,
                createdById: staffId,
              },
            });
            return saveFilingTx(tx, doc.id);
          },
        });
        resultId = result;
      } else {
        resultId = await withTenantContext(ctx, async (tx) => {
          await checkTaxFilingTx(tx, session, tenantId, data);
          return saveFilingTx(tx);
        });
      }

      revalidatePath(`/staff/clients/${data.clientId}/notices`);
      return { id: resultId };
    },
    // Nach dem Object-Write bleibt die Speicherabsicht offen; der Cleanup-Worker
    // räumt das Objekt nach der Sicherheitsfrist versionsgenau auf.
    onError: (e) => toActionError(uploadFailureCause(e)),
  });
}

/**
 * DOC-PORTAL-SHARING-001: Freigegeben wird nur die Erklärung. Ihr PDF braucht
 * die eigene Dokumentfreigabe; bis dahin zeigt das Portal keinen Link.
 */
async function hinweisZumPdfTx(
  tx: TxClient,
  documentId: string | null,
  clientId: string,
): Promise<string | undefined> {
  if (!documentId) return undefined;
  const document = await tx.document.findUnique({
    where: { id: documentId },
    select: PORTAL_ABRUF_SELECT,
  });
  const stand = document ? portalAbruf(document, clientId) : 'gesperrt';
  if (stand === 'abrufbar') return undefined;
  return stand === 'nicht_freigegeben'
    ? 'Die Erklärung ist im Portal sichtbar. Das Berechnungs-PDF ist noch nicht freigegeben und erscheint dort nicht. Freigeben können Sie es unter „Dokumente“.'
    : 'Die Erklärung ist im Portal sichtbar. Das Berechnungs-PDF ist gelöscht, gesperrt oder noch in Prüfung und erscheint dort nicht.';
}

const ShareSchema = z.object({
  filingId: z.string().uuid(),
  clientId: z.string().uuid(),
  share: z.boolean(),
});

export async function shareTaxFilingAction(
  input: z.infer<typeof ShareSchema>,
): Promise<ActionResult> {
  const parsed = ShareSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: 'Validierungsfehler.' };
  const { filingId, clientId, share } = parsed.data;

  return withTaxNoticesStaff(
    async (tx, { staffId, session, ctx }) => {
      await tx.$queryRaw`SELECT id FROM tax_filing WHERE id = ${filingId}::uuid FOR NO KEY UPDATE`;
      const filing = await tx.taxFiling.findUnique({ where: { id: filingId } });
      if (filing?.clientId !== clientId) throw new ActionError('Erklärung nicht gefunden.');
      await assertClientAccessTx(tx, session, filing.clientId);

      // Der gleiche Stand schreibt nichts: „Freigegeben am“ nennt die erste Freigabe.
      if (filing.sharedWithClient !== share) {
        await tx.taxFiling.update({
          where: { id: filingId },
          data: share
            ? { sharedWithClient: true, sharedAt: new Date(), sharedBy: staffId }
            : { sharedWithClient: false },
        });
        await audit(tx, ctx, {
          action: share ? 'tax_filing.share' : 'tax_filing.unshare',
          resourceType: 'tax_filing',
          resourceId: filingId,
          after: { kind: filing.kind, period: filing.period },
        });
      }

      const hinweis = share ? await hinweisZumPdfTx(tx, filing.documentId, clientId) : undefined;
      return hinweis ? { hinweis } : undefined;
    },
    { revalidate: [`/staff/clients/${clientId}/notices`, '/portal/dashboard', '/portal/steuer'] },
  );
}

export async function deleteTaxFilingAction(input: {
  filingId: string;
  clientId: string;
}): Promise<ActionResult> {
  const parsed = z
    .object({ filingId: z.string().uuid(), clientId: z.string().uuid() })
    .safeParse(input);
  if (!parsed.success) return { ok: false, error: 'Validierungsfehler.' };

  return withTaxNoticesStaff(
    async (tx, { session, ctx }) => {
      const filing = await tx.taxFiling.findUnique({ where: { id: parsed.data.filingId } });
      if (!filing) throw new ActionError('Erklärung nicht gefunden.');
      await assertClientAccessTx(tx, session, filing.clientId);
      await tx.taxFiling.delete({ where: { id: parsed.data.filingId } });
      await audit(tx, ctx, {
        action: 'tax_filing.delete',
        resourceType: 'tax_filing',
        resourceId: parsed.data.filingId,
        before: { kind: filing.kind, period: filing.period },
      });
    },
    { revalidate: `/staff/clients/${parsed.data.clientId}/notices` },
  );
}
