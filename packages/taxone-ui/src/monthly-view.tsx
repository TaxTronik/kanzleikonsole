'use client';

import {
  ArrowRight,
  CalendarRange,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  FileText,
  Info,
  LoaderCircle,
  Mail,
  Repeat,
  Send,
  TriangleAlert,
} from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import type { MonthlyDraft, MonthlyIssued, MonthlyOutcome, MonthlyRun } from '@taxone/core';
import { fmtDate, fmtEUR } from '@taxone/core/client';
import { refreshAfterAnswer, useActions } from './action-call';
import type { ActionResult, TaxoneActions } from './actions';
import { Dialog, Empty, ErrorNote } from './bits';
import { runInBlocks, type BlockProgress } from './block-run';
import { useTaxone } from './config';

const count = (n: number, one: string, many: string) => (n === 1 ? `1 ${one}` : `${n} ${many}`);

/**
 * Über dem bewilligten Kontingent eines Projekts (TX1-PRJ-002). Das sperrt nicht,
 * soll aber nicht so ruhig aussehen wie die Hinweise, die jeden Monat vorkommen.
 * `overBudget` liefert der Kern (MonthlyDraft); ein älterer Stand ohne das Feld zählt als `false`.
 * Hervorgehoben wird nur die Meldung zum Kontingent; die übrigen Hinweise bleiben ruhig.
 */
const overBudget = (draft: MonthlyDraft) => draft.overBudget === true;

/** `budgetWarning`: der Wortlaut der Kontingent-Meldung, sobald der Kern ihn eigens liefert. */
type Draft = MonthlyDraft & { budgetWarning?: string };

/**
 * Der Wortlaut der Kontingent-Meldung. Ohne `budgetWarning` ist er nur sicher,
 * wenn er der einzige Hinweis ist; sonst bleibt er bei den übrigen Hinweisen.
 */
const budgetText = (draft: Draft): string | null =>
  overBudget(draft)
    ? (draft.budgetWarning ?? (draft.warnings.length === 1 ? draft.warnings[0]! : null))
    : null;

/** Die Zeile zum Kontingent, amber über den übrigen Hinweisen. */
const budgetLine = (draft: Draft) => {
  const text = budgetText(draft);
  return text ? `Über dem Kontingent: ${text}` : 'Über dem bewilligten Kontingent.';
};

/** Die Hinweise ohne die Kontingent-Meldung. */
const otherWarnings = (draft: Draft) => {
  const text = budgetText(draft);
  return draft.warnings.filter((warning) => warning !== text);
};

/**
 * Monatslauf (Fachregel TX1-MON-001): taxone bereitet vor, was sich jeden Monat
 * wiederholt, zeigt alle Rechnungsentwürfe auf einmal und stellt die gewählten
 * in einem Zug aus. Ausgestellte Rechnungen lassen sich von hier verschicken.
 */
