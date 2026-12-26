// @vitest-environment jsdom
// Fachkatalog: FIBU-DIENST-001
//
// Belege in der Buchungsmaske: Ein Griff ordnet zu (FP-L1-N05, vorher ging ein
// gewählter Beleg ohne „Übernehmen“ verloren), die Herkunft aus dem Kontoabgleich ist
// erkennbar (A5), und ältere Belege findet die Suche (A4).
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { useState } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({ suchen: vi.fn() }));
vi.mock('../_aktionen/belege', () => ({ belegeSuchenAction: h.suchen }));
vi.mock('@/components/step-up-dialog', () => ({ withStepUp: vi.fn() }));

import { DocumentPicker } from '../buchungen/[batchId]/_workbench/document-picker';
import { arbeitsposten, beleg, DOK_FREI, DOK_OHNE, DOK_TITEL } from './werkbank-daten';

const MANDANT = '11111111-1111-4111-8111-111111111111';
const DOK_ALT = '66666666-6666-4666-8666-666666666664';
const TITEL = { [DOK_TITEL]: 'Rechnung Beispiel GmbH', [DOK_FREI]: 'Quittung Max Mustermann' };

type Treffer = ReturnType<typeof arbeitsposten>['documentMatches'];

function Maske({
  start = [],
  matches = [],
  gekuerzt = false,
  gesperrt = false,
  gemeldet,
}: {
  start?: readonly string[];
  matches?: Treffer;
  gekuerzt?: boolean;
  gesperrt?: boolean;
  gemeldet: (ids: readonly string[]) => void;
}) {
  const [selected, setSelected] = useState(start);
  return (
    <form aria-label="Maske" onSubmit={(event) => event.preventDefault()}>
      <DocumentPicker
        clientId={MANDANT}
        documents={[beleg(DOK_TITEL), beleg(DOK_OHNE), beleg(DOK_FREI)]}
        total={gekuerzt ? 512 : 3}
        truncated={gekuerzt}
        titel={TITEL}
        matches={matches}
        selected={selected}
        disabled={gesperrt}
        hint="Hinweis der Maske."
        onChange={(ids) => {
          gemeldet(ids);
          setSelected(ids);
        }}
      />
    </form>
  );
}

const zugeordnet = () =>
  within(screen.getByRole('list', { name: 'Zugeordnete Belege' }))
    .getAllByRole('listitem')
    .map((zeile) => zeile.textContent);
const knopf = (name: string | RegExp) => screen.getByRole('button', { name });

beforeEach(() => {
  h.suchen.mockReset();
});

describe('FP-L1-N05: Beleg zuordnen', () => {
  it('ein Griff ordnet zu; einen zweiten Schritt gibt es nicht', () => {
    const gemeldet = vi.fn();
    render(<Maske gemeldet={gemeldet} />);
    fireEvent.click(knopf('Beleg Quittung Max Mustermann zuordnen'));
    expect(gemeldet).toHaveBeenLastCalledWith([DOK_FREI]);
    expect(zugeordnet()).toEqual([expect.stringContaining('Quittung Max Mustermann')]);
    expect(screen.queryByRole('button', { name: 'Übernehmen' })).toBeNull();
    // Der Fokus folgt dem Beleg, nicht dem verschwundenen Knopf.
    expect(document.activeElement).toBe(knopf('Beleg Quittung Max Mustermann entfernen'));
    fireEvent.click(knopf('Beleg Quittung Max Mustermann entfernen'));
    expect(gemeldet).toHaveBeenLastCalledWith([]);
  });

  it('bietet nur Belege mit Titel an, Vorschläge zuerst', () => {
    render(
      <Maske
        gemeldet={vi.fn()}
        matches={[{ dokumentId: DOK_FREI, disposition: 'PROPOSED', confidence: '0.9' }]}
      />,
    );
    const auswahl = within(screen.getByRole('list', { name: 'Belege zur Auswahl' }))
      .getAllByRole('button')
      .map((eintrag) => eintrag.getAttribute('aria-label'));
    expect(auswahl).toEqual([
      'Beleg Quittung Max Mustermann zuordnen',
      'Beleg Rechnung Beispiel GmbH zuordnen',
    ]);
  });

  it('filtert beim Tippen; Eingabetaste speichert die Buchung nicht', () => {
    render(<Maske gemeldet={vi.fn()} />);
    const feld = screen.getByLabelText('Beleg suchen');
    fireEvent.change(feld, { target: { value: 'quittung' } });
    expect(screen.queryByRole('button', { name: /Rechnung Beispiel/ })).toBeNull();
    expect(knopf(/Quittung/)).toBeTruthy();
    expect(fireEvent.keyDown(feld, { key: 'Enter' })).toBe(false);
    fireEvent.change(feld, { target: { value: 'gibt es nicht' } });
    expect(screen.getByText(/Kein geladener Beleg passt/)).toBeTruthy();
  });

  it('zeigt gesperrt nur die Zuordnung, keine Auswahl', () => {
    render(<Maske gemeldet={vi.fn()} start={[DOK_TITEL]} gesperrt />);
    expect(zugeordnet()).toEqual([expect.stringContaining('Rechnung Beispiel GmbH')]);
    expect(screen.queryByLabelText('Beleg suchen')).toBeNull();
    expect(screen.queryByRole('button', { name: /entfernen/ })).toBeNull();
  });

  it('nimmt höchstens 25 Belege je Buchung an', () => {
    const viele = Array.from(
      { length: 25 },
      (_, i) => `77777777-7777-4777-8777-7777777777${String(i).padStart(2, '0')}`,
    );
    render(<Maske gemeldet={vi.fn()} start={viele} />);
    expect(screen.getByText(/höchstens 25 Belege/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: /zuordnen$/ })).toBeNull();
  });
});

