// =============================================================================
// DATEV-Belege-Export — ZIP für einen Mandanten
//
// Streamt alle GoBD-Belege (Rechnungen, Verträge, Steuer-Belege) als ZIP mit
// (in dieser Reihenfolge, P-03):
//   - belege/<lfd-nr>_<title>.<ext>     (Original-Dateien)
//   - index.csv                          (DATEV-kompatible Begleitliste)
//   - manifest.txt                       (Lesbare Zusammenfassung)
//
// Optional Datumsbereich via Query: ?from=YYYY-MM-DD&to=YYYY-MM-DD
// (filtert nach Document.createdAt; die Tage sind Kalendertage der Kanzlei
// (Europe/Berlin), wie die Datumsspalte in index.csv)
//
// Nicht exportiert werden Belege im Papierkorb (z. B. beim falschen Mandanten
// abgelegt) und Belege, deren neueste Fassung die Virenprüfung nicht bestanden
// hat. manifest.txt nennt Anzahl und Titel beider Gruppen. Belege, die die Person nicht
// sehen darf (Lohnunterlagen, vertrauliche Subsumtion, Übergabeakte), nennt es nur mit
// ihrer Anzahl: Wer das Archiv weitergibt, muss die Lücke kennen.
//
// Wie viele Belege ein Export höchstens umfasst, prüft die Datenbank vor dem Laden
// (MAX_BELEGE, MAX_ANGABEN_BYTES). Darüber lehnt er ab, statt zu kürzen.
//
// Ein Audit-Eintrag pro Export-Vorgang (Compliance: wer hat wann was
// exportiert): `client.belege.export` mit Anzahl und allen Dokument-IDs in
// Archivreihenfolge, wie `document.download.bulk` beim Sammeldownload. Kommt das Archiv
// nicht vollständig an, folgt `client.belege.export.aborted`.
//
// FEHLT heißt in index.csv: Der Object Store hat geantwortet, und der Beleg ist nicht da
// oder beschädigt. Antwortet er nicht, wartet der Export und bricht danach ab.
// =============================================================================
import type { Prisma } from '@prisma/client';
import { NextResponse, type NextRequest } from 'next/server';
import { getClientIp, checkStaffExportLimit } from '@/server/rate-limit';
import { z } from 'zod';
import { staffAuth, type StaffSession } from '@/server/auth/staff';
import { canAccessClientTx } from '@/server/auth/rbac';
import { withSystemContext, withTenantContext } from '@taxtronik/db';
import { documentVersionMime } from '@taxtronik/db/document-version-mime';
import { MAX_UPLOAD_BYTES, streamVerifiedObject } from '@taxtronik/storage';
import { StoredObjectError, storeResponseStatus } from '@taxtronik/storage/errors';
import { S3_HINTERGRUND_TIMEOUTS } from '@taxtronik/storage/s3-timeouts';
import { evidenceService } from '@/server/container';
import { lesbarerFehler } from '@/server/fibu/fehlerseite';
import { log } from '@/server/logger';
import { storageFailureResponse } from '@/server/storage/storage-failure';
import {
  acquireZipStreamSlot,
  createZipStream,
  sanitizeZipFileName,
  ZipBusyError,
  ZipTooLargeError,
  ZIP_MAX_TOTAL_BYTES,
  type ZipStreamEntry,
  type ZipStreamOptions,
} from '@/server/export/zip';
import { escapeCsvCell } from '@/server/export/csv';
import {
  berlinDayEndUtc,
  berlinDayStartUtc,
  berlinYmd,
  fmtDateShort,
  fmtDateTimeLong,
} from '@/lib/fmt';
import { filenameWithExtension } from '@/lib/document-file-name';
import { DOCUMENT_CLASSIFICATION_LABELS } from '@/lib/domain-labels';
import { isUuid } from '@/lib/uuid';
import { isDocumentVersionReady } from '@/server/documents/delivery-readiness';

const KEIN_DATUM = 'Das Start- oder Enddatum ist kein gültiges Datum.';
const QuerySchema = z
  .object({
    from: z.string().date(KEIN_DATUM).optional(),
    to: z.string().date(KEIN_DATUM).optional(),
  })
  .refine(({ from, to }) => !from || !to || from <= to, 'Das Startdatum liegt nach dem Enddatum.');

