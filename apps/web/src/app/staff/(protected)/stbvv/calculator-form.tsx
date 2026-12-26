'use client';
import { useId, useState } from 'react';
import Link from 'next/link';
import {
  STBVV_CATALOG,
  STBVV_GENERAL_RULES,
  STBVV_VERSION,
  calculateStbvv,
  normalizeFeeMatter,
  type FeeLineInput,
  type FeeExpenseInput,
  type FeeCalculation,
  type FeeCalculationInput,
} from '@taxtronik/tax';
import { saveStbvvQuoteAction, createStbvvDraftAction } from './actions';
import { BetragsfeldZahl } from '@/components/ui/betragsfeld';
import { ClientCombobox, type ClientComboboxValue } from '@/components/ui/client-combobox';
import type { Zahlregel } from '@/lib/betrag';
import { fmtDecimal, fmtEUR } from '@/lib/fmt';
import { readableTrace } from '@/lib/stbvv-trace';
import type { ActionResult } from '@/server/actions/types';
import { ActionFormError, useActionForm } from '@/components/action-form';
import { callAction } from '@/lib/call-action';
const field = 'input mt-1 block';
const euro = (c: number) => fmtEUR(c / 100);
const id = () => crypto.randomUUID();
const newLine = (): FeeLineInput => ({
  id: id(),
  feeId: '24-1-1',
  matter: '',
  rate: 1,
  rawValue: 0,
  quantity: 1,
  justification: '',
});
// Fachkatalog: STBVV-CALCULATION-001. Beträge und Zahlen in deutscher Schreibweise.
// Leer oder unlesbar ist `NaN`; der Rechner weist das mit einer Meldung ab.
const BETRAG: Zahlregel = { min: 0 };
const BETRAG_MIT_VORZEICHEN: Zahlregel = {};
const ZAHL: Zahlregel = { min: 0, nachkommastellen: 6, art: 'zahl' };

// Ein Wechsel von Tatbestand oder Auslagenart blendet Felder aus; ihre früheren
// Angaben bleiben im Formular stehen. Gerechnet und gespeichert wird nur, was zur
// gewählten Art gehört.
function shownLine(line: FeeLineInput, lines: readonly FeeLineInput[]): FeeLineInput {
  const { kind, table } = STBVV_CATALOG.find((d) => d.id === line.feeId)!;
  const credit = lines.find((l) => l.id === line.creditFromLineId);
  return {
    ...line,
    rawValue: kind === 'VALUE' ? line.rawValue : undefined,
    weightedHectares: table === 'D' || table === 'Da' ? line.weightedHectares : undefined,
    minutes: kind === 'TIME' ? line.minutes : undefined,
    manualAmount: kind === 'EXTERNAL' ? line.manualAmount : undefined,
    quantity: kind === 'TIME' || kind === 'EXTERNAL' ? 1 : line.quantity,
    nonNaturalPerson: line.feeId === '24-1-10' ? line.nonNaturalPerson : undefined,
    creditFromLineId: credit?.feeId === '21-1' ? credit.id : undefined,
  };
}
const EXPENSE_FIELDS: Record<FeeExpenseInput['kind'], ReadonlyArray<keyof FeeExpenseInput>> = {
  POST_PERCENT: [],
  POST_ACTUAL: ['amount'],
  DOCUMENTS: ['pagesBw', 'pagesColor'],
  ELECTRONIC_DOCUMENTS: ['files', 'scanEquivalentCents'],
  TRAVEL_KM: ['km'],
  ABSENCE: ['hours', 'foreignUplift'],
  ACTUAL: ['amount'],
};
function shownExpense(expense: FeeExpenseInput): FeeExpenseInput {
  const { id, matter, kind, justification } = expense;
  return {
    id,
    matter,
    kind,
    justification,
    ...Object.fromEntries(EXPENSE_FIELDS[kind].map((name) => [name, expense[name]])),
  };
}
function Zahlfeld({
  label,
  value,
  onChange,
  regel = ZAHL,
}: {
  label: string;
  value: number | undefined;
  onChange: (v: number) => void;
  regel?: Zahlregel;
}) {
  const feldId = useId();
  return (
    <div className="block text-sm font-medium text-secondary">
      <label htmlFor={feldId}>{label}</label>
      <BetragsfeldZahl
        id={feldId}
        className={field}
        regel={regel}
        wert={value ?? Number.NaN}
        leerAls={Number.NaN}
        onWert={(v) => onChange(v ?? Number.NaN)}
      />
    </div>
  );
}
function StbvvClientField({
  fixedClient,
  client,
  onChange,
}: {
  fixedClient?: { id: string; name: string };
  client: ClientComboboxValue | null;
  onChange: (client: ClientComboboxValue | null) => void;
}) {
  if (fixedClient) {
    return <input id="stbvv-client" className="input" value={fixedClient.name} readOnly />;
  }
  return (
    <ClientCombobox
      id="stbvv-client"
      filters={['notEnded', 'notAnonymized']}
      value={client}
      onChange={onChange}
      placeholder="Mandat auswählen — Name, DATEV- oder Addison-Nr."
    />
  );
}
/** Gespeicherte Kalkulation als Vorlage einer neuen. */
export interface FeeCalculatorTemplate {
  title: string;
  input: FeeCalculationInput;
}
/**
 * Startwerte des Formulars. Rechtsstand und fachliche Prüfung sind auch bei einer
 * Kopie neu zu bestätigen. Tatbestände, die der aktuelle Katalog nicht mehr kennt,
 * entfallen mit Hinweis.
 */
