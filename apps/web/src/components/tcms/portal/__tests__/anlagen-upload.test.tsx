// @vitest-environment jsdom
// Anlagen einer Kontrollaufgabe im Portal: Anzeige nach dem Hochladen.
// Vollprüfung 2026-12-21 (M75): Ein Teilerfolg erschien als „Nicht hochgeladen.“
// Schutzregeln:
//   - Teilerfolg: Hinweis statt Fehler; Anzeige und Dateifeld behalten die
//     Auswahl, damit ein zweites Absenden die übrigen Dateien sendet (Vorhandenes
//     überspringt die Aktion nach SHA-256);
//   - angezeigt sind immer genau die Dateien, die das Feld enthält;
//   - ein offener Ausgang steht nie unter „Nicht hochgeladen.“.
// Fachkatalog: TCMS-NACHWEIS-001, TCMS-DIENST-001
import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { chooseFiles, filesIn, sentFiles } from '@/__tests__/file-input';
import type { TcmsAktionsErgebnis } from '../../ergebnis';
import { AnlagenUpload } from '../anlagen-upload';

afterEach(() => vi.unstubAllGlobals());

const feld = () => screen.getByLabelText<HTMLInputElement>('Dateien auswählen');
const knopf = () => screen.getByRole<HTMLButtonElement>('button', { name: 'Hochladen' });
const absenden = () => act(async () => void fireEvent.submit(feld().form!));

/** Wählt a.csv und b.csv und sendet; liefert die Dateinamen je Aufruf der Aktion. */
async function hochladen(...antworten: TcmsAktionsErgebnis[]) {
  const gesendet: string[][] = [];
  render(
    <AnlagenUpload
      aktion={async (_vorher, daten) => {
        gesendet.push(sentFiles(daten, 'dateien'));
        return antworten[gesendet.length - 1]!;
      }}
      maxDateien={5}
      maxBytes={10_000_000}
      maxGesamt={25_000_000}
      accept=".csv"
      hinweis="Bis zu 5 Dateien"
    />,
  );
  chooseFiles(feld(), [new File(['a'], 'a.csv'), new File(['b'], 'b.csv')]);
  await absenden();
  return gesendet;
}

const auswahl = () => screen.queryByText(/a\.csv \(.*b\.csv \(/);

describe('AnlagenUpload', () => {
  it('Erfolg: Meldung, Auswahl geleert', async () => {
    await hochladen({ ok: true, meldung: '2 Dateien hochgeladen.' });
    expect(await screen.findByText('2 Dateien hochgeladen.')).toBeTruthy();
    expect(auswahl()).toBeNull();
    expect(filesIn(feld())).toEqual([]);
    expect(knopf().disabled).toBe(true);
  });

  it('Teilerfolg: Hinweis, zweites Absenden sendet die angezeigten Dateien', async () => {
    const gesendet = await hochladen(
      { ok: true, warnung: '1 von 2 Dateien hochgeladen. Noch nicht versucht: b.csv.' },
      { ok: true, meldung: '1 Datei hochgeladen; bereits vorhanden: a.csv.' },
    );
    expect(await screen.findByText(/^1 von 2 Dateien hochgeladen/)).toBeTruthy();
    expect(screen.queryByText('Nicht hochgeladen.')).toBeNull();
    expect(auswahl()).not.toBeNull();
    expect(filesIn(feld())).toEqual(['a.csv', 'b.csv']);

    await absenden();
    expect(gesendet).toEqual([
      ['a.csv', 'b.csv'],
      ['a.csv', 'b.csv'],
    ]);
    expect(await screen.findByText(/^1 Datei hochgeladen/)).toBeTruthy();
    expect(auswahl()).toBeNull();
    expect(filesIn(feld())).toEqual([]);
  });

  it('Fehler: Überschrift behauptet nicht, dass nichts angekommen ist', async () => {
    await hochladen({ ok: false, error: 'Prüfen Sie, ob die Änderung übernommen wurde.' });
    expect(await screen.findByText('Hochladen nicht abgeschlossen.')).toBeTruthy();
    expect(auswahl()).not.toBeNull();
    expect(filesIn(feld())).toEqual(['a.csv', 'b.csv']);
  });
});
