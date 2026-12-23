// @vitest-environment jsdom
// Fachkatalog: FIBU-DIENST-001
//
// Berichtigung geprüfter oder abgegebener EÜR (C4): Lehnt fibu mit
// BERICHTIGUNG_NOETIG ab, fragt der Schritt die Leitung nach einer Begründung und
// wiederholt ihn mit erneuter Anmeldung. Wer nicht zur Leitung gehört, bekommt nur den
// Hinweis. Geprüft an jedem der fünf Schritte.
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ANLAGE, anlagegut, BETRIEB, MANDANT } from './anlagen-daten';

const h = vi.hoisted(() => ({
  aktionen: {
    anlageAnlegenAction: vi.fn(),
    anlageAendernAction: vi.fn(),
    anlageLoeschenAction: vi.fn(),
    anlageAbgangErfassenAction: vi.fn(),
    anlageAbgangWiderrufenAction: vi.fn(),
  },
  stepUp: vi.fn(),
}));

vi.mock('next/navigation', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/navigation')>()),
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }),
}));
vi.mock('@/components/step-up-dialog', () => ({
  withStepUp: (action: string, run: () => Promise<unknown>) => {
    h.stepUp(action);
    return run();
  },
}));
vi.mock('../_aktionen/anlagen', () => h.aktionen);
vi.mock('../_aktionen/belege', () => ({ belegeSuchenAction: vi.fn() }));

import { AnlageAktionen } from '../anlagen/anlage-dialoge';
import { AnlageAendernForm, AnlageAnlegenForm } from '../anlagen/anlage-form';

const GRUND = 'Anlagegut fehlte in der geprüften EÜR.';
const ABGELEHNT = { ok: false, error: 'allgemein', konflikt: 'BERICHTIGUNG_NOETIG' };
const FELD = 'Begründung der Berichtigung';
const mitAbgang = anlagegut({
  disposedAt: '2026-11-30',
  disposal: { kind: 'SALE', proceeds: null, residualBookValue: '900.00' },
});

