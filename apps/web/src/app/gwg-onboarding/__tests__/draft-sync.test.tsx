// @vitest-environment jsdom
// Fachkatalog: GWG-SELF-ONBOARDING-001
// Zwischenstand im Wizard: Wiederherstellen auf einem anderen Gerät,
// automatisches Speichern mit Revision, Konflikt zwischen zwei Geräten und der
// QR-Code zum Weitermachen auf dem Smartphone.
import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  OnboardingDraftPayloadSchema,
  type LoadedOnboardingDraft,
  type OnboardingDraftPayload,
} from '@/server/gwg-onboarding/draft';
import { parseActionInput } from '@/server/actions/form-data';
import { z } from 'zod';

const h = vi.hoisted(() => ({
  save: vi.fn(),
  submit: vi.fn(),
  toDataURL: vi.fn(async () => 'data:image/png;base64,qr'),
}));

vi.mock('../actions', () => ({
  uploadIdImageAction: vi.fn(),
  discardOnboardingUploadAction: vi.fn(),
  submitOnboardingAction: h.submit,
  loadOnboardingIdentitySourceAction: vi.fn(),
  saveOnboardingDraftAction: h.save,
}));
vi.mock('@/components/gwg/identity-capture', () => ({ IdentityCapture: () => null }));
vi.mock('qrcode', () => ({ default: { toDataURL: h.toDataURL } }));

import { OnboardingWizard } from '../wizard';
import { DRAFT_UNCONFIRMED, buildDraftPayload } from '../draft-sync';
import { fullIdentityViewport } from '@/lib/gwg/identity-viewport';

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

const CLIENT = {
  id: 'client-1',
  name: 'Muster GmbH',
  kind: 'JURPERS' as const,
  street: 'Hauptstr. 1',
  postalCode: '36304',
  city: 'Alsfeld',
  countryIso: 'DE',
};

function savedPayload(overrides: Partial<OnboardingDraftPayload> = {}): OnboardingDraftPayload {
  return {
    version: 1,
    step: 2,
    reached: 2,
    master: {
      companyName: 'Muster GmbH & Co. KG',
      street: 'Neue Str. 5',
      postalCode: '36304',
      city: 'Alsfeld',
      countryIso: 'DE',
    },
    owners: [
      {
        id: 'owner-7',
        fullName: 'Erika Beispiel',
        birthDate: '1985-03-04',
        birthPlace: 'Köln',
        nationality: 'DE',
        street: 'Neue Str. 5',
        postalCode: '36304',
        city: 'Alsfeld',
        countryIso: 'DE',
        sharePercent: '100%',
        isPep: false,
        idType: 'PERSONALAUSWEIS',
        idNumber: 'L01X00T47',
        idIssuedBy: 'Stadt Köln',
        idIssueDate: '2024-05-02',
        idExpiryDate: '2034-05-01',
        idFront: { documentId: uuid(1), fileName: 'vorne.jpg' },
        idBack: { documentId: uuid(2), fileName: 'hinten.jpg' },
        identityApplied: ['idIssuedBy'],
      },
    ],
    representatives: [],
    extraDocuments: [],
    noRegisterEntry: false,
    ...overrides,
  };
}

function saved(overrides: Partial<OnboardingDraftPayload> = {}): LoadedOnboardingDraft {
  return { revision: 3, updatedAt: '2026-10-22T08:15:00.000Z', payload: savedPayload(overrides) };
}

function renderWizard(savedDraft: LoadedOnboardingDraft | null) {
  return render(
    <OnboardingWizard
      token="token-1"
      inviteName="Max Muster"
      client={CLIENT}
      initialDraft={null}
      savedDraft={savedDraft}
      noticeBody="Datenschutzhinweise der Kanzlei"
      noticeVersion={1}
      consentOptions={[]}
      consentDisplayRevision="rev-1"
    />,
  );
}

/** Echte Eingabeprüfung der Action, ohne Datenbank. */
const DraftInput = z.object({
  token: z.string(),
  revision: z.number(),
  payload: OnboardingDraftPayloadSchema,
});
async function pruefeWieServer(input: { revision: number }) {
  const parsed = parseActionInput(DraftInput, input);
  return parsed.ok
    ? { ok: true, revision: input.revision + 1, updatedAt: '2026-10-22T09:00:00.000Z' }
    : parsed;
}

