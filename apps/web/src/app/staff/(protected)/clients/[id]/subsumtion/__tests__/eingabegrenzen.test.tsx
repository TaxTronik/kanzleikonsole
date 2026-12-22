// @vitest-environment jsdom
// Fachkatalog: RISK-AI-SUGGESTION-001 (reine Eingabegrenzen; Bewertung unverändert)
// Eingabefelder der Subsumtion kennen dieselbe Höchstlänge wie die echten
// Actions: Was das Feld annimmt, lehnt der Server nicht ab, und eine Ablehnung
// steht am betroffenen Feld. Ersetzt sind nur Zugriffsprüfung und Dienst.
import { act, fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  addManualMarking: vi.fn(),
  updateMarking: vi.fn(),
  runDeterministicAnalysis: vi.fn(),
  createPromptTemplate: vi.fn(),
  previewResearch: vi.fn(),
  sendResearchToN8n: vi.fn(),
  extractText: vi.fn(),
  readUploadFile: vi.fn(),
}));
const push = vi.fn();
const router = { push, refresh: vi.fn() };

vi.mock('next/navigation', async (original) => ({
  ...(await original<typeof import('next/navigation')>()),
  useRouter: () => router,
}));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));
vi.mock('next/headers', () => ({ headers: async () => new Headers() }));
vi.mock('@/server/logger', () => ({
  log: { error: vi.fn(), warn: vi.fn(), info: vi.fn(), debug: vi.fn() },
}));
vi.mock('@/server/auth/rbac', async () => ({
  ...(await import('@/server/actions/to-action-error')),
  requireStaffSession: vi.fn(),
}));
vi.mock('@taxtronik/db', () => ({ withTenantContext: vi.fn() }));
vi.mock('@taxtronik/db/risk-analysis', () => ({
  lockRiskAnalysisTx: vi.fn(),
  requireWritableRiskAnalysisTx: vi.fn(),
}));
vi.mock('@taxtronik/storage', () => ({ fetchVerifiedObjectBytes: vi.fn() }));
vi.mock('@/server/documents/delivery-readiness', () => ({ documentVersionReadiness: vi.fn() }));
vi.mock('@/server/documents/upload-file', () => ({ readUploadFile: h.readUploadFile }));
vi.mock('@/server/rate-limit', () => ({ getClientIp: () => '127.0.0.1' }));
vi.mock('@/server/risk', () => ({
  addManualMarking: h.addManualMarking,
  updateMarking: h.updateMarking,
  runDeterministicAnalysis: h.runDeterministicAnalysis,
  createPromptTemplate: h.createPromptTemplate,
  listPromptTemplates: vi.fn(async () => []),
  previewResearch: h.previewResearch,
  sendResearchToN8n: h.sendResearchToN8n,
  extractText: h.extractText,
  UnsupportedDocumentTypeError: class UnsupportedDocumentTypeError extends Error {},
}));
vi.mock('@/server/jobs/risk-analyse-queue', () => ({
  enqueueRiskAnalyseLlm: vi.fn(),
  getRiskAnalyseJobState: vi.fn(),
}));
vi.mock('@/server/settings/modules', () => ({ readModules: vi.fn() }));
vi.mock('@/server/actions/audit', () => ({ audit: vi.fn() }));
vi.mock('../_guards', () => {
  const zugriff = async () => ({
    ctx: { tenantId: 'tenant-1', actorId: 'staff-1', actorType: 'STAFF' },
    staffId: 'staff-1',
    clientId: CLIENT_ID,
    analysisId: ANALYSIS_ID,
    scope: null,
  });
  return {
    guard: zugriff,
    guardWrite: zugriff,
    guardAnalysisWrite: zugriff,
    guardMarkingWrite: zugriff,
    guardResearch: zugriff,
    guardAnalysisVertraulich: zugriff,
    requireEngine: vi.fn(),
  };
});
// Der Editor (Tiptap) ist für die Bezeichnung nicht nötig.
vi.mock('../subsumtion-document', () => ({
  SubsumtionDocument: ({ onTextChange }: { onTextChange: (text: string) => void }) => (
    <button type="button" onClick={() => onTextChange('Sachverhalt')}>
      Text eingeben
    </button>
  ),
}));

import { SUBSUMTION_TEXT_LIMITS as LIMITS } from '@/lib/text-limits';
import type { MarkingDTO } from '../_ui';
import { addManualMarkingAction, updateMarkingAction } from '../actions';
import { MarkingPanel } from '../marking-panel';
import { NewMarkingPanel } from '../new-marking-panel';
import { ResearchComposer } from '../research-composer';
import { SubsumtionCompose } from '../subsumtion-compose';

const CLIENT_ID = '11111111-1111-4111-8111-111111111111';
const ANALYSIS_ID = '33333333-3333-4333-8333-333333333333';
const MARKING_ID = '44444444-4444-4444-8444-444444444444';
const start = (run: () => void) => void act(async () => run());

