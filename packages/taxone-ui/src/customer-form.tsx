'use client';

import { Plus, X } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import type { CustomerInput } from '@taxone/core';
import {
  MAX_BUDGET_HOURS,
  fmtQuantity,
  parseHours,
  parseQuantity,
  type Customer,
  type CustomerKind,
} from '@taxone/core/client';
import { useAction } from './action-call';
import type { TaxoneActions } from './actions';
import { ErrorNote, Field, Segmented } from './bits';
import { useTaxone } from './config';

const KINDS: ReadonlyArray<{ value: CustomerKind; label: string }> = [
  { value: 'private', label: 'Privatperson' },
  { value: 'business', label: 'Firma' },
  { value: 'public', label: 'Behörde' },
];

function initial(customer?: Customer | null): CustomerInput {
  return {
    id: customer?.id,
    kind: customer?.kind ?? 'private',
    name: customer?.name ?? '',
    contactName: customer?.contactName ?? '',
    street: customer?.street ?? '',
    postalCode: customer?.postalCode ?? '',
    city: customer?.city ?? '',
    countryIso: customer?.countryIso ?? 'DE',
    email: customer?.email ?? '',
    vatId: customer?.vatId ?? '',
    buyerReference: customer?.buyerReference ?? '',
  };
}

/** Eine Zeile der Projektliste; `key` hält die Zeile beim Tippen fest. */
interface ProjectRow {
  key: string;
  id?: string;
  label: string;
  reference: string;
  archived: boolean;
  /** Bewilligte Stunden als Text, wie getippt; leer heißt kein Kontingent. */
  budget: string;
}

/**
 * Eine getippte Stundenzahl über dem Höchstwert, etwa „150.000" oder „200000 Std.".
 * `parseHours` nimmt sie nicht an; die Meldung soll dann die Grenze nennen statt
 * um eine Zahl zu bitten. Gelesen wird dafür nur, was nach Ziffern aussieht.
 */
function overHourLimit(text: string): boolean {
  const hours = parseQuantity(text.replace(/[^\d.,]/g, ''));
  return hours !== null && hours > MAX_BUDGET_HOURS;
}

function projectRows(customer?: Customer | null): ProjectRow[] {
  return (customer?.projects ?? []).map((project) => ({
    key: project.id,
    id: project.id,
    label: project.label,
    reference: project.reference ?? '',
    archived: project.archived ?? false,
    budget: project.budgetHours ? String(project.budgetHours).replace('.', ',') : '',
  }));
}

/**
 * Kundenformular. Fragt nur, was für die gewählte Art gebraucht wird: bei
 * Privatpersonen Name und Anschrift, bei Firmen zusätzlich E-Mail und
 * USt-IdNr., bei Behörden die Leitweg-ID. Firmen und Behörden können Projekte
 * haben (TX1-PRJ-001), etwa die einzelnen Fälle eines öffentlichen Trägers.
 */