/**
 * Obergrenzen je Export, gemessen an der Kanzlei mit 2 GB (APP_MEM_LIMIT) und vier Exporten
 * gleichzeitig; 32 MiB gingen auch bei ungünstigen Zeichen noch durch. Gezählt wird
 * alles, was der Export lädt, auch Belege im Papierkorb und ohne bestandene Virenprüfung,
 * aber keiner, den die Person nicht sehen darf:
 * Ein übernommenes Portal könnte sonst mit massenhaften oder übergroßen Zeilen jeden
 * späteren Export scheitern lassen oder den Prozess beenden (ADR 0027).
 */
const MAX_BELEGE = 40_000;
const MAX_ANGABEN_BYTES = 24 * 1024 * 1024;
/** Prisma bindet höchstens 32.767 Werte je Abfrage, für die Fassungen einen je Beleg. */
const LADE_BLOCK = 10_000;

const BELEG_SELECT = {
  id: true,
  title: true,
  mimeType: true,
  classification: true,
  createdAt: true,
  deletedAt: true,
  versions: {
    orderBy: { versionNo: 'desc' },
    take: 1,
    select: {
      storageBucket: true,
      storageKey: true,
      storageVersionId: true,
      mimeType: true,
      sha256: true,
      sizeBytes: true,
      scanStatus: true,
      scanCompletedAt: true,
    },
  },
  invoiceAttachments: { select: { number: true, totalAmount: true }, take: 1 },
} as const satisfies Prisma.DocumentSelect;
type Beleg = Prisma.DocumentGetPayload<{ select: typeof BELEG_SELECT }>;

/**
 * So lange liest ein Export bei gestörtem Object Store insgesamt erneut, z. B. beim Neustart.
 * Steht der Speicher, dauert ein Versuch samt Wiederholungen des Clients bis zu 95 Sekunden; mit
 * dem letzten bleibt die Antwort unter den 300 Sekunden der nginx-Vorlage.
 */
const GEDULD_MS = 120_000;
const ERNEUT_NACH_MS = 5_000;
const COMPONENT = 'datev-belege-export';

const GOBD_CLASSIFICATIONS = ['GOBD_INVOICE', 'GOBD_CONTRACT', 'GOBD_TAX'] as const;

const exportClassificationLabels: Readonly<Record<string, string>> = {
  ...DOCUMENT_CLASSIFICATION_LABELS,
  GOBD_INVOICE: 'Rechnung',
  GOBD_CONTRACT: 'Vertrag',
  GOBD_TAX: 'Steuer',
};

// H1: lokale csvEscape entfernt — zentraler escapeCsvCell aus
// @/server/export/csv hat die Formula-Injection-Mitigation (^[=+\-@\t\r] →
// Apostroph-Prefix), die hier sonst fehlen würde. Mandantenname wie
// `=cmd|'/c calc'!A0` hätte in Excel Code-Ausführung beim Öffnen.

interface ExportRange {
  from: string | undefined;
  to: string | undefined;
  /** Grenzen als Zeitpunkte: Beginn von `from` bis Ende von `to` in Kanzleizeit. */
  createdAt: { gte?: Date; lte?: Date };
}

/** Zeitraum aus der Query oder der Grund, warum er kein gültiger Datumsbereich ist. */
function exportRange(searchParams: URLSearchParams): ExportRange | { fehler: string } {
  // Ein leeres Datumsfeld des Formulars heißt: keine Grenze.
  const angaben = [...searchParams].filter(([, wert]) => wert !== '');
  const parsed = QuerySchema.safeParse(Object.fromEntries(angaben));
  if (!parsed.success) return { fehler: parsed.error.issues[0]!.message };
  const { from, to } = parsed.data;
  const gte = from ? berlinDayStartUtc(from) : undefined;
  const lte = to ? berlinDayEndUtc(to) : undefined;
  if (gte === null || lte === null) return { fehler: KEIN_DATUM };
  return { from, to, createdAt: { ...(gte && { gte }), ...(lte && { lte }) } };
}

type RouteContext = { params: Promise<{ id: string }> };

