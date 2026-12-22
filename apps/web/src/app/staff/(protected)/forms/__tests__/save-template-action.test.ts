// Fachkatalog: FORM-SCHEMA-SNAPSHOT-001
// Vollprüfung 2026-12-21 (M87): Minimum und Maximum werden beim Speichern der
// Vorlage je Feldtyp geprüft und in einer Schreibweise gespeichert. Danach friert
// die Zuweisung den Stand ein.
import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({ tx: null as unknown }));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));
vi.mock('@taxtronik/db', () => ({ withTenantContext: vi.fn() }));
vi.mock('@taxtronik/config', () => ({ portalBaseUrl: () => 'https://portal.test' }));
vi.mock('@/server/mail/outbox', () => ({
  enqueueClientContactsMailTx: vi.fn(),
  kickMailOutboxDelivery: vi.fn(),
}));
vi.mock('@/server/db/assert-tenant', () => ({ assertClientInTenant: vi.fn() }));
vi.mock('@/server/auth/rbac', () => ({ assertClientAccessTx: vi.fn() }));
vi.mock('@/server/actions/audit', () => ({ audit: vi.fn() }));
vi.mock('@/server/actions/staff-action', async () => ({
  ActionError: (await import('@/server/actions/action-error')).ActionError,
  parseFormData: vi.fn(),
  staffAction: vi.fn(),
  withStaffModule: () => async (fn: (tx: unknown, g: unknown) => Promise<void>) => {
    await fn(h.tx, { ctx: {} });
    return { ok: true };
  },
}));

import { formRevision } from '@/server/actions/form-revision';
import { formTemplateState } from '@/server/actions/record-states';
import { validateFormAnswers } from '@/server/forms/validate-answers';
import { saveFormTemplateAction } from '../actions';

const create = vi.fn();
const deleteMany = vi.fn();
const VORLAGE = { description: null, introMd: null, fields: [] };
const STAND = formRevision(formTemplateState(VORLAGE));
type Typ = 'NUMBER' | 'MONEY' | 'DATE' | 'TEXT';

function speichere(type: Typ, minValue: string | null, maxValue: string | null) {
  return saveFormTemplateAction({
    templateId: '11111111-1111-4111-8111-111111111111',
    expectedRevision: STAND,
    description: null,
    introMd: null,
    fields: [
      {
        key: 'wert',
        label: 'Betrag',
        type,
        required: false,
        helpText: null,
        defaultValue: null,
        minValue,
        maxValue,
        options: null,
      },
    ],
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  const gespeichert = vi.fn(async () => VORLAGE);
  h.tx = {
    $queryRaw: vi.fn(async () => []),
    formTemplate: {
      findUnique: gespeichert,
      findUniqueOrThrow: gespeichert,
      update: gespeichert,
    },
    formField: { deleteMany, create },
  };
});

describe('saveFormTemplateAction: Minimum und Maximum', () => {
  it.each<[Typ, string | null, string | null, unknown, unknown]>([
    ['NUMBER', null, '1.000', 500, 1001],
    ['MONEY', null, '1,5', 1.5, 1.51],
    ['MONEY', '100 €', null, 100, 99],
    ['MONEY', '1.000,50', '2.000', 1500, 1000],
    ['NUMBER', '1,125', null, 1.125, 1.12],
    ['NUMBER', '-5', '0', -5, 1],
    ['DATE', '01.01.2024', '2024-12-31', '2024-01-01', '2023-12-31'],
  ])(
    '%s %s bis %s: gespeichert und danach ausfüllbar',
    async (type, minValue, maxValue, zulaessig, unzulaessig) => {
      await expect(speichere(type, minValue, maxValue)).resolves.toMatchObject({ ok: true });
      const feld = create.mock.calls[0]![0].data;
      const pruefe = (wert: unknown) => () =>
        validateFormAnswers([feld], { wert }, { requireRequired: true });
      expect(pruefe(zulaessig)).not.toThrow();
      expect(pruefe(unzulaessig)).toThrow('Ungültiger Wert');
    },
  );

  it('speichert Zahlen und Daten in einer einheitlichen Schreibweise', async () => {
    await speichere('MONEY', '1.000', '2.500,50 €');
    await speichere('DATE', '01.02.2024', '');
    expect(create.mock.calls.map(([{ data }]) => [data.minValue, data.maxValue])).toEqual([
      ['1000', '2500,5'],
      ['2024-02-01', null],
    ]);
  });

  it.each<[Typ, string | null, string | null, RegExp]>([
    ['NUMBER', '1,234.56', null, /„Betrag“: Minimum.*Format/],
    ['MONEY', null, 'viel', /„Betrag“: Maximum.*Format/],
    ['MONEY', '1,234', null, /„Betrag“: Minimum.*Nachkommastellen/],
    ['DATE', '30.02.2024', null, /„Betrag“: Minimum.*Datum/],
    ['DATE', null, 'morgen', /„Betrag“: Maximum.*Datum/],
    ['NUMBER', '100', '10', /„Betrag“: Minimum darf nicht über dem Maximum liegen/],
    ['DATE', '2024-02-01', '2024-01-01', /„Betrag“: Minimum darf nicht über dem Maximum liegen/],
  ])('%s %s bis %s: abgewiesen, die Vorlage bleibt', async (type, min, max, meldung) => {
    await expect(speichere(type, min, max)).resolves.toEqual({
      ok: false,
      error: expect.stringMatching(meldung),
    });
    expect(deleteMany).not.toHaveBeenCalled();
    expect(create).not.toHaveBeenCalled();
  });

  it('verwirft Grenzen an Feldtypen, die keine kennen', async () => {
    await expect(speichere('TEXT', '1.000', 'viel')).resolves.toMatchObject({ ok: true });
    expect(create.mock.calls[0]![0].data).toMatchObject({ minValue: null, maxValue: null });
  });
});
