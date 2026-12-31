// Fachkatalog: BWA-IMPORT-MAPPING-001, BWA-PROJECTION-001
//
// BWA-Import und seine Seiten gegen PostgreSQL mit der App- und Portalrolle: Addison und
// DATEV speichern über denselben Weg, die Reihenfolge der Importe ändert die
// aktuelle Periode nicht, und nur volle Jahre werden Planbasis. Ersetzt sind
// Anmeldung, next/cache und der Router; DATEV-Dateien liest der echte Lesedienst.
import { portalmodul } from '@taxtronik/db/testing/zwei-prozesse';
import { randomUUID } from 'node:crypto';
import { strToU8, zipSync } from 'fflate';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { dbSuite } from '@taxtronik/db/testing/db-suite';
import type { PrismaClient } from '@taxtronik/db';
import { openPortalFixture } from '@taxtronik/db/testing/gwg-fixture';
import { mitLesedienst } from '@taxtronik/lesedienst/testing';

const m = vi.hoisted(() => ({ staff: null as unknown, portal: null as unknown }));
vi.mock('@/app/portal/(protected)/bwa/page', (laden) => portalmodul(laden));
vi.mock('@/app/portal/(protected)/bwa/plan/new/page', (laden) => portalmodul(laden));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));
vi.mock('next/navigation', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/navigation')>()),
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }),
}));
vi.mock('@/server/auth/staff', () => ({
  staffAuth: async () => m.staff,
  fibuAuditorAuth: async () => null,
}));
vi.mock('@/server/auth/staff-page', () => ({ requireStaffPage: async () => m.staff }));
vi.mock('@/server/auth/portal', () => ({ portalAuth: async () => m.portal }));

import { underPortalLayout } from '@/__tests__/portal-layout';
import PortalBwaPage from '@/app/portal/(protected)/bwa/page';
import PortalNewPlanPage from '@/app/portal/(protected)/bwa/plan/new/page';
import ClientBwaPage from '../page';
import PeriodPage from '../[periodId]/page';
import StaffDashboardPage from '../plans/page';
import StaffNewPlanPage from '../plans/new/page';
import { createStaffPlanAction } from '../plans/actions';
import { importAddisonCsvAction, importDatevXlsxAction } from '../actions';
import { leseCsvDatei } from '@/lib/csv-text';

mitLesedienst();

const langform = (zeitraum: string, ergebnis: string, afa: string, erloese = '900.000,00') =>
  [
    'Nummer;Bezeichnung;Zeitraum',
    `;;${zeitraum}`,
    `1990;Summe Erlöse;${erloese}`,
    `3100;Abschreibungen;${afa}`,
    `3250;Vorläufiges Ergebnis;${ergebnis}`,
  ].join('\n');
const HALBJAHR = langform('01.26-06.26', '60.000,00', '10.000,00');
const NEUN_MONATE = langform('01.26-09.26', '-60.000,00', '15.000,00');

/** Kleinste DATEV-Datei: eine Monatsspalte, Beträge als Text wie in Zelltexten. */
function datevDatei(zeilen: Array<[string, string, string]>): FormData {
  const texte = ['Zeile', 'Konto', 'Bezeichnung', 'Dez/2025', ...zeilen.flat()];
  const zelle = (ref: string, text: string) =>
    `<c r="${ref}" t="s"><v>${texte.indexOf(text)}</v></c>`;
  const kopf = ['A', 'B', 'C', 'D'].map((s, i) => zelle(`${s}1`, texte[i]!)).join('');
  const daten = zeilen
    .map(([nummer, label, betrag], i) => {
      const r = i + 2;
      return `<row r="${r}">${zelle(`A${r}`, nummer)}${zelle(`C${r}`, label)}${zelle(`D${r}`, betrag)}</row>`;
    })
    .join('');
  const bytes = zipSync({
    'xl/workbook.xml': strToU8(
      '<workbook xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="BWA" sheetId="1" r:id="rId1"/></sheets></workbook>',
    ),
    'xl/_rels/workbook.xml.rels': strToU8(
      '<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/></Relationships>',
    ),
    'xl/sharedStrings.xml': strToU8(
      `<sst>${texte.map((text) => `<si><t>${text}</t></si>`).join('')}</sst>`,
    ),
    'xl/worksheets/sheet1.xml': strToU8(
      `<worksheet><sheetData><row r="1">${kopf}</row>${daten}</sheetData></worksheet>`,
    ),
  });
  const upload = new FormData();
  upload.set('file', new File([bytes as Uint8Array<ArrayBuffer>], 'vorjahresvergleich.xlsx'));
  return upload;
}

