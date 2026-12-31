import type { SavedGwgPersonGeneral } from './owner-actions';
import { formatBirthDate } from '@/server/gwg/identity-subject';
import { hiddenChanges, type RecordDraft, type RecordRules } from './record-draft';

type PersonGeneralField = keyof SavedGwgPersonGeneral;

export const PERSON_GENERAL_RULES: RecordRules<SavedGwgPersonGeneral> = {
  onForeignChange: 'keep',
};

const PERSON_GENERAL_LABELS: Record<PersonGeneralField, string> = {
  fullName: 'Name',
  birthDate: 'Geburtsdatum',
  birthPlace: 'Geburtsort',
  residence: 'Wohnsitz',
  nationality: 'Staatsangehörigkeit',
  isPep: 'PEP-Status',
};
const PERSON_GENERAL_FIELDS = Object.keys(PERSON_GENERAL_LABELS) as PersonGeneralField[];

/** Angaben zum PEP-Status, wie sie überall in den allgemeinen Angaben stehen. */
export function pepStatusLabel(isPep: SavedGwgPersonGeneral['isPep']): string {
  if (isPep === null) return 'Nicht erfasst';
  return isPep ? 'PEP / enges Familienmitglied' : 'Keine PEP';
}

function shownValue(value: SavedGwgPersonGeneral, field: PersonGeneralField): string {
  if (field === 'isPep') return pepStatusLabel(value.isPep);
  if (field === 'birthDate') return formatBirthDate(value.birthDate) ?? 'Nicht erfasst';
  return value[field] || 'Nicht erfasst';
}

const REBASED_AFTER_CONFLICT =
  'Der aktuelle Stand wurde automatisch eingearbeitet. Ihre Änderungen sind erhalten – bitte kurz prüfen und erneut speichern.';
const REBASED_WHILE_OPEN =
  'Der gespeicherte Stand hat sich geändert und wurde eingearbeitet. Ihre Eingaben sind erhalten – bitte vor dem Speichern prüfen.';

/**
 * Hinweis auf fremde Änderungen im offenen Formular. Der gespeicherte Stand muss zu sehen
 * sein, denn gegen ihn wird auch der Ausweis bestätigt (GWG-IDENTIFICATION-EVIDENCE-001):
 * Wo eine eigene Eingabe steht, nennt ihn der Hinweis. Er entsteht bei jedem Rendern neu und
 * kann deshalb keinen überholten Wert nennen.
 */
export function personGeneralNotice(draft: RecordDraft<SavedGwgPersonGeneral>): string | null {
  const { conflict, stored } = draft;
  if (conflict?.kind !== 'kept') return null;
  const rebased = conflict.cause === 'rejection' ? REBASED_AFTER_CONFLICT : REBASED_WHILE_OPEN;
  const behind = hiddenChanges(draft);
  const hidden = PERSON_GENERAL_FIELDS.filter((field) => behind.includes(field)).map(
    (field) => `${PERSON_GENERAL_LABELS[field]}: ${shownValue(stored, field)}`,
  );
  if (hidden.length === 0) return conflict.cause && rebased;
  return `${rebased} Gespeichert ist abweichend davon: ${hidden.join('; ')}.`;
}
