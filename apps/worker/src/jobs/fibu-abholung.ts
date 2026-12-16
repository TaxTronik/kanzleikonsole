// =============================================================================
// Abholung von Dateien aus fibu (fibu-Anbindung F5, ADR 0016 Entscheidung 4;
// Fachkatalog: FIBU-NACHWEIS-001, ungeprüfter Entwurf). Muster:
// tcms-nachrichten.ts.
//
// Dateien, die in fibu entstehen (Rechnungen, Exporte, Prüfungsstände,
// Shop-Belege), liegen dort in einer Abholtabelle; jede Verbindung geht von
// der Konsole zu fibu. Je Tenant mit aktivem Modul (`fibu` an UND
// FIBU_DEPLOYMENT != disabled) und je Lauf höchstens einmal gleichzeitig
// (Lease in fibu_systemakteur):
//
//   1. Abruf `GET /v1/system/abholung?limit=50` mit dem Systemakteur.
//   2. Je Eintrag nach dem Stand in fibu_abholung (eine Zeile je Abhol-ID):
//      - ABGELEGT/BESTAETIGT: nur (erneut) bestätigen, nie ein zweites Dokument.
//      - ABGEWIESEN: übergehen (kein Abruf der Datei).
//      - neu/ZURUECKGESTELLT: Vorprüfung ohne Download – Nachricht (ohne
//        Zustellweg in F5), Ablageklasse fehlt oder unbekannt (Entwurf bis zum
//        Vendor-Sync, ablageklasse.ts), Mandant unbekannt oder nicht aktiv →
//        ZURUECKGESTELLT mit festem Grund, nicht bestätigen, nächster Lauf
//        prüft erneut; zu groß → ABGEWIESEN. Sonst Datei holen (Client prüft
//        Länge und SHA-256 gegen den Kopf), Kopf gegen den Eintrag prüfen
//        (Abweichung → ABGEWIESEN), wie ein Upload ablegen (fibu/ablage.ts:
//        ClamAV, Stufe GOBD, Object-Lock, Journal, Dokument, Bindung,
//        Prüfeintrag; Virenfund → ABGEWIESEN), dann bestätigen.
//   3. Bestätigen `POST …/:id/bestaetigung` mit Dokument, Version und SHA-256:
//      2xx → BESTAETIGT, Bindung „von fibu angenommen“; 409
//      VORGANG_ABGESCHLOSSEN (andere Bestätigung) bzw. 404 (Abholung unbekannt)
//      → Bindung freigeben (NICHT_ANGENOMMEN bzw. ENTFERNT) und ABGEWIESEN, mit
//      Prüfeintrag; jeder andere Fehler lässt ABGELEGT stehen.
//   4. Nachführung: ABGELEGT-Zeilen, die der Abruf nicht mehr zeigt (etwa nach
//      verlorener Antwort auf die Bestätigung), werden erneut bestätigt.
//
// Idempotenz: Schlüssel ist die Abhol-ID (eindeutig in fibu_abholung und in
// fibu_document_reference je Tenant). Ein Absturz zwischen Ablage und
// Bestätigung hinterlässt ABGELEGT mit Bindung; der nächste Lauf bestätigt
// nur. Ein Absturz vor dem Commit hinterlässt nur eine offene
// Speicherabsicht, die der Cleanup-Worker auflöst.
//
// Nie im Log: Dateiname, Betreff, Text, Bytes, Mandanten-IDs. Geloggt werden
// Tenant, Abhol-ID, Art, Quelle, Ablageklasse, fester Grund und Fehlerklasse.
// =============================================================================

import type { Prisma } from '@prisma/client';
import {
  FibuFehler,
  FibuKonflikt,
  FibuNichtBerechtigt,
  FibuNichtGefunden,
  FibuNichtVerfuegbar,
  FibuProtokollFehler,
  FibuUngueltig,
} from '@taxtronik/fibu-client';
import { MAX_UPLOAD_BYTES, UploadRejectedError } from '@taxtronik/storage';
import { ablageklasseVon } from '../fibu/ablageklasse';
import {
  FIBU_ABHOL_AKTIONEN,
  legeDateiAb,
  mandantMangel,
  referenzVon,
  type AbholAudit,
  type AbholReferenz,
  type AbholSpeicher,
} from '../fibu/ablage';
import type { AbholDatei, AbholEintrag, FibuAbholdienst } from '../fibu/dienst';
import { beanspruche, type Abhollauf, type LeaseDb } from '../fibu/systemakteur';

