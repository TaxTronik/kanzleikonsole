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
//   0. Zustand der Mandanten melden (`meldeZustand`, fibu-stammdaten.ts), dann
//      erst abholen: fibu nimmt die Dateien ruhender und anonymisierter
//      Mandanten aus der Liste (FP-A5-02). Scheitert die Meldung, holt der Lauf
//      trotzdem ab.
//   1. Abruf `GET /v1/system/abholung?limit=50` mit dem Systemakteur, danach
//      jede weitere Seite mit `nach` = ID des letzten Eintrags, bis eine Seite
//      nicht voll ist. Was die Konsole zurückstellt, steht weiter vorn in der
//      Liste und hält die Einträge dahinter nicht auf (FP-A5-02, FP-A9-02). Nach
//      FIBU_ABHOL_BUDGET_MS je Tenant endet das Blättern; der nächste Lauf setzt
//      hinter dem letzten Eintrag fort, sonst beginnt jeder Lauf vorn. Kennt
//      fibu die Fortsetzung nicht (400 am Feld `nach`, etwa nach einer
//      Wiederherstellung), beginnt der Lauf einmal vorn.
//   2. Je Eintrag nach dem Stand in fibu_abholung (eine Zeile je Abhol-ID):
//      - ABGELEGT/BESTAETIGT: nur (erneut) bestätigen, nie ein zweites Dokument.
//      - ABGEWIESEN von der Konsole (ZU_GROSS, VIRUS, DATEI_ABWEICHUNG,
//        ABLAGEKLASSE_UNBEKANNT): fibu listet die Datei weiter, also ist die
//        Abweisung dort noch nicht vermerkt → erneut melden (kein Abruf der
//        Datei). Von fibu abgelehnte Bestätigungen: übergehen.
//      - neu/ZURUECKGESTELLT: Vorprüfung ohne Download – Mandant unbekannt
//        oder nicht aktiv → ZURUECKGESTELLT mit festem Grund, nicht
//        bestätigen, nächster Lauf prüft erneut. Eine Nachricht an das
//        Portal-Postfach bleibt zurückgestellt (NACHRICHT_NICHT_UNTERSTUETZT):
//        Das Postfach der Konsole kennt nur Kontakte und Kanzleipersonen als
//        Autor, Threads beginnt nur ein Kontakt, und ein Systemakteur darf
//        keine Nachricht schreiben (app.portal_inbox_guard; Befund F6, ohne
//        Migration nicht zustellbar). Vorab geprüft wird der Thread: Gehört
//        `threadId` nicht zum Mandanten der Nachricht (oder nicht zu diesem
//        Tenant), wird sie nie zugestellt und als Fehler protokolliert
//        (Befund THREAD_FREMD; der Vertrag kennt für Nachrichten keine
//        Abweisung). Unbekannte Ablageklasse oder größer als
//        MAX_ABHOLUNG_BYTES (Vertrag, 25 MiB = MAX_UPLOAD_BYTES) → ABGEWIESEN.
//        Sonst Datei holen (Client prüft Länge und SHA-256 gegen den Kopf),
//        Kopf gegen den Eintrag prüfen (Abweichung → ABGEWIESEN), wie ein
//        Upload ablegen (fibu/ablage.ts: ClamAV, Stufe GOBD, Object-Lock,
//        Journal, Dokument, Bindung, Prüfeintrag; Virenfund → ABGEWIESEN),
//        dann bestätigen.
//   2a. Jede endgültige Abweisung der Konsole meldet der Job an fibu
//       (`POST …/:id/abweisung` mit festem Grund des Vertrags: ZU_GROSS,
//       SCHADSOFTWARE, KLASSE_UNBEKANNT, HASH_ABWEICHUNG). Scheitert die
//       Meldung, bleibt ABGEWIESEN stehen und der nächste Lauf meldet erneut,
//       solange fibu die Datei listet (fibu ist bei gleichem Grund idempotent).
//   3. Bestätigen `POST …/:id/bestaetigung` mit Dokument, Version, SHA-256 und
//      Ablageklasse:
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
// Rückstand (`rueckstand`, unter /staff/admin/jobs): Einträge, die fibu nach dem
// Lauf weiter führt: zurückgestellt, gescheitert, zur Klärung oder vor dem Ende
// des Zeitbudgets nicht mehr erreicht (von der letzten abgerufenen Seite). Eine
// zurückgestellte Abholung schreibt nur beim ersten Mal und bei neuem Grund eine
// Logzeile.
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
import { MAX_ABHOLUNG_BYTES } from '@taxtronik/fibu-contract';
import { UploadRejectedError } from '@taxtronik/storage';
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
import type {
  AbholAbweisungsgrund,
  AbholDatei,
  AbholEintrag,
  AbholNachricht,
  FibuAbholdienst,
} from '../fibu/dienst';
import { unterLease, type Abhollauf, type LeaseDb } from '../fibu/systemakteur';

