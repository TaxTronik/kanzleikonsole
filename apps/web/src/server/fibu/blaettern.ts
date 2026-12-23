// =============================================================================
// Seitenweise Listen aus fibu (FP-A9-09, ADR 0016)
// Fachkatalog: FIBU-DIENST-001 (Konsole, ungeprüfter Entwurf)
//
// Lange Listen liefert fibu seitenweise und nennt `total` und `pageSize`
// (`SEITENUMFANG` im Vertrag). Die Seite steht in der Adresse (`seite`). Ist sie
// höher als die letzte – ein altes Lesezeichen, inzwischen gelöschte Einträge –,
// antwortet fibu mit einer leeren Liste; gezeigt wird dann die letzte Seite, sonst
// sähe ein gefüllter Bestand leer aus.
// =============================================================================

import { clampListPage, parseListPage, type ListParam } from '@/lib/list-page';

/** Höchste Seitenzahl, die der Vertrag annimmt (`SeiteSchema`). */
const HOECHSTE_SEITE = 100_000;

/** Umfang einer Antwort, wie fibu ihn nennt. */
export interface Listenumfang {
  readonly page?: number | undefined;
  readonly pageSize?: number | undefined;
  readonly total?: number | undefined;
}

/** Seite der Adresse (ab 1); Unbrauchbares ist die erste. */
export function listenSeite(wert: ListParam): number {
  return Math.min(parseListPage(wert), HOECHSTE_SEITE);
}

/** Seite für die Abfrage; ohne Angabe liefert fibu die erste. */
export function seitenAbfrage(seite: number): { seite?: string } {
  return seite > 1 ? { seite: String(seite) } : {};
}

type Leseergebnis =
  { readonly ok: true; readonly daten: Listenumfang | null } | { readonly ok: false };

/** Liest die gewünschte Seite; hinter dem Ende der Liste die letzte. */
export async function vorhandeneSeiteLesen<E extends Leseergebnis>(
  gewuenscht: number,
  lesen: (seite: number) => Promise<E>,
): Promise<E> {
  const ergebnis = await lesen(gewuenscht);
  if (!ergebnis.ok || ergebnis.daten === null) return ergebnis;
  const { total, pageSize } = ergebnis.daten;
  if (total === undefined || pageSize === undefined) return ergebnis;
  const vorhanden = clampListPage(gewuenscht, total, pageSize);
  return vorhanden === gewuenscht ? ergebnis : lesen(vorhanden);
}

/** Seite einer Liste, die fibu ganz liefert; hinter dem Ende die letzte. */
export function listenAusschnitt<T>(
  eintraege: readonly T[],
  gewuenscht: number,
  pageSize: number,
): { readonly umfang: Listenumfang; readonly eintraege: readonly T[] } {
  const total = eintraege.length;
  const page = clampListPage(gewuenscht, total, pageSize);
  return {
    umfang: { page, pageSize, total },
    eintraege: eintraege.slice((page - 1) * pageSize, page * pageSize),
  };
}