describe('A5: Herkunft und Vorauswahl', () => {
  it('kennzeichnet Belege aus dem Kontoabgleich mit der Rechnungsnummer', () => {
    render(
      <Maske
        gemeldet={vi.fn()}
        start={[DOK_TITEL, DOK_FREI]}
        matches={[
          {
            dokumentId: DOK_TITEL,
            disposition: 'AUTO_CONFIRMED',
            confidence: '1',
            origin: 'SETTLEMENT',
            invoiceNumber: 'RE-2026-7',
            serviceDate: null,
          },
          {
            dokumentId: DOK_FREI,
            disposition: 'USER_CONFIRMED',
            confidence: '1',
            origin: 'BOOKING',
          },
        ]}
      />,
    );
    expect(zugeordnet()).toEqual([
      expect.stringContaining('aus dem Kontoabgleich (Rechnung RE-2026-7)'),
      expect.not.stringContaining('Kontoabgleich'),
    ]);
  });

  it('bietet einen gelösten Beleg weiter an, aber nicht als Vorschlag', () => {
    render(
      <Maske
        gemeldet={vi.fn()}
        matches={[{ dokumentId: DOK_FREI, disposition: 'REJECTED', confidence: '0' }]}
      />,
    );
    const zeile = knopf('Beleg Quittung Max Mustermann zuordnen').closest('li');
    expect(zeile?.textContent).not.toContain('Vorschlag');
    expect(zeile?.textContent).not.toContain('abgelehnt');
  });
});

