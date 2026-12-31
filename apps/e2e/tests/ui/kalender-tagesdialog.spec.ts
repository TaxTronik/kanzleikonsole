// „+n weitere“ im Kalender: Auch an einem vollen Tag sind alle Einträge mit der Maus erreichbar.
import { expect, test } from '@playwright/test';
import { build } from 'esbuild';
import { fileURLToPath } from 'node:url';
import { addWebStyles } from '../helpers/web-styles';

const webRoot = fileURLToPath(new URL('../../../web/', import.meta.url));
const EINTRAEGE = 55;

function buildTag() {
  return build({
    stdin: {
      resolveDir: webRoot,
      loader: 'tsx',
      contents: `
        import {createRoot} from 'react-dom/client';
        import {MoreEntries} from './src/components/calendar-more-entries';
        const eintraege = Array.from({length: ${EINTRAEGE}}, (_, i) =>
          <button key={i} type="button" className="cal-pill cal-pill-appointment w-full text-left"
            onClick={() => { document.title = 'Eintrag ' + (i + 1); }}>Eintrag {i + 1}</button>);
        createRoot(document.getElementById('root')).render(
          <MoreEntries count={${EINTRAEGE}} dateLabel="02.03.2027">{eintraege}</MoreEntries>);`,
    },
    bundle: true,
    write: false,
    platform: 'browser',
    jsx: 'automatic',
    outdir: 'fixture',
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
            contents: `export const useRouter = () => ({refresh(){}});export const unstable_rethrow = () => {};
              export const unstable_isUnrecognizedActionError = () => false;`,
          }));
        },
      },
    ],
  });
}

let bundle: ReturnType<typeof buildTag> | undefined;

test('Tagesdialog mit vielen Einträgen lässt sich bis zum letzten scrollen', async ({ page }) => {
  await page.setContent('<main id="root"></main>');
  await addWebStyles(page);
  bundle ??= buildTag();
  const { outputFiles } = await bundle;
  await page.addScriptTag({ content: outputFiles.find((file) => file.path.endsWith('.js'))!.text });
  await page.getByRole('button', { name: /weitere Einträge am/ }).click();

  const dialog = page.getByRole('dialog', { name: 'Weitere Einträge am 02.03.2027' });
  const erster = dialog.getByRole('button', { name: 'Eintrag 1', exact: true });
  const letzter = dialog.getByRole('button', { name: `Eintrag ${EINTRAEGE}` });
  await expect(erster).toBeInViewport({ ratio: 1 });
  await expect(letzter).not.toBeInViewport();
  await erster.hover();
  await page.mouse.wheel(0, 10_000);
  await expect(letzter).toBeInViewport({ ratio: 1 });
  await letzter.click();
  await expect(page).toHaveTitle(`Eintrag ${EINTRAEGE}`);
  // Überschrift und Schließen bleiben dabei stehen.
  await expect(dialog.getByRole('heading')).toBeInViewport({ ratio: 1 });
  await dialog.getByRole('button', { name: 'Schließen' }).click();
  await expect(dialog).toHaveCount(0);
});
