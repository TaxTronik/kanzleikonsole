// Undici entfernt ein BOM am Anfang eines Feldnamens (TextDecoder), die Prüfung nicht: Sie hält
// `\uFEFF$ACTION_1:1` für ein gewöhnliches Feld und zählt dessen JSON nicht. Next liest das
// Formular mit Undici, React findet darin `$ACTION_1:1`. Browser stellen Feldnamen kein BOM voran.
import { describe, expect, it } from 'vitest';
import { MAX_JSON_EINTRAEGE } from '@/lib/anfragegrenzen';
import { pruefeInhalt } from '../anfragepruefung';

const T = '----WebKitFormBoundary0123456789abcdef';
const KOPF = { 'content-type': `multipart/form-data; boundary=${T}` };
const ZU_VIEL = `[${Array(MAX_JSON_EINTRAEGE + 1)
  .fill('{}')
  .join(',')}]`;
const formular = (vor: string) =>
  Buffer.from(
    [
      ['$ACTION_REF_1', ''],
      ['$ACTION_1:0', `{"id":"${'a'.repeat(42)}","bound":"$@1"}`],
      ['$ACTION_1:1', ZU_VIEL],
    ]
      .map(
        ([name, wert]) =>
          `--${T}\r\nContent-Disposition: form-data; name="${vor}${name}"\r\n\r\n${wert}\r\n`,
      )
      .join('') + `--${T}--\r\n`,
  );

describe('Angriff: Feldname mit BOM', () => {
  it('ohne BOM werden zu viele Einträge abgelehnt', () => {
    expect(pruefeInhalt(KOPF, formular(''))).toBe(413);
  });

  it('mit BOM ebenso', async () => {
    const inhalt = formular('\uFEFF');
    const gelesen = await new Request('http://localhost', {
      method: 'POST',
      headers: KOPF,
      body: new Uint8Array(inhalt),
    }).formData();
    // So sieht React das Feld; es liest den Wert als JSON.
    expect(JSON.parse(gelesen.get('$ACTION_1:1') as string)).toHaveLength(MAX_JSON_EINTRAEGE + 1);
    expect(pruefeInhalt(KOPF, inhalt)).not.toBeNull();
  });
});
