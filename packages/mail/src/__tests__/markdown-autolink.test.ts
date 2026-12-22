import { describe, expect, it } from 'vitest';
import { renderSafeMarkdown } from '../markdown';

const URL_OK = 'https://portal.example.test/portal/inbox/6f1c2d3e-4b5a-4c6d-8e7f-9a0b1c2d3e4f';

function hrefs(md: string): string[] {
  return [...renderSafeMarkdown(md).matchAll(/href="([^"]*)"/g)].map((match) => match[1]!);
}

describe('renderSafeMarkdown: Ende einer automatisch verlinkten Adresse', () => {
  it.each([
    ['allein auf der Zeile', `Text\n\n${URL_OK}\n\nText`],
    ['am Satzende', `Öffnen Sie ${URL_OK}.`],
    ['vor einem Komma', `Unter ${URL_OK}, dort weiter.`],
    ['mit mehreren Satzzeichen', `Schon gesehen: ${URL_OK}?!`],
    ['in Klammern', `Nachrichtenfach (${URL_OK}).`],
    ['in eckigen Klammern', `Nachrichtenfach [${URL_OK}]`],
    ['in Markdown-Linkschreibweise', `[Nachrichtenfach öffnen](${URL_OK})`],
    ['in spitzen Klammern', `Nachrichtenfach <${URL_OK}>`],
    ['in Anführungszeichen', `Nachrichtenfach "${URL_OK}" öffnen`],
    ['in typografischen Anführungszeichen', `Nachrichtenfach „${URL_OK}“ öffnen`],
    ['in Guillemets am Satzende', `Nachrichtenfach »${URL_OK}«.`],
    ['vor Auslassungspunkten', `Siehe ${URL_OK}…`],
    ['fett gesetzt', `**${URL_OK}**`],
  ])('verlinkt %s genau die Adresse', (_name, md) => {
    expect(hrefs(md)).toEqual([URL_OK]);
  });

  it.each([
    'https://example.test/wiki/Abgabe_(Steuer)',
    'https://example.test/suche?a=1&b=[2]',
    'https://example.test/login?token=abc_def-',
    'https://example.test/pfad/',
  ])('lässt Zeichen stehen, die zur Adresse gehören: %s', (url) => {
    expect(hrefs(`Siehe ${url} für Näheres`)).toEqual([url.replaceAll('&', '&amp;')]);
  });

  it('behält das abgetrennte Satzzeichen als Text', () => {
    expect(renderSafeMarkdown(`Siehe (${URL_OK}).`)).toBe(
      `<p>Siehe (<a href="${URL_OK}" target="_blank" rel="noopener noreferrer">${URL_OK}</a>).</p>`,
    );
  });

  it('bleibt bei sehr vielen Satzzeichen schnell', () => {
    const started = performance.now();
    expect(hrefs(`${URL_OK}${')'.repeat(50_000)}`)).toEqual([URL_OK]);
    expect(performance.now() - started).toBeLessThan(1_000);
  });
});
