'use client';

import { useState, useTransition, type Dispatch, type SetStateAction } from 'react';
import { submitOnboardingAction } from './actions';
import {
  consentForNewDeclaration,
  missingRequiredConsentOptions,
  type ConsentSelections,
  type ResolvedConsentOption,
} from '@/server/privacy/consent';
import type { LoadedInviteDraft } from '@/server/gwg-onboarding/service';
import type { LoadedOnboardingDraft } from '@/server/gwg-onboarding/draft';
import { fullIdentityViewport } from '@/lib/gwg/identity-viewport';
import {
  onboardingLegalEntityStepError,
  onboardingMasterStepError,
  onboardingPersonIssueText,
  onboardingPersonIssues,
} from '@/server/gwg-onboarding/wizard-validation';
import {
  DocumentsStep,
  MasterDataStep,
  ONBOARDING_STEPS,
  OnboardingSubmitted,
  OwnersStep,
  emptyOwner,
  emptyRepresentative,
  PrivacyStep,
  SubmitStep,
  WizardNavigation,
  WizardStepper,
  withoutMissingPassport,
  type BeneficialOwner,
  type EntityEvidenceDocument,
  type EntityEvidenceType,
  type OnboardingClientKind,
  type OpenPerson,
  type Representative,
} from './wizard-steps';
import { useLeaveWarning } from './wizard-shared';
import { discardOnboardingFile, uploadOnboardingFile, useRunningUploads } from './wizard-uploads';
import {
  ContinueOnPhone,
  DRAFT_UNCONFIRMED,
  DraftStatus,
  buildDraftPayload,
  initialWizardState,
  useDraftSync,
} from './draft-sync';
import { callAction } from '@/lib/call-action';

type IdentityUploadSubject = BeneficialOwner | Representative;

interface ClientShape {
  id: string;
  name: string;
  kind: OnboardingClientKind;
  street: string | null;
  postalCode: string | null;
  city: string | null;
  countryIso: string | null;
}

