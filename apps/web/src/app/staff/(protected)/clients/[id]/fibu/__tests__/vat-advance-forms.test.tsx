// @vitest-environment jsdom
// Fachkatalog: FIBU-USTVA-001
// Fachkatalog: FIBU-ELSTER-USTVA-001
// Fachkatalog: ELSTER-PRIVACY-NOTICE-001
//
// Formulare der Voranmeldung (steuern/_components/vat-advance-forms.tsx) mit
// gemockten Server-Actions: Vorbelegung des Zeitraums vor der ersten Eingabe,
// Übermittlungsknopf immer gesperrt, lokale Prüfung nur mit erneuter
// Anmeldung FIBU_ELSTER_SUBMIT und nur `{ abgabeId, mode: 'VALIDATE' }`,
// Datenschutzhinweis vor der ersten Prüfung, Nachholen der Rückmeldung.
import { act, fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  stepUp: [] as string[],
  anfordern: vi.fn(),
  pruefvermerk: vi.fn(),
  elster: vi.fn(),
  nachholen: vi.fn(),
  kenntnisnahme: vi.fn(),
}));

vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: () => undefined }) }));
vi.mock('@/components/step-up-dialog', () => ({
  withStepUp: (action: string, run: () => Promise<unknown>) => {
    h.stepUp.push(action);
    return run();
  },
}));
vi.mock('../_aktionen/auswertungen', () => ({ abgabeAnfordernAction: h.anfordern }));
vi.mock('../_aktionen/abgaben', () => ({
  pruefvermerkSetzenAction: h.pruefvermerk,
  elsterUebermittelnAction: h.elster,
  elsterRueckmeldungNachholenAction: h.nachholen,
}));
vi.mock('@/server/elster/privacy-actions', () => ({
  acknowledgeElsterPrivacyNoticeAction: h.kenntnisnahme,
}));

import {
  ElsterRueckmeldungNachholen,
  VatAdvanceRequestForm,
  VatReturnPanel,
} from '../steuern/_components/vat-advance-forms';
import { VatAdvanceTable, type Voranmeldungen } from '../steuern/_components/vat-advance-table';
import type { ElsterState } from '../steuern/_components/vat-return-state';
import { vorgabeZeitraum, zeitraumOptionen } from '../steuern/_components/vorgaben';

const MANDANT = '33333333-3333-4333-8333-333333333333';
const ABGABE = '44444444-4444-4444-8444-444444444444';
const ELSTER: ElsterState = {
  configured: true,
  notice: { text: 'Wortlaut des Hinweises', sha256: 'b'.repeat(64) },
  problem: null,
  acknowledgedAt: '2026-12-16T10:00:00.000Z',
};
const GEPRUEFT = {
  id: ABGABE,
  returnType: 'VAT_ADVANCE' as const,
  period: '2026-11',
  status: 'REVIEWED',
  latestRevision: true,
  transmittable: true,
  outdated: false,
  periodEnded: true,
};

beforeEach(() => {
  vi.clearAllMocks();
  h.stepUp.length = 0;
});

describe('Entwurf anfordern', () => {
  it('belegt den letzten abgelaufenen Zeitraum vor und fordert ihn an', async () => {
    const zeilen = [
      { returnType: 'VAT_ADVANCE' as const, period: '2026-10', ended: true },
      { returnType: 'VAT_ADVANCE' as const, period: '2026-11', ended: true },
      { returnType: 'VAT_ADVANCE' as const, period: '2026-12', ended: false },
    ];
    h.anfordern.mockResolvedValue({ ok: true, auftragId: ABGABE });
    render(
      <VatAdvanceRequestForm
        clientId={MANDANT}
        options={zeitraumOptionen(zeilen)}
        defaultValue={vorgabeZeitraum(zeilen)}
      />,
    );
    const auswahl = screen.getByLabelText('Zeitraum') as HTMLSelectElement;
    // Vorbelegung vor der ersten Eingabe.
    expect(auswahl.value).toBe('VAT_ADVANCE:2026-11');
    expect(auswahl.selectedOptions[0]!.textContent).toBe('November 2026');
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Entwurf berechnen' }));
    });
    expect(h.anfordern).toHaveBeenCalledWith(MANDANT, {
      returnType: 'VAT_ADVANCE',
      period: '2026-11',
    });
    expect((await screen.findByRole('status')).textContent).toMatch(/November 2026 beauftragt/);
  });
});

