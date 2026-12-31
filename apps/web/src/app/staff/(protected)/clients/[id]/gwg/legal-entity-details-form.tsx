'use client';

import { useMemo } from 'react';
import { useRouter } from 'next/navigation';
import { saveLegalEntityDetailsAction, type ActionResult } from './actions';
import type { IdentitySetChanges } from './_action-helpers';
import { useGwgIdentitySubjects, type EditableRepresentative } from './identity-subjects-context';
import { useGwgEditState } from './edit-state-context';
import { useGwgActionForm } from './conflict-notice';
import { GwgCheckFields } from './shown-check';
import { discardedEntries } from './discarded-input';
import { DiscardedInputNotice } from './discarded-input-notice';
import {
  adoptPage,
  applySave,
  dismissConflict,
  enterInput,
  openDraft,
  ownSaveHolds,
  shownRecord,
  type RecordDraft,
  type RecordRules,
} from './record-draft';
import { usePageState, usePageVersion } from './use-page-state';
import { SavedMessageLine, useSavedMessage } from '@/components/saved-message';
import { normalizeNewlines } from '@/lib/newlines';

interface Props {
  checkId: string;
  clientId: string;
  current: {
    legalForm: string | null;
    registerNumber: string | null;
    registerAuthority: string | null;
    noRegisterEntry: boolean;
    representatives: EditableRepresentative[];
    ownershipStructureNotes: string | null;
  };
  currentRevision: string;
  disabled: boolean;
}

function editableLegalDetails(current: Omit<Props['current'], 'representatives'>) {
  return {
    legalForm: current.legalForm ?? '',
    registerNumber: current.registerNumber ?? '',
    registerAuthority: current.registerAuthority ?? '',
    noRegisterEntry: current.noRegisterEntry,
    // Der Server vergleicht und speichert mit LF; ältere Texte enthalten CRLF.
    ownershipStructureNotes: normalizeNewlines(current.ownershipStructureNotes ?? ''),
  };
}

type LegalDetails = ReturnType<typeof editableLegalDetails>;

const LEGAL_DETAILS_LABELS: Record<keyof LegalDetails, string> = {
  legalForm: 'Rechtsform',
  registerNumber: 'Registernummer',
  registerAuthority: 'Register / Registergericht',
  noRegisterEntry: 'Kein Registereintrag',
  ownershipStructureNotes: 'Eigentums- und Kontrollstruktur',
};

function legalDetailText(value: string | boolean): string {
  if (typeof value === 'string') return value;
  return value ? 'angekreuzt' : 'nicht angekreuzt';
}

/**
 * Die Revision umfasst auch die Vertretungen. Hat sich nur dort etwas geändert, bleiben offene
 * Eingaben und gelten für den neuen Stand.
 */
const LEGAL_DETAILS_RULES: RecordRules<LegalDetails> = { onForeignChange: 'replace' };

function LegalDetailsOutcome({
  draft,
  error,
  savedMessage,
  onDismiss,
}: {
  draft: RecordDraft<LegalDetails>;
  error?: string;
  savedMessage: string | null;
  onDismiss: () => void;
}) {
  const { conflict, saved } = draft;
  const lost = conflict?.kind === 'replaced' ? conflict.lost : {};
  // Ein neu aufgebautes Formular kennt das eigene Speichern nur noch über die Meldung der Hülle.
  const ownVersion = saved ? ownSaveHolds(draft) : conflict === null;
  return (
    <>
      {error && <div className="alert-error-sm">{error}</div>}
      <DiscardedInputNotice
        occasion={conflict}
        entries={discardedEntries(LEGAL_DETAILS_LABELS, lost, shownRecord(draft), legalDetailText)}
        onDismiss={onDismiss}
      />
      {savedMessage && ownVersion && (
        <SavedMessageLine shown className="alert-success-sm">
          {savedMessage}
        </SavedMessageLine>
      )}
    </>
  );
}

