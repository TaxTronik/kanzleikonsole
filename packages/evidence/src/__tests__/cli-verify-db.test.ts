// Fachkatalog: AUDIT-RFC3161-ANCHOR-001, AUDIT-HASH-CHAIN-001, AUDIT-ARCHIVE-001,
// AUDIT-VERIFY-ALERT-001
//
// `pnpm verify:chain` als eigener Prozess gegen PostgreSQL: Die CLI wählt die
// Zeitstempelstelle je Kanzlei wie Worker und Web (Einstellung, Umgebung,
// GlobalSign) und prüft vorhandene Token immer kryptografisch. Ein ungültiges
// Token darf bei leerer TIMESTAMP_AUTHORITY_URL nicht als intakt gelten.
//
// Dazu die Eingriffe, die nur mit Vergleichswerten auffallen: gekürztes Ende und
// gelöschtes Siegel gegen das gespeicherte Prüfergebnis, veränderte Archivdateien
// gegen Verzeichniseintrag und Kette (Objektspeicher als lokaler HTTP-Server).
//
// Die CLI liest committete Daten über eigene Verbindungen; die Suite entfernt
// ihre Fixtures am Ende (auditFixturesEntfernen).
import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { Prisma } from '@prisma/client';
import { PrismaClient } from '@taxtronik/db/prisma-client';
import { createPostgresAdapter, optionalDatabaseUrl } from '@taxtronik/db/prisma-adapter';
import { auditFixturesEntfernen } from '@taxtronik/db/testing/audit-aufraeumen';
import { anchorGenesisHash, anchorPayload, anchorTokenHash } from '../anchor';
import { serializeArchive, type ArchiveAuditRow } from '../archive';
import { eventHash } from '../chain';
import { Rfc3161HttpAdapter } from '../ports/rfc3161-http';
import { LocalTimestampAdapter } from '../ports/timestamp';
import { EvidenceService } from '../service';
import { AUDIT_VERIFY_RESULT_SETTING_KEY, toPersistedVerifyResult } from '../verify-status';
import { createMiniTsa, type MiniTsa } from './mini-tsa';

// Lokal per EVIDENCE_DB_TEST=1, im db-CI-Job per DB_TESTS=1. In CI scheitert die
// Suite ohne Opt-in, statt still übersprungen zu werden.
const enabled = process.env['EVIDENCE_DB_TEST'] === '1' || process.env['DB_TESTS'] === '1';
if (!enabled && process.env['CI'] === 'true') {
  throw new Error(
    'EVIDENCE_DB_TEST=1 oder DB_TESTS=1 fehlt: in CI wird keine DB-Suite übersprungen.',
  );
}

const PACKAGE_ROOT = fileURLToPath(new URL('../../', import.meta.url));
const OTHER = new TextEncoder().encode('anderer Inhalt');

