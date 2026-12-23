/** @vitest-environment jsdom */
// Fachkatalog: TCMS-DIENST-001
// Eine abgewiesene Durchführung nennt das betroffene Feld: in der Kanzlei führt
// die Meldung zum Feld, im Portal steht sie zusätzlich am Feld.
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { tcmsFixtures } from '@/__tests__/tcms-fixtures';
import { speichernAusFormular } from '@/server/tcms/durchfuehrung/formular';
import { koerperAusFormular } from '@/server/tcms/portal/aufgabe';
import type { TcmsFormAktion } from '../../ergebnis';
import { AufgabeEditor } from '../../portal/aufgabe-editor';
import { DurchfuehrungEditor } from '../editor';
import { EntwurfFormular } from '../formulare';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn(), replace: vi.fn() }),
}));

beforeEach(() => vi.stubGlobal('scrollTo', vi.fn()));
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const RICHTUNG = String.fromCodePoint(0x202e);
const d = tcmsFixtures.durchfuehrungMitBefund();
const kennzahl = d.kontrolle.kennzahlen.find((k) => !k.differenzAus)!;

const gemeinsam = {
  bearbeitbar: true,
  sperrGrund: null,
  schritte: d.schritte,
  kennzahlen: d.kontrolle.kennzahlen,
  werte: d.werte,
  toleranzEur: d.kontrolle.toleranzEur,
  ergebnis: d.ergebnis,
  ergebnisKommentar: d.ergebnisKommentar,
  minBefund: 30,
};

function eintragen(name: string, wert: string) {
  fireEvent.change(document.querySelector(`[name="${name}"]`)!, { target: { value: wert } });
}

const MELDUNGEN = [
  'Kommentar zu Schritt 2: Unzulässige Zeichen',
  `Bemerkung ${kennzahl.label}: Höchstens 1.000 Zeichen.`,
  'Kommentar zum Ergebnis: Höchstens 4.000 Zeichen.',
];

async function abweisen() {
  eintragen('schritt_1_kommentar', `Betrag${RICHTUNG} 120`);
  eintragen(`bemerkung_${kennzahl.key}`, 'x'.repeat(1001));
  eintragen('ergebnisKommentar', 'x'.repeat(4001));
  fireEvent.click(screen.getByRole('button', { name: 'Entwurf speichern' }));
  return screen.findByRole('alert');
}

describe('Meldungen der Durchführung nennen das Feld', () => {
  it('Kanzlei: Jede Meldung nennt ihr Feld und führt dorthin', async () => {
    const action: TcmsFormAktion = async (_vorher, formData) => {
      const gelesen = speichernAusFormular(formData, d);
      return gelesen.ok ? { ok: true } : gelesen;
    };
    render(
      <>
        <DurchfuehrungEditor
          {...gemeinsam}
          formId="entwurf"
          fassung="stand"
          pruefung={d.pruefung.kennzahlen}
          periodeKurz="Sep 2026"
          nachweise={null}
        />
        <EntwurfFormular action={action} formId="entwurf" bisher="stand" einreichen="Einreichen" />
      </>,
    );
    const zusammenfassung = await abweisen();
    const verweise = within(zusammenfassung).getAllByRole('link');
    expect(verweise.map((v) => v.textContent)).toEqual(MELDUNGEN);
    expect(
      verweise.map((v) =>
        document.getElementById(v.getAttribute('href')!.slice(1))?.getAttribute('name'),
      ),
    ).toEqual(['schritt_1_kommentar', `bemerkung_${kennzahl.key}`, 'ergebnisKommentar']);
  });

  it('Portal: Jede Meldung nennt ihr Feld, das Feld ist markiert', async () => {
    const aktion: TcmsFormAktion = async (_vorher, formData) => {
      const felder = Object.fromEntries(
        [...formData].filter((e): e is [string, string] => typeof e[1] === 'string'),
      );
      const gelesen = koerperAusFormular(d, felder);
      return gelesen.ok ? { ok: true } : gelesen;
    };
    render(
      <AufgabeEditor
        {...gemeinsam}
        aktion={aktion}
        bisher="stand"
        berechnet={d.pruefung.kennzahlen}
        periodeLabel="September 2026"
        einreichenLabel="Übermitteln"
        fussleiste
        anlagen={null}
      />,
    );
    const zusammenfassung = await abweisen();
    expect(
      within(zusammenfassung)
        .getAllByRole('listitem')
        .map((e) => e.textContent),
    ).toEqual(MELDUNGEN);
    for (const [i, name] of [
      'schritt_1_kommentar',
      `bemerkung_${kennzahl.key}`,
      'ergebnisKommentar',
    ].entries()) {
      const feld = document.querySelector(`[name="${name}"]`)!;
      expect(feld.getAttribute('aria-invalid'), name).toBe('true');
      const beschreibung = feld
        .getAttribute('aria-describedby')!
        .split(' ')
        .map((id) => document.getElementById(id)?.textContent)
        .join(' ');
      expect(beschreibung).toContain(MELDUNGEN[i]);
    }
  });
});
