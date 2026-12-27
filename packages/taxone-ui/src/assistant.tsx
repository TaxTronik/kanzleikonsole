'use client';

import {
  ArrowRight,
  ArrowUp,
  CheckCircle2,
  LifeBuoy,
  LoaderCircle,
  MessagesSquare,
  Paperclip,
  RotateCcw,
  Square,
  X,
} from 'lucide-react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
} from 'react';
import {
  ASSISTANT_PAGES,
  MAX_ASSISTANT_MESSAGE_CHARS,
  assistantHistory,
  type AssistantFocus,
  type AssistantEvent,
  type AssistantLink,
  type AssistantTurn,
} from '@taxone/core/client';
import { useActions } from './action-call';
import type { ActionResult, TaxoneActions } from './actions';
import { useTaxone } from './config';
import { focusOutside, keepTabInside, returnFocus } from './modal-focus';
import type { TaxonePaths } from './paths';

// ----- Öffnen von überall ------------------------------------------------------

const OPEN_EVENT = 'tx1:assistant';

/** Öffnet das Gespräch mit dem Assistenten; mit `text` wird gleich gefragt. */
export function openAssistant(text?: string): void {
  window.dispatchEvent(new CustomEvent(OPEN_EVENT, { detail: { text } }));
}

// ----- Der Beleg, um den es gerade geht -----------------------------------------

/** Was die Ansicht dem Gespräch mitgibt: Art und Kennung für den Server, die Beschriftung nur für die Anzeige. */
type FocusNow = AssistantFocus & { label: string };

const FOCUS_EVENT = 'tx1:assistant-focus';
// Die Ansicht mit dem Beleg und das Gespräch im Rahmen kennen einander nicht; sie teilen diesen Merker.
let focusNow: FocusNow | null = null;

/**
 * Meldet dem Assistenten den Beleg, den die Nutzerin gerade vor sich hat. Die
 * Ansicht ruft das mit dem offenen Beleg auf; verlässt sie ihn, gilt er nicht mehr.
 */
export function useAssistantFocus(focus: FocusNow | null): void {
  const kind = focus?.kind ?? null;
  const id = focus?.id ?? null;
  const label = focus?.label ?? '';
  useEffect(() => {
    if (!kind || !id) return;
    const mine: FocusNow = { kind, id, label };
    focusNow = mine;
    window.dispatchEvent(new Event(FOCUS_EVENT));
    return () => {
      if (focusNow !== mine) return;
      focusNow = null;
      window.dispatchEvent(new Event(FOCUS_EVENT));
    };
  }, [kind, id, label]);
}

/** Adresse hinter einer Schaltfläche des Assistenten. Unbekanntes führt nirgendwohin. */
function hrefOf(link: AssistantLink, paths: TaxonePaths): string | null {
  const target = (paths as Record<string, unknown>)[link.target];
  if (typeof target === 'string') return target;
  if (typeof target === 'function' && 'refId' in link)
    return (target as (id: string) => string)(link.refId);
  // Seiten ohne Kennung, die eine Funktion sind (etwa der Monatslauf), ohne Angabe aufrufen.
  // Seiten eines Belegs nie ohne Kennung: Die stehen nicht in ASSISTANT_PAGES.
  if (typeof target === 'function' && !('refId' in link) && link.target in ASSISTANT_PAGES) {
    return (target as () => string)();
  }
  return null;
}