/** Einträge je Abruf (Vertrag: 1–100). */
export const FIBU_ABHOL_LIMIT = 50;
/** Größte Datei, die die Konsole ablegt (Grenze des Uploads). */
export const FIBU_ABHOL_MAX_BYTES = MAX_UPLOAD_BYTES;

/** Gründe für ZURUECKGESTELLT (CHECK fibu_abholung_grund_check). */
export type ZurueckGrund =
  | 'MANDANT_UNBEKANNT'
  | 'MANDANT_INAKTIV'
  | 'ABLAGEKLASSE_UNBEKANNT'
  | 'NACHRICHT_NICHT_UNTERSTUETZT';
/** Gründe für ABGEWIESEN vor der Ablage. */
export type AbweisGrund = 'VIRUS' | 'DATEI_ABWEICHUNG' | 'ZU_GROSS';

type Db = Prisma.TransactionClient;

export interface FibuAbholDeps {
  /** Owner-Client: Tenants, Lease, Abholstand. */
  db: LeaseDb & Pick<Db, 'tenant' | 'fibuAbholung'>;
  /** Tenant-Transaktion (Owner, Tenant-Kontext SYSTEM) für Ablage und Zustandswechsel. */
  runAtomic: <T>(tenantId: string, fn: (tx: Db) => Promise<T>) => Promise<T>;
  /** Modul `fibu` an UND Dienst konfiguriert (isWorkerFibuActive). */
  istAktiv: (tenantId: string) => Promise<boolean>;
  /** Abholdienst über den Systemclient; `null` = fibu nicht konfiguriert. */
  abholdienst: () => FibuAbholdienst | null;
  speicher: AbholSpeicher;
  audit: AbholAudit;
  log: {
    info(obj: Record<string, unknown>, msg: string): void;
    warn(obj: Record<string, unknown>, msg: string): void;
    error(obj: Record<string, unknown>, msg: string): void;
  };
}

export interface FibuAbholErgebnis {
  tenants: number;
  /** Tenants, deren Lauf ein anderer Lauf hielt. */
  gesperrt: number;
  abgerufen: number;
  abgelegt: number;
  bestaetigt: number;
  zurueckgestellt: number;
  abgewiesen: number;
  /** Schon abgewiesene Einträge, die fibu weiter listet (kein Abruf). */
  uebergangen: number;
  /** Abruf, Ablage oder Bestätigung gescheitert (nächster Lauf). */
  fehler: number;
}

function leeresErgebnis(): FibuAbholErgebnis {
  return {
    tenants: 0,
    gesperrt: 0,
    abgerufen: 0,
    abgelegt: 0,
    bestaetigt: 0,
    zurueckgestellt: 0,
    abgewiesen: 0,
    uebergangen: 0,
    fehler: 0,
  };
}

/** Log-Felder eines Fehlers: Klasse, Status und Code, nie Inhalte des Dienstes. */
export function fehlerFelder(fehler: unknown): Record<string, string | number | null> {
  if (fehler instanceof FibuFehler) {
    return {
      fehler: fehler.name,
      status: fehler.status,
      code: fehler.code,
      fibuRequestId: fehler.requestId,
      ...(fehler instanceof FibuNichtVerfuegbar ||
      fehler instanceof FibuProtokollFehler ||
      fehler instanceof FibuNichtBerechtigt
        ? { grund: fehler.grund }
        : {}),
      ...(fehler instanceof FibuKonflikt ? { konflikt: fehler.konflikt } : {}),
      ...(fehler instanceof FibuUngueltig ? { lokal: fehler.lokal ? 1 : 0 } : {}),
    };
  }
  if (fehler instanceof UploadRejectedError) return { fehler: fehler.name, grund: fehler.reason };
  return { fehler: fehler instanceof Error ? fehler.name : 'unbekannt' };
}

/** Gemeinsamer Zustand eines Laufs für einen Tenant. */
interface TenantLauf {
  deps: FibuAbholDeps;
  tenantId: string;
  dienst: FibuAbholdienst;
  lauf: Abhollauf;
  ergebnis: FibuAbholErgebnis;
}

