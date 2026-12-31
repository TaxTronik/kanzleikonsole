// Fachkatalog: ACCESS-CLIENT-MODE-001
//
// Vertraulicher Mandant aus dem Dev-Seed (packages/db/seeds/zugriff-e2e.ts) mit zwei
// angemeldeten Personen: Die Leitung findet ihn und seine Einträge in jeder Liste und
// Suche, die nicht zuständige Mitarbeiterin nirgends, auch nicht über die Adresse. Jede
// Aktion und Route prüfen die Zugriffsfälle (apps/web/src/__tests__/zugriffsfaelle).
import { expect, test, type Page } from '@playwright/test';
import { ADMIN_EMAIL } from './helpers/auth';
import { BOOKER_EMAIL, loginAs, snapshot, sqlText } from './helpers/fibu';
import { gotoReady } from './helpers/page-ready';
import { psql } from './helpers/postgres';

const DATEV_NR = '19998';
/** Steht im Namen des Mandanten und in jedem Titel; gesucht wird in Listen nach der Nummer. */
const NAME = /Probe[ -]Vertraulich/i;

interface Kennungen {
  mandant: string;
  frist: string;
  anforderung: string;
  workflow: string;
  rechnung: string;
}

function kennungen(): Kennungen {
  const zeile = psql(
    `SELECT c.id, f.id, r.id, w.id, i.id
       FROM client c JOIN tenant t ON t.id = c.tenant_id AND t.slug = 'default'
       JOIN tax_deadline f ON f.client_id = c.id
       JOIN request r ON r.client_id = c.id
       JOIN workflow_instance w ON w.client_id = c.id
       JOIN invoice i ON i.client_id = c.id
      WHERE c.datev_no = ${sqlText(DATEV_NR)} AND c.vertraulich;`,
  );
  expect(zeile, 'Vertraulicher Mandant aus dem Dev-Seed fehlt').toMatch(/^([0-9a-f-]{36}\|?){5}$/);
  const [mandant, frist, anforderung, workflow, rechnung] = zeile.split('|');
  return { mandant, frist, anforderung, workflow, rechnung } as Kennungen;
}

const listen = ({ mandant }: Kennungen): string[] => [
  `/staff/clients?q=${DATEV_NR}`,
  '/staff/documents?type=JURPERS',
  '/staff/invoices?status=DRAFT',
  `/staff/requests?q=${DATEV_NR}`,
  `/staff/tax-deadlines?view=list&q=${DATEV_NR}`,
  `/staff/workflows?clientId=${mandant}`,
];

/** Treffer der globalen Suche und der Mandantenauswahl als Text der Antwort. */
async function suchen(page: Page): Promise<string[]> {
  const antworten: string[] = [];
  for (const pfad of [
    '/api/staff/search?q=Probe%20Vertraulich',
    `/api/staff/search?q=${DATEV_NR}`,
    '/api/staff/search?q=PROBE-VERTRAULICH',
    `/api/staff/clients/search?q=${DATEV_NR}`,
  ]) {
    const antwort = await page.request.get(pfad);
    expect(antwort.status(), pfad).toBe(200);
    antworten.push(await antwort.text());
  }
  return antworten;
}

test('Ein vertraulicher Mandant ist für eine nicht zuständige Mitarbeiterin nirgends sichtbar', async ({
  browser,
}, testInfo) => {
  test.setTimeout(240_000);
  const ids = kennungen();

  // Gegenprobe zuerst: Ohne sie bewiese eine leere Liste nichts.
  const leitung = await loginAs(browser, ADMIN_EMAIL);
  const hochgeladen = await leitung.request.post('/api/staff/documents/commit', {
    headers: { Origin: new URL(leitung.url()).origin },
    multipart: {
      file: { name: 'probe.txt', mimeType: 'text/plain', buffer: Buffer.from('Nur zur Probe.') },
      title: `Bericht Probe Vertraulich ${Date.now()}`,
      classification: 'GENERAL',
      clientId: ids.mandant,
    },
  });
  expect(hochgeladen.status(), await hochgeladen.text()).toBe(200);
  const { documentId } = (await hochgeladen.json()) as { documentId: string };
  const download = `/api/staff/documents/${documentId}/download`;
  expect((await leitung.request.get(download)).status()).toBe(200);

  for (const liste of listen(ids)) {
    await gotoReady(leitung, liste);
    await expect(leitung.locator('main').getByText(NAME).first(), liste).toBeVisible();
  }
  const [alles, , rechnung] = await suchen(leitung);
  for (const id of [ids.mandant, ids.anforderung, documentId]) expect(alles).toContain(id);
  expect(rechnung).toContain(ids.rechnung);
  await gotoReady(leitung, `/staff/clients/${ids.mandant}`);
  await expect(leitung.getByRole('heading', { name: NAME }).first()).toBeVisible();
  await snapshot(leitung, testInfo, '1-akte-der-leitung');

  const mitarbeiterin = await loginAs(browser, BOOKER_EMAIL);
  const main = mitarbeiterin.locator('main');
  for (const liste of ['/staff/dashboard', ...listen(ids)]) {
    await gotoReady(mitarbeiterin, liste);
    await expect(main.getByRole('heading').first(), liste).toBeVisible();
    await expect(main.getByText(NAME), liste).toHaveCount(0);
    // Filterlinks wiederholen nur die clientId der aufgerufenen Adresse.
    const verweise = `a[href*="/clients/${ids.mandant}"], a[href*="client=${ids.mandant}"]`;
    await expect(main.locator(verweise), liste).toHaveCount(0);
  }

  for (const treffer of await suchen(mitarbeiterin)) {
    expect(treffer).not.toMatch(NAME);
    for (const id of [...Object.values(ids), documentId]) expect(treffer).not.toContain(id);
  }
  await mitarbeiterin.getByRole('combobox', { name: 'Globale Suche' }).fill('Probe Vertraulich');
  await expect(mitarbeiterin.getByRole('listbox', { name: 'Suchergebnisse' })).toHaveText(
    'Keine Treffer.',
  );
  await snapshot(mitarbeiterin, testInfo, '2-suche-ohne-treffer');

  // Die Akte nennt den Grund oder tut, als gäbe es den Mandanten nicht; beides verrät ihn nicht.
  const abgewiesen = mitarbeiterin
    .getByText(/^Kein Zugriff auf diesen Mandanten/)
    .or(mitarbeiterin.getByRole('heading', { name: 'Seite nicht gefunden' }));
  for (const pfad of [
    `/staff/clients/${ids.mandant}`,
    `/staff/clients/${ids.mandant}/edit`,
    `/staff/clients/${ids.mandant}/workflows/${ids.workflow}`,
    `/staff/requests/${ids.anforderung}`,
    `/staff/invoices/${ids.rechnung}`,
    `/staff/documents/${documentId}`,
  ]) {
    await mitarbeiterin.goto(pfad);
    await expect(abgewiesen, pfad).toBeVisible();
    await expect(mitarbeiterin.getByText(NAME), pfad).toHaveCount(0);
  }
  expect((await mitarbeiterin.request.get(download)).status()).toBe(404);
  await snapshot(mitarbeiterin, testInfo, '3-direktlink');

  await mitarbeiterin.context().close();
  await leitung.context().close();
});
