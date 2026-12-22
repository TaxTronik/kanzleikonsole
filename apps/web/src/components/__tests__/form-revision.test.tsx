// @vitest-environment jsdom
// Fachkatalog: ACCESS-CLIENT-MODE-001
//
// Stand der Vorbelegung im Formular: Ein Refresh darf den Stand nur anheben, wenn
// alle Felder den neuen Stand zeigen; das eigene Speichern hebt ihn sofort an.
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { FormRevision } from '../form-revision';

function Formular({
  revision,
  notiz,
  result = null,
  neuesFeld = false,
  ownState,
}: {
  revision: string;
  notiz: string;
  /** Feld mit `key` zeigt einen neuen Serverwert, sonst bleibt der alte stehen. */
  neuesFeld?: boolean;
  result?: { ok: boolean; revision?: string } | null;
  ownState?: boolean;
}) {
  return (
    <form aria-label="Stammdaten">
      <FormRevision revision={revision} result={result} ownState={ownState} />
      <input
        key={neuesFeld ? notiz : 'fest'}
        aria-label="Notiz"
        name="notiz"
        defaultValue={notiz}
      />
    </form>
  );
}

const gesendet = () => {
  const daten = new FormData(screen.getByRole<HTMLFormElement>('form'));
  return [daten.get('expectedRevision'), daten.get('notiz')];
};

describe('FormRevision', () => {
  it('folgt einem Refresh nur, wenn die Felder den neuen Stand zeigen', () => {
    const { rerender } = render(<Formular revision="1" notiz="alt" neuesFeld />);
    rerender(<Formular revision="2" notiz="fremd" neuesFeld />);
    expect(gesendet()).toEqual(['2', 'fremd']);
    cleanup();

    const zweites = render(<Formular revision="1" notiz="alt" />);
    zweites.rerender(<Formular revision="2" notiz="fremd" />);
    expect(gesendet()).toEqual(['1', 'alt']);
  });

  it('behält bei offenen Eingaben den Stand, aus dem sie stammen', () => {
    const { rerender } = render(<Formular revision="1" notiz="alt" />);
    fireEvent.change(screen.getByLabelText('Notiz'), { target: { value: 'eigene' } });
    rerender(<Formular revision="2" notiz="fremd" />);
    expect(gesendet()).toEqual(['1', 'eigene']);
  });

  it('folgt keinem Refresh, wenn die Felder im State des Formulars liegen', () => {
    const { rerender } = render(<Formular revision="1" notiz="alt" neuesFeld ownState />);
    rerender(<Formular revision="2" notiz="alt" neuesFeld ownState />);
    expect(gesendet()).toEqual(['1', 'alt']);
    rerender(
      <Formular revision="2" notiz="alt" neuesFeld ownState result={{ ok: true, revision: '3' }} />,
    );
    expect(gesendet()).toEqual(['3', 'alt']);
  });

  it('übernimmt den selbst gespeicherten Stand auch bei schon wieder offenen Eingaben', () => {
    const { rerender } = render(<Formular revision="1" notiz="alt" />);
    fireEvent.change(screen.getByLabelText('Notiz'), { target: { value: 'eigene' } });
    const result = { ok: true, revision: '2' };
    rerender(<Formular revision="1" notiz="alt" result={result} />);
    expect(gesendet()).toEqual(['2', 'eigene']);
    // Danach ändert jemand anderes: Der eigene Stand bleibt stehen.
    rerender(<Formular revision="3" notiz="fremd" result={result} />);
    expect(gesendet()).toEqual(['2', 'eigene']);
    // Eine Ablehnung hebt nichts an.
    rerender(<Formular revision="3" notiz="fremd" result={{ ok: false }} />);
    expect(gesendet()).toEqual(['2', 'eigene']);
  });
});