export function CustomerFields({
  customer,
  saveCustomer: hostSaveCustomer,
  onSaved,
  onCancel,
  submitLabel = 'Kunde speichern',
}: {
  customer?: Customer | null;
  saveCustomer: TaxoneActions['saveCustomer'];
  onSaved: (customer: Customer) => void;
  onCancel?: () => void;
  submitLabel?: string;
}) {
  const saveCustomer = useAction(hostSaveCustomer);
  const [form, setForm] = useState<CustomerInput>(() => initial(customer));
  const [projects, setProjects] = useState<ProjectRow[]>(() => projectRows(customer));
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const set = <K extends keyof CustomerInput>(key: K, value: CustomerInput[K]) =>
    setForm((current) => ({ ...current, [key]: value }));
  const business = form.kind !== 'private';
  const patchProject = (key: string, patch: Partial<ProjectRow>) =>
    setProjects((rows) => rows.map((row) => (row.key === key ? { ...row, ...patch } : row)));

  function submit(event: React.FormEvent) {
    event.preventDefault();
    event.stopPropagation();
    setError(null);
    // Die bewilligten Stunden lesen wie getippt („40", „40 Std.", „12,5 h"). Was
    // sich nicht lesen lässt, wird nicht still zu „kein Kontingent".
    const hoursOf = new Map<string, number>();
    for (const [index, row] of projects.entries()) {
      const text = row.budget.trim();
      if (!text) continue;
      const hours = parseHours(text);
      if (hours === null) {
        setError(
          overHourLimit(text)
            ? `Projekt ${index + 1}: Bitte die bewilligten Stunden prüfen, höchstens ${fmtQuantity(MAX_BUDGET_HOURS)}.`
            : `Projekt ${index + 1}: Bitte die bewilligten Stunden als Zahl eingeben, zum Beispiel 40.`,
        );
        return;
      }
      hoursOf.set(row.key, hours);
    }
    startTransition(async () => {
      // Die Projekte gehen immer als ganze Liste mit; leere Zeilen fallen weg.
      const result = await saveCustomer({
        ...form,
        projects: projects
          .filter((row) => row.label.trim() || row.reference.trim())
          .map(({ key, budget: _budget, ...row }) => {
            const hours = hoursOf.get(key);
            return { ...row, ...(hours !== undefined ? { budgetHours: hours } : {}) };
          }),
      });
      if (result.ok) onSaved(result.data);
      else setError(result.error);
    });
  }

  return (
    <form onSubmit={submit} className="space-y-4">
      <Segmented
        label="Art des Kunden"
        value={form.kind}
        onChange={(kind) => set('kind', kind)}
        options={KINDS}
      />
      <Field label={business ? 'Name der Firma oder Behörde' : 'Name'}>
        <input
          className="input"
          value={form.name}
          onChange={(event) => set('name', event.target.value)}
          autoComplete="off"
          required
          placeholder={business ? 'z. B. Reiterhof Sonnental GmbH' : 'z. B. Familie Musterbürger'}
        />
      </Field>
      {business ? (
        <Field label="Ansprechperson (freiwillig)">
          <input
            className="input"
            value={form.contactName ?? ''}
            onChange={(event) => set('contactName', event.target.value)}
            autoComplete="off"
          />
        </Field>
      ) : null}
      <Field label="Straße und Hausnummer">
        <input
          className="input"
          value={form.street}
          onChange={(event) => set('street', event.target.value)}
          autoComplete="off"
        />
      </Field>
      <div className="grid grid-cols-[7rem_minmax(0,1fr)] gap-3">
        <Field label="PLZ">
          <input
            className="input"
            inputMode="numeric"
            value={form.postalCode}
            onChange={(event) => set('postalCode', event.target.value)}
            autoComplete="off"
          />
        </Field>
        <Field label="Ort">
          <input
            className="input"
            value={form.city}
            onChange={(event) => set('city', event.target.value)}
            autoComplete="off"
          />
        </Field>
      </div>
      <Field
        label={business ? 'E-Mail für Rechnungen' : 'E-Mail (freiwillig)'}
        hint={
          business
            ? 'An diese Adresse gehen neue Belege; schon ausgestellte behalten ihre Adresse.'
            : undefined
        }
      >
        <input
          className="input"
          type="email"
          value={form.email ?? ''}
          onChange={(event) => set('email', event.target.value)}
          autoComplete="off"
        />
      </Field>
      {form.kind === 'business' ? (
        <Field label="USt-IdNr. des Kunden (freiwillig)">
          <input
            className="input"
            value={form.vatId ?? ''}
            onChange={(event) => set('vatId', event.target.value)}
            autoComplete="off"
            placeholder="DE…"
          />
        </Field>
      ) : null}
      {form.kind === 'public' ? (
        <Field
          label="Leitweg-ID"
          hint="Steht im Auftrag der Behörde. Ohne sie lässt sich die XRechnung oft nicht zuordnen."
        >
          <input
            className="input"
            value={form.buyerReference ?? ''}
            onChange={(event) => set('buyerReference', event.target.value)}
            autoComplete="off"
          />
        </Field>
      ) : null}
      {business || projects.length > 0 ? (
        <fieldset className="space-y-3">
          <legend className="label">Projekte (freiwillig)</legend>
          <p className="text-xs text-muted">
            Rechnet dieser Kunde je Fall ab, etwa ein Jugendamt je Kind? Dann legen Sie jeden Fall
            hier an. Die Bezeichnung steht so auf der Rechnung. Nehmen Sie die, die der Kunde selbst
            verwendet.
          </p>
          {projects.map((row, index) => (
            <div
              key={row.key}
              className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-2 rounded-xl border border-default p-3"
            >
              <input
                className="input col-span-2"
                aria-label={`Projekt ${index + 1}: Bezeichnung`}
                placeholder="Bezeichnung, z. B. Hilfe für M. B."
                value={row.label}
                maxLength={120}
                onChange={(event) => patchProject(row.key, { label: event.target.value })}
                autoComplete="off"
              />
              <input
                className="input"
                aria-label={`Projekt ${index + 1}: Aktenzeichen`}
                placeholder="Aktenzeichen (freiwillig)"
                value={row.reference}
                maxLength={60}
                onChange={(event) => patchProject(row.key, { reference: event.target.value })}
                autoComplete="off"
              />
              {row.id ? (
                <label className="flex items-center gap-2 text-sm text-secondary">
                  <input
                    type="checkbox"
                    className="switch"
                    checked={row.archived}
                    onChange={(event) => patchProject(row.key, { archived: event.target.checked })}
                  />
                  Abgeschlossen
                </label>
              ) : (
                <button
                  type="button"
                  className="tx1-btn-ghost"
                  onClick={() =>
                    setProjects((rows) => rows.filter((entry) => entry.key !== row.key))
                  }
                >
                  <X className="h-4 w-4" aria-hidden />
                  Entfernen
                </button>
              )}
              <input
                className="input col-span-2"
                aria-label={`Projekt ${index + 1}: bewilligte Stunden`}
                placeholder="Bewilligte Stunden (freiwillig)"
                inputMode="decimal"
                value={row.budget}
                onChange={(event) => patchProject(row.key, { budget: event.target.value })}
                autoComplete="off"
              />
            </div>
          ))}
          <button
            type="button"
            className="btn-secondary"
            onClick={() =>
              setProjects((rows) => [
                ...rows,
                { key: crypto.randomUUID(), label: '', reference: '', archived: false, budget: '' },
              ])
            }
          >
            <Plus className="h-4 w-4" aria-hidden />
            Projekt hinzufügen
          </button>
        </fieldset>
      ) : null}

      <ErrorNote message={error} />
      <div className="flex flex-col-reverse gap-2 pt-1 sm:flex-row sm:justify-end">
        {onCancel ? (
          <button type="button" className="btn-secondary tx1-btn-lg" onClick={onCancel}>
            Abbrechen
          </button>
        ) : null}
        <button type="submit" className="btn-primary tx1-btn-lg" disabled={pending}>
          {pending ? 'Speichert …' : submitLabel}
        </button>
      </div>
    </form>
  );
}

/** Seite „Kunde anlegen / bearbeiten". */
export function CustomerFormView({
  customer,
  saveCustomer: hostSaveCustomer,
}: {
  customer?: Customer | null;
  saveCustomer: TaxoneActions['saveCustomer'];
}) {
  const saveCustomer = useAction(hostSaveCustomer);
  const router = useRouter();
  const { paths } = useTaxone();
  return (
    <div className="tx1-page tx1-page-narrow">
      <h1 className="tx1-h1">{customer ? customer.name : 'Neuer Kunde'}</h1>
      <p className="tx1-lead">
        {customer
          ? `Kundennummer ${customer.number}`
          : 'Nur das Nötigste. Alles lässt sich später ändern.'}
      </p>
      <div className="card mt-6 p-5 sm:p-6">
        <CustomerFields
          customer={customer}
          saveCustomer={saveCustomer}
          onCancel={() => router.push(paths.customers)}
          onSaved={() => {
            router.push(paths.customers);
            router.refresh();
          }}
        />
      </div>
    </div>
  );
}
