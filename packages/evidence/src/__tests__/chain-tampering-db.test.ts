// Fachkatalog: AUDIT-HASH-CHAIN-001, AUDIT-RFC3161-ANCHOR-001, AUDIT-VERIFY-ALERT-001
//
// Manipulationsversuche an Kette, Siegeln und Rolling-Ankern gegen echtes
// PostgreSQL mit echten RFC-3161-Token (Mini-CA). Jeder Versuch läuft in einer
// zurückgerollten Transaktion mit abgeschalteten Schutz-Triggern und wird mit
// allen drei Prüfungen gemessen:
//   voll        verifyChain (CLI) und verifyChainInSegments (Prüfseite, Drill);
//               beide müssen dasselbe Ergebnis liefern.
//   Tageslauf   verifyChainWithCheckpoints nach einem sauberen ersten Lauf.
//   manuell     derselbe Lauf mit erzwungener Vollprüfung („Jetzt prüfen“).
//
// Eine Vollprüfung ohne Vorwissen kann weder gelöschte Enden noch geänderte
// Einträge ohne externen Anker erkennen: Der Rest ist in sich schlüssig. Diese
// Fälle sind unten mit voll: 'blind' ausgewiesen; sie findet der Tageslauf über
// seinen Prüf-Checkpoint. CLI und Prüfseite gleichen dafür mit dem gespeicherten
// Prüfergebnis ab (cli-verify-db.test.ts, page-db.test.tsx).
import { createHash, randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { Prisma } from '@prisma/client';
import { PrismaClient } from '@taxtronik/db/prisma-client';
import { createPostgresAdapter, optionalDatabaseUrl } from '@taxtronik/db/prisma-adapter';
import { anchorGenesisHash, anchorPayload, anchorTokenHash } from '../anchor';
import { eventHash, type ChainEvent } from '../chain';
import { verifyTimestampResponse } from '../ports/rfc3161-verify';
import type { TimestampPort, TimestampResult } from '../ports/timestamp';
import { EvidenceService, genesisHash, type VerificationResult } from '../service';
import { verifyChainWithCheckpoints } from '../verify-checkpoint';
import { verifyChainInSegments } from '../verify-segments';
import { createMiniTsa, type MiniTsa } from './mini-tsa';

// Lokal per EVIDENCE_DB_TEST=1, im db-CI-Job per DB_TESTS=1. In CI scheitert die
// Suite ohne Opt-in, statt still übersprungen zu werden.
const enabled = process.env['EVIDENCE_DB_TEST'] === '1' || process.env['DB_TESTS'] === '1';
if (!enabled && process.env['CI'] === 'true') {
  throw new Error(
    'EVIDENCE_DB_TEST=1 oder DB_TESTS=1 fehlt: in CI wird keine DB-Suite übersprungen.',
  );
}

type Tx = Prisma.TransactionClient;

const DAY = 24 * 60 * 60 * 1000;
const KEY = Buffer.alloc(32, 7);
const ROLLBACK = new Error('rollback');
const SMALL = { maxRows: 7, maxAnchors: 2 };

function sha256(value: string): Buffer {
  return createHash('sha256').update(value).digest();
}

/** Zeitstempelstelle mit echten Token der Mini-CA; Prüfung wie im HTTP-Adapter. */
class MiniTsaPort implements TimestampPort {
  readonly mode = 'rfc3161' as const;
  constructor(private readonly tsa: MiniTsa) {}

  async timestamp(payload: Uint8Array): Promise<TimestampResult> {
    return {
      timestampedAt: new Date().toISOString(),
      tsaRequestBlob: Buffer.from('request'),
      tsaResponseBlob: await this.tsa.token(payload),
      tsaSerial: '1',
    };
  }

  async verifyDetailed(payload: Uint8Array, response: Uint8Array | null) {
    if (!response) return { ok: false, trustAnchored: false };
    const r = await verifyTimestampResponse(payload, response, [this.tsa.rootPem]);
    return { ok: r.valid, trustAnchored: r.valid, ...(r.valid ? { genTime: r.genTime } : {}) };
  }

  async verify(payload: Uint8Array, response: Uint8Array | null): Promise<boolean> {
    return (await this.verifyDetailed(payload, response)).ok;
  }
}

interface Scene {
  tx: Tx;
  /** Geprüfte Kanzlei. */
  tenant: string;
  /** Fremde Kanzlei mit gleich aufgebauter Kette. */
  other: string;
  /** Audit-IDs der geprüften Kanzlei, aufsteigend. */
  ids: bigint[];
}

type Verdict = 'Befund' | 'Hinweis' | 'blind';

interface Attack {
  name: string;
  run: (scene: Scene) => Promise<unknown>;
  /** Vollprüfung ohne Vorwissen: Befund, Hinweis (spät ausgestellt) oder blind. */
  voll: Verdict;
  /** Täglicher Lauf nach einem sauberen ersten Lauf. */
  tageslauf: Exclude<Verdict, 'Hinweis'>;
  /** Manueller Lauf mit erzwungener Vollprüfung. */
  manuell: Exclude<Verdict, 'Hinweis'>;
  /** Erwarteter Text im Ergebnis der Vollprüfung. */
  grund?: RegExp;
}

const everywhere = { voll: 'Befund', tageslauf: 'Befund', manuell: 'Befund' } as const;
/** Unterhalb des Prüf-Checkpoints ohne Änderung der Zähler: erst die Vollprüfung findet es. */
const nextFullRun = { voll: 'Befund', tageslauf: 'blind', manuell: 'Befund' } as const;
/** Der Rest ist in sich schlüssig; nur der gespeicherte Prüfstand kennt das Fehlende. */
const needsCheckpoint = { voll: 'blind', tageslauf: 'Befund', manuell: 'Befund' } as const;

const swapContents = (tx: Tx, a: bigint, b: bigint) => tx.$executeRaw`
  UPDATE audit_log l
  SET after = o.after, resource_id = o.resource_id
  FROM (SELECT id, after, resource_id FROM audit_log WHERE id IN (${a}, ${b})) o
  WHERE l.id IN (${a}, ${b}) AND o.id <> l.id
`;

const changeAmount = (tx: Tx, id: bigint) => tx.$executeRaw`
  UPDATE audit_log SET after = jsonb_set(after, '{betrag}', '1') WHERE id = ${id}
`;

/** Rechnet prev_hash und this_hash aller Zeilen in ID-Reihenfolge schlüssig neu. */
async function rechain(tx: Tx, tenant: string): Promise<void> {
  const rows = await tx.$queryRaw<
    Array<{
      id: bigint;
      occurred_at: Date;
      actor_type: ChainEvent['actorType'];
      actor_id: string | null;
      action: string;
      resource_type: string;
      resource_id: string | null;
      before: unknown;
      after: unknown;
    }>
  >`SELECT * FROM audit_log WHERE tenant_id = ${tenant}::uuid ORDER BY id`;
  await tx.$executeRaw`
    UPDATE audit_log SET prev_hash = sha256(convert_to('platzhalter-' || id, 'UTF8'))
    WHERE tenant_id = ${tenant}::uuid
  `;
  let prev: Buffer = genesisHash(tenant);
  for (const r of rows) {
    const hash = eventHash(prev, {
      tenantId: tenant,
      occurredAt: r.occurred_at,
      actorType: r.actor_type,
      actorId: r.actor_id,
      action: r.action,
      resourceType: r.resource_type,
      resourceId: r.resource_id,
      before: r.before,
      after: r.after,
    });
    await tx.$executeRaw`
      UPDATE audit_log SET prev_hash = ${prev}, this_hash = ${hash} WHERE id = ${r.id}
    `;
    prev = hash;
  }
}

async function hashAt(tx: Tx, id: bigint): Promise<Buffer> {
  const rows = await tx.$queryRaw<Array<{ this_hash: Buffer }>>`
    SELECT this_hash FROM audit_log WHERE id = ${id}
  `;
  return Buffer.from(rows[0]!.this_hash);
}

/** Stempelt alle Siegel und Anker über die aktuellen Hashes mit Token von heute neu. */
async function restampAll(tx: Tx, tenant: string, tsa: MiniTsa): Promise<void> {
  const seals = await tx.$queryRaw<Array<{ id: bigint; top_audit_id: bigint }>>`
    SELECT id, top_audit_id FROM audit_seal WHERE tenant_id = ${tenant}::uuid
  `;
  for (const s of seals) {
    const top = await hashAt(tx, s.top_audit_id);
    const token = Buffer.from(await tsa.token(top));
    await tx.$executeRaw`
      UPDATE audit_seal SET top_hash = ${top}, tsa_response_blob = ${token} WHERE id = ${s.id}
    `;
  }
  const anchors = await tx.$queryRaw<
    Array<{ id: bigint; from_audit_id: bigint; top_audit_id: bigint }>
  >`
    SELECT id, from_audit_id, top_audit_id FROM audit_anchor
    WHERE tenant_id = ${tenant}::uuid ORDER BY id
  `;
  await tx.$executeRaw`
    UPDATE audit_anchor SET previous_anchor_hash = sha256(convert_to('platzhalter-' || id, 'UTF8'))
    WHERE tenant_id = ${tenant}::uuid
  `;
  let previous = anchorGenesisHash(tenant);
  for (const a of anchors) {
    const top = await hashAt(tx, a.top_audit_id);
    const token = Buffer.from(
      await tsa.token(
        anchorPayload({
          tenantId: tenant,
          fromAuditId: a.from_audit_id,
          topAuditId: a.top_audit_id,
          topHash: top,
          previousAnchorHash: previous,
        }),
      ),
    );
    const hash = anchorTokenHash(token);
    await tx.$executeRaw`
      UPDATE audit_anchor
      SET top_hash = ${top}, previous_anchor_hash = ${previous}, anchor_hash = ${hash},
          tsa_response_blob = ${token}
      WHERE id = ${a.id}
    `;
    previous = hash;
  }
}

/** Schiebt eine frei erfundene Zeile mit fester ID ein (reines INSERT). */
const insertRow = (tx: Tx, tenant: string, id: bigint) => tx.$executeRaw`
  INSERT INTO audit_log (id, tenant_id, actor_type, action, resource_type, prev_hash, this_hash)
  VALUES (${id}, ${tenant}::uuid, 'SYSTEM', 'invoice.erfunden', 'invoice',
          ${sha256('erfundener Vorgänger')}, ${sha256('erfundener Hash')})
`;

const insertAnchor = (tx: Tx, tenant: string, id: bigint) => tx.$executeRaw`
  INSERT INTO audit_anchor (id, tenant_id, from_audit_id, top_audit_id, top_hash,
    previous_anchor_hash, anchor_hash, tsa_request_blob, tsa_response_blob, tsa_gen_time)
  VALUES (${id}, ${tenant}::uuid, 1, 2, ${sha256('a')}, ${sha256('b')}, ${sha256('c')},
          '\\x00', '\\x00', now())
`;

function attacks(tsa: () => MiniTsa): Attack[] {
  return [
    {
      name: 'Kontrolle: kein Eingriff',
      run: () => Promise.resolve(),
      voll: 'blind',
      tageslauf: 'blind',
      manuell: 'blind',
    },
    // --- Lücke ---------------------------------------------------------------
    {
      name: 'Lücke: Zeile gelöscht',
      run: ({ tx, ids }) => tx.$executeRaw`DELETE FROM audit_log WHERE id = ${ids[7]}`,
      ...everywhere,
    },
    {
      name: 'Lücke: Zeile gelöscht, Nachfolger umgehängt',
      run: async ({ tx, ids }) => {
        const prev = await hashAt(tx, ids[6]!);
        await tx.$executeRaw`DELETE FROM audit_log WHERE id = ${ids[7]}`;
        await tx.$executeRaw`UPDATE audit_log SET prev_hash = ${prev} WHERE id = ${ids[8]}`;
      },
      ...everywhere,
    },
    {
      name: 'Lücke: Zeile gelöscht, Kette schlüssig neu gerechnet',
      run: async ({ tx, tenant, ids }) => {
        await tx.$executeRaw`DELETE FROM audit_log WHERE id = ${ids[7]}`;
        await rechain(tx, tenant);
      },
      ...everywhere,
    },
    {
      name: 'Lücke: Anfang der Kette gelöscht',
      run: ({ tx, tenant, ids }) =>
        tx.$executeRaw`DELETE FROM audit_log WHERE tenant_id = ${tenant}::uuid AND id <= ${ids[4]}`,
      ...everywhere,
    },
    // --- Reihenfolge und Inhalt ----------------------------------------------
    {
      name: 'Reihenfolge: zwei Audit-IDs getauscht',
      run: async ({ tx, ids }) => {
        await tx.$executeRaw`UPDATE audit_log SET id = -1 WHERE id = ${ids[6]}`;
        await tx.$executeRaw`UPDATE audit_log SET id = ${ids[6]} WHERE id = ${ids[7]}`;
        await tx.$executeRaw`UPDATE audit_log SET id = ${ids[7]} WHERE id = -1`;
      },
      ...nextFullRun,
    },
    {
      name: 'Reihenfolge: Inhalte zweier Zeilen getauscht',
      run: ({ tx, ids }) => swapContents(tx, ids[6]!, ids[7]!),
      ...nextFullRun,
    },
    {
      name: 'Reihenfolge: zwei noch nicht verankerte Zeilen getauscht, neu gerechnet',
      run: async ({ tx, tenant, ids }) => {
        await swapContents(tx, ids.at(-2)!, ids.at(-1)!);
        await rechain(tx, tenant);
      },
      ...needsCheckpoint,
    },
    {
      name: 'Inhalt: Betrag geändert',
      run: ({ tx, ids }) => changeAmount(tx, ids[3]!),
      ...nextFullRun,
    },
    {
      name: 'Inhalt: Betrag geändert, Kette schlüssig neu gerechnet',
      run: async ({ tx, tenant, ids }) => {
        await changeAmount(tx, ids[3]!);
        await rechain(tx, tenant);
      },
      ...everywhere,
    },
    {
      name: 'Inhalt: geändert, neu gerechnet, alle Siegel und Anker heute neu gestempelt',
      run: async ({ tx, tenant, ids }) => {
        await changeAmount(tx, ids[3]!);
        await rechain(tx, tenant);
        await restampAll(tx, tenant, tsa());
      },
      voll: 'Hinweis',
      tageslauf: 'Befund',
      manuell: 'Befund',
    },
    // --- fremde Kanzlei ------------------------------------------------------
    {
      name: 'fremde Kanzlei: eigene Zeile abgegeben',
      run: ({ tx, other, ids }) =>
        tx.$executeRaw`UPDATE audit_log SET tenant_id = ${other}::uuid WHERE id = ${ids[7]}`,
      ...everywhere,
    },
    {
      name: 'fremde Kanzlei: fremde Zeile ans Ende gehängt',
      run: ({ tx, tenant, other, ids }) => tx.$executeRaw`
        UPDATE audit_log SET tenant_id = ${tenant}::uuid, id = ${ids.at(-1)! + BigInt(1_000_000)}
        WHERE id = (SELECT max(id) FROM audit_log WHERE tenant_id = ${other}::uuid)
      `,
      ...everywhere,
    },
    {
      name: 'fremde Kanzlei: fremde Siegel eingesetzt',
      run: async ({ tx, tenant, other }) => {
        await tx.$executeRaw`DELETE FROM audit_seal WHERE tenant_id = ${tenant}::uuid`;
        await tx.$executeRaw`
          UPDATE audit_seal SET tenant_id = ${tenant}::uuid WHERE tenant_id = ${other}::uuid
        `;
      },
      ...nextFullRun,
    },
    {
      name: 'fremde Kanzlei: fremde Ankerkette eingesetzt',
      run: async ({ tx, tenant, other }) => {
        await tx.$executeRaw`DELETE FROM audit_anchor WHERE tenant_id = ${tenant}::uuid`;
        await tx.$executeRaw`
          UPDATE audit_anchor SET tenant_id = ${tenant}::uuid WHERE tenant_id = ${other}::uuid
        `;
      },
      ...everywhere,
    },
    {
      name: 'fremde Kanzlei: vollständige fremde Kette samt Siegeln und Ankern',
      run: async ({ tx, tenant, other }) => {
        await tx.$executeRaw`DELETE FROM audit_anchor WHERE tenant_id = ${tenant}::uuid`;
        await tx.$executeRaw`DELETE FROM audit_seal WHERE tenant_id = ${tenant}::uuid`;
        await tx.$executeRaw`DELETE FROM audit_log WHERE tenant_id = ${tenant}::uuid`;
        await tx.$executeRaw`UPDATE audit_log SET tenant_id = ${tenant}::uuid WHERE tenant_id = ${other}::uuid`;
        await tx.$executeRaw`UPDATE audit_seal SET tenant_id = ${tenant}::uuid WHERE tenant_id = ${other}::uuid`;
        await tx.$executeRaw`UPDATE audit_anchor SET tenant_id = ${tenant}::uuid WHERE tenant_id = ${other}::uuid`;
      },
      ...everywhere,
    },
    // --- Siegel --------------------------------------------------------------
    {
      name: 'Siegel: Token zweier Tage vertauscht',
      run: ({ tx, tenant }) => tx.$executeRaw`
        UPDATE audit_seal s SET tsa_response_blob = o.tsa_response_blob
        FROM (SELECT id, tsa_response_blob FROM audit_seal
              WHERE tenant_id = ${tenant}::uuid ORDER BY id LIMIT 2) o
        WHERE s.id <> o.id
          AND s.id IN (SELECT id FROM audit_seal WHERE tenant_id = ${tenant}::uuid ORDER BY id LIMIT 2)
      `,
      ...nextFullRun,
      grund: /TSA-Verifikation/,
    },
    {
      name: 'Siegel: Token entfernt',
      run: ({ tx, tenant }) => tx.$executeRaw`
        UPDATE audit_seal SET tsa_response_blob = NULL
        WHERE id = (SELECT min(id) FROM audit_seal WHERE tenant_id = ${tenant}::uuid)
      `,
      ...nextFullRun,
    },
    {
      name: 'Siegel: auf einen anderen Tag umdatiert',
      run: ({ tx, tenant }) => tx.$executeRaw`
        UPDATE audit_seal SET seal_date = seal_date - 300
        WHERE id = (SELECT min(id) FROM audit_seal WHERE tenant_id = ${tenant}::uuid)
      `,
      ...nextFullRun,
      grund: /nicht zum versiegelten Tag/,
    },
    {
      name: 'Siegel: altes Siegel als Siegel eines neuen Tages eingefügt (nur INSERT)',
      run: ({ tx, tenant }) => tx.$executeRaw`
        INSERT INTO audit_seal (tenant_id, seal_date, top_audit_id, top_hash, tsa_response_blob)
        SELECT tenant_id, current_date + 30, top_audit_id, top_hash, tsa_response_blob
        FROM audit_seal
        WHERE id = (SELECT min(id) FROM audit_seal WHERE tenant_id = ${tenant}::uuid)
      `,
      ...everywhere,
      grund: /nicht zum versiegelten Tag/,
    },
    {
      name: 'Siegel: gelöscht',
      run: ({ tx, tenant }) => tx.$executeRaw`
        DELETE FROM audit_seal
        WHERE id = (SELECT min(id) FROM audit_seal WHERE tenant_id = ${tenant}::uuid)
      `,
      ...needsCheckpoint,
    },
    {
      name: 'Siegel: gleicher Hash, Token von heute',
      run: async ({ tx, tenant }) => {
        const seals = await tx.$queryRaw<Array<{ id: bigint; top_hash: Buffer }>>`
          SELECT id, top_hash FROM audit_seal WHERE tenant_id = ${tenant}::uuid ORDER BY id LIMIT 1
        `;
        const token = Buffer.from(await tsa().token(seals[0]!.top_hash));
        await tx.$executeRaw`
          UPDATE audit_seal SET tsa_response_blob = ${token} WHERE id = ${seals[0]!.id}
        `;
      },
      // Der Inhalt ist weiter bestätigt, nur nicht mehr zum damaligen Zeitpunkt.
      voll: 'Hinweis',
      tageslauf: 'blind',
      manuell: 'blind',
    },
    // --- Rolling-Anker -------------------------------------------------------
    {
      name: 'Anker: Token zweier Anker vertauscht',
      run: ({ tx, tenant }) => tx.$executeRaw`
        UPDATE audit_anchor s SET tsa_response_blob = o.tsa_response_blob
        FROM (SELECT id, tsa_response_blob FROM audit_anchor
              WHERE tenant_id = ${tenant}::uuid ORDER BY id LIMIT 2) o
        WHERE s.id <> o.id
          AND s.id IN (SELECT id FROM audit_anchor WHERE tenant_id = ${tenant}::uuid ORDER BY id LIMIT 2)
      `,
      ...nextFullRun,
    },
    {
      name: 'Anker: letzter gelöscht',
      run: ({ tx, tenant }) => tx.$executeRaw`
        DELETE FROM audit_anchor
        WHERE id = (SELECT max(id) FROM audit_anchor WHERE tenant_id = ${tenant}::uuid)
      `,
      ...needsCheckpoint,
    },
    {
      name: 'Anker: ungültiger Anker mit negativer ID eingeschoben',
      run: ({ tx, tenant }) => insertAnchor(tx, tenant, BigInt(-7)),
      ...everywhere,
    },
    {
      name: 'Anker: ungültiger Anker mit ID 0 eingeschoben',
      run: ({ tx, tenant }) => insertAnchor(tx, tenant, BigInt(0)),
      ...everywhere,
    },
    // --- abgeschnittenes Ende ------------------------------------------------
    {
      name: 'Ende: letzte, noch nicht verankerte Zeile gelöscht',
      run: ({ tx, ids }) => tx.$executeRaw`DELETE FROM audit_log WHERE id = ${ids.at(-1)}`,
      ...needsCheckpoint,
    },
    {
      name: 'Ende: bis unter den letzten Anker gelöscht',
      run: ({ tx, tenant, ids }) => tx.$executeRaw`
        DELETE FROM audit_log WHERE tenant_id = ${tenant}::uuid AND id >= ${ids.at(-3)}
      `,
      ...everywhere,
    },
    {
      name: 'Ende: Zeilen samt ihren Ankern und Siegeln gelöscht',
      run: async ({ tx, tenant, ids }) => {
        const tip = ids[8]!;
        await tx.$executeRaw`DELETE FROM audit_log WHERE tenant_id = ${tenant}::uuid AND id > ${tip}`;
        await tx.$executeRaw`DELETE FROM audit_anchor WHERE tenant_id = ${tenant}::uuid AND top_audit_id > ${tip}`;
        await tx.$executeRaw`DELETE FROM audit_seal WHERE tenant_id = ${tenant}::uuid AND top_audit_id > ${tip}`;
      },
      ...needsCheckpoint,
    },
    // --- eingeschleuste Zeilen vor dem Kettenanfang --------------------------
    ...[BigInt(-5), BigInt(0), -(BigInt(2) ** BigInt(63))].map((id) => ({
      name: `Einschub: Zeile mit Audit-ID ${id} (nur INSERT)`,
      run: ({ tx, tenant }: Scene) => insertRow(tx, tenant, id),
      ...everywhere,
    })),
    {
      name: 'Einschub: Zeile mit der höchsten möglichen Audit-ID (nur INSERT)',
      run: ({ tx, tenant }) => insertRow(tx, tenant, BigInt(2) ** BigInt(63) - BigInt(1)),
      ...everywhere,
    },
  ];
}

function describeResult(r: VerificationResult): string {
  return JSON.stringify(r, (_key, value: unknown) =>
    typeof value === 'bigint' ? value.toString() : value,
  );
}

(enabled ? describe : describe.skip)('Manipulation der Prüfkette (PostgreSQL, echte Token)', () => {
  const owner = new PrismaClient({
    // Schutz-Trigger abschalten darf nur die Verwaltungsrolle (CI: eigene URL).
    adapter: createPostgresAdapter(
      optionalDatabaseUrl(process.env['EVIDENCE_DB_ADMIN_URL'] ?? process.env['DATABASE_URL']),
    ),
  });
  let tsa: MiniTsa;
  let service: EvidenceService;

  beforeAll(async () => {
    tsa = await createMiniTsa();
    service = new EvidenceService(new MiniTsaPort(tsa));
  }, 60_000);

  afterAll(async () => {
    await owner.$disconnect();
  });

  async function record(tx: Tx, tenantId: string, count: number): Promise<void> {
    for (let i = 0; i < count; i++) {
      await service.record(tx, {
        tenantId,
        actorType: 'SYSTEM',
        actorId: null,
        action: 'test.manipulation',
        resourceType: 'test',
        resourceId: String(i),
        after: { nummer: i, betrag: 100 + i },
      });
    }
  }

  /** Drei versiegelte und verankerte Vortage, danach heute 3 verankerte und 2 offene Einträge. */
  async function buildChain(tx: Tx): Promise<string> {
    const { id } = await tx.tenant.create({
      data: { slug: `manipulation-${randomUUID()}`, name: 'Manipulationstest' },
    });
    const now = Date.now();
    try {
      for (const [daysAgo, count] of [
        [4, 5],
        [3, 4],
        [2, 6],
      ] as const) {
        const day = new Date(now - daysAgo * DAY);
        vi.useFakeTimers({ toFake: ['Date'], now: day });
        await record(tx, id, count);
        await service.anchorLatest(tx, id);
        vi.setSystemTime(day.getTime() + DAY);
        await service.sealDay(tx, id, day);
      }
    } finally {
      vi.useRealTimers();
    }
    await record(tx, id, 3);
    await service.anchorLatest(tx, id);
    await record(tx, id, 2);
    return id;
  }

  async function daily(
    tx: Tx,
    tenantId: string,
    previous: VerificationResult | null,
    forceFullVerify = false,
  ): Promise<VerificationResult> {
    return verifyChainWithCheckpoints(service, (work) => work(tx), tenantId, {
      checkpointKey: KEY,
      fullVerifyIntervalMs: 7 * DAY,
      fullVerifyBudgetMs: 60_000,
      forceFullVerify,
      segmentLimits: SMALL,
      progressAnchor: previous?.incremental?.progressAnchor ?? null,
    });
  }

  /** Baut beide Ketten, prüft den sauberen Stand und führt den Eingriff aus. */
  async function scenario(attack: Attack['run'], check: (s: Scene) => Promise<void>) {
    try {
      await owner.$transaction(
        async (tx) => {
          const other = await buildChain(tx);
          const tenant = await buildChain(tx);
          const rows = await tx.$queryRaw<Array<{ id: bigint }>>`
            SELECT id FROM audit_log WHERE tenant_id = ${tenant}::uuid ORDER BY id
          `;
          const scene: Scene = { tx, tenant, other, ids: rows.map((r) => r.id) };
          const clean = await fullCheck(tx, tenant);
          expect(clean.ok, describeResult(clean)).toBe(true);
          expect(clean.lateTimestamps).toBeUndefined();
          const first = await daily(tx, tenant, null);
          expect(first.ok, describeResult(first)).toBe(true);
          lastDaily = first;
          await tx.$executeRaw`SET LOCAL session_replication_role = replica`;
          await attack(scene);
          await tx.$executeRaw`SET LOCAL session_replication_role = origin`;
          await check(scene);
          throw ROLLBACK;
        },
        { timeout: 120_000, maxWait: 20_000 },
      );
    } catch (error) {
      if (error !== ROLLBACK) throw error;
    }
  }
  let lastDaily: VerificationResult | null = null;

  /** CLI-Prüfung und Abschnittsprüfung; beide müssen übereinstimmen. */
  async function fullCheck(tx: Tx, tenantId: string): Promise<VerificationResult> {
    const chain = await service.verifyChain(tx, tenantId);
    const segments = await verifyChainInSegments(service, (work) => work(tx), tenantId, {
      segmentLimits: { ...SMALL, maxSeals: 1 },
    });
    expect(segments).toEqual(chain);
    return chain;
  }

  /** Setzt die Checkpoints zurück, damit Tageslauf und manueller Lauf denselben Ausgangsstand haben. */
  async function withSavepoint<T>(tx: Tx, work: () => Promise<T>): Promise<T> {
    await tx.$executeRaw`SAVEPOINT pruefung`;
    try {
      return await work();
    } finally {
      await tx.$executeRaw`ROLLBACK TO SAVEPOINT pruefung`;
    }
  }

  function verdict(r: VerificationResult): Verdict {
    if (!r.ok) return 'Befund';
    return r.lateTimestamps ? 'Hinweis' : 'blind';
  }

  it.each(attacks(() => tsa))(
    '$name → voll: $voll, Tageslauf: $tageslauf, manuell: $manuell',
    async (attack) => {
      await scenario(attack.run, async ({ tx, tenant }) => {
        const full = await fullCheck(tx, tenant);
        const next = await withSavepoint(tx, () => daily(tx, tenant, lastDaily));
        const manual = await withSavepoint(tx, () => daily(tx, tenant, lastDaily, true));
        // Ohne Befund muss der manuelle Lauf die Kette ganz nachgerechnet haben.
        if (manual.ok) expect(manual.incremental?.mode).toBe('full');
        expect({
          voll: verdict(full),
          tageslauf: next.ok ? 'blind' : 'Befund',
          manuell: manual.ok ? 'blind' : 'Befund',
        }).toEqual({
          voll: attack.voll,
          tageslauf: attack.tageslauf,
          manuell: attack.manuell,
        });
        if (attack.grund) expect(describeResult(full)).toMatch(attack.grund);
      });
    },
    120_000,
  );
});
