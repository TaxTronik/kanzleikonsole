// =============================================================================
// Uploads aus dem Portal abschließen.
//
// Fachkatalog: DOC-UPLOAD-JOURNAL-001, DOC-OBJECT-LOCK-001, DOC-VERSION-IMMUTABILITY-001,
// ACCESS-TENANT-RLS-001
//
// Das Portal prüft Größe und Dateityp, legt die Datei in den Eingang des Objektspeichers und
// trägt sie als PENDING ein: mit dem Ort, an dem sie liegen wird, Größe und Prüfsumme. Mehr darf
// es nicht. Dieser Lauf prüft sie auf Viren, legt sie mit ihrer Frist dort ab und trägt das
// Ergebnis ein. Bis dahin gilt sie überall als ungeprüft.
//
// Arbeitsliste sind die PENDING-Zeilen. Die Zeile ist zugleich die Speicherabsicht: Bricht der
// Lauf nach dem Ablegen ab, findet der nächste die Datei unter demselben Schlüssel wieder. Was
// im Eingang ohne offene Zeile liegt, räumt derselbe Lauf nach einer Stunde weg.
//
// Das Portal stößt den Lauf nach jedem Upload an; der Minutentakt holt verlorene Anstöße nach.
// =============================================================================

import type { Prisma } from '@prisma/client';
import {
  FIBU_BELEG_JOB_OPTIONS,
  fibuBelegAuftrag,
  fibuBelegJobId,
  JOB_QUEUES,
} from '@taxtronik/config/job-queues';
import { withSystemContext, type TxClient } from '@taxtronik/db';
import {
  BETREUENDE_ROLLEN,
  resolveClientEventRecipientsTx,
} from '@taxtronik/db/client-notification-recipients';
import { compensateStorageCommit } from '@taxtronik/db/storage-intent';
import { EvidenceService, LocalTimestampAdapter } from '@taxtronik/evidence';
import {
  commitPreparedBytes,
  eingangSchluessel,
  getBucketForTier,
  gwgRetentionUntil,
  liesAusEingang,
  loescheAusEingang,
  MAX_UPLOAD_BYTES,
  prepareBytesCommitWithTier,
  type CommitDocumentResult,
  type ProtectionTier,
} from '@taxtronik/storage';
import { UploadRejectedError } from '@taxtronik/storage/errors';
import { log } from '../logger';
import { emitN8nEventFromWorker } from '../n8n-emit';
import { notify } from '../notify';
import { prismaOwner } from '../prisma-owner';
import { connection, queues } from '../queues';
import { isWorkerClosing, startRunBudget, type RunBudget } from '../run-budget';
import { TenantRun } from '../tenant-run';
import { createWorker } from '../worker-factory';

const MINUTE = 60_000;
/** Kürzer als der Takt: Der nächste Lauf nimmt neue Uploads mit. */
const LAUF_MS = 50_000;
/** Das Portal legt die Datei ab, bevor es sie einträgt. Danach fehlt sie endgültig. */
const FRIST_MS = 60 * MINUTE;
const JE_ABFRAGE = 100;

const evidence = new EvidenceService(new LocalTimestampAdapter());

interface OffenerUpload {
  art: 'dokument' | 'mandantenpost' | 'lohn';
  id: string;
  tenantId: string;
  bucket: string;
  key: string;
  sizeBytes: bigint;
  sha256: Buffer;
  createdAt: Date;
  /** Nur Dokumente. */
  dokument: { id: string; classification: string } | null;
}

type Abweisung = 'INFIZIERT' | 'ABWEICHEND' | 'FEHLT';
type Ausgang = { commit: CommitDocumentResult } | { abgewiesen: Abweisung };

/** Vom Portal angelegte Dokumente. Kanzlei-Uploads führen ihre PENDING-Zeilen selbst. */
const AUS_DEM_PORTAL = {
  OR: [
    { origin: { in: ['PORTAL_UPLOAD', 'PORTAL_ASSISTANCE'] } },
    { gwgOnboardingInviteId: { not: null } },
  ],
} satisfies Prisma.DocumentWhereInput;

/** Verworfene und abgelaufene Entwürfe räumt portal-inbox-cleanup. */
const OFFENE_ANLAGE = {
  scanStatus: 'PENDING',
  batch: { status: { in: ['OPEN', 'CONSUMED'] } },
} satisfies Prisma.PortalInboxAttachmentWhereInput;

