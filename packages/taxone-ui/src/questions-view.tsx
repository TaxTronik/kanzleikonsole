'use client';

import {
  CheckCircle2,
  Hourglass,
  LifeBuoy,
  MessagesSquare,
  Paperclip,
  Send,
  Undo2,
} from 'lucide-react';
import Link from 'next/link';
import { useEffect, useRef, useState, useTransition } from 'react';
import type { QuestionList } from '@taxone/core';
import {
  MAX_ANSWER_CHARS,
  MAX_QUESTION_CHARS,
  dayInGermany,
  fmtDate,
  questionOpen,
  questionUnseen,
  type AdvisorQuestion,
} from '@taxone/core/client';
import { useAction, useActions } from './action-call';
import type { TaxoneActions } from './actions';
import { openAssistant } from './assistant';
import { Dialog, Empty, ErrorNote } from './bits';
import { useTaxone } from './config';

/** Tag eines Zeitstempels in deutscher Zeit: Eine Frage von 00:30 Uhr steht am selben Tag. */
const dayOf = (stamp: string) => fmtDate(dayInGermany(stamp));

/**
 * Seite „Fragen": was die Nutzerin abgegeben hat und was darauf geantwortet
 * wurde. Die betreuende Stelle sieht dieselbe Liste mit einem Antwortfeld.
 */
