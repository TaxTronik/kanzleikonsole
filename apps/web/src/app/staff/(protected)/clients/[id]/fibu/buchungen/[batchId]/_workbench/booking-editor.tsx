'use client';

// =============================================================================
// Erfassung einer Transaktion (Arbeitsposition) im geführten oder klassischen
// Modus (vorgangBuchenAction, buchungLoeschenAction, F6)
// Fachkatalog: FIBU-POST-BALANCE-001, FIBU-TAX-KEY-001, FIBU-TAX-FACT-001,
// FIBU-UNIT-001, FIBU-POST-IMMUTABLE-001 (ungeprüfte Entwürfe)
//
// Quellstand (feat/fibu-modul @ 76ca3380): `BookingEditor`. Vorbelegung aus
// Quelldatensatz oder gespeicherter Buchung (`entwurfFuerArbeitsposten`,
// Buchungsdatum auf den Stapelzeitraum begrenzt); das Feld trägt den Zeitraum
// als min/max. Vor dem Speichern muss jede Komponente einen gültigen Betrag
// tragen und der Satz aufgehen (`buchungssatzAusgeglichen`); Pflichtangaben
// der gewählten Steuerregeln (`pflichtangaben`, `leistungsdatumNoetig`) werden
// mitgespeichert, fehlende machen den Stapel prüfpflichtig und sperren die
// Freigabe. Den Body baut `vorgangsbuchungBody`. Eingaben überstehen eine neue
// Stapelversion (`entwurfsstand.ts`). Eine offene Transaktion lässt sich in einen eigenen
// Stapel zurückstellen, damit sie das Einreichen der übrigen nicht aufhält. Nach dem Festschreiben ist nur noch das
// Storno möglich. Hinweise des Dienstes zur gespeicherten Buchung
// stehen in der Rückmeldung (`gebuchtMeldung`). Alle Rechenwege kommen aus
// `@taxtronik/fibu-contract/anzeige`.
// =============================================================================

import { useEffect, useMemo, type FormEvent } from 'react';
import {
  betrag,
  buchungssatzAusgeglichen,
  dezimalAus,
  entwurfFuerArbeitsposten,
  kalendertag,
  leereKomponente,
  leistungsdatumNoetig,
  pflichtangaben,
  QUELLSYSTEM,
  regelnDerKomponenten,
  restbetragCent,
  text,
  ungueltigeKomponenten,
  vorgangsbuchungBody,
  type Arbeitsposten,
  type BuchungSicht,
  type Buchungsmodus,
  type Vorgangsentwurf,
} from '@taxtronik/fibu-contract/anzeige';
import { confirmDialog } from '@/components/ui/modal';
import {
  arbeitspositionAuslagernAction,
  buchungLoeschenAction,
  vorgangBuchenAction,
} from '../../../_aktionen/buchen';
import type { FibuRechte } from '../../../_components/fibu-frame';
import { ActionFeedback } from '../../../_components/feedback';
import { useFibuAction } from '../../../_components/use-fibu-action';
import { DocumentPicker } from './document-picker';
import { useEntwurfsstand } from './entwurfsstand';
import { InvoiceFields, MissingHints, missingPostingHints } from './invoice-fields';
import { PostingComponents } from './posting-components';
import { ReferenceField } from './reference-field';
import { auslagernFehlerText, gebuchtMeldung } from './rueckmeldung';
import type { Belegtitel, Buchungskatalog, StapelDetail, StapelKopf, Zuordnungen } from './typen';

/** Fester Hinweis statt des Textes des Dienstes (`bookingAmountIssue`). */
const BETRAG_UNKLAR =
  'Für diese Zahlung ist kein buchbarer Betrag bestimmbar. Bitte prüfen Sie die Quelle.';

const BELEGE_GESPEICHERT = 'Änderungen an der Zuordnung gelten, sobald Sie die Buchung speichern.';
const BELEGE_VORAUSWAHL =
  'Vorausgewählt sind Rechnungen, die der Kontoabgleich dieser Zahlung zugeordnet hat, und frühere Zuordnungen. Gelöste Belege sind es nicht; Sie können sie erneut zuordnen. Gespeichert wird mit der Buchung.';

function balanceText(balanced: boolean, cents: number, invalid: readonly number[]): string {
  if (balanced) return 'Buchungssatz ausgeglichen.';
  return [
    ...(invalid.length > 0
      ? [`Betrag fehlt oder ist ungültig: Komponente ${invalid.join(', ')}.`]
      : []),
    ...(cents === 0
      ? []
      : [`Buchungssatz nicht ausgeglichen: ${betrag(dezimalAus(cents))} offen.`]),
  ].join(' ');
}

