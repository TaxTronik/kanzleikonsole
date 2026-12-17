'use client';

import {
  ArrowDownLeft,
  ArrowUpRight,
  CheckCircle2,
  Clock3,
  FileText,
  Home,
  Landmark,
  LifeBuoy,
  LoaderCircle,
  Receipt,
  Undo2,
  Upload,
  X,
  type LucideIcon,
} from 'lucide-react';
import { useEffect, useId, useRef, useState, useTransition } from 'react';
import type { BankAnswer, BankCandidate, BankDone, BankList, BankQuestion } from '@taxone/core';
import { fmtDate, fmtEUR, isTanFormat, normalizeTan } from '@taxone/core/client';
import type { ActionResult, BankFetchStep, TaxoneActions } from './actions';
import { Dialog, ErrorNote, Field, useStepFocus } from './bits';
import type { BankUpload } from './inbound-upload';
import { useTaxone } from './config';

/** Antwort des Servers auf einen Schritt beim Abruf direkt bei der Bank. */
type FetchOutcome = ActionResult<BankFetchStep>;

/** Die Anfrage kam nicht beim Server an oder die Antwort nicht zurück. */
const LOST = 'Die Verbindung ist abgebrochen.';

/** Betrag mit Vorzeichen: „+ 120,00 €" für einen Eingang, „− 9,90 €" für eine Abbuchung. */
const signed = (cents: number) => `${cents > 0 ? '+' : '−'} ${fmtEUR(Math.abs(cents))}`;

function Answer({
  title,
  sub,
  icon: Icon,
  suggested = false,
  disabled,
  onClick,
}: {
  title: string;
  sub?: string;
  icon: LucideIcon;
  suggested?: boolean;
  disabled: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      className={`tx1-answer${suggested ? ' is-suggested' : ''}`}
      disabled={disabled}
      onClick={onClick}
    >
      <Icon className="h-5 w-5 shrink-0" aria-hidden />
      <span className="min-w-0">
        <span className="tx1-answer-title">{title}</span>
        {sub ? <span className="tx1-answer-sub">{sub}</span> : null}
      </span>
    </button>
  );
}

/** Die Frage zu einer Buchung, in den Worten der Nutzerin. */
function wording(question: BankQuestion, product: string): { title: string; hint?: string } {
  const incoming = question.amountCents > 0;
  // Rückbuchung und Gegenstück: Einzelheiten nennt der Hinweis des Kerns (`note`).
  // Die gezeigte Buchung ist selbst die Rückbuchung; zurückgebucht wurde eine andere.
  if (question.reversal) return { title: 'Das ist eine Rückbuchung der Bank.' };
  if (question.reversedOn) return { title: 'Diese Zahlung hat die Bank später zurückgebucht.' };
  if (question.kind === 'confirm') {
    return {
      title: incoming
        ? 'Ist das die Zahlung für diese Rechnung?'
        : 'Gehört diese Abbuchung zu diesem Beleg?',
    };
  }
  if (question.kind === 'choose') {
    return {
      title: incoming
        ? 'Welche Rechnung wurde damit bezahlt?'
        : 'Zu welchem Beleg gehört diese Abbuchung?',
    };
  }
  // Abgelehnt oder gelöst, passt aber noch: Etwas Passendes gibt es, nur kein Ja dazu. Die
  // Frage bleibt offen wie die Antworten vorn; „Doch: …" steht zweitrangig darunter (TX1-BNK-001).
  if ((question.declined?.length ?? 0) > 0) {
    return { title: incoming ? 'Wofür kam dieses Geld?' : 'Wozu gehört diese Abbuchung?' };
  }
  return incoming
    ? {
        title: 'Wofür kam dieses Geld?',
        hint: `${product} findet keine offene Rechnung über diesen Betrag.`,
      }
    : { title: 'Zu dieser Abbuchung fehlt der Beleg. Haben Sie ihn?' };
}

