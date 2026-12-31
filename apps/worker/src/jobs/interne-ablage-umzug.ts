// =============================================================================
// Interne Unterlagen aus der Reichweite des Portals ziehen.
//
// Fachkatalog: DOC-OBJECT-LOCK-001, DOC-UPLOAD-JOURNAL-001
//
// Unterlagen nur für die Kanzlei (STAFF_PRIVATE, PERSONNEL) und DSGVO-Pakete lagen früher mit
// allen anderen ungeschützten Dateien im Bucket `general`, den auch das Portal liest. Neue
// Dateien gehen nach `staff-private` (getBucketForTier). Dieser Lauf zieht den Bestand nach.
//
// Je Datei: Bytes mit Größe und Prüfsumme lesen, unter demselben Schlüssel im neuen Bucket
// ablegen, dann in einer Transaktion die Zeile umhängen und die alte Datei im Speicherjournal
// zum Löschen vormerken. Bricht der Lauf nach dem Ablegen ab, findet der nächste die Kopie
// unter demselben Schlüssel wieder (commitPreparedBytes). Geschützte Fassungen liegen in
// eigenen Buckets und bleiben, wo sie sind.
//
// Nach dem Einspielen einer Sicherung von vor dem Umzug nennt die Zeile wieder den alten
// Bucket, die Datei liegt aber nur noch im neuen. Dann hängt der Lauf nur die Zeile um.
// =============================================================================

import type { Worker } from 'bullmq';
import { JOB_QUEUES } from '@taxtronik/config/job-queues';
import { withSystemContext, type TxClient } from '@taxtronik/db';
import { compensateStorageCommit } from '@taxtronik/db/storage-intent';
import {
  assertBucketReachable,
  commitPreparedBytes,
  fetchVerifiedObjectBytes,
  getBucketForTier,
  recoverPreparedBytesCommit,
  type CommitDocumentResult,
  type PreparedBytesCommit,
} from '@taxtronik/storage';
import { isMissingObject } from '@taxtronik/storage/errors';
import { log } from '../logger';
import { prismaOwner } from '../prisma-owner';
import { connection, queues } from '../queues';
import { isWorkerClosing, startRunBudget, type RunBudget } from '../run-budget';
import { TenantRun } from '../tenant-run';
import { createWorker } from '../worker-factory';
import { RECONCILIATION_GRACE_MS } from './storage-orphan-cleanup';

const JOB = 'interne-ablage-umzug';
const JE_ABFRAGE = 100;
/** Nach so vielen Fehlern in Folge prüft der Lauf, ob der Speicher überhaupt antwortet. */
const FEHLER_IN_FOLGE = 3;

const von = () => getBucketForTier('NONE');
const nachher = () => getBucketForTier('NONE', 'STAFF_PRIVATE');

interface Datei {
  id: string;
  tenantId: string;
  storageKey: string;
  storageVersionId: string | null;
  sha256: Uint8Array;
  sizeBytes: bigint;
}

interface Bestand {
  lade: (nach: string | null) => Promise<Datei[]>;
  haengeUm: (tx: TxClient, datei: Datei, versionId: string | null) => Promise<{ count: number }>;
}

const ORT = {
  id: true,
  storageKey: true,
  storageVersionId: true,
  sha256: true,
  sizeBytes: true,
} as const;

const weiter = (nach: string | null) => ({
  ...(nach ? { id: { gt: nach } } : {}),
  storageBucket: von(),
});