// ---------------------------------------------------------------------------
// Arbeitsliste
// ---------------------------------------------------------------------------

/**
 * Ein einzelner Fehler ist meist vorübergehend, und Mandant und Kanzlei sehen die Datei warten:
 * Derselbe Lauf versucht es gleich noch einmal. Scheitert sie wieder, wartet sie: Eine Datei, an
 * der der Virenscanner hängt, hielte sonst jede Minute alle anderen auf. Ein Neustart des Workers
 * beginnt von vorn.
 */
export class Wartezeiten {
  private readonly je = new Map<string, { versuche: number; ab: number }>();

  scheitert(id: string, jetzt: number): void {
    const versuche = (this.je.get(id)?.versuche ?? 0) + 1;
    const pause = versuche === 1 ? 0 : Math.min(MINUTE * 2 ** (versuche - 2), FRIST_MS);
    this.je.set(id, { versuche, ab: jetzt + pause });
  }

  erledigt(id: string): void {
    this.je.delete(id);
  }

  wartend(jetzt: number): string[] {
    // Wer so lange nicht wiederkam, ist verworfen oder abgeschlossen.
    for (const [id, { ab }] of this.je) if (jetzt - ab > 2 * FRIST_MS) this.je.delete(id);
    return [...this.je].filter(([, { ab }]) => ab > jetzt).map(([id]) => id);
  }
}

interface OffeneZeile extends Omit<OffenerUpload, 'sha256' | 'dokument'> {
  sha256: string;
  documentId: string | null;
  classification: string | null;
}

/**
 * Die ältesten offenen Dateien, die nicht warten. `ohne` geht als ein Wert an die Datenbank: Als
 * `notIn` zählte jede Kennung einzeln, und über 32.767 scheiterte die Abfrage. Das Portal kann mehr
 * Dateien eintragen, die nie eintreffen; der Lauf nähme dann eine Stunde lang gar keine mehr an.
 */
async function offeneUploads(ohne: readonly string[]): Promise<OffenerUpload[]> {
  const zeilen = await prismaOwner.$queryRaw<OffeneZeile[]>`
    SELECT * FROM (
      SELECT 'dokument' AS art, fassung.id, document.tenant_id AS "tenantId",
             fassung.storage_bucket AS bucket, fassung.storage_key AS key,
             fassung.size_bytes AS "sizeBytes", encode(fassung.sha256, 'hex') AS sha256,
             fassung.created_at AS "createdAt",
             document.id AS "documentId", document.classification::text AS classification
        FROM document_version fassung JOIN document ON document.id = fassung.document_id
       WHERE fassung.scan_status = 'PENDING' AND NOT fassung.immutable
         AND (document.origin IN ('PORTAL_UPLOAD', 'PORTAL_ASSISTANCE')
              OR document.gwg_onboarding_invite_id IS NOT NULL)
      UNION ALL
      SELECT 'mandantenpost', anlage.id, anlage.tenant_id,
             anlage.storage_bucket, anlage.storage_key,
             anlage.size_bytes, encode(anlage.sha256, 'hex'),
             anlage.created_at AT TIME ZONE 'UTC', NULL, NULL
        FROM portal_inbox_attachment anlage
        JOIN portal_inbox_upload_batch stapel ON stapel.id = anlage.batch_id
       WHERE anlage.scan_status = 'PENDING' AND stapel.status IN ('OPEN', 'CONSUMED')
      UNION ALL
      SELECT 'lohn', id, tenant_id, storage_bucket, storage_key,
             size_bytes, sha256, created_at, NULL, NULL
        FROM payroll_attachment
       WHERE status = 'PENDING' AND audience <> 'STAFF'
    ) offen
     WHERE id <> ALL(${ohne}::uuid[])
     ORDER BY "createdAt"
     LIMIT ${JE_ABFRAGE}`;
  return zeilen.map(({ sha256, documentId, classification, ...zeile }) => ({
    ...zeile,
    sha256: Buffer.from(sha256, 'hex'),
    dokument: documentId && classification ? { id: documentId, classification } : null,
  }));
}

// ---------------------------------------------------------------------------
// Prüfen und ablegen
// ---------------------------------------------------------------------------

const STUFEN: readonly ProtectionTier[] = ['NONE', 'GWG', 'GOBD'];

