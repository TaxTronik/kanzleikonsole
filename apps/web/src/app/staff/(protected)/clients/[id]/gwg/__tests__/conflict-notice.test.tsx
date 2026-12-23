// @vitest-environment jsdom
// Fachkatalog: GWG-BENEFICIAL-OWNERS-001, GWG-IDENTIFICATION-EVIDENCE-001
// Lädt ein Formular nach einer Abweisung wegen fremder Änderung den neuen Stand, kann
// dieser das Formular selbst entfernen. Die Meldung muss dann woanders stehen bleiben.
import { act, fireEvent, screen } from '@testing-library/react';
import { startTransition, StrictMode, useRef, useState } from 'react';
import { beforeEach, expect, it, vi } from 'vitest';
import type { ActionResult } from '@/server/actions/types';

const router = { refresh: vi.fn() };
vi.mock('next/navigation', async (original) => ({
  ...(await original<typeof import('next/navigation')>()),
  useRouter: () => router,
}));

import { GwgConflictNotice, GwgConflictSubject, useGwgActionForm } from '../conflict-notice';
import { GwgDecisionForms } from '../decision-forms';
import { GwgEditStateProvider } from '../edit-state-context';
import { InviteSection } from '../invite-section';
import { RiskAssessmentForm } from '../risk-assessment-form';
import { StartCheckCycleForm } from '../start-check-cycle-form';
import { renderGwg as render } from './gwg-seite';

const h = vi.hoisted(() => ({
  startCycle: vi.fn(),
  sendInvite: vi.fn(),
  risk: vi.fn(),
  submit: vi.fn(),
  verify: vi.fn(),
  reject: vi.fn(),
}));
vi.mock('../actions', () => ({
  startNewCheckCycleAction: h.startCycle,
  saveRiskAnswersAction: h.risk,
  submitCheckForReviewAction: h.submit,
  verifyCheckAction: h.verify,
  rejectCheckAction: h.reject,
}));
vi.mock('@/server/auth/staff', () => ({ staffAuth: async () => null }));
vi.mock('../invite-actions', () => ({ sendInviteAction: h.sendInvite }));
vi.mock('@/components/ui/modal', () => ({ confirmDialog: async () => true }));

const KONFLIKT = { ok: false, errorCode: 'CONFLICT', error: 'Anderswo geändert.' } as const;
const speichern = vi.fn<() => Promise<ActionResult>>();
const OPTIONEN = [0, 1, 2].map((value) => ({ value, label: `Stufe ${value}` }));

function Formular({ gesperrt = false }: { gesperrt?: boolean }) {
  const { state, formProps } = useGwgActionForm(speichern, { active: !gesperrt });
  return (
    <form {...formProps}>
      <button>Speichern</button>
      {!gesperrt && state?.error && <p>Am Formular: {state.error}</p>}
    </form>
  );
}
function Klappbar() {
  const [offen, setOffen] = useState(true);
  return (
    <>
      <button onClick={() => setOffen(!offen)}>Umschalten</button>
      {offen && <Formular />}
    </>
  );
}

/** Ein Aufruf je Seitenstand: `page` ist dann ein neues Objekt. */
const seite = (inhalt: React.ReactNode) => (
  <StrictMode>
    <GwgConflictNotice page={{}}>
      <GwgConflictSubject name="Anna Muster">{inhalt}</GwgConflictSubject>
    </GwgConflictNotice>
  </StrictMode>
);
const senden = () => act(async () => void fireEvent.click(screen.getByText('Speichern')));
const hinweis = () => screen.queryByRole('alert')?.textContent;

beforeEach(() => {
  vi.clearAllMocks();
  speichern.mockResolvedValue(KONFLIKT);
});

it('zeigt die Meldung mit der Person, wenn der neue Stand das Formular entfernt', async () => {
  const { rerender } = render(seite(<Formular />));
  await senden();
  expect(router.refresh).toHaveBeenCalledOnce();
  expect(screen.getByText('Am Formular: Anderswo geändert.')).toBeTruthy();
  expect(hinweis()).toBeUndefined();

  await act(async () => rerender(seite(<p>Person nicht mehr erfasst</p>)));
  expect(hinweis()).toBe('Anna Muster: Anderswo geändert.');
  await act(async () => rerender(seite(<p>Person nicht mehr erfasst</p>)));
  expect(hinweis()).toBe('Anna Muster: Anderswo geändert.');
  fireEvent.click(screen.getByRole('button', { name: 'Meldung schließen' }));
  expect(hinweis()).toBeUndefined();
});