export async function GET(req: NextRequest, context: RouteContext) {
  return lesbarerFehler(req, await exportieren(req, context));
}

async function exportieren(req: NextRequest, { params }: RouteContext): Promise<Response> {
  const session = await staffAuth();
  if (!session?.user) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });

  // Per-User-Rate-Limit (Defense in Depth): ZIP-Builds sind die teuersten
  // Exporte (Objekt-Loads bis ZIP_MAX_TOTAL_BYTES). Greift VOR ZIP-Slot und
  // Größen-Vorabcheck.
  const exportRl = await checkStaffExportLimit('datev-belege', session.user.staffId);
  if (!exportRl.ok) {
    return NextResponse.json(
      { error: 'rate_limited', retryAfter: exportRl.retryAfter },
      { status: 429 },
    );
  }

  const { id: clientId } = await params;
  // Prisma wirft bei Nicht-UUID P2023 → 500 statt 404. Wie in der
  // Portal-Schwesterroute vorab abweisen.
  if (!isUuid(clientId)) {
    return NextResponse.json({ error: 'not_found' }, { status: 404 });
  }
  const range = exportRange(new URL(req.url).searchParams);
  if ('fehler' in range) {
    return NextResponse.json({ error: 'invalid_query', message: range.fehler }, { status: 400 });
  }

  // P-6/P-03: Slot aus dem Pool für gestreamte Exporte (ZIP_MAX_PARALLEL_STREAMS), vor dem
  // Laden: Auch die Angaben zu den Belegen belegen Speicher. Er bleibt belegt, bis das
  // Archiv übertragen, fehlgeschlagen oder vom Client abgebrochen ist (onSettled), nicht
  // nur bis die Response zurückgeht.
  let releaseZipSlot: () => void;
  try {
    releaseZipSlot = await acquireZipStreamSlot();
  } catch (err) {
    if (err instanceof ZipBusyError) {
      return NextResponse.json({ error: 'zip_busy', message: err.message }, { status: 429 });
    }
    throw err;
  }
  try {
    const antwort = await belegeAlsZip(req, session, clientId, range, releaseZipSlot);
    if (!antwort.ok) releaseZipSlot();
    return antwort;
  } catch (err) {
    releaseZipSlot();
    throw err;
  }
}

