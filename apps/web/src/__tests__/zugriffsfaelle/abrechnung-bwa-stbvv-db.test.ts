// Fachkatalog: ACCESS-CLIENT-MODE-001
import { fall, formular, pruefeZugriff } from './pruefe';
import { strToU8, zipSync } from 'fflate';
import { vi } from 'vitest';
import { STBVV_VERSION, type FeeCalculationInput } from '@taxtronik/tax';
import {
  deleteBwaPeriodAction,
  importAddisonCsvAction,
  importDatevXlsxAction,
} from '@/app/staff/(protected)/clients/[id]/bwa/actions';
import {
  createStaffPlanAction,
  deleteStaffPlanAction,
  updateStaffPlanAction,
} from '@/app/staff/(protected)/clients/[id]/bwa/plans/actions';
import {
  createStbvvDraftAction,
  saveStbvvQuoteAction,
} from '@/app/staff/(protected)/stbvv/actions';
import { formRevision } from '@/server/actions/form-revision';
import { bwaPlanState } from '@/server/actions/record-states';
import { feeJson, validateFeeCalculation } from '@/server/stbvv/service';
import { GEHEIM, type Kanzlei } from './kanzlei';

vi.mock('node:worker_threads', async (original) =>
  (await import('@/__tests__/worker-aus-quelle')).mitTsx(await original()),
);

const ADDISON = 'Nummer;Bezeichnung;Zeitraum\n;;01.25-12.25\n1990;Summe Erlöse;100,00';
const PLAN = { name: 'Planung', status: 'FINAL', lines: [] } as const;

function datevMappe(): File {
  const texte = ['Zeile', 'Konto', 'Bezeichnung', 'Dez/2024', '1020', 'Umsatzerlöse'];
  const text = (ort: string, nr: number) => `<c r="${ort}" t="s"><v>${nr}</v></c>`;
  const kopf = ['A1', 'B1', 'C1', 'D1'].map(text).join('');
  const bytes = zipSync({
    'xl/workbook.xml': strToU8(
      '<workbook xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="BWA" sheetId="1" r:id="rId1"/></sheets></workbook>',
    ),
    'xl/_rels/workbook.xml.rels': strToU8(
      '<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/></Relationships>',
    ),
    'xl/sharedStrings.xml': strToU8(
      `<sst>${texte.map((t) => `<si><t>${t}</t></si>`).join('')}</sst>`,
    ),
    'xl/worksheets/sheet1.xml': strToU8(
      `<worksheet><sheetData><row r="1">${kopf}</row><row r="2">${text('A2', 4)}${text('C2', 5)}<c r="D2"><v>15000</v></c></row></sheetData></worksheet>`,
    ),
  });
  return new File([new Uint8Array(bytes)], 'bwa.xlsx');
}

const jahr = (k: Kanzlei, year: number) =>
  k.owner.bwaPeriod.create({
    data: {
      tenantId: k.tenantId,
      clientId: k.vertraulich.id,
      periodType: 'YEAR',
      periodKey: String(year),
      fromDate: new Date(`${year}-01-01`),
      toDate: new Date(`${year}-12-31`),
      source: 'ADDISON',
      importedById: k.personen.zustaendig,
    },
  });
const planung = (k: Kanzlei) =>
  k.owner.bwaPlan.create({
    data: {
      tenantId: k.tenantId,
      clientId: k.vertraulich.id,
      name: `Planung ${GEHEIM}`,
      year: 2027,
      createdBy: k.personen.zustaendig,
      createdByType: 'STAFF',
    },
  });

const KALKULATION: FeeCalculationInput = {
  lawVersion: STBVV_VERSION,
  currentLawConfirmed: true,
  matterReviewConfirmed: true,
  lines: [
    {
      id: 'zeit',
      feeId: '28',
      matter: 'Bescheid 2025',
      rate: 20,
      minutes: 31,
      justification: 'Zeit geprüft.',
    },
  ],
  expenses: [],
  vatRate: 19,
};
const tag = (versatz: number) =>
  new Date(Date.now() + versatz * 86_400_000).toISOString().slice(0, 10);

pruefeZugriff('BWA, Planung und StBVV', [
  fall(importAddisonCsvAction)({
    angaben: (_k, _v, clientId) => [{ clientId, fileName: 'bwa.csv', csv: ADDISON }],
  }),
  fall(importDatevXlsxAction)({
    angaben: (_k, _v, clientId) => [{ clientId }, formular({ file: datevMappe() })],
  }),
  fall(deleteBwaPeriodAction)({
    vorbereiten: (k) => jahr(k, 2022),
    fremderMandant: true,
    angaben: (_k, { id }, clientId) => [null, formular({ periodId: id, clientId })],
  }),
  fall(createStaffPlanAction)({
    vorbereiten: (k) => jahr(k, 2023),
    fremderMandant: true,
    angaben: (_k, { id }, clientId) => [
      clientId,
      { ...PLAN, lines: [], year: 2027, basePeriodId: id },
    ],
  }),
  fall(updateStaffPlanAction)({
    vorbereiten: planung,
    fremderMandant: true,
    angaben: (_k, plan, clientId) => [
      clientId,
      {
        ...PLAN,
        lines: [],
        planId: plan.id,
        expectedRevision: formRevision(bwaPlanState({ ...plan, lines: [] })),
      },
    ],
  }),
  fall(deleteStaffPlanAction)({
    vorbereiten: planung,
    fremderMandant: true,
    angaben: (_k, { id }, clientId) => [clientId, { planId: id }],
  }),
  fall(saveStbvvQuoteAction)({
    angaben: (_k, _v, clientId) => [clientId, 'Honorar 2025', KALKULATION],
  }),
  fall(createStbvvDraftAction)({
    vorbereiten: (k) => {
      const { input, result } = validateFeeCalculation(KALKULATION);
      return k.owner.stbvvQuote.create({
        data: {
          tenantId: k.tenantId,
          clientId: k.vertraulich.id,
          title: `Honorar ${GEHEIM}`,
          lawVersion: STBVV_VERSION,
          inputs: feeJson(input),
          result: feeJson(result),
          createdBy: k.personen.zustaendig,
        },
      });
    },
    fremderMandant: true,
    angaben: (_k, { id }, clientId) => [clientId, id, tag(0), tag(14)],
  }),
]);