it('hält sie für gesehen, wenn das Formular den nachgeladenen Stand überdauert', async () => {
  const { rerender } = render(seite(<Formular />));
  await senden();
  await act(async () => rerender(seite(<Formular />)));
  expect(hinweis()).toBeUndefined();
  // Ein späterer Abschluss der Prüfung holt sie nicht wieder hervor.
  await act(async () => rerender(seite(<Formular gesperrt />)));
  await act(async () => rerender(seite(null)));
  expect(hinweis()).toBeUndefined();
});

it('zeigt sie über der Seite, wenn der neue Stand den Bereich des Formulars zuklappt', async () => {
  const bereich = (offen: boolean) => (
    <details open={offen}>
      <summary>Ausweis</summary>
      <Formular />
    </details>
  );
  const { rerender } = render(seite(bereich(true)));
  await senden();
  expect(hinweis()).toBeUndefined();
  await act(async () => rerender(seite(bereich(false))));
  expect(hinweis()).toBe('Anna Muster: Anderswo geändert.');
});

// Der Strict Mode ruft Zustandsfunktionen doppelt auf. Die zweite sah die schon geleerte
// Liste, oder die Meldung kam mit dem nächsten Stand wieder.
it('holt eine geschlossene oder erledigte Meldung mit einem weiteren Stand nicht zurück', async () => {
  const bereich = (offen: boolean) => (
    <details open={offen}>
      <summary>Ausweis</summary>
      <Formular />
    </details>
  );
  const { rerender } = render(seite(bereich(true)));
  const neuerStand = (offen: boolean) => act(async () => rerender(seite(bereich(offen))));
  await senden();
  await neuerStand(false);
  fireEvent.click(screen.getByRole('button', { name: 'Meldung schließen' }));
  expect(hinweis()).toBeUndefined();
  await neuerStand(true);
  await neuerStand(false);
  expect(hinweis()).toBeUndefined();

  await neuerStand(true);
  await senden();
  await neuerStand(false);
  expect(hinweis()).toBe('Anna Muster: Anderswo geändert.');
  // Erneutes Senden nimmt sie zurück, auch wenn danach noch ein Stand eintrifft.
  await neuerStand(true);
  speichern.mockResolvedValue({ ok: true });
  await senden();
  expect(hinweis()).toBeUndefined();
  await neuerStand(false);
  expect(hinweis()).toBeUndefined();
});

it('zeigt sie auch, wenn die Meldung am Bereich steht und das gesendete Formular verschwand', async () => {
  // Wie der Ausweis: Das Formular „Als geprüft markieren“ steht nur bei offenen Angaben.
  function Karte({ offen, bestaetigt }: { offen: boolean; bestaetigt: boolean }) {
    const karte = useRef<HTMLDetailsElement>(null);
    const { state, formProps } = useGwgActionForm(speichern, { element: karte });
    return (
      <details ref={karte} open={offen}>
        <summary>Ausweis</summary>
        {!bestaetigt && (
          <form {...formProps}>
            <button>Speichern</button>
          </form>
        )}
        {state?.error && <p>{state.error}</p>}
      </details>
    );
  }
  const { rerender } = render(seite(<Karte offen bestaetigt={false} />));
  await senden();
  await act(async () => rerender(seite(<Karte offen={false} bestaetigt />)));
  expect(hinweis()).toBe('Anna Muster: Anderswo geändert.');
});

