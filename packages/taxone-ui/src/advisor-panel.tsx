'use client';

import { Check, Pencil, Plus } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useState, useTransition, type ReactNode } from 'react';
import type { AdvisorSettingsInput, BusinessUnitInput } from '@taxone/core';
import {
  parseEuro,
  type BusinessUnit,
  type BusinessUnitKind,
  type Settings,
} from '@taxone/core/client';
import { useActions } from './action-call';
import type { TaxoneActions } from './actions';
import { ErrorNote, Field, UnitBadge } from './bits';

const KIND_LABEL: Record<BusinessUnitKind, string> = {
  LUF: 'Land- und Forstwirtschaft',
  TGPT: 'Tiergestützte Pädagogik und Therapie',
  OTHER: 'Sonstiger Betrieb',
};
const MONTHS = [
  'Januar',
  'Februar',
  'März',
  'April',
  'Mai',
  'Juni',
  'Juli',
  'August',
  'September',
  'Oktober',
  'November',
  'Dezember',
];

function emptyUnit(): BusinessUnitInput {
  return { kind: 'OTHER', name: '', shortName: '', fiscalYearStartMonth: 1 };
}

function Toggle({
  checked,
  onChange,
  title,
  text,
}: {
  checked: boolean;
  onChange: (checked: boolean) => void;
  title: string;
  text: string;
}) {
  return (
    <label className="flex items-start gap-3">
      <input
        type="checkbox"
        className="switch mt-0.5"
        checked={checked}
        onChange={(event) => onChange(event.target.checked)}
      />
      <span>
        <span className="block text-sm font-medium text-primary">{title}</span>
        <span className="block text-xs text-muted">{text}</span>
      </span>
    </label>
  );
}

/**
 * Grundeinstellungen, die die betreuende Stelle festlegt: die Betriebe, denen
 * Leistungen zugeordnet werden, und die steuerlichen Rahmendaten. Die
 * Nutzerin selbst sieht diese Seite nicht.
 */
