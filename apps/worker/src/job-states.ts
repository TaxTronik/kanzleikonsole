import type { JobType } from 'bullmq';

/**
 * Zustände eines offenen Auftrags: Er läuft, wartet oder ist vorgemerkt.
 *
 * Aufträge einer pausierten Queue führt BullMQ seit Version 6 als wartend. Hat sie
 * noch Version 5 pausiert, liegen sie bis zum Fortsetzen in der Liste `paused`.
 * Version 6 liest diese Liste weiterhin, nur ihr Typ kennt den Namen nicht mehr.
 */
export const OPEN_JOB_STATES: JobType[] = ['active', 'waiting', 'delayed', 'paused' as JobType];