/** Beginn der Frist: das Anlegen der Zeile, bei einer Assistentenausgabe das ihrer Fassung. */
async function fristbeginn(upload: OffenerUpload): Promise<Date> {
  if (!upload.dokument) return upload.createdAt;
  const ausgabe = await prismaOwner.clientAssistanceOutput.findUnique({
    where: { documentVersionId: upload.id },
    select: { revision: { select: { occurredAt: true } } },
  });
  return ausgabe?.revision.occurredAt ?? upload.createdAt;
}

/** Ergebnis der Prüfung; `null`: Die Datei kann noch eintreffen. */
async function pruefeUndLegeAb(upload: OffenerUpload, jetzt: Date): Promise<Ausgang | null> {
  if (upload.sizeBytes > BigInt(MAX_UPLOAD_BYTES)) return { abgewiesen: 'ABWEICHEND' };
  const bytes = await liesAusEingang(upload);
  if (bytes === 'abweichend') return { abgewiesen: 'ABWEICHEND' };
  if (bytes === 'fehlt') {
    const frisch = jetzt.getTime() - upload.createdAt.getTime() < FRIST_MS;
    return frisch ? null : { abgewiesen: 'FEHLT' };
  }

  // Die Schutzstufe folgt dem Bucket. Er passt zur Klassifikation, unter der die Zeile entstand
  // (document_version_contact_insert, app.gwg_guest_upload).
  const tier = STUFEN.find((stufe) => getBucketForTier(stufe) === upload.bucket);
  if (!tier) throw new Error('UPLOAD_ABSCHLUSS_BUCKET: Ziel gehört nicht zu den Portalablagen.');
  const beginn = await fristbeginn(upload);
  let geprueft;
  try {
    geprueft = await prepareBytesCommitWithTier({
      fileData: bytes,
      tier,
      tenantId: upload.tenantId,
      retentionAnchor: beginn,
      ...(upload.dokument ? { classification: upload.dokument.classification } : {}),
    });
  } catch (error) {
    if (error instanceof UploadRejectedError && error.reason === 'INFECTED') {
      return { abgewiesen: 'INFIZIERT' };
    }
    throw error;
  }
  const commit = await commitPreparedBytes({
    fileData: bytes,
    prepared: {
      ...geprueft,
      targetBucket: upload.bucket,
      targetKey: upload.key,
      // Auch nach einem abgebrochenen Lauf dieselbe Frist wie am abgelegten Objekt.
      ...(tier === 'GWG' ? { retentionUntil: gwgRetentionUntil(beginn) } : {}),
    },
  });
  return { commit };
}

// ---------------------------------------------------------------------------
// Hinweis an die Kanzlei
// ---------------------------------------------------------------------------

interface Fundstelle {
  clientId: string;
  /** Wer den Vorgang führt und auch die Einreichung gemeldet bekam. */
  person: string | null;
  href: string;
  resourceType: 'request' | 'form_submission' | 'document' | 'portal_inbox_thread' | 'client';
  resourceId: string;
}

const ANFORDERUNG = {
  select: { id: true, createdByStaff: true, taxDeadlineId: true, linkedGwgIdDocumentId: true },
} as const;

/**
 * Wo die Kanzlei die Datei sieht. `null`: ein Entwurf, den der Mandant mit einer abgewiesenen
 * Datei nicht absenden kann; er sieht den Stand dort selbst.
 */
const FUNDSTELLE: Record<
  OffenerUpload['art'],
  (tx: TxClient, id: string) => Promise<Fundstelle | null>