export function AdvisorPanel({
  settings,
  businessUnits,
  actions: hostActions,
  intro,
}: {
  settings: Settings;
  businessUnits: BusinessUnit[];
  /** Steht unter der Überschrift, etwa der Stand der Einrichtung. */
  intro?: ReactNode;
  actions: Pick<TaxoneActions, 'saveAdvisorSettings' | 'saveBusinessUnit'>;
}) {
  const actions = useActions(hostActions);
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [form, setForm] = useState<AdvisorSettingsInput>({
    advisorLabel: settings.advisorLabel,
    smallBusiness: settings.smallBusiness,
    priorYearRevenueOver800k: settings.priorYearRevenueOver800k,
    strictApproval: settings.strictApproval,
    lockTaxIds: settings.lockTaxIds,
    lockAccounts: settings.lockAccounts,
    taxNumber: settings.seller.taxNumber ?? '',
    vatId: settings.seller.vatId ?? '',
    sellerId: settings.seller.sellerId ?? '',
  });
  // Die Kennungen, wie das Formular sie zuletzt kannte. Gesendet wird nur, was hier geändert wurde:
  // So überschreibt ein länger offenes Formular nicht, was die Nutzerin inzwischen eingetragen hat.
  const [taxIdsBase, setTaxIdsBase] = useState({
    taxNumber: settings.seller.taxNumber ?? '',
    vatId: settings.seller.vatId ?? '',
    sellerId: settings.seller.sellerId ?? '',
  });
  // Kilometersatz als Text in Euro; leer heißt: noch nicht festgelegt.
  const [rate, setRate] = useState(
    settings.mileageRateCents ? (settings.mileageRateCents / 100).toFixed(2).replace('.', ',') : '',
  );
  const [unit, setUnit] = useState<BusinessUnitInput | null>(null);
  // Das Betriebsformular hat eigene Meldung und eigenen Ladezustand: Beides gehört an seine Knöpfe.
  const [unitPending, startUnitTransition] = useTransition();
  const [unitError, setUnitError] = useState<string | null>(null);
  const openUnit = (next: BusinessUnitInput | null) => {
    setUnitError(null);
    setUnit(next);
  };

  const patch = (change: Partial<AdvisorSettingsInput>) => {
    setSaved(false);
    setForm((current) => ({ ...current, ...change }));
  };

  function saveSettings(event: React.FormEvent) {
    event.preventDefault();
    setError(null);
    // Erst weg, dann wieder da: So sagt der Vorleser auch ein zweites Speichern an.
    setSaved(false);
    const mileageRateCents = rate.trim() ? parseEuro(rate) : null;
    if (rate.trim() && (!mileageRateCents || mileageRateCents > 500)) {
      return setError('Bitte den Kilometersatz in Euro angeben, zum Beispiel 0,30.');
    }
    const { taxNumber = '', vatId = '', sellerId = '', ...rest } = form;
    startTransition(async () => {
      const result = await actions.saveAdvisorSettings({
        ...rest,
        mileageRateCents,
        ...(taxNumber !== taxIdsBase.taxNumber ? { taxNumber } : {}),
        ...(vatId !== taxIdsBase.vatId ? { vatId } : {}),
        ...(sellerId !== taxIdsBase.sellerId ? { sellerId } : {}),
      });
      if (!result.ok) return setError(result.error);
      // Das Formular bleibt nach dem Neuladen stehen; ab jetzt gilt das Gespeicherte als Ausgangsstand.
      setTaxIdsBase({ taxNumber, vatId, sellerId });
      setSaved(true);
      router.refresh();
    });
  }

  function saveUnit(event: React.FormEvent) {
    event.preventDefault();
    if (!unit) return;
    setUnitError(null);
    startUnitTransition(async () => {
      const result = await actions.saveBusinessUnit(unit);
      if (!result.ok) return setUnitError(result.error);
      setUnit(null);
      router.refresh();
    });
  }

  return (
    <div className="tx1-page tx1-page-narrow">
      <h1 className="tx1-h1">Betreuung</h1>
      <p className="tx1-lead">Grundeinstellungen, die die betreuende Stelle festlegt.</p>
      {intro ? <div className="mt-6">{intro}</div> : null}

      <section className="card mt-6 overflow-hidden">
        <div className="card-header">
          <h2 className="tx1-section-title">Betriebe</h2>
          <button type="button" className="btn-secondary" onClick={() => openUnit(emptyUnit())}>
            <Plus className="h-4 w-4" aria-hidden />
            Betrieb
          </button>
        </div>
        {businessUnits.length === 0 ? (
          <p className="px-6 py-6 text-sm text-muted">
            Noch kein Betrieb. Jede Leistung im Katalog gehört zu einem Betrieb.
          </p>
        ) : (
          <ul className="divide-y divide-border-subtle">
            {businessUnits.map((entry) => (
              <li key={entry.id} className="tx1-row">
                <UnitBadge unit={entry} />
                <div className="min-w-0 flex-1">
                  <p className="tx1-row-title">{entry.name}</p>
                  <p className="tx1-row-sub">
                    {KIND_LABEL[entry.kind]} · Wirtschaftsjahr ab{' '}
                    {MONTHS[entry.fiscalYearStartMonth - 1]}
                  </p>
                </div>
                <button
                  type="button"
                  className="icon-action"
                  aria-label={`${entry.name} bearbeiten`}
                  onClick={() => openUnit({ ...entry })}
                >
                  <Pencil className="h-4 w-4" />
                </button>
              </li>
            ))}
          </ul>
        )}
        {unit ? (
          <form onSubmit={saveUnit} className="space-y-4 border-t border-default p-5">
            <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_9rem]">
              <Field label="Name des Betriebs">
                <input
                  className="input"
                  value={unit.name}
                  onChange={(event) => setUnit({ ...unit, name: event.target.value })}
                  required
                />
              </Field>
              <Field label="Kurzform" hint="Für die farbige Marke.">
                <input
                  className="input"
                  value={unit.shortName}
                  maxLength={12}
                  onChange={(event) => setUnit({ ...unit, shortName: event.target.value })}
                  required
                />
              </Field>
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Art">
                <select
                  className="input"
                  value={unit.kind}
                  onChange={(event) =>
                    setUnit({ ...unit, kind: event.target.value as BusinessUnitKind })
                  }
                >
                  {(Object.keys(KIND_LABEL) as BusinessUnitKind[]).map((kind) => (
                    <option key={kind} value={kind}>
                      {KIND_LABEL[kind]}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label="Wirtschaftsjahr beginnt im">
                <select
                  className="input"
                  value={unit.fiscalYearStartMonth}
                  onChange={(event) =>
                    setUnit({ ...unit, fiscalYearStartMonth: Number(event.target.value) })
                  }
                >
                  {MONTHS.map((month, index) => (
                    <option key={month} value={index + 1}>
                      {month}
                    </option>
                  ))}
                </select>
              </Field>
            </div>
            <ErrorNote message={unitError} />
            <div className="flex justify-end gap-2">
              <button type="button" className="btn-secondary" onClick={() => openUnit(null)}>
                Abbrechen
              </button>
              <button type="submit" className="btn-primary" disabled={unitPending}>
                {unitPending ? 'Speichert …' : 'Betrieb speichern'}
              </button>
            </div>
          </form>
        ) : null}
      </section>

      <form onSubmit={saveSettings} className="card mt-4 space-y-5 p-5 sm:p-6">
        <h2 className="tx1-section-title">Steuerliche Rahmendaten</h2>
        <Toggle
          checked={form.strictApproval}
          onChange={(strictApproval) => patch({ strictApproval })}
          title="Nur freigegebene Leistungen zulassen"
          text="Leistungen ohne fachliche Freigabe sind dann beim Schreiben von Belegen gesperrt."
        />
        <Toggle
          checked={form.smallBusiness}
          onChange={(smallBusiness) => patch({ smallBusiness })}
          title="Kleinunternehmer nach § 19 UStG"
          text="Wirkt auf den Hinweis zur E-Rechnungspflicht. Die Steuer der Leistungen legt der Katalog fest."
        />
        <Toggle
          checked={form.priorYearRevenueOver800k}
          onChange={(priorYearRevenueOver800k) => patch({ priorYearRevenueOver800k })}
          title="Gesamtumsatz des Vorjahres über 800.000 €"
          text="Maßgeblich für die Übergangsregel zur E-Rechnung im Jahr 2027."
        />
        <div className="space-y-3 border-t border-default pt-5">
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Steuernummer">
              <input
                className="input"
                value={form.taxNumber ?? ''}
                onChange={(event) => patch({ taxNumber: event.target.value })}
                autoComplete="off"
              />
            </Field>
            <Field label="USt-IdNr.">
              <input
                className="input"
                value={form.vatId ?? ''}
                onChange={(event) => patch({ vatId: event.target.value })}
                autoComplete="off"
                placeholder="DE…"
              />
            </Field>
            <Field label="Verkäuferkennung (BT-29)" hint="Nur nötig, wenn es keine USt-IdNr. gibt.">
              <input
                className="input"
                value={form.sellerId ?? ''}
                onChange={(event) => patch({ sellerId: event.target.value })}
                autoComplete="off"
                maxLength={100}
              />
            </Field>
          </div>
          <Toggle
            checked={form.lockTaxIds ?? false}
            onChange={(lockTaxIds) => patch({ lockTaxIds })}
            title="Steuernummer und USt-IdNr. sperren"
            text="Beide stehen dann in den Einstellungen der Nutzerin, ändern kann sie nur die betreuende Stelle."
          />
          <Toggle
            checked={form.lockAccounts ?? false}
            onChange={(lockAccounts) => patch({ lockAccounts })}
            title="Konten legt nur die betreuende Stelle an"
            text="Die Nutzerin ordnet ihre Eingangsrechnungen weiter zu, legt aber keine eigenen Konten an."
          />
        </div>
        <Field
          label="Bezeichnung der betreuenden Stelle"
          hint="So steht es in Hinweisen, zum Beispiel: Das legt … fest."
        >
          <input
            className="input"
            value={form.advisorLabel}
            onChange={(event) => patch({ advisorLabel: event.target.value })}
          />
        </Field>
        <Field
          label="Kilometersatz für Fahrten"
          hint="In Euro je gefahrenem Kilometer. Leer lassen, solange nichts festgelegt ist: Fahrten lassen sich dann eintragen, aber nicht abrechnen."
        >
          <input
            className="input max-w-40"
            inputMode="decimal"
            placeholder="z. B. 0,30"
            value={rate}
            onChange={(event) => {
              setSaved(false);
              setRate(event.target.value);
            }}
          />
        </Field>
        <ErrorNote message={error} />
        <div className="flex items-center justify-end gap-3">
          {/* Immer da, damit ein Vorleser das „Gespeichert" ansagt, sobald es erscheint. */}
          <span
            role="status"
            className="flex items-center gap-1.5 text-sm font-medium text-emerald-700 dark:text-emerald-400"
          >
            {saved ? (
              <>
                <Check className="h-4 w-4" aria-hidden />
                Gespeichert
              </>
            ) : null}
          </span>
          <button type="submit" className="btn-primary tx1-btn-lg" disabled={pending}>
            {pending ? 'Speichert …' : 'Speichern'}
          </button>
        </div>
      </form>
    </div>
  );
}
