// Fachkatalog: FIBU-PORTAL-001
// PDF: Öffnet jemand eine Datei im eigenen Tab und der Abruf scheitert, steht dort eine
// lesbare Seite statt der JSON-Antwort; Text, Statuscode und Kopfzeilen bleiben gleich.
import { describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

import { lesbarerFehler } from '../fehlerseite';

const KOPF = {
  'Cache-Control': 'private, no-store',
  'X-Content-Type-Options': 'nosniff',
  'retry-after': '30',
};

function fehler(koerper: unknown, status = 503) {
  return Response.json(koerper, { status, headers: KOPF });
}

function anfrage(kopf: Record<string, string>) {
  return new Request('http://localhost:3000/x', { headers: kopf });
}

const NAVIGATION = anfrage({ 'sec-fetch-mode': 'navigate', accept: '*/*' });

describe('lesbarerFehler', () => {
  it.each([
    ['Seitennavigation', { 'sec-fetch-mode': 'navigate' }, true],
    ['alter Browser ohne Sec-Fetch-Mode', { accept: 'text/html,application/xml;q=0.9' }, true],
    ['fetch', { 'sec-fetch-mode': 'cors', accept: 'text/html' }, false],
    ['Bild', { 'sec-fetch-mode': 'no-cors', accept: 'image/avif,*/*' }, false],
    ['Programm ohne Angaben', {}, false],
  ])('%s', async (_fall, kopf, alsSeite) => {
    const antwort = await lesbarerFehler(
      anfrage(kopf),
      fehler({ error: 'fibu_unavailable', message: 'Derzeit nicht erreichbar.' }),
    );
    expect(antwort.status).toBe(503);
    expect(antwort.headers.get('cache-control')).toBe('private, no-store');
    expect(antwort.headers.get('x-content-type-options')).toBe('nosniff');
    expect(antwort.headers.get('retry-after')).toBe('30');
    expect(antwort.headers.get('content-type')).toBe(
      alsSeite ? 'text/html; charset=utf-8' : 'application/json',
    );
    const text = await antwort.text();
    expect(text).toContain('Derzeit nicht erreichbar.');
    expect(text.includes('fibu_unavailable')).toBe(!alsSeite);
  });

  it('maskiert Text und Vorgangsnummer', async () => {
    const boese = `"><script>alert('x')</script>&`;
    const antwort = await lesbarerFehler(
      NAVIGATION,
      fehler({ message: boese, requestId: '<img src=x onerror=alert(1)>' }),
    );
    const html = await antwort.text();
    expect(html).toContain('&quot;&gt;&lt;script&gt;alert(&#39;x&#39;)&lt;/script&gt;&amp;');
    expect(html).toContain('Vorgangsnummer &lt;img src=x onerror=alert(1)&gt;');
    expect(html).not.toMatch(/<script|<img/i);
  });

  it('ohne Text in der Antwort: allgemeiner Hinweis statt leerer Seite', async () => {
    for (const koerper of [null, 'x', { error: 'e' }, { message: 5 }]) {
      const antwort = await lesbarerFehler(NAVIGATION, fehler(koerper, 429));
      expect(antwort.status).toBe(429);
      const html = await antwort.text();
      expect(html).toContain('Bitte versuchen Sie es später erneut.');
      expect(html).not.toContain('Vorgangsnummer');
    }
  });

  it('gibt Dateien und fremde Antworten unverändert weiter', async () => {
    for (const antwort of [
      new Response('%PDF-1.4', { headers: { 'content-type': 'application/pdf' } }),
      Response.json({ reading: true }),
      new Response('Fehler', { status: 500, headers: { 'content-type': 'text/plain' } }),
    ]) {
      expect(await lesbarerFehler(NAVIGATION, antwort)).toBe(antwort);
    }
  });
});
