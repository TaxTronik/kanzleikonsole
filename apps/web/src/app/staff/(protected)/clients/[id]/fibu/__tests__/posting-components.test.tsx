// @vitest-environment jsdom
// Fachkatalog: FIBU-TAX-KEY-001
// Fachkatalog: FIBU-POST-BALANCE-001
// FP-A4-03, FP-A9-03: Satz des Bestimmungslands und Zuordnung zu Gesellschafter
// oder Anlagegut haben ein Feld, wo Steuerregel bzw. Konto sie verlangen; fibu
// lehnt die Buchung sonst ab. Sie gelten nur für die gespeicherte Steuerwahl bzw.
// das gespeicherte Konto: Wählt die Person etwas anderes, dürfen sie nicht
// unsichtbar mitgehen.
import { fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import {
  leereKomponente,
  vorgangsbuchungBody,
  type Buchungsmodus,
  type Komponentenentwurf,
} from '@taxtronik/fibu-contract/anzeige';
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn() }) }));

import { PostingComponents } from '../buchungen/[batchId]/_workbench/posting-components';
import type { Buchungskatalog, Zuordnungen } from '../buchungen/[batchId]/_workbench/typen';

const GESELLSCHAFTER = '55555555-5555-4555-8555-555555555555';
const WEITERER = '77777777-7777-4777-8777-777777777777';
const ANLAGEGUT = '66666666-6666-4666-8666-666666666666';

const KATALOG: Buchungskatalog = {
  year: 2026,
  accounts: [
    { code: '1800', name: 'Privatentnahmen', kind: 'EQUITY', tags: ['requires_shareholder'] },
    { code: '0420', name: 'Büroeinrichtung', kind: 'ASSET', tags: ['requires_fixed_asset'] },
    { code: '8400', name: 'Erlöse', kind: 'REVENUE', tags: [] },
  ],
  taxRules: [
    { code: 'NO_TAX', label: 'Keine Steuer', effect: 'NO_TAX', rate: '0', requiredFields: [] },
    { code: 'OSS', label: 'OSS', effect: 'OSS', rate: '0', requiredFields: [] },
  ],
  taxKeys: [{ code: '3', label: 'Schlüssel 3', taxRuleCode: 'NO_TAX' }],
  purposes: [],
};

/** Katalog mit einem Zweck, der Konto und Vorsteuer vorgibt. */
const MIT_ZWECK: Buchungskatalog = {
  ...KATALOG,
  accounts: [...KATALOG.accounts, { code: '4925', name: 'Internet', kind: 'EXPENSE', tags: [] }],
  taxRules: [
    ...KATALOG.taxRules,
    {
      code: 'VST19',
      label: 'Vorsteuer 19 %',
      effect: 'INPUT_VAT',
      rate: '0.19',
      requiredFields: [],
    },
  ],
  purposes: [
    {
      code: 'internet',
      label: 'Internet',
      defaultAccountCode: '4925',
      defaultTaxRuleCode: 'VST19',
    },
  ],
};

const GESPEICHERT: Komponentenentwurf = {
  key: 'c1',
  accountCode: '1800',
  purposeCode: '',
  taxRuleCode: 'OSS',
  taxKeyCode: '',
  grossAmount: '122,00',
  side: '',
  description: '',
  taxRate: '22',
  shareholderId: GESELLSCHAFTER,
  assetId: ANLAGEGUT,
};

const ZUORDNUNGEN: Zuordnungen = {
  gesellschafter: [
    { id: GESELLSCHAFTER, name: '01 Anna Muster' },
    { id: WEITERER, name: '02 Max Mustermann' },
  ],
  anlagen: [{ id: ANLAGEGUT, name: 'INV-1 Schreibtisch' }],
  wege: { gesellschafter: null, anlagen: null },
};

function aufbauen(
  zuordnungen = ZUORDNUNGEN,
  vorgabe: {
    readonly start?: Komponentenentwurf;
    readonly katalog?: Buchungskatalog;
    readonly mode?: Buchungsmodus;
  } = {},
) {
  let stand: readonly Komponentenentwurf[] = [vorgabe.start ?? GESPEICHERT];
  function Werkbank() {
    const [components, setComponents] = useState(stand);
    const [mode, setMode] = useState<Buchungsmodus>(vorgabe.mode ?? 'CLASSIC');
    return (
      <>
        <button type="button" onClick={() => setMode('CLASSIC')}>
          Klassisch
        </button>
        <PostingComponents
          components={components}
          catalog={vorgabe.katalog ?? KATALOG}
          zuordnungen={zuordnungen}
          mode={mode}
          disabled={false}
          onChange={(next) => {
            stand = next;
            setComponents(next);
          }}
          onAdd={() => undefined}
        />
      </>
    );
  }
  render(<Werkbank />);
  return () => stand[0]!;
}

