// Fachkatalog: ACCESS-NOTIFICATION-RECIPIENT-001
//
// Zufallsadressen. Was die Regel annimmt, führt auch im Browser (WHATWG-URL) und
// nach mehrfachem Entschlüsseln in die Kanzleioberfläche; Datenbank und Anzeige urteilen gleich.
import { expect, it } from 'vitest';
import { istInterneAdresse } from '../interne-adresse';
import { mitAdminVerbindung } from '../testing/admin-verbindung';

const TEILE = [
  ...[
    '/',
    '//',
    '\\',
    '.',
    '..',
    '...',
    '%2e',
    '%2E%2e',
    '%252e',
    '%2f',
    '%5c',
    '%255c',
    '%00',
    '%0a',
  ],
  ...[
    '\t',
    '\n',
    '\r',
    ' ',
    '\u00a0',
    '\u2028',
    '\uff0f',
    '\uff0e',
    '\u2024',
    '@',
    ':',
    ';',
    '?',
    '#',
    '%',
  ],
  ...[
    'staff',
    'portal',
    'evil.example',
    'http:',
    'javascript:',
    'ä',
    'a',
    '%c0%ae',
    '%uff0e',
    '\x7f',
    '\x85',
    '%09',
  ],
];
const zufall = (n: number) => {
  let s = 4711;
  const naechste = () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return Array.from({ length: n }, () => {
    let a = naechste() < 0.9 ? '/staff' : '/staff/';
    for (let i = 0; i < 1 + naechste() * 6; i++) a += TEILE[Math.floor(naechste() * TEILE.length)];
    return a;
  });
};
function flucht(adresse: string): string | null {
  const url = new URL(adresse, 'https://kanzlei.example.test');
  if (url.host !== 'kanzlei.example.test') return `Host ${url.host}`;
  let pfad = url.pathname;
  for (let i = 0; i < 4; i++) {
    if (!/^\/staff(\/|$)/.test(pfad)) return `Pfad ${pfad}`;
    if (/\\|\/\/|\/\.{1,2}(\/|$)/.test(pfad)) return `Segment ${pfad}`;
    // eslint-disable-next-line no-control-regex
    if (i > 0 && /[\x00-\x1f\x7f]/.test(pfad)) return `Steuerzeichen ${JSON.stringify(pfad)}`;
    try {
      pfad = decodeURIComponent(pfad);
    } catch {
      return null;
    }
  }
  return null;
}

it('200.000 Zufallsadressen: angenommen heißt innerhalb der Oberfläche, Datenbank wie Anzeige', async () => {
  const alle = [...new Set(zufall(200_000))];
  const angenommen = alle.filter((a) => istInterneAdresse('staff', a));
  expect(angenommen.length).toBeGreaterThan(1000);
  expect(angenommen.flatMap((a) => flucht(a) ?? []).slice(0, 10)).toEqual([]);
  const db = await mitAdminVerbindung((admin) =>
    admin.$queryRawUnsafe<Array<{ a: string; ok: boolean }>>(
      `SELECT a, app.interne_adresse('staff', a) AS ok FROM jsonb_array_elements_text($1::jsonb) a`,
      JSON.stringify(alle),
    ),
  );
  expect(db.filter((z) => z.ok !== istInterneAdresse('staff', z.a)).slice(0, 10)).toEqual([]);
});