export function LegalEntityDetailsForm({
  checkId,
  clientId,
  current,
  currentRevision,
  disabled,
}: Props) {
  const { markDraft, markRiskInvalidated } = useGwgEditState();
  const router = useRouter();
  const { identitySetsChanged } = useGwgIdentitySubjects();
  const page = useMemo(() => editableLegalDetails(current), [current]);
  const [draft, setDraft] = usePageState(
    usePageVersion(page, currentRevision),
    openDraft,
    (known, version) => adoptPage(known, version, LEGAL_DETAILS_RULES),
  );
  const patch = (input: Partial<LegalDetails>) => setDraft((known) => enterInput(known, input));
  // Eine abgeschlossene Prüfung zeigt nur Gespeichertes.
  const details = disabled ? page : shownRecord(draft);
  const [savedMessage, setSavedMessage] = useSavedMessage();
  const { state, pending, formProps } = useGwgActionForm<
    ActionResult &
      IdentitySetChanges & {
        reviewReset?: boolean;
        riskInvalidated?: boolean;
        details?: {
          legalForm: string;
          registerNumber: string | null;
          registerAuthority: string | null;
          noRegisterEntry: boolean;
          representativeNames: string[];
          ownershipStructureNotes: string;
        };
        revision?: string;
      }
  >(
    async (previous, data) => {
      const result = await saveLegalEntityDetailsAction(previous, data);
      if (!result?.ok) return result;
      const { details: saved, revision, savedAt } = result;
      if (saved) {
        const value = editableLegalDetails(saved);
        setDraft((known) => applySave(known, { value, revision, savedAt }));
      }
      // Der Server gleicht den Namen einer Vertretung an die verknüpfte Person an; das kann
      // auch deren Ausweise ändern.
      identitySetsChanged(result);
      // Setzt der Server die Risikobewertung zurück, muss das Risiko-Formular
      // seine CAS-Revision sofort nachziehen.
      if (result.riskInvalidated) markRiskInvalidated();
      if (result.reviewReset) markDraft();
      setSavedMessage(
        `Rechtsträger-Angaben gespeichert.${
          result.reviewReset
            ? ' Die laufende Prüfung wurde zur erneuten Freigabe zurückgesetzt.'
            : ''
        }`,
      );
      // Die Rollenbereiche senden diese Angaben mit und brauchen den neuen Stand.
      router.refresh();
      return result;
    },
    { afterSuccess: 'keep', active: !disabled, onSend: () => setSavedMessage(null) },
  );

  return (
    <form {...formProps} className="space-y-4">
      <GwgCheckFields checkId={checkId} clientId={clientId} />
      <input type="hidden" name="expectedRevision" value={draft.revision} />
      <input
        type="hidden"
        name="representativesJson"
        value={JSON.stringify(
          current.representatives.map(({ id, fullName, linkedBeneficialOwnerId }) => ({
            id,
            fullName,
            isNew: false,
            linkedBeneficialOwnerId: linkedBeneficialOwnerId ?? null,
          })),
        )}
      />

      <div className="grid grid-cols-2 gap-3">
        <div>
          <label className="label" htmlFor="gwg-legal-form">
            Rechtsform
          </label>
          <input
            id="gwg-legal-form"
            name="legalForm"
            className="input"
            required
            maxLength={100}
            value={details.legalForm}
            onChange={(event) => patch({ legalForm: event.target.value })}
            disabled={disabled || pending}
            placeholder="z. B. GmbH, eGbR, KG"
          />
        </div>
        <div>
          <label className="label" htmlFor="gwg-register-number">
            Registernummer
          </label>
          <input
            id="gwg-register-number"
            name="registerNumber"
            className="input"
            maxLength={100}
            value={details.registerNumber}
            onChange={(event) => patch({ registerNumber: event.target.value })}
            disabled={disabled || pending || details.noRegisterEntry}
            placeholder={
              details.noRegisterEntry ? 'entfällt (nicht registerpflichtig)' : 'z. B. HRB 12345'
            }
          />
        </div>
      </div>

      <div>
        <label className="label" htmlFor="gwg-register-authority">
          Register / Registergericht
        </label>
        <input
          id="gwg-register-authority"
          name="registerAuthority"
          className="input"
          maxLength={200}
          value={details.registerAuthority}
          onChange={(event) => patch({ registerAuthority: event.target.value })}
          disabled={disabled || pending || details.noRegisterEntry}
          placeholder={
            details.noRegisterEntry
              ? 'entfällt (nicht registerpflichtig)'
              : 'z. B. Handelsregister Amtsgericht München'
          }
        />
      </div>

      <label className="flex items-start gap-2 text-sm text-secondary">
        <input
          type="checkbox"
          name="noRegisterEntry"
          checked={details.noRegisterEntry}
          onChange={(event) => patch({ noRegisterEntry: event.target.checked })}
          disabled={disabled || pending}
          className="mt-1"
        />
        <span>
          Nicht registerpflichtig / kein Registereintrag (z. B. einfache GbR). In diesem Fall sind
          Gesellschaftsvertrag bzw. Gründungsnachweis statt Register- und Transparenzregister-Auszug
          erforderlich.
        </span>
      </label>

      <div>
        <label className="label" htmlFor="gwg-ownership-structure">
          Eigentums- und Kontrollstruktur / Ermittlung des wirtschaftlich Berechtigten
        </label>
        <textarea
          id="gwg-ownership-structure"
          name="ownershipStructureNotes"
          className="input"
          rows={4}
          required
          maxLength={10000}
          value={details.ownershipStructureNotes}
          onChange={(event) => patch({ ownershipStructureNotes: event.target.value })}
          disabled={disabled || pending}
          placeholder="Register-/Transparenzregister-Abgleich, Beteiligungskette, fiktiv wirtschaftlich Berechtigter …"
        />
      </div>

      {!disabled && (
        <LegalDetailsOutcome
          draft={draft}
          error={state?.error}
          savedMessage={savedMessage}
          onDismiss={() => setDraft((known) => dismissConflict(known))}
        />
      )}

      {!disabled && (
        <button type="submit" className="btn-primary text-sm" disabled={pending}>
          {pending ? 'Speichert…' : 'Rechtsträger-Angaben speichern'}
        </button>
      )}
    </form>
  );
}