/** Prüft, lädt und streamt; `onSettled` ruft erst der Stream auf, nicht eine Ablehnung. */
async function belegeAlsZip(
  req: NextRequest,
  session: StaffSession,
  clientId: string,
  { from, to, createdAt }: ExportRange,
  onSettled: NonNullable<ZipStreamOptions['onSettled']>,
): Promise<Response> {
  const { tenantId, staffId } = session.user;
  const auswahl = {
    tenantId,
    clientId,
    classification: { in: [...GOBD_CLASSIFICATIONS] },
    createdAt,
  };
  const beginn = new Date();
  const data = await withTenantContext(
    { tenantId, actorId: staffId, actorType: 'STAFF' },
    async (tx) => {
      // Audit Round 15, Finding 4: expliziter tenantId-Filter zusätzlich
      // zu RLS — ein DATEV-Belege-Export enthält alle GoBD-pflichtigen
      // Originale eines Mandanten; bei RLS-Drift wäre der Schaden total.
      const client = await tx.client.findFirst({
        where: { id: clientId, tenantId },
        select: { id: true, name: true, datevNo: true },
      });
      if (!client) return null;

      // Zugriffsmodell (vertraulich-Flag / RESTRICTED): der Export enthält ALLE
      // GoBD-Originale des Mandanten — gesperrt → null → 404 (kein Existenz-
      // Leak), bevor Belege gelesen oder auditiert werden.
      if (!(await canAccessClientTx(tx, session, clientId))) return null;

      const orderBy: Prisma.DocumentOrderByWithRelationInput[] = [
        { createdAt: 'asc' },
        { id: 'asc' },
      ];
      const ids = (
        await tx.document.findMany({
          where: auswahl,
          orderBy,
          select: { id: true },
          take: MAX_BELEGE + 1,
        })
      ).map((doc) => doc.id);
      if (ids.length > MAX_BELEGE) {
        return { zuGross: `Es sind mehr als ${MAX_BELEGE.toLocaleString('de-DE')} Belege.` };
      }
      const [umfang] = await tx.$queryRaw<[{ bytes: number }]>`
        SELECT COALESCE(sum(octet_length(concat(
                 d.title, d.mime_type, v.storage_key, v.mime_type, v.sha256))), 0)::float8 AS bytes
          FROM document d
          LEFT JOIN LATERAL (
            SELECT storage_key, mime_type, sha256 FROM document_version
             WHERE document_id = d.id ORDER BY version_no DESC LIMIT 1
          ) v ON TRUE
         WHERE d.id = ANY(${ids}::uuid[])`;
      if (umfang.bytes > MAX_ANGABEN_BYTES) {
        return { zuGross: 'Die Titel und Dateiangaben der Belege sind zusammen zu lang.' };
      }
      const candidates: Beleg[] = [];
      for (let start = 0; start < ids.length; start += LADE_BLOCK) {
        const block = ids.slice(start, start + LADE_BLOCK);
        candidates.push(
          ...(await tx.document.findMany({
            where: { tenantId, id: { in: block } },
            orderBy,
            select: BELEG_SELECT,
          })),
        );
      }

      const inTrash = candidates.filter((doc) => doc.deletedAt);
      const active = candidates.filter((doc) => !doc.deletedAt);
      const docs = active.filter((doc) => isDocumentVersionReady(doc.versions[0]));
      const notReady = active.filter((doc) => !isDocumentVersionReady(doc.versions[0]));

      return { client, ids, docs, inTrash, notReady };
    },
    // Geprüft und geladen wird derselbe Stand.
    { isolationLevel: 'RepeatableRead' },
  );

  if (!data) return NextResponse.json({ error: 'not_found' }, { status: 404 });
  if ('zuGross' in data) {
    return NextResponse.json(
      {
        error: 'export_too_large',
        message: `${data.zuGross} Bitte einen kürzeren Zeitraum wählen und die Belege in mehreren Exporten abrufen.`,
      },
      { status: 413 },
    );
  }
  const { client, ids, docs, inTrash, notReady } = data;

  // P-2: Gesamt-Größe AUS DER DB summieren und cappen, BEVOR auch nur ein
  // Objekt geladen wird. Vorher zog die Schleife bis zu 1 GB in den RAM und
  // erst buildZip lehnte ab — der Speicher war da längst belegt. Muster
  // identisch zur Schwester-Route api/staff/documents/download.
  let expectedBytes = 0n;
  for (const doc of docs) {
    const v = doc.versions[0];
    if (v) expectedBytes += v.sizeBytes;
  }
  if (expectedBytes > BigInt(ZIP_MAX_TOTAL_BYTES)) {
    const e = new ZipTooLargeError(Number(expectedBytes), ZIP_MAX_TOTAL_BYTES);
    return NextResponse.json(
      {
        error: 'zip_too_large',
        message: e.message,
        totalBytes: e.totalBytes,
        limitBytes: e.limitBytes,
      },
      { status: 413 },
    );
  }

  // Was der Person fehlt, zählt die Datenbank; geladen wird davon nichts. Belege im Papierkorb
  // fehlen im Archiv jeder Person, auch der Leitung, und zählen nicht mit. Ein Beleg, der erst
  // während des Exports entstand, gilt nicht als verborgen.
  const bis = createdAt.lte && createdAt.lte < beginn ? createdAt.lte : beginn;
  const [{ hidden }] = await withSystemContext(
    tenantId,
    (tx) => tx.$queryRaw<[{ hidden: number }]>`
      SELECT count(*)::int AS hidden FROM document
       WHERE tenant_id = ${tenantId}::uuid AND client_id = ${clientId}::uuid
         AND classification::text = ANY(${[...GOBD_CLASSIFICATIONS]})
         AND created_at BETWEEN ${createdAt.gte ?? new Date(0)} AND ${bis}
         AND deleted_at IS NULL
         AND id <> ALL(${ids}::uuid[])`,
  );

  const exportedAt = new Date();
  const stand = { ausgegeben: 0 };
  const eintraege = datevBelegeEntries({
    docs,
    omitted: [
      omittedGroup('Belege im Papierkorb', inTrash),
      omittedGroup('Belege ohne bestandene Virenprüfung', notReady),
      { label: 'Belege, die Sie nicht sehen dürfen', count: hidden, titles: [] },
    ],
    client,
    exportedAt,
    exportedBy: session.user.fullName ?? session.user.email,
    from,
    to,
    signal: req.signal,
    stand,
  });
  // Der erste Beleg ist gelesen, bevor Nachweis und Antwort entstehen: Steht der Object Store,
  // kommt eine lesbare Ablehnung statt eines leeren Archivs mit Abrufnachweis.
  let erster: IteratorResult<ZipStreamEntry>;
  try {
    erster = await eintraege.next();
  } catch (error) {
    return storageFailureResponse(error, { component: COMPONENT, clientId });
  }

  const nachweis = (action: string, after: Prisma.InputJsonObject) =>
    withTenantContext({ tenantId, actorId: staffId, actorType: 'STAFF' }, (tx) =>
      evidenceService.record(tx, {
        tenantId,
        actorType: 'STAFF',
        actorId: staffId,
        action,
        resourceType: 'client',
        resourceId: clientId,
        after,
        ip: getClientIp(req.headers),
        userAgent: req.headers.get('user-agent'),
      }),
    );
  // F-18: Audit erst NACH Größen-, Eintrags- und Slot-Prüfung (Muster der
  // Schwester-Route api/staff/documents/download). Vorher stand der Eintrag in
  // der Lese-Transaktion — das Prüfprotokoll wies so auch Exporte aus, die
  // anschließend mit 413/429 abgelehnt und nie ausgeliefert wurden.
  // A10: Der Nachweis trägt wie `document.download.bulk` alle Dokument-IDs in
  // Archivreihenfolge (laufende Nummer in index.csv). Die Liste wird nicht
  // gekürzt; MAX_BELEGE begrenzt sie.
  // Ein Beleg, dessen Objekt erst beim Streamen fehlt, bleibt darin und steht
  // in index.csv als FEHLT.
  await nachweis('client.belege.export', {
    documents: docs.length,
    documentIds: docs.map((doc) => doc.id),
    omittedInTrash: inTrash.length,
    omittedNotReady: notReady.length,
    omittedHidden: hidden,
    from: from ?? null,
    to: to ?? null,
  });

  // P-03: ZIP streamen statt puffern. Die Belege werden nacheinander erst dann
  // aus S3 gelesen, wenn der Client die vorherigen Bytes abgenommen hat;
  // index.csv und manifest.txt folgen am Ende, weil sie fehlende Belege
  // ("FEHLT") und die tatsächlich gelieferte Anzahl ausweisen.
  // P-2: Der Backstop für tatsächlich gelesene Bytes (falls
  // DocumentVersion.sizeBytes von der Objektgröße abweicht) bricht den Stream
  // ab (maxSourceBytes), statt erst alles in den RAM zu laden.
  const body = createZipStream(mitErstem(erster, eintraege), {
    signal: req.signal,
    onSettled: (outcome, reason) => {
      onSettled(outcome, reason);
      if (outcome === 'completed') return;
      // Der Nachweis nennt alle Belege, und Teile des Archivs sind schon beim Empfänger.
      const fields = { component: COMPONENT, clientId, outcome, delivered: stand.ausgegeben };
      log.warn({ ...fields, err: String(reason) }, 'DATEV-Belegexport abgebrochen');
      nachweis('client.belege.export.aborted', {
        documents: docs.length,
        delivered: stand.ausgegeben,
        outcome,
      }).catch((error: unknown) =>
        log.error({ ...fields, err: String(error) }, 'DATEV-Belegexport: Abbruch ohne Nachweis'),
      );
    },
    maxEntryBytes: MAX_UPLOAD_BYTES,
    maxSourceBytes: ZIP_MAX_TOTAL_BYTES,
  });

  const zipName = `datev-belege_${(client.datevNo ?? 'mandant').replace(/[^A-Za-z0-9_-]/g, '_')}_${berlinYmd(exportedAt)}.zip`;

  // Ohne Content-Length: die Archivgröße steht erst nach dem Streamen fest.
  return new Response(body, {
    status: 200,
    headers: {
      'Content-Type': 'application/zip',
      'Content-Disposition': `attachment; filename="${zipName}"`,
      'Cache-Control': 'no-store',
    },
  });
}

