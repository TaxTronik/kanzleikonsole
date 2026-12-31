// Fachkatalog: ACCESS-CLIENT-MODE-001, ACCESS-STAFF-PERMISSION-001
//
// Schnellanlage und Onboarding legen Mandanten nach denselben Regeln an, geprüft
// gegen PostgreSQL (Rolle taxtronik_app) mit den echten Actions. Ersetzt sind
// Sitzung, next/navigation und Logger. Vollprüfung 2026-12-21 (M105, N1, N37).
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { dbAbgewiesen } from '@taxtronik/db/testing/db-fehler';
import { dbSuite } from '@taxtronik/db/testing/db-suite';
import { mandantengrenze } from '@taxtronik/db/testing/mandantengrenze';
import type { PrismaClient } from '@taxtronik/db';

const m = vi.hoisted(() => ({ session: null as unknown, ziel: null as string | null }));

vi.mock('@/server/logger', () => ({
  log: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));
vi.mock('@/server/auth/staff', () => ({ staffAuth: async () => m.session }));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn(), revalidateTag: vi.fn() }));
vi.mock('next/navigation', () => ({
  redirect: (path: string) => {
    m.ziel = path;
    throw new Error('NEXT_REDIRECT');
  },
}));

import { createClientAction } from '../new/actions';
import { createOnboardingClientAction } from '../onboarding/new/actions';

const EMAIL = 'rechnung@example.test';

