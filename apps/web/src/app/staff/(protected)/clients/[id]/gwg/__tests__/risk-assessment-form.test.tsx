// @vitest-environment jsdom
// Fachkatalog: GWG-RISK-REVIEW-001, GWG-REVERIFICATION-VALIDITY-001, GWG-REPRESENTATIVE-AUTHORITY-001
// Antworten und erwartete Revision der Risikobewertung gehören zusammen: Ein
// neuer Prüfzyklus beginnt leer, eine fremde Bewertung wird übernommen oder als
// Konflikt gezeigt, aber nie mit den alten Antworten überschrieben.
import { act, fireEvent, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({ save: vi.fn() }));
const router = { refresh: vi.fn() };
vi.mock('next/navigation', async (original) => ({
  ...(await original<typeof import('next/navigation')>()),
  useRouter: () => router,
}));
vi.mock('../actions', () => ({
  saveRiskAnswersAction: h.save,
  submitCheckForReviewAction: vi.fn(),
  verifyCheckAction: vi.fn(),
  rejectCheckAction: vi.fn(),
}));

import { DEFAULT_FACTORS } from '@/server/gwg/risk-score';
import { gwgRiskRevision } from '@/server/gwg/revisions';
import { GwgAssessment } from '../gwg-page-assessment';
import type { GwgPageModel } from '../gwg-page-model';
import { GwgEditStateProvider, useGwgEditState } from '../edit-state-context';
import { renderGwg as render } from './gwg-seite';

type Antworten = Record<string, number>;
const ALLE_NULL: Antworten = Object.fromEntries(DEFAULT_FACTORS.map((factor) => [factor.key, 0]));
const PEP = 'Politisch exponierte Person (PEP) im Mandantenkreis';
const BARGELD = 'Bargeld-Intensität';

interface Stand {
  id?: string;
  status?: 'DRAFT' | 'IN_REVIEW' | 'VERIFIED';
  riskAnswers: Antworten | null;
  riskScore?: number | null;
  representatives?: Array<{ fullName: string; isPep: boolean | null }>;
}

function pruefung(stand: Stand) {
  const bewertet = stand.riskAnswers !== null;
  return {
    id: 'check-1',
    status: 'DRAFT' as const,
    reviewSubmittedAt: null,
    riskScore: bewertet ? 0 : null,
    riskLevel: bewertet ? ('LOW' as const) : null,
    beneficialOwners: [],
    idDocuments: [],
    ...stand,
    representatives: (stand.representatives ?? []).map((entry, position) => ({
      id: `vertretung-${position}`,
      position,
      birthDate: null,
      ...entry,
    })),
  };
}

function seite(stand: Stand) {
  // Nur die Angaben, die der Abschnitt für Bewertung und Entscheidung liest.
  const model = {
    client: { id: 'client-1' },
    check: pruefung(stand),
    destroyed: false,
    gwgSteps: Array.from({ length: 4 }, () => ({ state: 'active' })),
  } as unknown as GwgPageModel;
  return (
    <GwgEditStateProvider initialStatus={stand.status ?? 'DRAFT'}>
      <AndereKarte />
      <GwgAssessment model={model} canVerify />
    </GwgEditStateProvider>
  );
}

/** Steht für eine Personen- oder Rechtsträgerkarte, die die Bewertung zurücksetzt. */
function AndereKarte() {
  const { markRiskInvalidated } = useGwgEditState();
  return (
    <button type="button" onClick={markRiskInvalidated}>
      Person ändern
    </button>
  );
}

const feld = (label: string) => screen.getByLabelText<HTMLSelectElement>(label);
const speichern = () =>
  screen.getByRole<HTMLButtonElement>('button', { name: /^Bewertung (speichern|aktualisieren)$/ });
const waehle = (label: string, value: number) =>
  fireEvent.change(feld(label), { target: { value: String(value) } });
const revision = (stand: Stand) => gwgRiskRevision(pruefung(stand));