const INDEX_HEADER = [
  'Lfd-Nr',
  'Datum',
  'Belegart',
  'Titel',
  'Belegnummer',
  'Betrag (EUR)',
  'Dateiname',
  'SHA-256',
]
  .map(escapeCsvCell)
  .join(';');

/** Nicht exportierte Belege, deren Anzahl und, soweit sichtbar, Titel manifest.txt nennt. */
interface OmittedGroup {
  label: string;
  count: number;
  titles: string[];
}

const omittedGroup = (label: string, docs: readonly { title: string }[]): OmittedGroup => ({
  label,
  count: docs.length,
  titles: docs.map((doc) => doc.title),
});

/**
 * Betrag als deutsche Dezimalzahl mit zwei Nachkommastellen. Die Zelle ist eine
 * Zahl und geht deshalb nicht durch den Formelschutz von escapeCsvCell: Der
 * Apostroph vor dem Minus machte Stornobeträge zu Text.
 */
function amountCell(doc: Beleg): string {
  return doc.invoiceAttachments[0]?.totalAmount?.toFixed(2).replace('.', ',') ?? '';
}

/**
 * Zeile der index.csv als Bytes: Sie bleibt bis zum Ende des Exports im Speicher, und als
 * Text zählte sie zum begrenzten JavaScript-Heap, bei seltenen Zeichen doppelt.
 */
