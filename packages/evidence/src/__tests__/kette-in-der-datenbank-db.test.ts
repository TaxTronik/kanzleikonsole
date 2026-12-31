// Fachkatalog: AUDIT-HASH-CHAIN-001
//
// Die Datenbank hängt Einträge an die Prüfkette (app.audit_append); packages/evidence rechnet sie
// unabhängig davon nach. Beide müssen jeden Inhalt gleich schreiben, sonst gilt die Kette der
// Kanzlei als gebrochen.
import { randomUUID } from 'node:crypto';
import * as fc from 'fast-check';
import { afterAll, expect, it } from 'vitest';
import { dbSuite } from '@taxtronik/db/testing/db-suite';
import { ohneSchutztrigger } from '@taxtronik/db/testing/admin-verbindung';
import { dbAbgewiesen } from '@taxtronik/db/testing/db-fehler';
import { prisma, type TxClient } from '@taxtronik/db';
import { prismaOwner as owner } from '@taxtronik/db/owner-client';
import { canonicalJson } from '../canonical-json';
import { LocalTimestampAdapter } from '../ports/timestamp';
import { genesisHash } from '../recorder';
import { EvidenceService } from '../service';
import vektoren from './fixtures/pruefkette-format.json';

const hex = (hash: Uint8Array) => Buffer.from(hash).toString('hex');
const service = new EvidenceService(new LocalTimestampAdapter());

