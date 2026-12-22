// @vitest-environment jsdom
// Fachkatalog: RISK-AI-SUGGESTION-001
//
// Nicht gespeicherte Eingaben zu einer Markierung überstehen Klicks und
// Textauswahl im Sachverhalt. Echter Workspace mit Tiptap-Editor und Panels;
// ersetzt sind nur die Server Actions.
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { Editor } from '@tiptap/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AnalysisDTO, MarkingDTO } from '../_ui';

const h = vi.hoisted(() => ({
  router: { refresh: vi.fn(), push: vi.fn() },
  update: vi.fn(),
  delegate: vi.fn(),
  add: vi.fn(),
}));

vi.mock('next/navigation', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/navigation')>()),
  useRouter: () => h.router,
}));
vi.mock('../actions', () => ({
  updateMarkingAction: h.update,
  delegateAction: h.delegate,
  addManualMarkingAction: h.add,
  deleteMarkingAction: vi.fn(),
  requestLlmAction: vi.fn(),
  archiveAnalysisAction: vi.fn(),
  reformatAnalysisAction: vi.fn(async () => ({ ok: true })),
  reanalyzeAction: vi.fn(),
  setAnalysisVertraulichAction: vi.fn(),
}));
vi.mock('../norm-actions', () => ({
  pushDefinitionAction: vi.fn(),
  addBeraterNormAction: vi.fn(),
  katalogKuratierungAction: vi.fn(async () => ({ ok: false })),
}));
vi.mock('../research-actions', () => ({}));
vi.mock('../use-subsumtion-llm', () => ({
  useSubsumtionLlm: () => ({
    llm: null,
    pollLlm: false,
    llmJobState: null,
    llmWorkerAvailable: true,
    llmFailed: false,
    setLlmFailed: vi.fn(),
    highlightLlm: false,
    setHighlightLlm: vi.fn(),
    beginLlmRun: vi.fn(),
    stopLlmRun: vi.fn(),
  }),
}));

import { SubsumtionWorkspace } from '../subsumtion-workspace';

const TEXT = 'Der Mandant vermietet eine Wohnung an seine Tochter.';
const STAFF = [
  { id: 'staff-1', fullName: 'Anna Muster' },
  { id: 'staff-2', fullName: 'Max Beispiel' },
];

function marking(id: string, wort: string, data: Partial<MarkingDTO> = {}): MarkingDTO {
  const start = TEXT.indexOf(wort);
  return {
    id,
    start,
    end: start + wort.length,
    matchedText: wort,
    herkunft: 'WOERTLICH',
    engineStatus: null,
    streitig: false,
    begriffId: null,
    catalogReviewable: false,
    begriff: `Begriff ${wort}`,
    normAnker: [],
    normRefs: null,
    normketten: null,
    governanceTyp: null,
    schadensintensitaet: null,
    wahrscheinlichkeit: null,
    kaskadenreichweite: null,
    kontrolle: null,
    status: 'OFFEN',
    notiz: null,
    verantwortlichId: null,
    delegation: null,
    farbe: null,
    label: null,
    ...data,
  };
}

const workspace = (markings: MarkingDTO[], analyse: Partial<AnalysisDTO> = {}) => (
  <SubsumtionWorkspace
    clientId="client-1"
    staffOptions={STAFF}
    clientDocuments={[]}
    engineConfigured
    canWrite
    currentStaffId="staff-1"
    initial={{
      id: 'analysis-1',
      sourceText: TEXT,
      title: 'Vermietung',
      textHash: 'hash-1',
      sourceDoc: null,
      sourceDocRevision: 'stand-1',
      vertraulich: false,
      verdeckt: false,
      llmEnrichedAt: null,
      archivedAt: null,
      markings,
      ...analyse,
    }}
  />
);

/** Legt Cursor oder Auswahl wie mit der Maus in den Sachverhalt. */
async function waehle(von: string, bis?: string) {
  await waitFor(() => expect(document.querySelector('.ProseMirror')).not.toBeNull());
  const { editor } = document.querySelector('.ProseMirror') as HTMLElement & { editor: Editor };
  // Ein Absatz: Position im Dokument = Zeichen + 1. Der Cursor steht im Wort.
  const from = TEXT.indexOf(von) + 2;
  const to = bis ? TEXT.indexOf(bis) + bis.length + 1 : from;
  await act(async () => {
    editor.commands.setTextSelection({ from, to });
  });
}
const feld = (name: string) =>
  screen.getByLabelText<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>(name);
const setze = (name: string, value: string) => fireEvent.change(feld(name), { target: { value } });
const klick = (name: string) =>
  act(async () => {
    fireEvent.click(screen.getByRole('button', { name }));
  });

beforeEach(() => {
  vi.clearAllMocks();
  h.update.mockResolvedValue({ ok: true });
  h.delegate.mockResolvedValue({ ok: true });
  h.add.mockResolvedValue({ ok: true });
  // ProseMirror fragt Layoutdaten ab, die jsdom nicht berechnet.
  Range.prototype.getClientRects ??= () => [] as unknown as DOMRectList;
  Range.prototype.getBoundingClientRect ??= () => new DOMRect();
  Element.prototype.scrollIntoView ??= () => undefined;
  document.elementFromPoint ??= () => null;
});