> = {
  dokument: async (tx, versionId) => {
    const { document } = await tx.documentVersion.findUniqueOrThrow({
      where: { id: versionId },
      select: {
        document: {
          select: {
            id: true,
            clientId: true,
            deletedAt: true,
            requestResponses: { select: { request: ANFORDERUNG }, take: 1 },
            formSubmission: {
              select: {
                id: true,
                status: true,
                createdByStaff: true,
                requests: { ...ANFORDERUNG, take: 1 },
              },
            },
          },
        },
      },
    });
    // Ohne Mandant: Datei einer GwG-Selbstauskunft vor der Aufnahme.
    if (!document.clientId || document.deletedAt) return null;
    const { formSubmission: formular } = document;
    if (formular?.status === 'PENDING' || formular?.status === 'DRAFT') return null;
    const beantwortet = document.requestResponses[0]?.request;
    const anforderung = beantwortet ?? formular?.requests[0];
    // Wie bei der Antwort selbst: Automatische Anforderungen gehören den Zuständigen.
    const automatisch = anforderung?.taxDeadlineId ?? anforderung?.linkedGwgIdDocumentId;
    const an = {
      clientId: document.clientId,
      person: automatisch ? null : ((anforderung ?? formular)?.createdByStaff ?? null),
    };
    // Auch er hängt wie die Antwort an Anforderung oder Formular und ist mit ihnen erledigt.
    if (beantwortet) {
      const { id: resourceId } = beantwortet;
      return { ...an, href: `/staff/requests/${resourceId}`, resourceType: 'request', resourceId };
    }
    if (formular) {
      const href = `/staff/forms/submissions/${formular.id}`;
      return { ...an, href, resourceType: 'form_submission', resourceId: formular.id };
    }
    const href = `/staff/documents/${document.id}`;
    return { ...an, href, resourceType: 'document', resourceId: document.id };
  },
  mandantenpost: async (tx, id) => {
    const { clientId, message } = await tx.portalInboxAttachment.findUniqueOrThrow({
      where: { id },
      select: {
        clientId: true,
        message: { select: { threadId: true, thread: { select: { assignedStaffId: true } } } },
      },
    });
    return message
      ? {
          clientId,
          person: message.thread.assignedStaffId,
          href: `/staff/inbox/${message.threadId}`,
          resourceType: 'portal_inbox_thread',
          resourceId: message.threadId,
        }
      : null;
  },
  // Lohnvorgänge liest der SYSTEM-Kontext nicht (PAYROLL-INTAKE-001).
  lohn: async (_tx, id) => {
    const { intakeId, intake } = await prismaOwner.payrollAttachment.findUniqueOrThrow({
      where: { id },
      select: { intakeId: true, intake: { select: { clientId: true, createdByStaff: true } } },
    });
    return {
      clientId: intake.clientId,
      person: intake.createdByStaff,
      href: `/staff/payroll?id=${intakeId}`,
      resourceType: 'client',
      resourceId: intake.clientId,
    };
  },
};

/**
 * Der Mandant hat die Datei abgesendet, bevor sie geprüft war. Ob sie noch einmal kommen soll,
 * entscheidet die Kanzlei; eine Anforderung öffnet sich nicht von selbst wieder. Der Hinweis nennt
 * keinen Dateinamen, den bestimmt der Mandant (ACCESS-NOTIFICATION-RECIPIENT-001).
 */
async function meldeAbweisungTx(
  tx: TxClient,
  { art, id, tenantId }: OffenerUpload,
  grund: Abweisung,
): Promise<void> {
  const fundstelle = await FUNDSTELLE[art](tx, id);
  if (!fundstelle) return;
  const { person, ...ziel } = fundstelle;
  const { name } = await tx.client.findUniqueOrThrow({
    where: { id: ziel.clientId },
    select: { name: true },
  });
  const empfaenger = await resolveClientEventRecipientsTx(tx, {
    clientId: ziel.clientId,
    preferredStaffId: person,
    roles: BETREUENDE_ROLLEN,
  });
  await notify(
    tx,
    empfaenger.map((staffId) => ({
      ...ziel,
      tenantId,
      staffId,
      kind: 'UPLOAD_REJECTED' as const,
      title: `Datei abgewiesen — ${name}`,
      body: `${
        grund === 'INFIZIERT'
          ? 'Die Virenprüfung hat eine Datei aus dem Portal abgewiesen.'
          : 'Eine Datei aus dem Portal ist nicht vollständig angekommen.'
      } Sie lässt sich nicht öffnen. Bitte klären Sie mit dem Mandanten, ob er sie neu sendet.`,
    })),
  );
}

// ---------------------------------------------------------------------------
// Eintragen
// ---------------------------------------------------------------------------

type Eintrag = (
  tx: TxClient,
  upload: OffenerUpload,
  ausgang: Ausgang,
  jetzt: Date,
) => Promise<{ count: number }>;