function BalanceLine({
  balanced,
  cents,
  invalid,
}: {
  balanced: boolean;
  cents: number;
  invalid: readonly number[];
}) {
  return (
    <p className={balanced ? 'alert-success-sm' : 'alert-warning'} role="status" aria-live="polite">
      {balanceText(balanced, cents, invalid)}
    </p>
  );
}

const BANK_OHNE_BELEGNUMMER =
  'Der Bankumsatz nennt keine Belegnummer. Bitte die Nummer der Rechnung oder des Belegs eintragen.';

function HeaderFields({
  draft,
  batch,
  disabled,
  serviceRequired,
  fromBank,
  onChange,
}: {
  draft: Vorgangsentwurf;
  batch: StapelKopf;
  disabled: boolean;
  serviceRequired: boolean;
  /** Bankumsatz: Seine Kennung ist keine Belegnummer. */
  fromBank: boolean;
  onChange: (patch: Partial<Vorgangsentwurf>) => void;
}) {
  return (
    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-6">
      <label className="label-sm lg:col-span-2" htmlFor="fibu-entry-posting-date">
        Buchungsdatum
        <input
          id="fibu-entry-posting-date"
          type="date"
          className="input mt-1"
          required
          disabled={disabled}
          min={batch.periodFrom ?? undefined}
          max={batch.periodTo ?? undefined}
          value={draft.postingDate}
          onChange={(event) => onChange({ postingDate: event.target.value })}
        />
      </label>
      <label className="label-sm lg:col-span-2" htmlFor="fibu-entry-document-date">
        Belegdatum
        <input
          id="fibu-entry-document-date"
          type="date"
          className="input mt-1"
          disabled={disabled}
          value={draft.documentDate}
          onChange={(event) => onChange({ documentDate: event.target.value })}
        />
      </label>
      <label className="label-sm lg:col-span-2" htmlFor="fibu-entry-service-date">
        {serviceRequired ? 'Leistungsdatum (steuerlich nötig)' : 'Leistungsdatum'}
        <input
          id="fibu-entry-service-date"
          type="date"
          className="input mt-1"
          disabled={disabled}
          value={draft.serviceDate}
          onChange={(event) => onChange({ serviceDate: event.target.value })}
        />
      </label>
      <ReferenceField
        id="fibu-entry-reference"
        className="lg:col-span-3"
        label="Belegnummer (Belegfeld 1)"
        value={draft.reference}
        disabled={disabled}
        missingHint={fromBank ? BANK_OHNE_BELEGNUMMER : undefined}
        onChange={(reference) => onChange({ reference })}
      />
      <label className="label-sm lg:col-span-3" htmlFor="fibu-entry-description">
        Buchungstext
        <input
          id="fibu-entry-description"
          className="input mt-1"
          required
          minLength={3}
          maxLength={500}
          disabled={disabled}
          value={draft.description}
          onChange={(event) => onChange({ description: event.target.value })}
        />
      </label>
    </div>
  );
}

function SourceSummary({ item }: { item: Arbeitsposten }) {
  return (
    <div className="flex flex-wrap items-baseline justify-between gap-2 rounded bg-gray-50 px-3 py-2 text-sm">
      <span className="min-w-0">
        <span className="text-xs text-muted">
          {kalendertag(item.source.bookingDate)} · {text(QUELLSYSTEM, item.source.sourceSystem)} ·{' '}
          <span className="break-all">{item.source.externalId}</span>
        </span>
        <span className="block font-medium text-primary">{item.source.text}</span>
      </span>
      <strong className="tabular-nums text-primary">
        {betrag(item.source.bookingAmount ?? item.source.amount)}
      </strong>
      {item.source.bookingAmountIssue !== null ? (
        <span className="alert-warning w-full">{BETRAG_UNKLAR}</span>
      ) : null}
    </div>
  );
}

function entryStateText(entry: BuchungSicht | undefined, posted: boolean): string {
  if (!entry) return 'Noch nicht gebucht.';
  if (!posted) return 'Bis zum Festschreiben änderbar.';
  const number = entry.journalNumber ? ` als Journalnummer ${entry.journalNumber}` : '';
  return `Festgeschrieben${number}; Korrektur nur per Storno.`;
}