describe('A4: Suche in allen Belegen', () => {
  const treffer = (seite: number) => ({
    ok: true,
    belege: [
      {
        dokumentId: DOK_ALT,
        titel: `Alte Rechnung ${String(seite)}`,
        referenz: 'RE-1',
        aufteilungen: 1,
      },
    ],
    seite,
    seiten: 3,
  });

  it('nennt den Umfang, sucht nach Text und Eingangstag und blättert', async () => {
    const gemeldet = vi.fn();
    h.suchen.mockImplementation(async (_id: string, { seite }: { seite: string }) =>
      treffer(Number(seite)),
    );
    render(<Maske gemeldet={gemeldet} gekuerzt />);
    expect(screen.getByText(/neuesten 3 von 512 Belegen/)).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Beleg suchen'), { target: { value: 'Rechnung' } });
    fireEvent.change(screen.getByLabelText('Eingang von'), { target: { value: '2026-01-01' } });
    await act(async () => {
      fireEvent.click(knopf('In allen Belegen suchen'));
    });
    expect(h.suchen).toHaveBeenLastCalledWith(MANDANT, {
      suche: 'Rechnung',
      von: '2026-01-01',
      seite: '1',
    });
    expect(screen.getByText('Seite 1 von 3')).toBeTruthy();
    await act(async () => {
      fireEvent.click(knopf('Weiter'));
    });
    expect(h.suchen.mock.lastCall?.[1]).toMatchObject({ seite: '2' });
    fireEvent.click(knopf('Beleg Alte Rechnung 2 zuordnen'));
    expect(gemeldet).toHaveBeenLastCalledWith([DOK_ALT]);
    // Der Beleg gehört nicht zu den geladenen, sein Titel bleibt trotzdem sichtbar.
    expect(zugeordnet()).toEqual([expect.stringContaining('Alte Rechnung 2')]);
  });

  it('blättert mit dem Filter der Treffer, nicht mit inzwischen geänderten Feldern', async () => {
    h.suchen.mockImplementation(async (_id: string, { seite }: { seite: string }) =>
      treffer(Number(seite)),
    );
    render(<Maske gemeldet={vi.fn()} gekuerzt />);
    const eingeben = (feld: string, value: string) =>
      fireEvent.change(screen.getByLabelText(feld), { target: { value } });
    const druecken = (name: string) =>
      act(async () => {
        fireEvent.click(knopf(name));
      });
    eingeben('Beleg suchen', 'Miete');
    eingeben('Eingang von', '2026-01-01');
    await druecken('In allen Belegen suchen');
    eingeben('Beleg suchen', 'Strom');
    eingeben('Eingang von', '2026-06-01');
    eingeben('Eingang bis', '2026-06-30');
    const miete = { suche: 'Miete', von: '2026-01-01' };
    for (const [name, seite] of [
      ['Weiter', '2'],
      ['Weiter', '3'],
      ['Zurück', '2'],
    ] as const) {
      await druecken(name);
      expect(h.suchen.mock.lastCall?.[1]).toEqual({ ...miete, seite });
    }
    // Erst eine neue Suche übernimmt die Felder, wieder ab Seite 1.
    await act(async () => {
      fireEvent.keyDown(screen.getByLabelText('Beleg suchen'), { key: 'Enter' });
    });
    const strom = { suche: 'Strom', von: '2026-06-01', bis: '2026-06-30' };
    expect(h.suchen.mock.lastCall?.[1]).toEqual({ ...strom, seite: '1' });
    await druecken('Weiter');
    expect(h.suchen.mock.lastCall?.[1]).toEqual({ ...strom, seite: '2' });
  });

  it('zeigt Treffer, die schon in der Liste stehen, nicht doppelt', async () => {
    const geladen = {
      dokumentId: DOK_FREI,
      titel: 'Quittung Max Mustermann',
      referenz: null,
      aufteilungen: 0,
    };
    const suchen = async (belege: readonly object[]) => {
      h.suchen.mockResolvedValue({ ok: true, belege, seite: 1, seiten: 1 });
      await act(async () => {
        fireEvent.click(knopf('In allen Belegen suchen'));
      });
    };
    render(<Maske gemeldet={vi.fn()} gekuerzt />);
    await suchen([geladen, ...treffer(1).belege]);
    expect(
      screen.getAllByRole('button', { name: 'Beleg Quittung Max Mustermann zuordnen' }),
    ).toHaveLength(1);
    expect(knopf('Beleg Alte Rechnung 1 zuordnen')).toBeTruthy();
    await suchen([geladen]);
    expect(screen.getByText(/stehen schon in der Liste oben/)).toBeTruthy();
  });

  it('nennt den Fehler am Platz und behält die Eingaben', async () => {
    h.suchen.mockResolvedValue({
      ok: false,
      error: 'Bitte prüfen Sie die markierten Angaben.',
      fieldErrors: { von: ['Bitte ein gültiges Datum angeben.'] },
    });
    render(<Maske gemeldet={vi.fn()} gekuerzt />);
    fireEvent.change(screen.getByLabelText('Beleg suchen'), { target: { value: 'Rechnung' } });
    await act(async () => {
      fireEvent.click(knopf('In allen Belegen suchen'));
    });
    expect(screen.getByRole('alert').textContent).toContain('Eingang von: Bitte ein gültiges');
    expect(screen.getByLabelText<HTMLInputElement>('Beleg suchen').value).toBe('Rechnung');
  });

  it('sagt, wenn nichts passt', async () => {
    h.suchen.mockResolvedValue({ ok: true, belege: [], seite: 1, seiten: 1 });
    render(<Maske gemeldet={vi.fn()} gekuerzt />);
    await act(async () => {
      fireEvent.click(knopf('In allen Belegen suchen'));
    });
    expect(screen.getByText(/Keine Belege gefunden/)).toBeTruthy();
  });
});
