'use client';

import { useState, useTransition } from 'react';
import Link from 'next/link';
import { Plus, FileText, Eye, EyeOff, Trash2, Save, X, Pencil, ArrowRight } from 'lucide-react';
import { saveTaxFilingAction, shareTaxFilingAction, deleteTaxFilingAction } from './actions';

import { Betragsfeld } from '@/components/ui/betragsfeld';
import { alsEingabe } from '@/lib/betrag';
import { berlinYmd, fmtDateShort, fmtEUR } from '@/lib/fmt';
import { NOTICE_KIND_LABELS, NOTICE_KINDS } from '@/lib/domain-labels';
import { confirmDialog, noticeDialog } from '@/components/ui/modal';
import { MAX_UPLOAD_BYTES_BY_KIND, formatUploadLimit } from '@/lib/upload-limits.mjs';
import { callAction } from '@/lib/call-action';
import { erwarteterSaldo, saldoFarbe } from '@/lib/steuer-saldo';
import type { PortalAbruf } from '@/server/documents/delivery-readiness';

// F-09: dieselbe Grenze wie die serverseitige Prüfung (binärer FormData-Upload).
const MAX_PDF_BYTES = MAX_UPLOAD_BYTES_BY_KIND.taxFilingPdf;
const MAX_PDF_LABEL = formatUploadLimit(MAX_PDF_BYTES);
type Kind = (typeof NOTICE_KINDS)[number];

interface Filing {
  id: string;
  /** Gespeicherter Stand der Angaben, die das Formular ersetzt. */
  revision: string;
  kind: string;
  period: string;
  filingDate: Date | null;
  expectedAssessed: number | null;
  expectedPrepaid: number | null;
  expectedRefund: number | null;
  expectedPay: number | null;
  clientNote: string | null;
  internalNote: string | null;
  sharedWithClient: boolean;
  sharedAt: Date | null;
  document: { id: string; title: string; portalAbruf: PortalAbruf } | null;
  matchedNoticeId: string | null;
}

