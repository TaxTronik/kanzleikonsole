'use client';

import { useState, useTransition, useMemo, type SubmitEvent } from 'react';
import { useRouter } from 'next/navigation';
import { createInvoiceFromTimeEntriesAction } from './actions';

import { Betragsfeld } from '@/components/ui/betragsfeld';
import { leseZahl } from '@/lib/betrag';
import { fmtEUR, fmtMonthYear } from '@/lib/fmt';
import { callAction } from '@/lib/call-action';
interface Props {
  clientId: string;
  totalHours: number;
  initialIssueDate: string;
  initialDueDate: string;
}

export function BillingForm({ clientId, totalHours, initialIssueDate, initialDueDate }: Props) {
  const router = useRouter();

  const [subject, setSubject] = useState(
    () => `Beratungsleistungen ${fmtMonthYear(new Date(initialIssueDate))}`,
  );
  const [issueDate, setIssueDate] = useState(initialIssueDate);
  const [dueDate, setDueDate] = useState(initialDueDate);
  const [vatRate, setVatRate] = useState(19);
  const [hourlyRate, setHourlyRate] = useState('120');
  const [strategy, setStrategy] = useState<'one-line' | 'per-entry'>('one-line');
  const [format, setFormat] = useState<'XRECHNUNG' | 'ZUGFERD'>('XRECHNUNG');
  const [reverseCharge, setReverseCharge] = useState(false);
  const [vatExemptionReason, setVatExemptionReason] = useState('');
  const [notes, setNotes] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();

  const previewNet = useMemo(() => {
    // Unlesbar: Die Vorschau zeigt „—“ statt einer Summe mit dem falschen Satz.
    const rate = leseZahl(hourlyRate);
    return totalHours * (rate === 'fehler' ? Number.NaN : (rate ?? 0));
  }, [totalHours, hourlyRate]);
  const previewVat = useMemo(() => (previewNet * vatRate) / 100, [previewNet, vatRate]);
  const previewGross = previewNet + previewVat;

  function handleSubmit(e: SubmitEvent<HTMLFormElement>) {
    e.preventDefault();
    setError(null);
    startTransition(async () => {
      const r = await callAction(() =>
        createInvoiceFromTimeEntriesAction({
          clientId,
          subject,
          issueDate,
          dueDate,
          vatRate,
          reverseCharge,
          vatExemptionReason,
          format,
          hourlyRate,
          strategy,
          notes,
        }),
      );
      if (r.error || !r.invoiceId) {
        setError(r.error ?? 'Anlegen fehlgeschlagen.');
      } else {
        router.push(`/staff/invoices/${r.invoiceId}`);
      }
    });
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-4">
      <div className="grid grid-cols-2 gap-3">
        <div>
          <p className="label">Rechnungsnummer</p>
          {/* iter85 (GoB): automatische lückenlose Vergabe beim Anlegen. */}
          <p className="input bg-gray-50 dark:bg-gray-900/40 text-muted select-none">
            wird automatisch vergeben
          </p>
        </div>
        <div>
          <label className="label" htmlFor="format">
            Format
          </label>
          <select
            id="format"
            className="input"
            value={format}
            onChange={(e) => setFormat(e.target.value as typeof format)}
          >
            <option value="XRECHNUNG">XRechnung</option>
            <option value="ZUGFERD">ZUGFeRD</option>
          </select>
        </div>
      </div>

      <div>
        <label className="label" htmlFor="subject">
          Betreff
        </label>
        <input
          id="subject"
          type="text"
          className="input"
          value={subject}
          onChange={(e) => setSubject(e.target.value)}
          required
          maxLength={500}
        />
      </div>

      <div className="grid grid-cols-4 gap-3">
        <div>
          <label className="label" htmlFor="issueDate">
            Datum
          </label>
          <input
            id="issueDate"
            type="date"
            className="input"
            value={issueDate}
            onChange={(e) => setIssueDate(e.target.value)}
            required
          />
        </div>
        <div>
          <label className="label" htmlFor="dueDate">
            Fällig
          </label>
          <input
            id="dueDate"
            type="date"
            className="input"
            value={dueDate}
            onChange={(e) => setDueDate(e.target.value)}
            required
          />
        </div>
        <div>
          <label className="label" htmlFor="hourlyRate">
            Stundensatz
          </label>
          <Betragsfeld
            id="hourlyRate"
            regel={{ min: 0, max: 10_000 }}
            value={hourlyRate}
            onChange={setHourlyRate}
            required
          />
        </div>
        <div>
          <label className="label" htmlFor="vatRate">
            USt %
          </label>
          <select
            id="vatRate"
            className="input"
            value={reverseCharge ? 0 : vatRate}
            onChange={(e) => setVatRate(Number(e.target.value))}
            disabled={reverseCharge}
          >
            <option value={19}>19</option>
            <option value={7}>7</option>
            <option value={0}>0</option>
          </select>
        </div>
      </div>

      <label className="flex items-start gap-2 text-sm text-secondary">
        <input
          type="checkbox"
          className="mt-0.5"
          checked={reverseCharge}
          onChange={(event) => {
            const checked = event.target.checked;
            setReverseCharge(checked);
            if (checked) setVatRate(0);
          }}
        />
        <span>
          Reverse-Charge (§ 13b UStG)
          <span className="block text-xs text-muted">
            Steuerschuldnerschaft des Leistungsempfängers; Mandanten-USt-IdNr erforderlich.
          </span>
        </span>
      </label>

      {!reverseCharge && vatRate === 0 && (
        <div>
          <label className="label" htmlFor="vatExemptionReason">
            Grund für 0 % USt
          </label>
          <input
            id="vatExemptionReason"
            type="text"
            className="input"
            value={vatExemptionReason}
            onChange={(event) => setVatExemptionReason(event.target.value)}
            maxLength={500}
            required
            placeholder="z. B. § 19 UStG Kleinunternehmer"
          />
        </div>
      )}

      <div>
        <label className="label" htmlFor="strategy">
          Positionsbildung
        </label>
        <select
          id="strategy"
          className="input"
          value={strategy}
          onChange={(e) => setStrategy(e.target.value as typeof strategy)}
        >
          <option value="one-line">Eine Sammelposition (Σ Stunden × Satz)</option>
          <option value="per-entry">Eine Position pro Time-Entry (Detail-Aufstellung)</option>
        </select>
        <p className="text-xs text-muted mt-1">
          „per-entry" liefert eine detaillierte Aufschlüsselung — empfehlenswert bei gemischten
          Tätigkeiten.
        </p>
      </div>

      <div>
        <label className="label" htmlFor="notes">
          Hinweise auf der Rechnung (optional)
        </label>
        <textarea
          id="notes"
          rows={3}
          className="input"
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
          maxLength={5000}
        />
        <p className="text-xs text-muted mt-1">Wird auf der PDF und in der E-Rechnung gedruckt.</p>
      </div>

      <div className="rounded-md bg-gray-50 p-4 grid grid-cols-2 gap-2 text-sm">
        <div className="text-right text-secondary">Netto:</div>
        <div className="font-mono tabular-nums text-right">{fmtEUR(previewNet)}</div>
        <div className="text-right text-secondary">USt ({vatRate} %):</div>
        <div className="font-mono tabular-nums text-right">{fmtEUR(previewVat)}</div>
        <div className="text-right text-primary font-bold">Brutto:</div>
        <div className="font-mono tabular-nums text-right text-primary font-bold">
          {fmtEUR(previewGross)}
        </div>
      </div>

      {error && <div className="alert-error-sm">{error}</div>}

      <button type="submit" className="btn-primary" disabled={isPending}>
        {isPending ? 'Erstellt…' : 'Rechnung erstellen & Stunden verlinken'}
      </button>
    </form>
  );
}