/**
 * Dokument und Stapel sind vor der Datei zu sperren, wie beim Absenden und Verwerfen im Portal. Die
 * Trigger der Datei sperren sie ohnehin, aber erst nach ihr: Hält das Portal sie schon und will
 * dann die Datei, warten beide aufeinander, und PostgreSQL bricht einen Vorgang ab.
 *
 * Vor dem Dokument steht sein Formular: Gibt der Mandant es eben ab, sieht entweder er die
 * Abweisung oder der Lauf die Abgabe. Sonst erführe niemand davon.
 */
const EINTRAG: Record<OffenerUpload['art'], Eintrag> = {
  dokument: async (tx, upload, ausgang, jetzt) => {
    await tx.$queryRaw`
      SELECT formular.id
        FROM form_submission formular
        JOIN document ON document.form_submission_id = formular.id
       WHERE document.id = ${upload.dokument!.id}::uuid
         FOR SHARE OF formular`;
    await tx.$queryRaw`SELECT id FROM document WHERE id = ${upload.dokument!.id}::uuid FOR UPDATE`;
    const where = { id: upload.id, storageKey: upload.key, scanStatus: 'PENDING' };
    if ('abgewiesen' in ausgang) {
      const scanStatus = ausgang.abgewiesen === 'INFIZIERT' ? 'INFECTED' : 'SCAN_ERROR';
      return tx.documentVersion.updateMany({ where, data: { scanStatus, scanCompletedAt: jetzt } });
    }
    const { storageVersionId, immutable, retentionUntil } = ausgang.commit;
    const eingetragen = await tx.documentVersion.updateMany({
      where,
      data: { scanStatus: 'CLEAN', scanCompletedAt: jetzt, storageVersionId, immutable },
    });
    if (eingetragen.count === 1) {
      if (retentionUntil) {
        await tx.document.updateMany({
          where: { id: upload.dokument!.id },
          data: { retentionUntil },
        });
      }
      await tx.clientAssistanceOutput.updateMany({
        where: { documentVersionId: upload.id, status: 'PENDING' },
        data: { status: 'READY', completedAt: jetzt },
      });
    }
    return eingetragen;
  },
  mandantenpost: async (tx, upload, ausgang) => {
    await tx.$queryRaw`
      SELECT stapel.id
        FROM portal_inbox_upload_batch stapel
        JOIN portal_inbox_attachment anlage ON anlage.batch_id = stapel.id
       WHERE anlage.id = ${upload.id}::uuid
         FOR UPDATE OF stapel`;
    return tx.portalInboxAttachment.updateMany({
      where: { id: upload.id, storageKey: upload.key, scanStatus: 'PENDING' },
      data:
        'commit' in ausgang
          ? { scanStatus: 'CLEAN', storageVersionId: ausgang.commit.storageVersionId }
          : { scanStatus: 'BLOCKED' },
    });
  },
  lohn: (tx, upload, ausgang) =>
    tx.payrollAttachment.updateMany({
      where: { id: upload.id, storageKey: upload.key, status: 'PENDING' },
      data:
        'commit' in ausgang
          ? { status: 'COMPLETE', storageVersionId: ausgang.commit.storageVersionId }
          : { status: 'BLOCKED' },
    }),
};

const PROTOKOLL = {
  dokument: ['document', 'document.upload'],
  mandantenpost: ['portal_inbox_attachment', 'portal_inbox.upload'],
  lohn: ['payroll_attachment', 'payroll.upload'],
} as const;

/** Trägt das Ergebnis ein; `false`, wenn die Zeile inzwischen verworfen ist. */
async function trageEin(upload: OffenerUpload, ausgang: Ausgang, jetzt: Date): Promise<boolean> {
  return withSystemContext(upload.tenantId, async (tx) => {
    const { count } = await EINTRAG[upload.art](tx, upload, ausgang, jetzt);
    if (count === 0) return false;
    // Der Hinweis vor dem Protokoll: Dessen Kette ist bis zum Commit gesperrt.
    if ('abgewiesen' in ausgang) await meldeAbweisungTx(tx, upload, ausgang.abgewiesen);
    const [resourceType, aktion] = PROTOKOLL[upload.art];
    await evidence.record(tx, {
      tenantId: upload.tenantId,
      actorType: 'SYSTEM',
      actorId: null,
      action: 'commit' in ausgang ? `${aktion}.complete` : `${aktion}.rejected`,
      resourceType,
      resourceId: upload.dokument?.id ?? upload.id,
      after:
        'commit' in ausgang
          ? {
              sha256: upload.sha256.toString('hex'),
              retentionUntil: ausgang.commit.retentionUntil?.toISOString() ?? null,
            }
          : { grund: ausgang.abgewiesen },
    });
    return true;
  });
}