const BESTAND: Record<'dokumente' | 'pakete', Bestand> = {
  dokumente: {
    lade: async (nach) => {
      const fassungen = await prismaOwner.documentVersion.findMany({
        where: {
          ...weiter(nach),
          immutable: false,
          // Ein offener Upload der Kanzlei schließt erst unter seinem Schlüssel ab.
          scanStatus: { not: 'PENDING' },
          document: { classification: { in: ['STAFF_PRIVATE', 'PERSONNEL'] } },
        },
        select: { ...ORT, document: { select: { tenantId: true } } },
        orderBy: { id: 'asc' },
        take: JE_ABFRAGE,
      });
      return fassungen.map(({ document, ...fassung }) => ({
        ...fassung,
        tenantId: document.tenantId,
      }));
    },
    haengeUm: async (tx, datei, storageVersionId) => {
      // Vor der Fassung, wie beim Umklassifizieren: Ihr Trigger sperrt das Dokument sonst nach ihr,
      // und beide Vorgänge warteten aufeinander.
      await tx.$queryRaw`
        SELECT dokument.id
          FROM document dokument
          JOIN document_version fassung ON fassung.document_id = dokument.id
         WHERE fassung.id = ${datei.id}::uuid
           FOR UPDATE OF dokument`;
      return tx.documentVersion.updateMany({
        where: {
          id: datei.id,
          storageBucket: von(),
          storageKey: datei.storageKey,
          document: { classification: { in: ['STAFF_PRIVATE', 'PERSONNEL'] } },
        },
        data: { storageBucket: nachher(), storageVersionId },
      });
    },
  },
  pakete: {
    lade: async (nach) => {
      const pakete = await prismaOwner.dsgvoExport.findMany({
        where: { ...weiter(nach), status: 'DONE', objectDeletedAt: null },
        select: { ...ORT, tenantId: true },
        orderBy: { id: 'asc' },
        take: JE_ABFRAGE,
      });
      return pakete.flatMap(({ storageKey, sha256, sizeBytes, ...paket }) =>
        storageKey && sha256 && sizeBytes !== null
          ? [{ ...paket, storageKey, sha256, sizeBytes }]
          : [],
      );
    },
    haengeUm: (tx, datei, storageVersionId) =>
      tx.dsgvoExport.updateMany({
        where: {
          id: datei.id,
          storageBucket: von(),
          storageKey: datei.storageKey,
          objectDeletedAt: null,
        },
        data: { storageBucket: nachher(), storageVersionId },
      }),
  },
};

/**
 * Nach einem Rückweg (interne-ablage-zurueck) kann die Kopie am neuen Ort zum Löschen vorgemerkt
 * sein. Der Umzug verwendet sie wieder: Der Eintrag ist zu schließen, bevor sie gelöscht wird.
 */
async function behalteKopie(storageKey: string): Promise<void> {
  const offen = { storageBucket: nachher(), storageKey, cleanedAt: null };
  await prismaOwner.storageOrphan.updateMany({
    where: { ...offen, cleanupClaimedAt: null },
    data: { cleanedAt: new Date(), resolution: 'REFERENCED' },
  });
  if ((await prismaOwner.storageOrphan.count({ where: offen })) > 0) {
    throw new Error('Die Speicherbereinigung löscht gerade eine frühere Kopie.');
  }
}

/** Legt die Datei am neuen Ort ab; fehlt sie am alten, genügt die Kopie, die dort schon liegt. */
async function kopiere(
  datei: Datei,
  alt: CommitDocumentResult,
): Promise<{ neu: CommitDocumentResult; altVorhanden: boolean }> {
  const { storageVersionId: _alteFassung, ...ort } = alt;
  const ziel: PreparedBytesCommit = {
    ...ort,
    tier: 'NONE',
    tenantId: datei.tenantId,
    targetBucket: nachher(),
  };
  try {
    const fileData = await fetchVerifiedObjectBytes(
      { bucket: alt.targetBucket, key: alt.targetKey, versionId: alt.storageVersionId },
      { sizeBytes: alt.sizeBytes, sha256: alt.sha256 },
    );
    return { neu: await commitPreparedBytes({ fileData, prepared: ziel }), altVorhanden: true };
  } catch (error) {
    const neu = isMissingObject(error) ? await recoverPreparedBytesCommit(ziel) : null;
    if (!neu) throw error;
    return { neu, altVorhanden: false };
  }
}