it('zeigt die Meldungen mehrerer Formulare und nimmt nur die eigene zurück', async () => {
  speichern
    .mockResolvedValueOnce(KONFLIKT)
    .mockResolvedValueOnce({ ...KONFLIKT, error: 'Ausweis geändert.' });
  const drei = (gesperrt: boolean) => (
    <>
      <Formular gesperrt={gesperrt} />
      <Formular gesperrt={gesperrt} />
      <Formular />
    </>
  );
  const { rerender } = render(seite(drei(false)));
  const senden = (nummer: number) =>
    act(async () => void fireEvent.click(screen.getAllByText('Speichern')[nummer]!));
  await senden(0);
  await senden(1);
  await act(async () => rerender(seite(drei(true))));
  const hinweise = () => screen.queryAllByRole('alert').map((entry) => entry.textContent);
  const beide = ['Anna Muster: Anderswo geändert.', 'Anna Muster: Ausweis geändert.'];
  expect(hinweise()).toEqual(beide);
  speichern.mockResolvedValue({ ok: true });
  await senden(2);
  expect(hinweise()).toEqual(beide);
  fireEvent.click(screen.getAllByRole('button', { name: 'Meldung schließen' })[0]!);
  expect(hinweise()).toEqual([beide[1]]);
});

it('zeigt sie auch, wenn das Formular mit dem Abschluss der Prüfung nur gesperrt wird', async () => {
  const { rerender } = render(seite(<Formular />));
  await senden();
  await act(async () => rerender(seite(<Formular gesperrt />)));
  expect(screen.queryByText(/^Am Formular/)).toBeNull();
  expect(hinweis()).toBe('Anna Muster: Anderswo geändert.');
});

it('schweigt, wenn die Person das Formular selbst schließt oder erneut speichert', async () => {
  const { rerender } = render(seite(<Klappbar />));
  await senden();
  await act(async () => void fireEvent.click(screen.getByText('Umschalten')));
  await act(async () => rerender(seite(<Klappbar />)));
  expect(hinweis()).toBeUndefined();

  fireEvent.click(screen.getByText('Umschalten'));
  await senden();
  speichern.mockResolvedValue({ ok: true });
  await senden();
  await act(async () => rerender(seite(null)));
  expect(hinweis()).toBeUndefined();
});

it('meldet eine Abweisung, die erst nach dem Verschwinden des Formulars eintrifft', async () => {
  let antworten!: (result: ActionResult) => void;
  speichern.mockReturnValue(new Promise((resolve) => (antworten = resolve)));
  const { rerender } = render(seite(<Formular />));
  await senden();
  await act(async () => rerender(seite(null)));
  expect(hinweis()).toBeUndefined();
  await act(async () => antworten(KONFLIKT));
  expect(hinweis()).toBe('Anna Muster: Anderswo geändert.');
});

it('lädt bei anderen Fehlern nichts nach', async () => {
  speichern.mockResolvedValue({ ok: false, error: 'Bitte Pflichtfelder ausfüllen.' });
  const { rerender } = render(seite(<Formular />));
  await senden();
  expect(screen.getByText('Am Formular: Bitte Pflichtfelder ausfüllen.')).toBeTruthy();
  expect(router.refresh).not.toHaveBeenCalled();
  await act(async () => rerender(seite(null)));
  expect(hinweis()).toBeUndefined();
});

it('wertet einen Stand von vor der Abweisung nicht als nachgeladen', async () => {
  let nachladen!: () => void;
  router.refresh.mockImplementationOnce(() => {
    // Wie in Next bleibt die Transition offen, bis der neue Stand da ist.
    startTransition(async () => {
      await new Promise<void>((resolve) => (nachladen = resolve));
    });
  });
  const { rerender } = render(seite(<Formular />));
  await senden();
  // Der automatische Abgleich war schon unterwegs und zeigt das Formular noch.
  await act(async () => rerender(seite(<Formular />)));
  await act(async () => {
    nachladen();
    rerender(seite(null));
  });
  expect(hinweis()).toBe('Anna Muster: Anderswo geändert.');
});

