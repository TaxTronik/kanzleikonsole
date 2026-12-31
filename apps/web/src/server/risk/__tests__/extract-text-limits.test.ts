// P-22: PDF und DOCX liest der Lesedienst. Sein Urteil über die Datei wird zu einer
// nutzertauglichen Meldung, eine Störung bleibt als Störung erkennbar.
import { beforeEach, describe, expect, it, vi } from 'vitest';

const m = vi.hoisted(() => ({ lesePdfText: vi.fn(), leseDocxHtml: vi.fn() }));
vi.mock('@taxtronik/lesedienst', async () => ({
  ...(await import('@taxtronik/lesedienst/fehler')),
  ...m,
}));

import { LesedienstFehler } from '@taxtronik/lesedienst/fehler';
import { extractText, TextExtractionFailedError } from '../extract-text';

const DOCX = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';

beforeEach(() => vi.resetAllMocks());

describe('extractText über den Lesedienst', () => {
  it('bereitet den gelesenen Text auf', async () => {
    m.lesePdfText.mockResolvedValue('A\r\nB');
    expect(await extractText(Buffer.from('%PDF'), 'application/pdf')).toBe('A\nB');
    m.leseDocxHtml.mockResolvedValue('<p>Absatz</p><img src="">');
    expect(await extractText(Buffer.from('PK'), DOCX)).toBe('Absatz\n\n [Grafik]');
  });

  it.each(['unlesbar', 'zu-umfangreich'] as const)('meldet %s als nicht lesbar', async (grund) => {
    m.lesePdfText.mockRejectedValue(new LesedienstFehler(grund));
    await expect(extractText(Buffer.from('%PDF'), 'application/pdf')).rejects.toBeInstanceOf(
      TextExtractionFailedError,
    );
  });

  it.each(['ausgelastet', 'gestoert'] as const)(
    'hält eine Datei bei %s nicht für beschädigt',
    async (grund) => {
      const fehler = new LesedienstFehler(grund);
      m.leseDocxHtml.mockRejectedValue(fehler);
      await expect(extractText(Buffer.from('PK'), DOCX)).rejects.toBe(fehler);
    },
  );

  it('braucht für text/* keinen Lesedienst', async () => {
    expect(await extractText(Buffer.from('x'), 'text/plain')).toBe('x');
    expect(m.lesePdfText).not.toHaveBeenCalled();
    expect(m.leseDocxHtml).not.toHaveBeenCalled();
  });
});