async function klickSpeichern() {
  await act(async () => {
    fireEvent.click(speichern());
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  h.save.mockResolvedValue({ ok: true, revision: 'eigene-revision', reviewReset: false });
});

describe('Risikobewertung bei neuem Prüfzyklus', () => {
  it('beginnt ohne die Antworten des vorigen Zyklus', async () => {
    const { rerender } = render(seite({ id: 'check-1', riskAnswers: ALLE_NULL }));
    expect(feld(PEP).value).toBe('0');

    rerender(seite({ id: 'check-2', riskAnswers: null }));

    for (const factor of DEFAULT_FACTORS) expect(feld(factor.label).value).toBe('');
    expect(speichern().disabled).toBe(true);
    await klickSpeichern();
    expect(h.save).not.toHaveBeenCalled();
  });
});

describe('Risikobewertung bei fremder Änderung', () => {
  const alt: Stand = { riskAnswers: ALLE_NULL };
  const fremd: Stand = { riskAnswers: { ...ALLE_NULL, pep: 3 }, riskScore: 15 };

  it('übernimmt ohne eigene Eingabe Antworten und Revision gemeinsam', async () => {
    const { rerender } = render(seite(alt));
    rerender(seite(fremd));

    expect(feld(PEP).value).toBe('3');
    expect(screen.queryByRole('alert')).toBeNull();
    await klickSpeichern();
    expect(h.save).toHaveBeenCalledWith(
      expect.objectContaining({
        answers: { ...ALLE_NULL, pep: 3 },
        expectedRevision: revision(fremd),
      }),
    );
  });

  it('meldet bei eigener Eingabe einen Konflikt und speichert nicht über den fremden Stand', async () => {
    const { rerender } = render(seite(alt));
    waehle(BARGELD, 2);
    rerender(seite(fremd));

    expect(screen.getByRole('alert').textContent).toContain('wurde inzwischen geändert');
    expect(feld(BARGELD).value).toBe('2');
    expect(feld(PEP).value).toBe('0');
    expect(speichern().disabled).toBe(true);
    await klickSpeichern();
    expect(h.save).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Gespeicherten Stand übernehmen' }));
    expect(feld(PEP).value).toBe('3');
    expect(feld(BARGELD).value).toBe('0');
    expect(screen.queryByRole('alert')).toBeNull();
    await klickSpeichern();
    expect(h.save.mock.calls[0]![0]).toMatchObject({ expectedRevision: revision(fremd) });
  });

  it('meldet keinen Konflikt, wenn der fremde Stand der eigenen Auswahl entspricht', () => {
    const { rerender } = render(seite(alt));
    waehle(PEP, 3);
    rerender(seite(fremd));
    expect(screen.queryByRole('alert')).toBeNull();
    expect(speichern().disabled).toBe(false);
  });

  it('behandelt den eigenen gespeicherten Stand nicht als fremde Änderung', async () => {
    const eigen: Stand = { riskAnswers: { ...ALLE_NULL, cash_intensity: 2 }, riskScore: 6 };
    h.save.mockResolvedValue({ ok: true, revision: revision(eigen), reviewReset: false });
    const { rerender } = render(seite(alt));
    waehle(BARGELD, 2);
    await klickSpeichern();
    waehle(BARGELD, 3);
    rerender(seite(eigen));

    expect(feld(BARGELD).value).toBe('3');
    expect(screen.queryByRole('alert')).toBeNull();
    await klickSpeichern();
    expect(h.save.mock.calls[1]![0]).toMatchObject({ expectedRevision: revision(eigen) });
  });

  it('behält die Auswahl, wenn eine Personenänderung die Bewertung zurücksetzt', async () => {
    const { rerender } = render(seite(alt));
    waehle(BARGELD, 1);
    fireEvent.click(screen.getByRole('button', { name: 'Person ändern' }));
    rerender(seite({ riskAnswers: null }));

    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.getByText(/Risikobewertung zurückgesetzt/)).toBeTruthy();
    expect(feld(BARGELD).value).toBe('1');
    await klickSpeichern();
    expect(h.save).toHaveBeenCalledWith(
      expect.objectContaining({
        answers: { ...ALLE_NULL, cash_intensity: 1 },
        expectedRevision: revision({ riskAnswers: null }),
      }),
    );
  });

  it('meldet keine Rücknahme, wenn noch keine Bewertung gespeichert war', () => {
    render(seite({ riskAnswers: null }));
    fireEvent.click(screen.getByRole('button', { name: 'Person ändern' }));
    expect(screen.queryByText(/Risikobewertung zurückgesetzt/)).toBeNull();
  });

  const leer = (): Stand => ({ riskAnswers: null });
  const alleWaehlen = () => {
    for (const factor of DEFAULT_FACTORS) waehle(factor.label, 0);
  };

  it.each([
    ['nach einer eigenen Personenänderung', true],
    ['nach der Rücknahme in einer anderen Sitzung', false],
  ])(
    'löst den Konflikt mit einer zurückgesetzten fremden Bewertung (%s)',
    async (_fall, eigene) => {
      const { rerender } = render(seite(leer()));
      alleWaehlen();
      waehle(BARGELD, 2);
      rerender(seite(fremd));
      expect(screen.getByRole('alert').textContent).toContain('wurde inzwischen geändert');

      if (eigene) fireEvent.click(screen.getByRole('button', { name: 'Person ändern' }));
      rerender(seite(leer()));
      expect(screen.queryByRole('alert')).toBeNull();
      expect(feld(BARGELD).value).toBe('2');
      await klickSpeichern();
      expect(h.save.mock.calls[0]![0]).toMatchObject({
        answers: { ...ALLE_NULL, cash_intensity: 2 },
        expectedRevision: revision(leer()),
      });
    },
  );

  it('zeigt die Rücknahme der eigenen Bewertung statt der Erfolgsmeldung', async () => {
    h.save.mockResolvedValue({ ok: true, revision: revision(alt), reviewReset: false });
    const { rerender } = render(seite(leer()));
    alleWaehlen();
    await klickSpeichern();
    expect(screen.getByText('Risikobewertung gespeichert.')).toBeTruthy();
    // Ein vor dem Speichern angeforderter Stand kann noch eintreffen; danach gilt der neue.
    expect(router.refresh).toHaveBeenCalledTimes(1);

    rerender(seite(leer()));
    expect(screen.queryByText('Risikobewertung gespeichert.')).toBeNull();
    expect(screen.getByText(/Risikobewertung zurückgesetzt/)).toBeTruthy();
    await klickSpeichern();
    expect(h.save.mock.calls[1]![0]).toMatchObject({ expectedRevision: revision(leer()) });

    rerender(seite({ riskAnswers: { ...ALLE_NULL } }));
    expect(screen.queryByText(/Risikobewertung zurückgesetzt/)).toBeNull();
    expect(screen.getByText('Risikobewertung gespeichert.')).toBeTruthy();
    waehle(BARGELD, 1);
    expect(screen.queryByText('Risikobewertung gespeichert.')).toBeNull();
  });

  it('lädt nach einer Abweisung den fremden Stand nach und lässt ihn übernehmen', async () => {
    h.save.mockResolvedValue({
      ok: false,
      error: 'Zwischenzeitlich geändert.',
      errorCode: 'CONFLICT',
    });
    const { rerender } = render(seite(alt));
    waehle(BARGELD, 2);
    await klickSpeichern();
    expect(screen.getByText('Zwischenzeitlich geändert.')).toBeTruthy();
    expect(router.refresh).toHaveBeenCalledTimes(1);
    rerender(seite(fremd));
    fireEvent.click(screen.getByRole('button', { name: 'Gespeicherten Stand übernehmen' }));
    expect(feld(PEP).value).toBe('3');
    expect(screen.queryByText('Zwischenzeitlich geändert.')).toBeNull();
  });

  it('zeigt nach dem Abschluss der Prüfung nur die gespeicherte Bewertung', () => {
    const { rerender } = render(seite(alt));
    waehle(BARGELD, 2);
    rerender(seite({ ...fremd, status: 'VERIFIED' }));
    expect([feld(BARGELD).value, feld(PEP).value]).toEqual(['0', '3']);
    expect(feld(PEP).disabled).toBe(true);
    expect(screen.getByText('Score:').textContent).toContain('15');
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.queryByRole('button', { name: /^Bewertung/ })).toBeNull();
  });
});