export function OnboardingWizard({
  token,
  inviteName,
  client,
  initialDraft,
  savedDraft,
  noticeBody,
  noticeVersion,
  consentOptions,
  consentDisplayRevision,
}: {
  token: string;
  inviteName: string;
  client: ClientShape;
  initialDraft: LoadedInviteDraft | null;
  /** Zwischenstand dieser Einladung (GWG-SELF-ONBOARDING-001). */
  savedDraft?: LoadedOnboardingDraft | null;
  /** Gerenderte Datenschutzhinweise (Teil A) — kanzleispezifisch. */
  noticeBody: string;
  noticeVersion: number;
  consentOptions: ResolvedConsentOption[];
  /** SHA-256-Bindung an exakt den gerenderten Hinweis und Optionskatalog. */
  consentDisplayRevision: string;
}) {
  // Gespeicherter Zwischenstand (anderes Gerät, Neuladen) vor dem Prüfentwurf.
  const [initial] = useState(() =>
    initialWizardState({ savedDraft, initialDraft, client, inviteName }),
  );
  const [step, setStep] = useState(initial.step);
  // Weitester geprüfter Schritt: bleibt in der Fortschrittsleiste erledigt.
  const [reached, setReached] = useState(initial.reached);
  // Nach dem ersten Weiter im Personenschritt: offene Angaben laufend anzeigen.
  const [personCheck, setPersonCheck] = useState(false);

  // Datenschutz-Einwilligungen (Teil B) + Bestätigung + Unterschrift.
  const [consent, setConsent] = useState<ConsentSelections>(() => consentForNewDeclaration());
  const [noticeAck, setNoticeAck] = useState(false);
  const [signedByName, setSignedByName] = useState(inviteName);

  // Stammdaten
  const [companyName, setCompanyName] = useState(initial.master.companyName);
  const [street, setStreet] = useState(initial.master.street);
  const [postalCode, setPostalCode] = useState(initial.master.postalCode);
  const [city, setCity] = useState(initial.master.city);
  const [countryIso, setCountryIso] = useState(initial.master.countryIso);

  // Wirtschaftlich Berechtigte
  const [owners, setOwners] = useState<BeneficialOwner[]>(initial.owners);
  // Personenschritt: Übersicht oder Bearbeitung genau einer Person.
  const [openPerson, setOpenPerson] = useState<OpenPerson | null>(null);
  // Person aus der Zusammenfassung ergänzt: „Weiter“ führt direkt dorthin zurück.
  const [returnToSummary, setReturnToSummary] = useState(false);
  const [representatives, setRepresentatives] = useState<Representative[]>(initial.representatives);

  // Sonstige Dokumente
  const [extraDocs, setExtraDocs] = useState<EntityEvidenceDocument[]>(initial.extraDocs);
  const [extraType, setExtraType] = useState<EntityEvidenceType>(
    client.kind === 'NATPERS' ? 'SONSTIGES' : 'GESELLSCHAFTSVERTRAG',
  );
  const [noRegisterEntry, setNoRegisterEntry] = useState<boolean | null>(initial.noRegisterEntry);
  const [extraUploadError, setExtraUploadError] = useState<string | null>(null);
  const [discardingDocumentIds, setDiscardingDocumentIds] = useState<ReadonlySet<string>>(
    () => new Set(),
  );

  const identityUploads = useRunningUploads();
  // Ausweis-Upload-Fehler je Owner+Seite (Key: `${ownerId}:${side}`).
  const [idUploadErrors, setIdUploadErrors] = useState<Record<string, string | null>>({});
  function setIdError(ownerId: string, side: 'front' | 'back', msg: string | null) {
    setIdUploadErrors((s) => ({ ...s, [`${ownerId}:${side}`]: msg }));
  }

  // Submit-State
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [stepError, setStepError] = useState<string | null>(null);
  const [submitted, setSubmitted] = useState(false);
  const [isPending, start] = useTransition();
  const draftSync = useDraftSync({
    token,
    savedDraft,
    // Während des Übermittelns ruht das Speichern, damit die gesendete Revision gilt.
    active: !submitted && !isPending,
    payload: buildDraftPayload({
      step,
      reached,
      master: { companyName, street, postalCode, city, countryIso },
      owners,
      representatives,
      extraDocs,
      noRegisterEntry,
    }),
  });
  // Gespeichertes bleibt erhalten; die Datenschutz-Erklärung wird nie gespeichert.
  useLeaveWarning(!submitted && (draftSync.unsaved || noticeAck));

  /** Eine auf anderem Weg belegte Seite (z. B. aus derselben PDF) nimmt keinen Upload mehr an. */
  function cancelFilledSides(id: string | undefined, patch: Partial<IdentityUploadSubject>) {
    if (!id) return;
    if (patch.idFront) identityUploads.cancel(id, ['front']);
    if (patch.idBack) identityUploads.cancel(id, ['back']);
  }
  function patchOwner(i: number, patch: Partial<BeneficialOwner>) {
    cancelFilledSides(owners[i]?.id, patch);
    setOwners((s) => s.map((o, idx) => (idx === i ? { ...o, ...patch } : o)));
  }
  function addOwner() {
    const owner = emptyOwner('');
    setOwners((s) => [...s, owner]);
    setOpenPerson({ role: 'owner', id: owner.id });
  }

  async function discardDocuments(documentIds: Array<string | undefined>): Promise<string | null> {
    for (const documentId of new Set(documentIds.filter((id): id is string => Boolean(id)))) {
      setDiscardingDocumentIds((current) => new Set(current).add(documentId));
      const result = await discardOnboardingFile(token, documentId);
      setDiscardingDocumentIds((current) => {
        const next = new Set(current);
        next.delete(documentId);
        return next;
      });
      if (!result.ok) return result.error;
    }
    return null;
  }

  async function removeOwner(i: number) {
    const owner = owners[i];
    if (!owner) return;
    setStepError(null);
    identityUploads.cancel(owner.id);
    const discardError = await discardDocuments([
      owner.idFront?.documentId,
      owner.idBack?.documentId,
    ]);
    if (discardError) {
      setStepError(discardError);
      return;
    }
    setOwners((current) => current.filter((entry) => entry.id !== owner.id));
    setRepresentatives((entries) =>
      entries.map((entry) =>
        entry.linkedOwnerId === owner.id ? { ...entry, linkedOwnerId: undefined } : entry,
      ),
    );
  }

  async function patchRepresentative(i: number, patch: Partial<Representative>) {
    const representative = representatives[i];
    if (!representative) return;
    if (typeof patch.linkedOwnerId === 'string') identityUploads.cancel(representative.id);
    else cancelFilledSides(representative.id, patch);
    if (
      typeof patch.linkedOwnerId === 'string' &&
      (representative.idFront || representative.idBack)
    ) {
      setStepError(null);
      const discardError = await discardDocuments([
        representative.idFront?.documentId,
        representative.idBack?.documentId,
      ]);
      if (discardError) {
        setStepError(discardError);
        return;
      }
      patch = { ...patch, idFront: null, idBack: null };
    }
    setRepresentatives((current) =>
      current.map((representative, index) =>
        index === i ? withoutMissingPassport({ ...representative, ...patch }) : representative,
      ),
    );
  }
  function addRepresentative() {
    const representative = emptyRepresentative('');
    setRepresentatives((current) => [...current, representative]);
    setOpenPerson({ role: 'representative', id: representative.id });
  }
  async function removeRepresentative(i: number) {
    const representative = representatives[i];
    if (!representative) return;
    setStepError(null);
    identityUploads.cancel(representative.id);
    const discardError = await discardDocuments([
      representative.idFront?.documentId,
      representative.idBack?.documentId,
    ]);
    if (discardError) {
      setStepError(discardError);
      return;
    }
    setRepresentatives((current) => current.filter((entry) => entry.id !== representative.id));
  }

  async function handleIdentityUpload<T extends IdentityUploadSubject>(
    subjectId: string,
    side: 'front' | 'back',
    file: File,
    personName: string,
    setSubjects: Dispatch<SetStateAction<T[]>>,
  ) {
    const ticket = identityUploads.begin(subjectId, side);
    if (!ticket) return;
    setIdError(subjectId, side, null);
    const result = await uploadOnboardingFile(token, file, 'ID_DOCUMENT', personName);
    if (!identityUploads.finish(subjectId, side, ticket)) {
      const discardError = result.ok ? await discardDocuments([result.documentId]) : null;
      if (discardError) setStepError(discardError);
      return;
    }
    if (!result.ok) {
      setIdError(subjectId, side, result.error);
      return;
    }
    if (!result.versionId) {
      setIdError(
        subjectId,
        side,
        'Die Quellversion konnte nicht gebunden werden. Bitte die Datei erneut hochladen.',
      );
      return;
    }
    // Manual entry needs no OCR/canvas: bind the untouched original immediately.
    const viewport = fullIdentityViewport(result.versionId, side);
    setSubjects((current) =>
      current.map((subject) =>
        subject.id === subjectId
          ? ({
              ...subject,
              [side === 'front' ? 'idFront' : 'idBack']: {
                documentId: result.documentId,
                fileName: file.name,
                localFile: file,
                versionId: result.versionId,
                viewport,
              },
            } as T)
          : subject,
      ),
    );
  }

  async function handleIdentityRemove<T extends IdentityUploadSubject>(
    subjectId: string,
    side: 'front' | 'back',
    documentId: string,
    setSubjects: Dispatch<SetStateAction<T[]>>,
  ) {
    setIdError(subjectId, side, null);
    const person = [...owners, ...representatives].find((entry) => entry.id === subjectId);
    const otherSide = side === 'front' ? person?.idBack : person?.idFront;
    const discardError =
      otherSide?.documentId === documentId ? null : await discardDocuments([documentId]);
    if (discardError) {
      setIdError(subjectId, side, discardError);
      return;
    }
    // Mit der letzten Seite des Reisepasses beginnt der neue Ausweis von vorn.
    if (person?.idType === 'REISEPASS' && !otherSide) identityUploads.cancel(subjectId);
    setSubjects((current) =>
      current.map((subject) =>
        subject.id === subjectId
          ? withoutMissingPassport({
              ...subject,
              [side === 'front' ? 'idFront' : 'idBack']: null,
            } as T)
          : subject,
      ),
    );
  }

  async function handleExtraUpload(file: File, type: EntityEvidenceType) {
    setExtraUploadError(null);
    const result = await uploadOnboardingFile(token, file, 'EXTRA');
    if (!result.ok) {
      setExtraUploadError(result.error);
      return;
    }
    setExtraDocs((documents) => [
      ...documents,
      { documentId: result.documentId, fileName: file.name, type },
    ]);
  }

  async function handleExtraRemove(documentId: string) {
    setExtraUploadError(null);
    const discardError = await discardDocuments([documentId]);
    if (discardError) {
      setExtraUploadError(discardError);
      return;
    }
    setExtraDocs((documents) => documents.filter((document) => document.documentId !== documentId));
  }

  function validateStep(): string | null {
    if (step === 0) {
      const master = { companyName, street, postalCode, city, countryIso };
      const masterError = onboardingMasterStepError(master);
      if (masterError) return masterError;
    }
    if (step === 1) {
      const issues = onboardingPersonIssues(client.kind, owners, representatives);
      if (issues.persons.length || issues.general) {
        setPersonCheck(true);
        return issues.general ?? 'Bei einigen Personen fehlen noch Angaben – siehe Liste oben.';
      }
    }
    if (ONBOARDING_STEPS[step]?.key === 'documents' && client.kind !== 'NATPERS') {
      const legalEntityError = onboardingLegalEntityStepError({
        clientKind: client.kind,
        noRegisterEntry,
        evidenceTypes: extraDocs.map((document) => document.type),
      });
      if (legalEntityError) return legalEntityError;
    }
    if (ONBOARDING_STEPS[step]?.key === 'privacy') {
      if (!noticeAck)
        return 'Bitte bestätigen Sie, dass Sie die Datenschutzhinweise zur Kenntnis genommen haben.';
      if (!signedByName.trim()) return 'Bitte geben Sie den Namen der erklärenden Person an.';
      const missingRequired = missingRequiredConsentOptions(consent, consentOptions);
      if (missingRequired.length > 0) {
        return `Bitte bestätigen Sie die folgenden Pflichtoptionen: ${missingRequired
          .map((option) => option.label)
          .join(', ')}.`;
      }
    }
    return null;
  }

  function next() {
    const err = validateStep();
    if (err) {
      setStepError(err);
      return;
    }
    setStepError(null);
    const target = returnToSummary ? ONBOARDING_STEPS.length - 1 : step + 1;
    setStep(target);
    setReached((current) => Math.max(current, target));
    setReturnToSummary(false);
  }
  function prev() {
    setStepError(null);
    setReturnToSummary(false);
    setStep((s) => Math.max(0, s - 1));
  }

  function submit() {
    setSubmitError(null);
    const err =
      validateStep() ??
      onboardingPersonIssueText(onboardingPersonIssues(client.kind, owners, representatives));
    if (err) {
      setSubmitError(err);
      return;
    }
    start(async () => {
      const draft = await draftSync
        .settle()
        .catch(() => ({ ok: false, reason: 'unconfirmed' }) as const);
      if (!draft.ok) {
        // Einen Konflikt meldet die Statuszeile mit „Neu laden“.
        if (draft.reason === 'unconfirmed') setSubmitError(DRAFT_UNCONFIRMED);
        return;
      }
      const r = await callAction(() =>
        submitOnboardingAction({
          token,
          draftRevision: draft.revision,
          master: { companyName, street, postalCode, city, countryIso },
          legalEntity: client.kind === 'NATPERS' ? null : { noRegisterEntry: noRegisterEntry! },
          owners: owners.map((o) => ({
            localId: o.id,
            fullName: o.fullName,
            birthDate: o.birthDate,
            birthPlace: o.birthPlace,
            nationality: o.nationality,
            street: o.street,
            postalCode: o.postalCode,
            city: o.city,
            countryIso: o.countryIso,
            sharePercent: o.sharePercent,
            isPep: o.isPep!,
            idType: o.idType,
            idNumber: o.idNumber,
            idIssuedBy: o.idIssuedBy,
            idIssueDate: o.idIssueDate,
            idExpiryDate: o.idExpiryDate,
            idFrontDocumentId: o.idFront!.documentId,
            idBackDocumentId: o.idBack!.documentId,
            idFrontViewport: o.idFront!.viewport!,
            idBackViewport: o.idBack!.viewport!,
            identityAssistedFields: o.identityApplied ?? [],
          })),
          representatives: representatives.map((representative) => ({
            localId: representative.id,
            fullName: representative.linkedOwnerId
              ? (owners.find((owner) => owner.id === representative.linkedOwnerId)?.fullName ?? '')
              : representative.fullName,
            linkedOwnerLocalId: representative.linkedOwnerId ?? null,
            idType: representative.idType,
            idNumber: representative.idNumber,
            idIssuedBy: representative.idIssuedBy,
            idIssueDate: representative.idIssueDate,
            idExpiryDate: representative.idExpiryDate,
            idFrontDocumentId: representative.idFront?.documentId ?? null,
            idBackDocumentId: representative.idBack?.documentId ?? null,
            idFrontViewport: representative.idFront?.viewport,
            idBackViewport: representative.idBack?.viewport,
            identityAssistedFields: representative.identityApplied ?? [],
          })),
          extraDocuments: extraDocs.map((document) => ({
            documentId: document.documentId,
            type: document.type,
          })),
          consent: {
            noticeAcknowledged: true as const,
            signedByName,
            selections: consent,
            displayRevision: consentDisplayRevision,
          },
        }),
      );
      if (!r.ok) {
        if ('conflict' in r && r.conflict) draftSync.markConflict();
        else setSubmitError(r.error ?? 'Übermittlung fehlgeschlagen.');
        return;
      }
      setSubmitted(true);
    });
  }

  if (submitted) return <OnboardingSubmitted />;
  // Während eine Person bearbeitet wird, führt nur deren Bearbeitung.
  const editingPerson = step === 1 && openPerson !== null;

  return (
    <div>
      <WizardStepper step={step} reached={reached} />
      <div className="-mt-2 mb-6 flex flex-wrap items-center justify-between gap-3">
        <DraftStatus
          status={draftSync.status}
          savedAt={draftSync.savedAt}
          problems={draftSync.problems}
        />
        <ContinueOnPhone />
      </div>

      {step === 0 && (
        <MasterDataStep
          companyName={companyName}
          street={street}
          postalCode={postalCode}
          city={city}
          countryIso={countryIso}
          onCompanyNameChange={setCompanyName}
          onStreetChange={setStreet}
          onPostalCodeChange={setPostalCode}
          onCityChange={setCity}
          onCountryIsoChange={setCountryIso}
        />
      )}

      {step === 1 && (
        <OwnersStep
          token={token}
          clientKind={client.kind}
          owners={owners}
          representatives={representatives}
          openPerson={openPerson}
          issues={personCheck ? onboardingPersonIssues(client.kind, owners, representatives) : null}
          onOpenPerson={setOpenPerson}
          idUploadErrors={idUploadErrors}
          runningUploads={identityUploads.running}
          discardingDocumentIds={discardingDocumentIds}
          onPatchOwner={patchOwner}
          onRemoveOwner={removeOwner}
          onAddOwner={addOwner}
          onOwnerUpload={(ownerId, side, file) => {
            const personName = owners.find((owner) => owner.id === ownerId)?.fullName ?? '';
            void handleIdentityUpload(ownerId, side, file, personName, setOwners);
          }}
          onOwnerUploadRemove={(ownerId, side, documentId) => {
            void handleIdentityRemove(ownerId, side, documentId, setOwners);
          }}
          onPatchRepresentative={patchRepresentative}
          onRemoveRepresentative={removeRepresentative}
          onAddRepresentative={addRepresentative}
          onRepresentativeUpload={(representativeId, side, file) => {
            const representative = representatives.find((entry) => entry.id === representativeId);
            const personName = representative?.linkedOwnerId
              ? (owners.find((owner) => owner.id === representative.linkedOwnerId)?.fullName ?? '')
              : (representative?.fullName ?? '');
            void handleIdentityUpload(representativeId, side, file, personName, setRepresentatives);
          }}
          onRepresentativeUploadRemove={(representativeId, side, documentId) => {
            void handleIdentityRemove(representativeId, side, documentId, setRepresentatives);
          }}
        />
      )}

      {step === 2 && (
        <DocumentsStep
          clientKind={client.kind}
          noRegisterEntry={noRegisterEntry}
          extraType={extraType}
          extraDocs={extraDocs}
          extraUploadError={extraUploadError}
          discardingDocumentIds={discardingDocumentIds}
          onRegisterStatusChange={setNoRegisterEntry}
          onExtraTypeChange={setExtraType}
          onUpload={(file, type) => {
            void handleExtraUpload(file, type);
          }}
          onRemove={(documentId) => void handleExtraRemove(documentId)}
        />
      )}

      {step === 3 && (
        <PrivacyStep
          noticeVersion={noticeVersion}
          noticeBody={noticeBody}
          consent={consent}
          consentOptions={consentOptions}
          noticeAck={noticeAck}
          signedByName={signedByName}
          onConsentChange={setConsent}
          onNoticeAckChange={setNoticeAck}
          onSignedByNameChange={setSignedByName}
        />
      )}

      {step === 4 && (
        <SubmitStep
          companyName={companyName}
          street={street}
          postalCode={postalCode}
          city={city}
          countryIso={countryIso}
          clientKind={client.kind}
          owners={owners}
          representatives={representatives}
          noRegisterEntry={noRegisterEntry}
          extraDocs={extraDocs}
          submitError={submitError}
          isPending={isPending}
          outdated={draftSync.status === 'conflict'}
          onSubmit={submit}
          onAddPerson={(role) => {
            setStep(ONBOARDING_STEPS.findIndex((entry) => entry.key === 'owners'));
            setReturnToSummary(true);
            if (role === 'owner') addOwner();
            else addRepresentative();
          }}
        />
      )}

      {stepError && !editingPerson && <div className="alert-error-sm mt-6">{stepError}</div>}
      {!editingPerson && (
        <WizardNavigation
          step={step}
          onPrevious={prev}
          onNext={next}
          nextLabel={returnToSummary ? 'Weiter zur Zusammenfassung' : undefined}
        />
      )}
    </div>
  );
}
