'use client';

import { useEffect, useId, useState } from 'react';
import { useRouter } from 'next/navigation';
import { ShieldCheck } from 'lucide-react';
import { fmtDateTimeShort } from '@/lib/fmt';
import { emitNotificationsChanged } from '@/lib/live-events';
import {
  submitCheckForReviewAction,
  verifyCheckAction,
  rejectCheckAction,
  type ActionResult,
} from './actions';
import { useGwgEditState } from './edit-state-context';
import { useGwgActionForm } from './conflict-notice';
import { GwgCheckFields } from './shown-check';
import {
  enterInput,
  openDraft,
  shownRecord,
  type PageVersion,
  type RecordDraft,
} from './record-draft';
import { usePageState, usePageVersion } from './use-page-state';

/** Eingaben zur Entscheidung; gespeichert werden sie erst mit ihr. */
interface Decision {
  attested: boolean;
  reason: string;
}

const NO_DECISION: Decision = { attested: false, reason: '' };

/** GWG-RISK-REVIEW-001: Ein Häkchen gilt nur für den Prüfstand, für den es gesetzt wurde. */
function adoptSnapshot(
  draft: RecordDraft<Decision>,
  { revision }: PageVersion<Decision>,
): RecordDraft<Decision> {
  if (revision === draft.revision) return draft;
  const { attested, ...input } = draft.input;
  const conflict = attested ? { kind: 'replaced' as const, lost: { attested } } : draft.conflict;
  return { ...draft, revision, input, conflict };
}

/** GWG-RISK-REVIEW-001: Hinweis ohne Sperre; die Entscheidung trifft der Berufsträger. */
function PepRepresentativeNotice({ names = [] }: { names?: readonly string[] }) {
  if (names.length === 0) return null;
  return (
    <div
      className="rounded-md border border-red-300 bg-red-50 p-3 text-sm text-red-900 dark:border-red-800 dark:bg-red-950/30 dark:text-red-100"
      role="alert"
    >
      <p className="font-medium">PEP-Angabe nicht in der Risikobewertung berücksichtigt</p>
      <p>
        Als PEP angegeben: {names.join(', ')} (Vertretung). Der PEP-Faktor steht auf „Keine PEP“,
        die Risikostufe bleibt davon unverändert. Bitte klären Sie vor der Freigabe, ob die
        Bewertung zutrifft.
      </p>
    </div>
  );
}

/** Gehört per `form` zum Freigabeformular, auch für dessen Pflichtprüfung. */
function SnapshotAttestation({
  attested,
  superseded,
  onChange,
}: {
  attested: boolean;
  /** Eine frühere Bestätigung ist mit einem neuen Prüfstand entfallen. */
  superseded: boolean;
  onChange: (attested: boolean) => void;
}) {
  return (
    <>
      {superseded && !attested && (
        <p className="alert-info-sm" role="status">
          Der Prüfstand hat sich geändert, seit Sie ihn bestätigt haben. Bitte die Angaben erneut
          prüfen und bestätigen.
        </p>
      )}
      <label className="flex items-start gap-2 rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950 dark:border-amber-800 dark:bg-amber-950/30 dark:text-amber-100">
        <input
          type="checkbox"
          name="professionalAttestation"
          value="confirmed"
          required
          form="gwg-verify-form"
          checked={attested}
          onChange={(event) => onChange(event.target.checked)}
          className="switch mt-1"
        />
        <span>
          Ich habe den vollständigen GwG-Prüfsnapshot einschließlich Risikoanalyse, wirtschaftlich
          Berechtigten, gesetzlicher Vertretung, eindeutiger Ausweiszuordnung und sämtlicher
          Nachweise persönlich geprüft und verantworte die Freigabe.
          <span className="mt-1 block text-xs opacity-80">
            Die Bestätigung wird zusammen mit dem exakten Datenstand revisionssicher protokolliert.
          </span>
        </span>
      </label>
    </>
  );
}

/**
 * GwG-Decision-Buttons (Verifizieren / Ablehnen) mit useActionForm. Zeigt
 * Server-Fehler inline an, statt die Page in einen Runtime-Error zu kippen
 * (z. B. wenn der eingeloggte ADMIN nicht Berufsträger für diesen Mandanten
 * ist — das soll als sichtbare Meldung erscheinen, nicht als 500).
 */
