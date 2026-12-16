// =============================================================================
// ELSTER-Übermittlungsprotokoll der Konsole (fibu-Anbindung F5)
//
// Fachkatalog: FIBU-ELSTER-USTVA-001 (ungeprüfter Entwurf)
//
// ADR 0016, Entscheidung 5 (mit F3b am 2026-12-16): fibu hält keine
// Steuernummer. Die Momentaufnahme einer Übermittlung – Steuerverbindung,
// Steuernummer, Testmerker, Betriebsart, Vorgangs-ID von fibu – hält die
// Konsole in `elster_uebermittlung`; Ergebnisse sind nur anfügbare Ereignisse
// in `elster_uebermittlung_ereignis` (je Art höchstens eines). Jede Funktion
// schreibt Zeile und Prüfeintrag in derselben Transaktion: Scheitert der
// Prüfeintrag, gibt es auch keine Zeile.
//
// Der Prüfeintrag läuft über den bestehenden Audit-Weg der Konsole
// (`EvidenceService.record` aus @taxtronik/evidence). @taxtronik/evidence hängt
// von diesem Paket ab; der Aufrufer reicht `record` deshalb als Funktion
// herein (Web: `evidenceService.record`, Worker: eigener EvidenceService).
// Die Datenbank prüft zusätzlich: handelnde Person = anfordernde bzw.
// erfassende, Steuerverbindung aktiv mit genau dieser Steuernummer,
// Betriebsart ohne PRODUCTION, Status passend zur Betriebsart,
// Rückmeldung an fibu erst nach dem Ergebnis, Zeitpunkte aus ihrer Uhr,
// nichts änderbar, nichts löschbar (Migration 20261216190200).
//
// Inhalte im Prüfeintrag: IDs, Betriebsart, Zeitraum, Status, Rückgabecode,
// SHA-256 der Kennzahlen und Transferkennung. Steuernummer, Testmerker und die
// Meldung der Schnittstelle stehen nur im Protokoll selbst.
//
// Die Übermittlung über packages/elster und die Oberfläche folgen in F6.
// =============================================================================

import type { Prisma } from '@prisma/client';

type Tx = Prisma.TransactionClient;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SHA256 = /^[0-9a-f]{64}$/;
/** Steuernummer im 13-stelligen ELSTER-Format (wie number_elster). */
const STEUERNUMMER_ELSTER = /^[0-9]{4}0[0-9]{8}$/;
const TESTMERKER = /^[0-9]{9}$/;
const ZEITRAUM = /^\d{4}(?:-Q[1-4]|-(?:0[1-9]|1[0-2]))?$/;
const TRANSFER_KENNUNG = /^[\x21-\x7e]{1,100}$/;

/**
 * Betriebsarten, die die Konsole protokolliert. PRODUCTION kennt das Schema
 * wie fibu, sperrt es aber per CHECK (FIBU-ELSTER-USTVA-001: keine
 * Echtübermittlung ohne fachliche Freigabe); deshalb fehlt es hier.
 */
export const ELSTER_PROTOKOLL_MODI = ['VALIDATE', 'TEST'] as const;
export type ElsterProtokollModus = (typeof ELSTER_PROTOKOLL_MODI)[number];

export const ELSTER_ANMELDUNGSARTEN = ['VAT_ADVANCE', 'VAT_SPECIAL_PREPAYMENT'] as const;
export type ElsterAnmeldungsart = (typeof ELSTER_ANMELDUNGSARTEN)[number];

/** Status eines Ergebnisses (ELSTER_ERGEBNISSE im Vertrag von fibu). */
export const ELSTER_PROTOKOLL_ERGEBNISSE = [
  'VALIDATED',
  'INVALID',
  'TRANSMITTED',
  'REJECTED',
  'FAILED',
] as const;
export type ElsterProtokollErgebnis = (typeof ELSTER_PROTOKOLL_ERGEBNISSE)[number];

/** Antwort von fibu auf die Rückmeldung des Ergebnisses (ABGELEHNT = 409). */
export const ELSTER_FIBU_RUECKMELDUNGEN = ['ANGENOMMEN', 'ABGELEHNT'] as const;
export type ElsterFibuRueckmeldung = (typeof ELSTER_FIBU_RUECKMELDUNGEN)[number];

/** Aktionen im Audit-Log (Prüfeinträge). */
export const ELSTER_PROTOKOLL_AKTIONEN = {
  anlegen: 'elster.uebermittlung.anlegen',
  ergebnis: 'elster.uebermittlung.ergebnis',
  fibuGemeldet: 'elster.uebermittlung.fibu_gemeldet',
} as const;
export const ELSTER_PROTOKOLL_RESSOURCE = 'elster_uebermittlung';

/** Ein Prüfeintrag in der Form von `AuditEventInput` (@taxtronik/evidence). */
export interface ElsterProtokollPruefeintrag {
  tenantId: string;
  actorType: 'STAFF' | 'SYSTEM';
  actorId: string;
  action: string;
  resourceType: string;
  resourceId: string;
  after: Record<string, string | number | null>;
}

