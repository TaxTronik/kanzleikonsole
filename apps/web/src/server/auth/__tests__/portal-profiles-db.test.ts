// Fachkatalog: ACCESS-TENANT-RLS-001, CLIENT-MANDATE-LIFECYCLE-001
//
// Profilwechsel im Portal gegen PostgreSQL mit der Portalrolle: Der Kontakt findet und wählt
// seine Profile bei anderen Mandanten, ohne deren Kontakte zu lesen. Ersetzt sind Cookie und Next.
import { mitGesetztemAkteur, sitzungAusDemCookie } from '@taxtronik/db/testing/portalprozess';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { dbSuite } from '@taxtronik/db/testing/db-suite';
import { anwendungAbgewiesen, dbAbgewiesen } from '@taxtronik/db/testing/db-fehler';
import { openPortalFixture } from '@taxtronik/db/testing/gwg-fixture';

const h = vi.hoisted(() => ({ cookies: new Map<string, string>() }));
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
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));
vi.mock('next/navigation', () => ({
  redirect: (ziel: string) => {
    throw new Error(`REDIRECT:${ziel}`);
  },
}));
vi.mock('@/server/auth/login-path', () => ({ loginPath: async () => '/portal/login' }));
import { prisma, withTenantContext, type ActorType } from '@taxtronik/db';
import { prismaOwner as owner } from '@taxtronik/db/owner-client';
import { switchPortalProfileAction } from '@/app/portal/(protected)/profile-actions';
import { portalAuth } from '../portal';
import { findPortalProfilesTx, findRequestProfile, switchPortalProfile } from '../portal-profiles';
import { endPortalSessions, portalSessionSecret, writePortalSession } from '../portal-session';
import { inspectMagicLink, verifyMagicLink } from '../magic-link';
import { hashToken } from '../token-hash';

type Kontakt = 'eins' | 'zwei' | 'kollege' | 'inaktiv' | 'gesperrt' | 'beendet' | 'fremd';

sitzungAusDemCookie();

