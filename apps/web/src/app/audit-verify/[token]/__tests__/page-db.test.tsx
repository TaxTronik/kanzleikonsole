// Fachkatalog: AUDIT-VERIFY-ALERT-001, AUDIT-HASH-CHAIN-001, AUDIT-RFC3161-ANCHOR-001
//
// Öffentliche Prüfseite gegen echtes PostgreSQL als Rolle taxtronik_app: Rolling-
// Anker entstehen laufend und werden nie gelöscht. Die Prüfung aller Token darf
// deshalb nicht in eine einzelne Transaktion mit dem Zeitlimit von
// withSystemContext (15 s) passen müssen. Gegenproben: eine manipulierte Zeile
// und ein untergeschobener Anker fallen auf derselben Seite weiter auf.
//
// Die Seite öffnet eigene Transaktionen, die Fixtures müssen deshalb committen.
// Die Suite entfernt sie am Ende (auditFixturesEntfernen).
import { createHash, randomUUID } from 'node:crypto';
import { renderToReadableStream } from 'react-dom/server.browser';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { PrismaClient } from '@taxtronik/db/prisma-client';
import { createPostgresAdapter, optionalDatabaseUrl } from '@taxtronik/db/prisma-adapter';
import { TX_OPTIONS } from '@taxtronik/db/tenant-context';
import { auditFixturesEntfernen } from '@taxtronik/db/testing/audit-aufraeumen';
import {
  EvidenceService,
  anchorGenesisHash,
  anchorPayload,
  anchorTokenHash,
  AUDIT_VERIFY_RESULT_SETTING_KEY,
  toPersistedVerifyResult,
  type TimestampPort,
  type TimestampResult,
} from '@taxtronik/evidence';

// Lokal per AUDIT_VERIFY_PAGE_DB_TEST=1, im db-Job per DB_TESTS=1. In CI
// scheitert die Suite ohne Opt-in, statt still übersprungen zu werden.
const enabled = process.env['AUDIT_VERIFY_PAGE_DB_TEST'] === '1' || process.env['DB_TESTS'] === '1';
if (!enabled && process.env['CI'] === 'true') {
  throw new Error('AUDIT_VERIFY_PAGE_DB_TEST=1 oder DB_TESTS=1 fehlt.');
}

/** Dauer einer Token-Prüfung; echte RFC-3161-Prüfungen brauchen 10 bis 40 ms. */
const TOKEN_CHECK_MS = 100;
/** Mehr Anker, als bei dieser Dauer in eine 15-s-Transaktion passen. */
const ANCHORS_BEYOND_TX_LIMIT = Math.ceil(TX_OPTIONS.timeout / TOKEN_CHECK_MS) + 10;

function sha256(bytes: Uint8Array): Buffer {
  return createHash('sha256').update(bytes).digest();
}

const h = vi.hoisted(() => ({ delayMs: 0 }));

/** TSA-Attrappe: Token = sha256(Payload); die Prüfung dauert `h.delayMs`. */
class StubTsa implements TimestampPort {
  readonly mode = 'rfc3161' as const;
  async timestamp(payload: Uint8Array): Promise<TimestampResult> {
    return {
      timestampedAt: new Date().toISOString(),
      tsaRequestBlob: Buffer.from('request'),
      tsaResponseBlob: sha256(payload),
      tsaSerial: '1',
    };
  }
  async verify(payload: Uint8Array, response: Uint8Array | null): Promise<boolean> {
    if (h.delayMs > 0) await new Promise((resolve) => setTimeout(resolve, h.delayMs));
    return !!response && sha256(payload).equals(Buffer.from(response));
  }
  async verifyDetailed(payload: Uint8Array, response: Uint8Array | null) {
    const ok = await this.verify(payload, response);
    return { ok, trustAnchored: ok };
  }
}

vi.mock('next/headers', () => ({ headers: async () => new Headers() }));
// Erst beim Zugriff der Seite aufgelöst: Die Klasse entsteht nach dem Mock.
vi.mock('@/server/container', () => ({
  get evidenceService() {
    return new EvidenceService(new StubTsa());
  },
}));
vi.mock('@/server/rate-limit', () => ({
  getClientIp: () => '203.0.113.7',
  checkIpOrGlobalLimit: async () => ({ ok: true }),
  checkRateLimit: async () => ({ ok: true }),
}));

import { signAuditToken } from '@/server/audit-access/token';
import AuditVerifyPage from '../page';

const INTACT = 'Manipulationsevidenz intakt';
const DEVIATION = 'Abweichung festgestellt';