dbSuite('BWA-Import und Auswertung (PostgreSQL)', () => {
  let owner!: PrismaClient;
  let app!: PrismaClient;
  let tenantId = '';
  let staffId = '';
  let clientId = '';

  beforeAll(async () => {
    ({ prisma: app } = await import('@taxtronik/db'));
    ({ prismaOwner: owner } = await import('@taxtronik/db/owner-client'));
    const suffix = randomUUID();
    tenantId = (
      await owner.tenant.create({ data: { slug: `bwa-${suffix}`, name: 'Kanzlei Beispiel' } })
    ).id;
    await owner.tenantSetting.create({ data: { tenantId, key: 'modules', value: { bwa: true } } });
    staffId = (
      await owner.staffUser.create({
        data: {
          tenantId,
          email: `bwa-${suffix}@example.test`,
          fullName: 'Anna Muster',
          passwordHash: 'x',
          roles: { create: { role: 'ADMIN' } },
        },
      })
    ).id;
    m.staff = {
      user: {
        id: staffId,
        staffId,
        tenantId,
        fullName: 'Anna Muster',
        roles: ['ADMIN'],
        permissions: [],
        accountKind: 'STAFF',
      },
    };
  });

  afterAll(async () => {
    await Promise.all([owner?.$disconnect(), app?.$disconnect()]);
  });

  beforeEach(async () => {
    // 21.12.2026, 00:30 Uhr in Berlin, noch 20.12.2026 in UTC.
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-20T23:30:00Z') });
    clientId = (
      await owner.client.create({ data: { tenantId, kind: 'JURPERS', name: 'Max Beispiel GmbH' } })
    ).id;
    await openPortalFixture(owner, { tenantId, clientId, verifiedBy: staffId });
    const contact = await owner.clientContact.create({
      data: {
        tenantId,
        clientId,
        fullName: 'Max Beispiel',
        email: `${randomUUID()}@example.test`,
      },
    });
    m.portal = { user: { tenantId, clientId, contactId: contact.id, fullName: 'Max Beispiel' } };
  });
  afterEach(() => vi.useRealTimers());

  const importiere = (csv: string, fileName = 'bwa.csv') =>
    importAddisonCsvAction({ clientId, fileName, csv });
  const params = () => ({ params: Promise.resolve({ id: clientId }) });
  const text = (html: string) => html.replace(/<[^>]+>/g, ' ').replace(/[\s\u00a0]+/g, ' ');
  const seite = async (page: Promise<React.ReactElement>) => text(renderToStaticMarkup(await page));
  const perioden = () =>
    owner.bwaPeriod.findMany({
      where: { clientId },
      include: { positions: { orderBy: { number: 'asc' } } },
      orderBy: { periodKey: 'asc' },
    });

  describe('gemeinsamer Speicherweg (N116)', () => {
    it.each([
      [
        'ADDISON',
        'bwa.csv',
        () =>
          importiere(
            'Nummer;Bezeichnung;Zeitraum;Ant.\n;;12.25-12.25;in %\n1100;Personalkosten;1.500,00-;12,50',
          ),
        12.5,
      ],
      [
        'DATEV',
        'vorjahresvergleich.xlsx',
        () =>
          importDatevXlsxAction(
            { clientId },
            datevDatei([['1100', 'Personalkosten', '1.500,00-']]),
          ),
        null,
      ],
    ] as const)(
      '%s: speichert Periode, Position und Audit und überspringt sie beim zweiten Mal',
      async (source, fileName, importieren, anteil) => {
        await expect(importieren()).resolves.toMatchObject({ ok: true, imported: 1, skipped: 0 });
        const [periode, ...weitere] = await perioden();
        expect(weitere).toEqual([]);
        expect(periode).toMatchObject({
          tenantId,
          clientId,
          periodType: 'MONTH',
          periodKey: '2025-12',
          source,
          sourceRef: fileName,
          importedById: staffId,
        });
        expect(
          periode!.positions.map(({ number, label, amount, sharePct }) => [
            number,
            label,
            Number(amount),
            sharePct === null ? null : Number(sharePct),
          ]),
        ).toEqual([[1100, 'Personalkosten', -1500, anteil]]);

        await expect(importieren()).resolves.toMatchObject({ ok: true, imported: 0, skipped: 1 });
        const audits = await owner.auditLog.findMany({
          where: { tenantId, action: 'bwa.import', resourceId: periode!.id },
        });
        expect(audits.map((a) => a.after)).toEqual([
          { clientId, periodKey: '2025-12', source, fileName, positionCount: 1 },
        ]);
      },
    );

    it.each([
      [
        'ADDISON',
        () =>
          importiere(
            'Nummer;Bezeichnung;Zeitraum\n;;12.25-12.25\n1100;Löhne;1,00\n1100;Gehälter;2,00',
          ),
      ],
      [
        'DATEV',
        () =>
          importDatevXlsxAction(
            { clientId },
            datevDatei([
              ['1100', 'Löhne', '1,00'],
              ['1100', 'Gehälter', '2,00'],
            ]),
          ),
      ],
    ] as const)(
      '%s: nennt eine doppelte Positionsnummer und speichert nichts',
      async (_q, lauf) => {
        await expect(lauf()).resolves.toEqual({
          ok: false,
          error:
            'Position 1100 kommt in 12/2025 mehrfach vor. Es wurde nichts importiert. Bitte die Datei prüfen.',
        });
        expect(await perioden()).toEqual([]);
      },
    );
  });

  // Vollprüfung 2026-12-21 (M18): Ergebnis und Marge blieben nach dem Import leer.
  it('führt eine Kompakt-CSV in Windows-1252 von den Bytes bis in die Übersicht', async () => {
    const kompakt = [
      '10218 - Kurzfristige Erfolgsrechnung',
      ';Summe Erlöse;Betriebseinnahmen;Summe Personalkosten;Summe der Kosten;Vorläufiges Ergebnis',
      'Geschäftsjahr 01.25-12.25;175369,59;188115,80;28230,27;105755,96;69004,42',
    ].join('\r\n');
    const datei = await leseCsvDatei(new Blob([Buffer.from(kompakt, 'latin1')]));
    if (!datei.ok) throw new Error(datei.error);
    await expect(importiere(datei.text)).resolves.toEqual({
      ok: true,
      imported: 1,
      skipped: 0,
      warnings: [],
    });
    // Von Hand: 69.004,42 / 175.369,59 = 39,35 %; 28.230,27 / 175.369,59 = 16,10 %.
    expect(await seite(ClientBwaPage(params()))).toContain(
      '2025 175.370 € 105.756 € 69.004 € 39,3 % 16,1 %',
    );
  });

  // Vollprüfung 2026-12-21 (M18): NUL-Zeichen endeten als „Datenbankfehler.“.
  it('meldet NUL-Zeichen verständlich und speichert nichts', async () => {
    await expect(
      importiere('Nummer;Bezeichnung;Zeitraum\n;;12.25-12.25\n1990;Summe\0 Erlöse;1,00'),
    ).resolves.toEqual({ ok: false, error: expect.stringContaining('UTF-16') });
    await expect(importiere(' \n')).resolves.toEqual({ ok: false, error: 'Die Datei ist leer.' });
    expect(await perioden()).toEqual([]);
  });

  // Vollprüfung 2026-12-21 (M24). Von Hand gerechnet: 60.000 + 10.000 = 70.000 €
  // bis Juni, −60.000 + 15.000 = −45.000 € bis September, je Monat −45.000 / 9 = −5.000 €.
  describe.each([
    ['Juni zuerst', [HALBJAHR, NEUN_MONATE]],
    ['September zuerst', [NEUN_MONATE, HALBJAHR]],
  ] as const)('zwei kumulierte Stände desselben Jahres, %s', (_name, reihenfolge) => {
    beforeEach(async () => {
      for (const csv of reihenfolge) {
        await expect(importiere(csv)).resolves.toMatchObject({ ok: true, imported: 1 });
      }
    });

    it.each([
      ['Portal', () => underPortalLayout(PortalBwaPage())],
      ['Kanzlei', () => StaffDashboardPage(params())],
    ] as const)('%s: rechnet mit Januar bis September', async (_ansicht, page) => {
      const html = await seite(page());
      expect(html).toContain('Basis: 2026-01-2026-09');
      expect(html).toContain('-45.000 €');
      expect(html).toContain('-5.000 €');
      expect(html).toContain('Negativer operativer Cashflow');
      expect(html).toContain('Lfd. Jahr 2026-01-2026-09 (9/12 Monate)');
      expect(html).not.toContain('70.000 €');
    });

    it('Importseite: führt den jüngeren Stand zuerst', async () => {
      const html = await seite(ClientBwaPage(params()));
      expect(html.indexOf('2026-01-2026-09')).toBeGreaterThan(-1);
      expect(html.indexOf('2026-01-2026-09')).toBeLessThan(html.indexOf('2026-01-2026-06'));
      // −60.000 / 900.000 = −6,67 %
      expect(html).toContain('-6,7 %');
    });
  });

  it('Periodenseite: nennt Quoten und Anteile in deutscher Schreibweise', async () => {
    await importiere(
      'Nummer;Bezeichnung;Zeitraum;Ant.\n;;12.25-12.25;in %\n1990;Summe Erlöse;8.000,00;100,00\n3030;Personalkosten;1.000,00;12,50',
    );
    const [periode] = await perioden();
    const html = await seite(
      PeriodPage({ params: Promise.resolve({ id: clientId, periodId: periode!.id }) }),
    );
    expect(html).toContain('Personalquote 12,5 %');
    expect(html).toContain('3030 Personalkosten 1.000,00 € 12,5 %');
  });

  it('Teiljahre verdrängen volle Jahre nicht aus der Jahresübersicht', async () => {
    for (const jahr of [22, 23, 24, 25]) {
      await importiere(langform(`01.${jahr}-12.${jahr}`, '1,00', '1,00'));
    }
    for (const monat of ['02', '04', '05', '06', '07', '08', '09', '10', '11']) {
      await importiere(langform(`01.26-${monat}.26`, '1,00', '1,00'));
    }
    for (const page of [
      ClientBwaPage(params()),
      StaffDashboardPage(params()),
      underPortalLayout(PortalBwaPage()),
    ]) {
      const html = await seite(page);
      const jahre = html.slice(html.indexOf('Jahresübersicht'), html.indexOf('Weitere Zeiträume'));
      expect(jahre.match(/\b20\d\d(?:-\d\d-20\d\d-\d\d)?(?= \d)/g)).toEqual([
        '2025',
        '2024',
        '2023',
        '2022',
      ]);
    }
  });

  // Vollprüfung 2026-12-21 (M25): Quartal, Monat und Teiljahr wurden 1:1 zum Jahresplan.
  describe('Planbasis', () => {
    beforeEach(async () => {
      for (const zeitraum of ['01.25-12.25', '07.24-06.25', '07.26-09.26', '09.26-09.26']) {
        await importiere(langform(zeitraum, '1,00', '1,00'));
      }
      await importiere(NEUN_MONATE);
    });

    it.each([
      ['Portal', () => underPortalLayout(PortalNewPlanPage())],
      ['Kanzlei', () => StaffNewPlanPage(params())],
    ] as const)('%s: bietet nur volle Jahre an und nennt den Grund', async (_ansicht, page) => {
      const html = renderToStaticMarkup(await page());
      const optionen = [...html.matchAll(/<option[^>]*>([^<]*)<\/option>/g)].map((o) => o[1]);
      expect(optionen).toEqual(['— Basis frei / leere Werte —', '2025', '2024-07-2025-06']);
      expect(text(html)).toContain(
        'Als Basis dienen nur volle Jahre. Nicht angeboten: 2026-01-2026-09, 2026-Q3, 2026-09. ' +
          'Ihre Beträge sind keine Jahreswerte und werden nicht hochgerechnet.',
      );
    });

    it('lehnt eine Teilperiode auch in der Action ab', async () => {
      const [voll, quartal] = await Promise.all(
        ['2025', '2026-Q3'].map((periodKey) =>
          owner.bwaPeriod.findFirstOrThrow({ where: { clientId, periodKey } }),
        ),
      );
      const plan = (basePeriodId: string) => ({
        name: 'Planung 2027',
        year: 2027,
        basePeriodId,
        notes: null,
        status: 'FINAL' as const,
        lines: [{ axis: 'REVENUE' as const, amount: 250000, note: null }],
      });
      await expect(createStaffPlanAction(clientId, plan(quartal!.id))).resolves.toEqual({
        ok: false,
        error: 'Als Planbasis dienen nur volle Jahre; 2026-Q3 ist kein volles Jahr.',
      });
      expect(await owner.bwaPlan.count({ where: { clientId } })).toBe(0);
      // Die Weiterleitung auf die angelegte Planung belegt den Erfolg.
      await createStaffPlanAction(clientId, plan(voll!.id)).catch((e: { digest?: string }) => {
        expect(e.digest).toContain('NEXT_REDIRECT');
      });
      expect(await owner.bwaPlan.findMany({ where: { clientId } })).toMatchObject([
        { basePeriodId: voll!.id, year: 2027 },
      ]);
    });
  });
});
