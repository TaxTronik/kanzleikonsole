// @vitest-environment jsdom
// Fachkatalog: FIBU-DIENST-001
//
// Auswahl von Gesellschafter bzw. Inhaber und Anlagegut beim Buchen (C5): Fehlt etwas,
// führt das Feld zum Anlegen und lädt die Liste nach, ohne Eingaben zu verwerfen. Gibt
// es nur eine Person, ist sie auf Privatkonten vorgewählt. Bis dahin endete ein leeres
// Feld bei „noch nicht angelegt“, ohne einen Weg dorthin.
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useState } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  leereKomponente,
  leereZeile,
  type Buchungszeile,
  type Komponentenentwurf,
} from '@taxtronik/fibu-contract/anzeige';
import type { Buchungskatalog, Zuordnungen } from '../buchungen/[batchId]/_workbench/typen';
import { KATALOG } from './werkbank-daten';

const h = vi.hoisted(() => ({ refresh: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: h.refresh }) }));

import { LinesTable } from '../buchungen/[batchId]/_workbench/manual-lines';
import { PostingComponents } from '../buchungen/[batchId]/_workbench/posting-components';

const INHABER = { id: '55555555-5555-4555-8555-555555555555', name: '01 Anna Muster' };
const ZWEITE = { id: '77777777-7777-4777-8777-777777777777', name: '02 Max Mustermann' };
const GUT = { id: '66666666-6666-4666-8666-666666666666', name: 'INV-1 Schreibtisch' };
const WEGE = { gesellschafter: '/gesellschafter', anlagen: '/anlagen/neu' };
const PERSON = 'Gesellschafter bzw. Inhaber';

const MIT_PRIVATKONTO: Buchungskatalog = {
  ...KATALOG,
  accounts: [
    ...KATALOG.accounts,
    { code: '1800', name: 'Privatentnahmen', kind: 'EQUITY', tags: ['requires_shareholder'] },
    { code: '0410', name: 'Ausstattung', kind: 'ASSET', tags: ['requires_fixed_asset'] },
  ],
  purposes: [
    {
      code: 'privat',
      label: 'Privatentnahme',
      defaultAccountCode: '1800',
      defaultTaxRuleCode: 'NO_TAX',
    },
    {
      code: 'internet',
      label: 'Internet',
      defaultAccountCode: '4925',
      defaultTaxRuleCode: 'NO_TAX',
    },
  ],
};

const zuordnungen = (mehr: Partial<Zuordnungen> = {}): Zuordnungen => ({
  gesellschafter: [INHABER],
  anlagen: [GUT],
  wege: WEGE,
  ...mehr,
});

/** Komponente einer Transaktion im gewählten Modus; liefert ihren Stand. */
function komponente(
  listen: Zuordnungen,
  { start = leereKomponente(10000), disabled = false, mode = 'GUIDED' as const } = {},
) {
  let stand: readonly Komponentenentwurf[] = [start];
  function Maske() {
    const [components, setComponents] = useState(stand);
    return (
      <PostingComponents
        components={components}
        catalog={MIT_PRIVATKONTO}
        zuordnungen={listen}
        mode={mode}
        disabled={disabled}
        onChange={(next) => {
          stand = next;
          setComponents(next);
        }}
        onAdd={() => undefined}
      />
    );
  }
  render(<Maske />);
  return () => stand[0]!;
}

const konto = (code: string) =>
  fireEvent.change(screen.getByLabelText(/^Gegenkonto/), { target: { value: code } });
const zweck = (code: string) =>
  fireEvent.change(screen.getByLabelText('Buchungszweck'), { target: { value: code } });
const auswahl = (label: string) => screen.getByLabelText(label) as HTMLSelectElement;

beforeEach(() => vi.clearAllMocks());

