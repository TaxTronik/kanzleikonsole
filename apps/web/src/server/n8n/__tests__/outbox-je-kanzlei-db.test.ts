// Fachkatalog: ACCESS-TENANT-RLS-001
//
// Die Outbox schreibt die App-Rolle im SYSTEM-Kontext der Kanzlei. Der fachliche
// Schlüssel eines Ereignisses gilt je Kanzlei: Dieselbe Kennung in zwei Kanzleien
// ergibt zwei Ereignisse, innerhalb einer Kanzlei genau eines.
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { dbSuite } from '@taxtronik/db/testing/db-suite';

const h = vi.hoisted(() => ({ add: vi.fn(), error: vi.fn() }));
vi.mock('@/server/logger', () => ({ log: { error: h.error, warn: vi.fn(), info: vi.fn() } }));
vi.mock('../queue', () => ({ getN8nDeliverQueue: () => ({ add: h.add }) }));

import { prismaOwner as owner } from '@taxtronik/db/owner-client';
import { emitN8nEvent } from '../emit';

dbSuite('n8n-Outbox je Kanzlei (PostgreSQL)', () => {
  const kanzleien: string[] = [];
  const ereignisse = (tenantId: string) =>
    owner.n8nOutbox.findMany({
      where: { tenantId },
      select: { id: true, tenantId: true, dedupeKey: true, status: true, payload: true },
      orderBy: { createdAt: 'asc' },
    });
  const melden = (tenantId: string, dedupeKey?: string) =>
    emitN8nEvent('request.closed', { tenantId }, { tenantId, dedupeKey });

  beforeAll(async () => {
    for (const name of ['Kanzlei Beispiel', 'Kanzlei Muster'])
      kanzleien.push(
        (await owner.tenant.create({ data: { slug: `outbox-${randomUUID()}`, name } })).id,
      );
  });
  beforeEach(async () => {
    vi.clearAllMocks();
    await owner.n8nOutbox.deleteMany({ where: { tenantId: { in: kanzleien } } });
  });
  afterAll(() => owner.$disconnect());

  it('gleicher Schlüssel in zwei Kanzleien: zwei Ereignisse, jedes bei seiner Kanzlei', async () => {
    const schluessel = `antrag:${randomUUID()}`;
    const ergebnisse = [];
    for (const tenantId of kanzleien) ergebnisse.push(await melden(tenantId, schluessel));

    expect(new Set(ergebnisse.map(({ eventId }) => eventId)).size).toBe(2);
    for (const [i, tenantId] of kanzleien.entries())
      expect(await ereignisse(tenantId)).toMatchObject([
        { id: ergebnisse[i]!.eventId, dedupeKey: schluessel, payload: { tenantId } },
      ]);
    expect(h.error).not.toHaveBeenCalled();
  });

  it('gleichzeitige Wiederholungen in einer Kanzlei ergeben ein Ereignis', async () => {
    const [tenantId] = kanzleien as [string];
    const schluessel = `antrag:${randomUUID()}`;
    const ergebnisse = await Promise.all(
      Array.from({ length: 6 }, () => melden(tenantId, schluessel)),
    );
    const zeilen = await ereignisse(tenantId);
    expect(zeilen).toHaveLength(1);
    expect(new Set(ergebnisse.map(({ eventId }) => eventId))).toEqual(new Set([zeilen[0]!.id]));
    expect(ergebnisse.map(({ status }) => status)).not.toContain('WRITE_FAILED');
    expect(h.error).not.toHaveBeenCalled();
  });

  it('ohne Schlüssel bleibt jedes Ereignis eigenständig', async () => {
    const [tenantId] = kanzleien as [string];
    await melden(tenantId);
    await melden(tenantId);
    expect(await ereignisse(tenantId)).toHaveLength(2);
  });

  it('eine unbekannte Kanzlei schreibt nichts und meldet es', async () => {
    const fremd = randomUUID();
    await expect(melden(fremd, 'antrag:probe')).resolves.toMatchObject({
      eventId: null,
      status: 'WRITE_FAILED',
    });
    expect(await ereignisse(fremd)).toEqual([]);
    expect(h.error).toHaveBeenCalledOnce();
  });
});