(enabled ? describe : describe.skip)('Prüfseite mit vielen Rolling-Ankern (PostgreSQL)', () => {
  const service = new EvidenceService(new StubTsa());
  let owner: InstanceType<typeof PrismaClient>;
  const tenants: string[] = [];

  beforeAll(() => {
    owner = new PrismaClient({
      adapter: createPostgresAdapter(optionalDatabaseUrl(process.env['DATABASE_URL'])),
    });
  });
  afterAll(async () => {
    h.delayMs = 0;
    await owner.$disconnect();
    await auditFixturesEntfernen(tenants);
  });

  async function createTenant(): Promise<string> {
    const tenant = await owner.tenant.create({
      data: { slug: `pruefseite-${randomUUID()}`, name: 'Prüfseiten-Test' },
    });
    tenants.push(tenant.id);
    return tenant.id;
  }

  /** Verkettete Einträge mit je einem gültigen Rolling-Anker. */
  async function anchoredChain(tenantId: string, count: number): Promise<bigint[]> {
    const ids: bigint[] = [];
    await owner.$transaction(
      async (tx) => {
        let previousAnchorHash = anchorGenesisHash(tenantId);
        for (let i = 0; i < count; i++) {
          const row = await service.record(tx, {
            tenantId,
            actorType: 'SYSTEM',
            actorId: null,
            action: 'test.pruefseite',
            resourceType: 'test',
            after: { i },
          });
          ids.push(row.id);
          const token = sha256(
            anchorPayload({
              tenantId,
              fromAuditId: row.id,
              topAuditId: row.id,
              topHash: row.thisHash,
              previousAnchorHash,
            }),
          );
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
          previousAnchorHash = anchorHash;
        }
      },
      { timeout: 60_000 },
    );
    return ids;
  }

  /** Rendert die Seite bis zum Ergebnis; liefert die Teile in Sendereihenfolge. */
  async function renderChunks(tenantId: string): Promise<string[]> {
    const token = signAuditToken(tenantId, Date.now() + 60 * 60_000);
    const page = await AuditVerifyPage({ params: Promise.resolve({ token }) });
    const reader = (await renderToReadableStream(page)).getReader();
    const chunks: string[] = [];
    for (let part = await reader.read(); !part.done; part = await reader.read()) {
      chunks.push(new TextDecoder().decode(part.value));
    }
    return chunks;
  }

  async function renderPage(tenantId: string): Promise<string> {
    return (await renderChunks(tenantId)).join('');
  }

  it('liefert das Ergebnis auch mit mehr Ankern, als in das Transaktionslimit passen', async () => {
    const tenantId = await createTenant();
    await anchoredChain(tenantId, ANCHORS_BEYOND_TX_LIMIT);
    h.delayMs = TOKEN_CHECK_MS;
    try {
      const chunks = await renderChunks(tenantId);
      const html = chunks.join('');
      // Zuerst der Zwischenstand ohne Urteil, das Ergebnis folgt auf derselben Seite.
      expect(chunks[0]).toContain('Prüfung läuft');
      expect(chunks[0]).not.toContain(INTACT);
      expect(html).toContain(INTACT);
      expect(html).toContain(`${ANCHORS_BEYOND_TX_LIMIT} / ${ANCHORS_BEYOND_TX_LIMIT}`);
    } finally {
      h.delayMs = 0;
    }
  }, 90_000);

  it('Gegenprobe: ein untergeschobener Anker am Ende der Kette fällt auf', async () => {
    const tenantId = await createTenant();
    const ids = await anchoredChain(tenantId, 3);
    const extra = await owner.$transaction((tx) =>
      service.record(tx, {
        tenantId,
        actorType: 'SYSTEM',
        actorId: null,
        action: 'test.pruefseite',
        resourceType: 'test',
      }),
    );
    await owner.$executeRaw`
      INSERT INTO audit_anchor (
        tenant_id, from_audit_id, top_audit_id, top_hash, previous_anchor_hash, anchor_hash,
        tsa_request_blob, tsa_response_blob, tsa_serial, tsa_gen_time, trust_anchored
      )
      SELECT ${tenantId}::uuid, ${extra.id}, ${extra.id}, ${extra.thisHash}, anchor_hash,
             ${sha256(Buffer.from('fremdes Token'))}, '\\x00', ${Buffer.from('fremdes Token')},
             'x', now(), true
      FROM audit_anchor
      WHERE tenant_id = ${tenantId}::uuid AND top_audit_id = ${ids.at(-1)!}
    `;
    const html = await renderPage(tenantId);
    expect(html).not.toContain(INTACT);
    expect(html).toContain(DEVIATION);
  });

  /** Kanzlei mit vier Einträgen, einem Siegel und dem Ergebnis des täglichen Prüflaufs. */
  async function checkedChain(): Promise<string> {
    const tenantId = await createTenant();
    const ids = await anchoredChain(tenantId, 3);
    await owner.$executeRaw`
      INSERT INTO audit_seal (tenant_id, seal_date, top_audit_id, top_hash, tsa_response_blob)
      SELECT tenant_id, (occurred_at AT TIME ZONE 'UTC')::date, id, this_hash, sha256(this_hash)
      FROM audit_log WHERE id = ${ids[0]}
    `;
    await owner.$transaction((tx) =>
      service.record(tx, {
        tenantId,
        actorType: 'SYSTEM',
        actorId: null,
        action: 'test.pruefseite',
        resourceType: 'test',
      }),
    );
    const result = await service.verifyChain(owner, tenantId);
    expect(result).toMatchObject({ ok: true, checked: 4, sealsChecked: 1, anchorsChecked: 3 });
    const persisted = toPersistedVerifyResult(result, new Date());
    await owner.tenantSetting.create({
      data: {
        tenantId,
        key: AUDIT_VERIFY_RESULT_SETTING_KEY,
        value: JSON.parse(JSON.stringify(persisted)) as object,
      },
    });
    expect(await renderPage(tenantId)).toContain(INTACT);
    return tenantId;
  }

  /** Schreibender Eingriff an den Schutz-Triggern vorbei (Verwaltungsrolle). */
  async function tamper(sql: string, tenantId: string): Promise<void> {
    const admin = new PrismaClient({
      adapter: createPostgresAdapter(
        optionalDatabaseUrl(process.env['EVIDENCE_DB_ADMIN_URL'] ?? process.env['DATABASE_URL']),
      ),
    });
    try {
      await admin.$transaction(async (tx) => {
        await tx.$executeRaw`SET LOCAL session_replication_role = replica`;
        expect(await tx.$executeRawUnsafe(sql, tenantId)).toBe(1);
      });
    } finally {
      await admin.$disconnect();
    }
  }

  it.each([
    [
      'gelöschter letzter Eintrag',
      `DELETE FROM audit_log WHERE id = (SELECT max(id) FROM audit_log WHERE tenant_id = $1::uuid)`,
      'verkürzt (Audit-Kette)',
    ],
    [
      'gelöschter letzter Anker',
      `DELETE FROM audit_anchor
       WHERE id = (SELECT max(id) FROM audit_anchor WHERE tenant_id = $1::uuid)`,
      'verkürzt (Anchor-Kette)',
    ],
    [
      'gelöschtes Siegel',
      `DELETE FROM audit_seal WHERE tenant_id = $1::uuid`,
      'verkürzt (Tagesversiegelungen)',
    ],
    [
      'umdatiertes Siegel',
      `UPDATE audit_seal SET seal_date = seal_date - 90 WHERE tenant_id = $1::uuid`,
      'Versiegelungen mit TSA-Problem',
    ],
    [
      'eingeschobener Eintrag mit negativer ID',
      `INSERT INTO audit_log (id, tenant_id, actor_type, action, resource_type, prev_hash, this_hash)
       SELECT -max(id), $1::uuid, 'SYSTEM', 'test.eingeschoben', 'test', sha256('a'), sha256('b')
       FROM audit_log WHERE tenant_id = $1::uuid`,
      'gebrochen',
    ],
  ])('Gegenprobe nach einem Prüflauf ohne Befund: %s', async (_name, sql, expected) => {
    const tenantId = await checkedChain();
    await tamper(sql, tenantId);
    const html = await renderPage(tenantId);
    expect(html).not.toContain(INTACT);
    expect(html).toContain(DEVIATION);
    expect(html).toContain(expected);
  });

  it('Gegenprobe: ein nicht zum Inhalt passender Eintrag bricht die Kette', async () => {
    const tenantId = await createTenant();
    await anchoredChain(tenantId, 2);
    await owner.$executeRaw`
      INSERT INTO audit_log (
        tenant_id, occurred_at, actor_type, actor_id, action, resource_type, prev_hash, this_hash
      )
      SELECT ${tenantId}::uuid, now(), 'SYSTEM', NULL, 'test.manipuliert', 'test', this_hash,
             ${sha256(Buffer.from('falscher Hash'))}
      FROM audit_log WHERE tenant_id = ${tenantId}::uuid ORDER BY id DESC LIMIT 1
    `;
    const html = await renderPage(tenantId);
    expect(html).not.toContain(INTACT);
    expect(html).toContain('gebrochen');
  });
});