// Fachkatalog: GWG-RISK-REVIEW-001, GWG-ACTIVATION-GATE-001
it('zeigt nach dem Übernehmen und der Entscheidung keine alte Abweisung mehr', async () => {
  const klick = (name: string | RegExp) =>
    act(async () => void fireEvent.click(screen.getByRole('button', { name })));
  const pruefung = (status: 'DRAFT' | 'IN_REVIEW' | 'VERIFIED', stand: number) =>
    seite(
      <GwgEditStateProvider initialStatus={status}>
        <RiskAssessmentForm
          checkId="check-1"
          clientId="m"
          factors={[{ key: 'land', label: 'Land', options: OPTIONEN }]}
          currentAnswers={{ land: stand }}
          currentScore={stand}
          currentLevel="LOW"
          currentRevision={`r${stand}`}
          disabled={status === 'VERIFIED'}
        />
        {status !== 'VERIFIED' && (
          <GwgDecisionForms
            checkId="check-1"
            clientId="m"
            status={status}
            reviewSubmittedAt={null}
            canVerify
            reviewSnapshotHash="hash"
          />
        )}
      </GwgEditStateProvider>,
    );
  h.risk.mockResolvedValue(KONFLIKT);
  const { rerender } = render(pruefung('DRAFT', 0));
  fireEvent.change(screen.getByLabelText('Land'), { target: { value: '2' } });
  await klick('Bewertung aktualisieren');
  expect(screen.getByText('Anderswo geändert.')).toBeTruthy();
  await act(async () => rerender(pruefung('DRAFT', 1)));
  await klick('Gespeicherten Stand übernehmen');
  expect(screen.queryByText('Anderswo geändert.')).toBeNull();

  h.submit.mockResolvedValue({ ok: true });
  await klick('Zur Freigabe einreichen');
  await act(async () => rerender(pruefung('IN_REVIEW', 1)));
  // Die Abweisung einer Entscheidung ersetzt die nächste Entscheidung.
  h.verify.mockResolvedValue({ ...KONFLIKT, error: 'Prüfstand veraltet.' });
  fireEvent.click(screen.getByRole('checkbox'));
  await klick(/^Verifizieren/);
  expect(screen.getAllByText('Prüfstand veraltet.')).toHaveLength(1);
  h.reject.mockResolvedValue({ ok: true });
  fireEvent.change(screen.getByLabelText('Ablehnungsgrund'), { target: { value: 'Unklar' } });
  await klick('Ablehnen');
  await act(async () => rerender(pruefung('VERIFIED', 1)));
  expect(screen.queryByText(/geändert\.|veraltet/)).toBeNull();
});

// Fachkatalog: GWG-SELF-ONBOARDING-001
it('lädt nach einer abgewiesenen Einladung nach und nennt danach beide Gründe', async () => {
  const grund = 'Die GwG-Prüfung wurde inzwischen zur Freigabe eingereicht.';
  h.sendInvite.mockResolvedValue({ ok: false, errorCode: 'CONFLICT', error: grund });
  const einladung = (disabledReason?: string) =>
    seite(
      <InviteSection
        clientId="m"
        clientName="Muster GmbH"
        gwgCheckId={disabledReason ? undefined : 'check-1'}
        disabledReason={disabledReason}
        contacts={[{ fullName: 'Anna Muster', email: 'a@example.test' }]}
        latestInviteId={null}
        invites={[]}
      />,
    );
  const { rerender } = render(einladung());
  fireEvent.click(screen.getByRole('button', { name: '+ Einladung senden' }));
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: 'Einladung versenden' }));
  });
  expect(router.refresh).toHaveBeenCalledOnce();
  await act(async () => rerender(einladung('Die Prüfung ist bereits eingereicht.')));
  expect(screen.getByText(grund)).toBeTruthy();
  expect(screen.getByText('Die Prüfung ist bereits eingereicht.')).toBeTruthy();
});

// Fachkatalog: GWG-SELF-ONBOARDING-001
it('behält den Hinweis auf eine nicht versandte Einladung über den Start des Zyklus hinaus', async () => {
  h.startCycle.mockResolvedValue({ ok: true, checkId: 'check-2' });
  h.sendInvite.mockResolvedValue({ ok: false, error: 'Kein Mailserver.' });
  const kontakte = [{ fullName: 'Anna Muster', email: 'a@example.test' }];
  const { rerender } = render(
    seite(
      <StartCheckCycleForm clientId="m" checkId="check-1" status="VERIFIED" contacts={kontakte} />,
    ),
  );
  fireEvent.click(screen.getByRole('checkbox'));
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: /Prüfung neu starten/ }));
  });
  expect(router.refresh).toHaveBeenCalledOnce();
  // Im neuen Entwurf gibt es das Startformular nicht mehr.
  await act(async () => rerender(seite(null)));
  expect(hinweis()).toMatch(/Der Prüfzyklus wurde gestartet\..*Kein Mailserver\./);
});