interface Stand {
  status: 'ABGELEGT' | 'BESTAETIGT' | 'ZURUECKGESTELLT' | 'ABGEWIESEN';
  documentReferenceId: string | null;
}

async function ladeStand(t: TenantLauf, abholungId: string): Promise<Stand | null> {
  const zeile = await t.deps.db.fibuAbholung.findUnique({
    where: { tenantId_abholungId: { tenantId: t.tenantId, abholungId } },
    select: { status: true, documentReferenceId: true },
  });
  return zeile as Stand | null;
}

/**
 * Hält ZURUECKGESTELLT bzw. ABGEWIESEN mit festem Grund fest (vor jeder
 * Ablage). Eine abgelegte oder abgeschlossene Zeile bleibt unverändert.
 */
async function vermerke(
  t: TenantLauf,
  eintrag: AbholEintrag,
  status: 'ZURUECKGESTELLT' | 'ABGEWIESEN',
  grund: ZurueckGrund | AbweisGrund,
): Promise<void> {
  await t.deps.db.$executeRaw`
    INSERT INTO fibu_abholung (tenant_id, abholung_id, art, status, grund)
    VALUES (${t.tenantId}::uuid, ${eintrag.id}::uuid, ${eintrag.art}, ${status}, ${grund})
    ON CONFLICT (tenant_id, abholung_id) DO UPDATE
      SET status = EXCLUDED.status, grund = EXCLUDED.grund,
          versuche = fibu_abholung.versuche + 1, geprueft_am = clock_timestamp()
      WHERE fibu_abholung.status = 'ZURUECKGESTELLT'`;
  if (status === 'ABGEWIESEN') t.ergebnis.abgewiesen += 1;
  else t.ergebnis.zurueckgestellt += 1;
  const felder = {
    tenantId: t.tenantId,
    abholungId: eintrag.id,
    art: eintrag.art,
    ...(eintrag.art === 'DATEI' ? { quelle: eintrag.quelle } : {}),
    grund,
  };
  if (status === 'ABGEWIESEN') {
    t.deps.log.error(felder, 'fibu-abholung: Datei abgewiesen (nicht abgelegt, nicht bestätigt)');
  } else {
    t.deps.log.warn(
      felder,
      'fibu-abholung: zurückgestellt (nicht bestätigt, nächster Lauf prüft erneut)',
    );
  }
}

/**
 * Bestätigung bei fibu (außerhalb jeder Transaktion), danach der
 * Zustandswechsel in einer Transaktion: BESTAETIGT und „angenommen“ bzw. bei
 * 409/404 Freigabe der Bindung (lehneAb). Andere Fehler: ABGELEGT bleibt.
 */
async function bestaetige(
  t: TenantLauf,
  abholungId: string,
  referenz: AbholReferenz,
): Promise<void> {
  const { deps, tenantId, lauf } = t;
  try {
    await t.dienst.bestaetigen(lauf.akteur, abholungId, {
      art: 'DATEI',
      dokument: {
        dokumentId: referenz.dokumentId,
        versionId: referenz.versionId,
        sha256: referenz.sha256,
      },
    });
  } catch (fehler) {
    if (fehler instanceof FibuKonflikt || fehler instanceof FibuNichtGefunden) {
      await lehneAb(t, abholungId, referenz, fehler instanceof FibuKonflikt);
      return;
    }
    t.ergebnis.fehler += 1;
    deps.log.warn(
      { tenantId, abholungId, ...fehlerFelder(fehler) },
      'fibu-abholung: Bestätigung gescheitert (nächster Lauf bestätigt erneut)',
    );
    return;
  }
  await deps.runAtomic(tenantId, async (tx) => {
    await tx.$executeRaw`
      UPDATE fibu_document_reference
         SET fibu_angenommen_am = clock_timestamp()
       WHERE id = ${referenz.referenzId}::uuid
         AND fibu_angenommen_am IS NULL AND released_at IS NULL`;
    await tx.$executeRaw`
      UPDATE fibu_abholung
         SET status = 'BESTAETIGT', bestaetigt_am = clock_timestamp(), geprueft_am = clock_timestamp()
       WHERE tenant_id = ${tenantId}::uuid AND abholung_id = ${abholungId}::uuid
         AND status = 'ABGELEGT'`;
  });
  t.ergebnis.bestaetigt += 1;
}

