// Fachkatalog: FIBU-ELSTER-USTVA-001, ACCESS-TENANT-RLS-001
//
// fibu-Anbindung F5 (ADR 0016, Entscheidung 5; Entscheidung mit F3b): das
// ELSTER-Übermittlungsprotokoll der Konsole (elster_uebermittlung,
// elster_uebermittlung_ereignis, Migration 20261216190200) und seine Helfer
// (elster-uebermittlung.ts) gegen PostgreSQL unter der App-Rolle.
//   - Momentaufnahme und jedes Ereignis entstehen mit ihrem Prüfeintrag über
//     den echten Audit-Weg (EvidenceService.record) in derselben Transaktion;
//     scheitert der Prüfeintrag, gibt es keine Zeile.
//   - Momentaufnahme unveränderlich, nie gelöscht (App-Rolle ohne Recht, Owner
//     per Trigger); Zeitpunkte aus der Uhr der Datenbank.
//   - Steuerverbindung aktiv mit genau dieser Steuernummer, handelnde Person =
//     anfordernde, Vorgangs-ID je Tenant eindeutig, PRODUCTION gesperrt,
//     Testmerker genau im Testversand.
//   - Ergebnis und Rückmeldung an fibu je höchstens einmal, Rückmeldung erst
//     nach dem Ergebnis, Status passend zur Betriebsart, Transferkennung genau
//     bei TRANSMITTED.
//   - RLS: anderer Tenant, Person ohne Mandantenzugriff und Portal-Kontakt
//     sehen nichts.
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Prisma as PrismaTypen } from '@prisma/client';
import {
  ELSTER_PROTOKOLL_AKTIONEN,
  legeElsterUebermittlungAn,
  protokolliereElsterErgebnis,
  protokolliereFibuRueckmeldung,
  type ElsterProtokollAudit,
  type ElsterUebermittlungAnlage,
} from '../elster-uebermittlung';
import { anwendungAbgewiesen, dbAbgewiesen } from '../testing/db-fehler';
import { PrismaClient } from '../prisma-client';
import { createPostgresAdapter, optionalDatabaseUrl } from '../prisma-adapter';

const hasDatabase = Boolean(process.env['DATABASE_URL'] && process.env['DATABASE_APP_URL']);
if (process.env['CI'] === 'true' && !hasDatabase) {
  throw new Error('ELSTER-Protokolltest braucht DATABASE_URL und DATABASE_APP_URL in CI.');
}
const describeWithDatabase = hasDatabase ? describe : describe.skip;

const owner = new PrismaClient({
  adapter: createPostgresAdapter(optionalDatabaseUrl(process.env['DATABASE_URL'])),
});
const app = new PrismaClient({
  adapter: createPostgresAdapter(optionalDatabaseUrl(process.env['DATABASE_APP_URL'])),
});

type Tx = PrismaTypen.TransactionClient;
const STEUERNUMMER = '9198011310010';
const SHA = 'c'.repeat(64);

let tenantId = '';
let fremderTenantId = '';
let adminId = '';
let ohneZugriffId = '';
let clientId = '';
let kontaktId = '';
let registrationId = '';
let archivierteRegistrationId = '';
let audit: ElsterProtokollAudit;