const eingabe = (name: string | RegExp) =>
  screen.getByRole<HTMLInputElement | HTMLTextAreaElement>('textbox', { name });
/** Setzt den Wert ohne `maxLength`, wie eine vorbelegte Angabe. */
const setze = (name: string | RegExp, value: string) =>
  fireEvent.change(eingabe(name), { target: { value } });
async function klick(name: string | RegExp) {
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name }));
  });
}
/** Meldung, die dem Feld für Hilfstechnik zugeordnet ist. */
function feldmeldung(name: string | RegExp): string {
  const feld = eingabe(name);
  if (feld.getAttribute('aria-invalid') !== 'true') return '';
  return document.getElementById(feld.getAttribute('aria-describedby') ?? '')?.textContent ?? '';
}

beforeEach(() => {
  vi.clearAllMocks();
  h.addManualMarking.mockResolvedValue({ markingId: MARKING_ID });
  h.createPromptTemplate.mockResolvedValue({ id: 't-1', title: 'Vorlage', body: 'Auftrag' });
  h.previewResearch.mockResolvedValue({
    anonymizedText: 'Text',
    anonymizedPrompt: null,
    heuristicHits: [],
  });
});

describe('Neue Markierung', () => {
  function zeige(text: string) {
    const onDone = vi.fn();
    render(
      <NewMarkingPanel
        clientId={CLIENT_ID}
        analysisId={ANALYSIS_ID}
        selection={{ start: 5, end: 5 + text.length, text }}
        pending={false}
        start={start}
        onDone={onDone}
      />,
    );
    return onDone;
  }

  it('kürzt die Vorbelegung einer Textstelle mit 201 Zeichen und speichert', async () => {
    const text = `${'a'.repeat(199)} b`;
    const onDone = zeige(text);
    expect(eingabe(/^Begriff/).value).toBe('a'.repeat(199));
    expect(eingabe(/^Begriff/).maxLength).toBe(200);

    await klick('Markierung speichern');
    expect(onDone).toHaveBeenCalledWith({ ok: true, markingId: MARKING_ID });
    // Die markierte Stelle selbst bleibt vollständig.
    expect(h.addManualMarking.mock.calls[0]![1]).toMatchObject({
      start: 5,
      end: 206,
      begriff: 'a'.repeat(199),
    });
  });

  it('zeigt eine Ablehnung des Servers am Feld', async () => {
    const onDone = zeige('Umlage');
    setze(/^Begriff/, 'x'.repeat(201));
    setze(/^Norm/, `§ 1 AO, ${'y'.repeat(201)}`);
    await klick('Markierung speichern');

    expect(onDone).toHaveBeenCalledWith(expect.objectContaining({ ok: false }));
    expect(h.addManualMarking).not.toHaveBeenCalled();
    expect(feldmeldung(/^Begriff/)).toBe('Höchstens 200 Zeichen.');
    expect(feldmeldung(/^Norm/)).toBe('Höchstens 200 Zeichen.');
    expect(feldmeldung('Notiz')).toBe('');

    setze(/^Begriff/, 'Umlage');
    setze(/^Norm/, '');
    await klick('Markierung speichern');
    expect(h.addManualMarking).toHaveBeenCalledTimes(1);
  });
});

describe('Bestehende Markierung', () => {
  const MARKING = {
    id: MARKING_ID,
    start: 0,
    end: 6,
    matchedText: 'Umlage',
    herkunft: 'MANUELL',
    begriff: 'Umlage',
    normAnker: [],
    normRefs: null,
    status: 'OFFEN',
    notiz: 'n'.repeat(4001),
    delegation: null,
  } as unknown as MarkingDTO;

  function zeige() {
    render(
      <MarkingPanel
        clientId={CLIENT_ID}
        analysisId={ANALYSIS_ID}
        marking={MARKING}
        staffOptions={[]}
        engineConfigured
        pending={false}
        start={start}
        onChanged={vi.fn()}
        onClose={vi.fn()}
        flash={vi.fn()}
      />,
    );
  }

  it('begrenzt Label, Kontrolle und Notiz und nennt das zu lange Feld', async () => {
    zeige();
    expect(eingabe('Label / Kategorie').maxLength).toBe(LIMITS.label);
    expect(eingabe('Kontrolle / Maßnahme').maxLength).toBe(LIMITS.kontrolle);
    expect(eingabe('Notiz').maxLength).toBe(LIMITS.notiz);
    await klick('Speichern');
    expect(h.updateMarking).not.toHaveBeenCalled();
    expect(feldmeldung('Notiz')).toBe('Höchstens 4.000 Zeichen.');
    expect(feldmeldung('Label / Kategorie')).toBe('');
  });

  it('begrenzt Begriff und Definition für den Katalog', async () => {
    zeige();
    await klick('Definieren');
    expect(eingabe('Begriff').maxLength).toBe(LIMITS.begriff);
    expect(eingabe('Definition / Subsumtion').maxLength).toBe(LIMITS.definition);
  });
});