const stepHeading = (name: string) => screen.getByRole('heading', { level: 2, name });
const leave = () => {
  const event = new Event('beforeunload', { cancelable: true });
  window.dispatchEvent(event);
  return event.defaultPrevented;
};
/** Debounce des Autosave ablaufen lassen und die Antwort abwarten. */
async function flushSave(ms = 1_600) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

beforeAll(() => {
  Element.prototype.scrollIntoView = vi.fn();
  window.matchMedia = vi.fn().mockReturnValue({ matches: false }) as never;
  URL.createObjectURL = vi.fn(() => 'blob:vorschau');
  URL.revokeObjectURL = vi.fn();
});

beforeEach(() => {
  vi.clearAllMocks();
  vi.useFakeTimers({ shouldAdvanceTime: false });
  h.submit.mockResolvedValue({ ok: true });
  h.save.mockImplementation(async (input: { revision: number }) => ({
    ok: true,
    revision: input.revision + 1,
    updatedAt: '2026-10-22T09:00:00.000Z',
  }));
});

afterEach(() => {
  vi.useRealTimers();
});

describe('GwG-Onboarding – Zwischenstand wiederherstellen', () => {
  it('setzt auf einem anderen Gerät beim gespeicherten Schritt mit allen Angaben fort', () => {
    renderWizard(saved());
    expect(stepHeading('Rechtsträgernachweise')).toBeTruthy();
    expect(screen.getByRole('status').textContent).toContain(
      'Ihr gespeicherter Zwischenstand wurde geladen',
    );
    // Zurück zu Personen und Stammdaten: der gespeicherte Stand, nicht der Kanzlei-Stand.
    fireEvent.click(screen.getByRole('button', { name: 'Zurück' }));
    expect(screen.getByText('Erika Beispiel')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Zurück' }));
    expect(screen.getByRole('textbox', { name: /Firma/ })).toHaveProperty(
      'value',
      'Muster GmbH & Co. KG',
    );
    expect(screen.getByRole('textbox', { name: /Straße/ })).toHaveProperty('value', 'Neue Str. 5');
  });

  it('beginnt höchstens beim Datenschutz, weil die Erklärung nie gespeichert wird', () => {
    renderWizard(saved({ step: 4, reached: 4 }));
    expect(stepHeading('Datenschutz')).toBeTruthy();
    expect(
      screen.getByRole('checkbox', {
        name: 'Ich habe die Datenschutzhinweise zur Kenntnis genommen.',
      }),
    ).toHaveProperty('checked', false);
  });

  it('fragt beim Verlassen nicht nach, solange alles gespeichert ist', () => {
    renderWizard(saved());
    expect(leave()).toBe(false);
    expect(h.save).not.toHaveBeenCalled();
  });
});

describe('GwG-Onboarding – automatisch speichern', () => {
  it('speichert kurz nach einer Änderung auf der gelesenen Revision und baut darauf auf', async () => {
    renderWizard(saved());
    fireEvent.click(screen.getByRole('button', { name: 'Zurück' }));
    fireEvent.click(screen.getByRole('button', { name: 'Zurück' }));
    fireEvent.change(screen.getByRole('textbox', { name: /Ort/ }), {
      target: { value: 'Fulda' },
    });
    expect(leave()).toBe(true);
    expect(h.save).not.toHaveBeenCalled();
    // Bis zum Speichern nie „gespeichert“ anzeigen.
    expect(screen.getByRole('status').textContent).toBe('Wird gespeichert …');

    await flushSave();
    expect(h.save).toHaveBeenCalledTimes(1);
    const first = h.save.mock.calls[0]![0] as {
      token: string;
      revision: number;
      payload: OnboardingDraftPayload;
    };
    expect(first.token).toBe('token-1');
    expect(first.revision).toBe(3);
    expect(first.payload).toMatchObject({ step: 0, reached: 2, master: { city: 'Fulda' } });
    expect(first.payload.owners[0]).toMatchObject({
      id: 'owner-7',
      idFront: { documentId: uuid(1), fileName: 'vorne.jpg' },
      identityApplied: ['idIssuedBy'],
    });
    expect(screen.getByRole('status').textContent).toContain('Zwischenstand gespeichert');
    expect(leave()).toBe(false);

    fireEvent.change(screen.getByRole('textbox', { name: /Ort/ }), {
      target: { value: 'Kassel' },
    });
    await flushSave();
    expect(h.save).toHaveBeenCalledTimes(2);
    expect((h.save.mock.calls[1]![0] as { revision: number }).revision).toBe(4);
  });

  it('legt ohne Zwischenstand mit Revision 0 an', async () => {
    renderWizard(null);
    expect(screen.getByRole('status').textContent).toContain('automatisch zwischengespeichert');
    expect(leave()).toBe(false);
    fireEvent.change(screen.getByRole('textbox', { name: /Ort/ }), {
      target: { value: 'Fulda' },
    });
    await flushSave();
    expect((h.save.mock.calls[0]![0] as { revision: number }).revision).toBe(0);
  });

  it('überschreibt nichts, wenn ein anderes Gerät inzwischen gespeichert hat', async () => {
    h.save.mockResolvedValue({ ok: false, conflict: true, revision: 5 });
    renderWizard(saved());
    const registerStatus = screen.getByRole('combobox', {
      name: 'Registerstatus des Rechtsträgers',
    });
    fireEvent.change(registerStatus, { target: { value: 'NO_REGISTER' } });
    await flushSave();
    expect(screen.getByRole('alert').textContent).toContain('auf einem anderen Gerät geändert');
    expect(screen.getByRole('button', { name: 'Neu laden' })).toBeTruthy();
    expect(leave()).toBe(true);

    fireEvent.change(registerStatus, { target: { value: 'REGISTERED' } });
    await flushSave(20_000);
    expect(h.save).toHaveBeenCalledTimes(1);
  });

  it('versucht es nach einem Fehler später erneut', async () => {
    h.save.mockResolvedValueOnce({
      ok: false,
      error: 'Zwischenstand konnte nicht gespeichert werden.',
    });
    renderWizard(null);
    fireEvent.change(screen.getByRole('textbox', { name: /Ort/ }), {
      target: { value: 'Fulda' },
    });
    await flushSave();
    expect(screen.getByRole('status').textContent).toContain('konnte gerade nicht gespeichert');
    await flushSave(5_000);
    expect(h.save).toHaveBeenCalledTimes(1);
    await flushSave(5_100);
    expect(h.save).toHaveBeenCalledTimes(2);
    expect(screen.getByRole('status').textContent).toContain('Zwischenstand gespeichert');
  });

  it('nennt ein zu langes Feld und wartet auf die Korrektur statt es zu wiederholen', async () => {
    h.save.mockImplementation(pruefeWieServer);
    // Wert aus einem älteren Stand; das Feld selbst nimmt nur noch 50 Zeichen an.
    const owner = { ...savedPayload().owners[0]!, sharePercent: 'a'.repeat(51) };
    renderWizard(saved({ step: 1, reached: 1, owners: [owner] }));
    fireEvent.click(screen.getByRole('button', { name: /^Person 1: / }));
    fireEvent.click(screen.getByRole('button', { name: /Beteiligung/ }));
    const share = screen.getByRole<HTMLInputElement>('textbox', { name: /^Anteil/ });
    expect(share.maxLength).toBe(50);

    fireEvent.change(share, { target: { value: 'b'.repeat(51) } });
    await flushSave();
    expect(h.save).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('alert').textContent).toContain(
      'Person 1, Anteil: Höchstens 50 Zeichen.',
    );
    expect(leave()).toBe(true);
    // Dieselbe Eingabe bleibt unzulässig: kein weiterer Versuch.
    await flushSave(30_000);
    expect(h.save).toHaveBeenCalledTimes(1);

    fireEvent.change(share, { target: { value: 'b'.repeat(50) } });
    expect(screen.queryByRole('alert')).toBeNull();
    await flushSave();
    expect(h.save).toHaveBeenCalledTimes(2);
    expect(screen.getByRole('status').textContent).toContain('Zwischenstand gespeichert');
    expect(leave()).toBe(false);
  });

  it('speichert nach dem Ende der Einladung nicht weiter und sagt es', async () => {
    h.save.mockResolvedValue({ ok: false, unavailable: true, error: 'Einladung ungültig.' });
    renderWizard(null);
    fireEvent.change(screen.getByRole('textbox', { name: /Ort/ }), { target: { value: 'Fulda' } });
    await flushSave();
    expect(screen.getByRole('alert').textContent).toContain(
      'Diese Einladung ist abgelaufen, widerrufen oder bereits eingereicht.',
    );
    fireEvent.change(screen.getByRole('textbox', { name: /Ort/ }), { target: { value: 'Köln' } });
    await flushSave(30_000);
    expect(h.save).toHaveBeenCalledTimes(1);
  });

  it('meldet nach dem Zurücknehmen einer abgelehnten Eingabe keinen Fehler mehr', async () => {
    h.save.mockImplementation(pruefeWieServer);
    renderWizard(null);
    const city = screen.getByRole<HTMLInputElement>('textbox', { name: /Ort/ });
    fireEvent.change(city, { target: { value: 'c'.repeat(101) } });
    await flushSave();
    expect(screen.getByRole('alert').textContent).toContain('Ort: Höchstens 100 Zeichen.');
    fireEvent.change(city, { target: { value: CLIENT.city } });
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.getByRole('status').textContent).toContain('automatisch zwischengespeichert');
  });
});

