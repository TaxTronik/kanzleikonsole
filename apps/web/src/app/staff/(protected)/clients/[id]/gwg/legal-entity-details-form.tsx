'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { saveLegalEntityDetailsAction, type ActionResult } from './actions';
import type { IdentitySetChanges } from './_action-helpers';
import { useGwgIdentitySubjects, type EditableRepresentative } from './identity-subjects-context';
import { pageMissesSave } from './own-identity-sets';
import { useGwgEditState } from './edit-state-context';
import { useGwgActionForm } from './conflict-notice';
import { GwgCheckFields } from './shown-check';
import { discardedEntries, discardedInput } from './discarded-input';
import { DiscardedInputNotice } from './discarded-input-notice';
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
 * Eingaben samt Revision. Hat sich nur eine Vertretung geändert, bleiben offene Eingaben
 * und gelten für den neuen Stand. Weichen die eigenen Angaben der Seite vom zuletzt
 * geladenen oder gespeicherten Stand ab, hat sie jemand anderes geändert: Dann gelten sie,
 * und `discarded` nennt die ersetzten Eingaben.
 * Eine vor dem eigenen Speichern geladene Seite gilt nicht mehr.
 * `current` ist je Seitenstand ein neues Objekt; die Revision allein erkennt eine Rücknahme
 * auf den Stand vor dem eigenen Speichern nicht.
 */
function useLegalDetails(current: Props['current'], currentRevision: string, pageLoadedAt: number) {
  const [details, setDetails] = useState(() => editableLegalDetails(current));
  const [stored, setStored] = useState(details);
  const [savedRevision, setSavedRevision] = useState(currentRevision);
  const [savedAt, setSavedAt] = useState<number | null>(null);
  // Die Erfolgsmeldung gilt nur für selbst gespeicherte Angaben.
  const [replaced, setReplaced] = useState(false);
  const [discarded, setDiscarded] = useState<Partial<LegalDetails>>({});
  const [adopted, setAdopted] = useState(current);
  if (adopted !== current) {
    setAdopted(current);
    const incoming = editableLegalDetails(current);
    if (!pageMissesSave({ loadedAt: pageLoadedAt }, savedAt)) {
      setSavedRevision(currentRevision);
      if (JSON.stringify(incoming) !== JSON.stringify(stored)) {
        setStored(incoming);
        setDetails(incoming);
        setReplaced(true);
        setDiscarded((known) => discardedInput(known, { open: details, stored, next: incoming }));
      }
    }
  }
  const applySaved = (
    saved: LegalDetails,
    { revision, savedAt: time }: { revision?: string; savedAt?: number },
  ) => {
    setStored(saved);
    setDetails(saved);
    setReplaced(false);
    setDiscarded({});
    if (revision) setSavedRevision(revision);
    setSavedAt(time ?? null);
  };
  const dismissDiscarded = () => setDiscarded({});
  return {
    details,
    setDetails,
    savedRevision,
    replaced,
    discarded,
    dismissDiscarded,
    applySaved,
  };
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
  const { identitySetsChanged, pageLoadedAt } = useGwgIdentitySubjects();
  const {
    details: input,
    setDetails,
    savedRevision,
    replaced,
    discarded,
    dismissDiscarded,
    applySaved,
  } = useLegalDetails(current, currentRevision, pageLoadedAt);
  // Eine abgeschlossene Prüfung zeigt nur Gespeichertes.
  const details = disabled ? editableLegalDetails(current) : input;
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
      if (result.details) applySaved(editableLegalDetails(result.details), result);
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
      <input type="hidden" name="expectedRevision" value={savedRevision} />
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
            onChange={(event) =>
              setDetails((value) => ({ ...value, legalForm: event.target.value }))
            }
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
            onChange={(event) =>
              setDetails((value) => ({ ...value, registerNumber: event.target.value }))
            }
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
          onChange={(event) =>
            setDetails((value) => ({ ...value, registerAuthority: event.target.value }))
          }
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
          onChange={(event) =>
            setDetails((value) => ({ ...value, noRegisterEntry: event.target.checked }))
          }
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
          onChange={(event) =>
            setDetails((value) => ({ ...value, ownershipStructureNotes: event.target.value }))
          }
          disabled={disabled || pending}
          placeholder="Register-/Transparenzregister-Abgleich, Beteiligungskette, fiktiv wirtschaftlich Berechtigter …"
        />
      </div>

      {!disabled && state?.error && <div className="alert-error-sm">{state.error}</div>}
      {!disabled && (
        <DiscardedInputNotice
          occasion={discarded}
          entries={discardedEntries(LEGAL_DETAILS_LABELS, discarded, details, legalDetailText)}
          onDismiss={dismissDiscarded}
        />
      )}
      {!disabled && savedMessage && !replaced && (
        <SavedMessageLine shown className="alert-success-sm">
          {savedMessage}
        </SavedMessageLine>
      )}

      {!disabled && (
        <button type="submit" className="btn-primary text-sm" disabled={pending}>
          {pending ? 'Speichert…' : 'Rechtsträger-Angaben speichern'}
        </button>
      )}
    </form>
  );
}