/** Wie die Seite heißt, auf der die Nutzerin gerade ist; der Assistent bekommt nur diesen Namen. */
function pageLabel(pathname: string, paths: TaxonePaths): string | undefined {
  const pages: [string, string][] = [
    // „Feste Termine" vor „Heute": /heute/plan beginnt mit /heute.
    [paths.plan, 'Feste Termine'],
    [paths.today, 'Heute (Tagesfrage)'],
    [paths.monthly(), 'Monatslauf'],
    [paths.inbound, 'Belege'],
    [paths.newInvoice, 'Rechnung schreiben'],
    [paths.invoices, 'Rechnungen'],
    [paths.newOffer, 'Angebot schreiben'],
    [paths.offers, 'Angebote'],
    [paths.customers, 'Kunden'],
    [paths.catalog, 'Leistungen'],
    [paths.travel, 'Fahrten'],
    [paths.accounts, 'Konten'],
    [paths.health, 'Alles in Ordnung?'],
    [paths.design, 'Rechnungsdesign'],
    [paths.settings, 'Einstellungen'],
    [paths.questions, 'Fragen'],
    [paths.help, 'Hilfe'],
    [paths.setup, 'Einrichtung'],
    [paths.advisor, 'Betreuung'],
  ];
  if (pathname === paths.home || `${pathname}/` === paths.home) return 'Startseite';
  // Unter /belege liegen ihre eigenen Rechnungen und Angebote. „Belege" heißt für den
  // Assistenten der Stapel dessen, was andere ihr gestellt haben; das darf er nicht verwechseln.
  const documents = paths.document('');
  if (pathname.startsWith(documents)) {
    return pathname.replace(/\/$/, '').endsWith('/bearbeiten')
      ? 'Entwurf einer eigenen Rechnung oder eines Angebots'
      : 'eigene Rechnung oder Angebot';
  }
  // Ein einzelnes Angebot liegt unter „Angebote", nicht unter /belege.
  if (pathname.startsWith(`${paths.offers}/`) && pathname !== paths.newOffer) {
    return pathname.replace(/\/$/, '').endsWith('/bearbeiten')
      ? 'Entwurf eines eigenen Angebots'
      : 'eigenes Angebot';
  }
  return pages.find(([prefix]) => pathname === prefix || pathname.startsWith(`${prefix}/`))?.[1];
}

// ----- Antwort im Entstehen lesen ----------------------------------------------

/**
 * Schickt den Verlauf und liest die Antwort Zeile für Zeile (ein Ereignis je
 * Zeile). Endet die Antwort ohne `done`, meldet die Funktion selbst eine Störung.
 */
async function streamAssistant(
  url: string,
  body: { messages: AssistantTurn[]; page?: string; focus?: AssistantFocus },
  onEvent: (event: AssistantEvent) => void,
  signal: AbortSignal,
): Promise<void> {
  let response: Response;
  try {
    response = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal,
    });
  } catch {
    if (!signal.aborted) onEvent({ type: 'error', message: 'Die Verbindung ist abgebrochen.' });
    return;
  }
  if (!response.ok || !response.body) {
    let message = 'Der Assistent kann gerade nicht antworten.';
    try {
      const data = (await response.json()) as { error?: unknown };
      if (typeof data.error === 'string') message = data.error;
    } catch {
      // Keine lesbare Meldung: Es bleibt bei der allgemeinen.
    }
    onEvent({ type: 'error', message });
    return;
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let finished = false;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let end = buffer.indexOf('\n');
      while (end >= 0) {
        const line = buffer.slice(0, end).trim();
        buffer = buffer.slice(end + 1);
        end = buffer.indexOf('\n');
        if (!line) continue;
        try {
          const event = JSON.parse(line) as AssistantEvent;
          if (event.type === 'done' || event.type === 'error') finished = true;
          onEvent(event);
        } catch {
          // Eine unlesbare Zeile hält die folgenden nicht auf.
        }
      }
    }
  } catch {
    if (signal.aborted) return;
  }
  if (!finished && !signal.aborted) {
    onEvent({ type: 'error', message: 'Die Antwort ist abgebrochen.' });
  }
}

// ----- Gespräch ----------------------------------------------------------------

interface Message {
  id: number;
  role: 'user' | 'assistant';
  text: string;
  links: AssistantLink[];
  /** Was der Assistent gerade nachsieht. */
  working?: string | null;
  /** Störung statt Antwort. */
  failed?: string;
  /** Die Frage ging stattdessen an die betreuende Stelle. */
  handed?: boolean;
  /** Warum das Abgeben scheiterte; steht neben der Störung, die bleibt. */
  handOverError?: string;
  /** Wie oft das Abgeben gescheitert ist; so zeigt ein erneutes Scheitern aus demselben Grund etwas Neues. */
  handOverTries?: number;
  /** Der Assistent hat die Frage in dieser Antwort schon abgegeben; ein zweites Abgeben entfällt. */
  handedByAssistant?: boolean;
  /** Die Nutzerin hat die Antwort angehalten, bevor sie fertig war. */
  stopped?: boolean;
  /** Kennungen der Entwürfe, die der Assistent in dieser Antwort angelegt hat (nicht bloß angeboten). */
  createdDrafts?: string[];
  /** Beleg, den die Seite beim Absenden zeigte. */
  focusId?: string;
}

