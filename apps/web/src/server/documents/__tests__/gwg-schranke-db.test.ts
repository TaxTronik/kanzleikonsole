// Fachkatalog: GWG-ACTIVATION-GATE-001
// Fachkatalog: DOC-UPLOAD-JOURNAL-001
//
// Mandant ohne gültige GwG-Prüfung: Die Datenbank weist neue Dokumente ab. Jeder Einstieg der
// Kanzlei meldet das vor Virenscan, Journal und Object Store und nennt die GwG-Prüfung; bis
// dahin endete der Upload mit 500, und die Datei lag schon im Speicher. PostgreSQL als
// taxtronik_app; ersetzt sind Sitzung, Rate-Limit, n8n, Logger und der Object Store.
import { randomUUID } from 'node:crypto';
import { NextRequest } from 'next/server';
import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { anwendungAbgewiesen } from '@taxtronik/db/testing/db-fehler';
import { dbSuite } from '@taxtronik/db/testing/db-suite';
import {
  createInboxClient,
  createInboxDbFixture,
  staffSessionOf,
  type InboxDbFixture,
} from '@/server/inbox/__tests__/inbox-db-fixture';
import { memoryObjects } from './memory-object-store';

const h = vi.hoisted(() => ({ staff: null as unknown }));

vi.mock('@/server/auth/staff', () => ({ staffAuth: async () => h.staff }));
vi.mock('@/server/logger', () => ({ log: { error: vi.fn(), warn: vi.fn(), info: vi.fn() } }));
vi.mock('@/server/n8n/emit', () => ({ emitN8nEvent: vi.fn() }));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn(), revalidateTag: vi.fn() }));
vi.mock('@/server/rate-limit', async (original) => ({
  ...(await original<Record<string, unknown>>()),
  getClientIp: () => '127.0.0.1',
}));
vi.mock('@taxtronik/storage', async (importOriginal) =>
  (await import('./memory-object-store')).memoryStorageModule(await importOriginal()),
);

import { prisma, withTenantContext, type TxClient } from '@taxtronik/db';
import { ohneSchutztrigger } from '@taxtronik/db/testing/admin-verbindung';
import { isDatabaseError } from '@/server/actions/database-error';
import { prismaOwner as owner } from '@taxtronik/db/owner-client';
import { POST as commitDocument } from '@/app/api/staff/documents/commit/route';
import { POST as commitNewVersion } from '@/app/api/staff/documents/[id]/new-version/commit/route';
import { saveTaxFilingAction } from '@/app/staff/(protected)/clients/[id]/notices/filings/actions';
import { uploadExternalInvoiceAction } from '@/app/staff/(protected)/invoices/actions';
import {
  FibuGwgAusstehendFehler,
  FibuStammdatenFehler,
  fibuStammdatenTx,
} from '@/server/fibu/stammdaten';
import { assertDocumentReleaseTx, GwgReviewPendingError } from '@/server/gwg/document-release';
import { storePoaPdf } from '@/server/poa/create-poa';
import { nachweisDateiAblegen } from '@/server/tcms/durchfuehrung/nachweis-aktion';

const ORIGIN = 'http://localhost:3000';
const PDF = Buffer.from('%PDF-1.7\nTestinhalt\n%%EOF');
const MELDUNG = /GwG-Prüfung/;
/** Nimmt die Probe zurück. */
class Zurueck extends Error {}

