// Fachkatalog: BWA-PROJECTION-001. Planbeträge bleiben in Assistent und Editor der
// eingegebene Text. Leer zählt 0. Unlesbares ist NaN: Die Vorschau zeigt „—“, und
// `unlesbarePlanbetraege` hält das Speichern auf, statt 0 zu übernehmen.

import { vorschaubetrag } from '@/lib/betrag';
import { BWA_PLAN_AXES, PLAN_AXIS_LABELS, type PlanAxis } from '@/lib/bwa-plan';

/** Meldung mit den betroffenen Achsen; `null`, wenn alle Beträge lesbar sind. */
export function unlesbarePlanbetraege(lines: Record<PlanAxis, { amount: string }>): string | null {
  const achsen = BWA_PLAN_AXES.filter((a) => Number.isNaN(vorschaubetrag(lines[a].amount)));
  if (achsen.length === 0) return null;
  const namen = achsen.map((a) => PLAN_AXIS_LABELS[a]).join(', ');
  return `Bitte Beträge im Format 1.234,56 angeben: ${namen}.`;
}