/**
 * 409 VORGANG_ABGESCHLOSSEN (fibu führt eine andere Bestätigung) bzw. 404
 * (Abholung dort unbekannt): fibu verweist nicht auf dieses Dokument. Die
 * Bindung wird mit Grund freigegeben, der Abholstand abgeschlossen; das
 * Dokument bleibt (GoBD-gesperrt) in der Ablage.
 */
async function lehneAb(
  t: TenantLauf,
  abholungId: string,
  referenz: AbholReferenz,
  konflikt: boolean,
): Promise<void> {
  const { deps, tenantId, lauf } = t;
  const grund = konflikt ? 'BESTAETIGUNG_ABGELEHNT' : 'ABHOLUNG_UNBEKANNT';
  const releaseReason = konflikt ? 'NICHT_ANGENOMMEN' : 'ENTFERNT';
  const abgeschlossen = await deps.runAtomic(tenantId, async (tx) => {
    // Nur eine abgelegte, noch nicht bestätigte Abholung; hat fibu schon
    // angenommen (BESTAETIGT), widerspricht die Antwort und bleibt zur Klärung.
    const geaendert = await tx.$executeRaw`
      UPDATE fibu_abholung
         SET status = 'ABGEWIESEN', grund = ${grund}, geprueft_am = clock_timestamp()
       WHERE tenant_id = ${tenantId}::uuid AND abholung_id = ${abholungId}::uuid
         AND status = 'ABGELEGT'`;
    if (geaendert !== 1) return false;
    await tx.$executeRaw`
      UPDATE fibu_document_reference
         SET released_at = clock_timestamp(), released_by = ${lauf.akteurId}::uuid,
             release_reason = ${releaseReason}
       WHERE id = ${referenz.referenzId}::uuid AND released_at IS NULL`;
    await deps.audit(tx, {
      tenantId,
      actorType: 'SYSTEM',
      actorId: lauf.akteurId,
      action: FIBU_ABHOL_AKTIONEN.freigeben,
      resourceType: 'fibu_document_reference',
      resourceId: referenz.referenzId,
      after: { abholungId, documentId: referenz.dokumentId, releaseReason },
    });
    return true;
  });
  if (!abgeschlossen) {
    t.ergebnis.fehler += 1;
    deps.log.error(
      { tenantId, abholungId, grund },
      'fibu-abholung: fibu weist eine schon angenommene Bestätigung ab; Bindung bleibt, Klärung nötig',
    );
    return;
  }
  t.ergebnis.abgewiesen += 1;
  deps.log.error(
    { tenantId, abholungId, grund },
    'fibu-abholung: Bestätigung von fibu abgewiesen; Bindung freigegeben, Dokument bleibt',
  );
}

/** Vorprüfung einer Datei ohne Download: Grund für ZURUECKGESTELLT/ABGEWIESEN oder `null`. */
async function vorpruefung(
  t: TenantLauf,
  eintrag: AbholDatei,
): Promise<{ status: 'ZURUECKGESTELLT' | 'ABGEWIESEN'; grund: ZurueckGrund | AbweisGrund } | null> {
  if (ablageklasseVon(eintrag) === null) {
    return { status: 'ZURUECKGESTELLT', grund: 'ABLAGEKLASSE_UNBEKANNT' };
  }
  const mangel = await t.deps.runAtomic(t.tenantId, (tx) =>
    mandantMangel(tx, t.tenantId, eintrag.mandantId),
  );
  if (mangel) return { status: 'ZURUECKGESTELLT', grund: mangel };
  if (eintrag.bytes > FIBU_ABHOL_MAX_BYTES) return { status: 'ABGEWIESEN', grund: 'ZU_GROSS' };
  return null;
}

