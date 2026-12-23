import { IDENTITY_FIELD_LABELS, type IdentityField } from '@/lib/gwg/identity-ocr';

/**
 * GWG-OCR-ASSIST-001: Welche Angaben der Mandant bei der Online-Einreichung aus
 * der lokalen Ausweishilfe übernommen hat. Herkunftsangabe zum Stand der
 * Einreichung, kein Prüfnachweis.
 */
export function IdentityAssistedNote({ fields }: { fields: readonly string[] }) {
  const labels = [...new Set(fields)].map(
    (field) => IDENTITY_FIELD_LABELS[field as IdentityField] ?? field,
  );
  if (!labels.length) return null;
  return (
    <p className="rounded-md border border-default bg-surface-raised px-3 py-2 text-xs text-secondary">
      <span className="font-medium text-primary">Aus dem Ausweis übernommen: </span>
      {labels.join(', ')}. Der Mandant hat diese Angaben bei der Online-Einreichung aus der lokalen
      Ausweishilfe angehakt; das ist keine Prüfung – bitte am Ausweis abgleichen.
    </p>
  );
}