dbSuite('GwG-Schranke vor dem Speichern (PostgreSQL)', () => {
  let f: InboxDbFixture;
  let ohneGwg = '';

  beforeAll(async () => {
    f = await createInboxDbFixture(owner);
    ohneGwg = (
      await owner.client.create({
        data: { tenantId: f.tenantId, kind: 'JURPERS', name: 'Beispiel GmbH' },
        select: { id: true },
      })
    ).id;
    await owner.tenantSetting.create({
      data: {
        tenantId: f.tenantId,
        key: 'modules',
        value: { taxNotices: true, invoiceMode: 'EXTERNAL' },
      },
    });
  });
  beforeEach(() => {
    memoryObjects.reset();
    memoryObjects.objects.clear();
    h.staff = staffSessionOf(f.tenantId, f.adminId, 'ADMIN');
  });
  // Der synthetische Tenant bleibt mit seinen unveränderlichen Versionen und Audit-Zeilen
  // in der Wegwerf-Datenbank.
  afterAll(() => Promise.all([owner.$disconnect(), prisma.$disconnect()]));

  const ctx = () => ({ tenantId: f.tenantId, actorId: f.adminId, actorType: 'STAFF' as const });
  const g = () =>
    ({
      ...ctx(),
      staffId: f.adminId,
      ctx: ctx(),
      session: staffSessionOf(f.tenantId, f.adminId, 'ADMIN'),
    }) as never;
  const pdf = () => new File([PDF], 'Beleg.pdf', { type: 'application/pdf' });
  const post = (path: string, felder: Record<string, string>) => {
    const form = new FormData();
    form.set('file', pdf());
    form.set('mimeType', 'application/pdf');
    for (const [name, wert] of Object.entries(felder)) form.set(name, wert);
    return new NextRequest(`${ORIGIN}${path}`, {
      method: 'POST',
      headers: { origin: ORIGIN },
      body: form,
    });
  };
  const upload = (clientId: string, classification = 'GENERAL') =>
    commitDocument(
      post('/api/staff/documents/commit', { title: 'Beleg', clientId, classification }),
    );
  const antwort = async (response: Response) => [
    response.status,
    (await response.json()) as { error?: string; message?: string },
  ];
  /** Die Route weist ab und nennt der Kanzlei die ausstehende GwG-Prüfung. */
  async function gwgStehtAus(response: Response) {
    const body = (await response.json()) as { error?: string; message?: string };
    expect({ status: response.status, code: body.error, text: body.message }).toEqual({
      status: 409,
      code: 'gwg_pending',
      text: expect.stringMatching(MELDUNG),
    });
  }

  /** Weder gelesen noch gescannt, journalisiert oder gespeichert. */
  async function nichtsGespeichert(clientId = ohneGwg) {
    expect(memoryObjects.prepared).toEqual([]);
    expect(memoryObjects.objects.size).toBe(0);
    expect(await owner.document.count({ where: { clientId } })).toBe(0);
  }

  it('Upload der Kanzlei: 409 mit der ausstehenden GwG-Prüfung', async () => {
    await gwgStehtAus(await upload(ohneGwg));
    await nichtsGespeichert();
    expect((await upload(f.clientId)).status).toBe(200);
  });

  it('Entzug während des Uploads: dieselbe Meldung, kein Dokument', async () => {
    const { clientId } = await createInboxClient(owner, f.tenantId, f.adminId, 'Probe GmbH');
    memoryObjects.duringPut = async () => {
      await owner.client.update({ where: { id: clientId }, data: { allowActive: false } });
    };
    await gwgStehtAus(await upload(clientId));
    expect(await owner.document.count({ where: { clientId, title: 'Beleg' } })).toBe(0);
  });

  it('GwG-Nachweis: erst mit offener Prüfung, wie in der Datenbank', async () => {
    const { id: clientId } = await owner.client.create({
      data: { tenantId: f.tenantId, kind: 'NATPERS', name: 'Anna Muster' },
      select: { id: true },
    });
    expect((await upload(clientId, 'GWG_EVIDENCE')).status).toBe(409);
    await nichtsGespeichert(clientId);
    await owner.gwgCheck.create({ data: { tenantId: f.tenantId, clientId, status: 'DRAFT' } });
    expect((await upload(clientId, 'GWG_EVIDENCE')).status).toBe(200);
    expect((await upload(clientId)).status).toBe(409);
  });

  // Weicht die Vorprüfung ab, lehnt sie erlaubte Dokumente ab, oder die Datei liegt vor der
  // Ablehnung schon im Speicher.
  it('Vorprüfung und Datenbank entscheiden in jeder Lage gleich', async () => {
    const TAG = 86_400_000;
    const einladungen = [
      null,
      'PENDING',
      'STARTED',
      'abgelaufen',
      'SUBMITTED',
      'CANCELLED',
    ] as const;
    const pruefungen = [null, 'DRAFT', 'IN_REVIEW', 'REJECTED', 'EXPIRED', 'vernichtet'] as const;
    const klassen = ['GWG_EVIDENCE', 'GENERAL', 'GOBD_TAX'] as const;
    let erlaubt = 0;
    const gelingt = (lauf: (tx: TxClient) => Promise<unknown>) =>
      withTenantContext(ctx(), async (tx) => {
        await lauf(tx);
        throw new Zurueck();
      }).catch((error: unknown) => {
        if (error instanceof Zurueck) return true;
        if (error instanceof GwgReviewPendingError || isDatabaseError(error, 'GWG_CLIENT_INACTIVE'))
          return false;
        throw error;
      });
    for (const einladung of einladungen) {
      for (const pruefung of pruefungen) {
        const { id: clientId } = await owner.client.create({
          data: { tenantId: f.tenantId, kind: 'NATPERS', name: 'Anna Muster' },
          select: { id: true },
        });
        const check =
          pruefung &&
          (await owner.gwgCheck.create({
            data: {
              tenantId: f.tenantId,
              clientId,
              status: pruefung === 'vernichtet' ? 'DRAFT' : pruefung,
            },
          }));
        if (check && pruefung === 'vernichtet') {
          await ohneSchutztrigger((tx) =>
            tx.gwgCheck.update({ where: { id: check.id }, data: { destroyedAt: new Date() } }),
          );
        }
        if (einladung) {
          await ohneSchutztrigger((tx) =>
            tx.gwgOnboardingInvite.create({
              data: {
                ...{ tenantId: f.tenantId, clientId, createdByStaff: f.adminId },
                ...{ inviteName: 'Anna Muster', inviteEmail: 'anna@example.test' },
                ...{ tokenHash: randomUUID(), boundClientRevision: 'probe' },
                status: einladung === 'abgelaufen' ? 'PENDING' : einladung,
                createdAt: new Date(Date.now() - 2 * TAG),
                expiresAt: new Date(Date.now() + (einladung === 'abgelaufen' ? -TAG : TAG)),
              },
            }),
          );
        }
        for (const classification of klassen) {
          const vorab = await gelingt((tx) =>
            assertDocumentReleaseTx(tx, { clientId, classification }),
          );
          const datenbank = await gelingt((tx) =>
            tx.document.create({
              data: {
                ...{ tenantId: f.tenantId, clientId, classification },
                ...{ title: 'Probe', mimeType: 'application/pdf' },
              },
            }),
          );
          expect({ einladung, pruefung, classification, erlaubt: vorab }).toEqual({
            ...{ einladung, pruefung, classification },
            erlaubt: datenbank,
          });
          erlaubt += Number(datenbank);
        }
      }
    }
    // GWG_EVIDENCE: 12 Lagen mit offener Einladung, dazu 8 mit offener Prüfung allein.
    expect(erlaubt).toBe(20);
  }, 120_000);

  it('Neue Fassung: von der Schranke nicht erfasst, geht auch nach dem Entzug', async () => {
    const { clientId } = await createInboxClient(owner, f.tenantId, f.adminId, 'Muster GmbH');
    const [, { documentId }] = (await antwort(await upload(clientId))) as [
      number,
      { documentId: string },
    ];
    await owner.client.update({ where: { id: clientId }, data: { allowActive: false } });
    const response = await commitNewVersion(
      post(`/api/staff/documents/${documentId}/new-version/commit`, {}),
      { params: Promise.resolve({ id: documentId }) },
    );
    expect(await antwort(response)).toEqual([200, expect.objectContaining({ versionNo: 2 })]);
  });

  it('Steuererklärung: abgewiesen nur mit PDF', async () => {
    const leer = { filingDate: null, clientNote: null, internalNote: null };
    const betraege = {
      expectedAssessed: null,
      expectedPrepaid: null,
      expectedRefund: null,
      expectedPay: null,
    };
    const eingabe = {
      filingId: null,
      clientId: ohneGwg,
      kind: 'EST' as const,
      period: '2025',
      ...leer,
      ...betraege,
    };
    const form = new FormData();
    form.set('pdf', pdf());
    expect(await saveTaxFilingAction(eingabe, form)).toMatchObject({
      ok: false,
      error: expect.stringMatching(MELDUNG),
    });
    await nichtsGespeichert();
    expect(await saveTaxFilingAction(eingabe, null)).toMatchObject({ ok: true });
  });

  it('Fremdrechnung, Vollmacht und Nachweis des Tax-CMS: abgewiesen vor dem Speichern', async () => {
    const form = new FormData();
    form.set('pdf', pdf());
    expect(
      await uploadExternalInvoiceAction(
        {
          clientId: ohneGwg,
          number: `EXT-${randomUUID().slice(0, 8)}`,
          subject: 'Beratung',
          issueDate: '2026-01-05',
          dueDate: '2026-01-19',
          totalAmount: 119,
          vatRatePct: 19,
        },
        form,
      ),
    ).toMatchObject({ ok: false, error: expect.stringMatching(MELDUNG) });
    expect(
      await storePoaPdf(
        g(),
        { clientId: ohneGwg, subject: 'Vollmacht', uploadIntentId: randomUUID() } as never,
        async () => PDF,
      ),
    ).toMatchObject({ ok: false, error: expect.stringMatching(MELDUNG) });
    await anwendungAbgewiesen(
      nachweisDateiAblegen(
        g(),
        { tenantId: f.tenantId, mandantId: ohneGwg, staffId: f.adminId },
        randomUUID().replaceAll('-', ''),
        { fileName: 'Nachweis.pdf', mimeType: 'application/pdf', bytes: PDF },
      ),
      { klasse: GwgReviewPendingError, meldung: MELDUNG },
    );
    await nichtsGespeichert();
  });

  it('Buchhaltung einrichten: die Stammdaten nennen die GwG-Prüfung', async () => {
    const stammdaten = (clientId: string) =>
      withTenantContext(ctx(), (tx) => fibuStammdatenTx(tx, f.tenantId, clientId));
    await anwendungAbgewiesen(stammdaten(ohneGwg), {
      klasse: FibuGwgAusstehendFehler,
      meldung: MELDUNG,
    });
    await anwendungAbgewiesen(stammdaten(randomUUID()), { klasse: FibuStammdatenFehler });
    expect(await stammdaten(f.clientId)).toMatchObject({ name: 'Max Beispiel GmbH' });
  });
});
