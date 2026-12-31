// Fachkatalog: ACCESS-TENANT-RLS-001, CLIENT-MANDATE-LIFECYCLE-001
//
// Anmeldung im Portal gegen PostgreSQL mit der Portalrolle: Link anfordern, einlösen, Sitzung
// prüfen, abmelden. Ersetzt sind Cookies, Anstoß und Lebenszeichen des Workers. Den Versand prüft
// login-link-db.test.ts im Worker.
import { mitGesetztemAkteur, sitzungAusDemCookie } from '@taxtronik/db/testing/portalprozess';
import { randomBytes, randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { dbAbgewiesen, anwendungAbgewiesen } from '@taxtronik/db/testing/db-fehler';
import { dbSuite } from '@taxtronik/db/testing/db-suite';

const h = vi.hoisted(() => ({
  cookies: new Map<string, string>(),
  kickJob: vi.fn(),
  workerIsActive: vi.fn(),
}));
vi.mock('next/headers', () => ({
  cookies: async () => ({
    get: (name: string) => {
      const value = h.cookies.get(name);
      return value === undefined ? undefined : { name, value };
    },
    getAll: () => [...h.cookies].map(([name, value]) => ({ name, value })),
    set: (name: string, value: string) => void h.cookies.set(name, value),
  }),
}));
vi.mock('react', async (original) => ({
  ...(await original<typeof import('react')>()),
  cache: <T>(fn: T) => fn,
}));
vi.mock('next-auth', () => ({
  default: () => ({ handlers: {}, signIn: vi.fn(), signOut: vi.fn() }),
}));
vi.mock('@/server/mail/kick', () => ({ kickJob: h.kickJob }));
vi.mock('@/server/jobs/worker-aktiv', () => ({ workerIsActive: h.workerIsActive }));
vi.mock('@/server/logger', () => ({ log: { warn: vi.fn(), info: vi.fn(), error: vi.fn() } }));
import { NextRequest } from 'next/server';
import { POST as abmelden } from '@/app/api/portal/logout/route';
import { prismaOwner as owner } from '@taxtronik/db/owner-client';
import { withEmptyContext } from '@taxtronik/db/tenant-context';
import {
  alsKontakt,
  portalKontakte,
  VORGESPIELT,
  vorgespielt,
  type Portalkontakt,
} from '@/server/portal/__tests__/portal-kontakte';
import { inspectMagicLink, requestMagicLink, verifyMagicLink } from '../magic-link';
import { portalAuth } from '../portal';
import { portalSessionSecret, writePortalSession } from '../portal-session';
import { hashToken } from '../token-hash';

const NUR_LEER = { sqlState: '42501', meldung: 'Nur ohne Kanzlei und Person im Kontext' } as const;

sitzungAusDemCookie();

dbSuite('Anmeldung im Portal mit der Portalrolle', () => {
  let ich: Portalkontakt;
  let nachbar: Portalkontakt;
  let beendet: Portalkontakt;
  let fremd: Portalkontakt;
  let slug = '';
  let email = '';

  beforeAll(async () => {
    ({ ich, nachbar, beendet, fremd } = await portalKontakte());
    ({ slug } = await owner.tenant.findUniqueOrThrow({ where: { id: ich.tenantId } }));
  });

  // Je Fall eine eigene Adresse: Kontakt des eigenen, des beendeten und des fremden Mandanten.
  beforeEach(async () => {
    vi.clearAllMocks();
    h.workerIsActive.mockResolvedValue(true);
    h.cookies.clear();
    email = `anna-${randomUUID()}@example.test`;
    await owner.clientContact.updateMany({
      where: { id: { in: [ich, beendet, fremd].map((k) => k.contactId) } },
      data: { email, active: true, lastLoginAt: null },
    });
    await owner.clientContact.update({
      where: { id: nachbar.contactId },
      data: { email: `${randomUUID()}@example.test` },
    });
  });

  afterAll(async () => {
    // Append-only Nachweise: Die Probe-Kanzleien bleiben in der Wegwerf-Datenbank.
    await owner.$disconnect();
  });

  const auftrag = (adresse = email) =>
    owner.loginLinkRequest.findFirst({ where: { tenantId: ich.tenantId, email: adresse } });
  /** Link, wie ihn der Worker ausstellt; Vorgabe: an die Adresse gebunden, 30 Minuten gültig. */
  async function link(
    daten: { contactId?: string; expiresAt?: Date; consumedAt?: Date; tenantId?: string } = {},
  ): Promise<string> {
    const token = randomBytes(32).toString('base64url');
    await owner.magicLink.create({
      data: {
        tenantId: ich.tenantId,
        email,
        tokenHash: hashToken(token),
        expiresAt: new Date(Date.now() + 30 * 60_000),
        ...daten,
      },
    });
    return token;
  }
  const stand = (token: string) =>
    owner.magicLink.findUniqueOrThrow({
      where: { tokenHash: hashToken(token) },
      select: { consumedAt: true },
    });
  /** Zweites Profil derselben Adresse bei einem anderen Mandanten der Kanzlei. */
  const zweitesProfil = () =>
    owner.clientContact.update({ where: { id: nachbar.contactId }, data: { email } });
  /** Kennung des Kontakts, für den der Link angemeldet hat; das Cookie trägt danach die Sitzung. */
  const angemeldetMit = async (token: string, wahl?: string): Promise<string | null> => {
    const geheimnis = await verifyMagicLink(token, wahl);
    if (!geheimnis) return null;
    await writePortalSession(geheimnis);
    return (await portalAuth())!.user.contactId;
  };

  describe('Link anfordern', () => {
    it('legt für bekannte und unbekannte Adressen denselben Auftrag ab und antwortet gleich (S-09)', async () => {
      const unbekannt = `niemand-${randomUUID()}@example.test`;
      const antworten = [];
      for (const adresse of [email, unbekannt]) {
        antworten.push(
          await requestMagicLink({
            tenantSlug: slug,
            email: adresse,
            returnTo: '/portal/documents',
            withoutIp: true,
          }),
        );
        expect(await auftrag(adresse)).toMatchObject({
          contactId: null,
          returnTo: '/portal/documents',
          withoutIp: true,
          status: 'QUEUED',
          startedAt: null,
        });
      }
      expect(antworten).toEqual([{ delayed: false }, { delayed: false }]);
      expect(h.kickJob.mock.calls).toEqual([['loginLinkDeliver'], ['loginLinkDeliver']]);
      expect(await owner.magicLink.count({ where: { email: { in: [email, unbekannt] } } })).toBe(0);
    });

    it('sieht dabei kein Konto an: Die Funktion liest weder Kontakte noch Mandanten', async () => {
      const [funktionen] = await owner.$queryRaw<{ quelle: string }[]>`
        SELECT string_agg(prosrc, ' ') AS quelle FROM pg_proc
         WHERE oid IN (
           'app.portal_login_link_request(text, text, text, boolean)'::regprocedure,
           'app.login_link_request_open(uuid, public.citext, uuid, text, boolean)'::regprocedure,
           'app.tenant_id_for_slug(text)'::regprocedure)`;
      expect(funktionen!.quelle).toContain('login_link_request');
      expect(funktionen!.quelle).not.toMatch(/client_contact|public\.client\b|magic_link/);
    });

    it('erneuert je Adresse höchstens einmal je Minute, auch bei gleichzeitigen Aufrufen', async () => {
      const anfordern = (adresse = email) =>
        requestMagicLink({ tenantSlug: slug, email: adresse, withoutIp: false });
      await Promise.all([anfordern(), anfordern(email.toUpperCase()), anfordern()]);
      const erster = (await auftrag())!;
      expect(await owner.loginLinkRequest.count({ where: { email } })).toBe(1);

      await owner.loginLinkRequest.update({
        where: { id: erster.id },
        data: { status: 'SENT', startedAt: new Date() },
      });
      await anfordern();
      expect(await auftrag()).toMatchObject({ id: erster.id, status: 'SENT' });

      await owner.loginLinkRequest.update({
        where: { id: erster.id },
        data: { createdAt: new Date(Date.now() - 61_000) },
      });
      await anfordern();
      const neuer = (await auftrag())!;
      expect(neuer).toMatchObject({ status: 'QUEUED', startedAt: null });
      expect(neuer.id).not.toBe(erster.id);

      // Einen laufenden Versand unterbricht erst ein Ausfall des Workers.
      const seit = (minuten: number) =>
        owner.loginLinkRequest.update({
          where: { id: neuer.id },
          data: {
            status: 'SENDING',
            createdAt: new Date(Date.now() - 10 * 60_000),
            startedAt: new Date(Date.now() - minuten * 60_000),
          },
        });
      await seit(4);
      await anfordern();
      expect(await auftrag()).toMatchObject({ id: neuer.id, status: 'SENDING' });
      await seit(6);
      await anfordern();
      expect(await auftrag()).toMatchObject({ status: 'QUEUED' });
    });

    it('nimmt für eine unbekannte Kanzlei und ein fremdes Ziel nichts an', async () => {
      await expect(
        requestMagicLink({ tenantSlug: 'gibt-es-nicht', email, withoutIp: false }),
      ).resolves.toEqual({ delayed: false });
      expect(await owner.loginLinkRequest.count({ where: { email } })).toBe(0);
      await dbAbgewiesen(
        requestMagicLink({
          tenantSlug: slug,
          email,
          returnTo: 'https://example.test/',
          withoutIp: false,
        }),
        { sqlState: '23514', meldung: 'login_link_request_return_to_check' },
      );
    });

    it('erfährt nichts über Aufträge, Links und Zugänge', async () => {
      await requestMagicLink({ tenantSlug: slug, email, withoutIp: false });
      const { id } = (await auftrag())!;
      for (const [aufruf, was] of [
        ['SELECT id FROM public.login_link_request', 'table login_link_request'],
        ['SELECT id FROM public.magic_link', 'table magic_link'],
        [`SELECT app.login_link_request_status('${id}')`, 'function login_link_request_status'],
        [
          `SELECT app.login_link_request_for_contact('${ich.contactId}')`,
          'function login_link_request_for_contact',
        ],
        [`SELECT app.login_link_profiles('${id}')`, 'function login_link_profiles'],
        [
          `SELECT app.login_link_request_open('${ich.tenantId}', '${email}', NULL, NULL, false)`,
          'function login_link_request_open',
        ],
      ] as const) {
        await dbAbgewiesen(
          withEmptyContext((tx) => tx.$queryRawUnsafe(aufruf)),
          { sqlState: '42501', meldung: `permission denied for ${was}` },
        );
      }
    });
  });

  describe('Link einlösen', () => {
    it('zeigt nur offene Zugänge der Kanzlei und verbraucht den Link dabei nicht', async () => {
      const token = await link();
      expect(await inspectMagicLink(token)).toEqual({
        profiles: [
          {
            contactId: ich.contactId,
            contactName: 'Max Beispiel',
            clientName: 'Beispiel GmbH',
          },
        ],
      });
      expect(await stand(token)).toEqual({ consumedAt: null });
    });

    it('meldet an, vermerkt die Anmeldung und schreibt den Nachweis', async () => {
      const token = await link();
      const vorher = Date.now();
      expect(await angemeldetMit(token)).toBe(ich.contactId);
      expect((await portalAuth())!.user).toMatchObject({
        tenantId: ich.tenantId,
        clientId: ich.clientId,
        email,
        fullName: 'Max Beispiel',
      });
      const { consumedAt } = await stand(token);
      const { lastLoginAt } = await owner.clientContact.findUniqueOrThrow({
        where: { id: ich.contactId },
      });
      for (const zeit of [consumedAt, lastLoginAt]) {
        expect(Math.abs(zeit!.getTime() - vorher)).toBeLessThan(60_000);
      }
      expect(
        await owner.auditLog.findFirstOrThrow({
          where: { tenantId: ich.tenantId, action: 'auth.magic_link.consume' },
          orderBy: { id: 'desc' },
          select: { actorId: true, actorType: true, resourceId: true, after: true },
        }),
      ).toEqual({
        actorId: ich.contactId,
        actorType: 'CLIENT_CONTACT',
        resourceId: ich.contactId,
        after: { email },
      });
      expect(await inspectMagicLink(token)).toBeNull();
      expect(await verifyMagicLink(token)).toBeNull();
    });

    it('löst bei gleichzeitigen Aufrufen genau einmal ein', async () => {
      const token = await link();
      const ergebnisse = await Promise.all(Array.from({ length: 4 }, () => verifyMagicLink(token)));
      expect(ergebnisse.filter(Boolean)).toHaveLength(1);
      expect(
        await owner.auditLog.count({
          where: {
            tenantId: ich.tenantId,
            action: 'auth.magic_link.consume',
            after: { path: ['email'], equals: email },
          },
        }),
      ).toBe(1);
    });

    it('verlangt bei mehreren Profilen eine Auswahl, die zum Link gehört', async () => {
      await zweitesProfil();
      const token = await link();
      expect((await inspectMagicLink(token))!.profiles.map((p) => p.contactId).sort()).toEqual(
        [ich.contactId, nachbar.contactId].sort(),
      );
      for (const wahl of [undefined, beendet.contactId, fremd.contactId, randomUUID()]) {
        expect(await verifyMagicLink(token, wahl)).toBeNull();
      }
      expect(await stand(token)).toEqual({ consumedAt: null });
      expect(await angemeldetMit(token, nachbar.contactId)).toBe(nachbar.contactId);
    });

    it('öffnet mit einem Link der Kanzlei nur den Zugang, für den er bestellt ist', async () => {
      await zweitesProfil();
      const token = await link({ contactId: ich.contactId });
      expect((await inspectMagicLink(token))!.profiles).toHaveLength(1);
      expect(await verifyMagicLink(token, nachbar.contactId)).toBeNull();
      expect(await angemeldetMit(token)).toBe(ich.contactId);
    });

    it.each<[string, () => Promise<string>]>([
      ['abgelaufen', () => link({ expiresAt: new Date(Date.now() - 1_000) })],
      ['verbraucht', () => link({ consumedAt: new Date() })],
      ['zu einem beendeten Mandat', () => link({ contactId: beendet.contactId })],
      ['zu einem Kontakt einer anderen Kanzlei', () => link({ contactId: fremd.contactId })],
      ['unbekannt', async () => randomBytes(32).toString('base64url')],
      [
        'zu einem inzwischen deaktivierten Kontakt',
        async () => {
          const token = await link();
          await owner.clientContact.update({
            where: { id: ich.contactId },
            data: { active: false },
          });
          return token;
        },
      ],
    ])('nimmt einen Link nicht an, der %s ist', async (_wie, ausstellen) => {
      const token = await ausstellen();
      expect(await inspectMagicLink(token)).toBeNull();
      expect(await verifyMagicLink(token)).toBeNull();
    });

    it('nimmt nur den vollständigen Hash und nur ohne Kontext', async () => {
      const token = await link();
      const hash = hashToken(token);
      const beide = [
        (wert: string | null) => `SELECT * FROM app.portal_login_link_profiles(${literal(wert)})`,
        (wert: string | null) =>
          `SELECT * FROM app.portal_login_link_redeem(${literal(wert)}, NULL) s WHERE s IS NOT NULL`,
      ];
      const literal = (wert: string | null) => (wert === null ? 'NULL' : `'${wert}'`);
      for (const aufruf of beide) {
        for (const wert of [
          null,
          '',
          '%',
          token,
          hash.toUpperCase(),
          hash.slice(0, 63),
          `${hash}0`,
        ]) {
          expect(await withEmptyContext((tx) => tx.$queryRawUnsafe(aufruf(wert)))).toEqual([]);
        }
        for (const actorType of [...VORGESPIELT, 'CLIENT_CONTACT']) {
          await dbAbgewiesen(
            vorgespielt(ich, actorType, (tx) => tx.$queryRawUnsafe(aufruf(hash))),
            NUR_LEER,
          );
        }
      }
      await dbAbgewiesen(
        vorgespielt(
          ich,
          'CLIENT_CONTACT',
          (tx) =>
            tx.$executeRaw`SELECT app.portal_login_link_request(${slug}, ${email}, NULL, false)`,
        ),
        NUR_LEER,
      );
      expect(await stand(token)).toEqual({ consumedAt: null });
    });
  });

  describe('Sitzung', () => {
    const anmelden = async (k = ich) => {
      expect(
        await angemeldetMit(await link({ contactId: k.contactId, tenantId: k.tenantId })),
      ).toBe(k.contactId);
      return (await portalSessionSecret())!;
    };
    const wer = async () => (await portalAuth())?.user.contactId ?? null;
    /** Kennung hinter dem Geheimnis, wie sie die Datenbank einer Transaktion zuordnet. */
    const hinter = (geheimnis: string) =>
      withEmptyContext(async (tx) => {
        const [zeile] = await tx.$queryRaw<{ person: string | null }[]>`
          SELECT app.current_actor_id()::text AS person
            FROM set_config('app.portal_session', ${geheimnis}, true)`;
        return zeile!.person;
      });

    it('gehört dem Geheimnis: Die Datenbank kennt nur dessen Hash, das Cookie nur verschlüsselt', async () => {
      const geheimnis = await anmelden();
      expect(geheimnis).toMatch(/^[0-9a-f]{64}$/);
      expect(await hinter(geheimnis)).toBe(ich.contactId);
      expect(JSON.stringify([...h.cookies])).not.toContain(geheimnis);
      const [zeile] = await owner.$queryRaw<{ hash: string; stunden: number }[]>`
        SELECT encode(secret_hash, 'hex') AS hash,
               (extract(epoch FROM expires_at - created_at) / 3600)::int AS stunden
          FROM portal_session WHERE contact_id = ${ich.contactId}::uuid
         ORDER BY created_at DESC LIMIT 1`;
      expect(zeile).toEqual({ hash: hashToken(geheimnis), stunden: 24 });
      // Der Hash aus einer Sicherung oder eine Kennung aus einem Protokoll öffnen nichts.
      for (const geraten of [zeile!.hash, ich.contactId, geheimnis.toUpperCase(), '', ' '])
        expect(await hinter(geraten)).toBeNull();
    });

    it('endet nach 24 Stunden, auch wenn das Cookie noch gilt', async () => {
      const geheimnis = await anmelden();
      await owner.$executeRaw`
        UPDATE portal_session SET created_at = now() - interval '25 hours',
                                  expires_at = now() - interval '1 second'
         WHERE secret_hash = decode(${hashToken(geheimnis)}, 'hex')`;
      expect(await wer()).toBeNull();
      await anwendungAbgewiesen(
        alsKontakt(ich, (tx) => tx.document.count()),
        'Die Sitzung im Portal gilt nicht mehr.',
      );
    });

    it('endet mit dem Abmelden auf allen Geräten, ohne die Sitzungen anderer', async () => {
      const abmeldung = () =>
        abmelden(
          new NextRequest('http://localhost:3000/api/portal/logout', {
            method: 'POST',
            headers: { 'sec-fetch-site': 'same-origin' },
          }),
        );
      const andere = await anmelden(fremd);
      const erste = await anmelden();
      const zweite = await anmelden();
      expect((await abmeldung()).status).toBe(303);
      for (const geheimnis of [erste, zweite]) expect(await hinter(geheimnis)).toBeNull();
      expect(await hinter(andere)).toBe(fremd.contactId);
      // Eine beendete Sitzung beendet keine spätere.
      const spaeter = await anmelden();
      await writePortalSession(erste);
      expect((await abmeldung()).status).toBe(303);
      expect(await hinter(spaeter)).toBe(ich.contactId);
    });

    it.each<[string, () => Promise<unknown>, () => Promise<unknown>]>([
      [
        'der Kontakt deaktiviert ist',
        () => owner.clientContact.update({ where: { id: ich.contactId }, data: { active: false } }),
        () => owner.clientContact.update({ where: { id: ich.contactId }, data: { active: true } }),
      ],
      [
        'die Kanzlei die Adresse geändert hat',
        () =>
          owner.clientContact.update({
            where: { id: ich.contactId },
            data: { email: `neu-${randomUUID()}@example.test` },
          }),
        () => owner.clientContact.update({ where: { id: ich.contactId }, data: { email } }),
      ],
      [
        'das Mandat endet',
        () =>
          owner.client.update({
            where: { id: ich.clientId },
            data: { mandateEndedAt: new Date() },
          }),
        () => owner.client.update({ where: { id: ich.clientId }, data: { mandateEndedAt: null } }),
      ],
      [
        'die Freigabe entfällt',
        () => owner.client.update({ where: { id: ich.clientId }, data: { allowActive: false } }),
        () => owner.client.update({ where: { id: ich.clientId }, data: { allowActive: true } }),
      ],
    ])('endet, sobald %s, und lebt danach nicht wieder auf', async (_grund, sperren, oeffnen) => {
      await anmelden();
      await sperren();
      try {
        expect(await wer()).toBeNull();
      } finally {
        await oeffnen();
      }
      expect(await wer()).toBeNull();
      await anmelden();
    });

    it('entsteht nicht mehr, wenn die Kanzlei den Zugang im selben Augenblick sperrt', async () => {
      const token = await link({ contactId: ich.contactId });
      let anmeldung!: Promise<string | null>;
      try {
        await owner.$transaction(async (tx) => {
          await tx.clientContact.update({ where: { id: ich.contactId }, data: { active: false } });
          anmeldung = verifyMagicLink(token);
          await vi.waitFor(async () => {
            const [{ n }] = (await tx.$queryRaw`
              SELECT count(*)::int AS n FROM pg_stat_activity
               WHERE pg_backend_pid() = ANY (pg_blocking_pids(pid))`) as [{ n: number }];
            expect(n).toBeGreaterThan(0);
          });
        });
        expect(await anmeldung).toBeNull();
        expect(await stand(token)).toEqual({ consumedAt: null });
      } finally {
        await owner.clientContact.update({ where: { id: ich.contactId }, data: { active: true } });
      }
    });

    it('zeigt nur den eigenen Mandanten; andere, Kanzlei und System lassen sich nicht vorspielen', async () => {
      await anmelden();
      const lesen = (k: Portalkontakt, ziel: string) =>
        alsKontakt(k, (tx) =>
          tx.clientContact.findUnique({ where: { id: ziel }, select: { id: true } }),
        );
      expect(await lesen(ich, ich.contactId)).toEqual({ id: ich.contactId });
      expect(await lesen(ich, fremd.contactId)).toBeNull();
      for (const k of [beendet, nachbar, fremd, { ...fremd, tenantId: ich.tenantId }])
        await anwendungAbgewiesen(lesen(k, k.contactId), 'Die Sitzung im Portal gilt nicht mehr.');
      for (const actorType of [...VORGESPIELT, 'CLIENT_CONTACT']) {
        expect(
          await mitGesetztemAkteur(
            { tenantId: ich.tenantId, actorId: ich.contactId, actorType },
            (tx) => tx.clientContact.findMany({ select: { id: true } }),
          ),
        ).toEqual([]);
      }
    });
  });
});
