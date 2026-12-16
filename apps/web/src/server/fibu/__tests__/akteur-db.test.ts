// Fachkatalog: FIBU-AKTEUR-001
// Fachkatalog: ACCESS-CLIENT-MODE-001
// F5 (ADR 0016): Akteursabbildung Konsole → fibu gegen echtes PostgreSQL über
// die App-Rolle (RLS). Jede Regel positiv und negativ, mit Red-Team-Fällen:
// fremder Mandant und Tenant, deaktiviertes Konto, falsche Kontoart, Modul aus,
// anonymisierter Mandant, veraltete Sitzung (Rollen und Rechte), erneute
// Anmeldung fremder Sitzung, abgelaufen, verbraucht und wiederverwendet. Die
// Angaben erfüllen das strikte Claims-Schema des Vertrags (Vertragsregeln
// FIBU-POST-STEPUP-001, FIBU-AUDITOR-ACCESS-001, FIBU-PORTAL-001 von fibu).
// Ersetzt sind nur die Request-Authentisierung (Cookie/JWT) und die
// Audit-Kette (aufgezeichnet statt geschrieben).
import { generateKeyPairSync, randomBytes, randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { PrismaClient } from '@taxtronik/db/prisma-client';
import { createPostgresAdapter, optionalDatabaseUrl } from '@taxtronik/db/prisma-adapter';
import type { TxClient } from '@taxtronik/db';
import { insertStaffStepUpGrant } from '@taxtronik/db/staff-step-up';
import { erwarteAnwendungsfehler } from '@taxtronik/db/testing/db-fehler';
import { AkteurClaimsSchema, STP_MAX_ALTER_S } from '@taxtronik/fibu-contract';
import type { FibuAkteurAngaben } from '@taxtronik/fibu-client';
import type { StaffCtx } from '@/server/actions/staff-action';
import type { PortalSession } from '@/server/auth/portal';
import type { StaffSession } from '@/server/auth/staff';
import { createVerifiedLegalEntityGwgFixture } from '../../../../../../packages/db/src/__tests__/gwg-test-fixture';

const audits = vi.hoisted(() => [] as Array<{ action: string; resourceId: string }>);
vi.mock('@/server/auth/staff', () => ({
  staffAuth: async () => null,
  fibuAuditorAuth: async () => null,
}));
vi.mock('@/server/auth/portal', () => ({ portalAuth: async () => null }));
vi.mock('@/server/logger', () => ({ log: { error: vi.fn(), warn: vi.fn(), info: vi.fn() } }));
vi.mock('@/server/actions/audit', () => ({
  audit: async (_tx: unknown, _g: unknown, event: { action: string; resourceId: string }) => {
    audits.push({ action: event.action, resourceId: event.resourceId });
    return {};
  },
}));

import { StepUpRequiredError, stepUpSessionRef } from '@/server/auth/step-up-grant';
import {
  FibuAkteurVerweigert,
  STP_PUFFER_S,
  erneuteAnmeldungTx,
  kanzleiAkteurTx,
  kanzleiMandantenListeTx,
  portalAkteurTx,
  prueferAkteurTx,
  type FibuVerweigerungsGrund,
} from '../akteur';
import { fibuDienstZuruecksetzen } from '../dienst';

// Quality hat Platzhalter-URLs, aber keine Datenbank: lokal FIBU_AKTEUR_DB_TEST=1,
// im db-CI-Job DB_TESTS=1. In CI scheitert die Suite ohne Opt-in.
const enabled = process.env.FIBU_AKTEUR_DB_TEST === '1' || process.env.DB_TESTS === '1';
if (!enabled && process.env.CI === 'true') {
  throw new Error(
    'FIBU_AKTEUR_DB_TEST=1 oder DB_TESTS=1 fehlt: in CI wird keine DB-Suite übersprungen.',
  );
}

const IN_EINER_STUNDE = () => new Date(Date.now() + 3_600_000).toISOString();
const ANMELDUNG_MS = Date.now() - 60_000;

type Rolle = 'EMPLOYEE' | 'PARTNER' | 'ADMIN';

/** Fachfehler nach dem Einlösen (Rollback der Transaktion). */
class Abbruch extends Error {}
type Recht = 'FIBU_BOOK' | 'FIBU_POST' | 'FIBU_ADMIN' | 'PAYROLL_MANAGE';

interface Konto {
  id: string;
  tenantId: string;
  roles: Rolle[];
  permissions: Recht[];
  accountKind: 'STAFF' | 'FIBU_AUDITOR';
}

(enabled ? describe : describe.skip)('fibu-Akteursabbildung (F5)', () => {
  const owner = new PrismaClient({
    adapter: createPostgresAdapter(optionalDatabaseUrl(process.env.DATABASE_URL)),
  });
  const app = new PrismaClient({
    adapter: createPostgresAdapter(optionalDatabaseUrl(process.env.DATABASE_APP_URL)),
  });
  const ORIGINAL_ENV = process.env;
  const tenants: string[] = [];
  let tenantId = '';
  let fremderTenant = '';
  const konto: Record<string, Konto> = {};
  const mandant: Record<string, string> = {};
  const kontakt: Record<string, { id: string; clientId: string; email: string }> = {};

  async function neuerTenant(name: string): Promise<string> {
    const id = (await owner.tenant.create({ data: { slug: `fibu-akteur-${randomUUID()}`, name } }))
      .id;
    tenants.push(id);
    return id;
  }

  async function person(
    key: string,
    tenant: string,
    daten: {
      roles?: Rolle[];
      permissions?: Recht[];
      accountKind?: 'STAFF' | 'FIBU_AUDITOR';
      active?: boolean;
    } = {},
  ) {
    const roles = daten.roles ?? [];
    const permissions = daten.permissions ?? [];
    const accountKind = daten.accountKind ?? 'STAFF';
    const id = (
      await owner.staffUser.create({
        data: {
          tenantId: tenant,
          email: `${key}-${randomUUID()}@example.test`,
          fullName: `  Person ${key}  `,
          passwordHash: 'synthetic',
          accountKind,
          active: daten.active ?? true,
          roles: { create: roles.map((role) => ({ role })) },
          permissions: { create: permissions.map((permission) => ({ permission })) },
        },
      })
    ).id;
    konto[key] = { id, tenantId: tenant, roles, permissions, accountKind };
  }

  async function setzeModule(tenant: string, fibu: boolean) {
    await owner.tenantSetting.upsert({
      where: { tenantId_key: { tenantId: tenant, key: 'modules' } },
      create: { tenantId: tenant, key: 'modules', value: { fibu } },
      update: { value: { fibu } },
    });
  }

  async function setzeModus(mode: 'OPEN' | 'RESTRICTED') {
    await owner.tenantSetting.upsert({
      where: { tenantId_key: { tenantId, key: 'access' } },
      create: { tenantId, key: 'access', value: { clientAccessMode: mode } },
      update: { value: { clientAccessMode: mode } },
    });
  }

  beforeAll(async () => {
    // fibu konfiguriert (managed), damit fibuAktivTx nur noch am Modulschalter hängt.
    process.env = {
      ...ORIGINAL_ENV,
      FIBU_DEPLOYMENT: 'managed',
      FIBU_URL: 'http://fibu-api:3300',
      FIBU_SERVICE_TOKEN: randomBytes(32).toString('base64url'),
      FIBU_ACTOR_PRIVATE_KEY: generateKeyPairSync('ed25519')
        .privateKey.export({ format: 'der', type: 'pkcs8' })
        .toString('base64'),
      FIBU_ACTOR_KEY_ID: 'kk-test',
    };
    fibuDienstZuruecksetzen();

    tenantId = await neuerTenant('fibu Akteur');
    fremderTenant = await neuerTenant('fibu Akteur fremd');
    await setzeModule(tenantId, true);
    await setzeModule(fremderTenant, true);
    await person('admin', tenantId, { roles: ['ADMIN'] });
    await person('partner', tenantId, { roles: ['PARTNER'] });
    await person('buchhaltung', tenantId, {
      roles: ['EMPLOYEE'],
      permissions: ['FIBU_POST', 'FIBU_BOOK', 'PAYROLL_MANAGE'],
    });
    await person('mitarbeiter', tenantId, { roles: ['EMPLOYEE'] });
    await person('inaktiv', tenantId, { roles: ['ADMIN'], active: false });
    await person('pruefer', tenantId, { accountKind: 'FIBU_AUDITOR' });
    await person('prueferInaktiv', tenantId, { accountKind: 'FIBU_AUDITOR', active: false });
    await person('fremd', fremderTenant, { roles: ['ADMIN'] });

    const neu = async (key: string, tenant: string, daten: { vertraulich?: boolean } = {}) => {
      mandant[key] = (
        await owner.client.create({
          data: { tenantId: tenant, kind: 'JURPERS', name: `Mandant ${key}`, ...daten },
        })
      ).id;
    };
    await neu('offen', tenantId);
    await neu('vertraulich', tenantId, { vertraulich: true });
    await neu('anonymisiert', tenantId);
    await owner.client.update({
      where: { id: mandant.anonymisiert! },
      data: { anonymizedAt: new Date() },
    });
    await neu('fremd', fremderTenant);

    // Portal: zugelassene Mandanten brauchen eine verifizierte GwG-Prüfung.
    await createVerifiedLegalEntityGwgFixture(owner as never, {
      tenantId,
      clientId: mandant.offen!,
      verifiedBy: konto.admin!.id,
      registerNumber: `HRB-${randomUUID().slice(0, 8)}`,
    });
    await owner.client.update({ where: { id: mandant.offen! }, data: { allowActive: true } });
    const neuerKontakt = async (key: string, clientKey: string, active = true) => {
      const email = `${key}-${randomUUID()}@example.test`;
      const c = await owner.clientContact.create({
        data: {
          tenantId,
          clientId: mandant[clientKey]!,
          email,
          fullName: `Kontakt ${key}`,
          active,
        },
      });
      kontakt[key] = { id: c.id, clientId: mandant[clientKey]!, email };
    };
    await neuerKontakt('aktiv', 'offen');
    await neuerKontakt('inaktiv', 'offen', false);
    await neuerKontakt('nichtZugelassen', 'vertraulich');
  });

  afterAll(async () => {
    process.env = ORIGINAL_ENV;
    fibuDienstZuruecksetzen();
    try {
      // staff_step_up_grant hängt ohne Kaskade am Tenant (wie die Sicherheitsschlüssel).
      await owner.staffStepUpGrant.deleteMany({ where: { tenantId: { in: tenants } } });
      for (const id of tenants) await owner.tenant.delete({ where: { id } });
    } finally {
      await Promise.all([owner.$disconnect(), app.$disconnect()]);
    }
  }, 60_000);

  beforeEach(() => {
    audits.length = 0;
  });

  function sitzung(
    key: string,
    aenderung: Partial<StaffSession['user']> & { expires?: string } = {},
  ): StaffSession {
    const k = konto[key]!;
    const { expires, ...user } = aenderung;
    return {
      user: {
        id: k.id,
        email: `${key}@example.test`,
        name: key,
        fullName: key,
        tenantId: k.tenantId,
        staffId: k.id,
        roles: k.roles,
        permissions: k.permissions,
        accountKind: k.accountKind,
        authMethod: 'totp',
        authRevision: 0,
        sessionIssuedAt: Math.floor(ANMELDUNG_MS / 1000),
        sessionIssuedAtMs: ANMELDUNG_MS,
        ...user,
      },
      expires: expires ?? IN_EINER_STUNDE(),
    } as StaffSession;
  }

  function ctx(session: StaffSession): StaffCtx {
    return {
      session,
      ctx: { tenantId: session.user.tenantId, actorId: session.user.staffId, actorType: 'STAFF' },
      tenantId: session.user.tenantId,
      staffId: session.user.staffId,
    };
  }

  function portalSitzung(
    key: string,
    aenderung: { clientId?: string; email?: string; expires?: string } = {},
  ): PortalSession {
    const k = kontakt[key]!;
    return {
      user: {
        id: k.id,
        email: aenderung.email ?? k.email,
        name: key,
        fullName: key,
        tenantId,
        contactId: k.id,
        clientId: aenderung.clientId ?? k.clientId,
        sessionIssuedAt: 0,
        sessionOriginContactId: k.id,
      },
      expires: aenderung.expires ?? IN_EINER_STUNDE(),
    } as PortalSession;
  }

  /** Transaktion der App-Rolle im Tenant-Kontext, wie withTenantContext. */
  function imTenant<T>(
    tenant: string,
    actor: { id: string; type: 'STAFF' | 'CLIENT_CONTACT' },
    run: (tx: TxClient) => Promise<T>,
  ): Promise<T> {
    return app.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT set_config('app.current_tenant_id', ${tenant}, true),
        set_config('app.current_actor_id', ${actor.id}, true),
        set_config('app.current_actor_type', ${actor.type}, true)`;
      return run(tx as TxClient);
    });
  }

  const alsStaff = <T>(s: StaffSession, run: (tx: TxClient) => Promise<T>) =>
    imTenant(s.user.tenantId, { id: s.user.staffId, type: 'STAFF' }, run);

  const kanzlei = (s: StaffSession, mandantId?: string) =>
    alsStaff(s, (tx) => kanzleiAkteurTx(tx, s, mandantId === undefined ? {} : { mandantId }));

  const pruefer = (s: StaffSession, freigabe?: { id: string; mandantId: string }) =>
    alsStaff(s, (tx) => prueferAkteurTx(tx, s, freigabe ? { freigabe } : {}));

  const portal = (s: PortalSession) =>
    imTenant(tenantId, { id: s.user.contactId, type: 'CLIENT_CONTACT' }, (tx) =>
      portalAkteurTx(tx, s),
    );

  async function grund(p: Promise<unknown>): Promise<FibuVerweigerungsGrund> {
    try {
      await p;
    } catch (error) {
      const verweigert = erwarteAnwendungsfehler(error, {
        klasse: FibuAkteurVerweigert,
        meldung: /^Kein Zugriff auf die Finanzbuchführung\.$/,
      });
      return (verweigert as FibuAkteurVerweigert).grund;
    }
    throw new Error('keine Verweigerung');
  }

  /** Die Abbildung erfüllt das strikte Claims-Schema des Vertrags. */
  function vertragsgemaess(akteur: FibuAkteurAngaben, iat = Math.floor(Date.now() / 1000)) {
    return AkteurClaimsSchema.safeParse({
      ...akteur,
      iss: 'kanzleikonsole',
      aud: 'fibu',
      iat,
      exp: iat + 30,
      jti: 'a'.repeat(32),
      req: { m: 'POST', p: '/v1/ich', b: 'b'.repeat(43) },
    }).success;
  }

  describe('Kanzleiperson (knd KANZLEI)', () => {
    it('bildet Person, Name, Rechte und Leitung aus dem aktuellen Datenbestand ab', async () => {
      await setzeModus('OPEN');
      const admin = await kanzlei(sitzung('admin'));
      expect(admin).toEqual({
        tnt: tenantId,
        sub: konto.admin!.id,
        knd: 'KANZLEI',
        nam: 'Person admin',
        rechte: ['buchen', 'festschreiben', 'verwalten'],
        ltg: true,
      });
      expect(vertragsgemaess(admin)).toBe(true);
      expect(await kanzlei(sitzung('partner'))).toMatchObject({
        rechte: ['buchen', 'festschreiben', 'verwalten'],
        ltg: true,
      });
      // Einzelrechte in kanonischer Reihenfolge, andere Rechte zählen nicht.
      const buchhaltung = await kanzlei(sitzung('buchhaltung'));
      expect(buchhaltung).toMatchObject({ rechte: ['buchen', 'festschreiben'], ltg: false });
      expect(vertragsgemaess(buchhaltung)).toBe(true);
      expect(await kanzlei(sitzung('mitarbeiter'))).toMatchObject({ rechte: [], ltg: false });
    });

    it('setzt cli nur mit Mandantenzugriff (OPEN, RESTRICTED, vertraulich)', async () => {
      await setzeModus('OPEN');
      const akteur = await kanzlei(sitzung('mitarbeiter'), mandant.offen);
      expect(akteur.cli).toEqual({ id: mandant.offen });
      expect(vertragsgemaess(akteur)).toBe(true);
      expect(await grund(kanzlei(sitzung('mitarbeiter'), mandant.vertraulich))).toBe(
        'KEIN_MANDANTENZUGRIFF',
      );
      expect((await kanzlei(sitzung('partner'), mandant.vertraulich)).cli).toEqual({
        id: mandant.vertraulich,
      });
      await setzeModus('RESTRICTED');
      try {
        expect(await grund(kanzlei(sitzung('buchhaltung'), mandant.offen))).toBe(
          'KEIN_MANDANTENZUGRIFF',
        );
        expect((await kanzlei(sitzung('admin'), mandant.offen)).cli?.id).toBe(mandant.offen);
      } finally {
        await setzeModus('OPEN');
      }
    });

    it('Red Team: fremder Mandant, fremder Tenant, keine UUID', async () => {
      expect(await grund(kanzlei(sitzung('admin'), mandant.fremd))).toBe('KEIN_MANDANTENZUGRIFF');
      expect(await grund(kanzlei(sitzung('admin'), randomUUID()))).toBe('KEIN_MANDANTENZUGRIFF');
      expect(await grund(kanzlei(sitzung('admin'), 'kein-uuid'))).toBe('KEIN_MANDANTENZUGRIFF');
      expect(await grund(kanzlei(sitzung('fremd', { tenantId })))).toBe('PERSON_INAKTIV');
      expect(await grund(kanzlei(sitzung('admin', { tenantId: fremderTenant })))).toBe(
        'PERSON_INAKTIV',
      );
      expect(await grund(kanzlei({ user: { tenantId: 'x' } } as StaffSession))).toBe(
        'SITZUNG_UNGUELTIG',
      );
    });

    it('Red Team: deaktiviertes Konto, abgelaufene Sitzung, falsche Kontoart', async () => {
      expect(await grund(kanzlei(sitzung('inaktiv')))).toBe('PERSON_INAKTIV');
      expect(
        await grund(kanzlei(sitzung('admin', { expires: new Date(Date.now() - 1).toISOString() }))),
      ).toBe('SITZUNG_ABGELAUFEN');
      // Prüferkonto als Kanzleiperson: weder mit ehrlicher noch mit gefälschter Kontoart.
      expect(await grund(kanzlei(sitzung('pruefer')))).toBe('KONTOART');
      expect(await grund(kanzlei(sitzung('pruefer', { accountKind: 'STAFF' })))).toBe('KONTOART');
      expect(await grund(kanzlei(sitzung('admin', { accountKind: 'FIBU_AUDITOR' })))).toBe(
        'KONTOART',
      );
    });

    it('Red Team: bestätigt keine Rollen oder Rechte, die die Datenbank nicht kennt', async () => {
      expect(await grund(kanzlei(sitzung('mitarbeiter', { roles: ['ADMIN'] })))).toBe(
        'SITZUNG_VERALTET',
      );
      expect(
        await grund(kanzlei(sitzung('mitarbeiter', { permissions: ['FIBU_POST'] }), mandant.offen)),
      ).toBe('SITZUNG_VERALTET');
      expect(await grund(kanzlei(sitzung('buchhaltung', { permissions: ['FIBU_BOOK'] })))).toBe(
        'SITZUNG_VERALTET',
      );
    });

    it('Mandantenliste der Arbeitsliste: genau die zugreifbaren Mandanten des Tenants', async () => {
      await setzeModus('OPEN');
      const { akteur, liste } = await alsStaff(sitzung('mitarbeiter'), (tx) =>
        kanzleiMandantenListeTx(tx, sitzung('mitarbeiter')),
      );
      expect(akteur.cli).toBeUndefined();
      expect(vertragsgemaess(akteur)).toBe(true);
      expect(liste.mandantIds).toContain(mandant.offen);
      expect(liste.mandantIds).not.toContain(mandant.vertraulich);
      expect(liste.mandantIds).not.toContain(mandant.fremd);
      const admin = await alsStaff(sitzung('admin'), (tx) =>
        kanzleiMandantenListeTx(tx, sitzung('admin')),
      );
      expect(admin.liste.mandantIds).toContain(mandant.vertraulich);
      expect(admin.liste.mandantIds).toEqual([...admin.liste.mandantIds].sort());
    });
  });

  describe('Erneute Anmeldung (Claim stp)', () => {
    const aktion = 'FIBU_BATCH_POST' as const;

    async function bestaetige(
      s: StaffSession,
      action: string = aktion,
      sessionRef = stepUpSessionRef(s)!,
    ) {
      return alsStaff(s, (tx) =>
        insertStaffStepUpGrant(tx, {
          tenantId: s.user.tenantId,
          staffUserId: s.user.staffId,
          sessionRef,
          action,
          method: 'totp',
          ttlSeconds: 300,
        }),
      );
    }

    function einloesen(s: StaffSession, mandantId = mandant.offen, jetzt?: Date) {
      return alsStaff(s, async (tx) => {
        const basis = await kanzleiAkteurTx(tx, s, { mandantId });
        return erneuteAnmeldungTx(tx, ctx(s), basis, aktion, jetzt ? { jetzt } : {});
      });
    }

    async function offen(id: string): Promise<boolean> {
      const zeile = await owner.staffStepUpGrant.findUniqueOrThrow({ where: { id } });
      return zeile.consumedAt === null;
    }

    async function verlangtNeu(p: Promise<unknown>) {
      const fehler = await p.then(
        () => null,
        (e: unknown) => e,
      );
      erwarteAnwendungsfehler(fehler, { klasse: StepUpRequiredError });
    }

    it('verbraucht die Bestätigung beim Ausstellen und schreibt stp (akt, gid, zt)', async () => {
      const s = sitzung('buchhaltung');
      const grant = await bestaetige(s);
      const akteur = await einloesen(s);
      expect(akteur.stp).toEqual({
        akt: aktion,
        gid: grant.id,
        zt: Math.floor(grant.confirmedAt.getTime() / 1000),
      });
      expect(akteur).toMatchObject({ knd: 'KANZLEI', cli: { id: mandant.offen } });
      expect(vertragsgemaess(akteur)).toBe(true);
      expect(await offen(grant.id)).toBe(false);
      expect(audits).toEqual([{ action: 'auth.step_up.consume', resourceId: grant.id }]);
    });

    it('Red Team: Wiederverwendung – eine Bestätigung trägt genau eine Bestätigung an fibu', async () => {
      const s = sitzung('buchhaltung');
      await bestaetige(s);
      await einloesen(s);
      await verlangtNeu(einloesen(s));
    });

    it('Red Team: Bestätigung einer fremden Sitzung, Person oder Aktion gilt nicht', async () => {
      const s = sitzung('buchhaltung');
      const andereSitzung = sitzung('buchhaltung', { sessionIssuedAtMs: ANMELDUNG_MS + 1 });
      const grant = await bestaetige(andereSitzung);
      await verlangtNeu(einloesen(s));
      expect(await offen(grant.id)).toBe(true);
      // Andere Aktion derselben Sitzung.
      const export_ = await bestaetige(s, 'FIBU_EXPORT');
      await verlangtNeu(einloesen(s));
      expect(await offen(export_.id)).toBe(true);
      // Bestätigung einer anderen Person: unter RLS nicht einmal sichtbar.
      const admin = sitzung('admin');
      const fremd = await bestaetige(admin);
      await verlangtNeu(einloesen(s));
      expect(await offen(fremd.id)).toBe(true);
    });

    it('Red Team: abgelaufene Bestätigung', async () => {
      const s = sitzung('buchhaltung');
      const [abgelaufen] = await owner.$queryRaw<{ id: string }[]>`
        INSERT INTO staff_step_up_grant
          (tenant_id, staff_user_id, action, session_ref, method, confirmed_at, expires_at)
        VALUES (${tenantId}::uuid, ${s.user.staffId}::uuid, ${aktion}, ${stepUpSessionRef(s)},
                'totp', now() - interval '10 minutes', now() - interval '5 minutes')
        RETURNING id::text AS id`;
      await verlangtNeu(einloesen(s));
      expect(await offen(abgelaufen!.id)).toBe(true);
    });

    it('löst keine Bestätigung ein, die für den Vertrag zu alt wäre, und lässt sie offen', async () => {
      const s = sitzung('buchhaltung');
      const grant = await bestaetige(s);
      const spaeter = new Date(
        grant.confirmedAt.getTime() + (STP_MAX_ALTER_S - STP_PUFFER_S + 1) * 1000,
      );
      await verlangtNeu(einloesen(s, mandant.offen, spaeter));
      expect(await offen(grant.id)).toBe(true);
      // Knapp innerhalb der Grenze: eingelöst, und der Vertrag nimmt es an.
      const knapp = new Date(grant.confirmedAt.getTime() + (STP_MAX_ALTER_S - STP_PUFFER_S) * 1000);
      const akteur = await einloesen(s, mandant.offen, knapp);
      expect(vertragsgemaess(akteur, Math.floor(knapp.getTime() / 1000) + STP_PUFFER_S)).toBe(true);
    });

    it('rollt das Einlösen zurück, wenn die Transaktion scheitert', async () => {
      const s = sitzung('buchhaltung');
      const grant = await bestaetige(s);
      await expect(
        alsStaff(s, async (tx) => {
          const basis = await kanzleiAkteurTx(tx, s, { mandantId: mandant.offen });
          await erneuteAnmeldungTx(tx, ctx(s), basis, aktion);
          throw new Abbruch('Vorbereitung gescheitert');
        }),
      ).rejects.toBeInstanceOf(Abbruch);
      expect(await offen(grant.id)).toBe(true);
    });

    it('Red Team: stp nur für die eigene Kanzleiperson, nie für andere Akteure', async () => {
      const s = sitzung('buchhaltung');
      await bestaetige(s);
      const admin = await kanzlei(sitzung('admin'));
      expect(await grund(alsStaff(s, (tx) => erneuteAnmeldungTx(tx, ctx(s), admin, aktion)))).toBe(
        'KEINE_ERNEUTE_ANMELDUNG',
      );
      const portalAkteur = await portal(portalSitzung('aktiv'));
      expect(
        await grund(alsStaff(s, (tx) => erneuteAnmeldungTx(tx, ctx(s), portalAkteur, aktion))),
      ).toBe('KEINE_ERNEUTE_ANMELDUNG');
    });
  });

  describe('Prüferkonto (knd PRUEFER)', () => {
    const freigabe = (mandantId: string) => ({ id: randomUUID(), mandantId });

    it('bestätigt ein aktives Prüferkonto ohne Rechte, mit pfg nur für einen gültigen Mandanten', async () => {
      const ohne = await pruefer(sitzung('pruefer'));
      expect(ohne).toEqual({
        tnt: tenantId,
        sub: konto.pruefer!.id,
        knd: 'PRUEFER',
        nam: 'Person pruefer',
      });
      expect(vertragsgemaess(ohne)).toBe(true);
      const f = freigabe(mandant.offen!);
      const mit = await pruefer(sitzung('pruefer'), f);
      expect(mit).toEqual({ ...ohne, pfg: f.id });
      expect(vertragsgemaess(mit)).toBe(true);
      expect(mit.cli).toBeUndefined();
    });

    it('Red Team: anonymisierter, fremder und unbekannter Mandant', async () => {
      expect(await grund(pruefer(sitzung('pruefer'), freigabe(mandant.anonymisiert!)))).toBe(
        'MANDANT_ANONYMISIERT',
      );
      expect(await grund(pruefer(sitzung('pruefer'), freigabe(mandant.fremd!)))).toBe(
        'KEIN_MANDANTENZUGRIFF',
      );
      expect(await grund(pruefer(sitzung('pruefer'), freigabe(randomUUID())))).toBe(
        'KEIN_MANDANTENZUGRIFF',
      );
      expect(
        await grund(pruefer(sitzung('pruefer'), { id: 'kein-uuid', mandantId: mandant.offen! })),
      ).toBe('KEIN_MANDANTENZUGRIFF');
    });

    it('Red Team: deaktiviertes Konto, falsche Kontoart, Sitzung mit Rollen', async () => {
      expect(await grund(pruefer(sitzung('prueferInaktiv')))).toBe('PERSON_INAKTIV');
      expect(await grund(pruefer(sitzung('admin')))).toBe('KONTOART');
      expect(await grund(pruefer(sitzung('admin', { accountKind: 'FIBU_AUDITOR' })))).toBe(
        'KONTOART',
      );
      expect(await grund(pruefer(sitzung('pruefer', { accountKind: 'STAFF' })))).toBe('KONTOART');
      expect(await grund(pruefer(sitzung('pruefer', { roles: ['ADMIN'] })))).toBe(
        'SITZUNG_VERALTET',
      );
      expect(
        await grund(
          pruefer(sitzung('pruefer', { expires: new Date(Date.now() - 1).toISOString() })),
        ),
      ).toBe('SITZUNG_ABGELAUFEN');
    });

    it('Red Team: Modul fibu aus – keine Prüferbestätigung', async () => {
      await setzeModule(tenantId, false);
      try {
        expect(await grund(pruefer(sitzung('pruefer')))).toBe('NICHT_AKTIV');
        expect(await grund(pruefer(sitzung('pruefer'), freigabe(mandant.offen!)))).toBe(
          'NICHT_AKTIV',
        );
      } finally {
        await setzeModule(tenantId, true);
      }
    });
  });

  describe('Mandantenkontakt (knd MANDANT)', () => {
    it('bildet aktive Kontakte mit Portalzugang auf ihren Mandanten ab', async () => {
      const akteur = await portal(portalSitzung('aktiv'));
      expect(akteur).toEqual({
        tnt: tenantId,
        sub: kontakt.aktiv!.id,
        knd: 'MANDANT',
        nam: 'Kontakt aktiv',
        cli: { id: mandant.offen },
      });
      expect(vertragsgemaess(akteur)).toBe(true);
    });

    it('Red Team: inaktiver Kontakt, nicht zugelassener und fremder Mandant, andere E-Mail', async () => {
      expect(await grund(portal(portalSitzung('inaktiv')))).toBe('KEIN_PORTALZUGANG');
      expect(await grund(portal(portalSitzung('nichtZugelassen')))).toBe('KEIN_PORTALZUGANG');
      expect(await grund(portal(portalSitzung('aktiv', { clientId: mandant.vertraulich })))).toBe(
        'KEIN_PORTALZUGANG',
      );
      expect(await grund(portal(portalSitzung('aktiv', { email: 'anders@example.test' })))).toBe(
        'KEIN_PORTALZUGANG',
      );
    });

    it('Red Team: anonymisierter Mandant gibt keinen Portalzugang', async () => {
      await owner.client.update({
        where: { id: mandant.offen! },
        data: { anonymizedAt: new Date() },
      });
      try {
        expect(await grund(portal(portalSitzung('aktiv')))).toBe('KEIN_PORTALZUGANG');
      } finally {
        await owner.client.update({ where: { id: mandant.offen! }, data: { anonymizedAt: null } });
      }
    });
  });
});
