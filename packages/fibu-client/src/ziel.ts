// =============================================================================
// Request-Target einer fibu-Anfrage (Pfad + Query), genau einmal gebaut
// (Muster @taxtronik/tcms-client, ziel.ts).
//
// Die Akteursbestätigung bindet das rohe Target byte-genau (`req.p`, ADR 0001
// §3.2 des fibu-Repos; Prüfung `REQ_PFAD` in basis/akteur-jws.ts). Der
// WHATWG-URL-Parser von fetch kodiert in der Query u. a. `'` nach (`%27`) und
// löst `.`/`..` im Pfad auf. Deshalb:
// - Pfadparameter: `encodeURIComponent`; das Ergebnis muss ein kanonisches
//   Segment sein (`[A-Za-z0-9_~-]`, keine Punkte, keine Prozentkodierung),
//   sonst wird nicht gesendet. Alle Pfadparameter des Vertrags (UUIDs, Jahr,
//   Kontonummer `[A-Za-z0-9_-]`) liegen darin.
// - Query: `encodeURIComponent` plus Kodierung von `!'()*`, damit der Parser
//   nichts mehr umschreibt.
// Der Client prüft zusätzlich, dass `pathname + search` der tatsächlich
// gesendeten URL exakt dem signierten Target entspricht.
// =============================================================================

import { AnfrageBindungSchema } from '@taxtronik/fibu-contract';
import { FibuUngueltig } from './fehler';

/** Feste Segmente wie im Endpunktregister des Vertrags. */
const SEGMENT_FEST = /^[a-z0-9-]+$/;
const SEGMENT_PARAM = /^:[a-zA-Z][a-zA-Z0-9]*$/;
/** Rohes Segment, das als kanonisch gilt (wie beim Tax-CMS). */
const SEGMENT_KANONISCH = /^[A-Za-z0-9_~-]+$/;
const QUERY_NAME = /^[A-Za-z][A-Za-z0-9_]{0,63}$/;
const MAX_ZIEL = AnfrageBindungSchema.shape.p.maxLength ?? 2048;

export type FibuQuery = Readonly<Record<string, string | undefined>>;

function ungueltig(feld: string, grund: string): FibuUngueltig {
  return new FibuUngueltig({ [feld]: [grund] }, { lokal: true });
}

/** encodeURIComponent plus `!'()*`: kein Zeichen, das der URL-Parser in der Query umschreibt. */
export function kodiereQueryKomponente(wert: string): string {
  return encodeURIComponent(wert).replace(
    /[!'()*]/g,
    (zeichen) => `%${zeichen.charCodeAt(0).toString(16).toUpperCase()}`,
  );
}

function kodiereSegment(name: string, wert: unknown): string {
  if (typeof wert !== 'string' || wert === '') throw ungueltig(`params.${name}`, 'fehlt');
  let kodiert: string;
  try {
    kodiert = encodeURIComponent(wert);
  } catch {
    throw ungueltig(`params.${name}`, 'kein gültiges Unicode');
  }
  if (!SEGMENT_KANONISCH.test(kodiert)) {
    throw ungueltig(`params.${name}`, 'nur A-Z a-z 0-9 _ ~ - erlaubt (kanonischer Pfad)');
  }
  return kodiert;
}

function baueQuery(query: FibuQuery): string {
  const teile: string[] = [];
  for (const [name, wert] of Object.entries(query)) {
    if (wert === undefined) continue;
    if (!QUERY_NAME.test(name)) throw ungueltig('query', 'ungültiger Parametername');
    if (typeof wert !== 'string') throw ungueltig(`query.${name}`, 'muss ein String sein');
    try {
      teile.push(`${name}=${kodiereQueryKomponente(wert)}`);
    } catch {
      throw ungueltig(`query.${name}`, 'kein gültiges Unicode');
    }
  }
  return teile.length > 0 ? `?${teile.join('&')}` : '';
}

/**
 * Baut das Target aus einem Pfadmuster des Registers
 * (`/v1/mandanten/:mandantId/stapel/:stapelId`), Pfadparametern und Query.
 * Wirft `FibuUngueltig` (lokal), wenn etwas nicht kanonisch ist, ein Parameter
 * fehlt, doppelt oder überzählig ist.
 */
export function baueZiel(
  muster: string,
  params: Readonly<Record<string, string>> = {},
  query: FibuQuery = {},
): string {
  if (typeof muster !== 'string' || !muster.startsWith('/v1/')) {
    throw ungueltig('pfad', 'muss mit /v1/ beginnen');
  }
  const benutzt = new Set<string>();
  const kodiert = muster
    .slice(1)
    .split('/')
    .map((segment) => {
      if (SEGMENT_PARAM.test(segment)) {
        const name = segment.slice(1);
        if (benutzt.has(name)) throw ungueltig('pfad', 'Parameter doppelt');
        benutzt.add(name);
        return kodiereSegment(name, Object.hasOwn(params, name) ? params[name] : undefined);
      }
      if (!SEGMENT_FEST.test(segment)) throw ungueltig('pfad', 'ungültiges Segment');
      return segment;
    });
  for (const name of Object.keys(params)) {
    if (!benutzt.has(name)) throw ungueltig(`params.${name}`, 'nicht im Pfad');
  }
  const target = `/${kodiert.join('/')}${baueQuery(query)}`;
  if (target.length > MAX_ZIEL) throw ungueltig('pfad', `länger als ${MAX_ZIEL} Zeichen`);
  return target;
}
