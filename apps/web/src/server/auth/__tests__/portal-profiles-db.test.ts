// Fachkatalog: ACCESS-TENANT-RLS-001, CLIENT-MANDATE-LIFECYCLE-001
//
// Profilwechsel im Portal gegen PostgreSQL mit der App-Rolle: Der Kontakt findet und wählt
// seine Profile bei anderen Mandanten, ohne deren Kontakte zu lesen. Dafür nimmt ihm die
// Probe alle Rechte, die kein Portalweg braucht. Ersetzt sind Session, Cookie und Next.
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { dbSuite } from '@taxtronik/db/testing/db-suite';
import { anwendungAbgewiesen, dbAbgewiesen } from '@taxtronik/db/testing/db-fehler';
import { openPortalFixture } from '@taxtronik/db/testing/gwg-fixture';
import { portalprobeAn, portalprobeAus } from '@taxtronik/db/testing/portalrechte';

const h = vi.hoisted(() => ({ session: null as unknown, geschrieben: vi.fn() }));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));
vi.mock('next/navigation', () => ({
  redirect: (ziel: string) => {
    throw new Error(`REDIRECT:${ziel}`);
  },
}));
vi.mock('@/server/auth/portal', () => ({ portalAuth: async () => h.session }));
vi.mock('@/server/auth/login-path', () => ({ loginPath: async () => '/portal/login' }));
vi.mock('@/server/auth/portal-session', () => ({ writePortalSession: h.geschrieben }));
vi.mock('@/server/container', async () => {
  const { EvidenceService, LocalTimestampAdapter } = await import('@taxtronik/evidence');
  return { evidenceService: new EvidenceService(new LocalTimestampAdapter()) };
});

import { prisma, prismaOwner as owner, withTenantContext, type ActorType } from '@taxtronik/db';
import { switchPortalProfileAction } from '@/app/portal/(protected)/profile-actions';
import {
  findEligiblePortalProfilesByEmail,
  findPortalProfilesForContact,
  switchPortalProfileTx,
} from '../portal-profiles';

type Kontakt = 'eins' | 'zwei' | 'kollege' | 'inaktiv' | 'gesperrt' | 'beendet' | 'fremd';

dbSuite('Profilwechsel im Portal', () => {
  const email = `anna-${randomUUID()}@example.test`;
  const kontakt = {} as Record<Kontakt, string>;
  const mandant = {} as Record<string, string>;
  let tenantId = '';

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
    await portalprobeAn();
  });

  beforeEach(async () => {
    h.geschrieben.mockReset();
    await owner.clientContact.updateMany({
      where: { id: { in: Object.values(kontakt) } },
      data: { lastLoginAt: null },
    });
    h.session = { user: { tenantId, contactId: kontakt.eins, email } };
  });

  afterAll(async () => {
    // Append-only Nachweise: Die Probe-Kanzleien bleiben in der Wegwerf-Datenbank.
    await portalprobeAus();
    await Promise.all([owner.$disconnect(), prisma.$disconnect()]);
  });

  const profile = (von: Kontakt, adresse = email) =>
    findPortalProfilesForContact({ tenantId, contactId: kontakt[von], email: adresse });
  const wechsle = (ziel: string, von: Kontakt = 'eins') =>
    withTenantContext({ tenantId, actorId: kontakt[von], actorType: 'CLIENT_CONTACT' }, (tx) =>
      switchPortalProfileTx(tx, {
        tenantId,
        currentContactId: kontakt[von],
        targetContactId: ziel,
        email,
      }),
    );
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
    expect(await profile('eins')).toEqual([
      { ...eins, email },
      { ...zwei, email },
    ]);
    // Dieselbe Auswahl wie bei der Anmeldung per Link.
    const angeboten = await findEligiblePortalProfilesByEmail({ tenantId, email });
    expect(angeboten).toMatchObject([eins, zwei]);
  });

  it('liest dabei weder fremde Kontakte noch Personen der Kanzlei', async () => {
    const sichtbar = await withTenantContext(
      { tenantId, actorId: kontakt.eins, actorType: 'CLIENT_CONTACT' },
      async (tx) => ({
        kontakte: (await tx.clientContact.findMany({ select: { id: true } })).map((k) => k.id),
        personen: await tx.staffUser.count(),
      }),
    );
    expect(sichtbar).toEqual({ kontakte: [kontakt.eins], personen: 0 });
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
    expect(h.geschrieben).toHaveBeenCalledWith(
      expect.objectContaining({ id: kontakt.zwei, clientId: mandant['Beispiel Zwei GmbH'] }),
      expect.anything(),
    );
  });

  it.each(['kollege', 'inaktiv', 'gesperrt', 'beendet', 'fremd'] as const)(
    'wechselt nicht zum Kontakt „%s“',
    async (ziel) => {
      expect(await wechsle(kontakt[ziel])).toBeNull();
      expect(await angemeldet()).toEqual([]);
    },
  );

  it('wechselt nicht mehr, wenn die Kanzlei die Adresse des Kontakts geändert hat', async () => {
    const neue = `anna-neu-${randomUUID()}@example.test`;
    await owner.clientContact.update({ where: { id: kontakt.eins }, data: { email: neue } });
    try {
      expect(await profile('eins')).toEqual([]);
      expect(await wechsle(kontakt.zwei)).toBeNull();
      expect(await angemeldet()).toEqual([]);
      // Mit der neuen Adresse gibt es nur noch das eigene Profil.
      expect((await profile('eins', neue)).map((p) => p.contactId)).toEqual([kontakt.eins]);
    } finally {
      await owner.clientContact.update({ where: { id: kontakt.eins }, data: { email } });
    }
  });

  it.each<[string, ActorType, () => string]>([
    ['einem deaktivierten Kontakt', 'CLIENT_CONTACT', () => kontakt.inaktiv],
    ['dem Kontakt eines beendeten Mandats', 'CLIENT_CONTACT', () => kontakt.beendet],
    ['dem Kontakt einer anderen Kanzlei', 'CLIENT_CONTACT', () => kontakt.fremd],
    ['der Kanzlei', 'STAFF', () => kontakt.eins],
    ['dem Systemprozess', 'SYSTEM', () => kontakt.eins],
  ])('verweigert die Auswahl %s', async (_wer, actorType, actorId) => {
    for (const aufruf of ['app.portal_profiles()', `app.portal_profile_switch('${kontakt.zwei}')`])
      await dbAbgewiesen(
        withTenantContext({ tenantId, actorId: actorId(), actorType }, (tx) =>
          tx.$queryRawUnsafe(`SELECT * FROM ${aufruf}`),
        ),
        { sqlState: '42501', meldung: 'Kein aktiver Portalkontakt im Kontext' },
      );
    expect(await angemeldet()).toEqual([]);
  });
});
