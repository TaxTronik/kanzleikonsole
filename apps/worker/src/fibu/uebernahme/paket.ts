// =============================================================================
// Übernahmepaket aus fibu lesen und die Quittung schreiben (Übernahme der
// Bestände F7, Phase 2; Fachkatalog: FIBU-NACHWEIS-001, ungeprüfter Entwurf).
//
// Das Paket schreibt das Übernahmewerkzeug von fibu (`@fibu/migration`,
// `packages/migration/src/gemeinsam/paket.ts` im Repository TaxTronik/fibu);
// fibu verbindet sich nie zur Konsole, der Operator trägt das Verzeichnis:
//
//   <paket>/liste.json      Einträge der Dateiliste (`fibu-uebernahme-liste/1`)
//   <paket>/dateien/<sha>   Bytes je SHA-256 (hex)
//   <paket>/quittung.json   schreibt diese Funktion
//                           (`konsole-uebernahme-quittung/1`)
//
// Die Konsole prüft hier nur Form, Tenant und die Bytes jeder Datei gegen
// SHA-256 und Größe der Liste. Den SHA-256 der Liste selbst rechnet fibu beim
// Eintragen der Quittung nach (kanonisches JSON von fibu); die Quittung nennt
// ihn unverändert. Format und Felder sind ein Vertrag zwischen beiden
// Werkzeugen (README des Pakets `@fibu/migration`).
// =============================================================================

import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export const LISTE_FORMAT = 'fibu-uebernahme-liste/1';
export const QUITTUNG_FORMAT = 'konsole-uebernahme-quittung/1';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const SHA = /^[0-9a-f]{64}$/;
const KLASSEN = ['GOBD_INVOICE', 'GOBD_CONTRACT', 'GOBD_TAX'] as const;
const ZWECKE = ['FIBU_BELEG', 'TAXONE_EINGANG'] as const;

export type Klasse = (typeof KLASSEN)[number];
export type Zweck = (typeof ZWECKE)[number];

/** Eine Datei der Übernahme (Eintrag der Liste von fibu). */
export interface PaketDatei {
  /** Version, unter der fibu die Datei führt; die Konsole legt die Version mit dieser ID an. */
  readonly id: string;
  readonly dokumentId: string;
  readonly versionNr: number;
  readonly art: string;
  readonly titel: string;
  readonly dateiname: string;
  readonly mime: string;
  readonly klasse: Klasse;
  readonly zweck: Zweck;
  /** Mindestfrist (ISO-Zeitpunkt, UTC). */
  readonly fristBis: string;
  readonly sha256: string;
  readonly groesse: number;
  /** In fibu entfernt: ablegen und ausblenden, ohne Bindung. */
  readonly entferntAm: string | null;
}

export interface PaketListe {
  readonly modus: 'probelauf' | 'echt';
  readonly tenantId: string;
  readonly clientId: string;
  readonly sha256: string;
  readonly dateien: readonly PaketDatei[];
}

/** Gründe, aus denen die Konsole eine Datei nicht ablegt (Liste wie in fibu). */
export type Abweisungsgrund =
  'SCHADSOFTWARE' | 'SCAN_FEHLER' | 'ZU_GROSS' | 'HASH_ABWEICHUNG' | 'DATEI_FEHLT' | 'ID_VERGEBEN';

export interface QuittungAbgelegt {
  readonly id: string;
  readonly dokumentId: string;
  readonly versionNr: number;
  readonly sha256: string;
  /** Bindung `fibu_document_reference`; `null` bei ausgeblendeten Dokumenten. */
  readonly referenzId: string | null;
  readonly ausgeblendet: boolean;
}

export interface Quittung {
  readonly format: typeof QUITTUNG_FORMAT;
  readonly listeSha256: string;
  readonly tenantId: string;
  readonly clientId: string;
  readonly erstellt: string;
  readonly ausfuehrend: string;
  readonly abgelegt: readonly QuittungAbgelegt[];
  readonly abgewiesen: ReadonlyArray<{ readonly id: string; readonly grund: Abweisungsgrund }>;
}

export class PaketFehler extends Error {
  constructor(meldung: string) {
    super(meldung);
    this.name = 'PaketFehler';
  }
}

function pruefe(bedingung: boolean, meldung: string): asserts bedingung {
  if (!bedingung) throw new PaketFehler(`liste.json: ${meldung}`);
}

const istText = (wert: unknown, min = 1, max = 500): wert is string =>
  typeof wert === 'string' && wert.length >= min && wert.length <= max;