/**
 * Fragen zum Kontoauszug, eine nach der anderen (Fachregel TX1-BNK-001). Was
 * taxone eindeutig zuordnen konnte, steht darunter zum Nachsehen und Lösen.
 * Ohne Kontoauszug zeigt der Baustein nichts.
 */
export function BankQuestions({
  list,
  actions,
  onThrowIn,
}: {
  list: BankList;
  actions: Pick<TaxoneActions, 'answerBank' | 'undoBank'>;
  /** Öffnet die Dateiauswahl der Seite: für den Beleg, der zu einer Abbuchung fehlt. */
  onThrowIn: () => void;
}) {
  const { product } = useTaxone();
  // „Später": Die Frage rückt nach hinten und kommt beim nächsten Besuch wieder.
  const [parked, setParked] = useState<readonly string[]>([]);
  const [error, setError] = useState<string | null>(null);
  // Nach „Lösen": ein Hinweis mit „Rückgängig", falls es ein Versehen war.
  const [released, setReleased] = useState<BankDone | null>(null);
  const [pending, startTransition] = useTransition();
  const open = list.questions.filter((question) => !parked.includes(question.id));
  const active = open[0];
  // Mit der Antwort verschwindet der Knopf; die nächste Frage bekommt den Fokus. Vor
  // dem frühen Ende, weil Hooks immer laufen müssen. Antworten auf dem Stapel derselben
  // Seite verschieben ihn nicht: Gezählt wird nur ein Tipp in diesem Block.
  const stepRef = useStepFocus<HTMLDivElement>(active ? `${active.id}:${active.kind}` : 'leer');

  if (list.total === 0) return null;

  const { advisorLabel } = list;

  // Die Seite lädt die Action selbst neu (siehe TaxoneActions); kein zweites Rendern.
  const run = (
    work: () => Promise<{ ok: true } | { ok: false; error: string }>,
    after?: () => void,
  ) =>
    startTransition(async () => {
      setError(null);
      setReleased(null);
      const outcome = await work();
      if (!outcome.ok) return setError(outcome.error);
      after?.();
    });
  const answer = (id: string, input: BankAnswer) => run(() => actions.answerBank(id, input));
  // Rückgängig nach dem Lösen: dieselbe Antwort noch einmal. Eine Frage an die betreuende Stelle stellt taxone nicht zweimal.
  const redo = (entry: BankDone): BankAnswer | null =>
    entry.refId && (entry.kind === 'invoice' || entry.kind === 'inbound')
      ? { type: 'link', refId: entry.refId }
      : entry.kind === 'private'
        ? { type: 'private' }
        : entry.kind === 'reversed'
          ? { type: 'reversed' }
          : null;
  const redoing = released ? redo(released) : null;
  // „Doch: …": was sie zu dieser Buchung abgelehnt oder gelöst hat und noch passt. Zweitrangig, ohne Vorschlag.
  const againAnswers = (question: BankQuestion) =>
    (question.declined ?? []).map((candidate) => (
      <Answer
        key={`doch-${candidate.id}`}
        icon={Undo2}
        title={`Doch: ${candidate.title}`}
        sub={candidate.sub}
        disabled={pending}
        onClick={() => answer(question.id, { type: 'link', refId: candidate.id })}
      />
    ));
  const candidateAnswer = (
    question: BankQuestion,
    candidate: BankCandidate,
    suggested: boolean,
  ) => (
    <Answer
      key={candidate.id}
      icon={candidate.kind === 'invoice' ? Receipt : FileText}
      title={suggested ? `Ja: ${candidate.title}` : candidate.title}
      sub={candidate.sub}
      suggested={suggested}
      disabled={pending}
      onClick={() => answer(question.id, { type: 'link', refId: candidate.id })}
    />
  );

  return (
    <div ref={stepRef} className="mt-3" id="konto">
      {active ? (
        <section className="tx1-ask" aria-label="Frage zum Kontoauszug">
          <header className="tx1-ask-doc">
            <span className="tx1-ask-thumb" aria-hidden>
              {active.amountCents > 0 ? (
                <ArrowDownLeft className="h-6 w-6 text-brand-600" />
              ) : (
                <ArrowUpRight className="h-6 w-6 text-muted" />
              )}
            </span>
            <div className="min-w-0 flex-1">
              <p className="text-xs font-semibold uppercase tracking-wide text-muted">
                {`Vom Konto · ${fmtDate(active.bookingDate)}`}
                {list.questions.length > 1 ? ` · noch ${list.questions.length} Fragen` : ''}
              </p>
              <p className="mt-0.5 break-words text-[17px] font-bold leading-snug text-primary">
                {active.counterparty || (active.amountCents > 0 ? 'Geldeingang' : 'Abbuchung')}
              </p>
              {active.purpose ? (
                <p className="mt-0.5 break-words text-sm text-muted">{active.purpose}</p>
              ) : null}
            </div>
            <p className="tx1-amount shrink-0 whitespace-nowrap">{signed(active.amountCents)}</p>
          </header>

          <div key={`${active.id}:${active.kind}`} className="tx1-ask-body tx1-rise">
            <h2 className="tx1-ask-q">{wording(active, product).title}</h2>
            {(active.note ?? wording(active, product).hint) ? (
              <p className="mt-1 text-sm text-muted">
                {active.note ?? wording(active, product).hint}
              </p>
            ) : null}
            <div className="tx1-answers">
              {active.kind === 'confirm' ? (
                <>
                  {candidateAnswer(active, active.candidates[0]!, true)}
                  <Answer
                    icon={X}
                    title="Nein, etwas anderes"
                    disabled={pending}
                    onClick={() => answer(active.id, { type: 'decline' })}
                  />
                  {againAnswers(active)}
                </>
              ) : active.kind === 'choose' ? (
                <>
                  {active.candidates.map((candidate) => candidateAnswer(active, candidate, false))}
                  <Answer
                    icon={X}
                    title="Keine davon"
                    disabled={pending}
                    onClick={() => answer(active.id, { type: 'decline' })}
                  />
                  {againAnswers(active)}
                </>
              ) : (
                <>
                  {active.reversal || active.reversedOn ? (
                    // Der Hinweis des Kerns verweist auf „Zurückgebucht"; der Titel muss so heißen.
                    // Was mit einer Zahlung an Rechnung oder Beleg geschieht, sagt nur dieser Hinweis:
                    // Eine von Hand vermerkte oder ohne Gegenstück bleibt stehen (TX1-BNK-001).
                    <Answer
                      icon={Undo2}
                      title="Zurückgebucht"
                      sub="Erledigt die Rückbuchung."
                      suggested
                      disabled={pending}
                      onClick={() => answer(active.id, { type: 'reversed' })}
                    />
                  ) : active.amountCents < 0 ? (
                    <Answer
                      icon={Upload}
                      title="Beleg jetzt hineinwerfen"
                      sub={`Foto oder Datei. ${product} ordnet ihn dann selbst zu.`}
                      suggested={!active.declined?.length}
                      disabled={pending}
                      onClick={onThrowIn}
                    />
                  ) : null}
                  <Answer
                    icon={Home}
                    title="Gehört nicht zum Betrieb"
                    sub={
                      active.amountCents > 0
                        ? 'Etwa eine private Einzahlung'
                        : 'Etwa ein privater Einkauf'
                    }
                    disabled={pending}
                    onClick={() => answer(active.id, { type: 'private' })}
                  />
                  <Answer
                    icon={LifeBuoy}
                    title={`${advisorLabel} fragen`}
                    sub={
                      active.amountCents > 0
                        ? 'Wenn Sie nicht wissen, wofür das Geld ist'
                        : 'Wenn es keinen Beleg gibt oder Sie unsicher sind'
                    }
                    disabled={pending}
                    onClick={() => answer(active.id, { type: 'advisor' })}
                  />
                  {againAnswers(active)}
                </>
              )}
            </div>
          </div>

          <div className="tx1-ask-foot">
            <button
              type="button"
              className="tx1-ask-link"
              disabled={pending}
              onClick={() => {
                setError(null);
                setParked((all) => [...all, active.id]);
              }}
            >
              <Clock3 className="h-3.5 w-3.5" aria-hidden />
              Später
            </button>
          </div>
        </section>
      ) : list.questions.length > 0 ? (
        <p className="tx1-ask-notice" role="status" data-step-focus="">
          <Clock3 className="h-4 w-4 shrink-0" aria-hidden />
          {list.questions.length === 1
            ? '1 Buchung vom Konto wartet noch auf Ihre Antwort.'
            : `${list.questions.length} Buchungen vom Konto warten noch auf Ihre Antwort.`}
          <button
            type="button"
            className="tx1-ask-link"
            onClick={() => {
              setError(null);
              setParked([]);
            }}
          >
            Jetzt beantworten
          </button>
        </p>
      ) : (
        <p className="tx1-ask-notice" role="status" data-step-focus="">
          <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden />
          Kontoauszug: Zu keiner Buchung ist eine Frage offen.
        </p>
      )}

      {/* Für Antworten wie fürs „Lösen" darunter; auch, wenn gerade keine Frage offen ist. */}
      {error ? (
        <div className="mt-2">
          <ErrorNote message={error} />
        </div>
      ) : null}

      {list.pending.length > 0 ? (
        <p className="mt-2 text-sm text-muted">
          {list.pending.length === 1
            ? 'Zu 1 Buchung liegt der Beleg schon auf dem Stapel.'
            : `Zu ${list.pending.length} Buchungen liegt der Beleg schon auf dem Stapel.`}{' '}
          Sobald die Fragen dazu beantwortet sind, ordnet {product} zu.
        </p>
      ) : null}

      {released ? (
        <p className="tx1-ask-notice mt-2" role="status">
          <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden />
          <span className="min-w-[12rem] flex-1">
            Gelöst. Die Buchung steht wieder als Frage da.
          </span>
          {redoing ? (
            <button
              type="button"
              className="tx1-ask-link"
              disabled={pending}
              onClick={() => answer(released.id, redoing)}
            >
              <Undo2 className="h-3.5 w-3.5" aria-hidden />
              Rückgängig
            </button>
          ) : null}
        </p>
      ) : null}

      {list.done.length > 0 ? (
        <details className="mt-2">
          <summary className="tx1-ask-link cursor-pointer">
            {`Vom Konto zugeordnet (${list.doneCount})`}
          </summary>
          <ul className="card mt-2 divide-y divide-border-subtle">
            {list.done.map((entry) => (
              <li
                key={entry.id}
                className="flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-2.5 text-sm"
              >
                <span className="w-20 shrink-0 tabular-nums text-muted">
                  {fmtDate(entry.bookingDate)}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block break-words font-semibold text-primary">
                    {entry.counterparty || (entry.amountCents > 0 ? 'Geldeingang' : 'Abbuchung')}
                  </span>
                  <span className="block break-words text-muted">
                    {entry.label}
                    {entry.auto ? ` · von ${product} zugeordnet` : ''}
                  </span>
                </span>
                <span className="shrink-0 whitespace-nowrap tabular-nums">
                  {signed(entry.amountCents)}
                </span>
                <button
                  type="button"
                  className="tx1-ask-link"
                  disabled={pending}
                  onClick={() =>
                    run(
                      () => actions.undoBank(entry.id),
                      () => setReleased(entry),
                    )
                  }
                >
                  <Undo2 className="h-3.5 w-3.5" aria-hidden />
                  Lösen
                </button>
              </li>
            ))}
          </ul>
          {list.doneCount > list.done.length ? (
            <p className="mt-2 text-sm text-muted">{`Gezeigt sind die letzten ${list.done.length}.`}</p>
          ) : null}
        </details>
      ) : null}
    </div>
  );
}