/** Was der Verlauf von einer Nachricht braucht. */
export type HistoryMessage = Pick<
  Message,
  'role' | 'text' | 'failed' | 'handed' | 'handedByAssistant' | 'stopped' | 'createdDrafts'
>;

/**
 * Der Verlauf, wie er an den Assistenten geht (ohne die neue Frage). Eine
 * gescheiterte oder angehaltene Antwort mit Text bleibt darin, als
 * „(unvollständig)" oder „(angehalten)" vermerkt: Sonst fehlte dem Assistenten,
 * was er schon gesagt hat. Hat sie schon etwas bewirkt, erfährt er das als kurze
 * Notiz, damit er die Frage nicht ein zweites Mal abgibt und keinen zweiten
 * Entwurf anlegt. Gekürzt wird nur ihr Text, nie Vermerk und Notizen; die
 * Obergrenze je Wortmeldung schnitte sonst gerade sie ab. Gescheiterte und
 * angehaltene Antworten ohne Text und ohne Wirkung fehlen.
 */
export function historyOf(messages: readonly HistoryMessage[]): AssistantTurn[] {
  return messages.flatMap((message): AssistantTurn[] => {
    const said = message.text.trim();
    const mark = message.failed ? '(unvollständig)' : message.stopped ? '(angehalten)' : null;
    // Eine fertige Antwort sagt selbst, was sie bewirkt hat; sie geht unverändert hinaus, solange sie in die Obergrenze passt.
    if (!mark && said.length <= MAX_ASSISTANT_MESSAGE_CHARS) {
      return said !== '' ? [{ role: message.role, text: message.text }] : [];
    }
    const notes = [
      message.handedByAssistant || message.handed
        ? 'Die Frage ist schon an die Betreuung abgegeben.'
        : null,
      ...(message.createdDrafts ?? []).map((id) => `Der Entwurf ist schon angelegt (id ${id}).`),
    ].filter((note): note is string => note !== null);
    if (said === '') return notes.length > 0 ? [{ role: message.role, text: notes.join(' ') }] : [];
    const tail = [mark, ...notes].filter((part): part is string => part !== null).join(' ');
    const room = MAX_ASSISTANT_MESSAGE_CHARS - (tail ? tail.length + 1 : 0);
    const kept = said.slice(0, Math.max(0, room)).trimEnd();
    return [{ role: message.role, text: [kept, tail].filter((part) => part !== '').join(' ') }];
  });
}

/**
 * Die Antwort nach dem Abgeben: abgegeben, oder die Störung bleibt stehen und der
 * Grund des Scheiterns kommt getrennt dazu, die Versuche gezählt. Ein neuer
 * Versuch bleibt möglich (siehe `handOverOffer`).
 */
export function afterHandOver<
  T extends Pick<Message, 'failed' | 'handed' | 'handOverError' | 'handOverTries'>,
>(message: T, result: ActionResult): T {
  return result.ok
    ? { ...message, handed: true }
    : { ...message, handOverError: result.error, handOverTries: (message.handOverTries ?? 0) + 1 };
}

/**
 * Der Grund des Scheiterns, wie er unter der Störung steht. Ab dem zweiten
 * Versuch mit dessen Nummer: Derselbe Grund (etwa die belegte Datenbank) käme
 * sonst wortgleich zurück, und nichts zeigte oder sagte an, dass der Versuch lief.
 */
export function handOverReason(
  message: Pick<Message, 'handOverError' | 'handOverTries'>,
): string | null {
  if (!message.handOverError) return null;
  const tries = message.handOverTries ?? 1;
  return tries > 1 ? `${tries}. Versuch: ${message.handOverError}` : message.handOverError;
}

/**
 * Der Knopf unter einer Störung: „An … abgeben", nach einem gescheiterten Versuch
 * „Noch einmal versuchen". Der Grund kann vorübergehend sein (die Verbindung, zu
 * viele offene Fragen, bis sie welche zurücknimmt); dieselbe offene Frage legt der
 * Kern kein zweites Mal an. Keiner, wo nicht abgegeben wird (`canHandOver` false,
 * etwa für die angemeldete Betreuung).
 */
