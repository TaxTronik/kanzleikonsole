// =============================================================================
// Magic-Link-Cleanup-Worker (H6)
//
// Magic-Links akkumulieren in der DB (consumed + abgelaufen). Pro Mandanten-
// Login mindestens 1 Row, plus Cancelled-Auths usw. Bei vielen Tenants über
// Jahre hinweg → Tabellenwachstum, langsame Indexe.
//
// Strategie: täglich alle Rows löschen, deren expires_at älter als 7 Tage ist.
// Das deckt sowohl bereits konsumierte als auch nie konsumierte Rows ab —
// nach 7 Tagen ist der Token in beiden Fällen wertlos.
//
// Ebenso die Anforderungen von Bestätigungscodes zu Vollmachten
// (poa_signing_code): Ihr Link gilt höchstens 72 Stunden
// (POA-SIGNING-CONFIRMATION-001), danach zählt sie niemand mehr.
//
// Idempotent: bei doppelter Ausführung pro Tag ist die zweite ein no-op.
//
// S-01: Mandantenübergreifende Wartung abgelaufener Tokens über den
// Owner-Client.
// =============================================================================

import { createWorker } from '../worker-factory';
import { JOB_QUEUES } from '@taxtronik/config/job-queues';
import { connection, type ChecksJob } from '../queues';
import { log } from '../logger';
import { prismaOwner } from '../prisma-owner';

const RETENTION_DAYS = 7;

export const magicLinkCleanupWorker = createWorker<ChecksJob>(
  JOB_QUEUES.magicLinkCleanup.name,
  async () => {
    const cutoff = new Date(Date.now() - RETENTION_DAYS * 24 * 60 * 60 * 1000);
    const result = await prismaOwner.magicLink.deleteMany({
      where: { expiresAt: { lt: cutoff } },
    });
    const poaCodes = await prismaOwner.poaSigningCode.deleteMany({
      where: { requestedAt: { lt: cutoff } },
    });
    log.info(
      { deleted: result.count, poaCodes: poaCodes.count, cutoff: cutoff.toISOString() },
      'magic-link-cleanup',
    );
  },
  { connection },
);
