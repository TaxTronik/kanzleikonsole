// =============================================================================
// Priorität einer Wiedervorlage — Labels, Badge-Klassen, Rangfolge.
//
// Bewusst zod- und serverfrei (Client-Bundle): dieselbe Skala wie bei
// Anforderungen, damit Übersicht und Mandantenseite gleich aussehen. Sortiert
// wird in der Datenbank nach der Reihenfolge des Enums (server/reminders/queries.ts).
// =============================================================================

import { PRIORITY_LABELS } from '@/lib/domain-labels';

export const REMINDER_PRIORITIES = ['LOW', 'NORMAL', 'HIGH', 'URGENT'] as const;

export type ReminderPriority = (typeof REMINDER_PRIORITIES)[number];

/** Dieselbe Skala wie Anforderungen (R-14: eine Label-Quelle). */
export const PRIORITY_LABEL: Readonly<Record<ReminderPriority, string>> = PRIORITY_LABELS;

/** Badge-Klasse; NORMAL bleibt bewusst unmarkiert (sonst rauscht die Liste). */
export const PRIORITY_BADGE: Record<ReminderPriority, string | null> = {
  LOW: 'badge-gray',
  NORMAL: null,
  HIGH: 'badge-yellow',
  URGENT: 'badge-red',
};
