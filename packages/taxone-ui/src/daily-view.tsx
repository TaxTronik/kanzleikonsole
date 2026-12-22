'use client';

import {
  ArrowLeft,
  ArrowRight,
  CalendarCheck,
  CalendarClock,
  Check,
  CheckCircle2,
  Minus,
  Plus,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import type { DailyCheck, DailyCustomer, DailyItem, DailyResult } from '@taxone/core';
import {
  UNITS,
  UNIT_SHORT,
  addDays,
  fmtDate,
  fmtEUR,
  fmtQuantity,
  plannedChoices,
  type DailyChoice,
  type IsoDate,
} from '@taxone/core/client';
import { useActions } from './action-call';
import type { TaxoneActions } from './actions';
import { CustomerSearchField, customerNote } from './customer-search';
import { useDailyCustomers } from './daily-customers';
import { Empty, ErrorNote, useStepFocus } from './bits';
import { useTaxone } from './config';

/** „heute", „gestern" oder „am Samstag, 14.11." */
function dayWords(day: IsoDate, today: IsoDate): string {
  if (day === today) return 'heute';
  if (day === addDays(today, -1)) return 'gestern';
  const weekday = new Intl.DateTimeFormat('de-DE', { timeZone: 'UTC', weekday: 'long' }).format(
    new Date(`${day}T00:00:00Z`),
  );
  return `am ${weekday}, ${fmtDate(day).slice(0, 6)}`;
}

const priceOf = (item: DailyItem) =>
  `${fmtEUR(item.priceCents)} ${item.unit === 'LS' ? 'pauschal' : `je ${UNITS[item.unit]}`}${
    // Steuerfreie Leistungen: kein „zzgl. USt.", auch wenn der Preis netto erfasst ist.
    item.priceMode === 'net' && item.taxable !== false ? ' zzgl. USt.' : ''
  }`;

/** Halbe Schritte bei Stunden und Tagen, sonst ganze. */
const stepOf = (item: DailyItem) => (item.unit === 'HUR' || item.unit === 'DAY' ? 0.5 : 1);

/** Kontingent eines Projekts: was noch frei ist oder um wie viel es überschritten ist. */
function hoursLine(hours: { budget: number; used: number }): { text: string; over: boolean } {
  const over = Math.round((hours.used - hours.budget) * 1000) / 1000;
  return over > 0
    ? {
        text: `${fmtQuantity(over)} Std. über den ${fmtQuantity(hours.budget)} bewilligten`,
        over: true,
      }
    : {
        // Math.max: Aus einer winzigen Überschreitung wird sonst „noch -0".
        text: `noch ${fmtQuantity(Math.max(0, Math.round((hours.budget - hours.used) * 1000) / 1000))} von ${fmtQuantity(hours.budget)} Std.`,
        over: false,
      };
}

type Step = 'ask' | 'who' | 'what' | 'done';

/** So viele Kunden stehen sofort zur Wahl; die übrigen hinter „Alle Kunden zeigen". */
const SHOWN = 8;

/**
 * Seite „Heute": die Tagesfrage in einzelnen Schritten. Hatten Sie Einheiten?
 * Wer war da? Was war es? Daraus entstehen Entwürfe; ausgestellt wird nichts.
 */
export function DailyView({
  check,
  actions: hostActions,
}: {
  check: DailyCheck;
  actions: Pick<TaxoneActions, 'answerDaily' | 'findDailyCustomers'>;
}) {
  const actions = useActions(hostActions);
  const router = useRouter();
  const { paths, product } = useTaxone();
  const [step, setStep] = useState<Step>('ask');
  const [picked, setPicked] = useState<readonly string[]>([]);
  const [showAll, setShowAll] = useState(false);
  // „Nein, es war anders": Die Kunden mit festem Termin stehen sichtbar zur Wahl, auch hinter den ersten acht.
  const [preset, setPreset] = useState(false);
  const [index, setIndex] = useState(0);
  const [choices, setChoices] = useState<Record<string, DailyChoice[]>>({});
  const [result, setResult] = useState<DailyResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  // Die Seite war veraltet: Für den Tag stand schon etwas, notiert wurde nichts.
  const [notice, setNotice] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  // Mit der Antwort verschwindet der Knopf; die nächste Frage bekommt den Fokus.
  const stepRef = useStepFocus<HTMLDivElement>(`${step}:${index}`);

  const when = dayWords(check.date, check.today);
  // Nach „für" steht der Tag ohne „am": „für Samstag, 14.11."
  const forDay = when.replace(/^am /, '');
  const itemOf = (id: string | undefined) => check.items.find((item) => item.id === id);
  const choice = useDailyCustomers(check, actions.findDailyCustomers);
  const customers = picked
    .map((key) => choice.known.find((customer) => customer.key === key))
    .filter((customer): customer is DailyCustomer => !!customer);
  const current = customers[index];

  /** Ein anderer Schritt oder Kunde: Eine alte Fehlermeldung gehört nicht dazu. */
  const goTo = (next: Step) => {
    setError(null);
    setStep(next);
  };
  const goToIndex = (next: number) => {
    setError(null);
    setIndex(next);
  };

  const submit = (
    sessions: { customerId: string; projectId?: string; catalogItemId: string; quantity: number }[],
  ) =>
    startTransition(async () => {
      setError(null);
      setNotice(null);
      // `seen`: der Stand beim Laden. Ist inzwischen etwas notiert (anderes Gerät, alter Tab), schreibt der Kern nichts.
      const outcome = await actions.answerDaily({
        date: check.date,
        sessions,
        seen: check.answered?.at ?? null,
      });
      if (!outcome.ok) return setError(outcome.error);
      const already = outcome.data.already;
      if (already) {
        // Kein Erfolg vortäuschen: zurück zur Frage, die nach dem Neuladen „War noch jemand da?" lautet.
        const n = already.sessions;
        setStep('ask');
        setPicked([]);
        setChoices({});
        setPreset(false);
        setIndex(0);
        setNotice(
          `Für ${forDay} ist inzwischen schon etwas notiert: ${n === 0 ? 'keine Einheiten' : n === 1 ? '1 Einheit' : `${n} Einheiten`}.`,
        );
        router.refresh();
        return;
      }
      setResult(outcome.data);
      setStep('done');
      router.refresh();
    });

  /** Vorbelegung für einen Kunden: was er zuletzt hatte, sonst nichts. Nur Leistungen, die zur Wahl stehen. */
  const choiceOf = (customer: DailyCustomer): DailyChoice[] =>
    (choices[customer.key] ?? (customer.last ? [customer.last] : [])).filter((choice) =>
      itemOf(choice.catalogItemId),
    );

  const next = () => {
    if (index + 1 < customers.length) return goToIndex(index + 1);
    // Nur, was zu den angetippten Kunden gehört und dort zu sehen war.
    submit(
      customers.flatMap((customer) =>
        choiceOf(customer).map((choice) => ({
          customerId: customer.id,
          ...(customer.projectId ? { projectId: customer.projectId } : {}),
          catalogItemId: choice.catalogItemId,
          quantity: choice.quantity,
        })),
      ),
    );
  };

  const title =
    check.date === check.today ? 'Heute' : `${when.charAt(0).toUpperCase()}${when.slice(1)}`;
  // Aus dem festen Satz, nicht aus `picked`: Ein abgewählter Kunde mit Termin verschwindet sonst sofort.
  const plannedKeys = new Set(check.planned.map((slot) => slot.key));
  const visible =
    showAll || choice.text.trim()
      ? choice.shown
      : choice.shown.filter(
          (customer, at) =>
            at < SHOWN || (preset && plannedKeys.has(customer.key)) || choice.isKept(customer.key),
        );

  return (
    <div className="tx1-page tx1-page-narrow">
      <h1 className="tx1-h1">{title}</h1>
      <p className="tx1-lead">
        Einmal am Tag fragt {product}, ob Sie Einheiten hatten. Aus Ihren Antworten entstehen die
        Rechnungen als Entwurf.
      </p>

      {/* Im Schritt „Was war es?" steht der Fehler beim „Fertig"-Knopf, nicht außer Sicht hier oben. */}
      {error && !(step === 'what' && current) ? (
        <div className="mt-4">
          <ErrorNote message={error} />
        </div>
      ) : null}

      <div ref={stepRef}>
        {check.items.length === 0 ? (
          <section className="card mt-6">
            <Empty
              icon={CalendarCheck}
              title="Noch keine Leistung zum Abrechnen"
              text={`Im Katalog steht noch keine freigegebene Leistung. Den Katalog pflegt: ${check.advisorLabel}.`}
              // Kein „Nein" hier: Es würde „keine Einheiten" vermerken, auch für einen Tag mit Einheiten.
              action={
                <Link href={paths.home} className="btn-secondary tx1-btn-lg">
                  Zur Startseite
                </Link>
              }
            />
          </section>
        ) : step === 'ask' ? (
          <section className="tx1-ask mt-6" aria-label="Tagesfrage">
            <div className="tx1-ask-body tx1-rise">
              {notice ? (
                <p className="tx1-ask-notice mb-4" role="status">
                  <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden />
                  {notice}
                </p>
              ) : check.answered ? (
                <p className="tx1-ask-notice mb-4" role="status">
                  <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden />
                  {check.answered.sessions === 0
                    ? `Für ${forDay} haben Sie „keine Einheiten" geantwortet.`
                    : `Für ${forDay} ${check.answered.sessions === 1 ? 'ist 1 Einheit' : `sind ${check.answered.sessions} Einheiten`} notiert.`}
                </p>
              ) : null}
              {check.planned.length > 0 && !check.answered ? (
                <>
                  <h2 className="tx1-ask-q">{`War ${when} alles wie geplant?`}</h2>
                  <ul className="mt-3 space-y-1 text-[15px] text-secondary">
                    {check.planned.map((slot) => (
                      <li
                        key={`${slot.key}:${slot.catalogItemId}`}
                        className="flex flex-wrap gap-x-2"
                      >
                        <span className="font-semibold text-primary">{slot.name}</span>
                        <span>{`${fmtQuantity(slot.quantity)} × ${slot.itemName}`}</span>
                      </li>
                    ))}
                  </ul>
                  <div className="tx1-answers">
                    <button
                      type="button"
                      className="tx1-answer is-suggested"
                      disabled={pending}
                      onClick={() =>
                        submit(
                          check.planned.map((slot) => ({
                            customerId: slot.customerId,
                            ...(slot.projectId ? { projectId: slot.projectId } : {}),
                            catalogItemId: slot.catalogItemId,
                            quantity: slot.quantity,
                          })),
                        )
                      }
                    >
                      <Check className="h-5 w-5 shrink-0 text-brand-600" aria-hidden />
                      <span>
                        <span className="tx1-answer-title block">Ja, genau so</span>
                        <span className="tx1-answer-sub block">
                          {check.planned.length === 1
                            ? '1 Einheit notieren'
                            : `${check.planned.length} Einheiten notieren`}
                        </span>
                      </span>
                    </button>
                    <button
                      type="button"
                      className="tx1-answer"
                      disabled={pending}
                      onClick={() => {
                        // Der Plan ist die Vorbelegung, mit allen Terminen je Kunde; sie ändert, was anders war.
                        setPicked([...new Set(check.planned.map((slot) => slot.key))]);
                        setChoices(plannedChoices(check.planned));
                        setPreset(true);
                        goTo('who');
                      }}
                    >
                      <Users className="h-5 w-5 shrink-0 text-brand-600" aria-hidden />
                      <span>
                        <span className="tx1-answer-title block">Nein, es war anders</span>
                        <span className="tx1-answer-sub block">Antippen, wer wirklich da war</span>
                      </span>
                    </button>
                    <button
                      type="button"
                      className="tx1-answer"
                      disabled={pending}
                      onClick={() => submit([])}
                    >
                      <X className="h-5 w-5 shrink-0 text-muted" aria-hidden />
                      <span>
                        <span className="tx1-answer-title block">Alles ausgefallen</span>
                        <span className="tx1-answer-sub block">
                          Dann ist für diesen Tag alles erledigt
                        </span>
                      </span>
                    </button>
                  </div>
                </>
              ) : (
                <>
                  <h2 className="tx1-ask-q">
                    {check.answered ? 'War noch jemand da?' : `Hatten Sie ${when} Einheiten?`}
                  </h2>
                  <div className="tx1-answers">
                    <button
                      type="button"
                      className="tx1-answer"
                      disabled={pending}
                      onClick={() => goTo('who')}
                    >
                      <Users className="h-5 w-5 shrink-0 text-brand-600" aria-hidden />
                      <span>
                        <span className="tx1-answer-title block">
                          {check.answered ? 'Ja, nachtragen' : 'Ja'}
                        </span>
                        <span className="tx1-answer-sub block">
                          Wer da war, tippen Sie gleich an
                        </span>
                      </span>
                    </button>
                    {check.answered ? (
                      <Link href={paths.home} className="tx1-answer">
                        <Check className="h-5 w-5 shrink-0 text-brand-600" aria-hidden />
                        <span>
                          <span className="tx1-answer-title block">Nein, das war alles</span>
                          <span className="tx1-answer-sub block">Zurück zur Startseite</span>
                        </span>
                      </Link>
                    ) : (
                      <button
                        type="button"
                        className="tx1-answer"
                        disabled={pending}
                        onClick={() => submit([])}
                      >
                        <Check className="h-5 w-5 shrink-0 text-brand-600" aria-hidden />
                        <span>
                          <span className="tx1-answer-title block">{`Nein, ${when} nicht`}</span>
                          <span className="tx1-answer-sub block">
                            Dann ist für diesen Tag alles erledigt
                          </span>
                        </span>
                      </button>
                    )}
                  </div>
                </>
              )}
            </div>
            <div className="tx1-ask-foot">
              <Link href={paths.plan} className="tx1-ask-link">
                <CalendarClock className="h-3.5 w-3.5" aria-hidden />
                Feste Termine
              </Link>
              <Link href={paths.home} className="tx1-ask-link">
                Später
              </Link>
            </div>
          </section>
        ) : step === 'who' ? (
          <section className="tx1-ask mt-6" aria-label="Wer war da?">
            <div className="tx1-ask-body tx1-rise">
              <h2 className="tx1-ask-q">{`Wer war ${when} da?`}</h2>
              <p className="mt-1 text-sm text-muted">Tippen Sie alle an, die da waren.</p>
              {check.customers.length === 0 ? (
                <p className="mt-4 text-sm text-secondary">
                  Sie haben noch keinen Kunden angelegt.
                </p>
              ) : (
                <>
                  {choice.partial ? (
                    <div className="mt-4">
                      <CustomerSearchField {...choice} />
                    </div>
                  ) : null}
                  <div className="tx1-answers" aria-busy={choice.searching || undefined}>
                    {visible.map((customer) => {
                      const on = picked.includes(customer.key);
                      // Über dem Kontingent: nur ein Hinweis, wählen lässt es sich trotzdem.
                      const hours = customer.hours ? hoursLine(customer.hours) : null;
                      return (
                        <button
                          key={customer.key}
                          type="button"
                          className={`tx1-answer ${on ? 'is-suggested' : ''}`}
                          aria-pressed={on}
                          onClick={() => {
                            setPicked((all) =>
                              on
                                ? all.filter((key) => key !== customer.key)
                                : [...all, customer.key],
                            );
                            choice.keep(customer);
                          }}
                        >
                          <span className={`tx1-tick ${on ? 'is-on' : ''}`} aria-hidden>
                            {on ? <Check className="h-4 w-4" strokeWidth={3} /> : null}
                          </span>
                          <span className="min-w-0">
                            <span className="tx1-answer-title block break-words">
                              {customer.name}
                            </span>
                            {customer.payer ? (
                              <span className="tx1-answer-sub block break-words">
                                {customer.payer}
                              </span>
                            ) : null}
                            {hours ? (
                              <span className="tx1-answer-sub block">
                                {/* Die Farbe am inneren Element: .tx1-answer-sub steht außerhalb der Tailwind-Schichten. */}
                                <span
                                  className={
                                    hours.over ? 'text-amber-700 dark:text-amber-300' : undefined
                                  }
                                >
                                  {hours.text}
                                </span>
                              </span>
                            ) : null}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                  {choice.partial ? (
                    <p className="mt-3 text-sm text-muted" role="status">
                      {customerNote(choice)}
                    </p>
                  ) : null}
                </>
              )}
              <div className="mt-4 flex flex-wrap items-center gap-3">
                <button
                  type="button"
                  className="btn-primary tx1-btn-lg"
                  disabled={picked.length === 0}
                  onClick={() => {
                    setIndex(0);
                    goTo('what');
                  }}
                >
                  Weiter
                  <ArrowRight className="h-4 w-4" aria-hidden />
                </button>
                {picked.length > 0 ? (
                  <span className="text-sm text-muted">{`${picked.length} gewählt`}</span>
                ) : null}
              </div>
            </div>
            <div className="tx1-ask-foot">
              <button type="button" className="tx1-ask-link" onClick={() => goTo('ask')}>
                <ArrowLeft className="h-3.5 w-3.5" aria-hidden />
                Zurück
              </button>
              {!showAll && !choice.text.trim() && check.customers.length > SHOWN ? (
                <button type="button" className="tx1-ask-link" onClick={() => setShowAll(true)}>
                  {choice.partial
                    ? 'Mehr Kunden zeigen'
                    : `Alle ${check.customers.length} Kunden zeigen`}
                </button>
              ) : null}
              <Link href={paths.newCustomer} className="tx1-ask-link">
                <UserPlus className="h-3.5 w-3.5" aria-hidden />
                Neuen Kunden anlegen
              </Link>
            </div>
          </section>
        ) : step === 'what' && current ? (
          <WhatStep
            key={current.key}
            customer={current}
            items={check.items}
            position={customers.length > 1 ? `${index + 1} von ${customers.length}` : null}
            choices={choiceOf(current)}
            last={
              current.last && itemOf(current.last.catalogItemId) ? current.last.catalogItemId : null
            }
            pending={pending}
            final={index + 1 === customers.length}
            error={error}
            onChange={(list) => setChoices((all) => ({ ...all, [current.key]: list }))}
            onBack={() => (index === 0 ? goTo('who') : goToIndex(index - 1))}
            onNext={next}
          />
        ) : step === 'done' && result ? (
          <section className="tx1-ask mt-6" aria-label="Erledigt">
            <div className="tx1-ask-body tx1-rise">
              <p className="tx1-ask-notice" role="status" data-step-focus="">
                <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden />
                {result.sessions === 0
                  ? `Gut. Für ${forDay} ist nichts offen.`
                  : `Notiert: ${result.sessions === 1 ? '1 Einheit' : `${result.sessions} Einheiten`}.`}
              </p>
              {result.drafts.length > 0 ? (
                <>
                  <ul className="mt-4 space-y-2">
                    {result.drafts.map((draft) => (
                      <li key={draft.id}>
                        <Link href={paths.editDocument(draft.id)} className="tx1-answer">
                          <span className="min-w-0 flex-1">
                            <span className="tx1-answer-title block break-words">
                              {draft.customerName}
                            </span>
                            <span className="tx1-answer-sub block">
                              {`Entwurf mit ${draft.lines === 1 ? '1 Position' : `${draft.lines} Positionen`}, zusammen ${fmtEUR(draft.grossCents)}`}
                            </span>
                          </span>
                          <span className="text-sm font-semibold text-brand-700">Ansehen</span>
                          <ArrowRight className="h-4 w-4 shrink-0 text-brand-700" aria-hidden />
                        </Link>
                      </li>
                    ))}
                  </ul>
                  <p className="mt-3 text-sm text-muted">
                    Ausgestellt ist noch nichts. Das tun Sie selbst, jetzt oder später; bis dahin
                    sammelt {product} weitere Einheiten im selben Entwurf.
                  </p>
                </>
              ) : null}
              <div className="mt-4 flex flex-wrap gap-3">
                {result.openDays[0] ? (
                  <Link href={paths.daily(result.openDays[0])} className="btn-primary tx1-btn-lg">
                    {`Weiter: ${dayWords(result.openDays[0], check.today)}`}
                    <ArrowRight className="h-4 w-4" aria-hidden />
                  </Link>
                ) : null}
                <Link href={paths.home} className="btn-secondary tx1-btn-lg">
                  Zur Startseite
                </Link>
              </div>
            </div>
          </section>
        ) : null}
      </div>

      {step === 'ask' && check.openDays.length > 0 ? (
        <p className="mt-4 text-sm text-muted">
          Es fehlt noch eine Antwort für:{' '}
          {check.openDays.map((day, position) => (
            <span key={day}>
              {position > 0 ? ', ' : ''}
              <Link
                href={paths.daily(day)}
                className="font-semibold text-brand-700 hover:underline"
              >
                {dayWords(day, check.today).replace(/^am /, '')}
              </Link>
            </span>
          ))}
        </p>
      ) : null}
    </div>
  );
}

/** Eine Frage je Kunde: Was war es, und wie viel? Mehrere Leistungen lassen sich antippen, jede mit ihrer Menge. */
function WhatStep({
  customer,
  items,
  position,
  choices,
  last,
  pending,
  final,
  error,
  onChange,
  onBack,
  onNext,
}: {
  customer: DailyCustomer;
  items: readonly DailyItem[];
  position: string | null;
  /** Was angetippt ist, in der Reihenfolge des Antippens (oder der festen Termine). */
  choices: readonly DailyChoice[];
  /** Leistung, die dieser Kunde zuletzt hatte. */
  last: string | null;
  pending: boolean;
  final: boolean;
  /** Warum „Fertig" gescheitert ist; steht direkt über dem Knopf, wo sie hinschaut. */
  error: string | null;
  onChange(choices: DailyChoice[]): void;
  onBack(): void;
  onNext(): void;
}) {
  const selected = choices.flatMap((choice) => {
    const item = items.find((entry) => entry.id === choice.catalogItemId);
    return item ? [{ choice, item }] : [];
  });
  const isOn = (id: string) => choices.some((choice) => choice.catalogItemId === id);
  // Antippen wählt eine Leistung dazu oder wieder ab.
  const toggle = (id: string) =>
    onChange(
      isOn(id)
        ? choices.filter((choice) => choice.catalogItemId !== id)
        : [...choices, { catalogItemId: id, quantity: 1 }],
    );
  const setQuantity = (id: string, quantity: number) =>
    onChange(
      choices.map((choice) => (choice.catalogItemId === id ? { ...choice, quantity } : choice)),
    );
  const several = selected.length > 1;
  // Was der Kunde zuletzt hatte, steht vorn.
  const ordered = last
    ? [...items].sort((a, b) => Number(b.id === last) - Number(a.id === last))
    : items;

  return (
    <section className="tx1-ask mt-6" aria-label={`Leistung für ${customer.name}`}>
      <div className="tx1-ask-body tx1-rise">
        {position || customer.payer ? (
          <p className="tx1-question-meta">
            {[
              position ? `${customer.payer ? 'Projekt' : 'Kunde'} ${position}` : '',
              customer.payer ?? '',
            ]
              .filter(Boolean)
              .join(' · ')}
          </p>
        ) : null}
        <h2 className="tx1-ask-q">{`Was war es bei ${customer.name}?`}</h2>
        <p className="mt-1 text-sm text-muted">Tippen Sie alles an, was es war.</p>
        <div className="tx1-answers">
          {ordered.map((item) => {
            const on = isOn(item.id);
            return (
              <button
                key={item.id}
                type="button"
                className={`tx1-answer ${on ? 'is-suggested' : ''}`}
                aria-pressed={on}
                onClick={() => toggle(item.id)}
              >
                <span className={`tx1-tick ${on ? 'is-on' : ''}`} aria-hidden>
                  {on ? <Check className="h-4 w-4" strokeWidth={3} /> : null}
                </span>
                <span className="min-w-0">
                  <span className="tx1-answer-title block break-words">{item.name}</span>
                  <span className="tx1-answer-sub block">
                    {item.id === last ? `Wie zuletzt · ${priceOf(item)}` : priceOf(item)}
                  </span>
                </span>
              </button>
            );
          })}
        </div>

        {selected.map(({ choice, item }) => {
          const step = stepOf(item);
          return (
            <div
              key={item.id}
              className="tx1-count mt-4"
              role="group"
              aria-label={several ? `Menge für ${item.name}` : 'Menge'}
            >
              {/* Bei mehreren steht die Leistung davor, auf einer eigenen Zeile. */}
              <span
                className={`text-sm font-semibold text-secondary ${several ? 'w-full break-words' : ''}`}
              >
                {several ? `${item.name}: wie viel?` : 'Wie viel?'}
              </span>
              <button
                type="button"
                className="tx1-count-btn"
                aria-label="Weniger"
                disabled={choice.quantity <= step}
                onClick={() => setQuantity(item.id, Math.max(step, choice.quantity - step))}
              >
                <Minus className="h-5 w-5" aria-hidden />
              </button>
              <span className="tx1-count-value" aria-live="polite">
                {`${fmtQuantity(choice.quantity)} ${UNIT_SHORT[item.unit]}`}
              </span>
              <button
                type="button"
                className="tx1-count-btn"
                aria-label="Mehr"
                disabled={choice.quantity >= 99}
                onClick={() => setQuantity(item.id, choice.quantity + step)}
              >
                <Plus className="h-5 w-5" aria-hidden />
              </button>
            </div>
          );
        })}

        {error ? (
          <div className="mt-4">
            <ErrorNote message={error} />
          </div>
        ) : null}
        <div className="mt-4">
          <button
            type="button"
            className="btn-primary tx1-btn-lg"
            disabled={selected.length === 0 || pending}
            onClick={onNext}
          >
            {final ? 'Fertig' : 'Weiter'}
            <ArrowRight className="h-4 w-4" aria-hidden />
          </button>
        </div>
      </div>
      <div className="tx1-ask-foot">
        <button type="button" className="tx1-ask-link" disabled={pending} onClick={onBack}>
          <ArrowLeft className="h-3.5 w-3.5" aria-hidden />
          Zurück
        </button>
      </div>
    </section>
  );
}
