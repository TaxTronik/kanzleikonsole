// Fachkatalog: AUDIT-HASH-CHAIN-001, ACCESS-TENANT-RLS-001
//
// Das Ende der Prüfkette für Akteure, die das Protokoll der Kanzlei nicht lesen dürfen
// (PostgreSQL). Die Probe lässt einem Kontakt nur seine eigenen Ereignisse. Läse record()
// den Vorgänger-Hash mit seinen Rechten, fände es keinen und begänne die Kette neu.
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { dbSuite } from '@taxtronik/db/testing/db-suite';
import { dbAbgewiesen } from '@taxtronik/db/testing/db-fehler';
import { portalprobeAn, portalprobeAus } from '@taxtronik/db/testing/portalrechte';
import {
  prisma,
  prismaOwner as owner,
  withTenantContext,
  type ActorType,
  type TxClient,
} from '@taxtronik/db';
import { EvidenceService, genesisHash } from '../service';
import { LocalTimestampAdapter } from '../ports/timestamp';

const hex = (hash: Uint8Array) => Buffer.from(hash).toString('hex');

dbSuite('Ende der Prüfkette (PostgreSQL)', () => {
  const service = new EvidenceService(new LocalTimestampAdapter());
  const contactId = randomUUID();

  beforeAll(async () => {
    const [rolle] = await prisma.$queryRaw<Array<{ name: string }>>`SELECT current_user AS name`;
    expect(rolle?.name).toBe('taxtronik_app');
    await portalprobeAn();
  });

  afterAll(async () => {
    // Append-only: Die Probe-Kanzleien bleiben in der Wegwerf-Datenbank.
    await portalprobeAus();
    await Promise.all([owner.$disconnect(), prisma.$disconnect()]);
  });

  const kanzlei = async () =>
    (
      await owner.tenant.create({
        data: { slug: `kettenende-${randomUUID()}`, name: 'Kanzlei Beispiel' },
      })
    ).id;
  const als = <T>(
    tenantId: string,
    actorType: ActorType,
    work: (tx: TxClient) => Promise<T>,
  ): Promise<T> =>
    withTenantContext(
      { tenantId, actorId: actorType === 'SYSTEM' ? null : contactId, actorType },
      work,
    );
  const schreibe = (tenantId: string, actorType: ActorType, action: string) =>
    als(tenantId, actorType, (tx) =>
      service.record(tx, {
        tenantId,
        actorType,
        actorId: actorType === 'SYSTEM' ? null : contactId,
        action,
        resourceType: 'test',
        resourceId: randomUUID(),
      }),
    );
  const ende = (tx: Pick<TxClient, '$queryRaw'>, tenantId: string) =>
    tx.$queryRaw<Array<{ last_id: bigint | null; last_hash: Uint8Array | null }>>`
      SELECT * FROM app.audit_chain_head(${tenantId}::uuid)`;
  const pruefung = (tenantId: string) =>
    owner.$transaction((tx) => service.verifyChain(tx, tenantId));

  it('hängt das Ereignis eines Kontakts an die Kette an, die er nicht sieht', async () => {
    const tenantId = await kanzlei();
    await schreibe(tenantId, 'SYSTEM', 'test.eins');
    const zweites = await schreibe(tenantId, 'SYSTEM', 'test.zwei');
    expect(await als(tenantId, 'CLIENT_CONTACT', (tx) => tx.auditLog.count())).toBe(0);

    const eigenes = await schreibe(tenantId, 'CLIENT_CONTACT', 'test.portal');
    expect(hex(eigenes.prevHash)).toBe(hex(zweites.thisHash));
    const folgendes = await schreibe(tenantId, 'SYSTEM', 'test.danach');
    expect(hex(folgendes.prevHash)).toBe(hex(eigenes.thisHash));
    // Auch nach dem eigenen Ereignis zählt das letzte der Kanzlei, nicht das eigene.
    const letztes = await schreibe(tenantId, 'CLIENT_CONTACT', 'test.portal');
    expect(hex(letztes.prevHash)).toBe(hex(folgendes.thisHash));
    expect(await pruefung(tenantId)).toMatchObject({ ok: true });
  });

  it('beginnt nur eine leere Kette mit dem Genesis-Hash', async () => {
    const tenantId = await kanzlei();
    expect(await als(tenantId, 'CLIENT_CONTACT', (tx) => ende(tx, tenantId))).toEqual([
      { last_id: null, last_hash: null },
    ]);
    const erstes = await schreibe(tenantId, 'CLIENT_CONTACT', 'test.portal');
    expect(hex(erstes.prevHash)).toBe(hex(genesisHash(tenantId)));
    const [zeile] = await als(tenantId, 'CLIENT_CONTACT', (tx) => ende(tx, tenantId));
    expect(zeile!.last_id).toBe(erstes.id);
    expect(hex(zeile!.last_hash!)).toBe(hex(erstes.thisHash));
    expect(await pruefung(tenantId)).toMatchObject({ ok: true });
  });

  it('reiht gleichzeitige Ereignisse mehrerer Kontakte in eine Kette', async () => {
    const tenantId = await kanzlei();
    await Promise.all(
      Array.from({ length: 6 }, () => schreibe(tenantId, 'CLIENT_CONTACT', 'test.parallel')),
    );
    const zeilen = await owner.auditLog.findMany({
      where: { tenantId },
      select: { prevHash: true },
    });
    expect(new Set(zeilen.map((z) => hex(z.prevHash))).size).toBe(6);
    expect(await pruefung(tenantId)).toMatchObject({ ok: true });
  });

  it('gibt nur das Ende der eigenen Kette heraus, nie still eine leere', async () => {
    const [eigene, fremde] = [await kanzlei(), await kanzlei()];
    await schreibe(fremde, 'SYSTEM', 'test.eins');
    const verweigert = {
      sqlState: '42501',
      meldung: 'Prüfkette gehört nicht zur Kanzlei des Kontexts',
    };
    for (const art of ['CLIENT_CONTACT', 'STAFF', 'SYSTEM'] as const)
      await dbAbgewiesen(
        als(eigene, art, (tx) => ende(tx, fremde)),
        verweigert,
      );
    // Ohne Kontext nur die Owner-Verbindung (Anmeldung, Wartung, Worker).
    await dbAbgewiesen(ende(prisma, fremde), verweigert);
    expect((await ende(owner, fremde))[0]!.last_id).not.toBeNull();
  });
});