function EditorFooter({
  entry,
  posted,
  editable,
  canReverse,
  busy,
  blocked,
  onDefer,
  onDelete,
  onReverse,
}: {
  entry: BuchungSicht | undefined;
  posted: boolean;
  editable: boolean;
  canReverse: boolean;
  busy: boolean;
  /** Buchungssatz nicht ausgeglichen oder gespeicherter Stand überholt. */
  blocked: boolean;
  onDefer: () => void;
  onDelete: () => void;
  onReverse: (entry: BuchungSicht) => void;
}) {
  const reversible = entry && posted && canReverse && !entry.reversedById && !entry.reversalOfId;
  return (
    <div className="flex flex-wrap items-center justify-between gap-2">
      <span className="text-xs text-muted">{entryStateText(entry, posted)}</span>
      <div className="flex flex-wrap gap-2">
        {entry && editable ? (
          <button type="button" className="btn-danger-outline" disabled={busy} onClick={onDelete}>
            Buchung löschen
          </button>
        ) : null}
        {!entry && editable ? (
          <button type="button" className="btn-secondary" disabled={busy} onClick={onDefer}>
            Zurückstellen …
          </button>
        ) : null}
        {reversible ? (
          <button type="button" className="btn-danger-outline" onClick={() => onReverse(entry)}>
            Stornieren …
          </button>
        ) : null}
        {editable ? (
          <button type="submit" className="btn-primary" disabled={busy || blocked}>
            {busy ? 'Speichert…' : entry ? 'Änderungen speichern' : 'Buchung speichern'}
          </button>
        ) : null}
      </div>
    </div>
  );
}

/** Die gespeicherte Buchung hat sich unter den eigenen Eingaben geändert. */
function OutdatedNotice({ onLoad, onKeep }: { onLoad: () => void; onKeep: () => void }) {
  return (
    <div className="alert-warning space-y-2" role="alert">
      <p>
        Die gespeicherte Buchung wurde inzwischen geändert. Ihre Eingaben stehen noch in der Maske
        und sind nicht gespeichert.
      </p>
      <div className="flex flex-wrap gap-2">
        <button type="button" className="btn-secondary" onClick={onLoad}>
          Gespeicherten Stand laden
        </button>
        <button type="button" className="btn-secondary" onClick={onKeep}>
          Meine Eingaben behalten
        </button>
      </div>
    </div>
  );
}

