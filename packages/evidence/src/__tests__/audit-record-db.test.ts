// Fachkatalog: AUDIT-HASH-CHAIN-001, ACCESS-TENANT-RLS-001
//
// Einträge derer, die das Protokoll der Kanzlei nicht lesen dürfen (PostgreSQL). Der Kontakt meldet
// sich als taxtronik_portal an und sieht nur seine eigenen Ereignisse, ohne Hashes. Anhängen kann er
// nur über app.audit_record, das Zeit, Vorgänger und Hash selbst bestimmt.
import { imKanzleiprozess, mitGesetztemAkteur } from '@taxtronik/db/testing/portalprozess';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { dbSuite } from '@taxtronik/db/testing/db-suite';
import { dbAbgewiesen } from '@taxtronik/db/testing/db-fehler';
import { prisma, withTenantContext, type TenantContext, type TxClient } from '@taxtronik/db';
import { prismaOwner as owner } from '@taxtronik/db/owner-client';
import { EvidenceService } from '../service';
import { genesisHash } from '../recorder';
import { LocalTimestampAdapter } from '../ports/timestamp';

const hex = (hash: Uint8Array) => Buffer.from(hash).toString('hex');

dbSuite('Anhängen an die Prüfkette (PostgreSQL)', () => {
  const service = new EvidenceService(new LocalTimestampAdapter());

  beforeAll(async () => {
    const [rolle] = await prisma.$queryRaw<Array<{ name: string }>>`SELECT current_user AS name`;
    expect(rolle?.name).toBe('taxtronik_portal');
  });

  afterAll(async () => {
    // Append-only: Die Probe-Kanzleien bleiben in der Wegwerf-Datenbank.
    await Promise.all([owner.$disconnect(), prisma.$disconnect()]);
  });

  interface Kanzlei {
    tenantId: string;
    contactId: string;
  }
  const kanzlei = async (): Promise<Kanzlei> => {
    const { id: tenantId } = await owner.tenant.create({
      data: { slug: `kettenende-${randomUUID()}`, name: 'Kanzlei Beispiel' },
    });
    const { id: clientId } = await owner.client.create({
      data: { tenantId, kind: 'JURPERS', name: 'Beispiel GmbH' },
    });
    const { id: contactId } = await owner.clientContact.create({
      data: { tenantId, clientId, email: `${randomUUID()}@example.test`, fullName: 'Max Muster' },
    });
    return { tenantId, contactId };
  };
  type Art = TenantContext['actorType'];
  const kennung = ({ contactId }: Kanzlei, art: Art) => (art === 'SYSTEM' ? null : contactId);
  const als = <T>(k: Kanzlei, actorType: Art, work: (tx: TxClient) => Promise<T>): Promise<T> => {
    const schreiben = () =>
      withTenantContext({ tenantId: k.tenantId, actorId: kennung(k, actorType), actorType }, work);
    return actorType === 'CLIENT_CONTACT' ? schreiben() : imKanzleiprozess(schreiben);
  };
  const eintragen = (tx: TxClient, k: Kanzlei, actorType: Art, action: string) =>
    service.record(tx, {
      tenantId: k.tenantId,
      actorType,
      actorId: kennung(k, actorType),
      action,
      resourceType: 'test',
      resourceId: randomUUID(),
    });
  const schreibe = (k: Kanzlei, actorType: Art, action: string) =>
    als(k, actorType, (tx) => eintragen(tx, k, actorType, action));
  const pruefung = ({ tenantId }: Kanzlei) =>
    owner.$transaction((tx) => service.verifyChain(tx, tenantId));

  it('hängt das Ereignis eines Kontakts an die Kette an, die er nicht sieht', async () => {
    const k = await kanzlei();
    const erstes = await schreibe(k, 'CLIENT_CONTACT', 'test.portal');
    expect(hex(erstes.prevHash)).toBe(hex(genesisHash(k.tenantId)));
    const zweites = await schreibe(k, 'SYSTEM', 'test.kanzlei');
    expect(await als(k, 'CLIENT_CONTACT', (tx) => tx.auditLog.count())).toBe(1);
    // Auch nach dem eigenen Ereignis zählt das letzte der Kanzlei, nicht das eigene.
    const letztes = await schreibe(k, 'CLIENT_CONTACT', 'test.portal');
    expect(hex(letztes.prevHash)).toBe(hex(zweites.thisHash));
    const folgendes = await schreibe(k, 'SYSTEM', 'test.danach');
    expect(hex(folgendes.prevHash)).toBe(hex(letztes.thisHash));
    expect(await pruefung(k)).toMatchObject({ ok: true });
  });

  it('reiht gleichzeitige Ereignisse des Kontakts und der Kanzlei in eine Kette', async () => {
    const k = await kanzlei();
    await Promise.all(
      Array.from({ length: 8 }, (_, i) =>
        schreibe(k, i % 2 ? 'SYSTEM' : 'CLIENT_CONTACT', 'test.parallel'),
      ),
    );
    const zeilen = await owner.auditLog.findMany({
      where: { tenantId: k.tenantId },
      select: { prevHash: true },
    });
    expect(new Set(zeilen.map((z) => hex(z.prevHash))).size).toBe(8);
    expect(await pruefung(k)).toMatchObject({ ok: true });
  });

  it('nimmt nur Einträge für die eigene Kanzlei und in eigenem Namen an', async () => {
    const [eigene, fremde] = [await kanzlei(), await kanzlei()];
    const versuch = (tenantId: string, actorType: Art, actorId: string | null) => (tx: TxClient) =>
      service.record(tx, {
        tenantId,
        actorType,
        actorId,
        action: 'test.falsch',
        resourceType: 'test',
      });
    const verweigert = {
      sqlState: '42501',
      meldung: 'Prüfkette: Der Eintrag gehört nicht zu Kanzlei und Person des Kontexts',
    };
    const { tenantId, contactId } = eigene;
    for (const [art, ziel] of [
      ['CLIENT_CONTACT', versuch(tenantId, 'STAFF', contactId)],
      ['CLIENT_CONTACT', versuch(tenantId, 'SYSTEM', null)],
      ['CLIENT_CONTACT', versuch(tenantId, 'CLIENT_CONTACT', fremde.contactId)],
      ['CLIENT_CONTACT', versuch(tenantId, 'CLIENT_CONTACT', null)],
      ['CLIENT_CONTACT', versuch(fremde.tenantId, 'CLIENT_CONTACT', contactId)],
      ['STAFF', versuch(tenantId, 'STAFF', fremde.contactId)],
      ['STAFF', versuch(tenantId, 'CLIENT_CONTACT', contactId)],
      ['STAFF', versuch(fremde.tenantId, 'STAFF', contactId)],
      ['SYSTEM', versuch(fremde.tenantId, 'SYSTEM', null)],
    ] as const)
      await dbAbgewiesen(als(eigene, art, ziel), verweigert);
    // Ohne Sitzung nützt es dem Portalprozess nichts, Personal, System oder den Kontakt zu nennen.
    for (const actorType of ['STAFF', 'SYSTEM', 'CLIENT_CONTACT'] as const)
      await dbAbgewiesen(
        mitGesetztemAkteur(
          { tenantId, actorId: contactId, actorType },
          versuch(tenantId, actorType, kennung(eigene, actorType)),
        ),
        verweigert,
      );
    // Ohne Kontext nur die Owner-Verbindung (Anmeldung, Wartung, Worker).
    await dbAbgewiesen(
      versuch(tenantId, 'SYSTEM', null)(prisma as unknown as TxClient),
      verweigert,
    );
    await versuch(tenantId, 'SYSTEM', null)(owner as unknown as TxClient);
    expect(await pruefung(eigene)).toMatchObject({ ok: true });
  });

  it('lässt weder Portal noch Kanzlei Zeile, Zeit, Vorgänger oder Nummer selbst bestimmen', async () => {
    const k = await kanzlei();
    const eigenes = await schreibe(k, 'CLIENT_CONTACT', 'test.portal');
    expect(
      await als(k, 'CLIENT_CONTACT', (tx) => tx.auditLog.findMany({ select: { id: true } })),
    ).toEqual([{ id: eigenes.id }]);
    const anlegen = (art: Art) =>
      `INSERT INTO public.audit_log (tenant_id, actor_type, actor_id, action, resource_type, prev_hash, this_hash)
       VALUES ('${k.tenantId}', '${art}', ${art === 'SYSTEM' ? 'NULL' : `'${k.contactId}'`},
               'test.falsch', 'test', '', '')`;
    for (const [art, ...befehle] of [
      [
        'CLIENT_CONTACT',
        'SELECT this_hash FROM public.audit_log',
        'SELECT ip FROM public.audit_log',
      ],
      ['STAFF'],
      ['SYSTEM'],
    ] as const)
      for (const sql of [
        ...befehle,
        anlegen(art),
        `UPDATE public.audit_log SET action = 'test.anders'`,
        'DELETE FROM public.audit_log',
      ])
        await dbAbgewiesen(
          als(k, art, (tx) => tx.$executeRawUnsafe(sql)),
          { sqlState: '42501', meldung: /permission denied for table audit_log/ },
        );
    for (const art of ['CLIENT_CONTACT', 'STAFF'] as const) {
      await dbAbgewiesen(
        als(k, art, (tx) => tx.$queryRaw`SELECT nextval('audit_log_id_seq')::text`),
        { sqlState: '42501', meldung: /permission denied for sequence audit_log_id_seq/ },
      );
      await dbAbgewiesen(
        als(
          k,
          art,
          (tx) => tx.$queryRaw`
          SELECT app.audit_append(${k.tenantId}::uuid, 'SYSTEM', NULL, 'test.falsch', 'test', NULL)::text`,
        ),
        { sqlState: '42501', meldung: /permission denied for function audit_append/ },
      );
    }
    expect(await pruefung(k)).toMatchObject({ ok: true });
  });
});
