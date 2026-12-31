// =============================================================================
// Request-Target einer Anfrage (Pfad + Query), genau einmal gebaut.
//
// Der Dienst bindet die Akteursbestätigung byte-genau an das rohe Target
// (`req.p`) und nimmt nur kanonische Targets an. Der WHATWG-URL-Parser von fetch
// kodiert in der Query dagegen u. a. `'` nach (`%27`) und löst `.`/`..` im Pfad
// auf. Deshalb:
// - Pfadparameter: `encodeURIComponent`; das Ergebnis muss ein kanonisches
//   Segment sein (`[A-Za-z0-9_~-]`, keine Punkte, keine Prozentkodierung),
//   sonst wird nicht gesendet – der Dienst antwortete ohnehin 404.
// - Query: `encodeURIComponent` plus Kodierung von `!'()*`, damit der Parser
//   nichts mehr umschreibt.
// Der Client prüft zusätzlich, dass `pathname + search` der tatsächlich
// gesendeten URL exakt dem signierten Target entspricht.
// =============================================================================

import { lokal, type Fehlerklassen } from './fehler';
import type { DienstQuery } from './typen';

/** Feste Segmente wie im Endpunktregister. */
const SEGMENT_FEST = /^[a-z0-9-]+$/;
const SEGMENT_PARAM = /^:[a-zA-Z][a-zA-Z0-9]*$/;
/** Rohes Segment, das der Dienst als kanonisch annimmt. */
const SEGMENT_KANONISCH = /^[A-Za-z0-9_~-]+$/;
const QUERY_NAME = /^[A-Za-z][A-Za-z0-9_]{0,63}$/;

export interface Zielregeln {
  readonly fehler: Fehlerklassen;
  /** Längstes Target, das eine Bestätigung bindet (`AnfrageBindungSchema.shape.p`). */
  readonly maxZiel: number;
}

/** encodeURIComponent plus `!'()*`: kein Zeichen, das der URL-Parser in der Query umschreibt. */
export function kodiereQueryKomponente(wert: string): string {
  return encodeURIComponent(wert).replace(
    /[!'()*]/g,
    (zeichen) => `%${zeichen.charCodeAt(0).toString(16).toUpperCase()}`,
  );
}

function kodiereSegment(fehler: Fehlerklassen, name: string, wert: unknown): string {
  if (typeof wert !== 'string' || wert === '') throw lokal(fehler, `params.${name}`, 'fehlt');
  let kodiert: string;
  try {
    kodiert = encodeURIComponent(wert);
  } catch {
    throw lokal(fehler, `params.${name}`, 'kein gültiges Unicode');
  }
  if (!SEGMENT_KANONISCH.test(kodiert)) {
    throw lokal(fehler, `params.${name}`, 'nur A-Z a-z 0-9 _ ~ - erlaubt (kanonischer Pfad)');
  }
  return kodiert;
}

function baueQuery(fehler: Fehlerklassen, query: DienstQuery): string {
  const teile: string[] = [];
  for (const [name, wert] of Object.entries(query)) {
    if (wert === undefined) continue;
    if (!QUERY_NAME.test(name)) throw lokal(fehler, 'query', 'ungültiger Parametername');
    if (typeof wert !== 'string') throw lokal(fehler, `query.${name}`, 'muss ein String sein');
    try {
      teile.push(`${name}=${kodiereQueryKomponente(wert)}`);
    } catch {
      throw lokal(fehler, `query.${name}`, 'kein gültiges Unicode');
    }
  }
  return teile.length > 0 ? `?${teile.join('&')}` : '';
}

/**
 * Baut das Target aus einem Pfadmuster des Registers
 * (`/v1/mandanten/:mandantId/stapel/:stapelId`), Pfadparametern und Query.
 * Wirft `…Ungueltig` (lokal), wenn etwas nicht kanonisch ist oder ein Parameter
 * fehlt, doppelt oder überzählig ist.
 */
export function baueZiel(
  { fehler, maxZiel }: Zielregeln,
  muster: string,
  params: Readonly<Record<string, string>> = {},
  query: DienstQuery = {},
): string {
  if (typeof muster !== 'string' || !muster.startsWith('/v1/')) {
    throw lokal(fehler, 'pfad', 'muss mit /v1/ beginnen');
  }
  const benutzt = new Set<string>();
  const kodiert = muster
    .slice(1)
    .split('/')
    .map((segment) => {
      if (SEGMENT_PARAM.test(segment)) {
        const name = segment.slice(1);
        if (benutzt.has(name)) throw lokal(fehler, 'pfad', 'Parameter doppelt');
        benutzt.add(name);
        return kodiereSegment(fehler, name, Object.hasOwn(params, name) ? params[name] : undefined);
      }
      if (!SEGMENT_FEST.test(segment)) throw lokal(fehler, 'pfad', 'ungültiges Segment');
      return segment;
    });
  for (const name of Object.keys(params)) {
    if (!benutzt.has(name)) throw lokal(fehler, `params.${name}`, 'nicht im Pfad');
  }
  const target = `/${kodiert.join('/')}${baueQuery(fehler, query)}`;
  if (target.length > maxZiel) throw lokal(fehler, 'pfad', `länger als ${maxZiel} Zeichen`);
  return target;
}