function indexRow(doc: Beleg, seq: string, fileName: string, sha256: string): Buffer {
  const zeile = [
    escapeCsvCell(seq),
    escapeCsvCell(fmtDateShort(doc.createdAt)),
    escapeCsvCell(exportClassificationLabels[doc.classification] ?? doc.classification),
    escapeCsvCell(doc.title),
    escapeCsvCell(doc.invoiceAttachments[0]?.number),
    amountCell(doc),
    escapeCsvCell(fileName),
    escapeCsvCell(sha256),
  ].join(';');
  return Buffer.from(`\r\n${zeile}`, 'utf8');
}

/** Ausgelassene Belege als Textblock; Zeilenumbrüche im Titel bleiben einzeilig. */
function omittedLines({ label, count, titles }: OmittedGroup): string[] {
  if (count === 0) return [];
  return [
    '',
    `Nicht exportiert: ${label} (${count})`,
    ...titles.map((title) => `- ${title.replace(/\s+/g, ' ').trim()}`),
  ];
}

async function* mitErstem<T>(erster: IteratorResult<T>, rest: AsyncGenerator<T>) {
  if (!erster.done) yield erster.value;
  yield* rest;
}

const ausStuecken = (stuecke: Uint8Array[]) =>
  new ReadableStream<Uint8Array>({
    start(controller) {
      for (const stueck of stuecke) controller.enqueue(stueck);
      controller.close();
    },
  });

/**
 * Bytes der gebundenen Fassung, oder `null`: Der Object Store hat geantwortet, und der Beleg ist
 * nicht da (404) oder weicht von Größe oder SHA-256 der Fassung ab (R-05). Liegt er auf einem
 * verlorenen Volume, antwortet SeaweedFS mit 500 oder bricht die begonnene Übertragung ab. So
 * sieht auch ein Speicher aus, der eben herunterfährt; `null` gilt deshalb erst beim zweiten Mal.
 *
 * Jeder andere Fehler sagt nichts über den Beleg. Der Export liest erneut, bis seine Geduld
 * verbraucht ist, und wirft dann: Ein vorhandener Beleg darf nicht als FEHLT im Archiv stehen.
 */