/** `false`, wenn die Zeile inzwischen woanders hinzeigt; dann ist die Kopie überflüssig. */
async function zieheUm(datei: Datei, haengeUm: Bestand['haengeUm']): Promise<boolean> {
  const alt: CommitDocumentResult = {
    targetBucket: von(),
    targetKey: datei.storageKey,
    storageVersionId: datei.storageVersionId,
    sha256: Buffer.from(datei.sha256),
    sizeBytes: datei.sizeBytes,
    immutable: false,
    retentionUntil: null,
    detectedMime: null,
  };
  await behalteKopie(datei.storageKey);
  const { neu, altVorhanden } = await kopiere(datei, alt);
  return withSystemContext(datei.tenantId, async (tx) => {
    const { count } = await haengeUm(tx, datei, neu.storageVersionId);
    // Es gibt nur die eine Datei: nichts vormerken.
    if (!altVorhanden) return count === 1;
    const vorgemerkt = await compensateStorageCommit(
      { transaction: (_tenantId, fn) => fn(tx), log },
      {
        tenantId: datei.tenantId,
        source: `worker.${JOB}`,
        commit: count === 1 ? alt : neu,
        cause: new Error('Nach staff-private umgezogen.'),
        geplant: true,
      },
    );
    if (vorgemerkt !== 'JOURNALED') throw new Error('Alte Datei nicht zum Löschen vorgemerkt.');
    return count === 1;
  });
}

const speicherAntwortet = () => Promise.all([von(), nachher()].map(assertBucketReachable));

export interface InterneAblageUmzugErgebnis {
  umgezogen: number;
  /** Zeile zwischenzeitlich geändert. */
  uebersprungen: number;
  fehler: number;
}

export async function runInterneAblageUmzug(
  run: TenantRun,
  budget: RunBudget = startRunBudget(),
): Promise<InterneAblageUmzugErgebnis> {
  const ergebnis: InterneAblageUmzugErgebnis = { umgezogen: 0, uebersprungen: 0, fehler: 0 };
  let inFolge = 0;
  for (const [art, { lade, haengeUm }] of Object.entries(BESTAND)) {
    let nach: string | null = null;
    for (;;) {
      const dateien = await lade(nach);
      for (const datei of dateien) {
        if (budget.exhausted()) return ergebnis;
        nach = datei.id;
        const schritt = await run.step(
          { tenantId: datei.tenantId, art, id: datei.id },
          () => zieheUm(datei, haengeUm),
          'Datei nicht umgezogen',
        );
        inFolge = schritt.ok ? 0 : inFolge + 1;
        ergebnis[!schritt.ok ? 'fehler' : schritt.value ? 'umgezogen' : 'uebersprungen'] += 1;
        if (inFolge < FEHLER_IN_FOLGE) continue;
        // Einzelne unlesbare Dateien halten die übrigen nicht auf, ein Ausfall beendet den Lauf.
        const { ok } = await run.step({ tenantId: null }, speicherAntwortet, 'Speicher gestört');
        if (!ok) return ergebnis;
        inFolge = 0;
      }
      if (dateien.length < JE_ABFRAGE) break;
    }
  }
  return ergebnis;
}

// Typ explizit: der Processor liest `closing` des eigenen Workers (P-17).
export const interneAblageUmzugWorker: Worker<Record<string, never>> = createWorker<
  Record<string, never>
>(
  JOB_QUEUES.interneAblageUmzug.name,
  async () => {
    const run = new TenantRun(JOB);
    const ergebnis = await runInterneAblageUmzug(
      run,
      startRunBudget({ stop: () => isWorkerClosing(interneAblageUmzugWorker) }),
    );
    log.info({ component: JOB, ...ergebnis }, `${JOB}: Lauf beendet`);
    // Bis zum Löschen liest das Portal die alten Dateien noch: nicht auf den nächsten Takt warten.
    if (ergebnis.umgezogen > 0) {
      await queues.storageOrphanCleanup.add(
        JOB_QUEUES.storageOrphanCleanup.name,
        {},
        { delay: RECONCILIATION_GRACE_MS + 60_000 },
      );
    }
    run.throwIfFailed();
    return ergebnis;
  },
  { connection, concurrency: 1 },
);