dbSuite('Prüfkette aus der Datenbank (PostgreSQL)', () => {
  afterAll(async () => {
    // Append-only: Die Probe-Kanzleien bleiben in der Wegwerf-Datenbank.
    await Promise.all([owner.$disconnect(), prisma.$disconnect()]);
  });

  const kanzlei = async () =>
    (
      await owner.tenant.create({
        data: { slug: `kette-db-${randomUUID()}`, name: 'Kanzlei Beispiel' },
      })
    ).id;
  // Nur Datenbankfunktionen dürfen anhängen; hier ruft sie der Verwalter der Testdatenbank.
  const inKanzlei = <T>(tenantId: string, work: (tx: TxClient) => Promise<T>) =>
    ohneSchutztrigger(async (tx) => {
      await tx.$queryRaw`SELECT set_config('app.current_tenant_id', ${tenantId}, true)`;
      return work(tx as unknown as TxClient);
    });
  const anhaengen = (tx: TxClient, action: string, before: unknown, after: unknown) =>
    tx.$queryRaw`
      SELECT app.audit_append_guest(${action}, 'gwg_onboarding_invite', 'r-1',
        ${before === null ? null : JSON.stringify(before)}::jsonb,
        ${after === null ? null : JSON.stringify(after)}::jsonb,
        '192.0.2.1'::inet, 'Testbrowser')::text`;
  const aufzeichnen = (tenantId: string, action: string) =>
    owner.$transaction((tx) =>
      service.record(tx, {
        tenantId,
        actorType: 'SYSTEM',
        actorId: null,
        action,
        resourceType: 'test',
      }),
    );
  const pruefung = (tenantId: string) =>
    owner.$transaction((tx) => service.verifyChain(tx, tenantId));
  const kanonisch = async (werte: unknown[]) =>
    (
      await ohneSchutztrigger(
        (tx) =>
          tx.$queryRaw<Array<{ text: string }>>`
          SELECT app.audit_canonical_json(wert) AS text
            FROM jsonb_array_elements(${JSON.stringify(werte)}::jsonb) WITH ORDINALITY t(wert, nummer)
           ORDER BY nummer`,
      )
    ).map(({ text }) => text);

  // PostgreSQL speichert kein U+0000; der übrige Text bleibt geprüft.
  const ohneNull = (text: string) => text.replaceAll('\\u0000', '');

  it.each(vektoren.kanonisch)('kanonisiert wie die Prüfung: $name', async (vektor) => {
    const eingabe = JSON.parse(ohneNull(JSON.stringify(vektor.eingabe))) as unknown;
    expect(await kanonisch([eingabe])).toEqual([ohneNull(vektor.ausgabe)]);
  });

  it('kanonisiert beliebige Inhalte wie die Prüfung', async () => {
    const zeichen = fc.string({ unit: 'binary', maxLength: 6 });
    const schluessel = fc.oneof(zeichen, fc.nat().map(String), fc.constantFrom('__proto__', '01'));
    const { wert } = fc.letrec((baum) => ({
      wert: fc.oneof(
        { maxDepth: 4 },
        fc.double({ noNaN: true, noDefaultInfinity: true }),
        fc.maxSafeInteger(),
        zeichen,
        fc.constantFrom(null, true, false, 1e21, 1e-7, 123456789012345680000),
        fc.array(baum('wert'), { maxLength: 4 }),
        fc.dictionary(schluessel, baum('wert'), { maxKeys: 6 }),
      ),
    }));
    const werte = fc
      .sample(wert, 3000)
      .map((w) => JSON.parse(ohneNull(JSON.stringify(w))) as unknown);
    expect(await kanonisch(werte)).toEqual(werte.map((w) => canonicalJson(w)));
  });

  // Ab 2^53 liegt die kürzeste Schreibweise mitunter genau zwischen zwei Werten (1e23).
  it('schreibt große Zahlen wie JavaScript', async () => {
    const zahl = fc
      .tuple(fc.bigInt(1n, 10n ** 17n), fc.nat(23), fc.boolean())
      .map(([ziffern, nullen, negativ]) =>
        Number(`${negativ ? '-' : ''}${ziffern}${'0'.repeat(nullen)}`),
      );
    const werte = [
      1e21,
      1e22,
      1e23,
      -1e23,
      2 ** 53,
      2 ** 70,
      46054268023926656,
      ...fc.sample(zahl, 20_000),
    ];
    expect(await kanonisch(werte)).toEqual(werte.map(String));
  });

  it('reiht sich mit den Einträgen der Anwendung in eine Kette ein', async () => {
    const tenantId = await kanzlei();
    await inKanzlei(tenantId, (tx) => anhaengen(tx, 'test.erstes', null, null));
    const zweites = await aufzeichnen(tenantId, 'test.zweites');
    await inKanzlei(tenantId, async (tx) => {
      await anhaengen(
        tx,
        'test.drittes',
        { name: 'Muster "Söhne"', street: null },
        { ownerCount: 2, liste: ['ä', 'name'], leer: {}, nested: { b: true, a: '😀\n' } },
      );
      await anhaengen(tx, 'test.viertes', null, { discarded: true });
    });
    await aufzeichnen(tenantId, 'test.fuenftes');

    const zeilen = await owner.auditLog.findMany({ where: { tenantId }, orderBy: { id: 'asc' } });
    expect(zeilen.map((zeile) => zeile.action)).toEqual([
      'test.erstes',
      'test.zweites',
      'test.drittes',
      'test.viertes',
      'test.fuenftes',
    ]);
    expect(hex(zeilen[0]!.prevHash)).toBe(hex(genesisHash(tenantId)));
    expect(hex(zeilen[2]!.prevHash)).toBe(hex(zweites.thisHash));
    expect(zeilen[2]).toMatchObject({
      actorType: 'CLIENT_CONTACT',
      actorId: null,
      resourceType: 'gwg_onboarding_invite',
      resourceId: 'r-1',
      ip: '192.0.2.1',
      userAgent: 'Testbrowser',
    });
    expect(await pruefung(tenantId)).toMatchObject({ ok: true });
  });

  it('wartet auf dieselbe Sperre und liest den Vorgänger erst danach', async () => {
    const tenantId = await kanzlei();
    await Promise.all(
      Array.from({ length: 8 }, (_, nummer) =>
        nummer % 2
          ? aufzeichnen(tenantId, 'test.anwendung')
          : inKanzlei(tenantId, (tx) => anhaengen(tx, 'test.datenbank', null, { nummer })),
      ),
    );
    const zeilen = await owner.auditLog.findMany({
      where: { tenantId },
      select: { prevHash: true },
    });
    expect(new Set(zeilen.map((zeile) => hex(zeile.prevHash))).size).toBe(8);
    expect(await pruefung(tenantId)).toMatchObject({ ok: true });
  });

  it('schreibt nichts ohne Kanzlei und lässt sich von keiner Anwendungsrolle aufrufen', async () => {
    await dbAbgewiesen(
      inKanzlei('', (tx) => anhaengen(tx, 'test.ohne', null, null)),
      { sqlState: '22023', meldung: /Kanzlei, Akteurart, Ereignis oder Gegenstand fehlt/ },
    );
    for (const client of [prisma, owner])
      await dbAbgewiesen(anhaengen(client as unknown as TxClient, 'test.fremd', null, null), {
        sqlState: '42501',
        meldung: /permission denied for function audit_append_guest/,
      });
  });
});
