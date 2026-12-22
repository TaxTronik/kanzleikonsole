// Fachkatalog: BACKUP-DRILL-INTEGRITY-001, AUDIT-HASH-CHAIN-001, AUDIT-RFC3161-ANCHOR-001
//
// Kettenprüfung des Restore-Drills gegen PostgreSQL: Rolling-Anker werden nie
// gelöscht, die Prüfung aller Token darf deshalb nicht in eine einzelne
// Transaktion passen müssen. Belegt mit einem verkürzten Transaktionslimit statt
// der 120 s des Jobs; Gegenprobe mit einem untergeschobenen Anker.
//
// Die Prüfung öffnet eigene Transaktionen, die Fixtures müssen deshalb
// committen. Die Suite entfernt sie am Ende (auditFixturesEntfernen).
import { createHash } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import {
  assertLoopbackDatabases,
  createTenantFixture,
  type Owner,
} from '../../__tests__/app-role-db';

// Lokal per WORKER_DB_TEST=1, im db-CI-Job per DB_TESTS=1. In CI scheitert die
// Suite ohne Opt-in, statt still übersprungen zu werden.
const enabled = process.env['WORKER_DB_TEST'] === '1' || process.env['DB_TESTS'] === '1';
if (!enabled && process.env['CI'] === 'true') {
  throw new Error(
    'WORKER_DB_TEST=1 oder DB_TESTS=1 fehlt: in CI wird keine DB-Suite übersprungen.',
  );
}
if (enabled) assertLoopbackDatabases('WORKER_DB_TEST');

vi.mock('bullmq', () => import('./mocks/bullmq'));
vi.mock('../../queues', () => ({ connection: {} }));
vi.mock('../../logger', () => ({
  log: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));

import { prisma, prismaOwner } from '@taxtronik/db';
import { auditFixturesEntfernen } from '@taxtronik/db/testing/audit-aufraeumen';
import {
  EvidenceService,
  anchorGenesisHash,
  anchorPayload,
  anchorTokenHash,
  type TimestampPort,
  type TimestampResult,
} from '@taxtronik/evidence';
import { verifyRestoredChain } from '../backup-drill';

const ANCHORS = 160;
const TOKEN_CHECK_MS = 25;
/** Kürzer als die Prüfung aller Token, länger als ein Abschnitt. */
const TX_LIMIT = { timeout: 3_000, maxWait: 5_000 };

const sha256 = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest();

/** TSA-Attrappe: Token = sha256(Payload), Prüfung mit fester Mindestdauer. */
class SlowTsa implements TimestampPort {
  readonly mode = 'rfc3161' as const;
  async timestamp(): Promise<TimestampResult> {
    throw new Error('Der Drill stempelt nicht.');
  }
  async verify(payload: Uint8Array, response: Uint8Array | null): Promise<boolean> {
    await new Promise((resolve) => setTimeout(resolve, TOKEN_CHECK_MS));
    return !!response && sha256(payload).equals(Buffer.from(response));
  }
}

(enabled ? describe : describe.skip)('Restore-Drill prüft eine Kette mit vielen Ankern', () => {
  const service = new EvidenceService(new SlowTsa());
  let tenantId: string;

  beforeAll(async () => {
    tenantId = await createTenantFixture(prismaOwner as Owner, 'drill-verify');
    await prismaOwner.$transaction(
      async (tx) => {
        let previousAnchorHash = anchorGenesisHash(tenantId);
        for (let i = 0; i < ANCHORS; i++) {
          previousAnchorHash = await appendAnchored(tx, previousAnchorHash, true);
        }
      },
      { timeout: 60_000 },
    );
  });

  afterAll(async () => {
    await prisma.$disconnect();
    await prismaOwner.$disconnect();
    await auditFixturesEntfernen([tenantId]);
  });

  /** Eintrag mit eigenem Rolling-Anker; `valid: false` trägt ein fremdes Token. */
  async function appendAnchored(
    tx: Parameters<Parameters<Owner['$transaction']>[0]>[0],
    previousAnchorHash: Buffer,
    valid: boolean,
  ): Promise<Buffer> {
    const row = await service.record(tx, {
      tenantId,
      actorType: 'SYSTEM',
      actorId: null,
      action: 'test.drill',
      resourceType: 'test',
    });
    const payload = anchorPayload({
      tenantId,
      fromAuditId: row.id,
      topAuditId: row.id,
      topHash: row.thisHash,
      previousAnchorHash,
    });
    const token = valid ? sha256(payload) : Buffer.from('fremdes Token');
    const anchorHash = anchorTokenHash(token);
    await tx.$executeRaw`
      INSERT INTO audit_anchor (
        tenant_id, from_audit_id, top_audit_id, top_hash, previous_anchor_hash, anchor_hash,
        tsa_request_blob, tsa_response_blob, tsa_serial, tsa_gen_time, trust_anchored
      ) VALUES (
        ${tenantId}::uuid, ${row.id}, ${row.id}, ${row.thisHash}, ${previousAnchorHash},
        ${anchorHash}, '\\x00', ${token}, '1', now(), true
      )
    `;
    return anchorHash;
  }

  it('besteht, obwohl alle Token zusammen das Transaktionslimit überschreiten', async () => {
    const started = Date.now();
    const result = await verifyRestoredChain(prismaOwner, service, tenantId, TX_LIMIT);
    expect(result).toMatchObject({ ok: true, checked: ANCHORS, anchorsChecked: ANCHORS });
    expect(Date.now() - started).toBeGreaterThan(TX_LIMIT.timeout);
  }, 60_000);

  it('Gegenprobe: ein Anker mit fremdem Token macht den Drill weiter rot', async () => {
    const [tip] = await prismaOwner.$queryRaw<Array<{ anchor_hash: Buffer }>>`
      SELECT anchor_hash FROM audit_anchor
      WHERE tenant_id = ${tenantId}::uuid ORDER BY id DESC LIMIT 1
    `;
    await prismaOwner.$transaction((tx) =>
      appendAnchored(tx, Buffer.from(tip!.anchor_hash), false),
    );
    const result = await verifyRestoredChain(prismaOwner, service, tenantId, TX_LIMIT);
    expect(result.ok).toBe(false);
    expect(result.anchorBreaks).toHaveLength(1);
  }, 60_000);
});
