// Filterformulare (GET) nach „Zurück“: Ein natives GET lädt das Dokument neu. Beim
// Zurückgehen stellt der Browser frühere Eingaben wieder her oder zeigt die Seite
// aus seinem Speicher; die Liste folgt dagegen der Adresse. Serverausgabe,
// Hydration und Verlauf sind echt, nur der Server ist ein kleiner Ersatz.
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { expect, test, type Page } from '@playwright/test';
import { build } from 'esbuild';

const webRoot = fileURLToPath(new URL('../../../web/', import.meta.url));

const LISTE = `
  import {FilterForm} from './src/components/filter-form';
  export function Liste({q, von, status, mine}) {
    return <main>
      <p>{'Stand: ' + JSON.stringify([q, von, status, mine])}</p>
      <FilterForm werte={{q, von, status, mine}}>
        <input aria-label="Suche" type="search" name="q" defaultValue={q}/>
        <input aria-label="von" type="date" name="von" defaultValue={von}/>
        <select aria-label="Status" name="status" defaultValue={status}>
          <option value="">Alle</option><option value="aktiv">Nur aktive</option>
        </select>
        <input aria-label="Nur meine" type="checkbox" name="mine" value="1" defaultChecked={mine}/>
        <button>Filtern</button>
      </FilterForm>
    </main>;
  }
  export const ausAdresse = (suche) => {
    const p = new URLSearchParams(suche);
    return {q: p.get('q') ?? '', von: p.get('von') ?? '', status: p.get('status') ?? '', mine: p.has('mine')};
  };`;

async function baue(platform: 'browser' | 'node', einstieg: string): Promise<string> {
  const { outputFiles } = await build({
    stdin: { resolveDir: webRoot, loader: 'tsx', contents: `${LISTE}\n${einstieg}` },
    bundle: true,
    write: false,
    platform,
    format: platform === 'node' ? 'cjs' : 'iife',
    jsx: 'automatic',
    define: { 'process.env.NODE_ENV': '"production"' },
  });
  return outputFiles[0]!.text;
}

let server: Server;
let adresse: string;
/** `no-store` wie bei Next (dynamische Seiten) oder ablegbar (Browser-Seitenspeicher). */
let cacheControl = 'no-store';

test.beforeAll(async () => {
  const [client, ssr] = await Promise.all([
    baue(
      'browser',
      `import {hydrateRoot} from 'react-dom/client';
       hydrateRoot(document.getElementById('root'), <Liste {...ausAdresse(location.search)}/>);
       document.documentElement.dataset.bereit = '1';`,
    ),
    baue(
      'node',
      `import {renderToString} from 'react-dom/server';
       export const html = (suche) => renderToString(<Liste {...ausAdresse(suche)}/>);`,
    ),
  ]);
  const modul = { exports: {} as { html(suche: string): string } };
  new Function('module', 'exports', 'require', ssr)(
    modul,
    modul.exports,
    createRequire(import.meta.url),
  );
  server = createServer((anfrage, antwort) => {
    const url = new URL(anfrage.url!, 'http://localhost');
    if (url.pathname === '/client.js') {
      antwort.setHeader('content-type', 'text/javascript; charset=utf-8').end(client);
      return;
    }
    antwort.setHeader('cache-control', cacheControl);
    antwort.setHeader('content-type', 'text/html; charset=utf-8');
    antwort.end(
      `<!doctype html><html lang="de"><head><meta charset="utf-8"><title>Liste</title></head><body><div id="root">${modul.exports.html(url.search)}</div><script src="/client.js"></script></body></html>`,
    );
  });
  await new Promise<void>((bereit) => server.listen(0, '127.0.0.1', bereit));
  adresse = `http://127.0.0.1:${(server.address() as AddressInfo).port}/liste`;
});

test.afterAll(() => new Promise((fertig) => server.close(fertig)));

const felder = (page: Page) =>
  page.evaluate(() => {
    const f = document.forms[0]!;
    const wert = (name: string) => (f.elements.namedItem(name) as HTMLInputElement).value;
    return [
      wert('q'),
      wert('von'),
      wert('status'),
      (f.elements.namedItem('mine') as HTMLInputElement).checked,
    ];
  });

for (const [name, cache] of [
  ['neu geladen', 'no-store'],
  ['aus dem Seitenspeicher', 'private, max-age=0'],
] as const) {
  test(`zeigen den Stand der Adresse (${name})`, async ({ page }) => {
    cacheControl = cache;
    await page.goto(adresse);
    await page.getByLabel('Suche').fill('Muster');
    await page.getByLabel('von').fill('2026-01-01');
    await page.getByLabel('Status').selectOption('aktiv');
    await page.getByLabel('Nur meine').check();
    await page.getByRole('button', { name: 'Filtern' }).click();
    await expect(page.getByText('Stand: ["Muster","2026-01-01","aktiv",true]')).toBeVisible();
    expect(await felder(page)).toEqual(['Muster', '2026-01-01', 'aktiv', true]);

    await page.goBack();
    await expect(page.getByText('Stand: ["","","",false]')).toBeVisible();
    await expect.poll(() => felder(page)).toEqual(['', '', '', false]);

    await page.goForward();
    await expect(page.getByText('Stand: ["Muster","2026-01-01","aktiv",true]')).toBeVisible();
    await expect.poll(() => felder(page)).toEqual(['Muster', '2026-01-01', 'aktiv', true]);
  });
}