/**
 * Verworfen, während die Datei abgelegt wurde: Sie gehört jetzt niemandem. Formular und
 * GwG-Selbstauskunft haben sie beim Verwerfen schon zum Löschen vorgemerkt.
 */
async function merkeVerworfeneVor(
  upload: OffenerUpload,
  commit: CommitDocumentResult,
): Promise<void> {
  const ort = { storageBucket: commit.targetBucket, storageKey: commit.targetKey };
  if (await prismaOwner.storageOrphan.findFirst({ where: ort, select: { id: true } })) return;
  await compensateStorageCommit(
    { transaction: withSystemContext, log },
    {
      tenantId: upload.tenantId,
      source: 'worker.upload-abschluss',
      commit,
      cause: new Error('Upload während der Virenprüfung verworfen.'),
    },
  );
}

// ---------------------------------------------------------------------------
// Nach dem Ergebnis: Ereignis und Belegübergabe
// ---------------------------------------------------------------------------

/** Beliebig wiederholbar: Ereignis und Auftrag tragen feste Schlüssel. */
async function meldeWeiter(versionId: string): Promise<void> {
  const fassung = await prismaOwner.documentVersion.findUnique({
    where: { id: versionId },
    select: {
      versionNo: true,
      scanStatus: true,
      document: {
        select: {
          id: true,
          tenantId: true,
          clientId: true,
          classification: true,
          origin: true,
          formSubmissionId: true,
          deletedAt: true,
        },
      },
      tcmsReferences: { select: { tcmsSubject: true }, take: 1 },
      fibuReferences: {
        where: { fibuSubject: 'BELEG', releasedAt: null, fibuAngenommenAm: null },
      },
    },
  });
  if (!fassung) return;
  for (const bindung of fassung.fibuReferences) {
    const auftrag = fibuBelegAuftrag(bindung);
    // Auch eine abgewiesene Datei: Der Auftrag vermerkt den Grund an der Bindung.
    if (auftrag) {
      await queues.fibuBelege.add('einreichen', auftrag, {
        jobId: fibuBelegJobId(auftrag.versionId, auftrag.zweck),
        ...FIBU_BELEG_JOB_OPTIONS,
      });
    }
  }
  const { document } = fassung;
  // Formulardateien und Buchungsbelege gehören zu eigenen Vorgängen.
  const eigenstaendig =
    document.origin === 'PORTAL_UPLOAD' &&
    document.classification === 'GENERAL' &&
    document.formSubmissionId === null &&
    document.deletedAt === null;
  if (fassung.scanStatus !== 'CLEAN' || fassung.versionNo !== 1 || !eigenstaendig) return;
  const bezug = fassung.tcmsReferences[0]?.tcmsSubject;
  await emitN8nEventFromWorker(
    'document.uploaded',
    {
      tenantId: document.tenantId,
      documentId: document.id,
      classification: document.classification,
      clientId: document.clientId,
      isGobd: false,
      source: bezug === 'EXECUTION' ? 'tcms-nachweis' : bezug ? 'tcms-meldung' : 'portal',
    },
    { tenantId: document.tenantId, dedupeKey: `document.uploaded:${document.id}` },
  );
}

// ---------------------------------------------------------------------------
// Lauf
// ---------------------------------------------------------------------------

export interface UploadAbschlussErgebnis {
  geprueft: number;
  abgewiesen: number;
  verworfen: number;
  /** Aus dem Eingang entfernt, ohne dass eine Zeile offen war. */
  aufgeraeumt: number;
}

type EinErgebnis = 'geprueft' | 'abgewiesen' | 'verworfen' | 'wartet';

async function schliesseAb(upload: OffenerUpload, jetzt: Date): Promise<EinErgebnis> {
  const ausgang = await pruefeUndLegeAb(upload, jetzt);
  if (!ausgang) return 'wartet';
  const eingetragen = await trageEin(upload, ausgang, jetzt);
  if (!eingetragen && 'commit' in ausgang) await merkeVerworfeneVor(upload, ausgang.commit);
  if (eingetragen && upload.art === 'dokument') await meldeWeiter(upload.id);
  await loescheAusEingang(upload.key);
  if (!eingetragen) return 'verworfen';
  if ('commit' in ausgang) return 'geprueft';
  log.warn(
    {
      component: 'upload-abschluss',
      tenantId: upload.tenantId,
      art: upload.art,
      id: upload.id,
      grund: ausgang.abgewiesen,
    },
    'upload-abschluss: Datei aus dem Portal abgewiesen',
  );
  return 'abgewiesen';
}

