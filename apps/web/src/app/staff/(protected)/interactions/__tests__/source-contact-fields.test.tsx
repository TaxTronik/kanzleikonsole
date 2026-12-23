// @vitest-environment jsdom
// Fachkatalog: TAX-NOTICE-DECISION-001, CLIENT-FEEDBACK-001
// Auswahl der Rückmeldungen: Vorgänge und Kontakte erst nach Wahl des Mandanten.
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({ load: vi.fn() }));
vi.mock('../actions', () => ({ loadInteractionSourcesAction: h.load }));
// Die Serversuche hat eigene Tests; hier zählt nur die gewählte ID.
vi.mock('@/components/ui/client-combobox', () => ({
  ClientCombobox: (props: {
    id: string;
    filters: string[];
    value: { id: string } | null;
    onChange: (client: { id: string; name: string } | null) => void;
  }) => (
    <input
      id={props.id}
      data-filters={props.filters.join(',')}
      value={props.value?.id ?? ''}
      onChange={(event) => {
        const { value } = event.target;
        props.onChange(value ? { id: value, name: value } : null);
      }}
    />
  ),
}));

import { SourceContactFields } from '../source-contact-fields';

const mandant = () => screen.getByLabelText('Mandant') as HTMLInputElement;
const quelle = () => screen.getByLabelText('Geprüfter Bescheid') as HTMLSelectElement;
const kontakt = () => screen.getByLabelText('Kontakt') as HTMLSelectElement;
const namen = (feld: HTMLSelectElement) => [...feld.options].slice(1).map((option) => option.text);
const waehle = (value: string) =>
  act(async () => void fireEvent.change(mandant(), { target: { value } }));
const auswahl = (id: string) => ({
  sources: [
    { id: `n-${id}`, label: `EST ${id}` },
    { id: `alt-${id}`, label: `EST alt ${id}` },
  ],
  contacts: [{ id: `c-${id}`, fullName: `Kontakt ${id}` }],
});

function zeige() {
  return render(
    <form data-testid="formular">
      <SourceContactFields
        source="notice"
        name="noticeId"
        label="Geprüfter Bescheid"
        contactLabel="Kontakt"
      />
    </form>,
  );
}

describe('SourceContactFields', () => {
  beforeEach(() => {
    h.load.mockReset().mockImplementation(async (_source: string, id: string) => ({
      ok: true,
      choice: auswahl(id),
    }));
  });
  afterEach(cleanup);

  it('bietet erst nach der Mandantenwahl Bescheide und Kontakte an und wechselt mit ihr', async () => {
    zeige();
    expect(mandant().dataset['filters']).toBe('reviewedNotice');
    expect(quelle().disabled).toBe(true);
    expect(kontakt().disabled).toBe(true);
    expect(h.load).not.toHaveBeenCalled();

    await waehle('m1');
    expect(h.load).toHaveBeenLastCalledWith('notice', 'm1');
    expect(namen(quelle())).toEqual(['EST m1', 'EST alt m1']);
    expect(namen(kontakt())).toEqual(['Kontakt m1']);

    fireEvent.change(quelle(), { target: { value: 'alt-m1' } });
    fireEvent.change(kontakt(), { target: { value: 'c-m1' } });
    await waehle('m2');
    expect(namen(quelle())).toEqual(['EST m2', 'EST alt m2']);
    expect(namen(kontakt())).toEqual(['Kontakt m2']);
    expect([quelle().value, kontakt().value]).toEqual(['', '']);

    await waehle('');
    expect(quelle().disabled).toBe(true);
    expect(kontakt().disabled).toBe(true);
    expect(h.load).toHaveBeenCalledTimes(2);
  });

  it('übernimmt nur die Antwort zum zuletzt gewählten Mandanten', async () => {
    let ersteAntwort: (value: unknown) => void = () => undefined;
    h.load.mockImplementationOnce(() => new Promise((resolve) => (ersteAntwort = resolve)));
    zeige();
    await waehle('m1');
    expect(quelle().getAttribute('aria-busy')).toBe('true');
    expect(kontakt().getAttribute('aria-busy')).toBe('true');
    await waehle('m2');
    await act(async () => ersteAntwort({ ok: true, choice: auswahl('m1') }));
    expect(namen(quelle())).toEqual(['EST m2', 'EST alt m2']);
    expect(namen(kontakt())).toEqual(['Kontakt m2']);
  });

  it('nennt Fehler, fehlende Vorgänge und fehlende Kontakte', async () => {
    zeige();
    h.load.mockResolvedValueOnce({ ok: false, error: 'Mandant nicht gefunden.' });
    await waehle('m1');
    expect(screen.getByRole('alert').textContent).toBe('Mandant nicht gefunden.');
    h.load.mockResolvedValueOnce({ ok: true, choice: { sources: [], contacts: [] } });
    await waehle('m2');
    expect(screen.queryByRole('alert')).toBeNull();
    expect(quelle().options[0]!.text).toBe('Kein passender Vorgang vorhanden');
    expect(kontakt().options[0]!.text).toBe('Kein aktiver Kontakt vorhanden');
  });

  it('leert Mandant, Bescheid und Kontakt, sobald das Formular zurückgesetzt wird', async () => {
    zeige();
    await waehle('m1');
    await act(async () => (screen.getByTestId('formular') as HTMLFormElement).reset());
    expect(mandant().value).toBe('');
    for (const feld of [quelle(), kontakt()]) {
      expect(feld.disabled).toBe(true);
      expect(namen(feld)).toEqual([]);
    }
  });
});
