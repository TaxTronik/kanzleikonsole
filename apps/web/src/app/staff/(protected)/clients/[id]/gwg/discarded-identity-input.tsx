'use client';

import { GWG_ID_DOCUMENT_TYPE_LABELS } from '@taxtronik/gwg/id-document-labels';
import type { IdentitySubjectOption } from '@/server/gwg/identity-subject';
import { fmtIsoDate } from '@/lib/fmt';
import { discardedEntries } from './discarded-input';
import { DiscardedInputNotice } from './discarded-input-notice';
import {
  isChosenPerson,
  lostIdentityInput,
  type IdentityReviewInput,
  type IdentityReviewState,
} from './identity-review-state';
import { shownRecord } from './record-draft';
import { useEndedIdentityInputs, useGwgIdentitySubjects } from './identity-subjects-context';

const IDENTITY_INPUT_LABELS: Record<keyof IdentityReviewInput, string> = {
  type: 'Ausweistyp',
  person: 'Identifizierte Person',
  number: 'Ausweisnummer',
  issueDate: 'Ausgestellt am',
  expiryDate: 'Gültig bis',
  issuedBy: 'Ausstellende Behörde',
};

function identityInputText(
  value: IdentityReviewInput[keyof IdentityReviewInput],
  field: keyof IdentityReviewInput,
): string {
  if (typeof value !== 'string') return value.text;
  if (field === 'type') return GWG_ID_DOCUMENT_TYPE_LABELS[value as IdentityReviewInput['type']];
  return field === 'issueDate' || field === 'expiryDate' ? fmtIsoDate(value) : value;
}

/** Ersetzte Eingaben dieser Karte; sie stehen auch da, wenn das Formular zu ist. */
export function DiscardedIdentityInput({
  documentSetId,
  review,
  selected,
}: {
  documentSetId: string;
  review: IdentityReviewState;
  selected: IdentitySubjectOption | undefined;
}) {
  const { dismissDiscardedInput } = useGwgIdentitySubjects();
  const discarded = lostIdentityInput(review);
  const { person } = discarded;
  const shown = {
    ...shownRecord(review.draft),
    person: person && isChosenPerson(person, selected) ? person : undefined,
  };
  return (
    <DiscardedInputNotice
      occasion={review.draft.conflict}
      entries={discardedEntries(IDENTITY_INPUT_LABELS, discarded, shown, identityInputText)}
      onDismiss={() => dismissDiscardedInput(documentSetId)}
    />
  );
}

/**
 * Ungespeicherte Eingaben an Ausweisen, die nicht mehr aktuell sind. Ihre Karte gibt es nicht
 * mehr, oft auch die Person nicht; deshalb stehen sie über allen Personen. Eine
 * abgeschlossene Prüfung zeigt nur Gespeichertes.
 */
export function EndedIdentityInputs({ disabled }: { disabled: boolean }) {
  const { dismissEndedInput } = useGwgIdentitySubjects();
  const ended = useEndedIdentityInputs();
  if (disabled) return null;
  return ended.map(({ documentSetId, ownerName, input }) => (
    <DiscardedInputNotice
      key={documentSetId}
      occasion={documentSetId}
      intro={`Der Ausweis von „${ownerName}“ ist nicht mehr aktuell (ersetzt oder gelöst). Ihre ungespeicherten Eingaben dazu sind entfallen:`}
      entries={discardedEntries(IDENTITY_INPUT_LABELS, input, {}, identityInputText)}
      onDismiss={() => dismissEndedInput(documentSetId)}
    />
  ));
}
