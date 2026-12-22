// @vitest-environment jsdom
// Anlagen einer Kontrollaufgabe im Portal: Anzeige nach dem Hochladen.
// Vollprüfung 2026-12-21 (M75): Ein Teilerfolg erschien als „Nicht hochgeladen.“
// Schutzregeln:
//   - Teilerfolg: Hinweis statt Fehler; die Auswahl bleibt stehen, damit ein
//     zweites Absenden die übrigen Dateien sendet (Vorhandenes überspringt die
//     Aktion nach SHA-256);
//   - ein offener Ausgang steht nie unter „Nicht hochgeladen.“.
// Fachkatalog: TCMS-NACHWEIS-001, TCMS-DIENST-001
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { TcmsAktionsErgebnis } from '../../ergebnis';
import { AnlagenUpload } from '../anlagen-upload';

function hochladen(antwort: TcmsAktionsErgebnis) {
  const aktion = vi.fn(async () => antwort);
  const { container } = render(
    <AnlagenUpload
      aktion={aktion}
      maxDateien={5}
      maxBytes={10_000_000}
      maxGesamt={25_000_000}
      accept=".csv"
      hinweis="Bis zu 5 Dateien"
    />,
  );
  fireEvent.change(screen.getByLabelText('Dateien auswählen'), {
    target: { files: [new File(['a'], 'a.csv'), new File(['b'], 'b.csv')] },
  });
  fireEvent.submit(container.querySelector('form')!);
}

const auswahl = () => screen.queryByText(/a\.csv \(.*b\.csv \(/);

describe('AnlagenUpload', () => {
  it('Erfolg: Meldung, Auswahl geleert', async () => {
    hochladen({ ok: true, meldung: '2 Dateien hochgeladen.' });
    expect(await screen.findByText('2 Dateien hochgeladen.')).toBeTruthy();
    expect(auswahl()).toBeNull();
  });

  it('Teilerfolg: Hinweis, Auswahl bleibt für die übrigen Dateien', async () => {
    hochladen({ ok: true, warnung: '1 von 2 Dateien hochgeladen. Noch nicht versucht: b.csv.' });
    expect(await screen.findByText(/^1 von 2 Dateien hochgeladen/)).toBeTruthy();
    expect(auswahl()).not.toBeNull();
    expect(screen.queryByText('Nicht hochgeladen.')).toBeNull();
  });

  it('Fehler: Überschrift behauptet nicht, dass nichts angekommen ist', async () => {
    hochladen({ ok: false, error: 'Prüfen Sie, ob die Änderung übernommen wurde.' });
    expect(await screen.findByText('Hochladen nicht abgeschlossen.')).toBeTruthy();
    expect(auswahl()).not.toBeNull();
  });
});
