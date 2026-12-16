// Fachkatalog: ELSTER-PRIVACY-NOTICE-001
// Fachkatalog: AUDIT-HASH-CHAIN-001
//
// Kenntnisnahme des Datenschutzhinweises vor der ersten ELSTER-Nutzung gegen
// echtes PostgreSQL: Die Sperre `requireElsterPrivacyAcknowledgementTx`, die die
// Kontoabfrage in ihrer ersten Transaktion aufruft, die Bestätigung über die
// App-Rolle unter RLS und das Audit-Ereignis in der Hash-Kette. Ersetzt werden
// nur Anmeldung und Logger. Belegt wird:
//   - ohne Bestätigung kein Vorgang, auch nicht für eine zweite Person, wenn
//     die erste bestätigt hat (die Bestätigung gilt je Person);
//   - eine geänderte Fassung verlangt eine neue Bestätigung; eine Bestätigung
//     mit dem Hash der alten Fassung wird abgewiesen;
//   - genau ein Audit-Ereignis je neuer Bestätigung, keines bei Wiederholung.
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { PrismaClient, TenantContext } from '@taxtronik/db';
import { anwendungAbgewiesen } from '@taxtronik/db/testing/db-fehler';

vi.mock('server-only', () => ({}));
vi.mock('@/server/auth/staff', () => ({ staffAuth: async () => null }));
vi.mock('@/server/auth/portal', () => ({ portalAuth: async () => null }));
vi.mock('@/server/logger', () => ({ log: { error: vi.fn(), warn: vi.fn(), info: vi.fn() } }));

import {
  acknowledgeElsterPrivacyNoticeTx,
  ELSTER_PRIVACY_AUDIT_ACTION,
  elsterPrivacyStatusTx,
  noticeSha256,
  requireElsterPrivacyAcknowledgementTx,
  type ElsterPrivacyNoticeState,
} from '../privacy-notice';

const enabled = process.env.DB_TESTS === '1';
if (!enabled && process.env.CI === 'true') {
  throw new Error('DB_TESTS=1 fehlt: in CI wird keine DB-Suite übersprungen.');
}

/** Hinweis in einer Fassung und deren SHA-256, wie ihn der Dialog anzeigt. */
function fassung(text: string): { state: ElsterPrivacyNoticeState; hash: string } {
  const hash = noticeSha256(text);
  return { state: { kind: 'READY', notice: { text, sha256: hash } }, hash };
}