export function GwgDecisionForms({
  checkId,
  clientId,
  status,
  reviewSubmittedAt,
  canVerify,
  reviewSnapshotHash,
  unassessedPepRepresentatives,
}: {
  checkId: string;
  clientId: string;
  status: 'DRAFT' | 'IN_REVIEW';
  reviewSubmittedAt: string | null;
  canVerify: boolean;
  reviewSnapshotHash: string | null;
  /** Vertretungen mit PEP-Angabe, obwohl der PEP-Faktor auf „Keine PEP“ steht. */
  unassessedPepRepresentatives?: readonly string[];
}) {
  const router = useRouter();
  const { status: liveStatus, markInReview, markVerified, markRejected } = useGwgEditState(status);
  const [draft, setDraft] = usePageState(
    usePageVersion(NO_DECISION, reviewSnapshotHash ?? ''),
    openDraft,
    adoptSnapshot,
  );
  const { attested, reason } = shownRecord(draft);
  // Einreichen, Verifizieren und Ablehnen teilen sich eine Meldung; es gilt die letzte.
  const decision = useId();
  const [latest, setLatest] = useState<ActionResult | null | undefined>(undefined);
  const shared = { group: decision, onResult: setLatest };
  const {
    state: submitState,
    pending: submitPending,
    formProps: submitFormProps,
  } = useGwgActionForm<ActionResult>(submitCheckForReviewAction, {
    ...shared,
    onResult: (result) => {
      setLatest(result);
      // Fehlende Angaben nennt der Server zum aktuellen Stand. Den zeigt danach auch die
      // Seite. Einen Konflikt lädt schon das gemeinsame Formular nach; jede andere
      // Abweisung, auch die ohne Antwort vom Server, lässt offene Eingaben stehen.
      if (result?.errorCode === 'INCOMPLETE') router.refresh();
    },
  });
  const {
    state: verifyState,
    pending: verifyPending,
    formProps: verifyFormProps,
  } = useGwgActionForm<ActionResult>(verifyCheckAction, shared);
  const {
    state: rejectState,
    pending: rejectPending,
    formProps: rejectFormProps,
  } = useGwgActionForm<ActionResult>(rejectCheckAction, shared);

  // Der Formularzustand liefert den Erfolg vor bzw. unabhaengig vom RSC-Refresh.
  // Dadurch wechselt Badge und Entscheidungsbereich sofort auf IN_REVIEW. Die
  // servergebundene Freigabe bleibt gesperrt, bis Hash und Props nachgezogen sind.
  useEffect(() => {
    if (!submitState?.ok) return;
    markInReview();
    // Die Action revalidiert die aktuelle Route nicht mehr (hängende
    // Form-Transition); der frische reviewSnapshotHash kommt über diesen
    // Refresh außerhalb der Transition herein.
    router.refresh();
  }, [markInReview, router, submitState]);

  // Verify/Reject: sofortiger optimistischer Flip + expliziter router.refresh()
  // AUSSERHALB der Form-Transition. Ohne beides hing die UI komplett am
  // RSC-Payload der Action — blieb dessen Anwendung stecken (bekanntes
  // Next-Verhalten bei revalidatePath in Server Actions), sah der Nutzer trotz
  // erfolgreicher Verifikation minutenlang keine Änderung.
  useEffect(() => {
    if (!verifyState?.ok) return;
    markVerified();
    emitNotificationsChanged();
    router.refresh();
  }, [markVerified, router, verifyState]);
  useEffect(() => {
    if (!rejectState?.ok) return;
    markRejected();
    emitNotificationsChanged();
    router.refresh();
  }, [markRejected, rejectState, router]);

  // Nach einem POST ohne JavaScript steht das Ergebnis nur im Formularzustand.
  const result = latest === undefined ? (submitState ?? verifyState ?? rejectState) : latest;
  const error = result?.error;

  if (liveStatus === 'VERIFIED' || liveStatus === 'REJECTED') {
    return (
      <div
        className={
          liveStatus === 'VERIFIED'
            ? 'rounded-md border border-emerald-300 bg-emerald-50 p-3 text-sm text-emerald-900 dark:border-emerald-800 dark:bg-emerald-950/30 dark:text-emerald-100'
            : 'rounded-md border border-red-300 bg-red-50 p-3 text-sm text-red-900 dark:border-red-800 dark:bg-red-950/30 dark:text-red-100'
        }
        role="status"
      >
        {liveStatus === 'VERIFIED'
          ? 'GwG-Prüfung verifiziert — der Mandant wurde aktiviert. Die Ansicht wird aktualisiert…'
          : 'GwG-Prüfung abgelehnt. Die Ansicht wird aktualisiert…'}
      </div>
    );
  }

  if (liveStatus === 'DRAFT') {
    return (
      <>
        <p className="text-sm text-muted mb-3">
          Speichern Sie zunächst alle Angaben und Nachweise. Mit der Übergabe wird der aktuelle
          Stand geprüft, protokolliert und dem zugeordneten Berufsträger vorgelegt.
        </p>
        <form {...submitFormProps}>
          <GwgCheckFields checkId={checkId} clientId={clientId} />
          <button type="submit" className="btn-primary" disabled={submitPending}>
            <ShieldCheck className="h-4 w-4" />
            {submitPending ? 'Prüft Vollständigkeit…' : 'Zur Freigabe einreichen'}
          </button>
        </form>
        {error && (
          <p className="alert-error-sm mt-3" role="alert">
            {error}
          </p>
        )}
      </>
    );
  }

  return (
    <>
      <div
        className="mb-3 rounded-md border border-blue-200 bg-blue-50 p-3 text-sm text-blue-800 dark:border-blue-900 dark:bg-blue-950/30 dark:text-blue-200"
        role="status"
      >
        Zur Freigabe eingereicht
        {reviewSubmittedAt ? ` am ${fmtDateTimeShort(new Date(reviewSubmittedAt))}` : ''}.
      </div>
      {!canVerify && (
        <p className="text-sm text-muted">
          Der zugeordnete Berufsträger erhält die Entscheidung. Sie können die vorbereiteten Daten
          bis dahin weiter einsehen; Änderungen nehmen die Übergabe wieder zurück.
        </p>
      )}
      {canVerify &&
        (status === 'IN_REVIEW' && reviewSnapshotHash ? (
          /* Bestätigungstext oben in voller Breite; darunter EINE Zeile mit
             Verifizieren-Button, Ablehnungsgrund und Ablehnen-Button auf
             gleicher Höhe. */
          <div className="max-w-3xl space-y-3">
            <PepRepresentativeNotice names={unassessedPepRepresentatives} />
            <SnapshotAttestation
              attested={attested}
              superseded={draft.conflict !== null}
              onChange={(value) => setDraft((current) => enterInput(current, { attested: value }))}
            />
            <div className="flex flex-wrap items-center gap-3">
              <form id="gwg-verify-form" {...verifyFormProps} className="shrink-0">
                <GwgCheckFields checkId={checkId} clientId={clientId} />
                <input type="hidden" name="reviewSnapshotHash" value={reviewSnapshotHash ?? ''} />
                <input type="hidden" name="reviewSnapshotVersion" value="3" />
                <button type="submit" className="btn-primary" disabled={verifyPending}>
                  <ShieldCheck className="h-4 w-4" />
                  {verifyPending ? 'Verifiziere…' : 'Verifizieren und Mandant aktivieren'}
                </button>
              </form>
              <form {...rejectFormProps} className="flex min-w-64 flex-1 items-center gap-2">
                <GwgCheckFields checkId={checkId} clientId={clientId} />
                <label className="sr-only" htmlFor={`gwg-reject-${checkId}-reason`}>
                  Ablehnungsgrund
                </label>
                <input
                  id={`gwg-reject-${checkId}-reason`}
                  name="reason"
                  type="text"
                  className="input flex-1"
                  placeholder="Ablehnungsgrund (Pflicht)"
                  value={reason}
                  onChange={(event) =>
                    setDraft((current) => enterInput(current, { reason: event.target.value }))
                  }
                  required
                  minLength={1}
                  maxLength={2000}
                />
                <button
                  type="submit"
                  className="btn-secondary text-red-700 border-red-300 hover:bg-red-50"
                  disabled={rejectPending}
                >
                  {rejectPending ? 'Lehne ab…' : 'Ablehnen'}
                </button>
              </form>
            </div>
          </div>
        ) : (
          <p className="text-sm text-muted" aria-live="polite">
            Die gebundene Prüfansicht wird aktualisiert…
          </p>
        ))}
      {error && (
        <p className="alert-error-sm mt-3" role="alert">
          {error}
        </p>
      )}
    </>
  );
}
