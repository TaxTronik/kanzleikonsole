'use client';

import { useRef, useState, useTransition, type SubmitEvent } from 'react';
import { useRouter } from 'next/navigation';
import { Upload, FileText, Send } from 'lucide-react';
import { uploadExternalInvoiceAction } from '../actions';
import { Betragsfeld } from '@/components/ui/betragsfeld';
import { ClientCombobox } from '@/components/ui/client-combobox';
import { fmtBytes } from '@/lib/fmt';
import { MAX_UPLOAD_BYTES_BY_KIND, formatUploadLimit } from '@/lib/upload-limits.mjs';
import { callAction } from '@/lib/call-action';

// F-09: dieselbe Grenze wie die serverseitige Prüfung (binärer FormData-Upload).
const MAX_PDF_BYTES = MAX_UPLOAD_BYTES_BY_KIND.externalInvoicePdf;
const MAX_PDF_LABEL = formatUploadLimit(MAX_PDF_BYTES);

interface CategoryOption {
  id: string;
  name: string;
}

export function ExternalInvoiceForm({
  categories,
  initialIssueDate,
  initialDueDate,
}: {
  categories: CategoryOption[];
  initialIssueDate: string;
  initialDueDate: string;
}) {
  const router = useRouter();
  const [isPending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [file, setFile] = useState<File | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  function submit(e: SubmitEvent<HTMLFormElement>) {
    e.preventDefault();
    setError(null);
    if (!file) {
      setError('Bitte eine PDF-Datei auswählen.');
      return;
    }
    if (file.size > MAX_PDF_BYTES) {
      setError(`PDF zu groß (max. ${MAX_PDF_LABEL}).`);
      return;
    }
    const fd = new FormData(e.currentTarget);
    // Die PDF geht binär als File mit; kein base64-Aufschlag im Action-Body.
    const upload = new FormData();
    upload.set('pdf', file);
    start(async () => {
      const res = await callAction(() =>
        uploadExternalInvoiceAction(
          {
            clientId: String(fd.get('clientId') ?? ''),
            categoryId: String(fd.get('categoryId') ?? '') || null,
            number: String(fd.get('number') ?? ''),
            issueDate: String(fd.get('issueDate') ?? ''),
            dueDate: String(fd.get('dueDate') ?? ''),
            totalAmount: String(fd.get('totalAmount') ?? ''),
            vatRatePct: Number(fd.get('vatRatePct') ?? 19),
            subject: String(fd.get('subject') ?? ''),
            notes: String(fd.get('notes') ?? '') || null,
          },
          upload,
        ),
      );
      if (!res.ok) {
        setError(res.error ?? 'Upload fehlgeschlagen.');
        return;
      }
      router.push(`/staff/invoices/${res.id}`);
    });
  }

  return (
    <form onSubmit={submit} className="card @container p-6 space-y-4">
      <div className="grid gap-4 @md:grid-cols-2">
        <div>
          <label className="label" htmlFor="clientId">
            Mandant <span className="text-red-600">*</span>
          </label>
          <ClientCombobox id="clientId" name="clientId" filters={['active']} required />
        </div>
        <div>
          <label className="label" htmlFor="categoryId">
            Rechnungstyp
          </label>
          <select id="categoryId" name="categoryId" className="input" defaultValue="">
            <option value="">— ohne Typ —</option>
            {categories.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </div>
      </div>

      <div className="grid gap-4 @xl:grid-cols-3">
        <div>
          <label className="label" htmlFor="number">
            Rechnungsnummer <span className="text-red-600">*</span>
          </label>
          {/* EXTERNAL: Nummer kommt aus dem Fremdsystem (kein Vorschlag —
              der interne Nummernkreis gilt nur für In-App-Rechnungen). */}
          <input
            id="number"
            name="number"
            type="text"
            required
            maxLength={50}
            placeholder="Nummer aus der Rechnungssoftware"
            className="input font-mono"
          />
        </div>
        <div>
          <label className="label" htmlFor="issueDate">
            Rechnungsdatum <span className="text-red-600">*</span>
          </label>
          <input
            id="issueDate"
            name="issueDate"
            type="date"
            required
            defaultValue={initialIssueDate}
            className="input"
          />
        </div>
        <div>
          <label className="label" htmlFor="dueDate">
            Fällig am <span className="text-red-600">*</span>
          </label>
          <input
            id="dueDate"
            name="dueDate"
            type="date"
            required
            defaultValue={initialDueDate}
            className="input"
          />
        </div>
      </div>

      <div className="grid gap-4 @md:grid-cols-2 @2xl:grid-cols-4">
        <div>
          <label className="label" htmlFor="totalAmount">
            Betrag (Brutto, €) <span className="text-red-600">*</span>
          </label>
          <Betragsfeld
            id="totalAmount"
            name="totalAmount"
            regel={{ min: 0, max: 100_000_000 }}
            required
            className="input font-mono"
            placeholder="0,00"
          />
        </div>
        <div>
          <label className="label" htmlFor="vatRatePct">
            USt-Satz <span className="text-red-600">*</span>
          </label>
          <select id="vatRatePct" name="vatRatePct" required defaultValue="19" className="input">
            <option value="19">19 %</option>
            <option value="7">7 %</option>
            <option value="0">0 % (steuerfrei / RC)</option>
          </select>
        </div>
        <div className="@md:col-span-2">
          <label className="label" htmlFor="subject">
            Betreff <span className="text-red-600">*</span>
          </label>
          <input
            id="subject"
            name="subject"
            type="text"
            required
            maxLength={200}
            className="input"
            placeholder='z. B. „Honorar März 2026"'
          />
        </div>
      </div>

      <div>
        <label className="label" htmlFor="pdf">
          PDF-Datei (max. {MAX_PDF_LABEL}) <span className="text-red-600">*</span>
        </label>
        <input
          ref={fileInputRef}
          id="pdf"
          name="pdf"
          type="file"
          accept="application/pdf"
          onChange={(e) => setFile(e.target.files?.[0] ?? null)}
          className="input"
        />
        {file && (
          <p className="text-xs text-muted mt-1 inline-flex items-center gap-1">
            <FileText className="h-3.5 w-3.5" />
            {file.name} · {fmtBytes(file.size)}
          </p>
        )}
      </div>

      <div>
        <label className="label" htmlFor="notes">
          Interne Notiz (optional)
        </label>
        <textarea id="notes" name="notes" rows={2} maxLength={1000} className="input" />
      </div>

      <p className="text-xs text-muted">
        Die PDF wird mit Object-Lock COMPLIANCE (8 Jahre ab dem einschlägigen Jahresende, GoBD)
        abgelegt und landet im Mandanten-Portal unter „Rechnungen". Die Rechnungsadresse des
        Mandanten und alle Kontakte mit aktiver Benachrichtigung erhalten eine Mail mit der PDF als
        Anhang. Der Text kommt aus der Mail-Vorlage des Rechnungstyps oder der Standardvorlage.
      </p>

      {error && <div className="alert-error-sm">{error}</div>}

      <div className="flex justify-end gap-2 pt-2">
        <button
          type="submit"
          disabled={isPending || !file}
          className="btn-primary inline-flex items-center gap-1.5"
        >
          {isPending ? (
            <>
              <Upload className="h-4 w-4 animate-pulse" />
              Lade hoch + sende…
            </>
          ) : (
            <>
              <Send className="h-4 w-4" />
              Rechnung speichern + an Mandant senden
            </>
          )}
        </button>
      </div>
    </form>
  );
}
