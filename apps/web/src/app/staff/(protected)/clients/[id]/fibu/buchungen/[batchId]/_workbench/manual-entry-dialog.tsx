'use client';

// =============================================================================
// Manuelle Buchung im Stapel (buchungErfassenAction, F6)
// Fachkatalog: FIBU-POST-BALANCE-001, FIBU-TAX-KEY-001, FIBU-EUER-001,
// FIBU-POST-IMMUTABLE-001, FIBU-UNIT-001 (ungeprüfte Entwürfe)
//
// Quellstand (feat/fibu-modul @ 76ca3380): `ManualBookingDialog` für Buchungen
// ohne Zahlungsvorgang: Nachtrag, Umbuchung, Neubuchung nach Storno. Zeilen
// mit Soll oder Haben; eine Zeile mit Steuerschlüssel ist
// Bemessungsgrundlage, die Steuer muss centgenau auf dem Steuerkonto stehen
// (prüft fibu). Ohne Zahlungsquelle gilt die Buchung als unbar (EÜR: nicht
// wirksam), außer die Neubuchung übernimmt ausdrücklich etwas anderes.
// Summen, Pflichtangaben und Body kommen aus `@taxtronik/fibu-contract/anzeige`
// (`zeilensummen`, `pflichtangabenDerRegeln`, `manuelleBuchungBody`).
// Buchungsdatum nur im Stapelzeitraum (Feldgrenzen min/max); die Vorgabe
// `defaultDate` ist der Berliner Tag des Servers, auf den Zeitraum begrenzt
// (`tagImZeitraum`, Werkbank).
// =============================================================================

import { useState, type FormEvent } from 'react';
import {
  betrag,
  dezimalAus,
  leereZeile,
  leistungsdatumNoetig,
  manuelleBuchungBody,
  pflichtangabenDerRegeln,
  regelnDerZeilen,
  zeilensummen,
  type BuchungSicht,
  type Buchungskopf,
  type Buchungszeile,
} from '@taxtronik/fibu-contract/anzeige';
import { Modal } from '@/components/ui/modal';
import { buchungErfassenAction } from '../../../_aktionen/buchen';
import { ActionFeedback } from '../../../_components/feedback';
import { useFibuAction } from '../../../_components/use-fibu-action';
import { InvoiceFields, MissingHints, missingPostingHints } from './invoice-fields';
import { ACCOUNT_LIST_ID } from './posting-components';
import { gebuchtMeldung } from './rueckmeldung';
import type { Buchungskatalog, Zuordnungen } from './typen';
import { mitKonto, ZuordnungFeld } from './zuordnung';

export interface ManualPrefill {
  readonly header: Partial<Buchungskopf>;
  readonly lines?: readonly Buchungszeile[];
  readonly correctionOf?: BuchungSicht;
}

function LineRow({
  line,
  index,
  catalog,
  zuordnungen,
  removable,
  onChange,
  onRemove,
}: {
  line: Buchungszeile;
  index: number;
  catalog: Buchungskatalog;
  zuordnungen: Zuordnungen;
  removable: boolean;
  onChange: (next: Buchungszeile) => void;
  onRemove: () => void;
}) {
  return (
    <tr>
      <td className="px-1 py-1">
        <label className="sr-only" htmlFor={`fibu-ml${index}-account`}>
          Konto Zeile {index + 1}
        </label>
        <input
          id={`fibu-ml${index}-account`}
          className="input font-mono"
          list={ACCOUNT_LIST_ID}
          value={line.accountCode}
          onChange={(event) => onChange(mitKonto(line, event.target.value))}
        />
        <ZuordnungFeld
          id={`fibu-ml${index}-assignment`}
          zeile={line}
          catalog={catalog}
          zuordnungen={zuordnungen}
          disabled={false}
          zusatz={` Zeile ${index + 1}`}
          onChange={onChange}
        />
      </td>
      {(['debit', 'credit'] as const).map((side) => (
        <td key={side} className="px-1 py-1">
          <label className="sr-only" htmlFor={`fibu-ml${index}-${side}`}>
            {side === 'debit' ? 'Soll' : 'Haben'} Zeile {index + 1}
          </label>
          <input
            id={`fibu-ml${index}-${side}`}
            className="input text-right tabular-nums"
            inputMode="decimal"
            value={line[side]}
            onChange={(event) => onChange({ ...line, [side]: event.target.value })}
          />
        </td>
      ))}
      <td className="px-1 py-1">
        <label className="sr-only" htmlFor={`fibu-ml${index}-tax`}>
          Steuerschlüssel Zeile {index + 1}
        </label>
        <select
          id={`fibu-ml${index}-tax`}
          className="input"
          value={line.taxCode}
          onChange={(event) => onChange({ ...line, taxCode: event.target.value })}
        >
          <option value="">ohne</option>
          {catalog.taxKeys.map((taxKey) => (
            <option key={taxKey.code} value={taxKey.code}>
              {taxKey.code}
            </option>
          ))}
        </select>
      </td>
      <td className="px-1 py-1">
        {removable ? (
          <button
            type="button"
            className="btn-secondary"
            onClick={onRemove}
            aria-label={`Zeile ${index + 1} entfernen`}
          >
            ×
          </button>
        ) : null}
      </td>
    </tr>
  );
}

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
      <label className="label-sm" htmlFor="fibu-manual-reference">
        Belegnummer
        <input
          id="fibu-manual-reference"
          className="input mt-1 font-mono"
          required
          maxLength={100}
          value={header.reference}
          onChange={(event) => onChange({ ...header, reference: event.target.value })}
        />
      </label>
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

