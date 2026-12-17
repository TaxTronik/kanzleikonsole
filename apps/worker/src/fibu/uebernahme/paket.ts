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
// Die Konsole prüft hier nur Form (IDs im UUID-Format der Konsole), Tenant und
// die Bytes jeder Datei gegen SHA-256 und Größe der Liste. Den SHA-256 der
// Liste selbst rechnet fibu beim Eintragen der Quittung nach (kanonisches JSON
// von fibu); die Quittung nennt ihn unverändert, dazu je Eintrag Version,
// Dokument und SHA-256 (Bedingung 2 der Koordination vom 17.12.2026). Format
// und Felder sind ein Vertrag zwischen beiden Werkzeugen (README des Pakets
// `@fibu/migration`).
//
// Das Paket kann echte Belege enthalten und liegt außerhalb jedes
// Git-Arbeitsbaums (Bedingung 7); `pruefeAusserhalbRepo` verweigert sonst.
// =============================================================================

import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';

export const LISTE_FORMAT = 'fibu-uebernahme-liste/1';
export const QUITTUNG_FORMAT = 'konsole-uebernahme-quittung/1';

const UUID_FORM = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
/**
 * Gültige UUID im Format der Konsole (Kleinbuchstaben, nicht die Null-UUID).
 * Eine andere Kennung weist die Liste ab; sie wird nie umgeformt.
 */
const UUID = { test: (wert: string) => UUID_FORM.test(wert) && !/^[0-]+$/.test(wert) };
const QUELLEN = ['FIBU_637A6FD', 'TAXONE_STANDALONE'] as const;
const ID_HERKUENFTE = ['QUELLSYSTEM', 'UUIDV5'] as const;
const SHA = /^[0-9a-f]{64}$/;
const KLASSEN = ['GOBD_INVOICE', 'GOBD_CONTRACT', 'GOBD_TAX'] as const;
const ZWECKE = ['FIBU_BELEG', 'TAXONE_EINGANG'] as const;

export type Klasse = (typeof KLASSEN)[number];
export type Zweck = (typeof ZWECKE)[number];
export type Quelle = (typeof QUELLEN)[number];
/**
 * Herkunft der IDs (Entscheidung A der Koordination vom 17.12.2026):
 * `QUELLSYSTEM` – aus dem Quellsystem übernommen (Belege der GbR mit den
 * UUIDs des alten fibu); `UUIDV5` – von fibu im Namensraum `idNamespace` der
 * Liste abgeleitet.
 */
export type IdHerkunft = (typeof ID_HERKUENFTE)[number];

/** Eine Datei der Übernahme (Eintrag der Liste von fibu). */
export interface PaketDatei {
  /** Version, unter der fibu die Datei führt; die Konsole legt die Version mit dieser ID an. */
  readonly id: string;
  readonly dokumentId: string;
  readonly versionNr: number;
  readonly art: string;
  readonly quelle: Quelle;
  readonly idHerkunft: IdHerkunft;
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
  /** Namensraum der abgeleiteten IDs dieses Bestands. */
  readonly idNamespace: string;
  readonly sha256: string;
  readonly dateien: readonly PaketDatei[];
}

/**
 * Gründe, aus denen die Konsole eine Datei nicht ablegt (Liste wie in fibu).
 * Eine anders belegte ID weist nicht ab: Dann bricht der Lauf vor dem ersten
 * Schreiben ab (Bedingung 1).
 */
export type Abweisungsgrund =
  'SCHADSOFTWARE' | 'SCAN_FEHLER' | 'ZU_GROSS' | 'HASH_ABWEICHUNG' | 'DATEI_FEHLT';

export interface QuittungAbgelegt {
  readonly id: string;
  readonly dokumentId: string;
  readonly versionNr: number;
  readonly sha256: string;
  /** Bindung `fibu_document_reference`; `null` bei ausgeblendeten Dokumenten. */
  readonly referenzId: string | null;
  readonly ausgeblendet: boolean;
}

/** Abgewiesener Eintrag: Version, Dokument und SHA-256 wie in der Liste, dazu der Grund. */
export interface QuittungAbgewiesen {
  readonly id: string;
  readonly dokumentId: string;
  readonly versionNr: number;
  readonly sha256: string;
  readonly grund: Abweisungsgrund;
}

export interface Quittung {
  readonly format: typeof QUITTUNG_FORMAT;
  readonly listeSha256: string;
  readonly tenantId: string;
  readonly clientId: string;
  readonly erstellt: string;
  readonly ausfuehrend: string;
  readonly abgelegt: readonly QuittungAbgelegt[];
  readonly abgewiesen: readonly QuittungAbgewiesen[];
}

export class PaketFehler extends Error {
  constructor(meldung: string) {
    super(meldung);
    this.name = 'PaketFehler';
  }
}

/**
 * Verweigert einen Pfad in einem Git-Arbeitsbaum (ein `.git` im Pfad oder
 * darüber): Das Paket mit echten Belegen und die Quittung gehören in kein
 * Repository.
 */
export function pruefeAusserhalbRepo(pfad: string): void {
  let ort = resolve(pfad);
  for (;;) {
    if (existsSync(join(ort, '.git'))) {
      throw new PaketFehler(
        `${pfad} liegt in einem Git-Arbeitsbaum (${ort}); das Paket gehört außerhalb jedes Repositorys`,
      );
    }
    const oben = dirname(ort);
    if (oben === ort) return;
    ort = oben;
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
  pruefe((QUELLEN as readonly unknown[]).includes(e['quelle']), `${wo}.quelle`);
  pruefe((ID_HERKUENFTE as readonly unknown[]).includes(e['idHerkunft']), `${wo}.idHerkunft`);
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
  pruefe(typeof roh['idNamespace'] === 'string' && UUID.test(roh['idNamespace']), 'idNamespace');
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
    idNamespace: roh['idNamespace'],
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
