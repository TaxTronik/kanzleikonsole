'use client';

// =============================================================================
// Manuelle Buchung im Stapel (buchungErfassenAction, F6)
// Fachkatalog: FIBU-POST-BALANCE-001, FIBU-TAX-KEY-001, FIBU-EUER-001,
// FIBU-POST-IMMUTABLE-001, FIBU-UNIT-001 (ungeprüfte Entwürfe)
//
// Quellstand (feat/fibu-modul @ 76ca3380): `ManualBookingDialog` für Buchungen
// ohne Zahlungsvorgang: Nachtrag, Umbuchung, Neubuchung nach Storno. Die Zeilen
// samt Steuer stehen in `manual-lines.tsx`, die Vorgaben einer Neubuchung in
// `correction-prefill.ts`. Ohne Zahlungsquelle gilt die Buchung als unbar (EÜR: nicht
// wirksam), außer die Neubuchung übernimmt ausdrücklich etwas anderes.
// Summen, Pflichtangaben und Body kommen aus `@taxtronik/fibu-contract/anzeige`
// (`zeilensummen`, `pflichtangabenDerRegeln`, `manuelleBuchungBody`).
// Buchungsdatum nur im Stapelzeitraum (Feldgrenzen min/max); die Vorgabe
// `defaultDate` ist der Berliner Tag des Servers, auf den Zeitraum begrenzt
// (`tagImZeitraum`, Werkbank). Ist der Stapel des Stornos festgeschrieben, bekommt die
// Neubuchung einen eigenen Stapel; dann gelten auch dessen Grenzen nicht.
// =============================================================================

import { useState, type FormEvent } from 'react';
import {
  leereZeile,
  leistungsdatumNoetig,
  manuelleBuchungBody,
  pflichtangabenDerRegeln,
  regelnDerZeilen,
  zeilensummen,
  type Buchungskopf,
  type Buchungszeile,
} from '@taxtronik/fibu-contract/anzeige';
import { confirmDialog, Modal } from '@/components/ui/modal';
import { callAction } from '@/lib/call-action';
import type { FibuFehlschlag } from '@/server/fibu/zustand';
import { buchungErfassenAction } from '../../../_aktionen/buchen';
import { ActionFeedback } from '../../../_components/feedback';
import { fibuHref } from '../../../_components/pfade';
import { useUngespeichert } from '../../../_components/ungespeichert';
import { useFibuAction } from '../../../_components/use-fibu-action';
import type { ManualPrefill } from './correction-prefill';
import { DocumentPicker } from './document-picker';
import { InvoiceFields, MissingHints, missingPostingHints } from './invoice-fields';
import { LinesTable, MissingTaxNote, NonCashNote, OriginalLines } from './manual-lines';
import { ReferenceField } from './reference-field';
import { gebuchtMeldung, manuellFehlerText } from './rueckmeldung';
import {
  titelVon,
  type Belegtitel,
  type Buchungskatalog,
  type StapelDetail,
  type Zuordnungen,
} from './typen';

export type { ManualPrefill } from './correction-prefill';

/** Kopf vor der ersten Eingabe: Vorgabe aus der Neubuchung, sonst leer mit `defaultDate`. */
export function initialHeader(prefill: ManualPrefill, defaultDate: string): Buchungskopf {
  return {
    reference: prefill.header.reference ?? '',
    postingDate: prefill.header.postingDate ?? defaultDate,
    documentDate: prefill.header.documentDate ?? '',
    serviceDate: prefill.header.serviceDate ?? '',
    description: prefill.header.description ?? '',
    invoiceFields: prefill.header.invoiceFields ?? {},
    euerRule: prefill.header.euerRule ?? 'NON_CASH',
    paymentDate: prefill.header.paymentDate ?? '',
    ...(prefill.correctionOf?.reversalOfId
      ? { correctionOfEntryId: prefill.correctionOf.reversalOfId }
      : {}),
  };
}