function imKontext<T>(
  akteur: { art: 'STAFF' | 'SYSTEM' | 'CLIENT_CONTACT'; id: string | null },
  fn: (tx: Tx) => Promise<T>,
  tenant = tenantId,
): Promise<T> {
  return app.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT set_config('app.current_tenant_id', ${tenant}, true),
      set_config('app.current_actor_id', ${akteur.id ?? ''}, true),
      set_config('app.current_actor_type', ${akteur.art}, true)`;
    return fn(tx);
  });
}
const alsAdmin = <T>(fn: (tx: Tx) => Promise<T>) => imKontext({ art: 'STAFF', id: adminId }, fn);

function anlage(ueber: Partial<ElsterUebermittlungAnlage> = {}): ElsterUebermittlungAnlage {
  return {
    tenantId,
    clientId,
    taxRegistrationId: registrationId,
    taxNumberSnapshot: STEUERNUMMER,
    mode: 'VALIDATE',
    testmerker: null,
    fibuVorgangId: randomUUID(),
    fibuAbgabeId: randomUUID(),
    fibuSnapshotId: randomUUID(),
    anmeldungsart: 'VAT_ADVANCE',
    zeitraum: '2026-11',
    payloadSha256: SHA,
    requestedBy: adminId,
    ...ueber,
  };
}

async function pruefeintraege(resourceId: string) {
  return owner.auditLog.findMany({
    where: { tenantId, resourceType: 'elster_uebermittlung', resourceId },
    orderBy: { id: 'asc' },
    select: { action: true, actorType: true, actorId: true, after: true },
  });
}

beforeAll(async () => {
  if (!hasDatabase) return;
  // Echter Audit-Weg (Lock, Kette, Insert) ohne Paketabhängigkeit von db zu
  // evidence, wie risk-archive-consistency.test.ts.
  const evidencePath = new URL('../../../evidence/src/service.ts', import.meta.url).href;
  const { EvidenceService } = await import(evidencePath);
  const evidence = new EvidenceService({});
  audit = (tx, eintrag) => evidence.record(tx, eintrag);

  const seed = randomUUID();
  tenantId = (await owner.tenant.create({ data: { slug: `elster-p-${seed}`, name: 'ELSTER A' } }))
    .id;
  fremderTenantId = (
    await owner.tenant.create({ data: { slug: `elster-p-b-${seed}`, name: 'ELSTER B' } })
  ).id;
  const person = async (name: string, rolle: 'ADMIN' | 'EMPLOYEE') =>
    (
      await owner.staffUser.create({
        data: {
          tenantId,
          email: `elster-${rolle.toLowerCase()}-${seed}@example.test`,
          fullName: name,
          passwordHash: 'synthetic',
          roles: { create: { role: rolle } },
        },
      })
    ).id;
  adminId = await person('Anna Muster', 'ADMIN');
  ohneZugriffId = await person('Max Mustermann', 'EMPLOYEE');
  clientId = (
    await owner.client.create({
      data: { tenantId, kind: 'JURPERS', name: 'Beispiel GmbH', vertraulich: true },
    })
  ).id;
  kontaktId = (
    await owner.clientContact.create({
      data: {
        tenantId,
        clientId,
        fullName: 'Erika Beispiel',
        email: `kontakt-${seed}@example.test`,
      },
    })
  ).id;
  const registrierung = (daten: { archivedAt?: Date }) =>
    owner.clientTaxRegistration.create({
      data: {
        tenantId,
        clientId,
        label: 'Umsatzsteuer',
        stateCode: 'BY',
        numberElster: STEUERNUMMER,
        taxOfficeCode: '9198',
        ...daten,
      },
    });
  registrationId = (await registrierung({})).id;
  archivierteRegistrationId = (await registrierung({ archivedAt: new Date() })).id;
});

// Die Tenants bleiben wie in den übrigen Suiten bestehen (Audit-Kette,
// Protokoll und Personen hängen ohne Kaskade aneinander).
afterAll(async () => {
  await Promise.all([owner.$disconnect(), app.$disconnect()]);
});

describeWithDatabase('ELSTER-Übermittlungsprotokoll (FIBU-ELSTER-USTVA-001)', () => {
  it('Momentaufnahme, Ergebnis und Rückmeldung je mit Prüfeintrag in derselben Transaktion', async () => {
    const vorher = new Date();
    const daten = anlage({ mode: 'TEST', testmerker: '700000004' });
    const zeile = await alsAdmin((tx) => legeElsterUebermittlungAn(tx, audit, daten));
    expect(zeile.createdAt.getTime()).toBeGreaterThanOrEqual(vorher.getTime() - 1000);
    await alsAdmin((tx) =>
      protokolliereElsterErgebnis(tx, audit, {
        tenantId,
        clientId,
        uebermittlungId: zeile.id,
        status: 'TRANSMITTED',
        returnCode: 0,
        meldung: 'Verarbeitung fehlerfrei.',
        transferKennung: 'et7k2m9q4w1x8z5a',
        akteur: { art: 'STAFF', id: adminId },
      }),
    );
    await alsAdmin((tx) =>
      protokolliereFibuRueckmeldung(tx, audit, {
        tenantId,
        clientId,
        uebermittlungId: zeile.id,
        status: 'ANGENOMMEN',
        akteur: { art: 'STAFF', id: adminId },
      }),
    );
    const protokoll = await alsAdmin((tx) =>
      tx.elsterUebermittlung.findUniqueOrThrow({
        where: { tenantId_fibuVorgangId: { tenantId, fibuVorgangId: daten.fibuVorgangId } },
        include: { ereignisse: { orderBy: { erfasstAm: 'asc' } } },
      }),
    );
    expect(protokoll).toMatchObject({
      taxNumberSnapshot: STEUERNUMMER,
      testmerker: '700000004',
      mode: 'TEST',
      requestedBy: adminId,
    });
    expect(protokoll.ereignisse.map((e) => [e.art, e.status, e.transferKennung])).toEqual([
      ['ERGEBNIS', 'TRANSMITTED', 'et7k2m9q4w1x8z5a'],
      ['FIBU_GEMELDET', 'ANGENOMMEN', null],
    ]);
    const eintraege = await pruefeintraege(zeile.id);
    expect(eintraege.map((e) => e.action)).toEqual([
      ELSTER_PROTOKOLL_AKTIONEN.anlegen,
      ELSTER_PROTOKOLL_AKTIONEN.ergebnis,
      ELSTER_PROTOKOLL_AKTIONEN.fibuGemeldet,
    ]);
    expect(eintraege.every((e) => e.actorType === 'STAFF' && e.actorId === adminId)).toBe(true);
    // Steuernummer und Testmerker nur im Protokoll, nie im Prüfeintrag.
    expect(JSON.stringify(eintraege)).not.toMatch(new RegExp(`${STEUERNUMMER}|700000004`));
  });

  it('ohne Prüfeintrag keine Zeile (eine Transaktion)', async () => {
    const daten = anlage();
    await anwendungAbgewiesen(
      alsAdmin((tx) =>
        legeElsterUebermittlungAn(
          tx,
          async () => {
            throw new Error('Audit nicht verfügbar');
          },
          daten,
        ),
      ),
      { meldung: 'Audit nicht verfügbar' },
    );
    expect(
      await owner.elsterUebermittlung.count({ where: { fibuVorgangId: daten.fibuVorgangId } }),
    ).toBe(0);
  });

  it('prüft Angaben vor der Datenbank', async () => {
    await anwendungAbgewiesen(
      alsAdmin((tx) => legeElsterUebermittlungAn(tx, audit, anlage({ testmerker: '700000004' }))),
      { klasse: TypeError, meldung: 'ELSTER-Protokoll: ungültige Angabe (testmerker).' },
    );
    await anwendungAbgewiesen(
      alsAdmin((tx) =>
        legeElsterUebermittlungAn(tx, audit, { ...anlage(), mode: 'PRODUCTION' as never }),
      ),
      { klasse: TypeError, meldung: 'ELSTER-Protokoll: ungültige Angabe (mode).' },
    );
  });

  it('Datenbank: Steuerverbindung, Person, PRODUCTION, Testmerker, Eindeutigkeit', async () => {
    const roh = (daten: ElsterUebermittlungAnlage, akteur = adminId) =>
      imKontext({ art: 'STAFF', id: akteur }, (tx) =>
        tx.elsterUebermittlung.create({ data: daten }),
      );
    const verbindung =
      'elster_uebermittlung: Steuerverbindung nicht aktiv oder Steuernummer abweichend';
    await dbAbgewiesen(roh(anlage({ taxNumberSnapshot: '9198011310011' })), {
      sqlState: '23514',
      meldung: verbindung,
    });
    await dbAbgewiesen(roh(anlage({ taxRegistrationId: archivierteRegistrationId })), {
      sqlState: '23514',
      meldung: verbindung,
    });
    await dbAbgewiesen(roh(anlage({ requestedBy: ohneZugriffId })), {
      sqlState: '42501',
      meldung: 'elster_uebermittlung: nur die anfordernde Person im eigenen Tenant',
    });
    await dbAbgewiesen(roh({ ...anlage(), mode: 'PRODUCTION' as never }), {
      sqlState: '23514',
      meldung: /violates check constraint "elster_uebermittlung_no_production"/,
    });
    await dbAbgewiesen(roh(anlage({ mode: 'TEST' })), {
      sqlState: '23514',
      meldung: /violates check constraint "elster_uebermittlung_testmerker_check"/,
    });
    const daten = anlage();
    await roh(daten);
    await dbAbgewiesen(roh({ ...anlage(), fibuVorgangId: daten.fibuVorgangId }), {
      sqlState: '23505',
    });
  });

  it('Momentaufnahme und Ereignisse unveränderlich und nie gelöscht', async () => {
    const zeile = await alsAdmin((tx) => legeElsterUebermittlungAn(tx, audit, anlage()));
    const ergebnis = await alsAdmin((tx) =>
      protokolliereElsterErgebnis(tx, audit, {
        tenantId,
        clientId,
        uebermittlungId: zeile.id,
        status: 'VALIDATED',
        returnCode: 0,
        meldung: null,
        transferKennung: null,
        akteur: { art: 'STAFF', id: adminId },
      }),
    );
    await dbAbgewiesen(
      alsAdmin(
        (tx) =>
          tx.$executeRaw`UPDATE elster_uebermittlung SET zeitraum = '2026-10' WHERE id = ${zeile.id}::uuid`,
      ),
      { sqlState: '42501' },
      'UPDATE der App-Rolle',
    );
    await dbAbgewiesen(
      alsAdmin(
        (tx) =>
          tx.$executeRaw`DELETE FROM elster_uebermittlung_ereignis WHERE id = ${ergebnis.id}::uuid`,
      ),
      { sqlState: '42501' },
      'DELETE der App-Rolle',
    );
    await dbAbgewiesen(
      owner.$executeRaw`UPDATE elster_uebermittlung SET zeitraum = '2026-10' WHERE id = ${zeile.id}::uuid`,
      { sqlState: '23001', meldung: 'elster_uebermittlung: die Momentaufnahme ist unveränderlich' },
      'UPDATE des Owners',
    );
    await dbAbgewiesen(
      owner.$executeRaw`DELETE FROM elster_uebermittlung WHERE id = ${zeile.id}::uuid`,
      {
        sqlState: '23001',
        meldung: 'elster_uebermittlung: das Übermittlungsprotokoll wird nie gelöscht',
      },
      'DELETE des Owners',
    );
    await dbAbgewiesen(
      owner.$executeRaw`UPDATE elster_uebermittlung_ereignis SET status = 'INVALID' WHERE id = ${ergebnis.id}::uuid`,
      {
        sqlState: '23001',
        meldung: 'elster_uebermittlung_ereignis: Ereignisse sind unveränderlich',
      },
      'UPDATE eines Ereignisses (Owner)',
    );
  });

  it('Ereignisse: je Art einmal, Reihenfolge, Betriebsart, Transferkennung, Person', async () => {
    const zeile = await alsAdmin((tx) => legeElsterUebermittlungAn(tx, audit, anlage()));
    const basis = { tenantId, clientId, uebermittlungId: zeile.id };
    const ereignis = (
      daten: Partial<PrismaTypen.ElsterUebermittlungEreignisUncheckedCreateInput>,
      akteur = adminId,
    ) =>
      imKontext({ art: 'STAFF', id: akteur }, (tx) =>
        tx.elsterUebermittlungEreignis.create({
          data: { ...basis, art: 'ERGEBNIS', status: 'VALIDATED', erfasstVon: akteur, ...daten },
        }),
      );
    await dbAbgewiesen(ereignis({ art: 'FIBU_GEMELDET', status: 'ANGENOMMEN' }), {
      sqlState: '23514',
      meldung: 'elster_uebermittlung_ereignis: Rückmeldung an fibu erst nach dem Ergebnis',
    });
    await dbAbgewiesen(ereignis({ status: 'TRANSMITTED', transferKennung: 'et1' }), {
      sqlState: '23514',
      meldung: 'elster_uebermittlung_ereignis: Status passt nicht zur Betriebsart',
    });
    await dbAbgewiesen(ereignis({ status: 'INVALID', transferKennung: 'et1' }), {
      sqlState: '23514',
      meldung: /violates check constraint "elster_uebermittlung_ereignis_felder_check"/,
    });
    // Ohne Mandantenzugriff lautet die Antwort wie zu einer unbekannten Übermittlung.
    await dbAbgewiesen(
      ereignis({}, ohneZugriffId),
      {
        sqlState: '23503',
        meldung:
          'Verweis elster_uebermittlung_ereignis.uebermittlung_id nicht vorhanden oder ohne Zugriff.',
      },
      'ohne Mandantenzugriff',
    );
    await dbAbgewiesen(
      imKontext({ art: 'STAFF', id: adminId }, (tx) =>
        tx.elsterUebermittlungEreignis.create({
          data: { ...basis, art: 'ERGEBNIS', status: 'VALIDATED', erfasstVon: ohneZugriffId },
        }),
      ),
      {
        sqlState: '42501',
        meldung:
          'elster_uebermittlung_ereignis: nur die erfassende Person bzw. der Systemakteur im eigenen Tenant',
      },
      'fremde Person als erfassende',
    );
    await ereignis({});
    await dbAbgewiesen(ereignis({ status: 'INVALID' }), { sqlState: '23505' }, 'zweites Ergebnis');
    // Rückmeldung durch den Systemakteur mit eigener Akteurs-ID.
    const systemakteur = randomUUID();
    await imKontext({ art: 'SYSTEM', id: systemakteur }, (tx) =>
      protokolliereFibuRueckmeldung(tx, audit, {
        ...basis,
        status: 'ABGELEHNT',
        akteur: { art: 'SYSTEM', id: systemakteur },
      }),
    );
    const eintraege = await pruefeintraege(zeile.id);
    expect(eintraege.at(-1)).toMatchObject({
      action: ELSTER_PROTOKOLL_AKTIONEN.fibuGemeldet,
      actorType: 'SYSTEM',
      actorId: systemakteur,
    });
  });

  it('RLS: anderer Tenant, Person ohne Mandantenzugriff und Portal-Kontakt sehen nichts', async () => {
    const daten = anlage();
    await alsAdmin((tx) => legeElsterUebermittlungAn(tx, audit, daten));
    const sicht = (akteur: { art: 'STAFF' | 'CLIENT_CONTACT'; id: string }, tenant = tenantId) =>
      imKontext(
        akteur,
        (tx) => tx.elsterUebermittlung.findMany({ where: { fibuVorgangId: daten.fibuVorgangId } }),
        tenant,
      );
    expect(await sicht({ art: 'STAFF', id: adminId })).toHaveLength(1);
    expect(await sicht({ art: 'STAFF', id: adminId }, fremderTenantId)).toEqual([]);
    expect(await sicht({ art: 'STAFF', id: ohneZugriffId })).toEqual([]);
    expect(await sicht({ art: 'CLIENT_CONTACT', id: kontaktId })).toEqual([]);
  });
});