describe('Komponenten einer Buchung: abhängige Angaben', () => {
  it('eine andere Steuerregel nimmt den gespeicherten Steuersatz nicht mit', () => {
    const stand = aufbauen();
    fireEvent.change(screen.getByLabelText('Steuerregel'), { target: { value: 'NO_TAX' } });
    expect(stand()).toMatchObject({ taxRuleCode: 'NO_TAX', taxRate: '' });
    // Die Zuordnung hängt am Konto, nicht an der Steuer.
    expect(stand()).toMatchObject({ shareholderId: GESELLSCHAFTER, assetId: ANLAGEGUT });
  });

  it('ebenso der Steuerschlüssel', () => {
    const stand = aufbauen();
    fireEvent.change(screen.getByLabelText('Steuerschlüssel'), { target: { value: '3' } });
    expect(stand()).toMatchObject({ taxKeyCode: '3', taxRate: '' });
  });

  it('ein anderes Gegenkonto löst Gesellschafter und Anlagegut, nicht den Steuersatz', () => {
    const stand = aufbauen();
    fireEvent.change(screen.getByLabelText(/^Gegenkonto/), { target: { value: '8400' } });
    expect(stand()).toMatchObject({ accountCode: '8400', taxRate: '22' });
    expect(stand()).not.toHaveProperty('shareholderId');
    expect(stand()).not.toHaveProperty('assetId');
  });

  it('Betrag und Seite ändern lassen alles andere stehen', () => {
    const stand = aufbauen();
    fireEvent.change(screen.getByLabelText('Betrag brutto (EUR)'), { target: { value: '61,00' } });
    fireEvent.change(screen.getByLabelText('Seite'), { target: { value: 'DEBIT' } });
    expect(stand()).toEqual({ ...GESPEICHERT, grossAmount: '61,00', side: 'DEBIT' });
  });
});

describe('FP-A9-04: Steuerregel im klassischen Modus', () => {
  const regel = () => screen.getByLabelText('Steuerregel') as HTMLSelectElement;
  /** Was an fibu geht; ohne Regel setzt der Dienst die Vorgabe des Zwecks ein. */
  const gesendet = (komponente: Komponentenentwurf) =>
    vorgangsbuchungBody(
      { version: 1, workItemId: 'p', entryId: undefined, mode: 'CLASSIC' },
      {
        postingDate: '2026-12-10',
        documentDate: '',
        serviceDate: '',
        reference: 'RE-1',
        description: 'Internet',
        components: [komponente],
        documentIds: [],
        invoiceFields: {},
      },
    ).components[0];

  it('„Keine Steuer“ nach einem Zweck mit Vorsteuer geht ausdrücklich an fibu', () => {
    const stand = aufbauen(ZUORDNUNGEN, {
      start: leereKomponente(11900),
      katalog: MIT_ZWECK,
      mode: 'GUIDED',
    });
    fireEvent.change(screen.getByLabelText('Buchungszweck'), { target: { value: 'internet' } });
    fireEvent.click(screen.getByRole('button', { name: 'Klassisch' }));
    expect(regel().value).toBe('VST19');
    // Jede Wahl steht für genau eine Regel; „leer“ gibt es nur neben einem Schlüssel.
    expect([...regel().options].map((option) => option.value)).toEqual(['NO_TAX', 'OSS', 'VST19']);
    fireEvent.change(regel(), { target: { value: 'NO_TAX' } });
    expect(gesendet(stand())).toMatchObject({ accountCode: '4925', taxRuleCode: 'NO_TAX' });
    expect(screen.getByText('Steuer: Keine Steuer')).toBeTruthy();
  });

  it('zeigt die Regel, die ohne ausdrückliche Wahl gilt', () => {
    aufbauen(ZUORDNUNGEN, {
      start: { ...leereKomponente(11900, '4925'), purposeCode: 'internet' },
      katalog: MIT_ZWECK,
    });
    expect(regel().value).toBe('VST19');
  });

  it('ohne Zweck und Schlüssel gilt „Keine Steuer“', () => {
    aufbauen(ZUORDNUNGEN, { start: leereKomponente(11900, '4925'), katalog: MIT_ZWECK });
    expect(regel().value).toBe('NO_TAX');
  });

  it('neben einem Steuerschlüssel stammt die Regel aus ihm', () => {
    const stand = aufbauen();
    fireEvent.change(screen.getByLabelText('Steuerschlüssel'), { target: { value: '3' } });
    expect(regel()).toMatchObject({ value: '', disabled: true });
    expect(regel().selectedOptions[0]?.textContent).toBe('aus Steuerschlüssel');
    expect(gesendet(stand())).not.toHaveProperty('taxRuleCode');
  });

  it('nennt eine gespeicherte Regel, die der Katalog des Jahres nicht kennt', () => {
    aufbauen(ZUORDNUNGEN, { start: { ...GESPEICHERT, taxRuleCode: 'ALT' } });
    expect(regel().value).toBe('ALT');
    expect(regel().selectedOptions[0]?.textContent).toBe('ALT (in diesem Jahr nicht verfügbar)');
  });
});

