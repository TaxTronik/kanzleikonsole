/** Zustände von BullMQ, in denen ein Auftrag noch wartet oder läuft. */
export const PENDING_JOB_STATES: ReadonlySet<string> = new Set([
  'waiting',
  'delayed',
  'prioritized',
  'waiting-children',
  'active',
]);
