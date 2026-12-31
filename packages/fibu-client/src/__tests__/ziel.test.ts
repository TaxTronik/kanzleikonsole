// F5: Request-Target der fibu-Anfragen. Jeder Eintrag des Registers muss sich
// kanonisch adressieren lassen; nicht kanonische Werte werden nie gesendet.
import { ENDPUNKT_LISTE } from '@taxtronik/fibu-contract';
import { describe, expect, it } from 'vitest';
import {
  baueZiel as ziel,
  kodiereQueryKomponente,
  type DienstQuery,
} from '@taxtronik/http-utils/dienst-client';
import { FIBU_PROFIL } from '../client';
import { FibuUngueltig } from '../fehler';

const baueZiel = (muster: string, params?: Record<string, string>, query?: DienstQuery) =>
  ziel(FIBU_PROFIL, muster, params, query);

const UUID = 'a1000000-0000-4000-8000-000000004711';
/** Gültige Beispielwerte je Pfadparameter (Schemas des Vertrags). */
const BEISPIEL: Readonly<Record<string, string>> = { jahr: '2026', kontoCode: '1200' };

function parameterAus(pfad: string): Record<string, string> {
  return Object.fromEntries(
    [...pfad.matchAll(/:([a-zA-Z][a-zA-Z0-9]*)/g)].map(([, name]) => [
      name!,
      BEISPIEL[name!] ?? UUID,
    ]),
  );
}

function felderVon(f: () => unknown): Readonly<Record<string, readonly string[]>> {
  try {
    f();
  } catch (error) {
    expect(error).toBeInstanceOf(FibuUngueltig);
    expect((error as FibuUngueltig).lokal).toBe(true);
    return (error as FibuUngueltig).felder;
  }
  throw new Error('kein Fehler');
}

describe('baueZiel', () => {
  it('adressiert jeden Eintrag des Registers kanonisch', () => {
    expect(ENDPUNKT_LISTE.length).toBeGreaterThan(100);
    for (const e of ENDPUNKT_LISTE) {
      const params = parameterAus(e.pfad);
      // Die Beispielwerte erfüllen die Pfadschemas des Vertrags.
      expect(e.paramsSchema.safeParse(params).success, e.name).toBe(true);
      const target = baueZiel(e.pfad, params);
      expect(target, e.name).toBe(
        e.pfad.replace(/:([a-zA-Z][a-zA-Z0-9]*)/g, (_m, n) => params[n]!),
      );
      // Der URL-Parser von fetch schreibt nichts um.
      const url = new URL(target, 'http://127.0.0.1:3300');
      expect(`${url.pathname}${url.search}`, e.name).toBe(target);
    }
  });

  it('kodiert die Query so, dass der URL-Parser nichts umschreibt', () => {
    const suche = "Mustermühle & Söhne O'Beispiel (GmbH) *100 %* a=b+c #?/\\ ~ € 😀";
    const target = baueZiel(
      '/v1/mandanten/:mandantId/stapel',
      { mandantId: UUID },
      {
        suche,
        leer: undefined,
        status: 'REVIEW',
      },
    );
    expect(target.startsWith(`/v1/mandanten/${UUID}/stapel?suche=`)).toBe(true);
    expect(target.endsWith('&status=REVIEW')).toBe(true);
    const url = new URL(target, 'http://127.0.0.1:3300');
    expect(`${url.pathname}${url.search}`).toBe(target);
    expect(url.searchParams.get('suche')).toBe(suche);
    expect(kodiereQueryKomponente("!'()*")).toBe('%21%27%28%29%2A');
  });

  it('weist nicht kanonische, fehlende, doppelte und überzählige Parameter ab', () => {
    const muster = '/v1/mandanten/:mandantId/konten/:kontoCode/blatt';
    for (const wert of ['a.b', '..', '%41', 'ä', 'a/b', 'a b']) {
      expect(
        felderVon(() => baueZiel(muster, { mandantId: UUID, kontoCode: wert })),
        wert,
      ).toEqual({ 'params.kontoCode': ['nur A-Z a-z 0-9 _ ~ - erlaubt (kanonischer Pfad)'] });
    }
    expect(felderVon(() => baueZiel(muster, { mandantId: UUID }))).toEqual({
      'params.kontoCode': ['fehlt'],
    });
    expect(
      felderVon(() => baueZiel(muster, { mandantId: UUID, kontoCode: '1200', x: '1' })),
    ).toEqual({ 'params.x': ['nicht im Pfad'] });
    expect(felderVon(() => baueZiel('/v1/a/:id/b/:id', { id: UUID }))).toEqual({
      pfad: ['Parameter doppelt'],
    });
    // Ein geerbter Schlüssel ist kein Parameter.
    expect(
      felderVon(() => baueZiel('/v1/a/:toString', Object.create({ toString: 'x' }) as never)),
    ).toEqual({ 'params.toString': ['fehlt'] });
  });

  it('weist ungültige Muster, Query-Namen und zu lange Targets ab', () => {
    expect(felderVon(() => baueZiel('/v2/ich'))).toEqual({ pfad: ['muss mit /v1/ beginnen'] });
    expect(felderVon(() => baueZiel('/v1/Ich'))).toEqual({ pfad: ['ungültiges Segment'] });
    expect(felderVon(() => baueZiel('/v1/ich', {}, { 'a-b': '1' }))).toEqual({
      query: ['ungültiger Parametername'],
    });
    expect(felderVon(() => baueZiel('/v1/ich', {}, { a: 1 as never }))).toEqual({
      'query.a': ['muss ein String sein'],
    });
    expect(felderVon(() => baueZiel('/v1/ich', {}, { a: '\uD800' }))).toEqual({
      'query.a': ['kein gültiges Unicode'],
    });
    expect(felderVon(() => baueZiel('/v1/ich', {}, { a: 'x'.repeat(2048) }))).toEqual({
      pfad: ['länger als 2048 Zeichen'],
    });
  });
});
