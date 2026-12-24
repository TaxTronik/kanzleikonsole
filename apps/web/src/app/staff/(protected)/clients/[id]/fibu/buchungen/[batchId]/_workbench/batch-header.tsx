'use client';

// =============================================================================
// Kopf der Buchungswerkbank: Status, Fortschritt, Statuswechsel
// Fachkatalog: FIBU-POST-FOUREYES-001, FIBU-POST-STEPUP-001,
// FIBU-POST-IMMUTABLE-001, FIBU-PERIOD-LOCK-001 (ungeprüfte Entwürfe)
//
// Quellstand (feat/fibu-modul @ 76ca3380): Kopf von
// `booking-batch-workbench.tsx` (Daten ergänzen, Zur Prüfung, Zurück auf
// Entwurf, Festschreiben). Die Schaltflächen spiegeln die Regeln nur als
// Hinweis (`postingBlocker`); die Vorprüfung selbst kommt aus fibu
// (`festschreibSperre` in @taxtronik/fibu-contract/anzeige, neben den Regeln
// des Dienstes): Wer den Stapel erstellt oder zur Prüfung gegeben hat,
// schreibt ihn nicht selbst fest (Ausnahme Leitung bei nicht prüfpflichtigen
// Stapeln, protokolliert; Angaben `fourEyes` aus fibu); einen Entwurf ohne
// Prüfung schreibt nur die Leitung fest. Entscheidend bleibt fibu. Den Grund
// der Vier-Augen-Sperre zeigt die Konsole mit festem Text, nicht mit dem Text
// des Dienstes (`fourEyes.reason`). Festschreiben verlangt die erneute
// Anmeldung (FIBU_BATCH_POST).
// =============================================================================

import type { ReactNode } from 'react';
import {
  FESTSCHREIB_SPERRE,
  festschreibSperre,
  LEER,
  zeitraum,
} from '@taxtronik/fibu-contract/anzeige';
import type { FibuRechte } from '../../../_components/fibu-frame';
import { berichtigungszeitraum, stornosOhneNeubuchung } from './rueckmeldung';
import type { StapelDetail, StapelKopf } from './typen';

export interface HeaderHandlers {
  readonly onSubmit: () => void;
  readonly onReturn: () => void;
  readonly onPost: () => void;
  readonly onPopulate: () => void;
  readonly onManual: () => void;
  readonly onCorrection: () => void;
  readonly onDelete: () => void;
}

/** Fester Text der Vier-Augen-Sperre (FIBU-POST-FOUREYES-001, Text aus fibu). */
export const VIER_AUGEN_SPERRE = FESTSCHREIB_SPERRE.VIER_AUGEN;

/** Ob und warum die anzeigende Person festschreiben kann (nur Hinweis; maßgeblich ist fibu). */
export function postingBlocker(
  detail: Pick<StapelDetail, 'batch' | 'fourEyes'>,
  rechte: FibuRechte,
): string | null {
  const sperre = festschreibSperre(detail, {
    rechte: rechte.post ? ['festschreiben'] : [],
    leitung: rechte.lead,
  });
  return sperre === null ? null : FESTSCHREIB_SPERRE[sperre];
}

function progressText(batch: StapelKopf): string {
  const booked = batch.workItems - batch.openWorkItems;
  const items =
    batch.workItems > 0 ? `${booked} von ${batch.workItems} Transaktionen gebucht · ` : '';
  return `${batch.businessUnitName} · ${zeitraum(batch.periodFrom, batch.periodTo)} · ${items}${batch.entryCount} Buchung${batch.entryCount === 1 ? '' : 'en'}`;
}

function peopleText(batch: StapelKopf): string {
  return [
    `Erfasst von ${batch.createdBy?.name ?? LEER}`,
    batch.submittedBy ? `zur Prüfung gegeben von ${batch.submittedBy.name}` : null,
    batch.postedBy ? `festgeschrieben von ${batch.postedBy.name}` : null,
  ]
    .filter(Boolean)
    .join(' · ');
}

/**
 * Nur Entwürfe ohne eigene Buchungen lassen sich löschen. Systembuchungen eines
 * Geldtransits zählen nicht: Sie sind einzeln nicht löschbar und fallen mit weg.
 */
export function deletable({ batch, entries }: Pick<StapelDetail, 'batch' | 'entries'>): boolean {
  return batch.status === 'DRAFT' && entries.every((entry) => entry.systemTransit);
}