dbSuite('Mandantenanlage (PostgreSQL)', () => {
  let db!: typeof import('@taxtronik/db');
  let owner!: PrismaClient;
  let tenantId = '';
  let berufstraegerId = '';
  let mitarbeiterId = '';

  const person = async (role: 'ADMIN' | 'EMPLOYEE', isProfessional: boolean) =>
    (
      await owner.staffUser.create({
        data: {
          tenantId,
          email: `${randomUUID()}@example.test`,
          fullName: 'Anna Muster',
          passwordHash: 'unused',
          isProfessional,
          roles: { create: [{ role }] },
        },
      })
    ).id;

  beforeAll(async () => {
    db = await import('@taxtronik/db');
    ({ prismaOwner: owner } = await import('@taxtronik/db/owner-client'));
    tenantId = (
      await owner.tenant.create({
        data: { slug: `anlage-${randomUUID()}`, name: 'Kanzlei Beispiel' },
      })
    ).id;
    berufstraegerId = await person('ADMIN', true);
    mitarbeiterId = await person('EMPLOYEE', false);
    await owner.staffPermission.create({
      data: { staffUserId: mitarbeiterId, permission: 'CLIENT_CREATE' },
    });
    await owner.tenantSetting.create({
      data: { tenantId, key: 'access', value: { clientAccessMode: 'OPEN' } },
    });
  });

  beforeEach(async () => {
    await owner.clientResponsibility.deleteMany({ where: { tenantId } });
    await owner.client.deleteMany({ where: { tenantId } });
    // Mitarbeiterin mit Einzelrecht, ohne Zugriff auf vertrauliche Mandanten.
    m.session = {
      user: {
        tenantId,
        staffId: mitarbeiterId,
        roles: ['EMPLOYEE'],
        permissions: ['CLIENT_CREATE'],
      },
    };
  });

  afterAll(async () => {
    if (!db) return;
    if (tenantId) {
      const { auditFixturesEntfernen } = await import('@taxtronik/db/testing/audit-aufraeumen');
      await auditFixturesEntfernen([tenantId]);
    }
    await Promise.all([db.prisma.$disconnect(), owner.$disconnect()]);
  });

  const vorhanden = (werte: Record<string, unknown>) =>
    owner.client.create({
      data: { tenantId, kind: 'JURPERS', name: 'Max Beispiel GmbH', allowActive: false, ...werte },
    });
  const anzahl = () => owner.client.count({ where: { tenantId } });

  const WEGE = [
    ['Schnellanlage', createClientAction, /^\/staff\/clients\/[0-9a-f-]{36}$/],
    [
      'Onboarding',
      createOnboardingClientAction,
      /^\/staff\/clients\/onboarding\/[0-9a-f-]{36}\?step=contact$/,
    ],
  ] as const;

  // Die Anlage hängt nicht davon ab, ob die Datenbank gesperrte Mandanten der Person zeigt.
  describe.each([
    ...WEGE.map(([weg, ...rest]) => [weg, false, ...rest] as const),
    ...WEGE.map(
      ([weg, ...rest]) => [`${weg}, gesperrte Mandanten verborgen`, true, ...rest] as const,
    ),
  ])('%s', (_weg, grenze, action, ziel) => {
    if (grenze) mandantengrenze('client', 'client_responsibility');

    /** Ergebnis der Action, nach der Anlage das Weiterleitungsziel. */
    const anlegen = async (werte: Record<string, string> = {}) => {
      m.ziel = null;
      const daten = new FormData();
      const angaben = {
        name: 'Max Beispiel GmbH',
        kind: 'JURPERS',
        datevNo: '',
        street: '',
        postalCode: '10115',
        city: '',
        countryIso: 'DE',
        invoiceEmail: '',
        berufstraegerIds: berufstraegerId,
        ...werte,
      };
      for (const [name, wert] of Object.entries(angaben)) daten.set(name, wert);
      try {
        return await action(null, daten);
      } catch (error) {
        if (m.ziel === null) throw error;
        return m.ziel;
      }
    };

    it('warnt bei gleichem Namen und gleicher PLZ und legt nach Bestätigung an', async () => {
      await vorhanden({ postalCode: '10115' });
      expect(await anlegen({ name: ' max beispiel gmbh ' })).toMatchObject({
        ok: false,
        error: expect.stringMatching(/Doppel-Mandant .*Max Beispiel GmbH/),
      });
      expect(await anzahl()).toBe(1);
      expect(await anlegen({ confirmDuplicate: '1' })).toMatch(ziel);
      expect(await anzahl()).toBe(2);
    });

    it('nennt einen vertraulichen Treffer nicht beim Namen', async () => {
      await vorhanden({ name: 'Person Beispiel KG', invoiceEmail: EMAIL, vertraulich: true });
      const ergebnis = await anlegen({ invoiceEmail: EMAIL.toUpperCase() });
      expect(ergebnis).toMatchObject({
        ok: false,
        error: expect.stringMatching(/^Möglicher Doppel-Mandant/),
      });
      expect(JSON.stringify(ergebnis)).not.toContain('Person Beispiel');
      expect(await anzahl()).toBe(1);

      // Wer Zugriff hat, sieht den Namen.
      m.session = {
        user: { tenantId, staffId: berufstraegerId, roles: ['ADMIN'], permissions: [] },
      };
      expect(await anlegen({ invoiceEmail: EMAIL })).toMatchObject({
        error: expect.stringContaining('Person Beispiel KG'),
      });
    });

    it('nennt von mehreren Treffern nur den zugänglichen', async () => {
      await vorhanden({ name: 'Person Beispiel KG', invoiceEmail: EMAIL, vertraulich: true });
      await vorhanden({ name: 'Anna Muster GbR', invoiceEmail: EMAIL });
      const ergebnis = await anlegen({ invoiceEmail: EMAIL });
      expect(ergebnis).toMatchObject({ error: expect.stringContaining('Anna Muster GbR') });
      expect(JSON.stringify(ergebnis)).not.toContain('Person Beispiel');
    });

    // „%“ und „_“ sind in der Suche der Datenbank Platzhalter: Mit „P%“ ließen sich
    // Name und E-Mail-Adresse eines vertraulichen Mandanten Zeichen für Zeichen erraten.
    it('vergleicht Name und E-Mail-Adresse wörtlich', async () => {
      await vorhanden({ name: 'Person Beispiel KG', postalCode: '10115', vertraulich: true });
      await vorhanden({ name: 'Probe', invoiceEmail: 'anna.muster@example.test' });
      const eingaben: Array<Record<string, string>> = [
        { name: 'P%' },
        { name: 'Person_Beispiel_KG' },
        { name: 'Neu', invoiceEmail: 'anna_muster@example.test' },
      ];
      for (const werte of eingaben) {
        expect(await anlegen(werte)).toMatch(ziel);
      }

      const name = 'A_B 100 % \\ Beispiel GmbH';
      await vorhanden({ name, postalCode: '10115' });
      m.session = {
        user: { tenantId, staffId: berufstraegerId, roles: ['ADMIN'], permissions: [] },
      };
      expect(await anlegen({ name: name.toLowerCase() })).toMatchObject({
        ok: false,
        error: expect.stringContaining(name),
      });
    });

    it('nimmt eine deutsche PLZ nur mit fünf Ziffern an', async () => {
      const ungueltig = { ok: false, fieldErrors: { postalCode: [expect.any(String)] } };
      expect(await anlegen({ postalCode: '123' })).toMatchObject(ungueltig);
      expect(await anlegen({ postalCode: '123', countryIso: '' })).toMatchObject(ungueltig);
      expect(await anzahl()).toBe(0);
      expect(await anlegen({ postalCode: '1010', countryIso: 'at' })).toMatch(ziel);
      expect(await owner.client.findFirstOrThrow({ where: { tenantId } })).toMatchObject({
        postalCode: '1010',
        countryIso: 'AT',
      });
    });

    it('lehnt einen unbekannten Ländercode ab und speichert ein leeres Land als leer', async () => {
      expect(await anlegen({ countryIso: 'zz' })).toMatchObject({
        ok: false,
        fieldErrors: { countryIso: [expect.any(String)] },
      });
      expect(await anlegen({ countryIso: ' ' })).toMatch(ziel);
      expect((await owner.client.findFirstOrThrow({ where: { tenantId } })).countryIso).toBeNull();
    });

    it('meldet eine vergebene DATEV-Nummer verständlich', async () => {
      await vorhanden({ name: 'Anna Muster GbR', datevNo: '12345' });
      expect(await anlegen({ datevNo: ' 12345 ' })).toMatchObject({
        ok: false,
        fieldErrors: { datevNo: ['DATEV-Nr. ist bereits vergeben.'] },
      });
      expect(await anzahl()).toBe(1);
    });

    it('protokolliert Anlage und Zuständigkeiten', async () => {
      expect(await anlegen({ datevNo: '4711', hauptbearbeiterIds: mitarbeiterId })).toMatch(ziel);
      const client = await owner.client.findFirstOrThrow({
        where: { tenantId },
        include: { responsibilities: true },
      });
      expect(client).toMatchObject({ allowActive: false, datevNo: '4711' });
      expect(client.responsibilities.map(({ role }) => role).sort()).toEqual([
        'BERUFSTRAEGER',
        'HAUPTBEARBEITER',
      ]);
      expect(
        await owner.auditLog.findFirstOrThrow({
          where: { tenantId, action: 'client.created', resourceId: client.id },
        }),
      ).toMatchObject({
        after: {
          name: 'Max Beispiel GmbH',
          datevNo: '4711',
          berufstraegerIds: [berufstraegerId],
          hauptbearbeiterIds: [mitarbeiterId],
        },
      });
    });

    describe('im Modus RESTRICTED', () => {
      const modus = (clientAccessMode: string) =>
        owner.tenantSetting.updateMany({
          where: { tenantId, key: 'access' },
          data: { value: { clientAccessMode } },
        });
      beforeAll(() => modus('RESTRICTED'));
      afterAll(() => modus('OPEN'));

      it('legt ohne Leitungsrolle an, mit und ohne eigene Zuständigkeit', async () => {
        expect(await anlegen({ hauptbearbeiterIds: mitarbeiterId })).toMatch(ziel);
        expect(await anlegen({ name: 'Anna Muster GbR' })).toMatch(ziel);
        const mandanten = await owner.client.findMany({
          where: { tenantId },
          orderBy: { name: 'asc' },
          select: { name: true, responsibilities: { select: { staffId: true } } },
        });
        expect(mandanten).toEqual([
          { name: 'Anna Muster GbR', responsibilities: [{ staffId: berufstraegerId }] },
          {
            name: 'Max Beispiel GmbH',
            responsibilities: expect.arrayContaining([
              { staffId: berufstraegerId },
              { staffId: mitarbeiterId },
            ]),
          },
        ]);
      });

      it('warnt vor einem gesperrten Treffer ohne Namen, auch bei zwanzig jüngeren', async () => {
        await vorhanden({ name: 'Person Beispiel KG', postalCode: '10115' });
        const ergebnis = await anlegen({ name: 'Person Beispiel KG' });
        expect(ergebnis).toMatchObject({
          error: expect.stringMatching(/^Möglicher Doppel-Mandant\. Bitte bei der Kanzleileitung/),
        });
        // Der einzige zugängliche Treffer ist der älteste.
        const eigener = await vorhanden({
          name: 'Anna Muster GbR',
          invoiceEmail: EMAIL,
          createdAt: new Date('2020-01-01'),
        });
        await owner.clientResponsibility.create({
          data: { tenantId, clientId: eigener.id, staffId: mitarbeiterId, role: 'HAUPTBEARBEITER' },
        });
        for (let n = 0; n < 20; n++) await vorhanden({ name: `Probe ${n}`, invoiceEmail: EMAIL });
        expect(await anlegen({ invoiceEmail: EMAIL })).toMatchObject({
          error: expect.stringContaining('Anna Muster GbR'),
        });
      });
    });
  });

  describe('Funktionen der Anlage', () => {
    type Kontext = import('@taxtronik/db').TenantContext;
    const als = (staffId: string, actorType: Kontext['actorType'] = 'STAFF'): Kontext => ({
      tenantId,
      actorId: staffId,
      actorType,
    });
    const anlegen = (ctx: Kontext, berufstraeger: string[], hauptbearbeiter: string[] = []) =>
      db.withTenantContext(
        ctx,
        (tx) => tx.$queryRaw<[{ id: string }]>`
          SELECT app.client_create('JURPERS', 'Max Beispiel GmbH', NULL, NULL, NULL, NULL, NULL,
                                   NULL, NULL, ${berufstraeger}::uuid[],
                                   ${hauptbearbeiter}::uuid[])::text AS id`,
      );
    const suchen = (ctx: Kontext) =>
      db.withTenantContext(
        ctx,
        (tx) => tx.$queryRaw<[{ exists: boolean }]>`
          SELECT app.client_duplicate_exists('Max Beispiel GmbH', '10115', NULL) AS exists`,
      );
    const VERBOTEN = { sqlState: '42501', meldung: 'CLIENT_CREATE_FORBIDDEN' };

    it('verlangen CLIENT_CREATE oder die Leitung und eine Kanzleiperson', async () => {
      const ohneRecht = await person('EMPLOYEE', false);
      const gesperrt = await person('ADMIN', true);
      await owner.staffUser.update({ where: { id: gesperrt }, data: { active: false } });
      for (const ctx of [
        als(ohneRecht),
        als(gesperrt),
        als(berufstraegerId, 'SYSTEM'),
        als(berufstraegerId, 'CLIENT_CONTACT'),
      ]) {
        await dbAbgewiesen(anlegen(ctx, [berufstraegerId]), VERBOTEN);
        await dbAbgewiesen(suchen(ctx), VERBOTEN);
      }
      expect(await anzahl()).toBe(0);
      expect(await suchen(als(mitarbeiterId))).toEqual([{ exists: false }]);
    });

    it('nehmen nur aktive, passend qualifizierte Personen der eigenen Kanzlei an', async () => {
      const inaktiv = await person('ADMIN', true);
      await owner.staffUser.update({ where: { id: inaktiv }, data: { active: false } });
      const fremdeKanzlei = await owner.tenant.create({
        data: { slug: `anlage-${randomUUID()}`, name: 'Kanzlei Probe' },
      });
      const fremd = await owner.staffUser.create({
        data: {
          tenantId: fremdeKanzlei.id,
          email: `${randomUUID()}@example.test`,
          fullName: 'Petra Probe',
          passwordHash: 'unused',
          isProfessional: true,
          roles: { create: [{ role: 'ADMIN' }] },
        },
      });
      const ctx = als(mitarbeiterId);
      for (const [berufstraeger, hauptbearbeiter] of [
        [[], [mitarbeiterId]],
        [[mitarbeiterId], []],
        [[inaktiv], []],
        [[berufstraegerId], [inaktiv]],
        [[berufstraegerId], [fremd.id]],
        [[berufstraegerId, fremd.id], []],
      ] as const) {
        await dbAbgewiesen(anlegen(ctx, [...berufstraeger], [...hauptbearbeiter]), {
          sqlState: '23514',
          meldung: 'CLIENT_CREATE_ASSIGNEE',
        });
      }
      expect(await anzahl()).toBe(0);
    });

    it('geben niemandem Zugriff auf einen vorhandenen Mandanten', async () => {
      const bestand = await vorhanden({ vertraulich: true, datevNo: '4711' });
      const [{ id }] = await anlegen(als(mitarbeiterId), [berufstraegerId], [mitarbeiterId]);
      expect(id).not.toBe(bestand.id);
      expect(
        await owner.clientResponsibility.findMany({
          where: { tenantId, staffId: mitarbeiterId },
          select: { clientId: true },
        }),
      ).toEqual([{ clientId: id }]);
    });

    it('sind nur für die Rollen der Anwendung ausführbar', async () => {
      const rechte = await owner.$queryRaw<Array<{ offen: boolean }>>`
        SELECT has_function_privilege('public', p.oid, 'EXECUTE') AS offen
          FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
         WHERE n.nspname = 'app' AND p.proname IN ('client_create', 'client_duplicate_exists')`;
      expect(rechte).toEqual([{ offen: false }, { offen: false }]);
    });
  });
});