export function FilingsSection({ clientId, filings }: { clientId: string; filings: Filing[] }) {
  const [editing, setEditing] = useState<Filing | null | 'NEW'>(null);
  const [isPending, start] = useTransition();
  const [busyId, setBusyId] = useState<string | null>(null);

  function toggleShare(filing: Filing, share: boolean) {
    setBusyId(filing.id);
    start(async () => {
      const r = await callAction(() =>
        shareTaxFilingAction({ filingId: filing.id, clientId, share }),
      );
      setBusyId(null);
      if (!r.ok) await noticeDialog(r.error ?? 'Fehler.', { title: 'Freigabe ändern' });
      else if (r.hinweis) await noticeDialog(r.hinweis, { title: 'PDF nicht im Portal' });
    });
  }

  async function remove(filing: Filing) {
    if (
      !(await confirmDialog(
        `Erklärung ${NOTICE_KIND_LABELS[filing.kind as Kind] ?? filing.kind} ${filing.period} wirklich löschen?`,
        { title: 'Steuererklärung löschen', confirmLabel: 'Löschen', danger: true },
      ))
    )
      return;
    setBusyId(filing.id);
    start(async () => {
      const r = await callAction(() => deleteTaxFilingAction({ filingId: filing.id, clientId }));
      setBusyId(null);
      if (!r.ok) await noticeDialog(r.error ?? 'Fehler.', { title: 'Steuererklärung löschen' });
    });
  }

  return (
    <div className="card overflow-hidden mb-6">
      <div className="px-5 py-3 border-b border-default flex flex-col items-start gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="text-sm font-medium text-primary">Steuererklärungen / Vor-Bescheide</h2>
          <p className="text-xs text-muted mt-0.5">
            Was wir in DATEV/Addison übermittelt haben — optional dem Mandant vorab im Portal
            freigeben.
          </p>
        </div>
        {editing === null && (
          <button
            type="button"
            onClick={() => setEditing('NEW')}
            className="btn-secondary text-xs py-1"
          >
            <Plus className="h-3.5 w-3.5" />
            Erklärung erfassen
          </button>
        )}
      </div>

      {editing && (
        <FilingForm
          key={editing === 'NEW' ? 'neu' : `${editing.id}:${editing.revision}`}
          initial={editing === 'NEW' ? null : editing}
          clientId={clientId}
          onCancel={() => setEditing(null)}
          onSaved={() => setEditing(null)}
        />
      )}

      {filings.length === 0 ? (
        <p className="px-5 py-8 text-sm text-disabled text-center">
          Noch keine Erklärungen erfasst.
        </p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="bg-gray-50 border-b border-default">
                <th className="text-left px-4 py-2 text-xs font-medium text-muted uppercase">
                  Erklärung
                </th>
                <th className="text-left px-4 py-2 text-xs font-medium text-muted uppercase">
                  Eingereicht
                </th>
                <th className="text-left px-4 py-2 text-xs font-medium text-muted uppercase">
                  Erwartet (festges.)
                </th>
                <th className="text-left px-4 py-2 text-xs font-medium text-muted uppercase">
                  Saldo
                </th>
                <th className="text-left px-4 py-2 text-xs font-medium text-muted uppercase">
                  Portal
                </th>
                <th></th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border-subtle">
              {filings.map((f) => {
                const saldo = erwarteterSaldo(f.expectedRefund, f.expectedPay);
                const busy = busyId === f.id && isPending;
                return (
                  <tr key={f.id} className="hover:bg-gray-50">
                    <td className="px-4 py-3">
                      <div className="font-medium text-primary">
                        {NOTICE_KIND_LABELS[f.kind as Kind] ?? f.kind}
                      </div>
                      <div className="text-xs text-muted">{f.period}</div>
                      {f.document && (
                        <Link
                          href={`/api/staff/documents/${f.document.id}/download`}
                          className="text-xs text-brand-700 hover:underline inline-flex items-center gap-1 mt-1"
                        >
                          <FileText className="h-3 w-3" />
                          Berechnung
                        </Link>
                      )}
                    </td>
                    <td className="px-4 py-3 text-secondary">
                      {f.filingDate ? fmtDateShort(f.filingDate) : '—'}
                    </td>
                    <td className="px-4 py-3 text-primary font-medium">
                      {fmtEUR(f.expectedAssessed)}
                    </td>
                    <td className={`px-4 py-3 font-medium ${saldoFarbe(saldo)}`}>
                      {saldo !== null ? fmtEUR(saldo) : '—'}
                      {f.matchedNoticeId && (
                        <Link
                          href={`/staff/clients/${clientId}/notices`}
                          className="block text-xs text-brand-700 hover:underline mt-1 inline-flex items-center gap-1"
                        >
                          <ArrowRight className="h-3 w-3" /> Bescheid erfasst
                        </Link>
                      )}
                    </td>
                    <td className="px-4 py-3">
                      {f.sharedWithClient ? (
                        <button
                          type="button"
                          onClick={() => toggleShare(f, false)}
                          disabled={busy}
                          className="inline-flex items-center gap-1 text-xs text-emerald-700 hover:underline"
                          title={`Freigegeben am ${f.sharedAt ? fmtDateShort(f.sharedAt) : '—'}`}
                        >
                          <Eye className="h-3.5 w-3.5" />
                          Sichtbar
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => toggleShare(f, true)}
                          disabled={busy}
                          className="inline-flex items-center gap-1 text-xs text-muted hover:text-primary"
                        >
                          <EyeOff className="h-3.5 w-3.5" />
                          Privat
                        </button>
                      )}
                      {f.sharedWithClient &&
                        f.document &&
                        f.document.portalAbruf !== 'abrufbar' && (
                          <Link
                            href={`/staff/documents?client=${clientId}`}
                            className="mt-1 block text-xs text-amber-700 hover:underline"
                          >
                            {f.document.portalAbruf === 'nicht_freigegeben'
                              ? 'PDF nicht freigegeben'
                              : 'PDF nicht abrufbar'}
                          </Link>
                        )}
                    </td>
                    <td className="px-4 py-3 text-right">
                      <button
                        type="button"
                        onClick={() => setEditing(f)}
                        disabled={busy}
                        className="text-disabled hover:text-primary p-1"
                        title="Bearbeiten"
                      >
                        <Pencil className="h-4 w-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => remove(f)}
                        disabled={busy}
                        className="text-disabled hover:text-red-700 p-1"
                        title="Löschen"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

function FilingForm({
  initial,
  clientId,
  onCancel,
  onSaved,
}: {
  initial: Filing | null;
  clientId: string;
  onCancel: () => void;
  onSaved: () => void;
}) {
  const [kind, setKind] = useState<Kind>((initial?.kind as Kind) ?? 'EST');
  const [period, setPeriod] = useState(
    initial?.period ?? String(Number(berlinYmd(new Date()).slice(0, 4)) - 1),
  );
  const [filingDate, setFilingDate] = useState(
    initial?.filingDate ? initial.filingDate.toISOString().slice(0, 10) : '',
  );
  const [expectedAssessed, setExpectedAssessed] = useState(alsEingabe(initial?.expectedAssessed));
  const [expectedPrepaid, setExpectedPrepaid] = useState(alsEingabe(initial?.expectedPrepaid));
  const [expectedRefund, setExpectedRefund] = useState(alsEingabe(initial?.expectedRefund));
  const [expectedPay, setExpectedPay] = useState(alsEingabe(initial?.expectedPay));
  const [clientNote, setClientNote] = useState(initial?.clientNote ?? '');
  const [internalNote, setInternalNote] = useState(initial?.internalNote ?? '');
  const [pdfFile, setPdfFile] = useState<File | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [isPending, start] = useTransition();

  async function save() {
    setError(null);
    // Die PDF geht binär als File mit; kein base64-Aufschlag im Action-Body.
    let upload: FormData | null = null;
    if (pdfFile) {
      if (pdfFile.size > MAX_PDF_BYTES) {
        setError(`PDF zu groß (max. ${MAX_PDF_LABEL}).`);
        return;
      }
      upload = new FormData();
      upload.set('pdf', pdfFile);
    }

    start(async () => {
      const r = await callAction(() =>
        saveTaxFilingAction(
          {
            filingId: initial?.id ?? null,
            expectedRevision: initial?.revision,
            clientId,
            kind,
            period: period.trim(),
            filingDate: filingDate || null,
            expectedAssessed,
            expectedPrepaid,
            expectedRefund,
            expectedPay,
            clientNote: clientNote.trim() || null,
            internalNote: internalNote.trim() || null,
          },
          upload,
        ),
      );
      if (!r.ok) {
        setError(r.error ?? 'Fehler beim Speichern.');
        return;
      }
      onSaved();
    });
  }

  return (
    <div className="px-5 py-4 border-b border-default bg-brand-50/30 space-y-3">
      <div className="grid gap-3 sm:grid-cols-3">
        <div>
          <label className="label" htmlFor="tax-filing-kind">
            Steuerart
          </label>
          <select
            id="tax-filing-kind"
            value={kind}
            onChange={(e) => setKind(e.target.value as Kind)}
            className="input"
            disabled={!!initial}
          >
            {NOTICE_KINDS.map((k) => (
              <option key={k} value={k}>
                {NOTICE_KIND_LABELS[k]}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label className="label" htmlFor="tax-filing-period">
            Zeitraum
          </label>
          <input
            id="tax-filing-period"
            type="text"
            value={period}
            onChange={(e) => setPeriod(e.target.value)}
            placeholder="2025 oder 2025-Q3"
            maxLength={20}
            className="input"
            disabled={!!initial}
          />
        </div>
        <div>
          <label className="label" htmlFor="tax-filing-date">
            Eingereicht am
          </label>
          <input
            id="tax-filing-date"
            type="date"
            value={filingDate}
            onChange={(e) => setFilingDate(e.target.value)}
            className="input"
          />
        </div>
      </div>

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Money
          id="tax-filing-expected-assessed"
          label="Festgesetzte Steuer (Soll)"
          v={expectedAssessed}
          set={setExpectedAssessed}
        />
        <Money
          id="tax-filing-expected-prepaid"
          label="Bisherige VZ"
          v={expectedPrepaid}
          set={setExpectedPrepaid}
        />
        <Money
          id="tax-filing-expected-refund"
          label="Erwartete Erstattung"
          v={expectedRefund}
          set={setExpectedRefund}
        />
        <Money
          id="tax-filing-expected-pay"
          label="Erwartete Nachzahlung"
          v={expectedPay}
          set={setExpectedPay}
        />
      </div>

      <div>
        <label className="label" htmlFor="tax-filing-client-note">
          Hinweis an den Mandanten (im Portal sichtbar bei Freigabe)
        </label>
        <textarea
          id="tax-filing-client-note"
          value={clientNote}
          onChange={(e) => setClientNote(e.target.value)}
          rows={3}
          maxLength={5000}
          className="input text-sm"
          placeholder="z. B. „Wir haben die ESt 2024 übermittelt. Erwartete Nachzahlung ca. 3.200 €. Wir kommen wegen der Vorauszahlungen 2026 auf Sie zu."
        />
      </div>

      <div>
        <label className="label" htmlFor="tax-filing-internal-note">
          Interne Anmerkung (nur Kanzlei)
        </label>
        <textarea
          id="tax-filing-internal-note"
          value={internalNote}
          onChange={(e) => setInternalNote(e.target.value)}
          rows={2}
          maxLength={5000}
          className="input text-sm"
        />
      </div>

      <div>
        <label className="label" htmlFor="tax-filing-pdf">
          Berechnungs-PDF (optional, max. {MAX_PDF_LABEL})
        </label>
        <input
          id="tax-filing-pdf"
          type="file"
          accept="application/pdf"
          onChange={(e) => setPdfFile(e.target.files?.[0] ?? null)}
          className="text-sm"
        />
        {initial?.document && !pdfFile && (
          <p className="text-xs text-muted mt-1">
            Aktuell: {initial.document.title} — neue Datei wählen, um zu ersetzen.
          </p>
        )}
      </div>

      {error && (
        <div className="alert-error-sm" role="alert">
          {error}
        </div>
      )}

      <div className="flex items-center gap-2">
        <button type="button" onClick={save} disabled={isPending} className="btn-primary">
          <Save className="h-4 w-4" />
          {isPending ? 'Speichert…' : 'Speichern'}
        </button>
        <button type="button" onClick={onCancel} disabled={isPending} className="btn-secondary">
          <X className="h-4 w-4" />
          Abbrechen
        </button>
      </div>
    </div>
  );
}

function Money({
  id,
  label,
  v,
  set,
}: {
  id: string;
  label: string;
  v: string;
  set: (s: string) => void;
}) {
  return (
    <div>
      <label className="label-sm" htmlFor={id}>
        {label}
      </label>
      <Betragsfeld id={id} value={v} onChange={set} einheit="€" className="input text-sm" />
    </div>
  );
}