describe('Komponenten einer Buchung: Felder der abhängigen Angaben', () => {
  it('FP-A4-03: Gesellschafter auf dem Privatkonto, Anlagegut auf dem Anlagekonto', () => {
    const stand = aufbauen();
    const person = screen.getByLabelText('Gesellschafter bzw. Inhaber') as HTMLSelectElement;
    expect(person.value).toBe(GESELLSCHAFTER);
    expect(person.required).toBe(true);
    expect(screen.queryByLabelText('Anlagegut')).toBeNull();
    fireEvent.change(person, { target: { value: WEITERER } });
    expect(stand()).toMatchObject({ accountCode: '1800', shareholderId: WEITERER });

    fireEvent.change(screen.getByLabelText(/^Gegenkonto/), { target: { value: '0420' } });
    expect(screen.queryByLabelText('Gesellschafter bzw. Inhaber')).toBeNull();
    const gut = screen.getByLabelText('Anlagegut') as HTMLSelectElement;
    expect(gut.value).toBe('');
    fireEvent.change(gut, { target: { value: ANLAGEGUT } });
    expect(stand()).toMatchObject({ accountCode: '0420', assetId: ANLAGEGUT });
    expect(stand()).not.toHaveProperty('shareholderId');

    fireEvent.change(screen.getByLabelText(/^Gegenkonto/), { target: { value: '8400' } });
    expect(screen.queryByLabelText('Anlagegut')).toBeNull();
  });

  it('FP-A4-03: nicht geladene und leere Listen nennen den Grund, die Zuordnung bleibt', () => {
    const stand = aufbauen({ ...ZUORDNUNGEN, gesellschafter: null, anlagen: [] });
    const person = screen.getByLabelText(/^Gesellschafter bzw. Inhaber/) as HTMLSelectElement;
    expect(person.value).toBe(GESELLSCHAFTER);
    expect(person.selectedOptions[0]?.textContent).toBe('bisherige Zuordnung');
    expect(screen.getByText(/Die Liste konnte nicht geladen werden/)).toBeTruthy();
    fireEvent.change(person, { target: { value: '' } });
    expect(stand()).not.toHaveProperty('shareholderId');
    fireEvent.change(screen.getByLabelText(/^Gegenkonto/), { target: { value: '0420' } });
    expect(screen.getByText(/noch kein Anlagegut angelegt/)).toBeTruthy();
  });

  it('FP-A9-03: Satz des Bestimmungslands nur bei OSS', () => {
    const stand = aufbauen();
    const satz = screen.getByLabelText('Steuersatz des Bestimmungslands (%)') as HTMLInputElement;
    expect(satz.value).toBe('22');
    expect(satz.required).toBe(true);
    fireEvent.change(satz, { target: { value: '25,5' } });
    expect(stand()).toMatchObject({ taxRuleCode: 'OSS', taxRate: '25,5' });
    fireEvent.change(screen.getByLabelText('Steuerregel'), { target: { value: 'NO_TAX' } });
    expect(screen.queryByLabelText('Steuersatz des Bestimmungslands (%)')).toBeNull();
  });
});
