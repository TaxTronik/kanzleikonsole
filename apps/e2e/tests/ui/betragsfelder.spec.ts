// Fachkatalog: STBVV-CALCULATION-001, INV-VAT-TOTALS-001, FORM-SCHEMA-SNAPSHOT-001
// Geldbeträge in deutscher Schreibweise, mit der Tastatur in echte Formulare
// getippt. Ein `type="number"`-Feld las „1.500“ als 1,5 und verwarf „2.500,00“;
// jsdom bildet dieses Browserverhalten nicht nach.
import { build, type Plugin } from 'esbuild';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test, type Page } from '@playwright/test';
import { chooseClient } from '../helpers/client-combobox';

const webRoot = fileURLToPath(new URL('../../../web/', import.meta.url));
const origin = 'https://betrag.test';
const EINGABEN = [
  ['1.500', 1500],
  ['2.500,00', 2500],
  ['2500,00', 2500],
  ['12,50', 12.5],
] as const;
const MEHRDEUTIG = '1,234.56';
const FORMAT = /^Bitte eine(?:n Betrag| Zahl) im Format 1\.234,56? angeben\.$/;

interface Formular {
  name: string;
  /** Auszug aus dem Einstiegsmodul: Importe und das gerenderte Element. */
  importe: string;
  element: string;
  /** Pflichtangaben vor dem ersten Betrag. */
  vorbereiten?: (page: Page) => Promise<void>;
  /** Beschriftung der Betragsfelder und ihr Ort im Aufruf der Server-Action. */
  felder: ReadonlyArray<readonly [label: string | RegExp, pfad: string]>;
  absenden: (page: Page) => Promise<void>;
  /**
   * Wer eine unlesbare Eingabe aufhält: die Prüfung des Browsers beim Absenden
   * (Standard), der Knopf des Formulars oder erst der Server.
   */
  sperre?: 'knopf' | 'server';
}

const klick = (name: string | RegExp) => (page: Page) =>
  page.getByRole('button', { name }).first().click();
const mandantWaehlen = (page: Page) =>
  chooseClient(page, page.getByRole('combobox', { name: /Mandant/ }), 'Max Beispiel GmbH');
const EIGENE_FELDER = `['NUMBER', 'MONEY'].map((type) => ({id: type, key: type, label: type, type,
  required: false, helpText: null, defaultValue: null, minValue: null, maxValue: null, options: null}))`;

