// Die Projekte im Kundenformular (TX1-PRJ-001, TX1-PRJ-002): Zeilen der Liste,
// Prüfung vor dem Speichern und was davon an den Fachkern geht.

import type { CustomerInput } from '@taxone/core';
import {
  MAX_BUDGET_HOURS,
  fmtQuantity,
  parseHours,
  parseQuantity,
  type Customer,
} from '@taxone/core/client';

/** Eine Zeile der Projektliste; `key` hält die Zeile beim Tippen fest. */
export interface ProjectRow {
  key: string;
  id?: string;
  label: string;
  reference: string;
  archived: boolean;
  /** Bewilligte Stunden als Text, wie getippt; leer heißt kein Kontingent. */
  budget: string;
}

/**
 * Eine getippte Stundenzahl über dem Höchstwert, etwa „150.000" oder „200000 Std.".
 * `parseHours` nimmt sie nicht an; die Meldung soll dann die Grenze nennen statt
 * um eine Zahl zu bitten. Gelesen wird dafür nur, was nach Ziffern aussieht.
 */
function overHourLimit(text: string): boolean {
  const hours = parseQuantity(text.replace(/[^\d.,]/g, ''));
  return hours !== null && hours > MAX_BUDGET_HOURS;
}

export function projectRows(customer?: Customer | null): ProjectRow[] {
  return (customer?.projects ?? []).map((project) => ({
    key: project.id,
    id: project.id,
    label: project.label,
    reference: project.reference ?? '',
    archived: project.archived ?? false,
    budget: project.budgetHours ? String(project.budgetHours).replace('.', ',') : '',
  }));
}

/** Was an einer Zeile fehlt, mit dem Feld, an dem es sich beheben lässt. */
export interface ProjectIssue {
  key: string;
  field: 'label' | 'budget';
  message: string;
}

type ProjectsRead =
  | { issue: ProjectIssue }
  | { issue: null; projects: NonNullable<CustomerInput['projects']> };

/**
 * Prüft die Zeilen und gibt die ganze Liste für das Speichern zurück. Nur eine neue Zeile, in
 * der nichts steht, fällt weg. Ein gespeichertes Projekt ohne Bezeichnung wird gemeldet: Ließe
 * das Formular es weg, wäre es beim Kunden gelöscht. Was sich bei den bewilligten Stunden nicht
 * lesen lässt („40", „40 Std.", „12,5 h" gehen), wird nicht still zu „kein Kontingent".
 */
export function readProjects(rows: readonly ProjectRow[]): ProjectsRead {
  const projects: NonNullable<CustomerInput['projects']> = [];
  for (const [index, { key, id, label, reference, archived, budget }] of rows.entries()) {
    const text = budget.trim();
    if (!id && !label.trim() && !reference.trim() && !text) continue;
    const issue = (field: ProjectIssue['field'], message: string): ProjectsRead => ({
      issue: { key, field, message: `Projekt ${index + 1}: ${message}` },
    });
    if (!label.trim()) {
      return issue(
        'label',
        id
          ? 'Bitte die Bezeichnung wieder eingeben. Brauchen Sie das Projekt nicht mehr, schalten Sie danach „Abgeschlossen" ein.'
          : 'Bitte eine Bezeichnung eingeben.',
      );
    }
    const hours = text ? parseHours(text) : null;
    if (text && hours === null) {
      return issue(
        'budget',
        overHourLimit(text)
          ? `Bitte die bewilligten Stunden prüfen, höchstens ${fmtQuantity(MAX_BUDGET_HOURS)}.`
          : 'Bitte die bewilligten Stunden als Zahl eingeben, zum Beispiel 40.',
      );
    }
    projects.push({
      ...(id ? { id } : {}),
      label,
      reference,
      archived,
      ...(hours !== null ? { budgetHours: hours } : {}),
    });
  }
  return { issue: null, projects };
}