/** Holt, prüft und legt eine Datei ab; `null` = nicht abgelegt (vermerkt oder Fehler). */
async function holeUndLegeAb(t: TenantLauf, eintrag: AbholDatei): Promise<AbholReferenz | null> {
  const { deps, tenantId, lauf } = t;
  const klasse = ablageklasseVon(eintrag)!;
  let datei;
  try {
    datei = await t.dienst.datei(lauf.akteur, eintrag.id, FIBU_ABHOL_MAX_BYTES);
  } catch (fehler) {
    // Bytes passen nicht zum Kopf des Dienstes: nie ablegen.
    if (fehler instanceof FibuProtokollFehler && fehler.grund === 'DATEI_INHALT') {
      await vermerke(t, eintrag, 'ABGEWIESEN', 'DATEI_ABWEICHUNG');
      return null;
    }
    t.ergebnis.fehler += 1;
    deps.log.warn(
      { tenantId, abholungId: eintrag.id, ...fehlerFelder(fehler) },
      'fibu-abholung: Datei nicht geholt (nächster Lauf)',
    );
    return null;
  }
  const { kopf } = datei;
  if (
    kopf.sha256 !== eintrag.sha256 ||
    kopf.bytes !== eintrag.bytes ||
    kopf.mime !== eintrag.mime ||
    kopf.dateiname !== eintrag.dateiname
  ) {
    await vermerke(t, eintrag, 'ABGEWIESEN', 'DATEI_ABWEICHUNG');
    return null;
  }
  try {
    const ablage = await legeDateiAb(
      { speicher: deps.speicher, runAtomic: deps.runAtomic, audit: deps.audit },
      { tenantId, akteurId: lauf.akteurId, eintrag, klasse, bytes: Buffer.from(datei.bytes) },
    );
    if (ablage.art === 'mandant') {
      await vermerke(t, eintrag, 'ZURUECKGESTELLT', ablage.grund);
      return null;
    }
    if (ablage.art === 'abgelegt') {
      t.ergebnis.abgelegt += 1;
      deps.log.info(
        { tenantId, abholungId: eintrag.id, quelle: eintrag.quelle, ablageklasse: klasse },
        'fibu-abholung: Datei abgelegt',
      );
    }
    return ablage.referenz;
  } catch (fehler) {
    if (fehler instanceof UploadRejectedError && fehler.reason === 'INFECTED') {
      await vermerke(t, eintrag, 'ABGEWIESEN', 'VIRUS');
      return null;
    }
    if (fehler instanceof UploadRejectedError && fehler.reason === 'TOO_LARGE') {
      await vermerke(t, eintrag, 'ABGEWIESEN', 'ZU_GROSS');
      return null;
    }
    // Scan nicht möglich, Speicher oder Datenbank: nichts bestätigt, nächster Lauf.
    t.ergebnis.fehler += 1;
    deps.log.error(
      { tenantId, abholungId: eintrag.id, ...fehlerFelder(fehler) },
      'fibu-abholung: Ablage gescheitert (nächster Lauf)',
    );
    return null;
  }
}

/** Ein Eintrag des Abrufs nach seinem Stand. */
async function verarbeite(t: TenantLauf, eintrag: AbholEintrag): Promise<void> {
  const stand = await ladeStand(t, eintrag.id);
  if (stand?.status === 'ABGEWIESEN') {
    t.ergebnis.uebergangen += 1;
    return;
  }
  if (stand?.documentReferenceId) {
    // Abgelegt (oder bestätigt, aber von fibu weiter gelistet): nur bestätigen.
    const referenz = await t.deps.runAtomic(t.tenantId, (tx) =>
      referenzVon(tx, stand.documentReferenceId!),
    );
    await bestaetige(t, eintrag.id, referenz);
    return;
  }
  // Nachrichten an das Portal-Postfach haben in F5 keinen Zustellweg im
  // Worker (ohne Ablageklasse ist eine Nachricht richtig; offen für F6).
  if (eintrag.art === 'NACHRICHT') {
    await vermerke(t, eintrag, 'ZURUECKGESTELLT', 'NACHRICHT_NICHT_UNTERSTUETZT');
    return;
  }
  const vorab = await vorpruefung(t, eintrag);
  if (vorab) {
    await vermerke(t, eintrag, vorab.status, vorab.grund);
    return;
  }
  const referenz = await holeUndLegeAb(t, eintrag);
  if (referenz) await bestaetige(t, eintrag.id, referenz);
}