export function QuestionsView({
  list,
  advisor = false,
  actions: hostActions,
}: {
  list: QuestionList;
  /** Die betreuende Stelle ist angemeldet: Sie antwortet, statt zu fragen. */
  advisor?: boolean;
  actions: Pick<
    TaxoneActions,
    'askAdvisor' | 'withdrawQuestion' | 'answerQuestion' | 'markAnswersSeen'
  >;
}) {
  const actions = useActions(hostActions);
  const { paths, assistant, product } = useTaxone();
  const [text, setText] = useState('');
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Zurücknehmen löscht die Frage endgültig: erst nachfragen, welche.
  const [confirmId, setConfirmId] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  // Was beim Öffnen neu war, bleibt für diesen Besuch als neu markiert.
  const [fresh] = useState(
    () => new Set(list.items.filter(questionUnseen).map((question) => question.id)),
  );
  const marked = useRef(false);

  // Die Seite lädt jede Action selbst neu (siehe TaxoneActions); kein zweites Rendern.
  useEffect(() => {
    if (advisor || marked.current || fresh.size === 0) return;
    marked.current = true;
    void actions.markAnswersSeen();
  }, [advisor, fresh, actions]);

  const ask = () =>
    startTransition(async () => {
      setError(null);
      setSent(false);
      const result = await actions.askAdvisor({ text });
      if (!result.ok) return setError(result.error);
      setText('');
      setSent(true);
    });

  const withdraw = (id: string) =>
    startTransition(async () => {
      setError(null);
      const result = await actions.withdrawQuestion(id);
      if (!result.ok) return setError(result.error);
      setConfirmId(null);
    });

  const closeConfirm = () => {
    setConfirmId(null);
    setError(null);
  };

  const open = list.items.filter(questionOpen);
  const answered = list.items.filter((question) => !questionOpen(question));

  return (
    <div className="tx1-page tx1-page-narrow">
      <h1 className="tx1-h1">Fragen</h1>
      <p className="tx1-lead">
        {advisor
          ? `Was die Nutzerin nicht wusste und abgegeben hat. Ihre Antwort erscheint bei ihr in ${product}.`
          : `Was Sie nicht wissen, geben Sie ab. Es antwortet: ${list.advisorLabel}. Die Antwort steht dann hier.`}
      </p>

      {!advisor ? (
        <section className="card mt-6 p-4 sm:p-5">
          {assistant ? (
            <button type="button" className="tx1-askbar mb-4" onClick={() => openAssistant()}>
              <span className="tx1-askbar-icon" aria-hidden>
                <MessagesSquare className="h-5 w-5" strokeWidth={2.2} />
              </span>
              <span className="min-w-0 flex-1 text-left">
                <span className="tx1-askbar-title block">Erst {product} fragen</span>
                <span className="tx1-askbar-sub block">
                  Fragen zur Bedienung und zu Ihrem Stand beantwortet {product} sofort.
                </span>
              </span>
            </button>
          ) : null}
          <label htmlFor="tx1-question" className="tx1-section-title block">
            Ihre Frage
          </label>
          <textarea
            id="tx1-question"
            className="input mt-2 min-h-[6.5rem] w-full"
            maxLength={MAX_QUESTION_CHARS}
            placeholder="Zum Beispiel: Kann ich den Hufschmied absetzen?"
            value={text}
            onChange={(event) => {
              setText(event.target.value);
              setSent(false);
            }}
          />
          <div className="mt-3 flex flex-wrap items-center gap-3">
            <button
              type="button"
              className="btn-primary tx1-btn-lg"
              disabled={pending || text.trim().length < 3}
              onClick={ask}
            >
              <Send className="h-4 w-4" aria-hidden />
              {`An ${list.advisorLabel} abgeben`}
            </button>
            {sent ? (
              <p className="tx1-ask-notice" role="status">
                <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden />
                Abgegeben. Die Antwort erscheint hier.
              </p>
            ) : null}
          </div>
        </section>
      ) : null}

      {/* Bei offener Rückfrage steht der Fehler dort, nicht zweimal. */}
      {error && !confirmId ? (
        <div className="mt-4">
          <ErrorNote message={error} />
        </div>
      ) : null}

      {list.items.length === 0 ? (
        <section className="card mt-6">
          <Empty
            icon={LifeBuoy}
            title={advisor ? 'Keine Fragen' : 'Noch keine Frage abgegeben'}
            text={
              advisor
                ? 'Sobald die Nutzerin eine Frage abgibt, steht sie hier.'
                : 'Abgegebene Fragen und die Antworten darauf stehen hier.'
            }
          />
        </section>
      ) : null}

      {open.length > 0 ? (
        <section className="card mt-6 overflow-hidden">
          <div className="card-header">
            <h2 className="tx1-section-title flex items-center gap-2">
              <Hourglass className="h-4 w-4 text-brand-600" aria-hidden />
              {advisor ? 'Warten auf Ihre Antwort' : 'Warten auf eine Antwort'}
            </h2>
            <span className="badge-yellow">{open.length}</span>
          </div>
          <ul className="divide-y divide-border-subtle">
            {open.map((question) => (
              <li key={question.id} className="tx1-question">
                <QuestionText question={question} />
                {advisor ? (
                  <AnswerForm question={question} answer={actions.answerQuestion} />
                ) : (
                  <button
                    type="button"
                    className="tx1-ask-link mt-1"
                    disabled={pending}
                    onClick={() => {
                      setError(null);
                      setConfirmId(question.id);
                    }}
                  >
                    <Undo2 className="h-3.5 w-3.5" aria-hidden />
                    Zurücknehmen
                  </button>
                )}
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {answered.length > 0 ? (
        <section className="card mt-6 overflow-hidden">
          <div className="card-header">
            <h2 className="tx1-section-title flex items-center gap-2">
              <CheckCircle2 className="h-4 w-4 text-brand-600" aria-hidden />
              Beantwortet
            </h2>
          </div>
          <ul className="divide-y divide-border-subtle">
            {answered.map((question) => (
              <li key={question.id} className="tx1-question">
                <QuestionText question={question} />
                <div className={`tx1-answer-box ${fresh.has(question.id) ? 'is-new' : ''}`}>
                  <p className="tx1-answer-meta">
                    {fresh.has(question.id) ? <span className="badge-brand mr-2">Neu</span> : null}
                    {`Antwort vom ${dayOf(question.answer!.at)}${question.answer!.by ? `, ${question.answer!.by}` : ''}`}
                  </p>
                  <p className="tx1-answer-text">{question.answer!.text}</p>
                </div>
                {advisor ? (
                  <AnswerForm question={question} answer={actions.answerQuestion} />
                ) : null}
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      <Dialog open={confirmId !== null} onClose={closeConfirm} title="Frage zurücknehmen?">
        <p className="text-sm text-muted">
          Die Frage wird gelöscht und nicht mehr beantwortet. Das lässt sich nicht rückgängig
          machen.
        </p>
        <div className="mt-3">
          <ErrorNote message={error} />
        </div>
        <div className="mt-5 flex justify-end gap-2">
          <button type="button" className="btn-secondary" onClick={closeConfirm}>
            Abbrechen
          </button>
          <button
            type="button"
            className="btn-danger-outline"
            disabled={pending}
            onClick={() => (confirmId ? withdraw(confirmId) : undefined)}
          >
            Zurücknehmen
          </button>
        </div>
      </Dialog>
    </div>
  );
}

function QuestionText({ question }: { question: AdvisorQuestion }) {
  const { paths } = useTaxone();
  const href = question.ref
    ? question.ref.kind === 'inbound'
      ? paths.inboundItem(question.ref.id)
      : paths.document(question.ref.id)
    : null;
  return (
    <>
      <p className="tx1-question-meta">{`Gefragt am ${dayOf(question.askedAt)}`}</p>
      <p className="tx1-question-text">{question.text}</p>
      {question.ref && href ? (
        <Link href={href} className="tx1-ask-tag mt-2 text-xs">
          <Paperclip className="h-3 w-3" aria-hidden />
          {question.ref.label}
        </Link>
      ) : null}
    </>
  );
}

/** Antwortfeld der betreuenden Stelle; bei einer beantworteten Frage zum Berichtigen. */
function AnswerForm({
  question,
  answer: hostAnswer,
}: {
  question: AdvisorQuestion;
  answer: TaxoneActions['answerQuestion'];
}) {
  const answer = useAction(hostAnswer);
  const [editing, setEditing] = useState(!question.answer);
  const [text, setText] = useState(question.answer?.text ?? '');
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  if (!editing) {
    return (
      <button type="button" className="tx1-ask-link mt-1" onClick={() => setEditing(true)}>
        Antwort ändern
      </button>
    );
  }
  const save = () =>
    startTransition(async () => {
      setError(null);
      const result = await answer(question.id, text);
      if (!result.ok) return setError(result.error);
      setEditing(false);
    });
  return (
    <div className="mt-3">
      <label htmlFor={`tx1-answer-${question.id}`} className="sr-only">
        Antwort
      </label>
      <textarea
        id={`tx1-answer-${question.id}`}
        className="input min-h-[6rem] w-full"
        maxLength={MAX_ANSWER_CHARS}
        placeholder="Antwort in einfachen Worten"
        value={text}
        onChange={(event) => setText(event.target.value)}
      />
      {error ? (
        <div className="mt-2">
          <ErrorNote message={error} />
        </div>
      ) : null}
      <div className="mt-2 flex flex-wrap gap-2">
        <button
          type="button"
          className="btn-primary"
          disabled={pending || !text.trim()}
          onClick={save}
        >
          <Send className="h-4 w-4" aria-hidden />
          {question.answer ? 'Antwort speichern' : 'Antworten'}
        </button>
        {question.answer ? (
          <button
            type="button"
            className="btn-secondary"
            disabled={pending}
            onClick={() => setEditing(false)}
          >
            Abbrechen
          </button>
        ) : null}
      </div>
    </div>
  );
}
