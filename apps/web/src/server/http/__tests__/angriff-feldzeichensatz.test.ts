// Busboy übersetzt ein Textfeld mit dem Zeichensatz aus seiner Kopfzeile, bevor React es als
// JSON liest. Die Prüfung zählt die Bytes davor: In UTF-16 folgt auf `\` ein Nullbyte, sie
// überspringt dieses statt des Anführungszeichens und hält den Rest für Text. 2 MB hielten
// Portal und Kanzlei ohne Anmeldung bis zu 0,9 Sekunden an. Browser geben Textfeldern keinen Typ.
import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';
import { MAX_JSON_EINTRAEGE } from '@/lib/anfragegrenzen';
import { pruefeInhalt } from '../anfragepruefung';

const T = '----WebKitFormBoundary0123456789abcdef';
const KOPF = {
  'next-action': 'a'.repeat(42),
  'content-type': `multipart/form-data; boundary=${T}`,
};
const ZU_VIEL = `["\\"",${Array(MAX_JSON_EINTRAEGE + 1)
  .fill('{}')
  .join(',')}]`;
const anfrage = (typ: string, wert: Buffer) =>
  Buffer.concat([
    Buffer.from(`--${T}\r\nContent-Disposition: form-data; name="0"${typ}\r\n\r\n`),
    wert,
    Buffer.from(`\r\n--${T}--\r\n`),
  ]);

/** Was Next React übergibt. */
async function gelesen(inhalt: Buffer): Promise<string> {
  const busboy = createRequire(import.meta.url)('next/dist/compiled/busboy') as (o: object) => {
    on(e: string, f: (name: string, wert: string) => void): void;
    end(b: Buffer): void;
  };
  const leser = busboy({ headers: KOPF, limits: { fieldSize: 1e9 } });
  return new Promise((fertig) => {
    leser.on('field', (_, wert) => fertig(wert));
    leser.end(inhalt);
  });
}

describe('Angriff: Textfeld mit eigenem Zeichensatz', () => {
  it('ohne Angabe werden zu viele Einträge abgelehnt', () => {
    expect(pruefeInhalt(KOPF, anfrage('', Buffer.from(ZU_VIEL)))).toBe(413);
  });

  it('in UTF-16 ebenso', async () => {
    const typ = '\r\nContent-Type: text/plain; charset=utf-16le';
    const inhalt = anfrage(typ, Buffer.from(ZU_VIEL, 'utf16le'));
    expect(JSON.parse(await gelesen(inhalt))).toHaveLength(MAX_JSON_EINTRAEGE + 2);
    expect(pruefeInhalt(KOPF, inhalt)).not.toBeNull();
  });
});