/** Einträge je Seite des Abrufs (Vertrag: 1–100). */
export const FIBU_ABHOL_LIMIT = 50;
/** So lange blättert ein Lauf je Tenant; danach setzt der nächste Lauf fort. */
export const FIBU_ABHOL_BUDGET_MS = 2 * 60_000;
/**
 * Größte Datei, die die Konsole aus fibu ablegt: die Grenze des Vertrags (eine
 * Quelle mit fibu). Sie entspricht MAX_UPLOAD_BYTES der Konsole (clamd
 * StreamMaxLength 25M); ein Test prüft die Gleichheit.
 */
export const FIBU_ABHOL_MAX_BYTES = MAX_ABHOLUNG_BYTES;

/** Gründe für ZURUECKGESTELLT (CHECK fibu_abholung_grund_check). */
export type ZurueckGrund = 'MANDANT_UNBEKANNT' | 'MANDANT_INAKTIV' | 'NACHRICHT_NICHT_UNTERSTUETZT';
/**
 * Befund einer zurückgestellten Nachricht, nur im Log (die Spalte `grund`
 * kennt dafür keinen Code): Thread unbekannt oder eines anderen Mandanten,
 * Thread nicht mehr offen, sonst fehlt der Zustellweg in das Postfach.
 */
export type NachrichtBefund = 'THREAD_FREMD' | 'THREAD_GESCHLOSSEN' | 'ZUSTELLWEG_FEHLT';
/** Gründe für ABGEWIESEN vor der Ablage (Entscheidung der Konsole, an fibu gemeldet). */
export type AbweisGrund = 'VIRUS' | 'DATEI_ABWEICHUNG' | 'ZU_GROSS' | 'ABLAGEKLASSE_UNBEKANNT';

/** Grund der Konsole → fester Grund des Vertrags für die Meldung an fibu. */
export const ABWEISUNG_AN_FIBU = {
  ZU_GROSS: 'ZU_GROSS',
  VIRUS: 'SCHADSOFTWARE',
  ABLAGEKLASSE_UNBEKANNT: 'KLASSE_UNBEKANNT',
  DATEI_ABWEICHUNG: 'HASH_ABWEICHUNG',
} as const satisfies Readonly<Record<AbweisGrund, AbholAbweisungsgrund>>;

function istEigeneAbweisung(grund: string | null): grund is AbweisGrund {
  return grund !== null && Object.hasOwn(ABWEISUNG_AN_FIBU, grund);
}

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
  /** Meldet abweichende Zustände der Mandanten vor dem Abruf (meldeZustaende). */
  meldeZustand: (lauf: Abhollauf) => Promise<{ gesendet: number; fehler: number }>;
  /** Letzter Eintrag (ID) je Tenant, wenn der vorige Lauf das Zeitbudget verbraucht hat. */
  fortsetzung: Map<string, string>;
  /** Uhr des Zeitbudgets (Tests); Vorgabe Date.now. */
  jetzt?: () => number;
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
  /** Abweisungen der Konsole, die fibu vermerkt hat (auch erneut gemeldete). */
  abweisungGemeldet: number;
  /** Von fibu abgelehnte Bestätigungen, die fibu weiter listet (kein Abruf). */
  uebergangen: number;
  /** Vor dem Abruf gemeldete Zustände von Mandanten. */
  zustandGemeldet: number;
  /** Meldung, Abruf, Ablage oder Bestätigung gescheitert (nächster Lauf). */
  fehler: number;
  /** Einträge, die fibu nach dem Lauf weiter führt (Kopf). */
  rueckstand: number;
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
    abweisungGemeldet: 0,
    uebergangen: 0,
    zustandGemeldet: 0,
    fehler: 0,
    rueckstand: 0,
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
  /** Abholungen, die fibu nach diesem Lauf nicht mehr führt. */
  erledigt: Set<string>;
  /** Abholungen, deren Bestätigung in diesem Lauf gescheitert ist. */
  gescheitert: Set<string>;
  /** Der Lauf hat schon einmal vorn neu begonnen (Fortsetzung unbekannt). */
  neuBegonnen: boolean;
}