export function BookingEditor({
  clientId,
  detail,
  titel,
  item,
  entry,
  catalog,
  zuordnungen,
  mode,
  rechte,
  buchungenHref,
  version,
  onReverse,
  onVersion,
  onUnsavedChange,
}: {
  clientId: string;
  detail: StapelDetail;
  titel: Belegtitel;
  item: Arbeitsposten;
  entry: BuchungSicht | undefined;
  catalog: Buchungskatalog;
  zuordnungen: Zuordnungen;
  mode: Buchungsmodus;
  rechte: FibuRechte;
  buchungenHref: string;
  /** Stapelversion für den nächsten Schritt, nach eigenen Antworten schon vor dem Neuladen. */
  version: number;
  onReverse: (entry: BuchungSicht) => void;
  /** Meldet der Werkbank die Stapelversion einer Antwort. */
  onVersion: (version: number) => void;
  /** Meldet der Werkbank, ob Eingaben noch nicht gespeichert sind. */
  onUnsavedChange: (unsaved: boolean) => void;
}) {
  const { batch } = detail;
  const posted = batch.status === 'POSTED';
  const editable = !posted && rechte.book;
  const { periodFrom, periodTo } = batch;
  const saved = useMemo(
    () => entwurfFuerArbeitsposten(item, entry, { von: periodFrom, bis: periodTo }),
    [item, entry, periodFrom, periodTo],
  );
  const stand = useEntwurfsstand(saved, batch.version, editable);
  const { entwurf: draft, aendern: patch, geaendert: unsaved } = stand;
  useEffect(() => {
    onUnsavedChange(unsaved);
    return () => onUnsavedChange(false);
  }, [onUnsavedChange, unsaved]);
  // Fester Platz je Transaktion: „Transaktion gebucht.“ bleibt an seiner Stelle.
  const { run, busy, feedback } = useFibuAction({ slot: `booking:${item.id}` });
  const balance = restbetragCent(item.source.bookingAmount, draft.components);
  const balanced = buchungssatzAusgeglichen(item.source.bookingAmount, draft.components);
  const fields = pflichtangaben(catalog, draft.components);
  const serviceRequired = leistungsdatumNoetig(
    catalog,
    regelnDerKomponenten(catalog, draft.components),
  );
  const hints = missingPostingHints({
    fields,
    values: draft.invoiceFields,
    serviceDateRequired: serviceRequired,
    serviceDate: draft.serviceDate,
  });

  /** Nach Speichern, Zurückstellen oder Löschen: Der Entwurf von jetzt ist erledigt. */
  const erledigt = (result: { readonly ok: boolean; readonly version?: number }) => {
    if (result.version === undefined) return;
    stand.gesichert(draft, result.version);
    onVersion(result.version);
  };

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const body = vorgangsbuchungBody(
      { version, workItemId: item.id, entryId: entry?.id, mode },
      draft,
    );
    await run(() => vorgangBuchenAction(clientId, { batchId: batch.id, body }), {
      success: (result) =>
        gebuchtMeldung(
          entry ? 'Buchung aktualisiert.' : 'Transaktion gebucht.',
          result.ok ? result : {},
        ),
      onSuccess: erledigt,
    });
  }

  async function defer() {
    const confirmed = await confirmDialog(
      [
        'Die Transaktion in einen eigenen Stapel zurückstellen? Dort bleibt sie offen, bis sie gebucht ist; dieser Stapel lässt sich ohne sie abschließen.',
        ...(batch.status === 'REVIEW' ? ['Der Stapel geht dabei zurück in den Entwurf.'] : []),
        ...(unsaved ? ['Ihre Eingaben zu dieser Transaktion gehen verloren.'] : []),
      ].join(' '),
      { title: 'Transaktion zurückstellen', confirmLabel: 'Zurückstellen' },
    );
    if (!confirmed) return;
    await run(
      () =>
        arbeitspositionAuslagernAction(clientId, {
          batchId: batch.id,
          workItemId: item.id,
          body: { expectedVersion: version },
        }),
      {
        success: (result) => ({
          tone: 'success',
          text: `Transaktion „${item.source.text}“ zurückgestellt. Sie wartet in einem eigenen Stapel.`,
          links: result.ok
            ? [
                {
                  label: 'Zurückgestellte Transaktion öffnen',
                  href: `${buchungenHref}/${encodeURIComponent(result.targetBatchId)}`,
                },
              ]
            : [],
        }),
        failure: auslagernFehlerText,
        onSuccess: erledigt,
      },
    );
  }

  async function remove() {
    if (!entry) return;
    const confirmed = await confirmDialog(
      `Buchung ${entry.reference} aus dem Stapel löschen? Die Transaktion wird wieder offen.`,
      { title: 'Buchung löschen', confirmLabel: 'Löschen', danger: true },
    );
    if (!confirmed) return;
    await run(
      () =>
        buchungLoeschenAction(clientId, {
          batchId: batch.id,
          entryId: entry.id,
          body: { expectedVersion: version },
        }),
      { success: `Buchung ${entry.reference} gelöscht.`, onSuccess: erledigt },
    );
  }

  return (
    <form
      className="card space-y-4 p-4"
      aria-label="Buchung der Transaktion"
      onSubmit={(event) => void save(event)}
    >
      <SourceSummary item={item} />
      <HeaderFields
        draft={draft}
        batch={batch}
        disabled={!editable}
        serviceRequired={serviceRequired}
        fromBank={item.source.sourceSystem === 'BANK'}
        onChange={patch}
      />
      <PostingComponents
        components={draft.components}
        catalog={catalog}
        zuordnungen={zuordnungen}
        mode={mode}
        disabled={!editable}
        onChange={(components) => patch({ components })}
        onAdd={() =>
          patch({ components: [...draft.components, leereKomponente(Math.max(0, balance))] })
        }
      />
      <InvoiceFields
        fields={fields}
        values={draft.invoiceFields}
        disabled={!editable}
        onChange={(invoiceFields) => patch({ invoiceFields })}
      />
      <DocumentPicker
        clientId={clientId}
        documents={detail.documents}
        total={detail.documentsTotal ?? detail.documents.length}
        truncated={detail.documentsTruncated ?? false}
        titel={titel}
        matches={item.documentMatches}
        selected={draft.documentIds}
        disabled={!editable}
        hint={entry ? BELEGE_GESPEICHERT : BELEGE_VORAUSWAHL}
        onChange={(documentIds) => patch({ documentIds })}
      />
      {editable ? <MissingHints hints={hints} /> : null}
      {editable ? (
        <BalanceLine
          balanced={balanced}
          cents={balance}
          invalid={ungueltigeKomponenten(draft.components)}
        />
      ) : null}
      {stand.ueberholt ? <OutdatedNotice onLoad={stand.verwerfen} onKeep={stand.behalten} /> : null}
      <ActionFeedback feedback={feedback} />
      <EditorFooter
        entry={entry}
        posted={posted}
        editable={editable}
        canReverse={rechte.book}
        busy={busy}
        blocked={!balanced || stand.ueberholt}
        onDefer={() => void defer()}
        onDelete={() => void remove()}
        onReverse={onReverse}
      />
    </form>
  );
}
