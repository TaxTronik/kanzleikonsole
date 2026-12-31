// Ein Dialog der gemeinsamen Komponente `Modal`, der höher ist als das Fenster, lässt sich mit
// der Maus vom Anfang bis zum Ende rollen.
// Anlass: Der Tagesdialog des Kalenders ragte bei 55 Einträgen oben und unten hinaus, die
// Einträge dort waren nur mit der Tastatur erreichbar.
import { build } from 'esbuild';
import { fileURLToPath } from 'node:url';
import { expect, test, type Page } from '@playwright/test';
import { addWebStyles } from '../helpers/web-styles';

const webRoot = fileURLToPath(new URL('../../../web/', import.meta.url));
let bundle: Promise<string> | undefined;

function dialoge() {
  bundle ??= build({
    stdin: {
      contents: `
        import {createRoot} from 'react-dom/client';
        import {useState} from 'react';
        import {MoreEntries} from './src/components/calendar-more-entries';
        import {Modal} from './src/components/ui/modal';
        const [art, zahl] = location.hash.slice(1).split('-');
        const anzahl = Number(zahl);
        const eintraege = Array.from({length: anzahl}, (_, i) => (
          <button key={i} type="button" className="cal-pill"
            onClick={() => { document.title = 'Termin ' + (i + 1); }}>
            Termin {i + 1}
          </button>
        ));
        function Einfach() {
          const [offen, setOffen] = useState(false);
          return <>
            <button type="button" onClick={() => setOffen(true)}>Öffnen</button>
            {offen && <Modal title="Beispieldialog" onClose={() => setOffen(false)}>
              <div className="grid gap-4 p-2">{eintraege}</div>
            </Modal>}
          </>;
        }
        createRoot(document.querySelector('main')).render(art === 'tag'
          ? <MoreEntries count={anzahl} dateLabel="10.3.2026">{eintraege}</MoreEntries>
          : <Einfach/>);`,
      loader: 'tsx',
      resolveDir: webRoot,
    },
    bundle: true,
    write: false,
    jsx: 'automatic',
    platform: 'browser',
    define: { 'process.env.NODE_ENV': '"production"' },
    plugins: [
      {
        name: 'next-navigation',
        setup(builder) {
          builder.onResolve({ filter: /^next\/navigation$/ }, ({ path }) => ({
            path,
            namespace: 'fixture',
          }));
          builder.onLoad({ filter: /.*/, namespace: 'fixture' }, () => ({
            contents: `export const unstable_rethrow = () => {};
              export const unstable_isUnrecognizedActionError = () => false;`,
          }));
        },
      },
    ],
  }).then((result) => result.outputFiles[0]!.text);
  return bundle;
}

async function oeffne(page: Page, art: 'tag' | 'einfach', anzahl: number) {
  await page.route('https://dialog.test/**', (route) =>
    route.fulfill({
      contentType: 'text/html',
      body: '<!doctype html><html lang="de"><body><main></main></body></html>',
    }),
  );
  await page.goto(`https://dialog.test/#${art}-${anzahl}`);
  await addWebStyles(page);
  await page.addScriptTag({ content: await dialoge() });
  await page
    .getByRole('button', { name: art === 'tag' ? /weitere Einträge am/ : 'Öffnen' })
    .click();
  return page.getByRole('dialog');
}

for (const [name, art] of [
  ['Tagesdialog des Kalenders', 'tag'],
  ['Dialog ohne eigene Bildlauffläche', 'einfach'],
] as const) {
  test(`${name}: 55 Einträge sind mit der Maus vom ersten bis zum letzten erreichbar`, async ({
    page,
  }) => {
    const dialog = await oeffne(page, art, 55);
    const fenster = page.viewportSize()!;
    // Der Anfang ist sofort zu sehen, nicht oberhalb des Fensters.
    expect((await dialog.boundingBox())!.y).toBeGreaterThanOrEqual(0);
    await page.mouse.move(fenster.width / 2, fenster.height / 2);
    const letzter = dialog.getByRole('button', { name: 'Termin 55', exact: true });
    await expect(letzter).not.toBeInViewport();
    await page.mouse.wheel(0, 20_000);
    await expect(letzter).toBeInViewport({ ratio: 1 });
    const { x, y, width, height } = (await letzter.boundingBox())!;
    await page.mouse.click(x + width / 2, y + height / 2);
    await expect(page).toHaveTitle('Termin 55');
    await expect(dialog).toBeVisible();
  });
}

test('die Bildlaufleiste schließt den Dialog nicht, der Hintergrund schon', async ({ page }) => {
  const dialog = await oeffne(page, 'einfach', 55);
  const { width, height } = page.viewportSize()!;
  const leiste = await dialog.evaluate((el) => {
    const flaeche = el.parentElement!;
    return flaeche.offsetWidth - flaeche.clientWidth;
  });
  // Überlagernde Leisten nehmen keinen Platz ein und kennen kein Klicken daneben.
  if (leiste > 0) {
    await page.mouse.click(width - leiste / 2, height / 2);
    await expect(dialog).toBeVisible();
  }
  await page.mouse.click(4, height / 2);
  await expect(dialog).toBeHidden();
});

test('ein kurzer Dialog bleibt in der Mitte', async ({ page }) => {
  const dialog = await oeffne(page, 'einfach', 2);
  const { width, height } = page.viewportSize()!;
  const box = (await dialog.boundingBox())!;
  expect(Math.abs(box.x + box.width / 2 - width / 2)).toBeLessThanOrEqual(1);
  expect(Math.abs(box.y + box.height / 2 - height / 2)).toBeLessThanOrEqual(1);
});