interface Stand {
  status: 'ABGELEGT' | 'BESTAETIGT' | 'ZURUECKGESTELLT' | 'ABGEWIESEN';
  grund: string | null;
  documentReferenceId: string | null;
}

async function ladeStand(t: TenantLauf, abholungId: string): Promise<Stand | null> {
  const zeile = await t.deps.db.fibuAbholung.findUnique({
    where: { tenantId_abholungId: { tenantId: t.tenantId, abholungId } },
    select: { status: true, grund: true, documentReferenceId: true },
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
  angaben: { befund?: NachrichtBefund | null; bekannt?: boolean } = {},
): Promise<void> {
  const { befund = null, bekannt = false } = angaben;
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
    ...(befund ? { befund } : {}),
  };
  if (status === 'ABGEWIESEN') {
    t.deps.log.error(felder, 'fibu-abholung: Datei abgewiesen (nicht abgelegt, nicht bestätigt)');
    if (istEigeneAbweisung(grund)) await meldeAbweisung(t, eintrag.id, grund);
  } else if (!bekannt) {
    t.deps.log.warn(
      felder,
      'fibu-abholung: zurückgestellt (nicht bestätigt, nächster Lauf prüft erneut)',
    );
  }
}

/**
 * Meldet eine endgültige Abweisung der Konsole an fibu (außerhalb jeder
 * Transaktion). Scheitert sie, bleibt ABGEWIESEN stehen; der nächste Lauf
 * meldet erneut, solange fibu die Datei listet. 409 (schon bestätigt oder mit
 * anderem Grund abgewiesen) widerspricht dem Stand der Konsole und bleibt zur
 * Klärung im Fehlerprotokoll.
 */
async function meldeAbweisung(
  t: TenantLauf,
  abholungId: string,
  grund: AbweisGrund,
): Promise<void> {
  const fibuGrund = ABWEISUNG_AN_FIBU[grund];
  try {
    await t.dienst.abweisen(t.lauf.akteur, abholungId, fibuGrund);
  } catch (fehler) {
    t.ergebnis.fehler += 1;
    // Eigener Schlüssel: `grund` belegen die Fehlerfelder des Clients.
    const felder = {
      tenantId: t.tenantId,
      abholungId,
      ...fehlerFelder(fehler),
      abweisung: fibuGrund,
    };
    if (fehler instanceof FibuKonflikt || fehler instanceof FibuNichtGefunden) {
      t.deps.log.error(felder, 'fibu-abholung: fibu nimmt die Abweisung nicht an; Klärung nötig');
    } else {
      t.deps.log.warn(
        felder,
        'fibu-abholung: Abweisung nicht gemeldet (nächster Lauf meldet erneut)',
      );
    }
    return;
  }
  t.erledigt.add(abholungId);
  t.ergebnis.abweisungGemeldet += 1;
  t.deps.log.info(
    { tenantId: t.tenantId, abholungId, abweisung: fibuGrund },
    'fibu-abholung: Abweisung an fibu gemeldet',
  );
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
      klasse: referenz.klasse,
    });
  } catch (fehler) {
    if (fehler instanceof FibuKonflikt || fehler instanceof FibuNichtGefunden) {
      await lehneAb(t, abholungId, referenz, fehler instanceof FibuKonflikt);
      return;
    }
    t.gescheitert.add(abholungId);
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
  t.erledigt.add(abholungId);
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
  t.erledigt.add(abholungId);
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
    return { status: 'ABGEWIESEN', grund: 'ABLAGEKLASSE_UNBEKANNT' };
  }
  const mangel = await t.deps.runAtomic(t.tenantId, (tx) =>
    mandantMangel(tx, t.tenantId, eintrag.mandantId),
  );
  if (mangel) return { status: 'ZURUECKGESTELLT', grund: mangel };
  if (eintrag.bytes > FIBU_ABHOL_MAX_BYTES) return { status: 'ABGEWIESEN', grund: 'ZU_GROSS' };
  return null;
}

/**
 * Vorprüfung einer Nachricht in einer Tenant-Transaktion: Mandant wie bei
 * Dateien, dann der Thread (nur in diesem Tenant gesucht; ein Thread eines
 * anderen Tenants ist von einem unbekannten nicht zu unterscheiden).
 */