(enabled ? describe : describe.skip)('CLI verify:chain gegen PostgreSQL', () => {
  const service = new EvidenceService(new LocalTimestampAdapter());
  const tenants: string[] = [];
  let owner: InstanceType<typeof PrismaClient>;
  let tsa: MiniTsa;
  let dir: string;

  beforeAll(async () => {
    owner = new PrismaClient({
      adapter: createPostgresAdapter(optionalDatabaseUrl(process.env['DATABASE_URL'])),
    });
    tsa = await createMiniTsa();
    dir = mkdtempSync(join(tmpdir(), 'taxtronik-verify-cli-'));
    writeFileSync(join(dir, 'root.pem'), tsa.rootPem);
  });

  afterAll(async () => {
    await owner.$disconnect();
    await auditFixturesEntfernen(tenants);
    rmSync(dir, { recursive: true, force: true });
  });

  interface Fixture {
    slug: string;
    id: string;
  }

  /** Kanzlei mit einem Eintrag; `setting` ist der gespeicherte Wert von evidence.tsa. */
  async function tenantWithEntry(
    setting?: object,
    occurredAt?: Date,
  ): Promise<
    Fixture & {
      auditId: bigint;
      hash: Buffer;
    }
  > {
    const slug = `verify-cli-${randomUUID()}`;
    const { id } = await owner.tenant.create({ data: { slug, name: 'Verify-CLI-Test' } });
    tenants.push(id);
    if (setting) {
      await owner.tenantSetting.create({
        data: { tenantId: id, key: 'evidence.tsa', value: setting },
      });
    }
    if (occurredAt) vi.useFakeTimers({ toFake: ['Date'], now: occurredAt });
    try {
      const row = await addEntry(id);
      return { slug, id, auditId: row.id, hash: Buffer.from(row.thisHash) };
    } finally {
      vi.useRealTimers();
    }
  }

  function addEntry(tenantId: string) {
    return owner.$transaction((tx) =>
      service.record(tx, {
        tenantId,
        actorType: 'SYSTEM',
        actorId: null,
        action: 'test.verify-cli',
        resourceType: 'test',
      }),
    );
  }

  /** Schreibender Eingriff an den Schutz-Triggern vorbei (Verwaltungsrolle). */
  async function tamper(work: (tx: Prisma.TransactionClient) => Promise<void>): Promise<void> {
    const admin = new PrismaClient({
      adapter: createPostgresAdapter(
        optionalDatabaseUrl(process.env['EVIDENCE_DB_ADMIN_URL'] ?? process.env['DATABASE_URL']),
      ),
    });
    try {
      await admin.$transaction(async (tx) => {
        await tx.$executeRaw`SET LOCAL session_replication_role = replica`;
        await work(tx);
      });
    } finally {
      await admin.$disconnect();
    }
  }

  /** Tagessiegel über den Eintrag am UTC-Tag des Eintrags. */
  async function addSeal(auditId: bigint, token: Uint8Array | null): Promise<void> {
    await owner.$executeRaw`
      INSERT INTO audit_seal (tenant_id, seal_date, top_audit_id, top_hash, tsa_response_blob)
      SELECT tenant_id, (occurred_at AT TIME ZONE 'UTC')::date, id, this_hash,
             ${token ? Buffer.from(token) : null}
      FROM audit_log WHERE id = ${auditId}
    `;
  }

  /** Kanzlei mit versiegeltem Eintrag; `token(hash)` liefert das gespeicherte Token. */
  async function sealed(
    token: (hash: Buffer) => Promise<Uint8Array | null>,
    setting?: object,
    occurredAt?: Date,
  ): Promise<Fixture> {
    const entry = await tenantWithEntry(setting, occurredAt);
    await addSeal(entry.auditId, await token(entry.hash));
    return entry;
  }

  /** Rolling-Anker über den Eintrag, Token über den Anker-Payload oder `payload`. */
  async function anchored(payload?: Uint8Array): Promise<Fixture> {
    const entry = await tenantWithEntry();
    const previousAnchorHash = anchorGenesisHash(entry.id);
    const own = anchorPayload({
      tenantId: entry.id,
      fromAuditId: entry.auditId,
      topAuditId: entry.auditId,
      topHash: entry.hash,
      previousAnchorHash,
    });
    const token = Buffer.from(await tsa.token(payload ?? own));
    await owner.$executeRaw`
      INSERT INTO audit_anchor (
        tenant_id, from_audit_id, top_audit_id, top_hash, previous_anchor_hash, anchor_hash,
        tsa_request_blob, tsa_response_blob, tsa_serial, tsa_gen_time, trust_anchored
      ) VALUES (
        ${entry.id}::uuid, ${entry.auditId}, ${entry.auditId}, ${entry.hash},
        ${previousAnchorHash}, ${anchorTokenHash(token)}, '\\x00', ${token}, '1', now(), true
      )
    `;
    return entry;
  }

  /** Startet die CLI ohne TIMESTAMP_AUTHORITY_URL; liefert Exit-Code und Kanzleiabschnitte. */
  async function verifyChain(env: Record<string, string> = {}) {
    const { code, output } = await new Promise<{ code: number; output: string }>((resolve) => {
      execFile(
        process.execPath,
        ['--import', 'tsx', 'src/cli/verify.ts'],
        {
          cwd: PACKAGE_ROOT,
          env: {
            ...process.env,
            NODE_ENV: 'development',
            EVIDENCE_REQUIRE_TSA: '',
            TIMESTAMP_AUTHORITY_URL: '',
            TSA_TRUSTED_ROOTS_FILE: join(dir, 'root.pem'),
            ...env,
          },
          maxBuffer: 16 * 1024 * 1024,
        },
        (error, stdout, stderr) =>
          resolve({
            code: error ? (typeof error.code === 'number' ? error.code : -1) : 0,
            output: stdout + stderr,
          }),
      );
    });
    const section = (tenant: Fixture) =>
      output.split('\n=== Tenant ').find((part) => part.startsWith(`${tenant.slug} `)) ?? '';
    return { code, output, section };
  }

  it('meldet ungültige Token von Siegel und Anker bei leerer TIMESTAMP_AUTHORITY_URL', async () => {
    const seal = await sealed(() => tsa.token(OTHER));
    const anchor = await anchored(OTHER);
    const garbage = await sealed(async () => Buffer.from('kein Token'));
    const run = await verifyChain();
    expect(run.section(seal)).toContain('TSA-Bruch');
    expect(run.section(garbage)).toContain('TSA-Bruch');
    expect(run.section(anchor)).toContain('ANCHOR-BRUCH');
    for (const tenant of [seal, anchor, garbage]) {
      expect(run.section(tenant)).not.toContain('Kette intakt');
    }
    expect(run.code).toBe(1);
  }, 60_000);

  it('prüft gültige Token als Drittnachweis, auch im Produktivmodus', async () => {
    const seal = await sealed((hash) => tsa.token(hash));
    const anchor = await anchored();
    for (const mode of ['development', 'production']) {
      const run = await verifyChain({ NODE_ENV: mode });
      for (const tenant of [seal, anchor]) {
        expect(run.section(tenant)).toContain('rfc3161 (externe TSA');
        expect(run.section(tenant)).toContain('Kette intakt');
        expect(run.section(tenant)).not.toContain('POLICY');
      }
      expect(run.section(seal)).toContain('Trust-verankert       : 1/1');
      expect(run.section(anchor)).toContain('Anchor-Trust           : 1/1');
    }
  }, 60_000);

  it('nennt die Herkunft der Zeitstempelstelle: Einstellung, Umgebung, Vorgabe', async () => {
    const own = await sealed((hash) => tsa.token(hash), {
      providerId: 'custom',
      customUrl: 'https://tsa.example.test/tsr',
    });
    const open = await sealed((hash) => tsa.token(hash));
    const byDefault = await verifyChain();
    expect(byDefault.section(own)).toContain('https://tsa.example.test/tsr, Kanzlei-Einstellung');
    expect(byDefault.section(open)).toContain('GlobalSign, Standardvorgabe');
    const byEnv = await verifyChain({ TIMESTAMP_AUTHORITY_URL: 'https://env.example.test/tsr' });
    expect(byEnv.section(own)).toContain('https://tsa.example.test/tsr, Kanzlei-Einstellung');
    expect(byEnv.section(open)).toContain('https://env.example.test/tsr, TIMESTAMP_AUTHORITY_URL');
  }, 60_000);

  it('lässt lokale Siegel ohne Token nur außerhalb der Produktion und ohne gewählte TSA zu', async () => {
    const local = await sealed(async () => null);
    const chosen = await sealed(async () => null, { providerId: 'freetsa', customUrl: '' });
    const run = await verifyChain();
    expect(run.section(local)).toContain('local (Self-Timestamp — kein Drittnachweis)');
    expect(run.section(local)).toContain('Kette intakt');
    expect(run.section(chosen)).toContain('TSA-Bruch');
    expect(run.code).toBe(1);
    const production = await verifyChain({ NODE_ENV: 'production' });
    expect(production.section(local)).toContain('TSA-Bruch');
    expect(production.section(local)).not.toContain('Kette intakt');
  }, 60_000);

  it('prüft ein untergeschobenes Token auch neben einem lokalen Siegel ohne Token', async () => {
    const yesterday = new Date(Date.now() - 24 * 60 * 60 * 1000);
    const local = await sealed(async () => null, undefined, yesterday);
    await addSeal((await addEntry(local.id)).id, await tsa.token(OTHER));
    const run = await verifyChain();
    expect(run.section(local)).toContain('TSA-Bruch');
    // Der Befund kommt vom Token, nicht vom Datum des Siegels.
    expect(run.section(local)).not.toContain('gehört nicht zum versiegelten Tag');
    expect(run.section(local)).not.toContain('Kette intakt');
    expect(run.code).toBe(1);
  }, 60_000);

  describe('Vergleich mit dem gespeicherten Prüfergebnis', () => {
    /** Kanzlei mit vier Einträgen, Siegel über den zweiten und Ergebnis des Prüflaufs. */
    async function checkedChain(): Promise<Fixture & { ids: bigint[] }> {
      const first = await tenantWithEntry();
      const ids = [first.auditId];
      for (let i = 0; i < 3; i++) ids.push((await addEntry(first.id)).id);
      const [second] = await owner.$queryRaw<Array<{ this_hash: Buffer }>>`
        SELECT this_hash FROM audit_log WHERE id = ${ids[1]}
      `;
      const top = Buffer.from(second!.this_hash);
      await owner.$executeRaw`
        INSERT INTO audit_seal (tenant_id, seal_date, top_audit_id, top_hash, tsa_response_blob)
        VALUES (${first.id}::uuid, (now() AT TIME ZONE 'UTC')::date, ${ids[1]}, ${top},
                ${Buffer.from(await tsa.token(top))})
      `;
      const result = await new EvidenceService(
        new Rfc3161HttpAdapter('https://tsa.example.test', 1_000, [tsa.rootPem]),
      ).verifyChain(owner, first.id);
      expect(result).toMatchObject({ ok: true, checked: 4, sealsChecked: 1 });
      await owner.tenantSetting.create({
        data: {
          tenantId: first.id,
          key: AUDIT_VERIFY_RESULT_SETTING_KEY,
          value: JSON.parse(JSON.stringify(toPersistedVerifyResult(result, new Date()))) as object,
        },
      });
      return { ...first, ids };
    }

    it('meldet ein gekürztes Ende und ein gelöschtes Siegel, obwohl der Rest schlüssig ist', async () => {
      const untouched = await checkedChain();
      const shortened = await checkedChain();
      const unsealed = await checkedChain();
      await tamper(async (tx) => {
        await tx.$executeRaw`DELETE FROM audit_log WHERE id = ${shortened.ids[3]}`;
        await tx.$executeRaw`DELETE FROM audit_seal WHERE tenant_id = ${unsealed.id}::uuid`;
      });
      const run = await verifyChain();
      expect(run.section(untouched)).toContain('Kette intakt');
      expect(run.section(untouched)).not.toContain('✗');
      expect(run.section(shortened)).toContain('✗ MONOTONIE: höchste Audit-ID');
      expect(run.section(unsealed)).toContain('✗ SIEGEL-MONOTONIE: 0 Tagesversiegelungen');
      expect(run.code).toBe(1);
    }, 60_000);

    it('nennt einen letzten Prüflauf mit Befund, auch wenn die Kette jetzt schlüssig ist', async () => {
      const tenant = await checkedChain();
      const [setting] = await owner.tenantSetting.findMany({
        where: { tenantId: tenant.id, key: AUDIT_VERIFY_RESULT_SETTING_KEY },
      });
      await owner.tenantSetting.update({
        where: { tenantId_key: { tenantId: tenant.id, key: AUDIT_VERIFY_RESULT_SETTING_KEY } },
        data: {
          value: {
            ...(setting!.value as object),
            ok: false,
            policyBreaks: ['Prüf-Checkpoint passt nicht zur gespeicherten Kette'],
          },
        },
      });
      const run = await verifyChain();
      expect(run.section(tenant)).toMatch(
        /⚠ Letzter Prüflauf {6}: .*mit Befund.*Prüf-Checkpoint passt nicht/,
      );
    }, 60_000);
  });

  it('weist Token aus, die erst lange nach dem Eintrag ausgestellt wurden', async () => {
    const late = await tenantWithEntry(undefined, new Date(Date.now() - 40 * 24 * 60 * 60_000));
    await owner.$executeRaw`
      INSERT INTO audit_seal (tenant_id, seal_date, top_audit_id, top_hash, tsa_response_blob)
      SELECT tenant_id, (occurred_at AT TIME ZONE 'UTC')::date, id, this_hash,
             ${Buffer.from(await tsa.token(late.hash))}
      FROM audit_log WHERE id = ${late.auditId}
    `;
    const intime = await sealed((hash) => tsa.token(hash));
    const run = await verifyChain();
    expect(run.section(late)).toContain('⚠ Spät ausgestellt      : 1 Zeitstempel');
    expect(run.section(late)).toContain('Kette intakt');
    expect(run.section(intime)).not.toContain('Spät ausgestellt');
  }, 60_000);

  describe('Archivsegmente', () => {
    const files = new Map<string, Buffer>();
    let store: Server;

    beforeAll(async () => {
      // Objektspeicher: beantwortet GET /<bucket>/<key> aus `files`.
      store = createServer((request, response) => {
        const body = files.get(decodeURIComponent(new URL(request.url!, 'http://s3').pathname));
        if (!body) return response.writeHead(404).end();
        return response.writeHead(200, { 'content-length': body.length }).end(body);
      });
      await new Promise<void>((resolve) => store.listen(0, '127.0.0.1', resolve));
    });
    afterAll(() => new Promise((resolve) => store.close(resolve)));

    const verifyWithStore = () =>
      verifyChain({ S3_ENDPOINT: `http://127.0.0.1:${(store.address() as AddressInfo).port}` });

    async function rowsOf(tenantId: string): Promise<ArchiveAuditRow[]> {
      const rows = await owner.auditLog.findMany({ where: { tenantId }, orderBy: { id: 'asc' } });
      return rows.map((row) => ({
        ...row,
        prevHash: Buffer.from(row.prevHash),
        thisHash: Buffer.from(row.thisHash),
      }));
    }

    /** Legt Datei und Verzeichniseintrag eines Segments wie audit-rotate an. */
    async function archive(
      tenantId: string,
      rows: ArchiveAuditRow[],
      record: { fromAuditId?: bigint; toAuditId?: bigint; entryCount?: number } = {},
    ): Promise<string> {
      const file = serializeArchive(rows);
      const storageKey = `tenants/${tenantId}/audit-archive/${randomUUID()}.ndjson`;
      files.set(`/archiv/${storageKey}`, file.ndjson);
      await owner.auditArchive.create({
        data: {
          tenantId,
          fromAuditId: record.fromAuditId ?? file.fromAuditId,
          toAuditId: record.toAuditId ?? file.toAuditId,
          fromOccurredAt: file.fromOccurredAt,
          toOccurredAt: file.toOccurredAt,
          entryCount: record.entryCount ?? file.entryCount,
          firstPrevHash: new Uint8Array(file.firstPrevHash),
          lastThisHash: new Uint8Array(file.lastThisHash),
          fileSha256: new Uint8Array(file.fileSha256),
          fileSizeBytes: BigInt(file.ndjson.length),
          storageBucket: 'archiv',
          storageKey,
          // Auch ein nachgemachtes Segment trägt ein gültiges Token über seine Datei.
          tsaResponseBlob: new Uint8Array(await tsa.token(file.fileSha256)),
          tsaStatus: 'STAMPED',
          tsaStampedAt: new Date(),
        },
      });
      return `/archiv/${storageKey}`;
    }

    async function chainOf(entries: number): Promise<Fixture & { rows: ArchiveAuditRow[] }> {
      const tenant = await tenantWithEntry();
      for (let i = 1; i < entries; i++) await addEntry(tenant.id);
      return { ...tenant, rows: await rowsOf(tenant.id) };
    }

    /** Ändert den Inhalt einer Zeile und rechnet die Hashes ab dort schlüssig neu. */
    function forged(rows: ArchiveAuditRow[], index: number): ArchiveAuditRow[] {
      let prevHash = rows[0]!.prevHash;
      return rows.map((row, i) => {
        const after = i === index ? { betrag: 1 } : row.after;
        const event = { ...row, after, prevHash };
        const thisHash = eventHash(prevHash, event);
        prevHash = thisHash;
        return { ...event, thisHash };
      });
    }

    it('bestätigt lückenlos anschließende Segmente', async () => {
      const { rows, ...tenant } = await chainOf(6);
      await archive(tenant.id, rows.slice(0, 2));
      await archive(tenant.id, rows.slice(2, 4));
      const run = await verifyWithStore();
      expect(run.section(tenant)).toContain('Archiv-Segmente: 2');
      expect(run.section(tenant)).toMatch(/✓ Archiv .*, \d+,\d KB\)/);
      expect(run.section(tenant)).not.toContain('✗');
    }, 60_000);

    it('meldet eine nachträglich veränderte Archivdatei', async () => {
      const { rows, ...tenant } = await chainOf(3);
      const path = await archive(tenant.id, rows);
      files.set(path, Buffer.from(files.get(path)!.toString('utf8').replace('SYSTEM', 'STAFF')));
      const run = await verifyWithStore();
      expect(run.section(tenant)).toContain('Datei-SHA-256 stimmt nicht');
      expect(run.code).toBe(1);
    }, 60_000);

    it('meldet eine nachgemachte, in sich schlüssige und neu gestempelte Archivdatei', async () => {
      const { rows, ...tenant } = await chainOf(4);
      await archive(tenant.id, forged(rows, 1));
      const run = await verifyWithStore();
      expect(run.section(tenant)).toContain('Kette intakt');
      expect(run.section(tenant)).toMatch(/✗ Archiv .*weicht von der Audit-Kette ab bei ID/);
      expect(run.code).toBe(1);
    }, 60_000);

    it('meldet ein Segment mit fehlenden Zeilen am Ende', async () => {
      const { rows, ...tenant } = await chainOf(4);
      await archive(tenant.id, rows.slice(0, 3), {
        toAuditId: BigInt(rows[3]!.id),
        entryCount: 4,
      });
      const run = await verifyWithStore();
      expect(run.section(tenant)).toMatch(/✗ Archiv .*Verzeichniseintrag/);
      expect(run.code).toBe(1);
    }, 60_000);

    it('meldet ein fehlendes Segment zwischen zwei vorhandenen', async () => {
      const { rows, ...tenant } = await chainOf(6);
      await archive(tenant.id, rows.slice(0, 2));
      await archive(tenant.id, rows.slice(4, 6));
      const run = await verifyWithStore();
      expect(run.section(tenant)).toMatch(/✗ Archiv .*schließt nicht an/);
      expect(run.code).toBe(1);
    }, 60_000);

    it('meldet das Segment einer fremden Kanzlei und eine fehlende Datei', async () => {
      const foreign = await chainOf(2);
      const swapped = await chainOf(2);
      await archive(swapped.id, foreign.rows, {
        fromAuditId: BigInt(swapped.rows[0]!.id),
        toAuditId: BigInt(swapped.rows[1]!.id),
      });
      const missing = await chainOf(2);
      files.delete(await archive(missing.id, missing.rows));
      const run = await verifyWithStore();
      expect(run.section(swapped)).toMatch(/✗ Archiv .*andere Kanzlei/);
      expect(run.section(missing)).toContain('Datei nicht lesbar');
      expect(run.code).toBe(1);
    }, 60_000);
  });
});