dbSuite('Profilwechsel im Portal', () => {
  const email = `anna-${randomUUID()}@example.test`;
  const kontakt = {} as Record<Kontakt, string>;
  const mandant = {} as Record<string, string>;
  let tenantId = '';
  let eigenePerson = '';
  let fremdeKanzlei = '';
  let fremdePerson = '';

  async function kanzlei() {
    const { id } = await owner.tenant.create({
      data: { slug: `profile-${randomUUID()}`, name: 'Kanzlei Beispiel' },
    });
    const { id: verifiedBy } = await owner.staffUser.create({
      data: {
        tenantId: id,
        email: `${randomUUID()}@example.test`,
        fullName: 'Petra Probe',
        passwordHash: 'x',
        roles: { create: { role: 'ADMIN' } },
      },
    });
    return { id, verifiedBy };
  }

  beforeAll(async () => {
    const eigene = await kanzlei();
    const fremde = await kanzlei();
    tenantId = eigene.id;
    eigenePerson = eigene.verifiedBy;
    fremdeKanzlei = fremde.id;
    fremdePerson = fremde.verifiedBy;
    const neu = async (
      key: Kontakt,
      name: string,
      daten: { email?: string; active?: boolean } = {},
      { id: tenant, verifiedBy } = eigene,
    ) => {
      if (!mandant[name]) {
        mandant[name] = (
          await owner.client.create({ data: { tenantId: tenant, kind: 'JURPERS', name } })
        ).id;
        await openPortalFixture(owner, { tenantId: tenant, clientId: mandant[name], verifiedBy });
      }
      kontakt[key] = (
        await owner.clientContact.create({
          data: {
            tenantId: tenant,
            clientId: mandant[name],
            fullName: key === 'kollege' ? 'Max Beispiel' : 'Anna Muster',
            email,
            ...daten,
          },
        })
      ).id;
    };
    await neu('zwei', 'Beispiel Zwei GmbH', { email: email.toUpperCase() });
    await neu('eins', 'Beispiel Eins GmbH');
    await neu('kollege', 'Beispiel Zwei GmbH', { email: `max-${randomUUID()}@example.test` });
    await neu('inaktiv', 'Beispiel Drei GmbH', { active: false });
    await neu('gesperrt', 'Beispiel Vier GmbH');
    await neu('beendet', 'Beispiel Ende GmbH');
    await neu('fremd', 'Beispiel Fremd GmbH', {}, fremde);
    await owner.client.update({
      where: { id: mandant['Beispiel Vier GmbH'] },
      data: { allowActive: false },
    });
    await owner.client.update({
      where: { id: mandant['Beispiel Ende GmbH'] },
      data: { mandateEndedAt: new Date('2026-10-15T00:00:00Z') },
    });
  });

  beforeEach(async () => {
    await owner.clientContact.updateMany({
      where: { id: { in: Object.values(kontakt) } },
      data: { lastLoginAt: null },
    });
    await anmelden('eins');
  });

  afterAll(async () => {
    // Append-only Nachweise: Die Probe-Kanzleien bleiben in der Wegwerf-Datenbank.
    await Promise.all([owner.$disconnect(), prisma.$disconnect()]);
  });

  async function anmelden(wer: Kontakt): Promise<string> {
    const token = randomUUID();
    await owner.magicLink.create({
      data: {
        tenantId,
        email,
        contactId: kontakt[wer],
        tokenHash: hashToken(token),
        expiresAt: new Date(Date.now() + 60_000),
      },
    });
    const geheimnis = (await verifyMagicLink(token))!;
    await writePortalSession(geheimnis);
    await owner.clientContact.update({
      where: { id: kontakt[wer] },
      data: { lastLoginAt: null },
    });
    return geheimnis;
  }
  const wer = async () => (await portalAuth())?.user.contactId ?? null;
  const profile = (von: Kontakt) =>
    withTenantContext(
      { tenantId, actorId: kontakt[von], actorType: 'CLIENT_CONTACT' },
      findPortalProfilesTx,
    );
  const wechsle = (ziel: string, von: Kontakt = 'eins') =>
    switchPortalProfile({ tenantId, contactId: kontakt[von] }, ziel);
  /** Kontakte, an denen eine Anmeldung vermerkt ist. */
  const angemeldet = async () =>
    (
      await owner.clientContact.findMany({
        where: { id: { in: Object.values(kontakt) }, lastLoginAt: { not: null } },
        select: { id: true },
      })
    ).map((row) => row.id);

  it('nennt nur Profile derselben Adresse bei offenen Mandaten der eigenen Kanzlei', async () => {
    const [eins, zwei] = [
      {
        contactId: kontakt.eins,
        clientId: mandant['Beispiel Eins GmbH'],
        clientName: 'Beispiel Eins GmbH',
        contactName: 'Anna Muster',
      },
      {
        contactId: kontakt.zwei,
        clientId: mandant['Beispiel Zwei GmbH'],
        clientName: 'Beispiel Zwei GmbH',
        contactName: 'Anna Muster',
      },
    ];
    expect(await profile('eins')).toEqual([eins, zwei]);
    // Dieselbe Auswahl wie bei der Anmeldung per Link.
    const token = randomUUID();
    await owner.magicLink.create({
      data: {
        tenantId,
        email,
        tokenHash: hashToken(token),
        expiresAt: new Date(Date.now() + 60_000),
      },
    });
    expect((await inspectMagicLink(token))!.profiles).toEqual(
      [eins, zwei].map(({ contactId, clientName, contactName }) => ({
        contactId,
        clientName,
        contactName,
      })),
    );
  });

  it('liest dabei weder fremde Kontakte noch Personen der Kanzlei', async () => {
    const sichtbar = await withTenantContext(
      { tenantId, actorId: kontakt.eins, actorType: 'CLIENT_CONTACT' },
      async (tx) => (await tx.clientContact.findMany({ select: { id: true } })).map((k) => k.id),
    );
    expect(sichtbar).toEqual([kontakt.eins]);
    await dbAbgewiesen(
      withTenantContext({ tenantId, actorId: kontakt.eins, actorType: 'CLIENT_CONTACT' }, (tx) =>
        tx.staffUser.count(),
      ),
      { sqlState: '42501', meldung: 'permission denied for table staff_user' },
    );
  });

  it('wechselt über die Action: Anmeldung am Ziel, Nachweis und Sitzung', async () => {
    const vorher = Date.now();
    const daten = new FormData();
    daten.set('contactId', kontakt.zwei);
    await anwendungAbgewiesen(switchPortalProfileAction(daten), 'REDIRECT:/portal/dashboard');

    expect(await angemeldet()).toEqual([kontakt.zwei]);
    const { lastLoginAt } = await owner.clientContact.findUniqueOrThrow({
      where: { id: kontakt.zwei },
    });
    expect(Math.abs(lastLoginAt!.getTime() - vorher)).toBeLessThan(60_000);
    expect(
      await owner.auditLog.findFirstOrThrow({
        where: { tenantId, action: 'auth.portal.profile.switch' },
        select: { actorId: true, actorType: true, resourceId: true, after: true },
      }),
    ).toEqual({
      actorId: kontakt.eins,
      actorType: 'CLIENT_CONTACT',
      resourceId: kontakt.zwei,
      after: { fromContactId: kontakt.eins, clientId: mandant['Beispiel Zwei GmbH'] },
    });
    // Dasselbe Cookie steht jetzt für das andere Profil, mit dem Ablauf der Anmeldung.
    expect(await wer()).toBe(kontakt.zwei);
  });

  it.each(['kollege', 'inaktiv', 'gesperrt', 'beendet', 'fremd'] as const)(
    'wechselt nicht zum Kontakt „%s“',
    async (ziel) => {
      expect(await wechsle(kontakt[ziel])).toBe(false);
      expect(await angemeldet()).toEqual([]);
      expect(await wer()).toBe(kontakt.eins);
    },
  );

  it('verlängert die Sitzung dabei nicht', async () => {
    const geheimnis = await anmelden('eins');
    const stand = () =>
      owner.$queryRaw`
        SELECT contact_id::text AS kontakt, origin_contact_id::text AS angemeldet, expires_at AS ende
          FROM portal_session WHERE secret_hash = decode(${hashToken(geheimnis)}, 'hex')`;
    const [vorher] = (await stand()) as [{ ende: Date }];
    expect(await wechsle(kontakt.zwei)).toBe(true);
    expect(await stand()).toEqual([
      { kontakt: kontakt.zwei, angemeldet: kontakt.eins, ende: vorher.ende },
    ]);
    expect(await portalSessionSecret()).toBe(geheimnis);
  });

  it('wechselt nur die eigene Sitzung', async () => {
    const fremde = await anmelden('zwei');
    await anmelden('eins');
    const [ergebnis] = await withTenantContext(
      { tenantId, actorId: kontakt.eins, actorType: 'CLIENT_CONTACT' },
      (tx) => tx.$queryRaw<{ gewechselt: boolean }[]>`
        SELECT app.portal_profile_switch(${fremde}, ${kontakt.zwei}::uuid) AS gewechselt`,
    );
    expect(ergebnis).toEqual({ gewechselt: false });
    expect(await angemeldet()).toEqual([]);
  });

  it.each<[string, Kontakt, object, object]>([
    ['am Kontakt der Anmeldung', 'eins', { active: false }, { active: true }],
    ['am Kontakt des Profils', 'zwei', { active: false }, { active: true }],
    [
      'an der Adresse der Anmeldung',
      'eins',
      { email: `neu-${randomUUID()}@example.test` },
      { email },
    ],
  ])('endet nach dem Wechsel auch mit einer Sperre %s', async (_was, wessen, sperre, vorher) => {
    expect(await wechsle(kontakt.zwei)).toBe(true);
    await owner.clientContact.update({ where: { id: kontakt[wessen] }, data: sperre });
    try {
      expect(await wer()).toBeNull();
    } finally {
      await owner.clientContact.update({ where: { id: kontakt[wessen] }, data: vorher });
    }
    expect(await wer()).toBeNull();
  });

  it('endet nach dem Wechsel mit dem Abmelden, auch die der ersten Anmeldung', async () => {
    const erste = await anmelden('eins');
    await anmelden('eins');
    expect(await wechsle(kontakt.zwei)).toBe(true);
    await endPortalSessions();
    expect(await wer()).toBeNull();
    await writePortalSession(erste);
    expect(await wer()).toBeNull();
  });

  it('nennt das Profil einer Anforderung, die einem anderen eigenen Mandanten gehört', async () => {
    const anforderung = async (name: string) =>
      (
        await owner.request.create({
          data: {
            tenantId: name === 'Beispiel Fremd GmbH' ? fremdeKanzlei : tenantId,
            clientId: mandant[name]!,
            title: 'Belege',
            description: 'Bitte hochladen',
            createdByStaff: name === 'Beispiel Fremd GmbH' ? fremdePerson : eigenePerson,
          },
        })
      ).id;
    const ich = { tenantId, contactId: kontakt.eins };
    expect(await findRequestProfile(ich, await anforderung('Beispiel Zwei GmbH'))).toMatchObject({
      contactId: kontakt.zwei,
    });
    for (const id of [
      await anforderung('Beispiel Eins GmbH'),
      await anforderung('Beispiel Drei GmbH'),
      await anforderung('Beispiel Ende GmbH'),
      await anforderung('Beispiel Fremd GmbH'),
      randomUUID(),
    ])
      expect(await findRequestProfile(ich, id)).toBeNull();
  });

  it.each<[string, ActorType, () => string]>([
    ['einem deaktivierten Kontakt', 'CLIENT_CONTACT', () => kontakt.inaktiv],
    ['dem Kontakt eines beendeten Mandats', 'CLIENT_CONTACT', () => kontakt.beendet],
    ['dem Kontakt einer anderen Kanzlei', 'CLIENT_CONTACT', () => kontakt.fremd],
    ['der Kanzlei', 'STAFF', () => kontakt.eins],
    ['dem Systemprozess', 'SYSTEM', () => kontakt.eins],
  ])('verweigert die Auswahl %s', async (_wer, actorType, actorId) => {
    for (const aufruf of [
      'app.portal_profiles()',
      `app.portal_profile_switch('x', '${kontakt.zwei}')`,
    ])
      await dbAbgewiesen(
        mitGesetztemAkteur({ tenantId, actorId: actorId(), actorType }, (tx) =>
          tx.$queryRawUnsafe(`SELECT * FROM ${aufruf}`),
        ),
        { sqlState: '42501', meldung: 'Kein aktiver Portalkontakt im Kontext' },
      );
    expect(await angemeldet()).toEqual([]);
  });
});