describe('Einzige Person', () => {
  it('steht nach der Wahl des Zwecks oder Kontos schon in der Zeile', () => {
    const stand = komponente(zuordnungen());
    zweck('privat');
    expect(auswahl(PERSON).value).toBe(INHABER.id);
    expect(stand()).toMatchObject({ accountCode: '1800', shareholderId: INHABER.id });
    // Sie gilt nur für das Privatkonto.
    zweck('internet');
    expect(stand()).not.toHaveProperty('shareholderId');
    konto('1800');
    expect(stand()).toMatchObject({ shareholderId: INHABER.id });
    konto('0410');
    expect(stand()).not.toHaveProperty('shareholderId');
    // Ein Anlagegut wird nie vorgewählt: Jeder Kauf hat sein eigenes.
    expect(stand()).not.toHaveProperty('assetId');
  });

  it('steht ebenso in den Zeilen einer manuellen Buchung', () => {
    let stand: readonly Buchungszeile[] = [leereZeile(), leereZeile()];
    function Maske() {
      const [lines, setLines] = useState(stand);
      return (
        <LinesTable
          lines={lines}
          catalog={MIT_PRIVATKONTO}
          zuordnungen={zuordnungen()}
          balanced
          onChange={(next) => {
            stand = next;
            setLines(next);
          }}
        />
      );
    }
    render(<Maske />);
    fireEvent.change(screen.getByLabelText('Konto Zeile 2'), { target: { value: '1800' } });
    expect(auswahl(`${PERSON} Zeile 2`).value).toBe(INHABER.id);
    expect(stand[1]).toMatchObject({ accountCode: '1800', shareholderId: INHABER.id });
    expect(stand[0]).not.toHaveProperty('shareholderId');
  });

  it('bei mehreren Personen, ohne Liste und bei getroffener Wahl entscheidet die Person', () => {
    const mehrere = komponente(zuordnungen({ gesellschafter: [INHABER, ZWEITE] }));
    konto('1800');
    expect(auswahl(PERSON).value).toBe('');
    expect(mehrere()).not.toHaveProperty('shareholderId');
    fireEvent.change(auswahl(PERSON), { target: { value: ZWEITE.id } });
    // Derselbe Zweck mit demselben Konto lässt die Wahl stehen.
    zweck('privat');
    expect(mehrere()).toMatchObject({ shareholderId: ZWEITE.id });
  });
});

describe('Fehlende Person oder fehlendes Anlagegut', () => {
  const link = (name: RegExp) => screen.queryByRole('link', { name });

  it('führt im neuen Tab zum Erfassen und lädt die Liste nach', async () => {
    komponente(zuordnungen({ gesellschafter: [] }));
    konto('1800');
    const weg = link(/Gesellschafter bzw. Inhaber erfassen/)!;
    expect([weg.getAttribute('href'), weg.getAttribute('target')]).toEqual([
      WEGE.gesellschafter,
      '_blank',
    ]);
    // Der Hinweis gehört zum Feld, der Link steht nicht in dessen Beschriftung.
    const hilfe = document.getElementById(auswahl(PERSON).getAttribute('aria-describedby')!)!;
    expect(hilfe.textContent).toContain('noch kein Gesellschafter bzw. Inhaber erfasst');
    expect(weg.closest('label')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Liste neu laden' }));
    await waitFor(() => expect(h.refresh).toHaveBeenCalledTimes(1));
  });

  it('nennt ohne das Recht, wer erfassen kann', () => {
    komponente(zuordnungen({ gesellschafter: [], wege: { ...WEGE, gesellschafter: null } }));
    konto('1800');
    expect(link(/erfassen/)).toBeNull();
    expect(screen.getByText(/wer die Buchhaltung verwalten darf/)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Liste neu laden' })).toBeTruthy();
  });

  it('führt immer zum nächsten Anlagegut, zu Personen nur bei leerer Liste', () => {
    komponente(zuordnungen());
    konto('0410');
    expect(link(/Anlagegut anlegen/)?.getAttribute('href')).toBe(WEGE.anlagen);
    expect(screen.queryByText(/noch kein Anlagegut/)).toBeNull();
    konto('1800');
    expect(link(/erfassen/)).toBeNull();
    expect(screen.queryByRole('button', { name: 'Liste neu laden' })).toBeNull();
    // Kein Verweis auf eine Hilfe, die es nicht gibt.
    expect(auswahl(PERSON).hasAttribute('aria-describedby')).toBe(false);
  });

  it('bietet bei einer nicht geladenen Liste das Nachladen an, nicht das Anlegen', () => {
    komponente(zuordnungen({ anlagen: null }));
    konto('0410');
    expect(screen.getByText('Die Liste konnte nicht geladen werden.')).toBeTruthy();
    expect(link(/Anlagegut anlegen/)).toBeNull();
    expect(screen.getByRole('button', { name: 'Liste neu laden' })).toBeTruthy();
  });

  it('zeigt an einer gesperrten Buchung keinen Weg', () => {
    komponente(zuordnungen({ gesellschafter: [] }), {
      start: { ...leereKomponente(10000), accountCode: '1800' },
      disabled: true,
    });
    expect(auswahl(PERSON).disabled).toBe(true);
    expect(link(/erfassen/)).toBeNull();
  });
});
