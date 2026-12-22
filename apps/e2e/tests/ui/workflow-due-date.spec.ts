// Fachkatalog: WORKFLOW-LIFECYCLE-001
// Fälligkeit eines Workflow-Schritts mit echter Tastatureingabe: Der Browser
// meldet schon nach den ersten Ziffern gültige Zwischendaten. Die Feldreihenfolge
// hängt von der Browsersprache ab; Tag und Monat sind deshalb gleich gewählt.
import { expect, test, type Page } from '@playwright/test';
import { build } from 'esbuild';
import { fileURLToPath } from 'node:url';

const webRoot = fileURLToPath(new URL('../../../web/', import.meta.url));

function buildRow() {
  return build({
    stdin: {
      resolveDir: webRoot,
      loader: 'tsx',
      contents: `
        import {useState} from 'react';
        import {createRoot} from 'react-dom/client';
        import {WorkflowItemRow} from './src/app/staff/(protected)/clients/[id]/workflows/item-row';
        function Zeile() {
          const [dueDate, setDueDate] = useState(window.fixtureDueDate);
          window.serverSpeichert = setDueDate;
          return <ul><WorkflowItemRow id="schritt" clientId="mandant" title="Unterlagen prüfen"
            description={null} kind="TASK" config={{}} n8nEvent={null} dueDate={dueDate}
            doneAt={null} state="NOT_EXECUTED" unsentRecipients={[]} notes={null}
            assigneeStaffId={null} skill={null} staffOptions={[]} triggeredRequestId={null}
            comments={[]} documents={[]}/></ul>;
        }
        createRoot(document.getElementById('root')).render(<Zeile/>);`,
    },
    bundle: true,
    write: false,
    platform: 'browser',
    jsx: 'automatic',
    outdir: 'fixture',
    define: { 'process.env.NODE_ENV': '"production"' },
    plugins: [
      {
        name: 'workflow-actions',
        setup(builder) {
          builder.onResolve({ filter: /^next\/navigation$/ }, () => ({
            path: 'router',
            namespace: 'fixture',
          }));
          builder.onResolve({ filter: /^next\/link$/ }, () => ({
            path: 'link',
            namespace: 'fixture',
          }));
          builder.onResolve({ filter: /(^\.|\/context)\/actions$/ }, () => ({
            path: 'actions',
            namespace: 'fixture',
          }));
          builder.onLoad({ filter: /.*/, namespace: 'fixture' }, ({ path }) => ({
            contents: {
              router:
                'export const useRouter = () => ({refresh(){}});export const unstable_rethrow=()=>{};export const unstable_isUnrecognizedActionError=()=>false;',
              link: 'export default function Link() { return null; }',
              actions: `const ok = async () => ({ok:true});
                export const setItemDueDateAction = async ({dueDate}) => {
                  await window.captureDueDate(dueDate);
                  window.serverSpeichert(dueDate && dueDate + 'T00:00:00.000Z');
                  return {ok:true};
                };
                export {ok as toggleItemDoneAction, ok as setItemAssigneeAction, ok as executeItemAction,
                  ok as completeItemWithoutExecutionAction, ok as handoverItemAction,
                  ok as addItemCommentAction, ok as loadKnowledgeContextAction};`,
            }[path],
          }));
        },
      },
    ],
  });
}

let bundle: ReturnType<typeof buildRow> | undefined;

async function openRow(page: Page, dueDate: string | null) {
  const saved: Array<string | null> = [];
  await page.exposeFunction('captureDueDate', (value: string | null) => {
    saved.push(value);
  });
  await page.setContent('<main id="root"></main><button type="button">Woanders</button>');
  await page.evaluate((value) => Object.assign(window, { fixtureDueDate: value }), dueDate);
  bundle ??= buildRow();
  const { outputFiles } = await bundle;
  await page.addScriptTag({ content: outputFiles.find((file) => file.path.endsWith('.js'))!.text });
  return saved;
}

test.describe('Fälligkeit eines Workflow-Schritts eintippen', () => {
  for (const [stand, dueDate, knopf] of [
    ['vorhandene', '2026-12-20T00:00:00.000Z', /^fällig 20\.12\.2026$/],
    ['leere', null, '+ Frist setzen'],
  ] as const) {
    for (const abschluss of ['Enter', 'Verlassen'] as const) {
      test(`${stand} Fälligkeit, gespeichert mit ${abschluss}`, async ({ page }) => {
        const saved = await openRow(page, dueDate);
        await page.getByRole('button', { name: knopf }).click();
        await page.keyboard.type('02022027', { delay: 20 });
        expect(saved).toEqual([]);
        if (abschluss === 'Enter') await page.keyboard.press('Enter');
        else await page.getByRole('button', { name: 'Woanders' }).click();
        const gespeichert = page.getByRole('button', { name: /^fällig 2\.2\.2027$/ });
        await expect(gespeichert).toBeVisible();
        // Enter öffnet das Feld nicht gleich wieder und lässt den Fokus dort stehen.
        if (abschluss === 'Enter') await expect(gespeichert).toBeFocused();
        else await expect(page.getByRole('button', { name: 'Woanders' })).toBeFocused();
        expect(saved).toEqual(['2027-02-02']);
      });
    }
  }

  test('Escape verwirft, eine unvollständige Eingabe wird gemeldet', async ({ page }) => {
    const saved = await openRow(page, null);
    await page.getByRole('button', { name: '+ Frist setzen' }).click();
    await page.keyboard.type('02022027');
    await page.keyboard.press('Escape');
    await expect(page.getByRole('button', { name: '+ Frist setzen' })).toBeFocused();
    await page.keyboard.press('Enter');
    await page.keyboard.type('0202');
    await page.keyboard.press('Enter');
    await expect(page.getByText('Bitte ein vollständiges Datum eingeben.')).toBeVisible();
    expect(saved).toEqual([]);
  });
});
