// Felder mit fester Breite stehen in der Beschriftung wie alle anderen: unter dem
// Text. `.input` füllt sonst die Zeile und bricht dadurch um; ein schmales Feld
// klebte ohne `block` am Wort davor („Jahr2026“).
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';

const FIBU = join(import.meta.dirname, '../../../app/staff/(protected)/clients/[id]/fibu');

it('schmale Felder unter ihrer Beschriftung brechen um', () => {
  const felder = readdirSync(FIBU, { recursive: true, encoding: 'utf8' })
    .filter((datei) => datei.endsWith('.tsx') && !datei.includes('__tests__'))
    .flatMap((datei) =>
      [
        ...readFileSync(join(FIBU, datei), 'utf8').matchAll(
          /className="(input mt-1 [^"]*\bw-\d+[^"]*)"/g,
        ),
      ].map((treffer) => `${datei}: ${treffer[1]}`),
    );
  expect(felder.length).toBeGreaterThan(4);
  expect(felder.filter((feld) => !/\bblock\b/.test(feld))).toEqual([]);
});