async function pruefeNachricht(
  t: TenantLauf,
  eintrag: AbholNachricht,
): Promise<{ grund: ZurueckGrund; befund: NachrichtBefund | null }> {
  return t.deps.runAtomic(t.tenantId, async (tx) => {
    const mangel = await mandantMangel(tx, t.tenantId, eintrag.mandantId);
    if (mangel) return { grund: mangel, befund: null };
    let befund: NachrichtBefund = 'ZUSTELLWEG_FEHLT';
    if (eintrag.threadId !== null) {
      const thread = await tx.portalInboxThread.findFirst({
        where: { id: eintrag.threadId, tenantId: t.tenantId },
        select: { clientId: true, status: true },
      });
      if (!thread || thread.clientId !== eintrag.mandantId) befund = 'THREAD_FREMD';
      else if (thread.status !== 'OPEN') befund = 'THREAD_GESCHLOSSEN';
    }
    return { grund: 'NACHRICHT_NICHT_UNTERSTUETZT', befund };
  });
}

/**
 * Nachricht an das Portal-Postfach: zurückstellen (kein Zustellweg, siehe
 * Kopf). Ein fremder Thread ist ein Befund: Die Nachricht ginge sonst an
 * einen anderen Mandanten; sie wird nie zugestellt und als Fehler
 * protokolliert (ohne Thread-, Mandanten-ID, Betreff oder Text).
 */
async function stelleNachrichtZurueck(
  t: TenantLauf,
  eintrag: AbholNachricht,
  stand: Stand | null,
): Promise<void> {
  const { grund, befund } = await pruefeNachricht(t, eintrag);
  const bekannt = stand?.grund === grund;
  if (befund === 'THREAD_FREMD' && !bekannt) {
    t.deps.log.error(
      { tenantId: t.tenantId, abholungId: eintrag.id, art: eintrag.art, befund },
      'fibu-abholung: Thread der Nachricht gehört nicht zu ihrem Mandanten; nie zustellen, Klärung nötig',
    );
  }
  await vermerke(t, eintrag, 'ZURUECKGESTELLT', grund, { befund, bekannt });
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
    kopf.dateiname !== eintrag.dateiname ||
    kopf.klasse !== eintrag.klasse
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
    // fibu listet die Datei noch: Eine eigene Abweisung ist dort nicht
    // vermerkt (Meldung verloren) → erneut melden; eine von fibu abgelehnte
    // Bestätigung bleibt zur Klärung stehen.
    if (istEigeneAbweisung(stand.grund)) await meldeAbweisung(t, eintrag.id, stand.grund);
    else t.ergebnis.uebergangen += 1;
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
  // Nachrichten an das Portal-Postfach haben keinen Zustellweg im Worker
  // (Befund F6, siehe Kopf); geprüft werden Mandant und Thread.
  if (eintrag.art === 'NACHRICHT') {
    await stelleNachrichtZurueck(t, eintrag, stand);
    return;
  }
  const vorab = await vorpruefung(t, eintrag);
  if (vorab) {
    await vermerke(t, eintrag, vorab.status, vorab.grund, {
      bekannt: stand?.grund === vorab.grund,
    });
    return;
  }
  const referenz = await holeUndLegeAb(t, eintrag);
  if (referenz) await bestaetige(t, eintrag.id, referenz);
}

/** Kennt fibu den Fortsetzungspunkt nicht (400 am Feld `nach`)? */
function istFortsetzungUnbekannt(fehler: unknown): boolean {
  return fehler instanceof FibuUngueltig && !fehler.lokal && Object.hasOwn(fehler.felder, 'nach');
}

/** Eine Seite des Abrufs; `null`, wenn er scheitert (gezählt und protokolliert). */
async function holeSeite(t: TenantLauf, nach: string | undefined): Promise<AbholEintrag[] | null> {
  try {
    return await t.dienst.holen(t.lauf.akteur, FIBU_ABHOL_LIMIT, nach);
  } catch (fehler) {
    if (nach !== undefined && !t.neuBegonnen && istFortsetzungUnbekannt(fehler)) {
      t.neuBegonnen = true;
      t.deps.log.warn(
        { tenantId: t.tenantId },
        'fibu-abholung: Fortsetzung in fibu unbekannt, Abruf beginnt vorn',
      );
      return holeSeite(t, undefined);
    }
    t.ergebnis.fehler += 1;
    t.deps.log.warn(
      { tenantId: t.tenantId, ...fehlerFelder(fehler) },
      'fibu-abholung: Abruf gescheitert',
    );
    return null;
  }
}