describe('Nicht gespeicherte Bewertung einer Markierung', () => {
  it.each([
    ['einer Textauswahl', 'Mandant', 'vermietet'],
    ['einem Klick außerhalb', 'Mandant', undefined],
  ])('bleibt nach %s erhalten und wird mit gespeichert', async (_name, von, bis) => {
    render(workspace([marking('m-1', 'Wohnung'), marking('m-2', 'Tochter')]));
    await waehle('Wohnung');
    setze('Notiz', 'Ausführliche Begründung');
    setze('Kontrolle / Maßnahme', 'Mietspiegel prüfen');
    setze('Schadensintensität', 'HOCH');

    await waehle(von, bis);
    expect(screen.queryByText('Begriff Wohnung', { selector: 'p' })).toBeNull();
    // Eine andere Markierung zeigt ihren eigenen Stand.
    await waehle('Tochter');
    expect(feld('Notiz').value).toBe('');

    await waehle('Wohnung');
    expect(feld('Notiz').value).toBe('Ausführliche Begründung');
    expect(feld('Schadensintensität').value).toBe('HOCH');
    expect(screen.getByText(/Nicht gespeicherte Änderungen/)).toBeTruthy();

    await klick('Speichern');
    expect(h.update).toHaveBeenCalledOnce();
    expect(h.update.mock.calls[0]![0]).toMatchObject({
      markingId: 'm-1',
      notiz: 'Ausführliche Begründung',
      kontrolle: 'Mietspiegel prüfen',
      schadensintensitaet: 'HOCH',
      status: 'OFFEN',
      verantwortlichId: null,
    });
    // Bis die Seite neu geladen ist, bleibt die gespeicherte Eingabe sichtbar.
    expect(feld('Notiz').value).toBe('Ausführliche Begründung');
    expect(screen.queryByText(/Nicht gespeicherte Änderungen/)).toBeNull();
  });

  it('weicht nach dem Speichern dem Serverstand', async () => {
    const { rerender } = render(workspace([marking('m-1', 'Wohnung')]));
    await waehle('Wohnung');
    setze('Notiz', 'Erste Fassung');
    await klick('Speichern');
    rerender(workspace([marking('m-1', 'Wohnung', { notiz: 'Erste Fassung' })]));
    expect(feld('Notiz').value).toBe('Erste Fassung');
    // Spätere Änderung einer anderen Person: kein alter Entwurf davor.
    rerender(workspace([marking('m-1', 'Wohnung', { notiz: 'Fassung der Vertretung' })]));
    expect(feld('Notiz').value).toBe('Fassung der Vertretung');
  });

  it('sendet den Stand mit, aus dem die Eingaben stammen', async () => {
    const { rerender } = render(workspace([marking('m-1', 'Wohnung', { notiz: 'Alt' })]));
    const gesendet = () => {
      const { notiz, kontrolle, loaded } = h.update.mock.lastCall![0];
      return { notiz, kontrolle, loaded: { notiz: loaded.notiz, kontrolle: loaded.kontrolle } };
    };
    await waehle('Wohnung');
    setze('Notiz', 'Eigene Fassung');
    // Inzwischen ändert eine andere Person Notiz und Kontrolle; die Seite lädt nach.
    rerender(
      workspace([marking('m-1', 'Wohnung', { notiz: 'Vertretung', kontrolle: 'Mietspiegel' })]),
    );
    h.update.mockResolvedValueOnce({ ok: false, error: 'Notiz: inzwischen geändert.' });
    await klick('Speichern');
    expect(gesendet()).toEqual({
      notiz: 'Eigene Fassung',
      kontrolle: 'Mietspiegel',
      loaded: { notiz: 'Alt', kontrolle: 'Mietspiegel' },
    });

    // Nach dem Verwerfen gilt der neue Stand als Grundlage.
    await klick('Verwerfen');
    setze('Notiz', 'Zweite Fassung');
    await klick('Speichern');
    expect(gesendet()).toEqual({
      notiz: 'Zweite Fassung',
      kontrolle: 'Mietspiegel',
      loaded: { notiz: 'Vertretung', kontrolle: 'Mietspiegel' },
    });

    // Direkt nach dem eigenen Speichern gilt das Gespeicherte, auch vor dem Neuladen.
    setze('Notiz', 'Dritte Fassung');
    await klick('Speichern');
    expect(gesendet()).toMatchObject({
      notiz: 'Dritte Fassung',
      loaded: { notiz: 'Zweite Fassung' },
    });
  });

  it('lässt sich verwerfen', async () => {
    render(workspace([marking('m-1', 'Wohnung', { notiz: 'Gespeichert' })]));
    await waehle('Wohnung');
    setze('Notiz', 'Versehentlich');
    await klick('Verwerfen');
    expect(feld('Notiz').value).toBe('Gespeichert');
    expect(screen.queryByText(/Nicht gespeicherte Änderungen/)).toBeNull();
  });

  it('übernimmt nach dem Zuweisen Status und Zuständigkeit, behält aber die Notiz', async () => {
    const { rerender } = render(workspace([marking('m-1', 'Wohnung')]));
    await waehle('Wohnung');
    setze('Notiz', 'Noch nicht gespeichert');
    setze('Prüf-Status', 'KONTROLLIERT');
    setze('Verantwortlich', 'staff-1');
    await klick('Zuweisen');
    setze('Zusatz (optional)', 'Bitte Vergleichsmieten beilegen');
    // Der angefangene Auftrag übersteht ebenfalls den Blick in den Text.
    await waehle('Mandant', 'vermietet');
    await waehle('Wohnung');
    expect(feld('Zusatz (optional)').value).toBe('Bitte Vergleichsmieten beilegen');
    fireEvent.change(screen.getByDisplayValue('Mitarbeiter wählen …'), {
      target: { value: 'staff-2' },
    });
    await klick('Delegieren');
    expect(h.delegate.mock.calls[0]![0]).toMatchObject({
      assigneeStaffId: 'staff-2',
      notes: 'Bitte Vergleichsmieten beilegen',
    });

    rerender(
      workspace([
        marking('m-1', 'Wohnung', { status: 'IN_PRUEFUNG', verantwortlichId: 'staff-2' }),
      ]),
    );
    expect(feld('Notiz').value).toBe('Noch nicht gespeichert');
    expect(feld('Prüf-Status').value).toBe('IN_PRUEFUNG');
    expect(feld('Verantwortlich').value).toBe('staff-2');
  });

  it('nennt eine nicht mehr wählbare verantwortliche Person, statt sie leer anzuzeigen', async () => {
    const { rerender } = render(
      workspace([marking('m-1', 'Wohnung', { verantwortlichId: 'ausgeschieden' })]),
    );
    await waehle('Wohnung');
    const auswahl = feld('Verantwortlich') as HTMLSelectElement;
    expect(auswahl.selectedOptions[0]!.text).toBe('Nicht mehr wählbare Person');
    setze('Verantwortlich', 'staff-2');
    await klick('Speichern');
    expect(h.update.mock.calls[0]![0]).toMatchObject({ verantwortlichId: 'staff-2' });

    // Eine wählbare Person und „niemand“ kommen ohne den Zusatz aus.
    rerender(workspace([marking('m-1', 'Wohnung', { verantwortlichId: 'staff-2' })]));
    expect(auswahl.selectedOptions[0]!.text).toBe('Max Beispiel');
    expect(screen.queryByText('Nicht mehr wählbare Person')).toBeNull();
  });

  it('RISK-CONFIDENTIAL-ANALYSIS-001: weist beim Zuweisen auf den Leserkreis des Zusatzes hin', async () => {
    const markierungen = [marking('m-1', 'Wohnung')];
    const { rerender } = render(workspace(markierungen));
    await waehle('Wohnung');
    await klick('Zuweisen');
    const hinweis = /Den Zusatz sehen alle mit Zugriff auf den Mandanten/;
    expect(screen.queryByText(hinweis)).toBeNull();
    rerender(workspace(markierungen, { vertraulich: true }));
    expect(screen.getByText(hinweis)).toBeTruthy();
  });

  it('zeigt nach der Archivierung nur den gespeicherten Stand', async () => {
    const { rerender } = render(workspace([marking('m-1', 'Wohnung')]));
    await waehle('Wohnung');
    setze('Notiz', 'Nicht mehr gespeichert');
    rerender(workspace([marking('m-1', 'Wohnung')], { archivedAt: '2026-12-01T08:00:00.000Z' }));
    await waehle('Wohnung');
    expect(feld('Notiz').value).toBe('');
  });
});

describe('Neue eigene Markierung', () => {
  it('behält Label, Notiz und Norm, wenn im Text geklickt wird', async () => {
    render(workspace([]));
    await waehle('Mandant', 'vermietet');
    setze('Notiz', 'Rückfrage zur Miethöhe');
    setze('Label / Kategorie', 'offen');
    setze('Norm (optional — Komma-getrennt)', '§ 21 EStG');

    await waehle('Tochter');
    expect(screen.queryByText('Neue eigene Markierung')).toBeNull();
    await waehle('Wohnung', 'Wohnung');
    expect(feld('Notiz').value).toBe('Rückfrage zur Miethöhe');
    expect(feld('Label / Kategorie').value).toBe('offen');

    await klick('Markierung speichern');
    expect(h.add.mock.calls[0]![0]).toMatchObject({
      begriff: 'ohnung',
      notiz: 'Rückfrage zur Miethöhe',
      label: 'offen',
      normAnker: ['§ 21 EStG'],
    });
    // Nach dem Speichern beginnt die nächste Markierung leer.
    await waehle('Mandant', 'vermietet');
    expect(feld('Notiz').value).toBe('');
  });
});