describe('Prüfen und ELSTER', () => {
  it('Übermittlung an das Finanzamt bleibt gesperrt', () => {
    render(
      <VatReturnPanel
        clientId={MANDANT}
        snapshot={GEPRUEFT}
        permissions={{ book: true, post: true }}
        elster={ELSTER}
      />,
    );
    expect(
      (screen.getByRole('button', { name: 'An das Finanzamt übermitteln' }) as HTMLButtonElement)
        .disabled,
    ).toBe(true);
    expect(
      (screen.getByRole('button', { name: 'Lokal gegen ELSTER prüfen' }) as HTMLButtonElement)
        .disabled,
    ).toBe(false);
    expect(
      (screen.getByRole('button', { name: 'Als geprüft vermerken' }) as HTMLButtonElement).disabled,
    ).toBe(true);
  });

  it('lokale Prüfung mit erneuter Anmeldung FIBU_ELSTER_SUBMIT und Rückmeldung', async () => {
    h.elster.mockResolvedValue({
      ok: true,
      uebermittlungId: 'u',
      vorgangId: 'v',
      mode: 'VALIDATE',
      status: 'VALIDATED',
      returnCode: 0,
      meldungen: 0,
      rueckmeldung: 'AUSSTEHEND',
      unternehmerAusgelassen: false,
    });
    render(
      <VatReturnPanel
        clientId={MANDANT}
        snapshot={GEPRUEFT}
        permissions={{ book: true, post: true }}
        elster={ELSTER}
      />,
    );
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Lokal gegen ELSTER prüfen' }));
    });
    expect(h.stepUp).toEqual(['FIBU_ELSTER_SUBMIT']);
    expect(h.elster).toHaveBeenCalledWith(MANDANT, { abgabeId: ABGABE, mode: 'VALIDATE' });
    const meldung = await screen.findByText(/Lokale Prüfung abgeschlossen/);
    expect(meldung.textContent).toContain('Nichts wurde an das Finanzamt übermittelt.');
    expect(meldung.textContent).toContain('Rückmeldung an die Finanzbuchführung steht noch aus');
  });

  it('ohne eigene Kenntnisnahme öffnet sich zuerst der Datenschutzhinweis', async () => {
    render(
      <VatReturnPanel
        clientId={MANDANT}
        snapshot={GEPRUEFT}
        permissions={{ book: true, post: true }}
        elster={{ ...ELSTER, acknowledgedAt: null }}
      />,
    );
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Lokal gegen ELSTER prüfen' }));
    });
    expect(h.elster).not.toHaveBeenCalled();
    expect(screen.getByText('Wortlaut des Hinweises')).toBeTruthy();
  });

  it('Arbeitsstand: Prüfvermerk und lokale Prüfung beide möglich', async () => {
    h.pruefvermerk.mockResolvedValue({ ok: true, status: 'REVIEWED', reviewedAt: 'x' });
    render(
      <VatReturnPanel
        clientId={MANDANT}
        snapshot={{ ...GEPRUEFT, status: 'DRAFT' }}
        permissions={{ book: true, post: true }}
        elster={ELSTER}
      />,
    );
    expect(
      (screen.getByRole('button', { name: 'Lokal gegen ELSTER prüfen' }) as HTMLButtonElement)
        .disabled,
    ).toBe(false);
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Als geprüft vermerken' }));
    });
    expect(h.pruefvermerk).toHaveBeenCalledWith(MANDANT, { abgabeId: ABGABE });
    expect(h.stepUp).toEqual([]);
  });
});

describe('Liste der Voranmeldungen', () => {
  type Fassung = NonNullable<Voranmeldungen['rows'][number]['latest']>;
  const zeile = (fassung: Partial<Fassung>): Voranmeldungen['rows'][number] => ({
    id: 'VAT_ADVANCE:2026-11',
    returnType: 'VAT_ADVANCE',
    period: '2026-11',
    label: 'November 2026',
    dueDate: '2026-12-10',
    statutoryDueDate: '2026-12-10',
    timing: 'OVERDUE',
    ended: true,
    revisions: 1,
    latest: {
      id: ABGABE,
      returnType: 'VAT_ADVANCE',
      period: '2026-11',
      revision: 1,
      status: 'REVIEWED',
      createdAt: '2026-12-01T08:00:00.000Z',
      createdBy: null,
      reviewedAt: null,
      reviewedBy: null,
      submittedAt: null,
      amount: '190.00',
      transmittable: true,
      correction: false,
      warningCount: 0,
      entriesSinceCutoff: 0,
      ...fassung,
    },
    latestElster: null,
  });
  const text = (fassung: Partial<Fassung>) => {
    const { container, unmount } = render(
      <VatAdvanceTable
        clientId={MANDANT}
        overview={{
          year: 2026,
          vatYear: {
            filingMode: 'MONTHLY',
            durationExtension: false,
            specialPrepaymentBase: null,
            specialPrepaymentBaseNote: null,
          },
          holidayNote: '',
          rows: [zeile(fassung)],
          otherDrafts: [],
        }}
      />,
    );
    const inhalt = container.textContent ?? '';
    unmount();
    return inhalt;
  };

  it('FP-S1-N05: nennt eine überholte Fassung überholt, nicht „sperrende Abweichung“', () => {
    const ueberholt = text({ transmittable: false, entriesSinceCutoff: 2 });
    expect(ueberholt).toContain('überholt, bitte neu berechnen');
    expect(ueberholt).not.toContain('sperrende Abweichung');
    const abweichung = text({ transmittable: false });
    expect(abweichung).toContain('sperrende Abweichung');
    expect(abweichung).not.toContain('überholt');
    const frei = text({});
    expect(frei).not.toMatch(/überholt|sperrende/);
  });
});

describe('Rückmeldung nachholen', () => {
  it('ruft die Aktion mit der Übermittlung und zeigt das Ergebnis', async () => {
    h.nachholen.mockResolvedValue({ ok: true, rueckmeldung: 'ANGENOMMEN' });
    render(<ElsterRueckmeldungNachholen clientId={MANDANT} uebermittlungId="u-1" />);
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Rückmeldung nachholen' }));
    });
    expect(h.nachholen).toHaveBeenCalledWith(MANDANT, { uebermittlungId: 'u-1' });
    expect((await screen.findByRole('status')).textContent).toContain(
      'Die Finanzbuchführung hat das Ergebnis übernommen.',
    );
  });
});