function HeaderFields({
  header,
  period,
  onChange,
}: {
  header: Buchungskopf;
  period: { readonly from: string | null; readonly to: string | null };
  onChange: (next: Buchungskopf) => void;
}) {
  return (
    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
      <ReferenceField
        id="fibu-manual-reference"
        label="Belegnummer"
        value={header.reference}
        onChange={(reference) => onChange({ ...header, reference })}
      />
      <label className="label-sm" htmlFor="fibu-manual-date">
        Buchungsdatum
        <input
          id="fibu-manual-date"
          type="date"
          className="input mt-1"
          required
          min={period.from ?? undefined}
          max={period.to ?? undefined}
          value={header.postingDate}
          onChange={(event) => onChange({ ...header, postingDate: event.target.value })}
        />
      </label>
      <label className="label-sm" htmlFor="fibu-manual-document-date">
        Belegdatum
        <input
          id="fibu-manual-document-date"
          type="date"
          className="input mt-1"
          value={header.documentDate}
          onChange={(event) => onChange({ ...header, documentDate: event.target.value })}
        />
      </label>
      <label className="label-sm" htmlFor="fibu-manual-service-date">
        Leistungsdatum
        <input
          id="fibu-manual-service-date"
          type="date"
          className="input mt-1"
          value={header.serviceDate}
          onChange={(event) => onChange({ ...header, serviceDate: event.target.value })}
        />
      </label>
      <label className="label-sm" htmlFor="fibu-manual-euer">
        EÜR-Wirkung
        <select
          id="fibu-manual-euer"
          className="input mt-1"
          value={header.euerRule}
          onChange={(event) =>
            onChange({ ...header, euerRule: event.target.value as Buchungskopf['euerRule'] })
          }
        >
          <option value="NON_CASH">unbar, nicht in der EÜR</option>
          <option value="PAYMENT">zum Zahlungstag</option>
        </select>
      </label>
      {header.euerRule === 'PAYMENT' ? (
        <label className="label-sm" htmlFor="fibu-manual-payment-date">
          Zahlungstag
          <input
            id="fibu-manual-payment-date"
            type="date"
            className="input mt-1"
            required
            value={header.paymentDate}
            onChange={(event) => onChange({ ...header, paymentDate: event.target.value })}
          />
        </label>
      ) : null}
      <label className="label-sm sm:col-span-2 lg:col-span-4" htmlFor="fibu-manual-description">
        Buchungstext
        <input
          id="fibu-manual-description"
          className="input mt-1"
          required
          minLength={3}
          maxLength={500}
          value={header.description}
          onChange={(event) => onChange({ ...header, description: event.target.value })}
        />
      </label>
    </div>
  );
}

/** Eingaben zum Vergleich: ohne React-Schlüssel der Zeilen. */
function inputText(header: Buchungskopf, lines: readonly Buchungszeile[]): string {
  return JSON.stringify([header, lines.map((line) => ({ ...line, key: '' }))]);
}

const ausgefuellt = (felder: Readonly<Record<string, string>>) =>
  Object.fromEntries(Object.entries(felder).filter(([, wert]) => wert.trim() !== ''));

function documentHint(prefill: ManualPrefill, titel: Belegtitel): string {
  if (!prefill.correctionOf) return 'Die Belege werden mit der Buchung gespeichert und bestätigt.';
  const names = prefill.correctionOf.documents.flatMap(
    (document) => titelVon(titel, document.dokumentId) ?? [],
  );
  const original = names.length > 0 ? ` (${names.join(', ')})` : '';
  return `Ohne Auswahl gilt der Beleg des Originals weiter${original}. Wählen Sie nur, wenn ein anderer Beleg gilt.`;
}

