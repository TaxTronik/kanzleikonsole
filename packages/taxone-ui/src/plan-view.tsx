'use client';

import { ArrowLeft, CalendarClock, Plus, X } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import type { WeekPlan } from '@taxone/core';
import { UNIT_SHORT, fmtQuantity, parseQuantity } from '@taxone/core/client';
import { useActions } from './action-call';
import type { TaxoneActions } from './actions';
import { Empty, ErrorNote, Field } from './bits';
import { useTaxone } from './config';
import { CustomerSearchField, customerNote } from './customer-search';
import { useDailyCustomers } from './daily-customers';

/**
 * Feste Termine (Fachregel TX1-TAG-003): wer an welchem Wochentag üblicherweise
 * kommt. An solchen Tagen fragt taxone nur noch, ob alles wie geplant war.
 */
export function WeekPlanView({
  plan,
  actions: hostActions,
}: {
  plan: WeekPlan;
  actions: Pick<TaxoneActions, 'savePlanSlot' | 'removePlanSlot' | 'findDailyCustomers'>;
}) {
  const actions = useActions(hostActions);
  const router = useRouter();
  const { paths, product } = useTaxone();
  const [weekday, setWeekday] = useState(1);
  const [who, setWho] = useState('');
  const [what, setWhat] = useState('');
  const [quantity, setQuantity] = useState('1');
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  const choice = useDailyCustomers(plan, actions.findDailyCustomers);
  const customer = choice.known.find((entry) => entry.key === who);
  // Wer gewählt ist, bleibt in der Liste, auch wenn die Suche ihn nicht trifft.
  const offered =
    customer && !choice.shown.some((entry) => entry.key === who)
      ? [customer, ...choice.shown]
      : choice.shown;
  const item = plan.items.find((entry) => entry.id === what);
  // „1.000" ist tausend, „1,5" anderthalb: wie überall, wo eine Menge getippt wird.
  const amount = parseQuantity(quantity);
  const valid = !!customer && !!item && amount !== null;

  function add(event: React.FormEvent) {
    event.preventDefault();
    if (!customer || !item || amount === null) return;
    setError(null);
    startTransition(async () => {
      const result = await actions.savePlanSlot({
        weekday,
        customerId: customer.id,
        ...(customer.projectId ? { projectId: customer.projectId } : {}),
        catalogItemId: item.id,
        quantity: amount,
      });
      if (!result.ok) return setError(result.error);
      setWho('');
      router.refresh();
    });
  }

  const remove = (id: string) =>
    startTransition(async () => {
      setError(null);
      const result = await actions.removePlanSlot(id);
      if (!result.ok) return setError(result.error);
      router.refresh();
    });

  const filled = plan.days.filter((day) => day.slots.length > 0);

  return (
    <div className="tx1-page tx1-page-narrow">
      <Link href={paths.today} className="back-link">
        <ArrowLeft className="h-4 w-4" aria-hidden />
        Zur Tagesfrage
      </Link>
      <h1 className="tx1-h1">Feste Termine</h1>
      <p className="tx1-lead">
        Wer kommt an welchem Wochentag? Dann fragt {product} am Abend nur noch: „War alles wie
        geplant?“ Berechnet wird erst mit Ihrer Antwort.
      </p>

      <form onSubmit={add} className="card mt-6 space-y-4 p-5">
        {choice.partial ? (
          <div className="space-y-2">
            <CustomerSearchField {...choice} />
            <p className="text-sm text-muted" role="status">
              {customerNote(choice)}
            </p>
          </div>
        ) : null}
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="An welchem Tag?">
            <select
              className="input"
              value={weekday}
              onChange={(event) => setWeekday(Number(event.target.value))}
            >
              {plan.days.map((day) => (
                <option key={day.weekday} value={day.weekday}>
                  {day.label}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Wer kommt?">
            <select
              className="input"
              value={who}
              onChange={(event) => {
                setWho(event.target.value);
                const next = offered.find((entry) => entry.key === event.target.value);
                if (next) choice.keep(next);
              }}
            >
              <option value="">Bitte wählen</option>
              {offered.map((entry) => (
                <option key={entry.key} value={entry.key}>
                  {entry.payer ? `${entry.name} (${entry.payer})` : entry.name}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Was wird berechnet?">
            <select
              className="input"
              value={what}
              onChange={(event) => setWhat(event.target.value)}
            >
              <option value="">Bitte wählen</option>
              {plan.items.map((entry) => (
                <option key={entry.id} value={entry.id}>
                  {entry.name}
                </option>
              ))}
            </select>
          </Field>
          <Field label={item ? `Wie viel? (${UNIT_SHORT[item.unit]})` : 'Wie viel?'}>
            <input
              className="input"
              inputMode="decimal"
              value={quantity}
              onChange={(event) => setQuantity(event.target.value)}
            />
          </Field>
        </div>
        <ErrorNote message={error} />
        <button type="submit" className="btn-primary tx1-btn-lg" disabled={pending || !valid}>
          <Plus className="h-4 w-4" aria-hidden />
          Termin hinzufügen
        </button>
      </form>

      <section className="card mt-4 overflow-hidden">
        {filled.length === 0 ? (
          <Empty
            icon={CalendarClock}
            title="Noch kein fester Termin"
            text="Tragen Sie oben ein, wer regelmäßig kommt. Fällt ein Termin einmal aus, sagen Sie das am Abend mit einem Tipp."
          />
        ) : (
          <ul className="divide-y divide-border-subtle">
            {filled.map((day) => (
              <li key={day.weekday} className="px-4 py-3">
                <p className="eyebrow">{day.label}</p>
                <ul className="mt-1 space-y-1">
                  {day.slots.map((slot) => (
                    <li key={slot.id} className="flex items-center gap-3">
                      <span className="min-w-0 flex-1">
                        <span className="tx1-row-title block break-words">
                          {slot.payer ? `${slot.name} (${slot.payer})` : slot.name}
                        </span>
                        <span className="tx1-row-sub block break-words">
                          {`${fmtQuantity(slot.quantity)}${slot.unit ? ` ${UNIT_SHORT[slot.unit]}` : ''} ${slot.itemName}`}
                          {slot.valid
                            ? ''
                            : ` · ${slot.reason ?? 'lässt sich so nicht mehr berechnen'}`}
                        </span>
                      </span>
                      <button
                        type="button"
                        className="tx1-btn-ghost shrink-0"
                        disabled={pending}
                        aria-label={`Termin ${slot.name} am ${day.label} entfernen`}
                        onClick={() => remove(slot.id)}
                      >
                        <X className="h-4 w-4" aria-hidden />
                        Entfernen
                      </button>
                    </li>
                  ))}
                </ul>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
