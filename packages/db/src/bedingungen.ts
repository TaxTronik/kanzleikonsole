// =============================================================================
// Abfragebedingungen ohne Wert abweisen.
//
// Prisma lässt ein Feld mit dem Wert `undefined` in einer Bedingung still weg:
// aus „Beleg X dieses Mandanten“ wird „Beleg X irgendeines Mandanten“, aus
// `updateMany` auf eine Zeile ein Update aller Zeilen. Der TypeScript-Typ hilft
// dagegen nicht, denn Server-Actions bekommen ihre Argumente vom Browser und
// damit auch `undefined`, wo der Typ eine Zeichenkette nennt.
//
// Deshalb prüfen App- und Owner-Client jede Bedingung vor der Abfrage. Wer ein
// Feld bewusst offen lassen will, lässt den Schlüssel weg
// (`...(id ? { id } : {})`). Geprüft werden `where`, `cursor` und `having`, auch
// in `select` und `include`; Schreibdaten (`data`) nicht, dort heißt `undefined`
// „Feld nicht ändern“.
//
// `strictUndefinedChecks` von Prisma ist kein Ersatz: Es ist eine Vorschau und
// verbietet `undefined` auch in den Schreibdaten.
// =============================================================================

import type { PrismaClientInstance } from './prisma-client';

const BEDINGUNGEN = new Set(['where', 'cursor', 'having']);
const AUSWAHLEN = new Set(['select', 'include']);

/** Nur einfache Objekte; Datum, Decimal, Binärdaten und Feldverweise sind Werte. */
function istObjekt(wert: unknown): wert is Record<string, unknown> {
  if (typeof wert !== 'object' || wert === null) return false;
  const prototyp: unknown = Object.getPrototypeOf(wert);
  return prototyp === Object.prototype || prototyp === null;
}

function ohneWert(wert: unknown, pfad: string): string | null {
  if (wert === undefined) return pfad;
  if (Array.isArray(wert)) {
    // Lange ID-Listen (`in`) bestehen aus einfachen Werten; `includes` reicht dafür.
    if (wert.includes(undefined)) return `${pfad}[]`;
    if (typeof wert[0] !== 'object') return null;
    for (const teil of wert) {
      const fund = ohneWert(teil, `${pfad}[]`);
      if (fund) return fund;
    }
    return null;
  }
  if (!istObjekt(wert)) return null;
  for (const schluessel of Object.keys(wert)) {
    const fund = ohneWert(wert[schluessel], `${pfad}.${schluessel}`);
    if (fund) return fund;
  }
  return null;
}

/** Pfad der ersten Bedingung ohne Wert in den Argumenten einer Abfrage, sonst `null`. */
export function bedingungOhneWert(args: unknown, pfad = ''): string | null {
  if (!istObjekt(args)) return null;
  for (const schluessel of Object.keys(args)) {
    const wert = args[schluessel];
    if (BEDINGUNGEN.has(schluessel)) {
      const fund = ohneWert(wert, `${pfad}${schluessel}`);
      if (fund) return fund;
    } else if (AUSWAHLEN.has(schluessel) && istObjekt(wert)) {
      for (const feld of Object.keys(wert)) {
        const fund = bedingungOhneWert(wert[feld], `${pfad}${schluessel}.${feld}.`);
        if (fund) return fund;
      }
    }
  }
  return null;
}

/** Die Abfrage wurde nicht ausgeführt. Die Meldung nennt Felder, keine Werte. */
export class BedingungOhneWertError extends Error {
  constructor(modell: string, vorgang: string, pfad: string) {
    super(`[db] ${modell}.${vorgang}: Bedingung „${pfad}“ hat keinen Wert (undefined).`);
    this.name = 'BedingungOhneWertError';
  }
}

/**
 * Client, der jede Bedingung ohne Wert abweist, auch in Transaktionen. Der Typ
 * bleibt der des Clients; `$on` kennt der erweiterte Client nicht, Ereignisse
 * werden deshalb vor dem Aufruf angemeldet.
 */
export function mitBedingungspruefung(client: PrismaClientInstance): PrismaClientInstance {
  return client.$extends({
    name: 'bedingungen',
    query: {
      $allModels: {
        $allOperations({ model, operation, args, query }) {
          const pfad = bedingungOhneWert(args);
          if (pfad) throw new BedingungOhneWertError(model, operation, pfad);
          return query(args);
        },
      },
    },
  }) as unknown as PrismaClientInstance;
}
