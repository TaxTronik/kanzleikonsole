// Fachkatalog: AUDIT-ARCHIVE-001, AUDIT-HASH-CHAIN-001, ACCESS-TENANT-RLS-001
//
// Ein übernommener Portalprozess wählt Zeitpunkt und Hash seiner Protokolleinträge selbst.
// Die wöchentliche Archivierung darf dadurch weder frische Einträge der Kanzlei vorziehen
// (im Modus HARD löscht sie danach) noch auf Dauer stehen bleiben. Echte Kette und
// Datenbank; Object Store im Speicher, keine TSA. Nur mit DB_TESTS=1.

import { randomUUID } from 'node:crypto';
import { Readable } from 'node:stream';
import { GetObjectCommand, HeadObjectCommand, PutObjectCommand } from '@aws-sdk/client-s3';
import { afterAll, beforeEach, expect, it, vi } from 'vitest';
import { dbSuite } from '@taxtronik/db/testing/db-suite';
import { alsPortalkontakt, portalClient } from '@taxtronik/db/testing/portalanmeldung';
import type { Prisma } from '@prisma/client';

const h = vi.hoisted(() => ({ tenants: [] as string[], objects: new Map<string, Buffer>() }));

vi.mock('bullmq', () => import('./mocks/bullmq'));
vi.mock('../../queues', () => ({ connection: {} }));
vi.mock('../../maintenance-backlog', () => ({
  recordMaintenanceBacklog: async () => ({ count: 0 }),
}));
vi.mock('../../logger', () => ({
  log: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));
vi.mock('../../tsa-port', () => ({
  resolveTsa: async () => ({ url: null, port: { mode: 'self' } }),
}));
vi.mock('@taxtronik/storage', () => ({
  gobdRetentionUntil: () => new Date('2099-12-31T23:59:59.000Z'),
  s3: {
    send: async (command: unknown) => {
      if (command instanceof PutObjectCommand) {
        h.objects.set(command.input.Key!, command.input.Body as Buffer);
        return {};
      }
      const { Key } = (command as GetObjectCommand | HeadObjectCommand).input;
      const bytes = h.objects.get(Key!);
      if (!bytes) throw Object.assign(new Error('NotFound'), { name: 'NotFound' });
      return command instanceof GetObjectCommand
        ? { Body: Readable.from([bytes]), ContentLength: bytes.length }
        : {};
    },
  },
}));
vi.mock('@taxtronik/db/owner-client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@taxtronik/db/owner-client')>();
  const { guardOwnerClient } = await import('../../__tests__/app-role-db');
  return {
    ...actual,
    prismaOwner: guardOwnerClient(
      actual.prismaOwner,
      [
        'tenant.findMany',
        ...['aggregate', 'findMany', 'count', 'findFirst'].map((name) => `auditLog.${name}`),
        ...['findFirst', 'findMany', 'create', 'count'].map((name) => `auditArchive.${name}`),
      ],
      { 'tenant.findMany': (async () => h.tenants.map((id) => ({ id }))) as never },
    ),
  };
});

import { auditFixturesEntfernen } from '@taxtronik/db/testing/audit-aufraeumen';
import { EvidenceService, LocalTimestampAdapter } from '@taxtronik/evidence';
import { createTenantFixture, type Owner } from '../../__tests__/app-role-db';
import { processors } from './mocks/bullmq';
import '../audit-rotate';

const evidence = new EvidenceService(new LocalTimestampAdapter());
const TAG_MS = 24 * 60 * 60 * 1000;
const angelegt: string[] = [];

dbSuite('Archivierung des Protokolls nach Einträgen aus dem Portalprozess', () => {
  const portal = portalClient();
  let owner: Owner;
  let kanzlei = '';
  let kontakt = '';

  const alsKontakt = (lauf: (tx: Prisma.TransactionClient) => Promise<unknown>) =>
    alsPortalkontakt(portal, owner, kontakt, lauf);
  const eintrag = (tx: Prisma.TransactionClient, actorType: 'SYSTEM' | 'CLIENT_CONTACT') =>
    evidence.record(tx, {
      tenantId: kanzlei,
      actorType,
      actorId: actorType === 'SYSTEM' ? null : kontakt,
      action: 'test.protokoll',
      resourceType: 'test',
    });
  const kanzleieintrag = () => owner.$transaction((tx) => eintrag(tx, 'SYSTEM'));
  async function archiviert(spaeterMs: number): Promise<number> {
    vi.useFakeTimers({ toFake: ['Date'], now: Date.now() + spaeterMs });
    try {
      await processors.get('audit-rotate')!({ data: {}, attemptsMade: 2, opts: { attempts: 3 } });
    } catch {
      // Der Lauf darf scheitern; es zählt, was archiviert ist.
    } finally {
      vi.useRealTimers();
    }
    const archive = await owner.auditArchive.findMany({
      where: { tenantId: kanzlei },
      select: { entryCount: true },
    });
    return archive.reduce((summe, zeile) => summe + zeile.entryCount, 0);
  }

  beforeEach(async () => {
    owner = (
      await vi.importActual<typeof import('@taxtronik/db/owner-client')>(
        '@taxtronik/db/owner-client',
      )
    ).prismaOwner;
    kanzlei = await createTenantFixture(owner, 'portal-protokoll');
    angelegt.push(kanzlei);
    h.tenants = [kanzlei];
    const { id: clientId } = await owner.client.create({
      data: { tenantId: kanzlei, kind: 'JURPERS', name: 'Beispiel GmbH' },
      select: { id: true },
    });
    kontakt = randomUUID();
    await owner.clientContact.create({
      data: {
        id: kontakt,
        tenantId: kanzlei,
        clientId,
        email: `${kontakt}@example.test`,
        fullName: 'Max Beispiel',
      },
    });
    for (let i = 0; i < 3; i++) await kanzleieintrag();
  });
  afterAll(async () => {
    await portal.$disconnect();
    await auditFixturesEntfernen(angelegt);
  });

  it('zieht frische Einträge nach einem rückdatierten Eintrag nicht vor', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2001-01-01T00:00:00.000Z') });
    await alsKontakt((tx) => eintrag(tx, 'CLIENT_CONTACT')).finally(() => vi.useRealTimers());

    expect(await archiviert(0)).toBe(0);
  });

  it('läuft nach einem Eintrag mit falschem Hash weiter', async () => {
    const [ende] = await owner.auditLog.findMany({
      where: { tenantId: kanzlei },
      orderBy: { id: 'desc' },
      take: 1,
    });
    await alsKontakt(
      (tx) => tx.$executeRaw`
        INSERT INTO public.audit_log (tenant_id, occurred_at, actor_type, actor_id, action, resource_type,
                               prev_hash, this_hash)
        VALUES (${kanzlei}::uuid, now(), 'CLIENT_CONTACT', ${kontakt}::uuid, 'test.protokoll', 'test',
                ${ende!.thisHash}, ${new Uint8Array(32)})`,
      // Eine Ablehnung durch die Datenbank ist genau der Sollzustand.
    ).catch(() => undefined);
    await alsKontakt((tx) => eintrag(tx, 'CLIENT_CONTACT'));

    expect(await archiviert(100 * TAG_MS)).toBeGreaterThanOrEqual(4);
  });
});