export function handOverOffer(
  message: Pick<Message, 'handOverError'>,
  canHandOver: boolean,
): 'ask' | 'again' | null {
  if (!canHandOver) return null;
  return message.handOverError ? 'again' : 'ask';
}

/**
 * Erkennt in den Ereignissen einer Antwort die Entwürfe, die ein Werkzeug
 * angelegt hat. Die Schaltflächen eines Werkzeugs kommen nach seinem `working`;
 * meldet es danach `changed`, hat es die Entwürfe darunter angelegt. Das
 * Anbieten einer Seite zeigt denselben Knopf für einen vorhandenen Entwurf,
 * meldet aber keine Änderung. Liefert bei `changed` deren Kennungen, sonst nichts.
 */
export function draftsCreated(): (event: AssistantEvent) => string[] {
  let links: AssistantLink[] = [];
  return (event) => {
    if (event.type === 'working') links = [];
    else if (event.type === 'link') links.push(event.link);
    else if (event.type === 'changed') {
      const drafts = links.flatMap((link) =>
        link.target === 'editDocument' && 'refId' in link ? [link.refId] : [],
      );
      links = [];
      return drafts;
    }
    return [];
  };
}

const FOCUS_SUGGESTIONS = [
  'Was ist das für ein Beleg?',
  'Was fehlt hier noch?',
  'Ich weiß nicht, wofür das war.',
];

/** Führt zum Abgeben einer Frage an die Betreuung. */
const TAX_SUGGESTION = 'Ich habe eine Frage zur Steuer.';

const SUGGESTIONS = [
  'Was ist als Nächstes dran?',
  'Mache ich alles richtig?',
  'Ich möchte eine Rechnung schreiben.',
  TAX_SUGGESTION,
];

/**
 * Die Vorschläge im leeren Blatt: zum Beleg im Blick oder allgemein. Wo nicht
 * abgegeben wird (`canHandOver` false, etwa für die angemeldete Betreuung),
 * fehlt die Frage zur Steuer; der Assistent könnte sie nur ablehnen.
 */
export function suggestionsFor(hasFocus: boolean, canHandOver: boolean): readonly string[] {
  if (hasFocus) return FOCUS_SUGGESTIONS;
  return canHandOver
    ? SUGGESTIONS
    : SUGGESTIONS.filter((suggestion) => suggestion !== TAX_SUGGESTION);
}

/**
 * Das Gespräch mit dem Assistenten als Blatt am Rand. Die Host-Anwendung setzt
 * es einmal in ihren Rahmen; geöffnet wird es von überall mit `openAssistant`.
 * Antwortet der Assistent nicht, lässt sich die Frage mit einem Tipp abgeben.
 * `canHandOver={false}` (etwa für die angemeldete Betreuung, die selbst keine
 * Fragen an sich stellt): Eine Störung steht dann ohne diesen Knopf da, und das
 * leere Blatt bietet das Weitergeben nicht an.
 */