function initialValues(template: FeeCalculatorTemplate | undefined) {
  const input = template?.input;
  const source = input?.lines ?? [];
  const known = source.filter((l) => STBVV_CATALOG.some((d) => d.id === l.feeId));
  const ids = new Set(known.map((l) => l.id));
  const dropped = source.length - known.length;
  return {
    title: template?.title ?? 'Gebührenkalkulation',
    lines: known.map((l) =>
      l.creditFromLineId && !ids.has(l.creditFromLineId)
        ? { ...l, creditFromLineId: undefined }
        : l,
    ),
    expenses: input?.expenses ?? [],
    vatRate: input?.vatRate ?? 19,
    vatExemptionReason: input?.vatExemptionReason ?? '',
    message: dropped
      ? `${dropped === 1 ? '1 Position' : `${dropped} Positionen`} mit entfallenem Gebührentatbestand nicht übernommen.`
      : '',
  };
}
export function FeeCalculatorForm({
  canSave,
  fixedClient,
  template,
}: {
  canSave: boolean;
  /** Mandantenakte: fester Mandant statt Auswahl. */
  fixedClient?: { id: string; name: string };
  template?: FeeCalculatorTemplate;
}) {
  const [initial] = useState(() => initialValues(template));
  const [lines, setLines] = useState<FeeLineInput[]>(initial.lines);
  const [expenses, setExpenses] = useState<FeeExpenseInput[]>(initial.expenses);
  // Serversuche statt vorgeladenem Bestand; keine stille Vorauswahl.
  const [client, setClient] = useState<ClientComboboxValue | null>(fixedClient ?? null);
  const clientId = client?.id ?? '';
  const [title, setTitle] = useState(initial.title);
  const [currentLawConfirmed, setLaw] = useState(false),
    [matterReviewConfirmed, setReview] = useState(false);
  const [vatRate, setVat] = useState<0 | 19>(initial.vatRate),
    [vatExemptionReason, setReason] = useState(initial.vatExemptionReason);
  const [result, setResult] = useState<FeeCalculation | null>(null),
    [message, setMessage] = useState(initial.message),
    [pending, setPending] = useState(false);
  const update = (i: number, patch: Partial<FeeLineInput>) => {
    setLines((old) => old.map((l, j) => (i === j ? { ...l, ...patch } : l)));
    setResult(null);
  };
  const updateExpense = (i: number, patch: Partial<FeeExpenseInput>) => {
    setExpenses((old) => old.map((l, j) => (i === j ? { ...l, ...patch } : l)));
    setResult(null);
  };
  const input = (): FeeCalculationInput => ({
    lawVersion: STBVV_VERSION,
    currentLawConfirmed,
    matterReviewConfirmed,
    lines: lines.map((l) => shownLine(l, lines)),
    expenses: expenses.map(shownExpense),
    vatRate,
    vatExemptionReason,
  });
  function preview() {
    try {
      const next = calculateStbvv(input());
      setResult(next);
      setMessage('');
      return next;
    } catch (e) {
      setResult(null);
      setMessage((e as Error).message);
      return null;
    }
  }
  return (
    <div className="space-y-5">
      <div className="card grid gap-4 p-5 md:grid-cols-2">
        <div className="block text-sm font-medium text-secondary">
          <label htmlFor="stbvv-client">Mandat</label>
          <div className="mt-1">
            <StbvvClientField fixedClient={fixedClient} client={client} onChange={setClient} />
          </div>
        </div>
        <label className="block text-sm font-medium text-secondary">
          Bezeichnung
          <input
            className={field}
            value={title}
            maxLength={200}
            onChange={(e) => setTitle(e.target.value)}
          />
        </label>
      </div>
      {lines.map((l, i) => {
        const d = STBVV_CATALOG.find((d) => d.id === l.feeId)!;
        return (
          <fieldset key={l.id} className="card p-5 space-y-4">
            <legend className="px-2 font-semibold">Position {i + 1}</legend>
            <label className="block text-sm font-medium text-secondary">
              Gebührentatbestand
              <select
                className={field}
                value={l.feeId}
                onChange={(e) => {
                  const next = STBVV_CATALOG.find((d) => d.id === e.target.value)!;
                  update(i, {
                    feeId: next.id,
                    rate: next.min,
                    consumerFirstConsultation: false,
                    creditFromLineId: undefined,
                  });
                }}
              >
                {STBVV_CATALOG.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.provision} · {d.label}
                  </option>
                ))}
              </select>
            </label>
            <p className="text-sm text-muted">
              {d.valueHint}{' '}
              <a href={d.source} target="_blank" rel="noopener noreferrer" className="underline">
                Amtliche Vorschrift
              </a>
            </p>
            <div className="grid gap-3 md:grid-cols-3">
              <label className="block text-sm font-medium text-secondary">
                Angelegenheit / Gegenstand / Zeitraum
                <input
                  className={field}
                  value={l.matter}
                  maxLength={160}
                  onChange={(e) => update(i, { matter: e.target.value })}
                  placeholder="z. B. Buchführung 2026"
                />
              </label>
              {d.kind === 'VALUE' && (
                <Zahlfeld
                  label="Ausgangswert in Euro (vor Mindestwert / Prozentsatz)"
                  value={l.rawValue}
                  onChange={(v) => update(i, { rawValue: v })}
                  regel={d.valueSign === 'NONNEGATIVE' ? BETRAG : BETRAG_MIT_VORZEICHEN}
                />
              )}
              {(d.table === 'D' || d.table === 'Da') && (
                <Zahlfeld
                  label="Gewichtete Betriebsfläche (ha)"
                  value={l.weightedHectares}
                  onChange={(v) => update(i, { weightedHectares: v })}
                />
              )}
              {d.kind !== 'EXTERNAL' && (
                <Zahlfeld
                  label={
                    d.kind === 'VALUE'
                      ? `Gewählter Zähler (${fmtDecimal(d.min)}–${fmtDecimal(d.max)}) / ${d.denominator}`
                      : `Gewählter Betrag (${fmtDecimal(d.min)}–${fmtDecimal(d.max)} €)`
                  }
                  value={l.rate}
                  onChange={(v) => update(i, { rate: v })}
                  regel={d.kind === 'VALUE' ? ZAHL : BETRAG}
                />
              )}
              {d.kind === 'TIME' && (
                <Zahlfeld
                  label="Zusammengefasste Minuten"
                  value={l.minutes}
                  onChange={(v) => update(i, { minutes: v })}
                />
              )}
              {d.kind === 'EXTERNAL' && (
                <Zahlfeld
                  label="Manuell ermittelter Nettobetrag (€)"
                  value={l.manualAmount}
                  onChange={(v) => update(i, { manualAmount: v })}
                  regel={BETRAG}
                />
              )}
              {d.kind !== 'TIME' && d.kind !== 'EXTERNAL' && (
                <Zahlfeld
                  label={`Anzahl (${d.unit})`}
                  value={l.quantity}
                  onChange={(v) => update(i, { quantity: v })}
                />
              )}
            </div>
            {d.id === '21-1' && (
              <label className="block">
                <input
                  type="checkbox"
                  checked={l.consumerFirstConsultation ?? false}
                  onChange={(e) => update(i, { consumerFirstConsultation: e.target.checked })}
                />{' '}
                Erstes Beratungsgespräch eines Verbrauchers (190-Euro-Grenze)
              </label>
            )}
            {d.id === '24-1-10' && (
              <label className="block">
                <input
                  type="checkbox"
                  checked={l.nonNaturalPerson ?? false}
                  onChange={(e) => update(i, { nonNaturalPerson: e.target.checked })}
                />{' '}
                Keine natürliche Person (Mindestwert 25.000 Euro)
              </label>
            )}
            <label className="block text-sm font-medium text-secondary">
              Beratung aus dieser Kalkulation anrechnen (§ 21 Abs. 1)
              <select
                className={field}
                value={l.creditFromLineId ?? ''}
                onChange={(e) => update(i, { creditFromLineId: e.target.value || undefined })}
              >
                <option value="">Keine Anrechnung ausgewählt</option>
                {lines
                  .filter((s) => s.feeId === '21-1' && s.id !== l.id)
                  .map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.matter || 'Beratung'}
                    </option>
                  ))}
              </select>
            </label>
            <label className="block text-sm font-medium text-secondary">
              Wertberechnung, Rahmenwahl, Abgrenzung und Nachweis
              <textarea
                className={field}
                value={l.justification}
                minLength={10}
                maxLength={4000}
                onChange={(e) => update(i, { justification: e.target.value })}
              />
            </label>
            <button
              type="button"
              className="btn-secondary"
              onClick={() => {
                setLines((old) => old.filter((_, j) => j !== i));
                setResult(null);
              }}
            >
              Position entfernen
            </button>
          </fieldset>
        );
      })}
      <button
        type="button"
        className="btn-secondary"
        onClick={() => {
          setLines((old) => [...old, newLine()]);
          setResult(null);
        }}
      >
        Gebührenposition hinzufügen ({STBVV_CATALOG.length} Katalogeinträge)
      </button>
      {expenses.map((e, i) => (
        <fieldset key={e.id} className="card p-5 space-y-4">
          <legend className="px-2 font-semibold">Auslage {i + 1}</legend>
          <div className="grid gap-3 md:grid-cols-2">
            <label className="block text-sm font-medium text-secondary">
              Art
              <select
                className={field}
                value={e.kind}
                onChange={(v) =>
                  updateExpense(i, { kind: v.target.value as FeeExpenseInput['kind'] })
                }
              >
                <option value="POST_PERCENT">§ 16: Postpauschale 20 %, höchstens 20 €</option>
                <option value="POST_ACTUAL">§ 16: tatsächliche Postkosten</option>
                <option value="DOCUMENTS">§ 17 / VV 7000: erstattungsfähige Papierseiten</option>
                <option value="ELECTRONIC_DOCUMENTS">
                  § 17 / VV 7000: elektronische Dateien je Arbeitsgang
                </option>
                <option value="TRAVEL_KM">§ 18: Fahrtkosten 0,42 €/km</option>
                <option value="ABSENCE">§ 18: Abwesenheit je Tag</option>
                <option value="ACTUAL">Tatsächliche Auslagen / Softwarekosten mit Nachweis</option>
              </select>
            </label>
            <label className="block text-sm font-medium text-secondary">
              Angelegenheit
              <select
                className={field}
                value={normalizeFeeMatter(e.matter)}
                onChange={(v) => updateExpense(i, { matter: v.target.value })}
              >
                <option value="">Bitte wählen</option>
                {[...new Set(lines.map((l) => normalizeFeeMatter(l.matter)).filter(Boolean))].map(
                  (m) => (
                    <option key={m} value={m}>
                      {m}
                    </option>
                  ),
                )}
              </select>
            </label>
            {['ACTUAL', 'POST_ACTUAL'].includes(e.kind) && (
              <Zahlfeld
                label="Tatsächlicher Betrag (€)"
                value={e.amount}
                onChange={(v) => updateExpense(i, { amount: v })}
                regel={BETRAG}
              />
            )}
            {e.kind === 'DOCUMENTS' && (
              <>
                <Zahlfeld
                  label="Erstattungsfähige Schwarzweißseiten"
                  value={e.pagesBw}
                  onChange={(v) => updateExpense(i, { pagesBw: v })}
                />
                <Zahlfeld
                  label="Erstattungsfähige Farbseiten"
                  value={e.pagesColor}
                  onChange={(v) => updateExpense(i, { pagesColor: v })}
                />
              </>
            )}
            {e.kind === 'ELECTRONIC_DOCUMENTS' && (
              <>
                <Zahlfeld
                  label="Anzahl der Dateien in diesem Arbeitsgang"
                  value={e.files}
                  onChange={(v) => updateExpense(i, { files: v })}
                />
                <Zahlfeld
                  label="Ggf. Scan-Mindestbetrag nach Papieräquivalent (Cent)"
                  value={e.scanEquivalentCents}
                  onChange={(v) => updateExpense(i, { scanEquivalentCents: v })}
                />
              </>
            )}
            {e.kind === 'TRAVEL_KM' && (
              <Zahlfeld
                label="Gefahrene Kilometer"
                value={e.km}
                onChange={(v) => updateExpense(i, { km: v })}
              />
            )}
            {e.kind === 'ABSENCE' && (
              <>
                <Zahlfeld
                  label="Abwesenheit (Stunden, je Kalendertag)"
                  value={e.hours}
                  onChange={(v) => updateExpense(i, { hours: v })}
                />
                <label className="block text-sm font-medium text-secondary">
                  <input
                    type="checkbox"
                    checked={e.foreignUplift ?? false}
                    onChange={(v) => updateExpense(i, { foreignUplift: v.target.checked })}
                  />{' '}
                  Auslandsreise: Zuschlag 50 % gewählt
                </label>
              </>
            )}
          </div>
          <label className="block text-sm font-medium text-secondary">
            Anspruchsvoraussetzung / Beleg / Verteilung
            <textarea
              className={field}
              value={e.justification}
              onChange={(v) => updateExpense(i, { justification: v.target.value })}
              placeholder="Bei Dokumenten: Berechtigung nach § 17, ggf. 100-Seiten-Grenze; bei Reisen §§ 19, 20 prüfen."
            />
          </label>
          <button
            type="button"
            className="btn-secondary"
            onClick={() => {
              setExpenses((old) => old.filter((_, j) => j !== i));
              setResult(null);
            }}
          >
            Auslage entfernen
          </button>
        </fieldset>
      ))}
      <button
        type="button"
        className="btn-secondary"
        onClick={() => {
          setExpenses((old) => [
            ...old,
            { id: id(), matter: '', kind: 'POST_PERCENT', justification: '' },
          ]);
          setResult(null);
        }}
      >
        Auslage hinzufügen
      </button>
      <div className="card grid gap-4 p-5 md:grid-cols-2">
        <label className="block text-sm font-medium text-secondary">
          Umsatzsteuer
          <select
            className={field}
            value={vatRate}
            onChange={(e) => {
              setVat(Number(e.target.value) as 0 | 19);
              setResult(null);
            }}
          >
            <option value={19}>19 %</option>
            <option value={0}>0 % mit Befreiungsgrund</option>
          </select>
        </label>
        {vatRate === 0 && (
          <label className="block text-sm font-medium text-secondary">
            Befreiungsgrund
            <input
              className={field}
              value={vatExemptionReason}
              onChange={(e) => {
                setReason(e.target.value);
                setResult(null);
              }}
            />
          </label>
        )}
      </div>
      <label className="block">
        <input
          type="checkbox"
          checked={currentLawConfirmed}
          onChange={(e) => {
            setLaw(e.target.checked);
            setResult(null);
          }}
        />{' '}
        Aktueller Rechtsstand {STBVV_VERSION} ist auf den Auftrag anwendbar (§ 41 geprüft).
      </label>
      <label className="block">
        <input
          type="checkbox"
          checked={matterReviewConfirmed}
          onChange={(e) => {
            setReview(e.target.checked);
            setResult(null);
          }}
        />{' '}
        Gegenstandswerte, angemessene Sätze, dieselbe Angelegenheit, Abgeltung und frühere
        Anrechnungen wurden fachlich geprüft. Diese Bestätigung ist keine Berufsträgerfreigabe im
        Fachkatalog.
      </label>
      <details className="card p-5 space-y-3">
        <summary className="cursor-pointer font-semibold">Allgemeine Regeln und Grenzen</summary>
        <ul className="list-disc space-y-2 pl-5 text-sm text-secondary">
          {STBVV_GENERAL_RULES.map(([p, t]) => (
            <li key={p}>
              {p}: {t}
            </li>
          ))}
        </ul>
        <p>
          §§ 21 Abs. 2 und 40 bleiben ausdrücklich dokumentierte RVG-Fremdberechnungen.
          Dokumentenpauschalen nach VV 7000 sind als enger Verweis implementiert. Historische
          Rechtsstände, Erfolgshonorare und automatische Anspruchsprüfung sind nicht enthalten.
        </p>
      </details>
      <div className="flex flex-wrap gap-3">
        <button type="button" className="btn-secondary" onClick={preview}>
          Berechnen
        </button>
        <button
          type="button"
          disabled={pending || !canSave || !clientId}
          className="btn-primary"
          onClick={async () => {
            if (!preview()) return;
            setPending(true);
            try {
              const r = await callAction(() => saveStbvvQuoteAction(clientId, title, input()));
              setMessage(
                r.ok
                  ? 'Kalkulation unveränderlich gespeichert. Im Mandat kann daraus ein Rechnungsentwurf erstellt werden.'
                  : (r.error ?? 'Speichern fehlgeschlagen.'),
              );
            } finally {
              setPending(false);
            }
          }}
        >
          Im Mandat speichern
        </button>
      </div>
      <p role="status" className="text-sm">
        {message}
      </p>
      {clientId && (
        <Link className="btn-secondary" href={`/staff/clients/${clientId}/stbvv`}>
          Gespeicherte Kalkulationen dieses Mandats
        </Link>
      )}
      {result && (
        <section className="card p-5 space-y-4">
          <h2 className="font-semibold">Kalkulation · {euro(result.grossCents)} brutto</h2>
          <p>
            Netto {euro(result.netCents)} · USt {euro(result.vatCents)}
          </p>
          <table className="w-full text-sm">
            <thead>
              <tr>
                <th className="text-left">Position</th>
                <th className="text-right">Netto nach Anrechnung</th>
              </tr>
            </thead>
            <tbody>
              {result.lines.map((l) => (
                <tr key={l.id}>
                  <td>
                    {l.provision} · {l.description}
                    <details>
                      <summary>Berechnung</summary>
                      {l.trace.map((t, i) => (
                        <p key={i}>{readableTrace(t, result.lines)}</p>
                      ))}
                    </details>
                  </td>
                  <td className="text-right">{euro(l.netCents)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {result.warnings.map((w) => (
            <p key={w} className="text-sm text-amber-800">
              {w}
            </p>
          ))}
          <button
            type="button"
            className="btn-secondary"
            onClick={() => {
              const blob = new Blob([JSON.stringify({ input: input(), result }, null, 2)], {
                  type: 'application/json',
                }),
                url = URL.createObjectURL(blob),
                a = document.createElement('a');
              a.href = url;
              a.download = 'stbvv-kalkulation.json';
              a.click();
              URL.revokeObjectURL(url);
            }}
          >
            Berechnungsnachweis als JSON exportieren
          </button>
        </section>
      )}
    </div>
  );
}
export function FeeDraftForm({ clientId, quoteId }: { clientId: string; quoteId: string }) {
  const { state, pending, formProps } = useActionForm<ActionResult & { invoiceId?: string }>(
    (_previous, fd) =>
      createStbvvDraftAction(
        clientId,
        quoteId,
        String(fd.get('issueDate')),
        String(fd.get('dueDate')),
        String(fd.get('servicePeriodStart')),
        String(fd.get('servicePeriodEnd')),
      ),
  );
  return (
    <form {...formProps} className="mt-3 space-y-2">
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="block text-sm font-medium text-secondary">
          Rechnungsdatum
          <input type="date" name="issueDate" required className={field} />
        </label>
        <label className="block text-sm font-medium text-secondary">
          Fälligkeit
          <input type="date" name="dueDate" required className={field} />
        </label>
        <label className="block text-sm font-medium text-secondary">
          Leistung von
          <input type="date" name="servicePeriodStart" className={field} />
        </label>
        <label className="block text-sm font-medium text-secondary">
          Leistung bis
          <input type="date" name="servicePeriodEnd" className={field} />
        </label>
      </div>
      <p className="text-xs text-muted">
        Leistungszeitraum leer lassen, wenn das Rechnungsdatum gilt. Der Entwurf lässt sich nach der
        Übernahme nicht mehr bearbeiten. Vor dem Versand Leistungszeitraum, Voraussetzungen,
        Vorschüsse und Angemessenheit prüfen.
      </p>
      <button disabled={pending} className="btn-primary">
        Als neuen Rechnungsentwurf übernehmen
      </button>
      <ActionFormError state={state} errorDisplay="inline" />
      <p role="status">{state?.ok ? 'Rechnungsentwurf bereit. Es wurde nichts versandt.' : ''}</p>
      {state?.ok && state.invoiceId && (
        <Link className="underline" href={`/staff/invoices/${state.invoiceId}`}>
          Rechnungsentwurf öffnen
        </Link>
      )}
    </form>
  );
}