describe('Vertretung mit PEP-Angabe', () => {
  const vertretung = [
    { fullName: 'Anna Muster', isPep: true },
    { fullName: 'Max Beispiel', isPep: false },
  ];
  const HINWEIS = 'PEP-Angabe nicht in der Risikobewertung berücksichtigt';

  it('weist vor der Freigabe hin, wenn der PEP-Faktor 0 ist, und sperrt nicht', () => {
    render(seite({ status: 'IN_REVIEW', riskAnswers: ALLE_NULL, representatives: vertretung }));
    const hinweis = screen.getByRole('alert');
    expect(hinweis.textContent).toContain(HINWEIS);
    expect(hinweis.textContent).toContain('Anna Muster');
    expect(hinweis.textContent).not.toContain('Max Beispiel');
    expect(
      screen.getByRole<HTMLButtonElement>('button', { name: 'Verifizieren und Mandant aktivieren' })
        .disabled,
    ).toBe(false);
  });

  it('weist schon bei der Auswahl hin und verschwindet mit einer PEP-Bewertung', () => {
    render(seite({ riskAnswers: ALLE_NULL, representatives: vertretung }));
    expect(screen.getByText(/Als PEP angegeben: Anna Muster/)).toBeTruthy();
    waehle(PEP, 3);
    expect(screen.queryByText(/Als PEP angegeben/)).toBeNull();
  });

  it.each([
    ['PEP-Faktor 3', { ...ALLE_NULL, pep: 3 }, vertretung],
    ['keine PEP-Angabe', ALLE_NULL, [{ fullName: 'Max Beispiel', isPep: false }]],
    ['PEP-Status offen', ALLE_NULL, [{ fullName: 'Max Beispiel', isPep: null }]],
  ])('zeigt bei „%s“ keinen Hinweis', (_fall, riskAnswers, representatives) => {
    render(seite({ status: 'IN_REVIEW', riskAnswers, representatives }));
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.queryByText(/Als PEP angegeben/)).toBeNull();
  });
});