export function AssistantDrawer({
  actions: hostActions,
  canHandOver = true,
}: {
  actions: Pick<TaxoneActions, 'askAdvisor'>;
  canHandOver?: boolean;
}) {
  const actions = useActions(hostActions);
  const router = useRouter();
  const pathname = usePathname();
  const { paths, advisorLabel, assistant, product } = useTaxone();
  const [open, setOpen] = useState(false);
  const [messages, setMessages] = useState<Message[]>([]);
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState(false);
  const [handing, setHanding] = useState(false);
  const [focus, setFocus] = useState<FocusNow | null>(focusNow);
  const nextId = useRef(1);
  const abort = useRef<AbortController | null>(null);
  const log = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const sheet = useRef<HTMLElement>(null);
  // Der zuletzt getippte Knopf zum Abgeben; nach einem gescheiterten Versuch kehrt der Fokus dorthin zurück.
  const handButton = useRef<HTMLButtonElement | null>(null);
  // Der Verlauf, wie er beim Absenden gilt; `send` soll nicht bei jeder Antwort neu entstehen.
  const current = useRef<Message[]>([]);
  current.current = messages;

  const patchLast = useCallback((change: (message: Message) => Message) => {
    setMessages((all) => {
      const last = all.at(-1);
      return last && last.role === 'assistant' ? [...all.slice(0, -1), change(last)] : all;
    });
  }, []);

  const send = useCallback(
    (raw: string) => {
      const text = raw.trim().slice(0, MAX_ASSISTANT_MESSAGE_CHARS);
      if (!text || abort.current) return;
      // Gekürzt wie im Kern: Ein langes Gespräch scheitert so nicht an einer Obergrenze.
      const history = assistantHistory([...historyOf(current.current), { role: 'user', text }]);
      // Es zählt der Beleg beim Absenden, nicht der beim Abgeben: Das Gespräch bleibt über Seitenwechsel offen.
      const focusId = focusNow?.id;
      setMessages((all) => [
        ...all,
        { id: nextId.current++, role: 'user', text, links: [], ...(focusId ? { focusId } : {}) },
        { id: nextId.current++, role: 'assistant', text: '', links: [], working: 'Denkt nach …' },
      ]);
      setDraft('');
      setBusy(true);
      const controller = new AbortController();
      abort.current = controller;
      const page = pageLabel(pathname, paths);
      const createdBy = draftsCreated();
      void streamAssistant(
        paths.assistant,
        {
          messages: history,
          ...(page ? { page } : {}),
          // Vom Beleg gehen nur Art und Kennung mit; den Rest liest der Server selbst nach.
          ...(focusNow ? { focus: { kind: focusNow.kind, id: focusNow.id } } : {}),
        },
        (event) => {
          const drafts = createdBy(event);
          if (event.type === 'text') {
            patchLast((message) => ({
              ...message,
              text: message.text + event.delta,
              working: null,
            }));
          } else if (event.type === 'working') {
            patchLast((message) => ({ ...message, working: event.label }));
          } else if (event.type === 'link') {
            patchLast((message) =>
              message.links.some(
                (link) =>
                  link.target === event.link.target &&
                  JSON.stringify(link) === JSON.stringify(event.link),
              )
                ? message
                : { ...message, links: [...message.links, event.link] },
            );
          } else if (event.type === 'changed') {
            if (event.handed || drafts.length > 0) {
              patchLast((message) => ({
                ...message,
                ...(event.handed ? { handedByAssistant: true } : {}),
                ...(drafts.length > 0
                  ? { createdDrafts: [...(message.createdDrafts ?? []), ...drafts] }
                  : {}),
              }));
            }
            router.refresh();
          } else if (event.type === 'error') {
            patchLast((message) => ({ ...message, working: null, failed: event.message }));
          } else {
            patchLast((message) => ({ ...message, working: null }));
          }
        },
        controller.signal,
      ).finally(() => {
        if (abort.current === controller) abort.current = null;
        patchLast((message) => ({ ...message, working: null }));
        setBusy(false);
      });
    },
    [paths, pathname, patchLast, router],
  );

  // Öffnen von überall; mit Text wird gleich gefragt.
  useEffect(() => {
    const onOpen = (event: Event) => {
      setOpen(true);
      const text = (event as CustomEvent<{ text?: string }>).detail?.text;
      if (text) send(text);
    };
    window.addEventListener(OPEN_EVENT, onOpen);
    return () => window.removeEventListener(OPEN_EVENT, onOpen);
  }, [send]);

  // Der Beleg, den die Ansicht dahinter gerade zeigt.
  useEffect(() => {
    const onFocus = () => setFocus(focusNow);
    onFocus();
    window.addEventListener(FOCUS_EVENT, onFocus);
    return () => window.removeEventListener(FOCUS_EVENT, onFocus);
  }, []);

  // Offen: Eingabe bereit, Escape schließt, Tab bleibt im Blatt, die Seite dahinter rollt nicht mit.
  // Zu: Der Fokus geht zurück, wo er vorher war (etwa auf „Fragen"), nicht auf die Seite als Ganzes.
  useEffect(() => {
    if (!open) return;
    const opener = focusOutside(sheet.current);
    const onKey = (event: globalThis.KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false);
      keepTabInside(sheet.current, event);
    };
    document.addEventListener('keydown', onKey);
    const overflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    input.current?.focus();
    return () => {
      document.removeEventListener('keydown', onKey);
      document.body.style.overflow = overflow;
      returnFocus(opener);
    };
  }, [open]);

  // Immer das Neueste zeigen.
  useEffect(() => {
    const element = log.current;
    if (element) element.scrollTop = element.scrollHeight;
  }, [messages, open]);

  // Nach dem Abgeben bleibt der Fokus im Dialog. Gesperrt verliert der Knopf ihn (Chromium): Steht er nach
  // einem gescheiterten Versuch noch da, zurück auf ihn; ist er verschwunden (abgegeben), ins Gespräch.
  useEffect(() => {
    if (handing || !sheet.current || sheet.current.contains(document.activeElement)) return;
    if (handButton.current?.isConnected) handButton.current.focus();
    else log.current?.focus({ preventScroll: true });
  }, [handing]);

  if (!assistant) return null;

  const stop = () => {
    if (!abort.current) return;
    abort.current.abort();
    abort.current = null;
    // Die laufende Antwort ist die letzte; sie geht als angehalten in den Verlauf.
    patchLast((message) => ({ ...message, stopped: true }));
  };

  const reset = () => {
    stop();
    setMessages([]);
    setDraft('');
    input.current?.focus();
  };

  /** Der Assistent hat nicht geantwortet: die Frage stattdessen abgeben. */
  const handOver = async (index: number) => {
    const asked = messages
      .slice(0, index)
      .filter((message) => message.role === 'user')
      .at(-1);
    if (!asked) return;
    setHanding(true);
    // Mit dem Beleg von damals, damit die Betreuung weiß, worum es ging.
    // Reißt die Verbindung ab, bleibt der Knopf für einen neuen Versuch (statt gesperrt zu hängen).
    const result = await actions
      .askAdvisor({
        text: asked.text.slice(0, 1000),
        ...(asked.focusId ? { refId: asked.focusId } : {}),
      })
      .catch(
        (): ActionResult => ({
          ok: false,
          error: 'Die Verbindung ist abgebrochen. Bitte versuchen Sie es noch einmal.',
        }),
      );
    setHanding(false);
    setMessages((all) =>
      all.map((message, position) =>
        position === index ? afterHandOver(message, result) : message,
      ),
    );
    if (result.ok) router.refresh();
  };

  const submit = (event: FormEvent) => {
    event.preventDefault();
    send(draft);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      send(draft);
    }
  };

  if (!open) return null;
  return (
    <>
      <div className="tx1-chat-backdrop" onClick={() => setOpen(false)} aria-hidden />
      <aside
        ref={sheet}
        className="tx1-chat"
        role="dialog"
        aria-modal="true"
        aria-label={`${product} fragen`}
      >
        <header className="tx1-chat-head">
          <span className="tx1-chat-orb" aria-hidden>
            <MessagesSquare className="h-5 w-5" strokeWidth={2.2} />
          </span>
          <div className="min-w-0 flex-1">
            <p className="tx1-chat-title">{product} fragen</p>
            <p className="tx1-chat-sub">Hier antwortet ein Computerprogramm. Es kann sich irren.</p>
          </div>
          {messages.length > 0 ? (
            <button
              type="button"
              className="icon-action"
              onClick={reset}
              aria-label="Neu beginnen"
              title="Neu beginnen"
            >
              <RotateCcw className="h-4 w-4" aria-hidden />
            </button>
          ) : null}
          <button
            type="button"
            className="icon-action"
            onClick={() => setOpen(false)}
            aria-label="Schließen"
            title="Schließen"
          >
            <X className="h-5 w-5" aria-hidden />
          </button>
        </header>

        {/* Vorgelesen wird die fertige Antwort, nicht jedes Stück im Entstehen. */}
        {/* tabIndex -1: Ziel des Fokus, wenn ein angetippter Vorschlag verschwindet. */}
        <div ref={log} className="tx1-chat-log" tabIndex={-1} aria-live="polite" aria-busy={busy}>
          {messages.length === 0 ? (
            <div className="tx1-chat-empty">
              <p className="tx1-chat-hello">Was möchten Sie wissen?</p>
              <p className="tx1-chat-hint">
                Fragen Sie in Ihren Worten oder sagen Sie, was Sie brauchen. Was mit der Steuer zu
                tun hat, beantwortet {advisorLabel}
                {canHandOver ? '; ich gebe die Frage gern weiter.' : '.'}
              </p>
              <div className="tx1-chat-chips">
                {suggestionsFor(focus !== null, canHandOver).map((suggestion) => (
                  <button
                    key={suggestion}
                    type="button"
                    className="tx1-chat-chip"
                    onClick={(event) => {
                      send(suggestion);
                      // Der Vorschlag verschwindet; der Fokus soll im Dialog bleiben. Mit der
                      // Tastatur ins Eingabefeld, angetippt ins Gespräch, damit am Handy keine
                      // Tastatur aufspringt.
                      if (event.detail === 0) input.current?.focus();
                      else log.current?.focus({ preventScroll: true });
                    }}
                  >
                    {suggestion}
                  </button>
                ))}
              </div>
            </div>
          ) : null}

          {messages.map((message, index) =>
            message.role === 'user' ? (
              <p key={message.id} className="tx1-chat-msg is-user">
                {message.text}
              </p>
            ) : (
              <div key={message.id} className="tx1-chat-turn">
                {message.text ? <p className="tx1-chat-msg is-assistant">{message.text}</p> : null}
                {message.working ? (
                  <p className="tx1-chat-working" role="status">
                    <LoaderCircle className="h-4 w-4 animate-spin" aria-hidden />
                    {message.working}
                  </p>
                ) : null}
                {message.links.length > 0 ? (
                  <div className="tx1-chat-links">
                    {message.links.map((link) => {
                      const href = hrefOf(link, paths);
                      return href ? (
                        <Link
                          key={`${link.target}:${'refId' in link ? link.refId : ''}`}
                          href={href}
                          className="tx1-chat-link"
                          onClick={() => setOpen(false)}
                        >
                          {link.label}
                          <ArrowRight className="h-4 w-4" aria-hidden />
                        </Link>
                      ) : null;
                    })}
                  </div>
                ) : null}
                {message.handed ? (
                  <p className="tx1-ask-notice" role="status">
                    <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden />
                    <span className="min-w-[10rem] flex-1">
                      Abgegeben. Die Antwort erscheint unter „Fragen".
                    </span>
                    <Link
                      href={paths.questions}
                      className="tx1-ask-link shrink-0"
                      onClick={() => setOpen(false)}
                    >
                      Ansehen
                    </Link>
                  </p>
                ) : (message.failed || message.stopped) && message.handedByAssistant ? (
                  // Der Assistent hat sie vor der Störung oder dem Anhalten schon abgegeben: kein zweites Abgeben anbieten.
                  <p className="tx1-ask-notice" role="status">
                    <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden />
                    <span className="min-w-[10rem] flex-1">
                      {`${message.failed ? `${message.failed} ` : ''}Ihre Frage ist schon abgegeben; die Antwort erscheint unter „Fragen".`}
                    </span>
                    <Link
                      href={paths.questions}
                      className="tx1-ask-link shrink-0"
                      onClick={() => setOpen(false)}
                    >
                      Ansehen
                    </Link>
                  </p>
                ) : message.failed && !handOverOffer(message, canHandOver) ? (
                  // Abgeben geht hier nicht (Betreuung): die Störung ohne Knopf.
                  <div className="tx1-chat-failed" role="alert">
                    <p>{message.failed}</p>
                  </div>
                ) : message.failed ? (
                  // Ist das Abgeben gescheitert, steht der Grund daneben, je Versuch neu eingehängt und
                  // ab dem zweiten mit Nummer, damit die Meldung ihn ansagt. Der Knopf bleibt; der Fokus
                  // kehrt nach dem Versuch auf ihn zurück.
                  <div className="tx1-chat-failed" role="alert">
                    <p>
                      {message.handOverError
                        ? message.failed
                        : `${message.failed} Ihre Frage geht nicht verloren:`}
                    </p>
                    {message.handOverError ? (
                      <p key={message.handOverTries} className="mt-2">
                        {handOverReason(message)}
                      </p>
                    ) : null}
                    <button
                      type="button"
                      className="btn-secondary mt-2"
                      disabled={handing}
                      onClick={(event) => {
                        handButton.current = event.currentTarget;
                        void handOver(index);
                      }}
                    >
                      <LifeBuoy className="h-4 w-4" aria-hidden />
                      {handOverOffer(message, canHandOver) === 'again'
                        ? 'Noch einmal versuchen'
                        : `An ${advisorLabel} abgeben`}
                    </button>
                  </div>
                ) : null}
              </div>
            ),
          )}
        </div>

        {focus ? (
          <p className="tx1-chat-focus">
            <Paperclip className="h-3.5 w-3.5 shrink-0" aria-hidden />
            <span className="min-w-0 break-words">Es geht um: {focus.label}</span>
          </p>
        ) : null}
        <form className="tx1-chat-form" onSubmit={submit}>
          <label htmlFor="tx1-chat-input" className="sr-only">
            Ihre Frage
          </label>
          <textarea
            id="tx1-chat-input"
            ref={input}
            className="tx1-chat-input"
            rows={2}
            maxLength={MAX_ASSISTANT_MESSAGE_CHARS}
            placeholder="Ihre Frage …"
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            onKeyDown={onKeyDown}
          />
          {busy ? (
            <button
              type="button"
              className="tx1-chat-send"
              onClick={stop}
              aria-label="Antwort anhalten"
              title="Anhalten"
            >
              <Square className="h-4 w-4" aria-hidden />
            </button>
          ) : (
            <button
              type="submit"
              className="tx1-chat-send"
              disabled={!draft.trim()}
              aria-label="Frage senden"
              title="Senden"
            >
              <ArrowUp className="h-5 w-5" strokeWidth={2.4} aria-hidden />
            </button>
          )}
        </form>
      </aside>
    </>
  );
}