async function liesBeleg(
  v: Beleg['versions'][number],
  geduld: { ms: number },
  signal: AbortSignal,
): Promise<Uint8Array[] | null> {
  let warBeschaedigt = false;
  for (;;) {
    signal.throwIfAborted();
    const beginn = Date.now();
    let begonnen = false;
    try {
      // DOC-VERSION-IMMUTABILITY-001: gebundene S3-Version, kein Key-Fallback.
      const object = await streamVerifiedObject(
        { bucket: v.storageBucket, key: v.storageKey, versionId: v.storageVersionId },
        { sizeBytes: v.sizeBytes, sha256: v.sha256 },
        { geduldig: true },
      );
      begonnen = true;
      const stuecke: Uint8Array[] = [];
      const sammeln = new WritableStream<Uint8Array>({ write: (s) => void stuecke.push(s) });
      await object.body.pipeTo(sammeln, { signal });
      return stuecke;
    } catch (error) {
      const status = storeResponseStatus(error);
      if (error instanceof StoredObjectError || status === 404) return null;
      const dauer = Date.now() - beginn;
      // Nach dem Zeitlimit reißt die Übertragung ab, weil der Speicher steht.
      const abgerissen = begonnen && dauer < S3_HINTERGRUND_TIMEOUTS.socketTimeout;
      const beschaedigt = status === 500 || abgerissen;
      geduld.ms -= dauer + ERNEUT_NACH_MS;
      if (beschaedigt && (warBeschaedigt || geduld.ms < 0)) return null;
      if (geduld.ms < 0) throw error;
      warBeschaedigt = beschaedigt;
      await new Promise((resolve) => setTimeout(resolve, ERNEUT_NACH_MS));
    }
  }
}

/**
 * P-03: Liefert die ZIP-Einträge in Archivreihenfolge. Jeder Beleg wird erst gelesen, wenn der
 * Stream den vorherigen geschrieben hat (sequentiell, um S3 nicht zu überfluten), und dann
 * ganz: Erst danach steht fest, ob er ins Archiv kommt oder im Index als FEHLT erscheint.
 */
async function* datevBelegeEntries(input: {
  docs: Beleg[];
  omitted: OmittedGroup[];
  client: { name: string; datevNo: string | null };
  exportedAt: Date;
  exportedBy: string;
  from: string | undefined;
  to: string | undefined;
  signal: AbortSignal;
  /** Zählt mit, wie viele Belege an den Stream gingen. */
  stand: { ausgegeben: number };
}): AsyncGenerator<ZipStreamEntry> {
  // UTF-8-BOM + CRLF für Excel-Kompatibilität
  const indexRows: Buffer[] = [Buffer.from(`\uFEFF${INDEX_HEADER}`, 'utf8')];
  const geduld = { ms: GEDULD_MS };
  let lfd = 0;
  for (const doc of input.docs) {
    lfd += 1;
    const v = doc.versions[0];
    if (!v) continue;
    const seq = String(lfd).padStart(4, '0');
    const stuecke = await liesBeleg(v, geduld, input.signal);
    if (!stuecke) {
      // Eintrag überspringen, im Index markieren
      indexRows.push(indexRow(doc, seq, 'FEHLT', ''));
      continue;
    }
    const originalName = filenameWithExtension(doc.title, documentVersionMime(doc, v));
    const fileName = `belege/${seq}_${sanitizeZipFileName(originalName, 80)}`;
    indexRows.push(indexRow(doc, seq, fileName, Buffer.from(v.sha256).toString('hex')));
    input.stand.ausgegeben += 1;
    yield { name: fileName, data: ausStuecken(stuecke), modifiedAt: doc.createdAt };
  }

  yield { name: 'index.csv', data: Buffer.concat(indexRows) };

  // manifest.txt — menschenlesbare Übersicht
  const manifest = [
    `Mandant: ${input.client.name}`,
    `DATEV-Nr.: ${input.client.datevNo ?? '—'}`,
    `Export erstellt: ${fmtDateTimeLong(input.exportedAt)}`,
    `Erstellt von: ${input.exportedBy}`,
    `Zeitraum: ${input.from ?? '*'} bis ${input.to ?? '*'}`,
    `Anzahl Belege: ${input.stand.ausgegeben} (von ${input.docs.length} insgesamt)`,
    ...input.omitted.flatMap(omittedLines),
    '',
    'Hinweis: Die SHA-256-Hashes hochgeladener Belege in index.csv können gegen den',
    'taxtronik-Audit-Log verifiziert werden (audit_log.action = document.upload,',
    'bei neuen Versionen document.version.add).',
    '',
  ].join('\r\n');
  yield { name: 'manifest.txt', data: Buffer.from(manifest, 'utf8') };
}