/** Bestehender Audit-Weg der Konsole, z. B. `(tx, e) => evidenceService.record(tx, e)`. */
export type ElsterProtokollAudit = (
  tx: Tx,
  eintrag: ElsterProtokollPruefeintrag,
) => Promise<unknown>;

/** Handelnde Person bzw. Systemakteur (muss dem Kontext der Transaktion entsprechen). */
export interface ElsterProtokollAkteur {
  art: 'STAFF' | 'SYSTEM';
  id: string;
}

export interface ElsterUebermittlungAnlage {
  tenantId: string;
  clientId: string;
  /** Steuerverbindung (client_tax_registration) des Mandanten. */
  taxRegistrationId: string;
  /** Steuernummer der Steuerverbindung im ELSTER-Format beim Anlegen. */
  taxNumberSnapshot: string;
  mode: ElsterProtokollModus;
  /** Neunstelliger Testmerker, genau bei TEST. */
  testmerker: string | null;
  /** Vorgangs-ID aus `elsterVorgangEroeffnen` (je Tenant eindeutig). */
  fibuVorgangId: string;
  /** Abgabe (Pfadparameter `abgabeId`) und Snapshot in fibu. */
  fibuAbgabeId: string;
  fibuSnapshotId: string;
  anmeldungsart: ElsterAnmeldungsart;
  zeitraum: string;
  /** SHA-256 der Kennzahlen, wie fibu ihn liefert (`payloadSha256`). */
  payloadSha256: string;
  /** Anfordernde Kanzleiperson (= handelnde Person der Transaktion). */
  requestedBy: string;
}

export interface ElsterUebermittlungZeile {
  id: string;
  createdAt: Date;
}

export interface ElsterErgebnisEingabe {
  tenantId: string;
  clientId: string;
  uebermittlungId: string;
  status: ElsterProtokollErgebnis;
  returnCode: number | null;
  /** Meldung der Schnittstelle, höchstens 4000 Zeichen. */
  meldung: string | null;
  /** Transferkennung der Clearingstelle, genau bei TRANSMITTED. */
  transferKennung: string | null;
  akteur: ElsterProtokollAkteur;
}

export interface ElsterRueckmeldungEingabe {
  tenantId: string;
  clientId: string;
  uebermittlungId: string;
  status: ElsterFibuRueckmeldung;
  akteur: ElsterProtokollAkteur;
}

export interface ElsterEreignisZeile {
  id: string;
  erfasstAm: Date;
}

function pruefe(bedingung: boolean, feld: string): void {
  if (!bedingung) throw new TypeError(`ELSTER-Protokoll: ungültige Angabe (${feld}).`);
}

function pruefeAnlage(a: ElsterUebermittlungAnlage): void {
  for (const feld of [
    'tenantId',
    'clientId',
    'taxRegistrationId',
    'fibuVorgangId',
    'fibuAbgabeId',
    'fibuSnapshotId',
    'requestedBy',
  ] as const) {
    pruefe(UUID.test(a[feld]), feld);
  }
  pruefe(STEUERNUMMER_ELSTER.test(a.taxNumberSnapshot), 'taxNumberSnapshot');
  pruefe((ELSTER_PROTOKOLL_MODI as readonly string[]).includes(a.mode), 'mode');
  pruefe(
    (a.mode === 'TEST') === (a.testmerker !== null) &&
      (a.testmerker === null || TESTMERKER.test(a.testmerker)),
    'testmerker',
  );
  pruefe((ELSTER_ANMELDUNGSARTEN as readonly string[]).includes(a.anmeldungsart), 'anmeldungsart');
  pruefe(ZEITRAUM.test(a.zeitraum), 'zeitraum');
  pruefe(SHA256.test(a.payloadSha256), 'payloadSha256');
}

function pruefeEreignis(e: {
  tenantId: string;
  clientId: string;
  uebermittlungId: string;
  akteur: ElsterProtokollAkteur;
}): void {
  for (const feld of ['tenantId', 'clientId', 'uebermittlungId'] as const) {
    pruefe(UUID.test(e[feld]), feld);
  }
  pruefe(['STAFF', 'SYSTEM'].includes(e.akteur.art) && UUID.test(e.akteur.id), 'akteur');
}

/**
 * Legt die Momentaufnahme eines ELSTER-Vorgangs von fibu an und schreibt den
 * Prüfeintrag `elster.uebermittlung.anlegen` in derselben Transaktion. Die
 * Transaktion muss im Tenant-Kontext der anfordernden Person laufen
 * (withTenantContext, actorType STAFF, actorId = requestedBy).
 */