function BookingButtons({
  detail,
  busy,
  handlers,
}: {
  detail: StapelDetail;
  busy: boolean;
  handlers: HeaderHandlers;
}) {
  const { batch } = detail;
  const submitBlocked = batch.openWorkItems > 0 || batch.entryCount === 0;
  return (
    <>
      <button type="button" className="btn-secondary" disabled={busy} onClick={handlers.onManual}>
        Manuelle Buchung
      </button>
      {batch.periodFrom ? (
        <button
          type="button"
          className="btn-secondary"
          disabled={busy}
          onClick={handlers.onPopulate}
        >
          Daten ergänzen
        </button>
      ) : null}
      {batch.status === 'DRAFT' ? (
        <button
          type="button"
          className="btn-secondary"
          disabled={busy || submitBlocked}
          title={submitBlocked ? 'Alle Transaktionen müssen gebucht sein' : undefined}
          onClick={handlers.onSubmit}
        >
          Zur Prüfung geben
        </button>
      ) : null}
      {batch.status === 'REVIEW' ? (
        <button type="button" className="btn-secondary" disabled={busy} onClick={handlers.onReturn}>
          Zurück auf Entwurf
        </button>
      ) : null}
      {deletable(detail) ? (
        <button
          type="button"
          className="btn-danger-outline"
          disabled={busy}
          onClick={handlers.onDelete}
        >
          Stapel löschen
        </button>
      ) : null}
    </>
  );
}

function HeaderNotices({
  detail,
  rechte,
  blocker,
  busy,
  onCorrection,
}: {
  detail: StapelDetail;
  rechte: FibuRechte;
  blocker: string | null;
  busy: boolean;
  onCorrection: () => void;
}) {
  const candidates = detail.periodCorrectionCandidates;
  const canConfirm = rechte.lead && rechte.post;
  const uncorrected = stornosOhneNeubuchung(detail.entries);
  return (
    <>
      {uncorrected.length > 0 ? (
        <p className="alert-info-sm" role="note">
          Ohne Neubuchung in diesem Stapel: {uncorrected.join(', ')}. Ist der Vorgang weiter zu
          buchen, erfassen Sie ihn im Journal am Storno; das geht auch nach dem Festschreiben.
        </p>
      ) : null}
      {blocker && rechte.post ? (
        <p className="text-xs text-secondary" role="note">
          Festschreiben gesperrt: {blocker}
        </p>
      ) : null}
      {detail.fourEyes.selfApproval ? (
        <p className="alert-info-sm" role="note">
          Sie haben diesen Stapel selbst erfasst oder zur Prüfung gegeben. Als Leitung dürfen Sie
          ihn festschreiben; die Selbstfreigabe wird protokolliert.
        </p>
      ) : null}
      {candidates.length > 0 ? (
        <div
          className="alert-warning flex flex-wrap items-center justify-between gap-2"
          role="note"
        >
          <span>
            Der Stapel berührt geprüfte oder abgegebene Zeiträume (
            {candidates.map(berichtigungszeitraum).join(', ')}). Vor dem Festschreiben bestätigt die
            Leitung die Berichtigung.
          </span>
          {canConfirm ? (
            <button type="button" className="btn-secondary" disabled={busy} onClick={onCorrection}>
              Berichtigung bestätigen
            </button>
          ) : null}
        </div>
      ) : null}
    </>
  );
}

export function BatchHeader({
  detail,
  rechte,
  statusBadge,
  busy,
  handlers,
}: {
  detail: StapelDetail;
  rechte: FibuRechte;
  /** Statusabzeichen (`TonBadge` mit `STAPEL_STATUS`), gerendert von der Seite. */
  statusBadge: ReactNode;
  busy: boolean;
  handlers: HeaderHandlers;
}) {
  const { batch } = detail;
  const open = batch.status !== 'POSTED';
  const blocker = postingBlocker(detail, rechte);
  return (
    <section className="card space-y-3 p-5" aria-labelledby="fibu-batch-title">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 id="fibu-batch-title" className="text-xl font-semibold text-primary">
            {batch.label} {statusBadge}
            {batch.requiresReview ? <span className="badge-yellow ml-2">Zweitprüfung</span> : null}
          </h2>
          <p className="text-sm tabular-nums text-secondary">{progressText(batch)}</p>
          <p className="text-xs text-muted">{peopleText(batch)}</p>
        </div>
        {open ? (
          <div className="flex flex-wrap gap-2">
            {rechte.book ? (
              <BookingButtons detail={detail} busy={busy} handlers={handlers} />
            ) : null}
            {rechte.post ? (
              <button
                type="button"
                className="btn-primary"
                disabled={busy || blocker !== null}
                title={blocker ?? 'Endgültig festschreiben (erneute Anmeldung)'}
                onClick={handlers.onPost}
              >
                Festschreiben
              </button>
            ) : null}
          </div>
        ) : null}
      </div>
      {open ? (
        <HeaderNotices
          detail={detail}
          rechte={rechte}
          blocker={blocker}
          busy={busy}
          onCorrection={handlers.onCorrection}
        />
      ) : (
        <p className="text-xs text-muted">
          Festgeschriebene Buchungen sind unveränderlich. Korrekturen nur über Storno und Neubuchung
          in einem Korrekturstapel.
        </p>
      )}
    </section>
  );
}