const FORMULARE: Formular[] = [
  {
    name: 'Rechnung',
    importe: `import {NewInvoiceForm} from './src/app/staff/(protected)/invoices/new/form';`,
    element: `<NewInvoiceForm initialIssueDate="2026-07-01" initialDueDate="2026-07-31"/>`,
    vorbereiten: async (page) => {
      await mandantWaehlen(page);
      await page.getByLabel('Betreff', { exact: true }).fill('Beratung');
      await page.getByLabel('Beschreibung', { exact: true }).fill('Beratungsstunde');
    },
    felder: [
      ['Menge', '0.positions.0.quantity'],
      [/^Einzelpreis/, '0.positions.0.unitPrice'],
    ],
    absenden: klick('Rechnung anlegen'),
  },
  {
    name: 'PDF-Rechnung',
    importe: `import {ExternalInvoiceForm} from './src/app/staff/(protected)/invoices/new/external-form';`,
    element: `<ExternalInvoiceForm categories={[]} initialIssueDate="2026-07-01" initialDueDate="2026-07-15"/>`,
    vorbereiten: async (page) => {
      await mandantWaehlen(page);
      await page.getByLabel(/Rechnungsnummer/).fill('EXT-1');
      await page.getByLabel(/Betreff/).fill('Externe Abrechnung');
      await page.getByLabel(/PDF-Datei/).setInputFiles({
        name: 'beleg.pdf',
        mimeType: 'application/pdf',
        buffer: Buffer.from('%PDF-1.4\n%%EOF'),
      });
    },
    felder: [[/^Betrag \(Brutto/, '0.totalAmount']],
    absenden: klick(/Rechnung speichern/),
  },
  {
    name: 'Stundenabrechnung',
    importe: `import {BillingForm} from './src/app/staff/(protected)/clients/[id]/billing/billing-form';`,
    element: `<BillingForm clientId="mandant" totalHours={1} initialIssueDate="2026-07-01" initialDueDate="2026-07-31"/>`,
    felder: [['Stundensatz', '0.hourlyRate']],
    absenden: klick(/Rechnung erstellen/),
  },
  {
    name: 'Gebührenrechner',
    importe: `import {FeeCalculatorForm} from './src/app/staff/(protected)/stbvv/calculator-form';`,
    element: `<FeeCalculatorForm canSave fixedClient={{id: 'mandant', name: 'Max Beispiel GmbH'}}/>`,
    vorbereiten: async (page) => {
      await klick(/^Gebührenposition hinzufügen/)(page);
      await page.getByLabel(/^Angelegenheit/).fill('Einkommensteuer 2025');
      await page.getByLabel(/^Wertberechnung/).fill('Summe der Einkünfte geprüft');
      await page.getByRole('checkbox', { name: /^Aktueller Rechtsstand/ }).check();
      await page.getByRole('checkbox', { name: /^Gegenstandswerte/ }).check();
    },
    felder: [[/^Ausgangswert/, '2.lines.0.rawValue']],
    absenden: klick('Im Mandat speichern'),
    sperre: 'knopf',
  },
  {
    name: 'Steuererklärung',
    importe: `import {FilingsSection} from './src/app/staff/(protected)/clients/[id]/notices/filings/filings-section';`,
    element: `<FilingsSection clientId="mandant" filings={[]}/>`,
    vorbereiten: klick('Erklärung erfassen'),
    felder: [
      ['Festgesetzte Steuer (Soll)', '0.expectedAssessed'],
      ['Bisherige VZ', '0.expectedPrepaid'],
      ['Erwartete Erstattung', '0.expectedRefund'],
      ['Erwartete Nachzahlung', '0.expectedPay'],
    ],
    absenden: klick('Speichern'),
    sperre: 'server',
  },
  {
    name: 'Portalformular',
    importe: `import {PortalFormFiller} from './src/app/portal/(protected)/forms/[id]/filler';`,
    element: `<PortalFormFiller fields={${EIGENE_FELDER}} initialAnswers={{}} submitted={false} requestClosed={false} submissionId="test"/>`,
    felder: [
      ['NUMBER', '0.answers.NUMBER'],
      ['MONEY', '0.answers.MONEY'],
    ],
    absenden: klick('Entwurf speichern'),
    sperre: 'knopf',
  },
  {
    name: 'Eigene Mandantenfelder',
    importe: `import {CustomFieldsForm} from './src/app/staff/(protected)/clients/[id]/edit/custom-fields-form';`,
    element: `<CustomFieldsForm clientId="mandant" defs={${EIGENE_FELDER}} initialValues={{}}/>`,
    felder: [
      ['NUMBER', '0.values.NUMBER'],
      ['MONEY', '0.values.MONEY'],
    ],
    absenden: klick('Custom-Felder speichern'),
    sperre: 'server',
  },
  {
    name: 'BWA-Planung',
    importe: `import {PlanEditor} from './src/components/bwa/plan-editor';`,
    element: `<PlanEditor planId="plan" revision="stand" backHref="/" onUpdate={aufruf} onDelete={aufruf}
      initial={{name: 'Plan', notes: '', status: 'DRAFT', lines: []}}/>`,
    felder: [['Erlöse', '0.lines.0.amount']],
    absenden: klick(/Speichern/),
    sperre: 'knopf',
  },
  {
    name: 'Geschäftsprofil im Tax-CMS',
    importe: `import {ProfilFormular} from './src/components/tcms/programm/profil-formular';
      import {leeresProfil} from '@taxtronik/tcms-domain';
      function Profil() {
        const [wert, setWert] = React.useState(leeresProfil);
        return <form onSubmit={(e) => {e.preventDefault(); aufruf(wert.p10)}}>
          <ProfilFormular wert={wert} onChange={setWert} personen={[]} heuteIso="2026-07-01"/>
          <button>Profil speichern</button></form>;
      }`,
    element: `<Profil/>`,
    felder: [
      ['Vorjahresumsatz', '0.vorjahresumsatzEur'],
      ['EU-Fernverkäufe Vorjahr', '0.euFernverkaeufeVorjahrEur'],
      ['EU-Fernverkäufe laufendes Jahr', '0.euFernverkaeufeLfdEur'],
    ],
    absenden: klick('Profil speichern'),
  },
];

/** Server-Actions, Navigation und Links der Formulare durch eine Aufzeichnung ersetzen. */
const grenzen: Plugin = {
  name: 'betrag-grenzen',
  setup(builder) {
    builder.onResolve({ filter: /^next\/(?:navigation|link)$|\/actions$/ }, (args) => ({
      path: args.path.startsWith('.') ? join(args.resolveDir, `${args.path}.ts`) : args.path,
      namespace: 'betrag-grenze',
    }));
    builder.onLoad({ filter: /.*/, namespace: 'betrag-grenze' }, async ({ path }) => {
      if (path === 'next/navigation')
        return {
          contents: `
            export const useRouter = () => ({push() {}, refresh() {}});
            export const unstable_rethrow = () => {};
            export const unstable_isUnrecognizedActionError = () => false;`,
        };
      if (path === 'next/link')
        return {
          contents: 'export default ({children, href}) => <a href={href}>{children}</a>;',
          loader: 'jsx',
          resolveDir: webRoot,
        };
      const quelle = await readFile(path, 'utf8');
      const namen = [...quelle.matchAll(/^export async function (\w+)/gm)].map((t) => t[1]);
      return {
        contents: namen
          .map((name) => `export const ${name} = (...args) => window.aufruf(...args);`)
          .join('\n'),
      };
    });
  },
};

const buendel = new Map<string, Promise<string>>();
function quelltext({ name, importe, element }: Formular) {
  const fertig =
    buendel.get(name) ??
    build({
      stdin: {
        contents: `
          import React from 'react';
          import {createRoot} from 'react-dom/client';
          import {betragOptional} from './src/server/actions/betrag-schema';
          const aufrufe = [];
          const aufruf = async (...args) => {aufrufe.push(args); return {ok: true}};
          // Gelesen wie in der Server-Action, aus dem Text des Feldes oder der fertigen Zahl.
          const gelesen = (pfad) => betragOptional().parse(
            pfad.split('.').reduce((wert, teil) => wert[teil], aufrufe.at(-1)));
          Object.assign(window, {aufruf, aufrufe, gelesen});
          ${importe}
          createRoot(document.querySelector('main')).render(${element});`,
        loader: 'tsx',
        resolveDir: webRoot,
      },
      bundle: true,
      write: false,
      jsx: 'automatic',
      platform: 'browser',
      define: { 'process.env.NODE_ENV': '"production"' },
      plugins: [grenzen],
    }).then((ergebnis) => ergebnis.outputFiles[0]!.text);
  buendel.set(name, fertig);
  return fertig;
}

type Fenster = typeof globalThis & { aufrufe: unknown[]; gelesen: (pfad: string) => unknown };
const anzahlAufrufe = (page: Page) => page.evaluate(() => (globalThis as Fenster).aufrufe.length);

async function oeffnen(page: Page, formular: Formular) {
  await page.goto(origin + '/');
  await page.addScriptTag({ content: await quelltext(formular) });
  await formular.vorbereiten?.(page);
}

async function tippen(page: Page, label: string | RegExp, text: string) {
  const feld = page.getByLabel(label, { exact: true });
  await feld.click();
  await feld.press('ControlOrMeta+A');
  await feld.pressSequentially(text);
  await expect(feld).toHaveValue(text);
  await feld.press('Tab');
  await expect(feld, 'Verlassen ändert die Eingabe nicht').toHaveValue(text);
  return feld;
}

test.beforeEach(async ({ page }) => {
  await page.route(origin + '/**', (route) =>
    new URL(route.request().url()).pathname === '/api/staff/clients/search'
      ? route.fulfill({
          json: {
            clients: [
              {
                id: '11111111-1111-4111-8111-111111111111',
                name: 'Max Beispiel GmbH',
                datevNo: null,
                addisonNo: null,
                allowActive: true,
                mandateEnded: false,
              },
            ],
            limited: false,
            mode: 'search',
          },
        })
      : route.fulfill({
          contentType: 'text/html',
          body: '<!doctype html><html lang="de"><meta name="viewport" content="width=device-width, initial-scale=1"><main></main></html>',
        }),
  );
});

test.describe('Beträge in deutscher Schreibweise', () => {
  for (const formular of FORMULARE) {
    test(`${formular.name}: Getippte Beträge kommen unverfälscht an`, async ({ page }) => {
      for (const [text, wert] of EINGABEN) {
        await test.step(`„${text}“ → ${wert}`, async () => {
          await oeffnen(page, formular);
          for (const [label] of formular.felder) await tippen(page, label, text);
          await formular.absenden(page);
          await expect.poll(() => anzahlAufrufe(page)).toBe(1);
          for (const [, pfad] of formular.felder)
            expect(await page.evaluate((p) => (globalThis as Fenster).gelesen(p), pfad), pfad).toBe(
              wert,
            );
        });
      }
    });

    test(`${formular.name}: Mehrdeutiges wird am Feld abgewiesen`, async ({ page }) => {
      await oeffnen(page, formular);
      const [label] = formular.felder[0]!;
      const feld = await tippen(page, label, MEHRDEUTIG);
      await expect(feld).toHaveAttribute('aria-invalid', 'true');
      await expect(page.getByText(FORMAT).first()).toBeVisible();
      if (formular.sperre === 'server') return;
      await formular.absenden(page);
      if (!formular.sperre)
        await expect(feld, 'Der Browser springt zum fehlerhaften Feld').toBeFocused();
      expect(await anzahlAufrufe(page)).toBe(0);
    });
  }
});