// ----- Einstiege ---------------------------------------------------------------

/**
 * Knopf für die Kopfleiste. Mit Assistent öffnet er das Gespräch, ohne führt er
 * zur Seite „Fragen". Der Punkt zeigt eine Antwort, die noch niemand gesehen hat.
 */
export function AssistantButton({ unseen = 0 }: { unseen?: number }) {
  const { paths, assistant } = useTaxone();
  const label = unseen > 0 ? 'Fragen: Es gibt eine neue Antwort' : undefined;
  const content = (
    <>
      <MessagesSquare className="h-4 w-4" aria-hidden />
      <span className="tx1-ask-pill-label">Fragen</span>
      {unseen > 0 ? <span className="tx1-dot" aria-hidden /> : null}
    </>
  );
  // Eine neue Antwort steht auf der Seite „Fragen"; dorthin führt der Knopf dann zuerst.
  if (!assistant || unseen > 0) {
    return (
      <Link href={paths.questions} className="tx1-ask-pill" aria-label={label}>
        {content}
      </Link>
    );
  }
  return (
    <button
      type="button"
      className="tx1-ask-pill"
      aria-label={label}
      onClick={() => openAssistant()}
    >
      {content}
    </button>
  );
}

/** Zeile auf der Startseite: fragen statt suchen. Ohne Assistent führt sie zur Seite „Fragen". */
export function AskBar({ className = '' }: { className?: string }) {
  const { paths, advisorLabel, assistant, product } = useTaxone();
  const inner = (
    <>
      <span className="tx1-askbar-icon" aria-hidden>
        <MessagesSquare className="h-5 w-5" strokeWidth={2.2} />
      </span>
      <span className="min-w-0 flex-1 text-left">
        <span className="tx1-askbar-title block">
          {assistant
            ? `Etwas unklar? Fragen Sie ${product}.`
            : 'Etwas unklar? Geben Sie Ihre Frage ab.'}
        </span>
        <span className="tx1-askbar-sub block">
          {assistant
            ? '„Was ist als Nächstes dran?" oder „Schreib eine Rechnung an …"'
            : `${advisorLabel} antwortet Ihnen hier in ${product}.`}
        </span>
      </span>
      <ArrowRight className="h-5 w-5 shrink-0 text-muted" aria-hidden />
    </>
  );
  return assistant ? (
    <button type="button" className={`tx1-askbar ${className}`} onClick={() => openAssistant()}>
      {inner}
    </button>
  ) : (
    <Link href={paths.questions} className={`tx1-askbar ${className}`}>
      {inner}
    </Link>
  );
}