export function ManualEntryDialog({
  clientId,
  detail,
  titel,
  defaultDate,
  catalog,
  zuordnungen,
  prefill,
  onRecorded,
  onClose,
}: {
  clientId: string;
  /** Stapel, in den gebucht wird; festgeschrieben nur zur Neubuchung nach Storno. */
  detail: StapelDetail;
  titel: Belegtitel;
  /** Berliner Tag des Servers, auf den Stapelzeitraum begrenzt (`tagImZeitraum`). */
  defaultDate: string;
  catalog: Buchungskatalog;
  zuordnungen: Zuordnungen;
  prefill: ManualPrefill;
  /** Gebucht: Stapel und dessen Version nach der Buchung. */
  onRecorded?: (stand: { readonly batchId: string; readonly version: number }) => void;
  onClose: () => void;
}) {
  const { batch } = detail;
  const [header, setHeader] = useState<Buchungskopf>(() => initialHeader(prefill, defaultDate));
  const [lines, setLines] = useState<readonly Buchungszeile[]>(() => [leereZeile(), leereZeile()]);
  const [initial] = useState(() => inputText(header, lines));
  const unchanged = inputText(header, lines) === initial;
  useUngespeichert(!unchanged);
  const { run, busy, feedback } = useFibuAction();
  const totals = zeilensummen(lines);
  const balanced = totals.ungueltigeZeilen === 0 && totals.soll === totals.haben && totals.soll > 0;
  const title = prefill.correctionOf ? 'Neubuchung nach Storno' : 'Manuelle Buchung';
  const ownBatchLabel =
    batch.status === 'POSTED'
      ? `Neubuchung ${prefill.originalReference ?? ''}`.trim().slice(0, 160)
      : null;
  const ruleCodes = regelnDerZeilen(catalog, lines);
  const fields = pflichtangabenDerRegeln(catalog, ruleCodes);
  const hints = missingPostingHints({
    fields,
    values: header.invoiceFields,
    serviceDateRequired: leistungsdatumNoetig(catalog, ruleCodes),
    serviceDate: header.serviceDate,
  });

  /** Zeilen samt Rechnungsangaben des Originals; schon Eingetragenes bleibt. */
  function adoptOriginal() {
    setLines(prefill.originalLines ?? []);
    setHeader((current) => ({
      ...current,
      invoiceFields: { ...prefill.originalInvoiceFields, ...ausgefuellt(current.invoiceFields) },
    }));
  }

  /** Eine weitere Neubuchung zum selben Original verlangt eine Bestätigung (FP-A2-11). */
  async function record() {
    const body = {
      ...manuelleBuchungBody(batch.businessUnitId, batch.id, header, lines),
      ...(ownBatchLabel ? { target: { kind: 'CUSTOM' as const, label: ownBatchLabel } } : {}),
    };
    const result = await callAction(() => buchungErfassenAction(clientId, body));
    const reasons = (result as Partial<FibuFehlschlag>).gruende ?? [];
    if (result.ok || !reasons.includes('WEITERE_NEUBUCHUNG_BESTAETIGEN')) return result;
    const confirmed = await confirmDialog(
      'Zu diesem Original gibt es schon eine Neubuchung. Eine weitere bucht den Vorgang zusätzlich, etwa wenn er auf mehrere Buchungen aufgeteilt wird. Weitere Neubuchung erfassen?',
      { title: 'Weitere Neubuchung', confirmLabel: 'Weitere Neubuchung erfassen' },
    );
    return confirmed
      ? callAction(() =>
          buchungErfassenAction(clientId, { ...body, confirmAdditionalCorrection: true }),
        )
      : result;
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    await run(record, {
      success: (result) => ({
        ...gebuchtMeldung(`Buchung ${header.reference.trim()} erfasst.`, result.ok ? result : {}),
        links:
          ownBatchLabel && result.ok
            ? [
                {
                  label: 'Stapel der Neubuchung öffnen',
                  href: fibuHref(clientId, `buchungen/${encodeURIComponent(result.batchId)}`),
                },
              ]
            : [],
      }),
      failure: manuellFehlerText,
      onSuccess: (result) => {
        if (result.ok) onRecorded?.(result);
        onClose();
      },
    });
  }

  async function close() {
    const discard =
      unchanged ||
      (await confirmDialog('Die Buchung ist noch nicht gespeichert. Eingaben verwerfen?', {
        title: 'Eingaben nicht gespeichert',
        confirmLabel: 'Verwerfen',
        danger: true,
      }));
    if (discard) onClose();
  }

  return (
    <Modal
      title={title}
      onClose={() => void close()}
      panelClassName="card max-h-[90vh] w-full max-w-5xl overflow-y-auto p-4 sm:p-6"
      closeDisabled={busy}
    >
      <form className="space-y-4" onSubmit={(event) => void submit(event)}>
        <h2 className="text-lg font-semibold text-primary">{title}</h2>
        {prefill.correctionOf ? (
          <p className="alert-info-sm">
            Neubuchung zum stornierten Original {prefill.originalReference}. Die Buchung verweist
            auf das Original und bleibt bis zur Prüfung änderbar.
            {ownBatchLabel
              ? ` Das Storno ist festgeschrieben; die Neubuchung kommt in einen neuen Stapel „${ownBatchLabel}“.`
              : ''}
          </p>
        ) : null}
        <OriginalLines
          lines={prefill.originalLines ?? []}
          catalog={catalog}
          onAdopt={adoptOriginal}
        />
        <HeaderFields
          header={header}
          period={
            ownBatchLabel
              ? { from: null, to: null }
              : { from: batch.periodFrom, to: batch.periodTo }
          }
          onChange={setHeader}
        />
        <LinesTable
          lines={lines}
          catalog={catalog}
          zuordnungen={zuordnungen}
          balanced={balanced}
          onChange={setLines}
        />
        <button
          type="button"
          className="btn-secondary"
          onClick={() => setLines([...lines, leereZeile()])}
        >
          Zeile hinzufügen
        </button>
        <InvoiceFields
          fields={fields}
          values={header.invoiceFields}
          disabled={busy}
          idPrefix="fibu-manual-invoice"
          onChange={(invoiceFields) => setHeader({ ...header, invoiceFields })}
        />
        <DocumentPicker
          clientId={clientId}
          documents={detail.documents}
          total={detail.documentsTotal ?? detail.documents.length}
          truncated={detail.documentsTruncated ?? false}
          titel={titel}
          matches={[]}
          selected={header.documentIds ?? []}
          disabled={busy}
          hint={documentHint(prefill, titel)}
          onChange={(documentIds) => setHeader({ ...header, documentIds })}
        />
        {header.euerRule === 'NON_CASH' ? <NonCashNote catalog={catalog} lines={lines} /> : null}
        <MissingTaxNote catalog={catalog} lines={lines} />
        <MissingHints hints={hints} />
        <ActionFeedback feedback={feedback} />
        <div className="flex justify-end gap-2">
          <button
            type="button"
            className="btn-secondary"
            disabled={busy}
            onClick={() => void close()}
          >
            Abbrechen
          </button>
          <button type="submit" className="btn-primary" disabled={busy || !balanced}>
            {busy ? 'Speichert…' : 'Buchung erfassen'}
          </button>
        </div>
      </form>
    </Modal>
  );
}
