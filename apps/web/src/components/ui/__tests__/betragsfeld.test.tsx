// @vitest-environment jsdom
// Vollprüfung 2026-12-21 (H10): gemeinsames Betragsfeld statt `type="number"`.
import { fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { BETRAG_FORMAT } from '@/lib/betrag';
import { Betragsfeld, BetragsfeldZahl } from '../betragsfeld';
import { tippe } from './tippen';

const feld = () => screen.getByLabelText<HTMLInputElement>('Betrag');

describe('Betragsfeld', () => {
  it('ist ein Textfeld mit Dezimaltastatur und behält die Eingabe', () => {
    render(<Betragsfeld aria-label="Betrag" name="betrag" defaultValue="0" />);
    expect(feld().type).toBe('text');
    expect(feld().inputMode).toBe('decimal');
    expect(feld().value).toBe('0');
    tippe(feld(), '2.500,00');
    expect(feld().value).toBe('2.500,00');
    expect(feld().validity.valid).toBe(true);
    expect(feld().hasAttribute('aria-invalid')).toBe(false);
  });

  it('meldet einen Fehler erst beim Verlassen und hält das Absenden auf', () => {
    const absenden = vi.fn((e: { preventDefault: () => void }) => e.preventDefault());
    render(
      <form onSubmit={absenden}>
        <p id="hinweis">Brutto</p>
        <Betragsfeld aria-label="Betrag" name="betrag" aria-describedby="hinweis" />
        <button type="submit">Senden</button>
      </form>,
    );
    fireEvent.change(feld(), { target: { value: '1,234.56' } });
    expect(screen.queryByText(BETRAG_FORMAT)).toBeNull();
    fireEvent.blur(feld());
    const meldung = screen.getByText(BETRAG_FORMAT);
    expect(feld().getAttribute('aria-invalid')).toBe('true');
    expect(feld().getAttribute('aria-describedby')?.split(' ')).toEqual(['hinweis', meldung.id]);
    fireEvent.click(screen.getByRole('button', { name: 'Senden' }));
    expect(absenden).not.toHaveBeenCalled();

    tippe(feld(), '1.234,56');
    expect(screen.queryByText(BETRAG_FORMAT)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Senden' }));
    expect(absenden).toHaveBeenCalledTimes(1);
  });

  it('prüft die Regel des Feldes und verträgt `required`', () => {
    render(<Betragsfeld aria-label="Betrag" required regel={{ min: 0, max: 100 }} />);
    expect(feld().validity.valueMissing).toBe(true);
    tippe(feld(), '-5');
    expect(screen.getByText('Mindestens 0.')).toBeTruthy();
    tippe(feld(), '101');
    expect(screen.getByText('Höchstens 100.')).toBeTruthy();
    tippe(feld(), '100');
    expect(feld().validity.valid).toBe(true);
  });

  it('gilt nach dem Zurücksetzen des Formulars wieder als unverändert', () => {
    render(
      <form>
        <Betragsfeld aria-label="Betrag" defaultValue="12,50" />
        <button type="reset">Verwerfen</button>
      </form>,
    );
    tippe(feld(), 'viel');
    expect(feld().validity.valid).toBe(false);
    fireEvent.click(screen.getByRole('button', { name: 'Verwerfen' }));
    expect(feld().value).toBe('12,50');
    expect(feld().validity.valid).toBe(true);
    expect(screen.queryByText(BETRAG_FORMAT)).toBeNull();
  });

  it('zeigt eine Einheit neben der Eingabe, ohne sie vorzulesen', () => {
    render(<Betragsfeld aria-label="Betrag" einheit="€" />);
    expect(screen.getByText('€').getAttribute('aria-hidden')).toBe('true');
  });
});

describe('BetragsfeldZahl', () => {
  function Formular({ onWert }: { onWert: (n: number | null) => void }) {
    const [wert, setWert] = useState<number | null>(1);
    return (
      <>
        <BetragsfeldZahl
          aria-label="Betrag"
          wert={wert}
          leerAls={0}
          onWert={(n) => {
            setWert(n);
            onWert(n);
          }}
        />
        <button type="button" onClick={() => setWert(2.5)}>
          Vorschlag
        </button>
      </>
    );
  }

  it('gibt Zahlen weiter und behält den Text beim Tippen', () => {
    const onWert = vi.fn();
    render(<Formular onWert={onWert} />);
    expect(feld().value).toBe('1');
    tippe(feld(), '1.500,50');
    expect(feld().value).toBe('1.500,50');
    expect(onWert).toHaveBeenLastCalledWith(1500.5);
    tippe(feld(), '1,234.56');
    expect(feld().value).toBe('1,234.56');
    expect(onWert).toHaveBeenLastCalledWith(Number.NaN);
    tippe(feld(), '');
    expect(onWert).toHaveBeenLastCalledWith(0);
  });

  it('übernimmt einen vom Formular gesetzten Wert', () => {
    render(<Formular onWert={vi.fn()} />);
    tippe(feld(), '1.500');
    fireEvent.click(screen.getByRole('button', { name: 'Vorschlag' }));
    expect(feld().value).toBe('2,5');
  });
});