const setze = (label: string, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
const formular = (leitung: boolean) => ({
  clientId: MANDANT,
  belege: null,
  heute: '2026-12-23',
  leitung,
});
const aktionen = (anlage: ReturnType<typeof anlagegut>, leitung: boolean, knopf: string) => {
  render(
    <AnlageAktionen clientId={MANDANT} anlage={anlage} heute="2026-12-23" leitung={leitung} />,
  );
  fireEvent.click(screen.getByRole('button', { name: knopf }));
};

/** Je Schritt: Ansicht öffnen und ausfüllen, Name des Absendeknopfs, Body der Action. */
const SCHRITTE = [
  {
    name: 'Anlegen',
    action: h.aktionen.anlageAnlegenAction,
    knopf: 'Anlagegut anlegen',
    oeffnen: (leitung: boolean) => {
      render(
        <AnlageAnlegenForm
          {...formular(leitung)}
          betriebe={[{ id: BETRIEB, name: 'Praxis Muster' }]}
          betrieb={BETRIEB}
        />,
      );
      setze('Inventarnummer', 'INV-1');
      setze('Bezeichnung', 'Schreibtisch Muster');
      setze('Anschaffung am', '2026-03-10');
      setze('Anschaffungskosten (EUR)', '1190,50');
      setze('Beweglich?', 'JA');
      setze('Selbständig nutzbar?', 'JA');
      setze('Abschreibungsmethode', 'LINEAR');
      setze('Nutzungsdauer in Monaten', '156');
      setze('Nachweis', 'AfA-Tabelle');
    },
  },
  {
    name: 'Ändern',
    action: h.aktionen.anlageAendernAction,
    knopf: 'Änderungen speichern',
    oeffnen: (leitung: boolean) => {
      const { lines: _plan, ...anlage } = anlagegut();
      render(<AnlageAendernForm {...formular(leitung)} anlage={anlage} />);
    },
  },
  {
    name: 'Löschen',
    action: h.aktionen.anlageLoeschenAction,
    knopf: 'Anlagegut löschen',
    oeffnen: (leitung: boolean) => {
      aktionen(anlagegut(), leitung, 'Löschen');
      setze('Begründung', 'Doppelt erfasst.');
    },
  },
  {
    name: 'Abgang',
    action: h.aktionen.anlageAbgangErfassenAction,
    knopf: 'Abgang erfassen',
    oeffnen: (leitung: boolean) => {
      aktionen(anlagegut(), leitung, 'Abgang erfassen');
      setze('Tag des Abgangs', '2026-11-30');
      setze('Art des Abgangs', 'LOSS');
      setze('Nachweis', 'Verlustmeldung');
    },
  },
  {
    name: 'Widerruf',
    action: h.aktionen.anlageAbgangWiderrufenAction,
    knopf: 'Abgang widerrufen',
    oeffnen: (leitung: boolean) => {
      aktionen(mitAbgang, leitung, 'Abgang widerrufen');
      setze('Begründung', 'Falsches Anlagegut.');
    },
  },
] as const;

/** Eingaben der Action ohne die Hülle mit der Kennung. */
const bodyVon = (action: ReturnType<typeof vi.fn>, aufruf: number) => {
  const eingabe = action.mock.calls[aufruf]![1] as { body?: Record<string, unknown> };
  return eingabe.body ?? (eingabe as Record<string, unknown>);
};

function absenden(knopf: string) {
  const dialog = screen.queryByRole('dialog');
  const bereich = dialog ? within(dialog) : screen;
  fireEvent.click(bereich.getByRole('button', { name: knopf }));
}

beforeEach(() => {
  for (const action of Object.values(h.aktionen)) {
    action.mockResolvedValue({ ok: true, anlageId: ANLAGE });
    action.mockResolvedValueOnce(ABGELEHNT);
  }
});
afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

describe.each(SCHRITTE)('$name', ({ action, knopf, oeffnen }) => {
  it('fragt die Leitung nach der Begründung und wiederholt mit erneuter Anmeldung', async () => {
    oeffnen(true);
    expect(screen.queryByLabelText(FELD)).toBeNull();
    absenden(knopf);
    const feld = (await screen.findByLabelText(FELD)) as HTMLTextAreaElement;
    expect(bodyVon(action, 0)).not.toHaveProperty('correctionReason');
    // Der erste Versuch geht ohne erneute Anmeldung: Ob eine nötig ist, weiß erst fibu.
    expect(h.stepUp).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(feld);
    expect([feld.minLength, feld.maxLength]).toEqual([20, 2000]);
    expect(screen.getByRole('alert').textContent).toContain('schon geprüft oder abgegeben');

    fireEvent.change(feld, { target: { value: ` ${GRUND} ` } });
    absenden(knopf);
    await waitFor(() => expect(action).toHaveBeenCalledTimes(2));
    expect(bodyVon(action, 1)).toEqual({ ...bodyVon(action, 0), correctionReason: GRUND });
    expect(h.stepUp.mock.calls).toEqual([['FIBU_PERIOD_CORRECTION']]);
    await waitFor(() => expect(screen.queryByLabelText(FELD)).toBeNull());
  });

  it('verweist ohne Leitung auf die Leitung und bietet kein Feld an', async () => {
    oeffnen(false);
    absenden(knopf);
    expect((await screen.findByRole('alert')).textContent).toContain(
      'Das kann nur die Leitung der Kanzlei',
    );
    expect(screen.queryByLabelText(FELD)).toBeNull();
    expect(h.stepUp).not.toHaveBeenCalled();
  });
});

it('wiederholt ohne Begründung, wenn geänderte Angaben das geprüfte Jahr nicht mehr betreffen', async () => {
  const { oeffnen, knopf, action } = SCHRITTE[3];
  oeffnen(true);
  absenden(knopf);
  await screen.findByLabelText(FELD);
  setze('Tag des Abgangs', '2026-12-01');
  absenden(knopf);
  await waitFor(() => expect(action).toHaveBeenCalledTimes(2));
  expect(bodyVon(action, 1)).not.toHaveProperty('correctionReason');
  expect(h.stepUp).not.toHaveBeenCalled();
});