export async function legeElsterUebermittlungAn(
  tx: Tx,
  audit: ElsterProtokollAudit,
  anlage: ElsterUebermittlungAnlage,
): Promise<ElsterUebermittlungZeile> {
  pruefeAnlage(anlage);
  const zeile = await tx.elsterUebermittlung.create({
    data: { ...anlage },
    select: { id: true, createdAt: true },
  });
  await audit(tx, {
    tenantId: anlage.tenantId,
    actorType: 'STAFF',
    actorId: anlage.requestedBy,
    action: ELSTER_PROTOKOLL_AKTIONEN.anlegen,
    resourceType: ELSTER_PROTOKOLL_RESSOURCE,
    resourceId: zeile.id,
    after: {
      clientId: anlage.clientId,
      taxRegistrationId: anlage.taxRegistrationId,
      mode: anlage.mode,
      fibuVorgangId: anlage.fibuVorgangId,
      fibuSnapshotId: anlage.fibuSnapshotId,
      anmeldungsart: anlage.anmeldungsart,
      zeitraum: anlage.zeitraum,
      payloadSha256: anlage.payloadSha256,
    },
  });
  return zeile;
}

/**
 * Hängt das Ergebnis der ELSTER-Schnittstelle an (genau einmal je
 * Übermittlung) und schreibt den Prüfeintrag `elster.uebermittlung.ergebnis`
 * in derselben Transaktion.
 */
export async function protokolliereElsterErgebnis(
  tx: Tx,
  audit: ElsterProtokollAudit,
  eingabe: ElsterErgebnisEingabe,
): Promise<ElsterEreignisZeile> {
  pruefeEreignis(eingabe);
  pruefe((ELSTER_PROTOKOLL_ERGEBNISSE as readonly string[]).includes(eingabe.status), 'status');
  pruefe(eingabe.returnCode === null || Number.isSafeInteger(eingabe.returnCode), 'returnCode');
  pruefe(eingabe.meldung === null || eingabe.meldung.length <= 4000, 'meldung');
  pruefe(
    (eingabe.status === 'TRANSMITTED') === (eingabe.transferKennung !== null) &&
      (eingabe.transferKennung === null || TRANSFER_KENNUNG.test(eingabe.transferKennung)),
    'transferKennung',
  );
  const zeile = await tx.elsterUebermittlungEreignis.create({
    data: {
      tenantId: eingabe.tenantId,
      clientId: eingabe.clientId,
      uebermittlungId: eingabe.uebermittlungId,
      art: 'ERGEBNIS',
      status: eingabe.status,
      returnCode: eingabe.returnCode,
      meldung: eingabe.meldung,
      transferKennung: eingabe.transferKennung,
      erfasstVon: eingabe.akteur.id,
    },
    select: { id: true, erfasstAm: true },
  });
  await audit(tx, {
    tenantId: eingabe.tenantId,
    actorType: eingabe.akteur.art,
    actorId: eingabe.akteur.id,
    action: ELSTER_PROTOKOLL_AKTIONEN.ergebnis,
    resourceType: ELSTER_PROTOKOLL_RESSOURCE,
    resourceId: eingabe.uebermittlungId,
    after: {
      ereignisId: zeile.id,
      status: eingabe.status,
      returnCode: eingabe.returnCode,
      transferKennung: eingabe.transferKennung,
    },
  });
  return zeile;
}

/**
 * Hält die Antwort von fibu auf die Rückmeldung des Ergebnisses fest (genau
 * einmal je Übermittlung, erst nach dem Ergebnis) und schreibt den
 * Prüfeintrag `elster.uebermittlung.fibu_gemeldet` in derselben Transaktion.
 */
export async function protokolliereFibuRueckmeldung(
  tx: Tx,
  audit: ElsterProtokollAudit,
  eingabe: ElsterRueckmeldungEingabe,
): Promise<ElsterEreignisZeile> {
  pruefeEreignis(eingabe);
  pruefe((ELSTER_FIBU_RUECKMELDUNGEN as readonly string[]).includes(eingabe.status), 'status');
  const zeile = await tx.elsterUebermittlungEreignis.create({
    data: {
      tenantId: eingabe.tenantId,
      clientId: eingabe.clientId,
      uebermittlungId: eingabe.uebermittlungId,
      art: 'FIBU_GEMELDET',
      status: eingabe.status,
      erfasstVon: eingabe.akteur.id,
    },
    select: { id: true, erfasstAm: true },
  });
  await audit(tx, {
    tenantId: eingabe.tenantId,
    actorType: eingabe.akteur.art,
    actorId: eingabe.akteur.id,
    action: ELSTER_PROTOKOLL_AKTIONEN.fibuGemeldet,
    resourceType: ELSTER_PROTOKOLL_RESSOURCE,
    resourceId: eingabe.uebermittlungId,
    after: { ereignisId: zeile.id, status: eingabe.status },
  });
  return zeile;
}

/** Protokoll eines fibu-Vorgangs samt Ereignissen (RLS des Kontexts), sonst `null`. */
export async function ladeElsterUebermittlung(
  tx: Tx,
  schluessel: { tenantId: string; fibuVorgangId: string },
) {
  pruefe(UUID.test(schluessel.tenantId) && UUID.test(schluessel.fibuVorgangId), 'schluessel');
  return tx.elsterUebermittlung.findUnique({
    where: {
      tenantId_fibuVorgangId: {
        tenantId: schluessel.tenantId,
        fibuVorgangId: schluessel.fibuVorgangId,
      },
    },
    include: { ereignisse: { orderBy: { erfasstAm: 'asc' } } },
  });
}