/**
 * „Konto abrufen": holt die Umsätze direkt bei der Bank (Fachregel TX1-BNK-002).
 * Die Nutzerin gibt ihre PIN ein und gibt den Abruf in ihrer Banking-App frei.
 * Die PIN bleibt nur so lange im Feld, bis sie abgeschickt ist.
 */
export function BankFetch({
  connections,
  actions,
  onDone,
}: {
  connections: readonly { id: string; label: string }[];
  actions: Pick<
    TaxoneActions,
    | 'startBankFetch'
    | 'continueBankFetch'
    | 'cancelBankFetch'
    | 'startBankFetchForm'
    | 'continueBankFetchForm'
  >;
  onDone: (summary: BankUpload) => void;
}) {
  const { product } = useTaxone();
  const tanHintId = useId();
  const [connection, setConnection] = useState<{ id: string; label: string } | null>(null);
  const [pin, setPin] = useState('');
  const [tan, setTan] = useState('');
  const [step, setStep] = useState<Exclude<BankFetchStep, { state: 'done' }> | null>(null);
  const [error, setError] = useState<string | null>(null);
  // Beim Nachfragen nach der Freigabe ist die Verbindung abgerissen: Der Abruf wartet, bis sie selbst nachfragt.
  const [lost, setLost] = useState(false);
  const [pending, startTransition] = useTransition();
  // Ein geschlossener Dialog nimmt keine Antwort mehr an.
  const run = useRef(0);

  function close() {
    run.current += 1;
    if (step) void actions.cancelBankFetch(step.ticket);
    setConnection(null);
    setStep(null);
    setPin('');
    setTan('');
    setError(null);
    setLost(false);
  }

  /**
   * Fragt den Server. Reißt die Verbindung ab (Netz weg, neue Version eingespielt),
   * scheitert die Action im Browser selbst: Dann kommt `onLost` statt der Fehlerseite.
   * Wiederholt wird nichts von selbst. Den Fehler nicht protokollieren: Die Anfrage
   * trug PIN oder TAN.
   */
  async function ask(id: number, request: () => Promise<FetchOutcome>, onLost: () => void) {
    let outcome: FetchOutcome;
    try {
      outcome = await request();
    } catch {
      if (id === run.current) onLost();
      return;
    }
    take(id, outcome);
  }

  // PIN und TAN gehen als Formular, wo die Host-Anwendung das anbietet: Argumente
  // einer Server-Aktion stehen im Protokoll des Entwicklungsservers, Formularinhalte nicht.
  function startRequest(connectionId: string, secret: string): Promise<FetchOutcome> {
    if (!actions.startBankFetchForm) return actions.startBankFetch(connectionId, secret);
    const form = new FormData();
    form.set('connectionId', connectionId);
    form.set('pin', secret);
    return actions.startBankFetchForm(form);
  }

  function continueRequest(ticket: string, code?: string): Promise<FetchOutcome> {
    if (!actions.continueBankFetchForm) return actions.continueBankFetch(ticket, code);
    const form = new FormData();
    form.set('ticket', ticket);
    if (code !== undefined) form.set('tan', code);
    return actions.continueBankFetchForm(form);
  }

  /** Nach abgerissener Verbindung: selbst noch einmal nach der Freigabe fragen. */
  function askAgain() {
    if (step?.state !== 'approval') return;
    const id = run.current;
    const { ticket } = step;
    setLost(false);
    startTransition(() =>
      ask(
        id,
        () => continueRequest(ticket),
        () => setLost(true),
      ),
    );
  }

  function take(id: number, outcome: FetchOutcome) {
    if (id !== run.current) {
      if (!outcome.ok) return;
      // Ein abgebrochener Abruf, dessen Antwort noch kam: auf dem Server sofort beenden,
      // statt die Sitzung mit der PIN bis zu zehn Minuten liegen zu lassen.
      if (outcome.data.state !== 'done') {
        void actions.cancelBankFetch(outcome.data.ticket).catch(() => undefined);
        return;
      }
      // Die Umsätze sind schon übernommen: Das soll sie trotzdem erfahren.
      return onDone(outcome.data.summary);
    }
    setLost(false);
    if (!outcome.ok) {
      // Nach einem Fehler beginnt der Abruf von vorn: taxone wiederholt nichts von selbst.
      setStep(null);
      return setError(outcome.error);
    }
    if (outcome.data.state === 'done') {
      const { summary } = outcome.data;
      run.current += 1;
      setConnection(null);
      setStep(null);
      setError(null);
      return onDone(summary);
    }
    setStep(outcome.data);
  }

  // Freigabe in der App: nach der Wartezeit der Bank wieder nachfragen.
  useEffect(() => {
    if (step?.state !== 'approval') return;
    const id = run.current;
    const timer = setTimeout(() => {
      void ask(
        id,
        () => continueRequest(step.ticket),
        () => setLost(true),
      );
    }, step.waitSeconds * 1000);
    return () => clearTimeout(timer);
  }, [step]);

  if (connections.length === 0) return null;

  // Was keine TAN sein kann, geht nicht zur Bank; dieselbe Prüfung macht die Host-Anwendung.
  const tanOk = isTanFormat(tan);
  // Der Hinweis erst, wenn es so nicht passen kann: zu lang oder ein Zeichen, das in keiner TAN steht.
  const tanWrong = !tanOk && (tan.length > 12 || /[^0-9A-Za-z]/.test(tan));

  return (
    <>
      <div className="mt-3 flex flex-wrap gap-2">
        {connections.map((entry) => (
          <button
            key={entry.id}
            type="button"
            className="btn-secondary tx1-btn-lg"
            onClick={() => {
              setError(null);
              setConnection(entry);
            }}
          >
            <Landmark className="h-4 w-4" aria-hidden />
            {connections.length === 1 ? 'Konto abrufen' : `${entry.label} abrufen`}
          </button>
        ))}
      </div>

      {/* Ein Tippen daneben bricht nichts ab: weder die eingetippte PIN noch eine laufende Freigabe. */}
      <Dialog
        open={connection !== null}
        onClose={close}
        title={connection ? `${connection.label} abrufen` : 'Konto abrufen'}
        dismissOnBackdrop={false}
      >
        {step?.state === 'approval' && lost ? (
          // Ticket und Schritt bleiben: Hat sie schon freigegeben, holt „Noch einmal nachfragen" die Umsätze.
          <div className="space-y-4">
            <p className="text-[15px] font-semibold text-primary">
              Bitte geben Sie den Abruf in Ihrer Banking-App frei.
            </p>
            {step.hint ? <p className="break-words text-sm text-muted">{step.hint}</p> : null}
            <ErrorNote message={LOST} />
            <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
              <button type="button" className="btn-secondary tx1-btn-lg" onClick={close}>
                Abbrechen
              </button>
              <button
                type="button"
                className="btn-primary tx1-btn-lg"
                disabled={pending}
                onClick={askAgain}
              >
                Noch einmal nachfragen
              </button>
            </div>
          </div>
        ) : step?.state === 'approval' ? (
          <div role="status">
            <p className="flex items-center gap-3 text-[15px] font-semibold text-primary">
              <LoaderCircle className="h-5 w-5 shrink-0 animate-spin" aria-hidden />
              Bitte geben Sie den Abruf in Ihrer Banking-App frei.
            </p>
            {step.hint ? <p className="mt-2 break-words text-sm text-muted">{step.hint}</p> : null}
            <p className="mt-2 text-sm text-muted">
              {product} fragt alle paar Sekunden nach. Sie müssen hier nichts tun.
            </p>
            <div className="mt-4 flex justify-end">
              <button type="button" className="btn-secondary tx1-btn-lg" onClick={close}>
                Abbrechen
              </button>
            </div>
          </div>
        ) : step?.state === 'tan' ? (
          <form
            className="space-y-4"
            onSubmit={(event) => {
              event.preventDefault();
              // Was keine TAN sein kann, geht nicht zur Bank (isTanFormat).
              if (!tanOk || pending) return;
              const id = run.current;
              const code = tan;
              setTan('');
              setError(null);
              // Abgerissen: Die TAN-Abfrage bleibt; ob die Bank die TAN schon hat, sagt der nächste Versuch.
              startTransition(() =>
                ask(
                  id,
                  () => continueRequest(step.ticket, code),
                  () => setError(`${LOST} Bitte noch einmal versuchen.`),
                ),
              );
            }}
          >
            <Field label="TAN" hint={step.hint}>
              <input
                className="input"
                inputMode="numeric"
                autoComplete="one-time-code"
                autoFocus
                value={tan}
                aria-invalid={tanWrong || undefined}
                aria-describedby={tanWrong ? tanHintId : undefined}
                // Eingefügt oft mit Leerzeichen („123 456"); in der TAN selbst steht keines.
                onChange={(event) => setTan(normalizeTan(event.target.value))}
              />
            </Field>
            {tanWrong ? (
              <p id={tanHintId} className="text-sm text-muted">
                Eine TAN hat 4 bis 12 Ziffern oder Buchstaben, ohne andere Zeichen dazwischen.
              </p>
            ) : null}
            <ErrorNote message={error} />
            <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
              <button type="button" className="btn-secondary tx1-btn-lg" onClick={close}>
                Abbrechen
              </button>
              <button type="submit" className="btn-primary tx1-btn-lg" disabled={pending || !tanOk}>
                {pending ? 'Prüft …' : 'Weiter'}
              </button>
            </div>
          </form>
        ) : (
          <form
            className="space-y-4"
            onSubmit={(event) => {
              event.preventDefault();
              if (!connection) return;
              const id = run.current;
              const secret = pin;
              // Die PIN verlässt das Feld, sobald sie unterwegs ist.
              setPin('');
              setError(null);
              const { id: connectionId } = connection;
              startTransition(() =>
                ask(
                  id,
                  () => startRequest(connectionId, secret),
                  () => setError(`${LOST} Bitte noch einmal versuchen.`),
                ),
              );
            }}
          >
            <Field
              label="PIN Ihres Online-Bankings"
              hint={`${product} gibt die PIN nur an Ihre Bank weiter und speichert sie nicht.`}
            >
              {/*
                „off", nicht „new-password": Dort böten Browser ein erzeugtes Kennwort an, und das
                wäre eine falsche PIN. Die data-Angaben bitten Passwortmanager, das Feld zu übergehen.
                Der Passwortspeicher des Browsers selbst kann trotzdem etwas vorschlagen.
              */}
              <input
                className="input"
                type="password"
                autoComplete="off"
                data-1p-ignore
                data-lpignore="true"
                data-bwignore
                data-form-type="other"
                autoFocus
                value={pin}
                onChange={(event) => setPin(event.target.value)}
              />
            </Field>
            <p className="text-sm text-muted">
              Danach geben Sie den Abruf in Ihrer Banking-App frei. Bitte tippen Sie die PIN
              sorgfältig selbst ein, auch wenn Ihr Browser ein Kennwort vorschlägt: Nach drei
              falschen Eingaben sperrt die Bank den Zugang.
            </p>
            <ErrorNote message={error} />
            <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
              <button type="button" className="btn-secondary tx1-btn-lg" onClick={close}>
                Abbrechen
              </button>
              <button
                type="submit"
                className="btn-primary tx1-btn-lg"
                disabled={pending || pin.length < 4}
              >
                {pending ? 'Verbindet …' : 'Abrufen'}
              </button>
            </div>
          </form>
        )}
      </Dialog>
    </>
  );
}