export function ManualEntryDialog({
  clientId,
  businessUnitId,
  batchId,
  period,
  defaultDate,
  catalog,
  zuordnungen,
  prefill,
  onClose,
}: {
  clientId: string;
  businessUnitId: string;
  batchId: string;
  period: { readonly from: string | null; readonly to: string | null };
  /** Berliner Tag des Servers, auf den Stapelzeitraum begrenzt (`tagImZeitraum`). */
  defaultDate: string;
  catalog: Buchungskatalog;
  zuordnungen: Zuordnungen;
  prefill: ManualPrefill;
  onClose: () => void;
}) {
  const [header, setHeader] = useState<Buchungskopf>(() => initialHeader(prefill, defaultDate));
  const [lines, setLines] = useState<readonly Buchungszeile[]>(
    () => prefill.lines ?? [leereZeile(), leereZeile()],
  );
  const { run, busy, feedback } = useFibuAction();
  const totals = zeilensummen(lines);
  const balanced = totals.ungueltigeZeilen === 0 && totals.soll === totals.haben && totals.soll > 0;
  const title = prefill.correctionOf ? 'Neubuchung nach Storno' : 'Manuelle Buchung';
  const ruleCodes = regelnDerZeilen(catalog, lines);
  const fields = pflichtangabenDerRegeln(catalog, ruleCodes);
  const hints = missingPostingHints({
    fields,
    values: header.invoiceFields,
    serviceDateRequired: leistungsdatumNoetig(catalog, ruleCodes),
    serviceDate: header.serviceDate,
  });

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    await run(
      () =>
        buchungErfassenAction(
          clientId,
          manuelleBuchungBody(businessUnitId, batchId, header, lines),
        ),
      {
        success: (result) =>
          gebuchtMeldung(`Buchung ${header.reference.trim()} erfasst.`, result.ok ? result : {}),
        onSuccess: onClose,
      },
    );
  }

  return (
    <Modal title={title} onClose={onClose} maxWidth="max-w-4xl" closeDisabled={busy}>
      <form className="space-y-4" onSubmit={(event) => void submit(event)}>
        <h2 className="text-lg font-semibold text-primary">{title}</h2>
        {prefill.correctionOf ? (
          <p className="alert-info-sm">
            Neubuchung zum stornierten Original {prefill.correctionOf.reference}. Die Buchung
            verweist auf das Original und bleibt bis zur Prüfung änderbar.
          </p>
        ) : null}
        <HeaderFields header={header} period={period} onChange={setHeader} />
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-default">
              <th className="th">Konto</th>
              <th className="th text-right">Soll</th>
              <th className="th text-right">Haben</th>
              <th className="th">Steuerschlüssel</th>
              <th className="th">
                <span className="sr-only">Entfernen</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {lines.map((line, index) => (
              <LineRow
                key={line.key}
                line={line}
                index={index}
                catalog={catalog}
                zuordnungen={zuordnungen}
                removable={lines.length > 2}
                onChange={(next) =>
                  setLines(lines.map((entry) => (entry.key === next.key ? next : entry)))
                }
                onRemove={() => setLines(lines.filter((entry) => entry.key !== line.key))}
              />
            ))}
          </tbody>
          <tfoot>
            <tr className="border-t border-default font-semibold">
              <td className="px-1 py-2">Summe</td>
              <td className="px-1 py-2 text-right tabular-nums">
                {betrag(dezimalAus(totals.soll))}
              </td>
              <td className="px-1 py-2 text-right tabular-nums">
                {betrag(dezimalAus(totals.haben))}
              </td>
              <td colSpan={2} className="px-1 py-2 text-xs font-normal">
                {balanced ? 'Soll = Haben' : 'Soll und Haben müssen übereinstimmen'}
              </td>
            </tr>
          </tfoot>
        </table>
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
        <MissingHints hints={hints} />
        <ActionFeedback feedback={feedback} />
        <div className="flex justify-end gap-2">
          <button type="button" className="btn-secondary" disabled={busy} onClick={onClose}>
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
