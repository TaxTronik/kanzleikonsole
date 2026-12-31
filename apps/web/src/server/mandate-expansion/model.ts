import { createHash } from 'node:crypto';
import { z } from 'zod';
import { berlinYmd } from '@/lib/fmt';

export const StructureSchema = z
  .object({
    clientId: z.string().uuid(),
    expectedRevision: z.number().int().min(0),
    note: z.string().trim().max(3000),
    nodes: z
      .array(
        z
          .object({
            key: z.string().uuid(),
            kind: z.enum(['CLIENT', 'PERSON', 'ORGANIZATION']),
            label: z.string().trim().min(1).max(160),
            linkedClientId: z.string().uuid().nullable(),
            x: z.number().min(0).max(900),
            y: z.number().min(0).max(500),
          })
          .strict(),
      )
      .min(1)
      .max(30),
    edges: z
      .array(
        z
          .object({
            from: z.string().uuid(),
            to: z.string().uuid(),
            kind: z.enum(['CAPITAL', 'VOTING', 'CONTROL']),
            percentage: z.number().min(0).max(100).nullable(),
            note: z.string().trim().max(500),
          })
          .strict(),
      )
      .max(90),
  })
  .strict()
  .superRefine((data, ctx) => {
    const ids = new Set(data.nodes.map((n) => n.key));
    if (ids.size !== data.nodes.length)
      ctx.addIssue({ code: 'custom', message: 'Knotenkennungen müssen eindeutig sein.' });
    const linked = data.nodes.flatMap((n) => (n.linkedClientId ? [n.linkedClientId] : []));
    if (new Set(linked).size !== linked.length)
      ctx.addIssue({
        code: 'custom',
        message: 'Ein Mandant darf je Struktur nur einmal verknüpft sein.',
      });
    if (!linked.includes(data.clientId))
      ctx.addIssue({ code: 'custom', message: 'Der Ausgangsmandant muss Teil der Struktur sein.' });
    for (const node of data.nodes)
      if ((node.kind === 'CLIENT') !== Boolean(node.linkedClientId))
        ctx.addIssue({
          code: 'custom',
          message: 'Mandantenknoten benötigen eine ausdrückliche Mandantenreferenz.',
        });
    const pairs = new Set<string>();
    for (const edge of data.edges) {
      const pair = `${edge.from}:${edge.to}:${edge.kind}`;
      if (edge.from === edge.to || !ids.has(edge.from) || !ids.has(edge.to) || pairs.has(pair))
        ctx.addIssue({
          code: 'custom',
          message:
            'Verbindung benötigt zwei verschiedene vorhandene Knoten und darf nicht doppelt sein.',
        });
      pairs.add(pair);
    }
  });
export type StructureInput = z.infer<typeof StructureSchema>;
export function contentHash(value: unknown): string {
  return createHash('sha256').update(JSON.stringify(value)).digest('hex');
}
export function structureHash(input: StructureInput): string {
  return contentHash({
    clientId: input.clientId,
    note: input.note,
    nodes: [...input.nodes].sort((a, b) => a.key.localeCompare(b.key)),
    edges: [...input.edges].sort((a, b) =>
      `${a.from}:${a.to}:${a.kind}`.localeCompare(`${b.from}:${b.to}:${b.kind}`),
    ),
  });
}
/**
 * Schlösse `from` → `to` einen Kreis, die Schritte auf dem kürzesten Weg dazwischen:
 * zuerst der, von dem `from` unmittelbar abhängt. Sonst `null`.
 */
export function dependencyCyclePath(
  edges: readonly { from: string; to: string }[],
  from: string,
  to: string,
): string[] | null {
  if (from === to) return [];
  const reachedFrom = new Map([[to, to]]);
  // Die Schleife läuft auch über Schritte, die sie selbst hinzufügt (Breitensuche).
  for (const id of reachedFrom.keys())
    for (const edge of edges) {
      if (edge.from !== id || reachedFrom.has(edge.to)) continue;
      reachedFrom.set(edge.to, id);
      if (edge.to !== from) continue;
      const between: string[] = [];
      for (let step = id; step !== to; step = reachedFrom.get(step)!) between.push(step);
      return between;
    }
  return null;
}
export function dependencyReady(
  predecessors: readonly { doneAt: Date | null; instanceStatus: string }[],
): boolean {
  return (
    predecessors.length > 0 &&
    predecessors.every(
      (p) => p.doneAt !== null && p.instanceStatus !== 'CANCELLED' && p.instanceStatus !== 'PAUSED',
    )
  );
}
const calendarDay = z.iso.date();

export function isCalendarDayThroughToday(value: string, now = new Date()): boolean {
  return calendarDay.safeParse(value).success && value <= berlinYmd(now);
}

export function parseEndDate(value: string, now = new Date()): Date {
  if (!isCalendarDayThroughToday(value, now))
    throw new Error('Mandatsende muss ein bestehendes Datum bis heute sein.');
  return new Date(`${value}T00:00:00.000Z`);
}
export const VDB_STATES = ['PREPARED', 'REPORTED', 'CONFIRMED', 'REJECTED', 'WITHDRAWN'] as const;
export const VDB_LABELS: Record<string, string> = {
  PREPARED: 'Vorbereitet',
  REPORTED: 'Extern gemeldet',
  CONFIRMED: 'Bestätigung dokumentiert',
  REJECTED: 'Zurückgewiesen',
  WITHDRAWN: 'Rücknahme dokumentiert',
};
export function vdbTransitionAllowed(previous: string | null, next: string): boolean {
  const transitions: Record<string, readonly string[]> = {
    NONE: ['PREPARED'],
    PREPARED: ['REPORTED', 'WITHDRAWN'],
    REPORTED: ['CONFIRMED', 'REJECTED', 'WITHDRAWN'],
    REJECTED: ['PREPARED', 'WITHDRAWN'],
    CONFIRMED: ['WITHDRAWN'],
    WITHDRAWN: ['PREPARED'],
  };
  return transitions[previous ?? 'NONE']?.includes(next) ?? false;
}