// Prüfung 2026-12-25: verlorene Antwort und Übermitteln aus einem veralteten Fenster.
describe('GwG-Onboarding – unbestätigter Zwischenstand', () => {
  type SaveInput = { revision: number; payload: OnboardingDraftPayload };
  /** Vergleicht Revision und Inhalt wie saveOnboardingDraftTx. */
  function server(revision: number) {
    const state = { revision, content: '' };
    h.save.mockImplementation(async (input: SaveInput) => {
      const content = JSON.stringify(input.payload);
      if (input.revision === state.revision) {
        state.revision += 1;
        state.content = content;
      } else if (content !== state.content) {
        return { ok: false, conflict: true, revision: state.revision };
      }
      return { ok: true, revision: state.revision, updatedAt: '2026-10-22T09:00:00.000Z' };
    });
    /** Der nächste Aufruf speichert, seine Antwort kommt aber nicht an. */
    const loseNextAnswer = () => {
      const answer = h.save.getMockImplementation()!;
      h.save.mockImplementationOnce(async (input: SaveInput) => {
        await answer(input);
        throw new TypeError('Failed to fetch');
      });
    };
    return { state, loseNextAnswer };
  }
  const cities = () =>
    h.save.mock.calls.map(([input]) => {
      const { revision, payload } = input as SaveInput;
      return [revision, payload.master.city];
    });
  const city = () => screen.getByRole('textbox', { name: /Ort/ });
  const type = (value: string) => fireEvent.change(city(), { target: { value } });
  const statusText = () => screen.getByRole('status').textContent;

  it('wiederholt denselben Inhalt und meldet kein anderes Gerät', async () => {
    const { loseNextAnswer } = server(0);
    renderWizard(null);
    loseNextAnswer();
    type('Fulda');
    await flushSave();
    expect(statusText()).toContain('konnte gerade nicht gespeichert');
    await flushSave(10_100);
    expect(cities()).toEqual([
      [0, 'Fulda'],
      [0, 'Fulda'],
    ]);
    expect(statusText()).toContain('Zwischenstand gespeichert');
    expect(leave()).toBe(false);
  });

  it('sendet neuere Eingaben erst nach der Bestätigung des alten Inhalts', async () => {
    const { state, loseNextAnswer } = server(0);
    renderWizard(null);
    loseNextAnswer();
    type('Fulda');
    await flushSave();
    type('Kassel');
    await flushSave(10_100);
    await flushSave();
    expect(cities()).toEqual([
      [0, 'Fulda'],
      [0, 'Fulda'],
      [1, 'Kassel'],
    ]);
    expect(state.revision).toBe(2);
    expect(screen.queryByRole('alert')).toBeNull();
    expect(leave()).toBe(false);
  });

  it('klärt den Stand auch, wenn die Eingabe inzwischen zurückgenommen ist', async () => {
    const { state, loseNextAnswer } = server(0);
    renderWizard(null);
    loseNextAnswer();
    type('Fulda');
    await flushSave();
    type(CLIENT.city);
    expect(leave()).toBe(true);
    await flushSave(10_100);
    await flushSave();
    expect(JSON.parse(state.content)).toMatchObject({ master: { city: CLIENT.city } });
    expect(leave()).toBe(false);
  });

  describe('Übermitteln', () => {
    const file = (n: number, side: 'front' | 'back') => ({
      documentId: uuid(n),
      fileName: `${side}.jpg`,
      versionId: uuid(100 + n),
      viewport: fullIdentityViewport(uuid(100 + n), side),
    });
    const complete = () =>
      saved({
        step: 3,
        reached: 4,
        owners: [
          { ...savedPayload().owners[0]!, idFront: file(1, 'front'), idBack: file(2, 'back') },
        ],
        representatives: [
          {
            id: 'representative-1',
            fullName: 'Erika Beispiel',
            linkedOwnerId: 'owner-7',
            idType: 'PERSONALAUSWEIS',
            idNumber: '',
            idIssuedBy: '',
            idIssueDate: '',
            idExpiryDate: '',
            idFront: null,
            idBack: null,
          },
        ],
        extraDocuments: [
          { documentId: uuid(5), fileName: 'hr.pdf', type: 'HANDELSREGISTERAUSZUG' },
        ],
      });
    /** Datenschutz bestätigen; der Schrittwechsel selbst ist noch nicht gespeichert. */
    function toSummary() {
      renderWizard(complete());
      fireEvent.click(
        screen.getByRole('checkbox', {
          name: 'Ich habe die Datenschutzhinweise zur Kenntnis genommen.',
        }),
      );
      fireEvent.click(screen.getByRole('button', { name: 'Weiter' }));
      expect(stepHeading('Zusammenfassung')).toBeTruthy();
    }
    const button = () =>
      screen.getByRole<HTMLButtonElement>('button', { name: 'Jetzt übermitteln' });
    const sentRevisions = () =>
      h.submit.mock.calls.map(([input]) => (input as { draftRevision: number }).draftRevision);

    it('sendet die zuletzt bestätigte Revision', async () => {
      server(3);
      toSummary();
      await flushSave();
      fireEvent.click(button());
      await flushSave(0);
      expect(sentRevisions()).toEqual([4]);
      expect(screen.getByRole('heading', { name: 'Vielen Dank!' })).toBeTruthy();
    });

    it('ist bei einem Konflikt gesperrt', async () => {
      server(5);
      toSummary();
      await flushSave();
      expect(screen.getByRole('alert').textContent).toContain('auf einem anderen Gerät geändert');
      expect(button().disabled).toBe(true);
      expect(screen.getByText(/neu, bevor Sie übermitteln/)).toBeTruthy();
      fireEvent.click(button());
      await flushSave(0);
      expect(h.submit).not.toHaveBeenCalled();
    });

    it('zeigt den Konflikt, den erst der Server beim Übermitteln erkennt', async () => {
      server(3);
      h.submit.mockResolvedValue({ ok: false, conflict: true, error: 'Konflikt' });
      toSummary();
      fireEvent.click(button());
      await flushSave(0);
      expect(sentRevisions()).toEqual([3]);
      expect(screen.getByRole('button', { name: 'Neu laden' })).toBeTruthy();
      expect(button().disabled).toBe(true);
      await flushSave(20_000);
      expect(h.save).not.toHaveBeenCalled();
    });

    it('wartet das laufende Speichern ab und speichert während des Übermittelns nicht', async () => {
      server(3);
      let answer!: (result: unknown) => void;
      h.save.mockImplementationOnce(() => new Promise((resolve) => (answer = resolve)));
      let received!: (result: unknown) => void;
      h.submit.mockImplementation(() => new Promise((resolve) => (received = resolve)));
      toSummary();
      await flushSave();
      fireEvent.click(button());
      await flushSave(0);
      expect(h.submit).not.toHaveBeenCalled();
      answer({ ok: true, revision: 4, updatedAt: '2026-10-22T09:00:00.000Z' });
      await flushSave(0);
      expect(sentRevisions()).toEqual([4]);
      await flushSave(20_000);
      expect(h.save).toHaveBeenCalledTimes(1);
      received({ ok: true });
      await flushSave(0);
      expect(screen.getByRole('heading', { name: 'Vielen Dank!' })).toBeTruthy();
    });

    it('klärt vorher einen Stand, dessen Antwort verloren ging', async () => {
      const { loseNextAnswer } = server(3);
      toSummary();
      loseNextAnswer();
      await flushSave();
      fireEvent.click(button());
      await flushSave(0);
      expect(h.save).toHaveBeenCalledTimes(2);
      expect(sentRevisions()).toEqual([4]);
    });

    it('übermittelt nach einer verlorenen Antwort nicht, solange nur Fehler folgen', async () => {
      const { state, loseNextAnswer } = server(3);
      const refuseNext = () =>
        h.save.mockResolvedValueOnce({ ok: false, error: 'Zu viele Speicherversuche.' });
      toSummary();
      loseNextAnswer();
      await flushSave();
      expect(state.revision).toBe(4);
      // Auch der zweite Fehler in Folge klärt die verlorene Antwort nicht.
      for (let attempt = 0; attempt < 2; attempt += 1) {
        refuseNext();
        fireEvent.click(button());
        await flushSave(0);
        expect(h.submit).not.toHaveBeenCalled();
        expect(screen.getByText(DRAFT_UNCONFIRMED)).toBeTruthy();
        expect(screen.queryByRole('button', { name: 'Neu laden' })).toBeNull();
        expect(button().disabled).toBe(false);
      }

      fireEvent.click(button());
      await flushSave(0);
      expect(sentRevisions()).toEqual([4]);
    });

    it('übermittelt, wenn der Server das Speichern nur ablehnt', async () => {
      h.save.mockResolvedValue({ ok: false, error: 'Zu viele Speicherversuche.' });
      toSummary();
      await flushSave();
      fireEvent.click(button());
      await flushSave(0);
      expect(sentRevisions()).toEqual([3]);
    });

    it('übermittelt ohne Verbindung nichts und sagt es', async () => {
      h.save.mockRejectedValue(new TypeError('Failed to fetch'));
      toSummary();
      await flushSave();
      fireEvent.click(button());
      await flushSave(0);
      expect(h.submit).not.toHaveBeenCalled();
      expect(screen.getByText(DRAFT_UNCONFIRMED)).toBeTruthy();
      expect(button().disabled).toBe(false);
    });
  });
});