/**
 * Reste im Eingang: Dateien ohne Zeile (das Portal brach nach dem Ablegen ab) und solche, deren
 * Ergebnis feststeht, die ein abgebrochener Lauf aber nicht mehr entfernt hat.
 */
async function raeumeEingang(jetzt: Date, budget: RunBudget, run: TenantRun): Promise<number> {
  let entfernt = 0;
  for await (const seite of eingangSchluessel()) {
    const keys = seite
      .filter(({ geaendertAm }) => jetzt.getTime() - geaendertAm.getTime() >= FRIST_MS)
      .map(({ key }) => key);
    if (keys.length === 0) continue;
    const storageKey = { in: keys };
    const select = { storageKey: true } as const;
    const [fassungen, anlagen, lohn] = await Promise.all([
      prismaOwner.documentVersion.findMany({
        where: { storageKey, document: AUS_DEM_PORTAL },
        select: { id: true, storageKey: true, scanStatus: true },
      }),
      prismaOwner.portalInboxAttachment.findMany({
        where: { storageKey, ...OFFENE_ANLAGE },
        select,
      }),
      prismaOwner.payrollAttachment.findMany({
        where: { storageKey, status: 'PENDING' },
        select,
      }),
    ]);
    const offen = new Set(
      [...fassungen.filter(({ scanStatus }) => scanStatus === 'PENDING'), ...anlagen, ...lohn].map(
        ({ storageKey }) => storageKey,
      ),
    );
    const fertig = new Map(fassungen.map(({ id, storageKey }) => [storageKey, id]));
    for (const key of keys) {
      if (budget.exhausted()) return entfernt;
      if (offen.has(key)) continue;
      const schritt = await run.step(
        { tenantId: null },
        async () => {
          const versionId = fertig.get(key);
          if (versionId) await meldeWeiter(versionId);
          await loescheAusEingang(key);
        },
        'Datei im Eingang nicht aufgeräumt',
      );
      if (schritt.ok) entfernt += 1;
    }
  }
  return entfernt;
}

export async function runUploadAbschluss(
  run: TenantRun,
  budget: RunBudget = startRunBudget({ budgetMs: LAUF_MS }),
  wartezeiten: Wartezeiten = new Wartezeiten(),
  uhr: () => Date = () => new Date(),
): Promise<UploadAbschlussErgebnis> {
  const ergebnis: UploadAbschlussErgebnis = {
    geprueft: 0,
    abgewiesen: 0,
    verworfen: 0,
    aufgeraeumt: 0,
  };
  while (!budget.exhausted()) {
    const uploads = await offeneUploads(wartezeiten.wartend(uhr().getTime()));
    if (uploads.length === 0) break;
    for (const upload of uploads) {
      if (budget.exhausted()) break;
      const jetzt = uhr();
      const schritt = await run.step(
        { tenantId: upload.tenantId, art: upload.art, id: upload.id },
        () => schliesseAb(upload, jetzt),
        'Upload nicht abgeschlossen',
      );
      if (!schritt.ok || schritt.value === 'wartet') {
        wartezeiten.scheitert(upload.id, jetzt.getTime());
      } else {
        wartezeiten.erledigt(upload.id);
        ergebnis[schritt.value] += 1;
      }
    }
  }
  ergebnis.aufgeraeumt = await raeumeEingang(uhr(), budget, run);
  return ergebnis;
}

const wartezeiten = new Wartezeiten();

export const uploadAbschlussWorker = createWorker<Record<string, never>, UploadAbschlussErgebnis>(
  JOB_QUEUES.uploadAbschluss.name,
  async () => {
    const run = new TenantRun('upload-abschluss');
    const budget = startRunBudget({
      budgetMs: LAUF_MS,
      stop: () => isWorkerClosing(uploadAbschlussWorker),
    });
    const ergebnis = await runUploadAbschluss(run, budget, wartezeiten);
    run.throwIfFailed();
    return ergebnis;
  },
  { connection, concurrency: 1 },
);