export function MonthlyView({
  run,
  actions: hostActions,
}: {
  run: MonthlyRun;
  actions: Pick<TaxoneActions, 'prepareMonth' | 'issueDrafts' | 'sendDocuments' | 'stopSeries'>;
}) {
  const actions = useActions(hostActions);
  const router = useRouter();
  const { paths, product } = useTaxone();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [outcome, setOutcome] = useState<{
    title: string;
    data: MonthlyOutcome;
    of: number;
  } | null>(null);
  // Ein Lauf geht in Blöcken: Hier steht, wie weit er ist (`null`: Es läuft keiner).
  const [progress, setProgress] = useState<(BlockProgress & { title: string }) | null>(null);
  // Vorgewählt ist, was fertig ist; was die Nutzerin abwählt, bleibt abgewählt.
  // Liegen gebliebene Entwürfe eines früheren Monats wählt sie selbst (`picked`).
  // Hinweise der Prüfung, etwa über dem Kontingent, sperren nie und wählen nicht ab.
  const [skipped, setSkipped] = useState<readonly string[]>([]);
  const [picked, setPicked] = useState<readonly string[]>([]);
  const [skippedMail, setSkippedMail] = useState<readonly string[]>([]);
  const [confirm, setConfirm] = useState<'issue' | 'send' | null>(null);
  const [stopping, setStopping] = useState<string | null>(null);
  // Beim Blättern bleibt die Ansicht montiert (nur ?monat= ändert sich). Was zum Monat gehört,
  // geht dann weg: Ergebnis, Fehler, „Wirklich beenden", Rückfrage. Die Auswahl bleibt, denn
  // Entwürfe und Unversendetes hängen nicht am Monat, und Ausstellen lässt sich nicht zurücknehmen.
  const [shownMonth, setShownMonth] = useState(run.month);
  if (shownMonth !== run.month) {
    setShownMonth(run.month);
    setOutcome(null);
    setError(null);
    setStopping(null);
    setConfirm(null);
  }

  const isOn = (draft: MonthlyDraft) =>
    draft.ready && (draft.older ? picked.includes(draft.id) : !skipped.includes(draft.id));
  const chosen = run.drafts.filter(isOn);
  const chosenSum = chosen.reduce((sum, draft) => sum + draft.grossCents, 0);
  // Tragen alle gewählten Rechnungen dasselbe Datum, nennt die Rückfrage es einmal, sonst je Rechnung.
  const chosenDate =
    chosen.length > 0 && chosen.every((draft) => draft.issueDate === chosen[0]!.issueDate)
      ? chosen[0]!.issueDate
      : null;
  const mailable = run.unsent.filter((entry) => entry.email && !skippedMail.includes(entry.id));
  // Ist ein Stornobeleg dabei, heißt es „Beleg“ statt „Rechnung“.
  const mailNoun: [string, string] = mailable.some((entry) => entry.kind === 'cancellation')
    ? ['Beleg', 'Belege']
    : ['Rechnung', 'Rechnungen'];
  const issuedTitle = (entry: MonthlyIssued) =>
    `${entry.kind === 'cancellation' ? 'Stornobeleg ' : ''}${entry.number}`;
  // Ohne Versand gibt es kein Kästchen, also auch kein label.
  const MailRow = run.mailReady ? 'label' : 'div';

  const toggle = (list: readonly string[], id: string) =>
    list.includes(id) ? list.filter((entry) => entry !== id) : [...list, id];

  const draftTitle = (draft: MonthlyDraft) =>
    draft.projectLabel ? `${draft.projectLabel} · ${draft.customerName}` : draft.customerName;

  // Kästchen, Text und Betrag bilden ein label: Am Handy trifft jeder Tipp auf die Zeile.
  // „Öffnen" steht daneben, außerhalb des label. „!items-start": .tx1-row setzt
  // align-items außerhalb jeder Ebene und schlüge die Utility; „Öffnen" bliebe mittig.
  // Mit den Grundbreiten rutschen „Öffnen" und der Betrag am Handy unter den Text;
  // sonst blieben ihm dort nur 91 px (bei 320 px Breite 56).
  const row = (draft: MonthlyDraft) => {
    // Probleme und Hinweise liest der Vorleser zum Kästchen mit vor.
    const notesId = `tx1-monthly-notes-${draft.id}`;
    const hasNotes = !draft.ready || overBudget(draft) || draft.warnings.length > 0;
    const others = otherWarnings(draft);
    return (
      <li key={draft.id} className="tx1-row flex-wrap !items-start">
        <label
          className={`flex min-w-0 flex-1 basis-64 flex-wrap items-start gap-x-3 gap-y-1 ${draft.ready ? 'cursor-pointer' : ''}`}
        >
          <input
            type="checkbox"
            className="mt-1 h-5 w-5 shrink-0"
            // Gleiche Kunden kommen mehrfach vor (Projekte, mehrere Monate): Zeitraum und Betrag gehören dazu.
            aria-label={`${draftTitle(draft)} · ${draft.period} · ${fmtEUR(draft.grossCents)} ausstellen`}
            aria-describedby={hasNotes ? notesId : undefined}
            checked={isOn(draft)}
            disabled={!draft.ready || pending}
            onChange={() =>
              draft.older
                ? setPicked((list) => toggle(list, draft.id))
                : setSkipped((list) => toggle(list, draft.id))
            }
          />
          <span className="min-w-0 flex-1 basis-40">
            <span className="tx1-row-title block break-words">{draftTitle(draft)}</span>
            <span className="tx1-row-sub block break-words">
              {`${draft.period} · ${count(draft.positions, 'Position', 'Positionen')} · Rechnungsdatum ${fmtDate(draft.issueDate)}`}
            </span>
            {hasNotes ? (
              <span id={notesId} className="block">
                {draft.ready ? null : (
                  <span className="mt-1 flex items-start gap-1.5 text-sm text-amber-700 dark:text-amber-300">
                    <TriangleAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />
                    <span className="break-words">{draft.problems.join(' ')}</span>
                  </span>
                )}
                {overBudget(draft) ? (
                  // Über dem Kontingent: so deutlich wie ein Problem, sperrt aber nicht.
                  <span className="mt-1 flex items-start gap-1.5 text-sm text-amber-700 dark:text-amber-300">
                    <TriangleAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />
                    <span className="break-words">{budgetLine(draft)}</span>
                  </span>
                ) : null}
                {/* Hinweise sperren nicht und kommen oft vor (ab dem 25. etwa „Die Leistung liegt
                    nach dem Rechnungsdatum."): ruhiger als die Probleme und das Kontingent darüber. */}
                {others.length > 0 ? (
                  <span className="mt-1 flex items-start gap-1.5 text-sm text-muted">
                    <Info className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />
                    <span className="break-words">{`Hinweis: ${others.join(' ')}`}</span>
                  </span>
                ) : null}
              </span>
            ) : null}
          </span>
          <span className="tx1-amount ml-auto shrink-0">{fmtEUR(draft.grossCents)}</span>
        </label>
        <Link href={paths.editDocument(draft.id)} className="tx1-btn-ghost ml-auto shrink-0">
          Öffnen
        </Link>
      </li>
    );
  };

  function act(
    titles: { running: string; done: string },
    ids: readonly string[] | undefined,
    call: (ids: string[] | undefined) => Promise<ActionResult<MonthlyOutcome>>,
  ) {
    setError(null);
    setOutcome(null);
    setConfirm(null);
    setProgress({ title: titles.running, passed: 0, of: ids?.length ?? 0 });
    startTransition(async () => {
      try {
        const run = await runInBlocks(ids, call, (now) =>
          setProgress({ title: titles.running, ...now }),
        );
        // Auch was vor einem Fehler gelang, gehört ins Ergebnis.
        if (!run.error || run.outcome.results.length > 0) {
          setOutcome({ title: titles.done, data: run.outcome, of: run.of });
        }
        setError(run.error);
        // Auch nach einem Fehler neu laden: Was schon verschickt ist, soll kein zweiter Tipp noch einmal schicken.
        // Nicht ohne Antwort: Ergebnis und Meldung bleiben stehen, und Erledigtes erkennt der Fachkern.
        refreshAfterAnswer(router, run);
      } finally {
        setProgress(null);
      }
    });
  }

  return (
    <div className="tx1-page">
      <h1 className="tx1-h1">Monatslauf</h1>
      <p className="tx1-lead">
        Einmal im Monat: {product} bereitet vor, was sich wiederholt. Sie sehen alle Rechnungen auf
        einmal und stellen sie in einem Zug aus.
      </p>

      <div className="mt-5 flex flex-wrap items-center gap-2">
        <Link
          href={paths.monthly(run.previous)}
          className="btn-secondary"
          aria-label="Einen Monat zurück"
        >
          <ChevronLeft className="h-4 w-4" aria-hidden />
        </Link>
        <p className="flex items-center gap-2 text-[17px] font-bold text-primary">
          <CalendarRange className="h-5 w-5 text-muted" aria-hidden />
          {run.label}
        </p>
        {run.next ? (
          <Link
            href={paths.monthly(run.next)}
            className="btn-secondary"
            aria-label="Einen Monat weiter"
          >
            <ChevronRight className="h-4 w-4" aria-hidden />
          </Link>
        ) : null}
      </div>

      {error ? (
        <div className="mt-4">
          <ErrorNote message={error} />
        </div>
      ) : null}
      <div role="status">
        {progress ? (
          <section className="card mt-4 p-4" aria-label="Fortschritt">
            <p className="flex items-center gap-2 font-semibold text-primary">
              <LoaderCircle className="h-4 w-4 shrink-0 animate-spin" aria-hidden />
              {progress.of > 0
                ? `${progress.title}: ${progress.passed} von ${progress.of} erledigt.`
                : `${progress.title} …`}
            </p>
            {progress.of > 0 ? (
              <progress
                className="mt-3 block h-2 w-full accent-brand-600"
                aria-label={progress.title}
                max={progress.of}
                value={progress.passed}
              />
            ) : null}
            <p className="mt-2 text-sm text-muted">
              Bitte lassen Sie diese Seite offen, bis alles erledigt ist.
            </p>
          </section>
        ) : null}
      </div>
      {outcome ? (
        <section className="card mt-4 p-4" role="status" aria-label="Ergebnis">
          <p className="flex items-center gap-2 font-semibold text-primary">
            <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden />
            {outcome.title}: {outcome.data.done} von {outcome.of} erledigt.
          </p>
          <ul className="mt-2 space-y-1 text-sm">
            {outcome.data.results.map((entry) => (
              <li
                key={entry.id}
                className={entry.ok ? 'text-secondary' : 'text-red-700 dark:text-red-300'}
              >
                {entry.ok
                  ? entry.note
                    ? `${entry.label}: ${entry.note}`
                    : entry.label
                  : `${entry.label}: ${entry.error}`}
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {/* 1 Was sich wiederholt ------------------------------------------------ */}
      <section className="card mt-6 overflow-hidden">
        <div className="card-header flex-wrap gap-3">
          <h2 className="tx1-section-title flex items-center gap-2">
            <Repeat className="h-4 w-4 text-muted" aria-hidden />
            Jeden Monat
          </h2>
          {run.dueCount > 0 ? (
            <button
              type="button"
              className="btn-primary"
              disabled={pending}
              onClick={() =>
                act({ running: 'Vorbereiten', done: 'Vorbereitet' }, undefined, (ids) =>
                  actions.prepareMonth({ month: run.month, ...(ids ? { ids } : {}) }),
                )
              }
            >
              {`Für ${run.dueLabel} vorbereiten`}
              <ArrowRight className="h-4 w-4" aria-hidden />
            </button>
          ) : null}
        </div>
        {run.series.length === 0 ? (
          <Empty
            icon={Repeat}
            title="Noch nichts, was sich wiederholt"
            text={`Öffnen Sie eine Rechnung, die Sie jeden Monat gleich schreiben, und tippen Sie dort auf „Jeden Monat so“. ${product} legt dann jeden Monat den Entwurf an.`}
          />
        ) : (
          <ul className="divide-y divide-border-subtle">
            {run.series.map((series) => (
              <li key={series.id} className="tx1-row">
                <span className="tx1-row-body">
                  <span className="tx1-row-text">
                    <span className="tx1-row-title block">
                      {series.projectLabel
                        ? `${series.projectLabel} · ${series.customerName}`
                        : series.customerName}
                    </span>
                    <span className="tx1-row-sub block">{series.summary}</span>
                  </span>
                  <span className={series.done ? 'badge-gray' : 'badge-brand'}>
                    {series.done
                      ? 'vorbereitet'
                      : series.missing.length > 1
                        ? `${series.missing.length} Monate fehlen`
                        : 'fehlt noch'}
                  </span>
                  {stopping === series.id ? (
                    <button
                      type="button"
                      className="btn-secondary"
                      disabled={pending}
                      onClick={() => {
                        setStopping(null);
                        setError(null);
                        startTransition(async () => {
                          const result = await actions.stopSeries(series.id);
                          if (!result.ok) return setError(result.error);
                          router.refresh();
                        });
                      }}
                    >
                      Wirklich beenden
                    </button>
                  ) : (
                    <button
                      type="button"
                      className="tx1-btn-ghost"
                      onClick={() => setStopping(series.id)}
                    >
                      Beenden
                    </button>
                  )}
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>

      {/* 2 Entwürfe ausstellen ------------------------------------------------ */}
      <section className="card mt-4 overflow-hidden">
        <div className="card-header flex-wrap gap-3">
          <h2 className="tx1-section-title flex items-center gap-2">
            <FileText className="h-4 w-4 text-muted" aria-hidden />
            {`Entwürfe (${run.drafts.length})`}
          </h2>
          {chosen.length > 0 ? (
            <button
              type="button"
              className="btn-primary"
              disabled={pending}
              onClick={() => setConfirm('issue')}
            >
              {`${count(chosen.length, 'Rechnung', 'Rechnungen')} ausstellen`}
            </button>
          ) : null}
        </div>
        {run.drafts.length === 0 ? (
          <Empty
            icon={FileText}
            title="Kein Entwurf offen"
            text="Entwürfe entstehen aus der Tagesfrage, aus dem, was sich jeden Monat wiederholt, und wenn Sie eine Rechnung anfangen."
          />
        ) : (
          <ul className="divide-y divide-border-subtle">
            {run.drafts.filter((draft) => !draft.older).map(row)}
            {run.drafts.some((draft) => draft.older) ? (
              <li className="px-4 py-3 text-sm text-muted">
                Liegen geblieben, nicht vorgewählt: Diese Entwürfe gehören zu einem früheren Monat.
                Bitte prüfen und nur bei Bedarf antippen.
              </li>
            ) : null}
            {run.drafts.filter((draft) => draft.older).map(row)}
          </ul>
        )}
        {chosen.length > 0 ? (
          <p className="border-t border-subtle px-4 py-3 text-sm text-muted">
            {`${count(chosen.length, 'Rechnung', 'Rechnungen')} gewählt, zusammen ${fmtEUR(chosenSum)}.`}
          </p>
        ) : null}
      </section>

      {/* 3 Verschicken -------------------------------------------------------- */}
      <section className="card mt-4 overflow-hidden">
        <div className="card-header flex-wrap gap-3">
          <h2 className="tx1-section-title flex items-center gap-2">
            <Mail className="h-4 w-4 text-muted" aria-hidden />
            {`Ausgestellt, noch nicht verschickt (${run.unsent.length})`}
          </h2>
          {run.mailReady && mailable.length > 0 ? (
            <button
              type="button"
              className="btn-primary"
              disabled={pending}
              onClick={() => setConfirm('send')}
            >
              <Send className="h-4 w-4" aria-hidden />
              {`${count(mailable.length, ...mailNoun)} verschicken`}
            </button>
          ) : null}
        </div>
        {run.unsent.length === 0 ? (
          <p className="px-4 py-4 text-sm text-muted">
            Aus den letzten Wochen wartet kein Beleg auf den Versand.
          </p>
        ) : (
          <ul className="divide-y divide-border-subtle">
            {run.unsent.map((entry) => (
              <li key={entry.id} className="tx1-row flex-wrap !items-start">
                {/* Mit Versand: Kästchen, Text und Betrag als ein label, „PDF" daneben. */}
                <MailRow
                  className={`flex min-w-0 flex-1 basis-64 flex-wrap items-start gap-x-3 gap-y-1 ${run.mailReady && entry.email ? 'cursor-pointer' : ''}`}
                >
                  {run.mailReady ? (
                    <input
                      type="checkbox"
                      className="mt-1 h-5 w-5 shrink-0"
                      aria-label={`${issuedTitle(entry)} · ${entry.customerName} · ${fmtEUR(entry.grossCents)} verschicken`}
                      checked={!!entry.email && !skippedMail.includes(entry.id)}
                      disabled={!entry.email || pending}
                      onChange={() => setSkippedMail((list) => toggle(list, entry.id))}
                    />
                  ) : null}
                  <span className="min-w-0 flex-1 basis-40">
                    <span className="tx1-row-title block break-words">{`${issuedTitle(entry)} · ${entry.customerName}`}</span>
                    <span className="tx1-row-sub block break-words">
                      {fmtDate(entry.issueDate)}
                      {entry.paid ? ' · bezahlt' : ''} ·{' '}
                      {entry.email ?? 'ohne E-Mail-Adresse ausgestellt'}
                    </span>
                  </span>
                  <span className="tx1-amount ml-auto shrink-0">{fmtEUR(entry.grossCents)}</span>
                </MailRow>
                <a
                  href={paths.file(entry.id, 'pdf')}
                  target="_blank"
                  rel="noreferrer"
                  className="tx1-btn-ghost ml-auto shrink-0"
                >
                  PDF
                </a>
              </li>
            ))}
          </ul>
        )}
        {run.unsent.length > 0 && !run.mailReady ? (
          <p className="border-t border-subtle px-4 py-3 text-sm text-muted">
            Der Versand per E-Mail ist nicht eingerichtet. Öffnen Sie die PDF und schicken Sie sie
            selbst.
          </p>
        ) : null}
      </section>

      <Dialog
        open={confirm === 'issue'}
        onClose={() => setConfirm(null)}
        title={`${count(chosen.length, 'Rechnung', 'Rechnungen')} jetzt ausstellen?`}
      >
        <p className="text-sm text-secondary">
          {`Zusammen ${fmtEUR(chosenSum)}. Jede bekommt ihre Nummer und lässt sich danach nicht mehr ändern, nur stornieren.`}
        </p>
        {chosenDate ? (
          <p className="mt-2 text-sm text-secondary">
            {chosen.length === 1
              ? `Die Rechnung trägt das Datum ${fmtDate(chosenDate)}.`
              : `Die Rechnungen tragen das Datum ${fmtDate(chosenDate)}.`}
          </p>
        ) : null}
        <ul className="mt-2 max-h-48 space-y-1 overflow-auto text-sm text-muted">
          {chosen.map((draft) => (
            <li key={draft.id} className="break-words">
              {`${draft.projectLabel ? `${draft.projectLabel} · ` : ''}${draft.customerName} · ${draft.period} · ${fmtEUR(draft.grossCents)}${
                chosenDate ? '' : ` · Rechnungsdatum ${fmtDate(draft.issueDate)}`
              }${draft.older ? ' · liegen geblieben' : ''}`}
              {/* Mit Wortlaut, nicht nur „1 Hinweis": Ein überschrittenes Kontingent soll vor dem Ausstellen zu lesen sein. */}
              {overBudget(draft) ? (
                <span className="block text-amber-700 dark:text-amber-300">
                  {budgetLine(draft)}
                </span>
              ) : null}
              {otherWarnings(draft).length > 0 ? (
                <span className="block">{`Hinweis: ${otherWarnings(draft).join(' ')}`}</span>
              ) : null}
            </li>
          ))}
        </ul>
        <div className="mt-4 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <button
            type="button"
            className="btn-secondary tx1-btn-lg"
            onClick={() => setConfirm(null)}
          >
            Noch nicht
          </button>
          <button
            type="button"
            className="btn-primary tx1-btn-lg"
            disabled={pending}
            onClick={() =>
              act(
                { running: 'Ausstellen', done: 'Ausgestellt' },
                chosen.map((draft) => draft.id),
                (ids = []) => actions.issueDrafts({ ids }),
              )
            }
          >
            Ja, ausstellen
          </button>
        </div>
      </Dialog>

      <Dialog
        open={confirm === 'send'}
        onClose={() => setConfirm(null)}
        title={`${count(mailable.length, ...mailNoun)} jetzt verschicken?`}
      >
        <p className="text-sm text-secondary">
          {`${mailNoun[0] === 'Beleg' ? 'Jeder' : 'Jede'} geht als PDF an die Adresse, die beim Ausstellen beim Kunden stand:`}
        </p>
        <ul className="mt-2 max-h-48 space-y-1 overflow-auto text-sm text-muted">
          {mailable.map((entry) => (
            <li
              key={entry.id}
              className="break-all"
            >{`${issuedTitle(entry)} an ${entry.email}`}</li>
          ))}
        </ul>
        <div className="mt-4 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <button
            type="button"
            className="btn-secondary tx1-btn-lg"
            onClick={() => setConfirm(null)}
          >
            Noch nicht
          </button>
          <button
            type="button"
            className="btn-primary tx1-btn-lg"
            disabled={pending}
            onClick={() =>
              act(
                { running: 'Verschicken', done: 'Verschickt' },
                mailable.map((entry) => entry.id),
                (ids = []) => actions.sendDocuments({ ids }),
              )
            }
          >
            Ja, verschicken
          </button>
        </div>
      </Dialog>
    </div>
  );
}