function datei(roh: unknown, index: number): PaketDatei {
  const e = roh as Record<string, unknown>;
  const wo = `dateien[${index}]`;
  pruefe(typeof e === 'object' && e !== null, `${wo} ist kein Objekt`);
  pruefe(typeof e['id'] === 'string' && UUID.test(e['id']), `${wo}.id`);
  pruefe(typeof e['dokumentId'] === 'string' && UUID.test(e['dokumentId']), `${wo}.dokumentId`);
  pruefe(Number.isInteger(e['versionNr']) && (e['versionNr'] as number) >= 1, `${wo}.versionNr`);
  pruefe(istText(e['art'], 1, 40), `${wo}.art`);
  pruefe(istText(e['titel']), `${wo}.titel`);
  pruefe(istText(e['dateiname'], 1, 255), `${wo}.dateiname`);
  pruefe(istText(e['mime'], 3, 100), `${wo}.mime`);
  pruefe((KLASSEN as readonly unknown[]).includes(e['klasse']), `${wo}.klasse`);
  pruefe((ZWECKE as readonly unknown[]).includes(e['zweck']), `${wo}.zweck`);
  pruefe(
    typeof e['fristBis'] === 'string' && !Number.isNaN(Date.parse(e['fristBis'])),
    `${wo}.fristBis`,
  );
  pruefe(typeof e['sha256'] === 'string' && SHA.test(e['sha256']), `${wo}.sha256`);
  pruefe(Number.isSafeInteger(e['groesse']) && (e['groesse'] as number) >= 0, `${wo}.groesse`);
  pruefe(
    e['entferntAm'] === null ||
      (typeof e['entferntAm'] === 'string' && !Number.isNaN(Date.parse(e['entferntAm']))),
    `${wo}.entferntAm`,
  );
  return e as unknown as PaketDatei;
}

/** Liest `liste.json` des Pakets (Form, Tenant, eindeutige IDs). */
export function liesPaketListe(verzeichnis: string): PaketListe {
  const roh = JSON.parse(readFileSync(join(verzeichnis, 'liste.json'), 'utf8')) as Record<
    string,
    unknown
  >;
  pruefe(roh['format'] === LISTE_FORMAT, 'unbekanntes Format');
  pruefe(roh['modus'] === 'probelauf' || roh['modus'] === 'echt', 'modus');
  pruefe(typeof roh['tenantId'] === 'string' && UUID.test(roh['tenantId']), 'tenantId');
  pruefe(typeof roh['clientId'] === 'string' && UUID.test(roh['clientId']), 'clientId');
  pruefe(typeof roh['sha256'] === 'string' && SHA.test(roh['sha256']), 'sha256');
  pruefe(Array.isArray(roh['dateien']), 'dateien');
  const dateien = (roh['dateien'] as unknown[]).map(datei);
  pruefe(new Set(dateien.map((d) => d.id)).size === dateien.length, 'doppelte IDs');
  pruefe(
    new Set(dateien.map((d) => `${d.dokumentId}:${d.versionNr}`)).size === dateien.length,
    'doppelte Versionsnummern',
  );
  return {
    modus: roh['modus'],
    tenantId: roh['tenantId'],
    clientId: roh['clientId'],
    sha256: roh['sha256'],
    dateien,
  };
}

/** Ergebnis beim Lesen der Bytes einer Datei aus dem Paket. */
export type GeleseneDatei =
  | { readonly ok: true; readonly bytes: Buffer }
  | { readonly ok: false; readonly grund: 'DATEI_FEHLT' | 'HASH_ABWEICHUNG' };

/** Liest die Bytes aus `dateien/<sha256>` und prüft SHA-256 und Größe. */
export function liesPaketDatei(verzeichnis: string, eintrag: PaketDatei): GeleseneDatei {
  const pfad = join(verzeichnis, 'dateien', eintrag.sha256);
  if (!existsSync(pfad)) return { ok: false, grund: 'DATEI_FEHLT' };
  const bytes = readFileSync(pfad);
  const sha = createHash('sha256').update(bytes).digest('hex');
  if (sha !== eintrag.sha256 || bytes.byteLength !== eintrag.groesse) {
    return { ok: false, grund: 'HASH_ABWEICHUNG' };
  }
  return { ok: true, bytes };
}

/** Schreibt `quittung.json` (nur Lesen und Schreiben für den Operator). */
export function schreibeQuittung(verzeichnis: string, quittung: Quittung): string {
  const text = `${JSON.stringify(quittung, null, 2)}\n`;
  writeFileSync(join(verzeichnis, 'quittung.json'), text, { mode: 0o600 });
  return createHash('sha256').update(text).digest('hex');
}
