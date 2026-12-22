import { createRequire } from 'node:module';
import { dirname } from 'node:path';
import { expect, test, type Page } from '@playwright/test';

// Tatsächlicher Wissenseditor im Browser: Tastatur, Tabellen und Aufgaben. Den
// Rundlauf aller Elemente prüft knowledge/__tests__/article-document.test.ts.
const webRequire = createRequire(new URL('../../web/package.json', import.meta.url));
const { build } = createRequire(webRequire.resolve('tsx'))('esbuild') as typeof import('esbuild');
let bundle: Promise<string> | undefined;

async function mountEditor(page: Page, markdown: string) {
  bundle ??= build({
    stdin: {
      contents: `import React,{useState} from 'react';import {createRoot} from 'react-dom/client';
import {RichMarkdownEditor} from './src/app/staff/(protected)/knowledge/rich-markdown-editor';
function Form(){const [value,setValue]=useState(globalThis.__markdown);return <><RichMarkdownEditor value={value} onChange={setValue} onChooseUpload={()=>{}} uploading={false}/><output>{value}</output></>;}
createRoot(document.getElementById('root')).render(<Form/>);`,
      loader: 'tsx',
      resolveDir: dirname(webRequire.resolve('./package.json')),
    },
    bundle: true,
    write: false,
    platform: 'browser',
    format: 'iife',
    jsx: 'automatic',
    define: { 'process.env': '{"NODE_ENV":"test"}' },
  }).then((result) => result.outputFiles[0]!.text);
  await page.route('https://knowledge-article.test/**', (route) =>
    route.fulfill({
      contentType: 'text/html',
      body: '<html lang="de"><body><div id="root"></div></body></html>',
    }),
  );
  await page.goto('https://knowledge-article.test/');
  await page.evaluate((value) => Object.assign(globalThis, { __markdown: value }), markdown);
  await page.addScriptTag({ content: await bundle });
  const surface = page.getByRole('textbox', { name: 'Artikelinhalt direkt formatiert bearbeiten' });
  await expect(surface).toBeVisible();
  return surface;
}

/** Der gespeicherte Markdown-Text, zeichengenau. */
const expectSaved = (page: Page) => expect.poll(() => page.locator('output').textContent());

test('behält Tabelle und Aufgaben, wenn an anderer Stelle getippt wird', async ({ page }) => {
  const surface = await mountEditor(
    page,
    'Einleitung\n\n| Steuer | Tag |\n| --- | ---: |\n| USt | 10. |\n\n- [x] fertig\n- [ ] offen',
  );
  await surface.getByText('Einleitung').click();
  await page.keyboard.press('End');
  await page.keyboard.type(' & Partner, 2 * 3');
  await expectSaved(page).toBe(
    'Einleitung & Partner, 2 \\* 3\n\n| Steuer | Tag |\n| --- | ---: |\n| USt | 10. |\n\n- [x] fertig\n- [ ] offen',
  );
});

test('schreibt eine neue Tabelle mit der Tastatur', async ({ page }) => {
  const surface = await mountEditor(page, 'Fristen');
  await surface.getByText('Fristen').click();
  await page.keyboard.press('End');
  await page.getByRole('button', { name: 'Tabelle einfügen' }).click();
  for (const cell of ['Steuer', 'Tag', 'Hinweis', 'USt', '10.', 'a | b', 'Lohn', '10.']) {
    await page.keyboard.type(cell);
    await page.keyboard.press('Tab');
  }
  await page.keyboard.type('letzte');
  await page.keyboard.press('Tab');
  await page.keyboard.type('neue Zeile');
  await expectSaved(page).toBe(
    'Fristen\n\n| Steuer | Tag | Hinweis |\n| --- | --- | --- |\n| USt | 10. | a \\| b |\n| Lohn | 10. | letzte |\n| neue Zeile |  |  |',
  );
  await page.keyboard.press('Shift+Tab');
  await page.keyboard.type('zuletzt');
  await expectSaved(page).toContain('| Lohn | 10. | zuletzt |');
  await page.getByRole('button', { name: 'Zeile löschen' }).click();
  await expectSaved(page).not.toContain('Lohn');
});

test('führt Aufgabenlisten mit Eingabetaste und Mausklick', async ({ page }) => {
  const surface = await mountEditor(page, 'Belege');
  await surface.getByText('Belege').click();
  await page.keyboard.press('End');
  await page.getByRole('button', { name: 'Aufgabenliste' }).click();
  await page.keyboard.press('Enter');
  await page.keyboard.type('Buchung');
  await surface.getByRole('checkbox').first().check();
  await expectSaved(page).toBe('- [x] Belege\n- [ ] Buchung');
  await page.keyboard.press('Control+z');
  await expectSaved(page).toBe('- [ ] Belege\n- [ ] Buchung');
});
