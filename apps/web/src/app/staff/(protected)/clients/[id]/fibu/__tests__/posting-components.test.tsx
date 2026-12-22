// @vitest-environment jsdom
// Fachkatalog: FIBU-TAX-KEY-001
// Fachkatalog: FIBU-POST-BALANCE-001
// FP-A4-03, FP-A9-03: Satz des Bestimmungslands und Zuordnung zu Gesellschafter
// oder Anlagegut kommen aus der gespeicherten Buchung in den Entwurf, ohne
// eigenes Feld in der Werkbank. Sie gelten nur für die gespeicherte Steuerwahl
// bzw. das gespeicherte Konto: Wählt die Person hier etwas anderes, dürfen sie
// nicht unsichtbar mitgehen; fibu lehnte die Buchung sonst ab.
import { fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { describe, expect, it } from 'vitest';
import type { Komponentenentwurf } from '@taxtronik/fibu-contract/anzeige';
import { PostingComponents } from '../buchungen/[batchId]/_workbench/posting-components';
import type { Buchungskatalog } from '../buchungen/[batchId]/_workbench/typen';

const GESELLSCHAFTER = '55555555-5555-4555-8555-555555555555';
const ANLAGEGUT = '66666666-6666-4666-8666-666666666666';

const KATALOG: Buchungskatalog = {
  year: 2026,
  accounts: [
    { code: '1800', name: 'Privatentnahmen', kind: 'EQUITY', tags: [] },
    { code: '8400', name: 'Erlöse', kind: 'REVENUE', tags: [] },
  ],
  taxRules: [
    { code: 'NO_TAX', label: 'Keine Steuer', effect: 'NO_TAX', rate: '0', requiredFields: [] },
  ],
  taxKeys: [{ code: '3', label: 'Schlüssel 3', taxRuleCode: 'NO_TAX' }],
  purposes: [],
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

function aufbauen() {
  let stand: readonly Komponentenentwurf[] = [GESPEICHERT];
  function Werkbank() {
    const [components, setComponents] = useState(stand);
    return (
      <PostingComponents
        components={components}
        catalog={KATALOG}
        mode="CLASSIC"
        disabled={false}
        onChange={(next) => {
          stand = next;
          setComponents(next);
        }}
        onAdd={() => undefined}
      />
    );
  }
  render(<Werkbank />);
  return () => stand[0]!;
}

describe('Komponenten einer Buchung: abhängige Angaben ohne eigenes Feld', () => {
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
