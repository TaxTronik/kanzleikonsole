// @vitest-environment jsdom
// Fachkatalog: TAX-NOTICE-DECISION-001, CLIENT-FEEDBACK-001
// Kontaktfeld der Rückmeldungen: Kontakte erst nach Wahl des Bescheids oder Workflows.
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({ load: vi.fn() }));
vi.mock('../actions', () => ({ loadInteractionContactsAction: h.load }));

import { SourceContactFields } from '../source-contact-fields';

const quelle = () => screen.getByLabelText('Geprüfter Bescheid') as HTMLSelectElement;
const kontakt = () => screen.getByLabelText('Kontakt') as HTMLSelectElement;
const namen = () => [...kontakt().options].slice(1).map((option) => option.text);
const waehle = (value: string) =>
  act(async () => void fireEvent.change(quelle(), { target: { value } }));

function zeige() {
  return render(
    <form data-testid="formular">
      <SourceContactFields
        source="notice"
        name="noticeId"
        label="Geprüfter Bescheid"
        contactLabel="Kontakt"
        options={[
          { id: 'n1', label: 'Beispiel Eins GmbH: EST 2025' },
          { id: 'n2', label: 'Beispiel Zwei GmbH: EST 2025' },
        ]}
      />
    </form>,
  );
}

describe('SourceContactFields', () => {
  beforeEach(() => {
    h.load.mockReset().mockImplementation(async (_source: string, id: string) => ({
      ok: true,
      contacts: [{ id: `c-${id}`, fullName: `Kontakt ${id}` }],
    }));
  });
  afterEach(cleanup);

  it('bietet erst nach der Wahl Kontakte an und wechselt mit dem Mandanten', async () => {
    zeige();
    expect(kontakt().disabled).toBe(true);
    expect(h.load).not.toHaveBeenCalled();

    await waehle('n1');
    expect(h.load).toHaveBeenLastCalledWith('notice', 'n1');
    expect(kontakt().disabled).toBe(false);
    expect(namen()).toEqual(['Kontakt n1']);

    fireEvent.change(kontakt(), { target: { value: 'c-n1' } });
    await waehle('n2');
    expect(namen()).toEqual(['Kontakt n2']);
    expect(kontakt().value).toBe('');

    await waehle('');
    expect(kontakt().disabled).toBe(true);
    expect(h.load).toHaveBeenCalledTimes(2);
  });

  it('übernimmt nur die Antwort zur zuletzt gewählten Quelle', async () => {
    let ersteAntwort: (value: unknown) => void = () => undefined;
    h.load.mockImplementationOnce(() => new Promise((resolve) => (ersteAntwort = resolve)));
    zeige();
    await waehle('n1');
    expect(kontakt().getAttribute('aria-busy')).toBe('true');
    await waehle('n2');
    await act(async () =>
      ersteAntwort({ ok: true, contacts: [{ id: 'c-n1', fullName: 'Kontakt n1' }] }),
    );
    expect(namen()).toEqual(['Kontakt n2']);
  });

  it('nennt Fehler und fehlende Kontakte', async () => {
    zeige();
    h.load.mockResolvedValueOnce({ ok: false, error: 'Bescheid nicht gefunden.' });
    await waehle('n1');
    expect(screen.getByRole('alert').textContent).toBe('Bescheid nicht gefunden.');
    h.load.mockResolvedValueOnce({ ok: true, contacts: [] });
    await waehle('n2');
    expect(screen.queryByRole('alert')).toBeNull();
    expect(kontakt().options[0]!.text).toBe('Kein aktiver Kontakt vorhanden');
  });

  it('leert die Kontakte, sobald das Formular nach dem Speichern zurückgesetzt wird', async () => {
    zeige();
    await waehle('n1');
    await act(async () => (screen.getByTestId('formular') as HTMLFormElement).reset());
    expect(quelle().value).toBe('');
    expect(kontakt().disabled).toBe(true);
    expect(namen()).toEqual([]);
  });
});