/** Verarbeitet einen Eintrag; ein unerwarteter Fehler betrifft nur ihn. */
async function verarbeiteEinzeln(t: TenantLauf, eintrag: AbholEintrag): Promise<void> {
  try {
    await verarbeite(t, eintrag);
  } catch (fehler) {
    t.ergebnis.fehler += 1;
    t.deps.log.error(
      { tenantId: t.tenantId, abholungId: eintrag.id, art: eintrag.art, ...fehlerFelder(fehler) },
      'fibu-abholung: Eintrag nicht verarbeitet (nächster Lauf)',
    );
  }
}

/** Ende des Blätterns: ganze Liste, Zeitbudget verbraucht oder Abbruch. */
type AbrufEnde = 'fertig' | 'budget' | 'abbruch';

/** Seite für Seite abrufen und je Eintrag verarbeiten (Kopf, Schritte 1 und 2). */
async function verarbeiteAbruf(t: TenantLauf): Promise<AbrufEnde> {
  const { deps, tenantId, ergebnis } = t;
  const jetzt = deps.jetzt ?? Date.now;
  const ende = jetzt() + FIBU_ABHOL_BUDGET_MS;
  const start = deps.fortsetzung.get(tenantId);
  let nach = start;
  deps.fortsetzung.delete(tenantId);
  for (;;) {
    const seite = await holeSeite(t, nach);
    if (!seite) return 'abbruch';
    ergebnis.abgerufen += seite.length;
    for (const eintrag of seite) {
      // Mindestens ein Eintrag je Lauf: Die Fortsetzung rückt immer weiter.
      if (nach !== undefined && nach !== start && jetzt() >= ende) {
        deps.fortsetzung.set(tenantId, nach);
        return 'budget';
      }
      if (!(await t.lauf.bestaetigen())) {
        deps.log.warn({ tenantId }, 'fibu-abholung: Lease verloren, Lauf beendet');
        return 'abbruch';
      }
      await verarbeiteEinzeln(t, eintrag);
      nach = eintrag.id;
    }
    if (seite.length < FIBU_ABHOL_LIMIT) return 'fertig';
  }
}

/** Abgelegte, noch nicht bestätigte Zeilen ohne erneuten Abruf bestätigen. */
async function fuehreNach(t: TenantLauf): Promise<void> {
  const { deps, tenantId, ergebnis } = t;
  const offen = await deps.db.fibuAbholung.findMany({
    where: { tenantId, status: 'ABGELEGT', abholungId: { notIn: [...t.gescheitert] } },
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

/** Zustand der Mandanten vor dem Abruf melden; ein Fehler hält den Abruf nicht auf. */
async function meldeZustandVorab(t: TenantLauf): Promise<void> {
  try {
    const { gesendet, fehler } = await t.deps.meldeZustand(t.lauf);
    t.ergebnis.zustandGemeldet += gesendet;
    t.ergebnis.fehler += fehler;
  } catch (fehler) {
    t.ergebnis.fehler += 1;
    t.deps.log.error(
      { tenantId: t.tenantId, ...fehlerFelder(fehler) },
      'fibu-abholung: Zustand der Mandanten nicht gemeldet (Abruf läuft weiter)',
    );
  }
}

/** Ein Lauf für einen Tenant (Lease, Zustand, Abruf, je Eintrag Ablage und Bestätigung, Nachführung). */
export async function holeTenantAb(
  deps: FibuAbholDeps,
  tenantId: string,
  ergebnis: FibuAbholErgebnis,
): Promise<void> {
  const dienst = deps.abholdienst();
  if (!dienst || !(await deps.istAktiv(tenantId))) return;
  ergebnis.tenants += 1;
  // Ohne Wartezeit: Der nächste Lauf kommt nach einer Minute.
  const auftrag = { job: 'fibu-abholung', wartenMs: 0 };
  const gelaufen = await unterLease(deps, tenantId, auftrag, async (lauf) => {
    const t: TenantLauf = {
      deps,
      tenantId,
      dienst,
      lauf,
      ergebnis,
      erledigt: new Set(),
      gescheitert: new Set(),
      neuBegonnen: false,
    };
    await meldeZustandVorab(t);
    const vorher = ergebnis.abgerufen;
    const ende = await verarbeiteAbruf(t);
    ergebnis.rueckstand += ergebnis.abgerufen - vorher - t.erledigt.size;
    if (ende !== 'abbruch') await fuehreNach(t);
  });
  if (!gelaufen) ergebnis.gesperrt += 1;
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