describe('GwG-Onboarding – Gerätewechsel', () => {
  it('zeigt auf Wunsch einen QR-Code mit dem Link dieser Seite', async () => {
    vi.useRealTimers();
    renderWizard(null);
    expect(h.toDataURL).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Auf dem Smartphone fortsetzen' }));
    const image = await screen.findByRole('img', { name: /QR-Code/ });
    expect(image.getAttribute('src')).toBe('data:image/png;base64,qr');
    expect(h.toDataURL).toHaveBeenCalledWith(window.location.href, expect.anything());
    expect(screen.getByText(/nur selbst scannen/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'QR-Code schließen' }));
    expect(screen.queryByRole('img', { name: /QR-Code/ })).toBeNull();
  });

  it('speichert nur Angaben und Dateiverweise, keine lokalen Dateien oder Vorschaubilder', () => {
    const localImage = {
      documentId: uuid(1),
      fileName: 'vorne.jpg',
      versionId: uuid(101),
      localFile: new File(['x'], 'vorne.jpg'),
      previewUrl: 'blob:vorschau',
    };
    const payload = buildDraftPayload({
      step: 1,
      reached: 1,
      master: savedPayload().master,
      owners: [
        {
          ...savedPayload().owners[0]!,
          idFront: localImage,
          idBack: null,
        },
      ],
      representatives: [],
      extraDocs: [],
      noRegisterEntry: null,
    });
    expect(payload.owners[0]!.idFront).toEqual({
      documentId: uuid(1),
      fileName: 'vorne.jpg',
      versionId: uuid(101),
    });
    expect(JSON.stringify(payload)).not.toContain('blob:');
  });
});
