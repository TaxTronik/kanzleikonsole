// =============================================================================
// Übernahmepaket aus fibu lesen und die Quittung schreiben (Übernahme der
// Bestände F7, Phase 2; Fachkatalog: FIBU-NACHWEIS-001, ungeprüfter Entwurf).
//
// Das Paket schreibt das Übernahmewerkzeug von fibu (`@fibu/migration`);
// fibu verbindet sich nie zur Konsole, der Operator trägt das Verzeichnis:
//
//   <paket>/liste.json      Einträge der Dateiliste (`fibu-uebernahme-liste/1`)
//   <paket>/dateien/<sha>   Bytes je SHA-256 (hex)
//   <paket>/quittung.json   schreibt diese Funktion
//                           (`konsole-uebernahme-quittung/1`)
//
// Formate, Felder und Formregeln von Liste und Quittung stehen nur im Vertrag
// (`@taxtronik/fibu-contract/uebernahme`, vendort aus fibu): dieselben Schemas,
// mit denen fibu die Liste schreibt und die Quittung liest. Hier bleiben die
// Bytes jeder Datei gegen SHA-256 und Größe der Liste, der Ort des Pakets und
// das Schreiben der Quittung. Den SHA-256 der Liste selbst rechnet fibu beim
// Eintragen der Quittung nach (kanonisches JSON von fibu); die Quittung nennt
// ihn unverändert.
//
// Das Paket kann echte Belege enthalten und liegt außerhalb jedes
// Git-Arbeitsbaums (Bedingung 7 der Koordination vom 17.12.2026);
// `pruefeAusserhalbRepo` verweigert sonst.
// =============================================================================

import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import {
  UebernahmeListeSchema,
  UebernahmeQuittungSchema,
  type PaketEintrag,
  type UebernahmeListe,
  type UebernahmeQuittung,
} from '@taxtronik/fibu-contract/uebernahme';

export {
  LISTE_FORMAT,
  QUITTUNG_FORMAT,
  type Abweisungsgrund,
  type IdHerkunft,
  type QuittungAbgelegt,
  type QuittungAbgewiesen,
  type UebernahmeKlasse as Klasse,
  type UebernahmeQuelle as Quelle,
  type UebernahmeZweck as Zweck,
} from '@taxtronik/fibu-contract/uebernahme';

/** Eine Datei der Übernahme (Eintrag der Liste von fibu, Schema des Vertrags). */
export type PaketDatei = PaketEintrag;
/** `liste.json` nach dem Schema des Vertrags. */
export type PaketListe = UebernahmeListe;
/** `quittung.json` nach dem Schema des Vertrags. */
export type Quittung = UebernahmeQuittung;

export class PaketFehler extends Error {
  constructor(meldung: string) {
    super(meldung);
    this.name = 'PaketFehler';
  }
}

/** Fundstelle eines Befunds wie `dateien[0].id`. */
function fundstelle(pfad: readonly PropertyKey[]): string {
  return pfad.reduce<string>(
    (text, teil) =>
      typeof teil === 'number'
        ? `${text}[${teil}]`
        : text
          ? `${text}.${String(teil)}`
          : String(teil),
    '',
  );
}

/** Was die Prüfung von einem Schema des Vertrags braucht (zod `safeParse`). */
interface VertragsSchema<T> {
  safeParse(roh: unknown):
    | { success: true; data: T }
    | {
        success: false;
        error: { issues: ReadonlyArray<{ path: readonly PropertyKey[]; message: string }> };
      };
}

/** Prüft mit dem Schema des Vertrags; Befunde als PaketFehler mit Fundstelle. */
function gegenVertrag<T>(schema: VertragsSchema<T>, roh: unknown, datei: string): T {
  const ergebnis = schema.safeParse(roh);
  if (ergebnis.success) return ergebnis.data;
  const befunde = ergebnis.error.issues
    .slice(0, 5)
    .map((i) => `${fundstelle(i.path) || '(Wurzel)'}: ${i.message}`);
  throw new PaketFehler(`${datei}: ${befunde.join('; ')}`);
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

/**
 * Liest `liste.json` nach dem Schema des Vertrags (nur UUIDs im Format der
 * Konsole, eindeutige IDs und Versionsnummern, keine unbekannten Felder).
 */
export function liesPaketListe(verzeichnis: string): PaketListe {
  return gegenVertrag(
    UebernahmeListeSchema,
    JSON.parse(readFileSync(join(verzeichnis, 'liste.json'), 'utf8')),
    'liste.json',
  );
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

/**
 * Schreibt `quittung.json` (nur Lesen und Schreiben für den Operator), erst
 * nach der Prüfung gegen das Schema des Vertrags, mit dem fibu sie liest.
 */
export function schreibeQuittung(verzeichnis: string, quittung: Quittung): string {
  const geprueft = gegenVertrag(UebernahmeQuittungSchema, quittung, 'quittung.json');
  const text = `${JSON.stringify(geprueft, null, 2)}\n`;
  writeFileSync(join(verzeichnis, 'quittung.json'), text, { mode: 0o600 });
  return createHash('sha256').update(text).digest('hex');
}