/** Abruf und je Eintrag Verarbeitung; `false`, wenn der Lauf abbricht. */
async function verarbeiteAbruf(t: TenantLauf): Promise<{ gesehen: Set<string>; weiter: boolean }> {
  const { deps, tenantId, ergebnis } = t;
  const gesehen = new Set<string>();
  let eintraege: AbholEintrag[];
  try {
    eintraege = await t.dienst.holen(t.lauf.akteur, FIBU_ABHOL_LIMIT);
  } catch (fehler) {
    ergebnis.fehler += 1;
    deps.log.warn({ tenantId, ...fehlerFelder(fehler) }, 'fibu-abholung: Abruf gescheitert');
    return { gesehen, weiter: false };
  }
  ergebnis.abgerufen += eintraege.length;
  for (const eintrag of eintraege) {
    if (!(await t.lauf.bestaetigen())) {
      deps.log.warn({ tenantId }, 'fibu-abholung: Lease verloren, Lauf beendet');
      return { gesehen, weiter: false };
    }
    gesehen.add(eintrag.id);
    try {
      await verarbeite(t, eintrag);
    } catch (fehler) {
      ergebnis.fehler += 1;
      deps.log.error(
        { tenantId, abholungId: eintrag.id, art: eintrag.art, ...fehlerFelder(fehler) },
        'fibu-abholung: Eintrag nicht verarbeitet (nächster Lauf)',
      );
    }
  }
  return { gesehen, weiter: true };
}

/** Abgelegte, noch nicht bestätigte Zeilen ohne erneuten Abruf bestätigen. */
async function fuehreNach(t: TenantLauf, gesehen: ReadonlySet<string>): Promise<void> {
  const { deps, tenantId, ergebnis } = t;
  const offen = await deps.db.fibuAbholung.findMany({
    where: { tenantId, status: 'ABGELEGT', abholungId: { notIn: [...gesehen] } },
    select: { abholungId: true, documentReferenceId: true },
    orderBy: [{ erstmalsAm: 'asc' }, { id: 'asc' }],
    take: FIBU_ABHOL_LIMIT,
  });
  for (const z of offen) {
    if (!(await t.lauf.bestaetigen())) {
      deps.log.warn({ tenantId }, 'fibu-abholung: Lease verloren, Lauf beendet');
      return;
    }
    try {
      const referenz = await deps.runAtomic(tenantId, (tx) =>
        referenzVon(tx, z.documentReferenceId!),
      );
      await bestaetige(t, z.abholungId, referenz);
    } catch (fehler) {
      ergebnis.fehler += 1;
      deps.log.error(
        { tenantId, abholungId: z.abholungId, ...fehlerFelder(fehler) },
        'fibu-abholung: Nachführung gescheitert',
      );
    }
  }
}

/** Ein Lauf für einen Tenant (Lease, Abruf, je Eintrag Ablage und Bestätigung, Nachführung). */
export async function holeTenantAb(
  deps: FibuAbholDeps,
  tenantId: string,
  ergebnis: FibuAbholErgebnis,
): Promise<void> {
  const dienst = deps.abholdienst();
  if (!dienst || !(await deps.istAktiv(tenantId))) return;
  ergebnis.tenants += 1;
  const lauf = await beanspruche(deps.db, tenantId);
  if (!lauf) {
    ergebnis.gesperrt += 1;
    return;
  }
  const t: TenantLauf = { deps, tenantId, dienst, lauf, ergebnis };
  try {
    const abruf = await verarbeiteAbruf(t);
    if (abruf.weiter) await fuehreNach(t, abruf.gesehen);
  } finally {
    await lauf.freigeben().catch(() => undefined);
  }
}

/** Ein Lauf über alle Tenants (Regelbetrieb) oder genau einen. */
export async function holeFibuAbholungenAb(
  deps: FibuAbholDeps,
  input: { tenantId?: string } = {},
): Promise<FibuAbholErgebnis> {
  const ergebnis = leeresErgebnis();
  if (!deps.abholdienst()) return ergebnis;
  const tenantIds = input.tenantId
    ? [input.tenantId]
    : (await deps.db.tenant.findMany({ select: { id: true }, orderBy: { id: 'asc' } })).map(
        (t) => t.id,
      );
  for (const tenantId of tenantIds) {
    try {
      await holeTenantAb(deps, tenantId, ergebnis);
    } catch (fehler) {
      ergebnis.fehler += 1;
      deps.log.error({ tenantId, ...fehlerFelder(fehler) }, 'fibu-abholung: Lauf gescheitert');
    }
  }
  return ergebnis;
}