(enabled ? describe : describe.skip)('ELSTER-Kenntnisnahme gegen PostgreSQL', () => {
  // Freigegebene Clients aus @taxtronik/db (prisma-client-guard): Owner nur für
  // Fixtures und das Nachlesen des Audits, alle Prüfungen über die App-Rolle.
  let owner!: PrismaClient;
  let withTenantContext!: typeof import('@taxtronik/db').withTenantContext;
  let disconnect: () => Promise<void> = async () => undefined;
  let tenantId = '';
  let anna = '';
  let leon = '';
  const f1 = fassung(`Testfassung 1 des Hinweises ${randomUUID()}`);
  const f2 = fassung(`Testfassung 2 des Hinweises ${randomUUID()}`);

  const ctx = (actorId: string): TenantContext => ({ tenantId, actorId, actorType: 'STAFF' });

  async function person(name: string): Promise<string> {
    return (
      await owner.staffUser.create({
        data: {
          tenantId,
          email: `elster-${randomUUID()}@example.test`,
          fullName: name,
          passwordHash: 'synthetic',
          roles: { create: [{ role: 'EMPLOYEE' }] },
        },
      })
    ).id;
  }

  const sperre = (actorId: string, state: ElsterPrivacyNoticeState) =>
    withTenantContext(ctx(actorId), (tx) =>
      requireElsterPrivacyAcknowledgementTx(tx, ctx(actorId), state),
    );
  const bestaetige = (actorId: string, hash: string, state: ElsterPrivacyNoticeState) =>
    withTenantContext(ctx(actorId), (tx) =>
      acknowledgeElsterPrivacyNoticeTx(tx, ctx(actorId), { noticeSha256: hash }, state),
    );
  const auditEreignisse = (actorId: string) =>
    owner.auditLog.findMany({
      where: { tenantId, actorId, action: ELSTER_PRIVACY_AUDIT_ACTION },
      orderBy: { id: 'asc' },
    });

  beforeAll(async () => {
    const db = await import('@taxtronik/db');
    owner = db.prismaOwner;
    withTenantContext = db.withTenantContext;
    disconnect = async () => {
      await Promise.all([db.prismaOwner.$disconnect(), db.prisma.$disconnect()]);
    };
    tenantId = (
      await owner.tenant.create({
        data: { slug: `elster-hinweis-${randomUUID()}`, name: 'Kanzlei Muster (ELSTER-Test)' },
      })
    ).id;
    anna = await person('Anna Muster');
    leon = await person('Leon Mustermann');
  });

  // Kanzlei und Bestätigungen bleiben in der Wegwerf-Datenbank: Bestätigungen
  // sind unveränderlich und nicht löschbar (ELSTER-PRIVACY-NOTICE-001).
  afterAll(async () => disconnect(), 60_000);

  it('lässt ohne Bestätigung keinen ELSTER-Vorgang zu', async () => {
    await anwendungAbgewiesen(() => sperre(anna, f1.state), {
      meldung: /Datenschutzhinweis der Finanzverwaltung zur Kenntnis zu nehmen/,
    });
    const status = await withTenantContext(ctx(anna), (tx) =>
      elsterPrivacyStatusTx(tx, ctx(anna), f1.state),
    );
    expect(status).toMatchObject({ problem: null, acknowledgedAt: null });
  });

  it('bestätigt einmal mit genau einem Audit-Ereignis; danach ist der Vorgang frei', async () => {
    const erste = await bestaetige(anna, f1.hash, f1.state);
    expect(erste.created).toBe(true);
    const zweite = await bestaetige(anna, f1.hash, f1.state);
    expect(zweite).toEqual({ acknowledgedAt: erste.acknowledgedAt, created: false });

    await expect(sperre(anna, f1.state)).resolves.toBeUndefined();
    const ereignisse = await auditEreignisse(anna);
    expect(ereignisse).toHaveLength(1);
    expect(ereignisse[0]).toMatchObject({
      resourceType: 'elster_privacy_acknowledgement',
      actorType: 'STAFF',
    });
    // In der Hash-Kette: an den Vorgänger gebunden, eigener SHA-256.
    expect(ereignisse[0]!.thisHash).toHaveLength(32);
    expect(ereignisse[0]!.prevHash).toHaveLength(32);
    expect(ereignisse[0]!.after).toMatchObject({ noticeSha256: f1.hash });

    const status = await withTenantContext(ctx(anna), (tx) =>
      elsterPrivacyStatusTx(tx, ctx(anna), f1.state),
    );
    expect(status.acknowledgedAt).toBe(erste.acknowledgedAt);
  });

  it('gilt nur für die bestätigende Person', async () => {
    await anwendungAbgewiesen(() => sperre(leon, f1.state), {
      meldung: /zur Kenntnis zu nehmen/,
    });
    expect(await auditEreignisse(leon)).toHaveLength(0);
  });

  it('verlangt für eine geänderte Fassung eine neue Bestätigung', async () => {
    await anwendungAbgewiesen(() => sperre(anna, f2.state), {
      meldung: /zur Kenntnis zu nehmen/,
    });
    // Bestätigt wird nur die angezeigte, aktuelle Fassung.
    await anwendungAbgewiesen(() => bestaetige(anna, f1.hash, f2.state), {
      meldung: /inzwischen geändert/,
    });
    const neu = await bestaetige(anna, f2.hash, f2.state);
    expect(neu.created).toBe(true);
    await expect(sperre(anna, f2.state)).resolves.toBeUndefined();
    expect(await auditEreignisse(anna)).toHaveLength(2);
  });

  it('sperrt ohne hinterlegten Hinweis auch nach einer Bestätigung', async () => {
    const fehlt: ElsterPrivacyNoticeState = { kind: 'MISSING', message: 'nicht hinterlegt' };
    await anwendungAbgewiesen(() => sperre(anna, fehlt), { meldung: /nicht hinterlegt/ });
  });
});