describe('Rechercheauftrag', () => {
  async function zeige() {
    const onDone = vi.fn();
    await act(async () => {
      render(
        <ResearchComposer
          clientId={CLIENT_ID}
          analysisId={ANALYSIS_ID}
          markingId={null}
          pending={false}
          start={start}
          onDone={onDone}
          onClose={vi.fn()}
        />,
      );
    });
    return onDone;
  }

  it('begrenzt Titel, Sachverhalt, Auftrag und Vorlagentitel wie der Server', async () => {
    await zeige();
    expect(eingabe('Titel der Recherche').maxLength).toBe(LIMITS.title);
    expect(eingabe('Sachverhalt für diese Recherche').maxLength).toBe(LIMITS.snippet);
    expect(eingabe(/^Rechercheauftrag/).maxLength).toBe(LIMITS.prompt);
    setze(/^Rechercheauftrag/, 'Auftrag');
    await klick('Als Vorlage');
    expect(eingabe('Titel der Vorlage').maxLength).toBe(LIMITS.templateTitle);

    setze('Titel der Vorlage', 't'.repeat(121));
    await klick('Speichern');
    expect(h.createPromptTemplate).not.toHaveBeenCalled();
    expect(feldmeldung('Titel der Vorlage')).toBe('Höchstens 120 Zeichen.');
  });

  it('nennt den zu langen anonymisierten Text im Dialog', async () => {
    h.previewResearch.mockResolvedValue({
      anonymizedText: 'z'.repeat(40_001),
      anonymizedPrompt: null,
      heuristicHits: [],
    });
    await zeige();
    setze('Sachverhalt für diese Recherche', 'Fakten');
    await klick('Anonymisierte Vorschau');
    await klick('An n8n senden');
    expect(h.sendResearchToN8n).not.toHaveBeenCalled();
    expect(feldmeldung('Anonymisierter Sachverhalt')).toBe('Höchstens 40.000 Zeichen.');
  });
});

describe('Neue Subsumtion', () => {
  function zeige() {
    const props = {
      clientId: CLIENT_ID,
      clientDocuments: [],
      engineConfigured: true,
    } as unknown as Parameters<typeof SubsumtionCompose>[0];
    render(<SubsumtionCompose {...props} />);
  }

  it('kürzt den Titelvorschlag eines Dokuments und nennt ein zu langes Feld', async () => {
    h.readUploadFile.mockResolvedValue({
      ok: true,
      file: new File(['x'], `${'d'.repeat(220)}.txt`, { type: 'text/plain' }),
      bytes: new Uint8Array(),
    });
    h.extractText.mockResolvedValue('Inhalt');
    zeige();
    expect(eingabe('Bezeichnung').maxLength).toBe(LIMITS.title);
    await act(async () => {
      fireEvent.change(document.querySelector('input[type="file"]')!, {
        target: { files: [new File(['x'], 'sachverhalt.txt')] },
      });
    });
    expect(eingabe('Bezeichnung').value).toBe('d'.repeat(200));

    setze('Bezeichnung', 'e'.repeat(201));
    fireEvent.click(screen.getByRole('button', { name: 'Text eingeben' }));
    await klick('Analysieren');
    expect(h.runDeterministicAnalysis).not.toHaveBeenCalled();
    expect(screen.getByText('Bezeichnung: Höchstens 200 Zeichen.')).toBeTruthy();
  });
});

describe('Server-Schema', () => {
  const markierung = { clientId: CLIENT_ID, analysisId: ANALYSIS_ID, start: 0, end: 1 };

  it.each(['begriff', 'label', 'notiz'] as const)(
    'nimmt %s bis zur Höchstlänge an',
    async (feld) => {
      const eingaben = (laenge: number) => ({
        ...markierung,
        begriff: 'Begriff',
        [feld]: 'x'.repeat(laenge),
      });
      expect(await addManualMarkingAction(eingaben(LIMITS[feld]))).toMatchObject({ ok: true });
      expect(await addManualMarkingAction(eingaben(LIMITS[feld] + 1))).toMatchObject({
        ok: false,
        fieldErrors: { [feld]: [expect.stringMatching(/^Höchstens [\d.]+ Zeichen\.$/)] },
      });
    },
  );

  it('nimmt die Kontrolle bis zur Höchstlänge an', async () => {
    const eingaben = (laenge: number) => ({
      clientId: CLIENT_ID,
      analysisId: ANALYSIS_ID,
      markingId: MARKING_ID,
      loaded: {},
      kontrolle: 'x'.repeat(laenge),
    });
    expect(await updateMarkingAction(eingaben(LIMITS.kontrolle))).toEqual({ ok: true });
    expect(await updateMarkingAction(eingaben(LIMITS.kontrolle + 1))).toMatchObject({
      ok: false,
      fieldErrors: { kontrolle: ['Höchstens 2.000 Zeichen.'] },
    });
  });
});
