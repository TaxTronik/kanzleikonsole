// @vitest-environment jsdom
// Fachkatalog: FIBU-DIENST-001
// Fachkatalog: FIBU-TAX-KEY-001
//
// Manuelle Buchung und Neubuchung nach Storno (A1): Steuerregel, Satz des
// Bestimmungslands und Belege wie an der Vorgangsbuchung. Geprüft wird der Body, den
// die Action bekommt, und dass eine fehlende Steuerangabe vor dem Speichern auffällt.
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { ManuelleBuchungBodySchema } from '@taxtronik/fibu-contract';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Buchungskatalog, Zuordnungen } from '../buchungen/[batchId]/_workbench/typen';

const h = vi.hoisted(() => ({ erfassen: vi.fn(), bestaetigen: vi.fn(), schliessen: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock('@/components/step-up-dialog', () => ({ withStepUp: vi.fn() }));
vi.mock('@/components/ui/modal', async (original) => ({
  ...(await original<typeof import('@/components/ui/modal')>()),
  confirmDialog: h.bestaetigen,
}));
vi.mock('../_aktionen/buchen', () => ({ buchungErfassenAction: h.erfassen }));
vi.mock('../_aktionen/belege', () => ({ belegeSuchenAction: vi.fn() }));

import {
  ManualEntryDialog,
  type ManualPrefill,
} from '../buchungen/[batchId]/_workbench/manual-entry-dialog';
import { correctionPrefill } from '../buchungen/[batchId]/_workbench/correction-prefill';
import {
  beleg,
  BETRIEB,
  DOK_FREI,
  DOK_TITEL,
  KATALOG as BASIS,
  SHA,
  stapel,
  STAPEL,
  storno,
  KEINE_ZUORDNUNGEN,
  PERSON,
} from './werkbank-daten';

const MANDANT = '11111111-1111-4111-8111-111111111111';
const ORIGINAL = '12121212-1212-4212-8212-121212121212';

const KATALOG: Buchungskatalog = {
  ...BASIS,
  accounts: [
    { code: '1200', name: 'Forderungen', kind: 'ASSET', tags: [] },
    { code: '8400', name: 'Erlöse', kind: 'REVENUE', tags: [] },
    { code: '4925', name: 'Internet', kind: 'EXPENSE', tags: [] },
    { code: '1576', name: 'Vorsteuer', kind: 'ASSET', tags: [] },
    { code: '1800', name: 'Privatentnahmen', kind: 'EQUITY', tags: ['requires_shareholder'] },
    { code: '8924', name: 'Privatanteil Kfz', kind: 'REVENUE', tags: [] },
  ],
  taxRules: [
    // Bezeichnung wie im Katalog von fibu.
    ...BASIS.taxRules.map((rule) => ({ ...rule, label: 'Nicht steuerbar / ohne Automatik' })),
    { code: 'OSS', label: 'OSS', effect: 'OSS', rate: '0', requiredFields: [] },
    {
      code: 'RC',
      label: '§ 13b UStG',
      effect: 'REVERSE_CHARGE',
      rate: '0.19',
      requiredFields: ['supplierVatId'],
    },
  ],
  taxKeys: [{ code: '9', label: 'Vorsteuer 19 %', taxRuleCode: 'NO_TAX' }],
};

function dialog(
  prefill: ManualPrefill = { header: {} },
  zuordnungen: Zuordnungen = KEINE_ZUORDNUNGEN,
) {
  return render(
    <ManualEntryDialog
      clientId={MANDANT}
      detail={stapel({}, { documents: [beleg(DOK_TITEL), beleg(DOK_FREI)] })}
      titel={{ [DOK_TITEL]: 'Rechnung Beispiel GmbH', [DOK_FREI]: 'Quittung Max Mustermann' }}
      defaultDate="2026-12-20"
      catalog={KATALOG}
      zuordnungen={zuordnungen}
      prefill={prefill}
      onClose={h.schliessen}
    />,
  );
}

const eingeben = (label: string | RegExp, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
const wert = (label: string | RegExp) =>
  screen.getByLabelText<HTMLInputElement | HTMLSelectElement>(label).value;

function zeilen() {
  eingeben('Belegnummer', 'RE-9');
  eingeben('Buchungstext', 'Verkauf Österreich');
  eingeben('Konto Zeile 1', '1200');
  eingeben('Soll Zeile 1', '122,00');
  eingeben('Konto Zeile 2', '8400');
  eingeben('Haben Zeile 2', '122,00');
}

async function absenden() {
  await act(async () => {
    fireEvent.submit(screen.getByRole('dialog').querySelector('form')!);
  });
  return h.erfassen.mock.lastCall?.[1] as Record<string, unknown> & {
    lines: Array<Record<string, unknown>>;
  };
}

beforeEach(() => {
  h.erfassen.mockReset().mockResolvedValue({ ok: true });
  h.bestaetigen.mockReset().mockResolvedValue(true);
  h.schliessen.mockReset();
});

describe('A1: Steuer je Zeile', () => {
  it('sendet Steuerregel und Satz des Bestimmungslands der Zeile', async () => {
    dialog();
    zeilen();
    expect(screen.queryByLabelText(/Steuersatz des Bestimmungslands/)).toBeNull();
    eingeben('Steuerregel Zeile 2', 'OSS');
    eingeben('Steuersatz des Bestimmungslands Zeile 2 (%)', '22');
    const body = await absenden();
    expect(ManuelleBuchungBodySchema.safeParse(body).success).toBe(true);
    expect(body.lines).toEqual([
      { accountCode: '1200', debit: '122.00' },
      { accountCode: '8400', credit: '122.00', taxRuleCode: 'OSS', taxRate: '0.22' },
    ]);
  });

  it('nimmt Satz und Regel nicht mit, wenn die Steuer der Zeile wechselt', async () => {
    dialog();
    zeilen();
    eingeben('Steuerregel Zeile 2', 'OSS');
    eingeben('Steuersatz des Bestimmungslands Zeile 2 (%)', '22');
    eingeben('Steuerschlüssel Zeile 2', '9');
    expect(screen.getByLabelText('Steuerregel Zeile 2')).toHaveProperty('disabled', true);
    expect((await absenden()).lines[1]).toEqual({
      accountCode: '8400',
      credit: '122.00',
      taxCode: '9',
    });
  });

  it('nimmt den Satz auch nicht mit, wenn nur die Steuerregel wechselt', () => {
    dialog();
    zeilen();
    eingeben('Steuerregel Zeile 2', 'OSS');
    eingeben('Steuersatz des Bestimmungslands Zeile 2 (%)', '22');
    eingeben('Steuerregel Zeile 2', 'RC');
    eingeben('Steuerregel Zeile 2', 'OSS');
    expect(wert('Steuersatz des Bestimmungslands Zeile 2 (%)')).toBe('');
  });

  it('fragt die Pflichtangaben der Regel ab und nennt fehlende', () => {
    dialog();
    zeilen();
    eingeben('Steuerregel Zeile 2', 'RC');
    expect(screen.getByLabelText('USt-IdNr. des Lieferanten')).toBeTruthy();
    expect(screen.getByText(/fehlt noch:.*USt-IdNr\. des Lieferanten/)).toBeTruthy();
  });

  it('meldet Erlös- und Aufwandskonten ohne Steuerangabe; NO_TAX ist eine Angabe', () => {
    dialog();
    expect(screen.queryByText(/ohne Steuerangabe/i)).toBeNull();
    zeilen();
    const hinweis = screen.getByText(/Ohne Steuerangabe: Zeile 2 \(8400 Erlöse\)/);
    // Genannt wird die Regel so, wie sie in der Auswahl steht.
    expect(hinweis.textContent).toContain('die Steuerregel „Nicht steuerbar / ohne Automatik“.');
    eingeben('Steuerregel Zeile 2', 'NO_TAX');
    expect(screen.queryByText(/ohne Steuerangabe/i)).toBeNull();
  });
});

describe('EÜR-Wirkung', () => {
  const hinweis = () => screen.queryByText(/^Unbar auf /)?.textContent ?? '';

  it('nennt vor dem Speichern Erfolgskonten, die unbar nicht gehen, und den Ausweg', () => {
    dialog();
    expect(hinweis()).toBe('');
    zeilen();
    expect(hinweis()).toContain('Zeile 2 (8400 Erlöse)');
    expect(hinweis()).toContain('Zahlungstag');
    eingeben('EÜR-Wirkung', 'PAYMENT');
    expect(hinweis()).toBe('');
  });

  it('sagt nach der Ablehnung, woran es liegt', async () => {
    h.erfassen.mockResolvedValue({
      ok: false,
      error: 'Dieser Schritt ist im aktuellen Stand nicht möglich.',
      gruende: ['ZUSTAND_UNPASSEND'],
    });
    dialog();
    zeilen();
    await absenden();
    const meldung = screen.getByRole('alert').textContent ?? '';
    expect(meldung).toContain('EÜR-Wirkung');
    expect(meldung).toContain('zum Zahlungstag');
    expect(meldung).toContain('Bewirtung');
    expect(meldung).not.toContain('im aktuellen Stand nicht möglich');
  });
});

// Konten der unentgeltlichen Wertabgaben nimmt fibu weder unbar noch zum Zahlungstag an
// (FIBU-EUER-001), nur mit Art, Tag und Nachweis der Bewertung.
describe('EÜR-Wirkung: Privatnutzung, Entnahme, privat bezahlte Ausgabe', () => {
  const ART = 'Art des Vorgangs';
  const TAG = 'Tag der Entnahme oder Zahlung';
  const NACHWEIS = 'Nachweis der Bewertung';
  const feld = (label: string) => screen.queryByLabelText<HTMLInputElement>(label);

  function privatnutzung() {
    eingeben('Belegnummer', 'PRIV-1');
    eingeben('Buchungstext', 'Private Kfz-Nutzung Dezember');
    eingeben('Konto Zeile 1', '1800');
    eingeben('Soll Zeile 1', '300,00');
    eingeben('Konto Zeile 2', '8924');
    eingeben('Haben Zeile 2', '300,00');
    eingeben('Steuerregel Zeile 2', 'NO_TAX');
  }
  const ausfuellen = (art = 'WITHDRAWAL_USE') => {
    eingeben('EÜR-Wirkung', 'NON_CASH_RECOGNIZED');
    eingeben(ART, art);
    eingeben(TAG, '2026-12-19');
    eingeben(NACHWEIS, '  Fahrtenbuch Dezember 2026 ');
  };

  it('sendet Art, Tag und Nachweis, ohne Zahlungstag', async () => {
    dialog({ header: {} }, { ...KEINE_ZUORDNUNGEN, gesellschafter: [PERSON] });
    privatnutzung();
    ausfuellen();
    const body = await absenden();
    expect(ManuelleBuchungBodySchema.safeParse(body).success).toBe(true);
    expect(body.euerRecognition).toEqual({
      rule: 'NON_CASH_RECOGNIZED',
      nonCashKind: 'WITHDRAWAL_USE',
      recognizedOn: '2026-12-19',
      valuationEvidence: 'Fahrtenbuch Dezember 2026',
    });
    expect(body).not.toHaveProperty('paymentDate');
    expect(body.lines).toEqual([
      { accountCode: '1800', debit: '300.00', shareholderId: PERSON.id },
      { accountCode: '8924', credit: '300.00', taxRuleCode: 'NO_TAX' },
    ]);
  });

  it('fragt sie erst mit dieser Auswahl ab, als Pflicht, ohne Vorgabe und nur bis zum Buchungsdatum', () => {
    dialog();
    expect([ART, TAG, NACHWEIS].map(feld)).toEqual([null, null, null]);
    eingeben('EÜR-Wirkung', 'NON_CASH_RECOGNIZED');
    for (const label of [ART, TAG, NACHWEIS]) {
      expect(feld(label)).toMatchObject({ required: true, value: '' });
    }
    // fibu verlangt den Tag im Kalenderjahr der Buchung und nicht danach.
    expect(feld(TAG)).toMatchObject({ min: '2026-01-01', max: '2026-12-20' });
    eingeben('Buchungsdatum', '2026-12-05');
    expect(feld(TAG)?.max).toBe('2026-12-05');
    expect(feld(NACHWEIS)).toMatchObject({ minLength: 5, maxLength: 1000 });
  });

  it('nimmt die Angaben nicht mit, wenn die EÜR-Wirkung wechselt', async () => {
    dialog();
    privatnutzung();
    ausfuellen();
    eingeben('EÜR-Wirkung', 'NON_CASH');
    expect((await absenden()).euerRecognition).toEqual({ rule: 'NON_CASH' });
    eingeben('EÜR-Wirkung', 'PAYMENT');
    eingeben('Zahlungstag', '2026-12-19');
    const body = await absenden();
    expect(body.paymentDate).toBe('2026-12-19');
    expect(body).not.toHaveProperty('euerRecognition');
  });

  it('führt nicht im Kreis: Hinweis und Ablehnung nennen den Weg, der geht', async () => {
    h.erfassen.mockResolvedValue({ ok: false, error: 'x', gruende: ['ZUSTAND_UNPASSEND'] });
    dialog();
    privatnutzung();
    expect(screen.getByText(/^Unbar auf /).textContent).toContain('„unbar, angesetzt“');
    eingeben('EÜR-Wirkung', 'PAYMENT');
    eingeben('Zahlungstag', '2026-12-19');
    await absenden();
    expect(screen.getByRole('alert').textContent).toMatch(/Entnahmen .*„unbar, angesetzt“/);
    ausfuellen();
    expect(screen.queryByText(/^Unbar auf /)).toBeNull();
    await absenden();
    const meldung = screen.getByRole('alert').textContent ?? '';
    expect(meldung).toContain('Art des Vorgangs');
    expect(meldung).not.toContain('Zahlungstag');
  });

  it('verlangt kein Leistungsdatum, wo fibu den Tag der Entnahme nimmt', () => {
    dialog();
    privatnutzung();
    eingeben('Steuerregel Zeile 2', 'OSS');
    const fehlt = () => screen.queryByText(/fehlt noch:.*Leistungsdatum/);
    expect(fehlt()).toBeTruthy();
    ausfuellen();
    expect(fehlt()).toBeNull();
    // Bei der privat bezahlten Ausgabe zählt weiter das Leistungsdatum der Rechnung.
    eingeben(ART, 'EXPENSE_CONTRIBUTION');
    expect(fehlt()).toBeTruthy();
  });

  it('bleibt bei der Neubuchung vorgewählt; die Angaben des Originals nennt fibu nicht', () => {
    const original = {
      ...storno(),
      euerRecognitionRule: 'NON_CASH_RECOGNIZED',
      paymentDate: null,
    };
    dialog(correctionPrefill(original, KATALOG));
    expect(wert('EÜR-Wirkung')).toBe('NON_CASH_RECOGNIZED');
    expect([ART, TAG, NACHWEIS].map((label) => feld(label)?.value)).toEqual(['', '', '']);
  });
});

describe('A1: Belege', () => {
  it('sendet die zugeordneten Belege', async () => {
    dialog();
    zeilen();
    fireEvent.click(screen.getByRole('button', { name: 'Beleg Quittung Max Mustermann zuordnen' }));
    expect((await absenden()).documentIds).toEqual([DOK_FREI]);
  });

  it('sagt bei einer Neubuchung, dass ohne Auswahl der Beleg des Originals gilt', async () => {
    const original = {
      ...storno(),
      documents: [{ dokumentId: DOK_TITEL, versionId: DOK_TITEL, sha256: SHA }],
    };
    dialog(correctionPrefill(original, KATALOG));
    expect(screen.getByText(/gilt der Beleg des Originals weiter/).textContent).toContain(
      'Rechnung Beispiel GmbH',
    );
    zeilen();
    expect(await absenden()).not.toHaveProperty('documentIds');
  });
});

describe('A1: Neubuchung nach Storno', () => {
  const zeile = (
    position: number,
    accountCode: string,
    debit: string,
    credit: string,
    taxCode: string | null,
  ) => ({
    id: `90000000-0000-4000-8000-00000000000${String(position)}`,
    position,
    accountCode,
    accountName: accountCode,
    description: null,
    debit,
    credit,
    taxCode,
    shareholderId: null,
    assetId: null,
  });

  it('übernimmt auf Wunsch die Zeilen des Originals samt Steuer', async () => {
    // Im Storno stehen Soll und Haben vertauscht.
    const original = {
      ...storno(),
      lines: [
        zeile(0, '4925', '0.00', '100.00', '9'),
        zeile(1, '1576', '0.00', '19.00', 'RC'),
        zeile(2, '1200', '119.00', '0.00', null),
      ],
    };
    dialog(correctionPrefill(original, KATALOG));
    // Vor der ersten Eingabe: leere Zeilen, das Original steht zum Vergleich dabei.
    expect(wert('Konto Zeile 1')).toBe('');
    const vergleich = screen.getByRole('list', { name: 'Zeilen des Originals' });
    expect(within(vergleich).getAllByRole('listitem')[0]?.textContent).toMatch(
      /^4925 Internet: Soll 100,00.€, Steuerschlüssel 9$/,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Zeilen des Originals übernehmen' }));
    expect(wert('Steuerschlüssel Zeile 1')).toBe('9');
    expect(wert('Steuerregel Zeile 2')).toBe('RC');
    const body = await absenden();
    expect(body.correctionOfEntryId).toBe(ORIGINAL);
    expect(body.lines).toEqual([
      { accountCode: '4925', debit: '100.00', taxCode: '9' },
      { accountCode: '1576', debit: '19.00', taxRuleCode: 'RC' },
      { accountCode: '1200', credit: '119.00' },
    ]);
  });

  const komponente = (accountCode: string, taxRuleCode: string) => ({
    position: 0,
    accountCode,
    side: 'DEBIT' as const,
    mode: 'CLASSIC',
    grossAmount: '122.00',
    netAmount: '100.00',
    taxAmount: '22.00',
    taxRuleCode,
    taxKeyCode: null,
    purposeCode: null,
    description: null,
    shareholderId: null,
    assetId: null,
    invoiceFields: {} as Record<string, string>,
    taxRate: null as string | null,
  });

  it('übernimmt die Rechnungsangaben des Originals und behält schon Eingetragenes', async () => {
    const original = {
      ...storno(),
      reference: 'ST-RE-7',
      lines: [zeile(0, '4925', '0.00', '100.00', 'RC'), zeile(1, '1200', '100.00', '0.00', null)],
      components: [
        { ...komponente('4925', 'RC'), invoiceFields: { supplierVatId: 'ATU99999999' } },
      ],
    };
    dialog(correctionPrefill(original, KATALOG));
    // Genannt wird das Original, nicht die Belegnummer des Stornos.
    expect(screen.getByText(/Neubuchung zum stornierten Original RE-7\./)).toBeTruthy();
    const uebernehmen = () =>
      fireEvent.click(screen.getByRole('button', { name: 'Zeilen des Originals übernehmen' }));
    uebernehmen();
    expect(wert(/^USt-IdNr/)).toBe('ATU99999999');
    eingeben(/^USt-IdNr/, 'ATU88888888');
    uebernehmen();
    expect((await absenden()).invoiceFields).toEqual({ supplierVatId: 'ATU88888888' });
  });

  it('bringt den Satz des Bestimmungslands aus der Komponente mit', () => {
    const original = {
      ...storno(),
      lines: [zeile(0, '8400', '100.00', '0.00', 'OSS')],
      components: [{ ...komponente('8400', 'OSS'), taxRate: '0.22' }],
    };
    dialog(correctionPrefill(original, KATALOG));
    fireEvent.click(screen.getByRole('button', { name: 'Zeilen des Originals übernehmen' }));
    expect(wert('Steuersatz des Bestimmungslands Zeile 1 (%)')).toBe('22');
  });

  it('ordnet mehrere Sätze auf einem Konto der richtigen Zeile zu', async () => {
    const satz = (netAmount: string, taxRate: string) => ({
      ...komponente('8400', 'OSS'),
      netAmount,
      taxRate,
    });
    const original = {
      ...storno(),
      lines: [
        zeile(0, '1200', '0.00', '225.50', null),
        zeile(1, '8400', '100.00', '0.00', 'OSS'),
        zeile(2, '1576', '20.00', '0.00', 'OSS'),
        zeile(3, '8400', '100.00', '0.00', 'OSS'),
        zeile(4, '1576', '5.50', '0.00', 'OSS'),
      ],
      components: [satz('100.00', '0.2'), satz('100.00', '0.055')],
    };
    dialog(correctionPrefill(original, KATALOG));
    fireEvent.click(screen.getByRole('button', { name: 'Zeilen des Originals übernehmen' }));
    expect((await absenden()).lines).toEqual([
      { accountCode: '1200', debit: '225.50' },
      { accountCode: '8400', credit: '100.00', taxRuleCode: 'OSS', taxRate: '0.2' },
      { accountCode: '1576', credit: '20.00', taxRuleCode: 'OSS' },
      { accountCode: '8400', credit: '100.00', taxRuleCode: 'OSS', taxRate: '0.055' },
      { accountCode: '1576', credit: '5.50', taxRuleCode: 'OSS' },
    ]);
  });

  it('unterscheidet gleiche Beträge auf beiden Seiten eines Kontos', () => {
    const satz = (side: 'DEBIT' | 'CREDIT', taxRate: string) => ({
      ...komponente('8400', 'OSS'),
      side,
      taxRate,
    });
    const original = {
      ...storno(),
      lines: [zeile(0, '8400', '100.00', '0.00', 'OSS'), zeile(1, '8400', '0.00', '100.00', 'OSS')],
      components: [satz('CREDIT', '0.18'), satz('DEBIT', '0.2')],
    };
    dialog(correctionPrefill(original, KATALOG));
    fireEvent.click(screen.getByRole('button', { name: 'Zeilen des Originals übernehmen' }));
    expect(
      [1, 2].map((nummer) => wert(`Steuersatz des Bestimmungslands Zeile ${String(nummer)} (%)`)),
    ).toEqual(['20', '18']);
  });

  it('nimmt bei anderer Reihenfolge den Betrag und lässt den Satz sonst offen', () => {
    const satz = (netAmount: string, taxRate: string) => ({
      ...komponente('8400', 'OSS'),
      netAmount,
      taxRate,
    });
    const original = {
      ...storno(),
      lines: [
        zeile(0, '8400', '50.00', '0.00', 'OSS'),
        zeile(1, '8400', '80.00', '0.00', 'OSS'),
        zeile(2, '8400', '99.00', '0.00', 'OSS'),
      ],
      components: [satz('80.00', '0.2'), satz('50.00', '0.055'), satz('98.99', '0.25')],
    };
    dialog(correctionPrefill(original, KATALOG));
    fireEvent.click(screen.getByRole('button', { name: 'Zeilen des Originals übernehmen' }));
    expect(
      [1, 2, 3].map((nummer) =>
        wert(`Steuersatz des Bestimmungslands Zeile ${String(nummer)} (%)`),
      ),
    ).toEqual(['5,5', '20', '']);
  });
});

describe('FP-L1-N06: Dialog mit Eingaben schließen', () => {
  it('lässt auch den Browser nur mit Eingaben vor dem Verlassen warnen', () => {
    dialog();
    const verlassen = () => !window.dispatchEvent(new Event('beforeunload', { cancelable: true }));
    expect(verlassen()).toBe(false);
    eingeben('Belegnummer', 'RE-9');
    expect(verlassen()).toBe(true);
    eingeben('Belegnummer', '');
    expect(verlassen()).toBe(false);
  });

  it('fragt nur mit Eingaben nach', async () => {
    h.bestaetigen.mockResolvedValue(false);
    dialog();
    const abbrechen = () => screen.getByRole('button', { name: 'Abbrechen' });
    eingeben('Belegnummer', 'RE-9');
    await act(async () => {
      fireEvent.click(abbrechen());
    });
    expect(h.bestaetigen).toHaveBeenCalledOnce();
    expect(h.schliessen).not.toHaveBeenCalled();
    eingeben('Belegnummer', '');
    await act(async () => {
      fireEvent.click(abbrechen());
    });
    expect(h.bestaetigen).toHaveBeenCalledOnce();
    expect(h.schliessen).toHaveBeenCalledOnce();
  });
});

it('Ziel der Buchung ist der offene Stapel', async () => {
  dialog();
  zeilen();
  expect(await absenden()).toMatchObject({
    businessUnitId: BETRIEB,
    target: { kind: 'BATCH', batchId: STAPEL },
  });
});
