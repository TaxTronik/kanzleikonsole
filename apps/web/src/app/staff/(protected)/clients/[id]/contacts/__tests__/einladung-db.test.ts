// Fachkatalog: ACCESS-TENANT-RLS-001
//
// Ansprechpartner anlegen und Login-Link senden gegen PostgreSQL (Rolle
// taxtronik_app): echte Actions der Mandantenakte und des Onboarding-Assistenten
// samt echter Versanddrossel. Ersetzt sind Sitzung samt Widerruf, next/cache, Logger und
// der Worker: Der Anstoß setzt den Ausgang (der Versand selbst: login-link-db.test.ts).
//
// Die Kanzlei erfährt, ob ein Link versendet wurde. Ein vorhandener
// Ansprechpartner wird nur nach Bestätigung geändert oder reaktiviert.
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { dbAbgewiesen } from '@taxtronik/db/testing/db-fehler';
import { dbSuite } from '@taxtronik/db/testing/db-suite';
import type { PrismaClient } from '@taxtronik/db';
import { withEmptyContext } from '@taxtronik/db/tenant-context';
import { formRevision } from '@/server/actions/form-revision';
import { createVerifiedLegalEntityGwgFixture } from '@taxtronik/db/testing/gwg-fixture';

const m = vi.hoisted(() => ({
  session: null as unknown,
  ziel: null as string | null,
  worker: vi.fn(),
  workerAktiv: vi.fn(),
}));

vi.mock('@/server/logger', () => ({
  log: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));
vi.mock('@/server/auth/staff', () => ({ staffAuth: async () => m.session }));
vi.mock('@/server/mail/kick', () => ({ kickJob: m.worker }));
vi.mock('@/server/jobs/worker-aktiv', () => ({ workerIsActive: m.workerAktiv }));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn(), revalidateTag: vi.fn() }));
vi.mock('next/navigation', () => ({
  redirect: (path: string) => {
    m.ziel = path;
    throw new Error('NEXT_REDIRECT');
  },
}));

import { onboardingAddContactAction } from '../../../onboarding/[id]/actions';
import {
  deactivateContactAction,
  inviteContactAction,
  sendLoginLinkAction,
  updateContactAction,
} from '../actions';

const EMAIL = 'anna.muster@example.test';

dbSuite('Ansprechpartner einladen (PostgreSQL)', () => {
  let db!: typeof import('@taxtronik/db');
  let owner!: PrismaClient;
  const tenantIds: string[] = [];
  let tenantId = '';
  let clientId = '';

  /** Was der Worker aus dem nächsten Auftrag dieser Kanzlei macht. */
  const workerMeldet = (status: 'SENT' | 'FAILED') =>
    m.worker.mockReset().mockImplementation(async () => {
      await owner.loginLinkRequest.updateMany({
        where: { tenantId, status: 'QUEUED' },
        data: { status, startedAt: new Date() },
      });
    });

  beforeAll(async () => {
    db = await import('@taxtronik/db');
    ({ prismaOwner: owner } = await import('@taxtronik/db/owner-client'));
  });

  // Eigene Kanzlei je Fall: Die Versanddrossel zählt je Kanzlei und Adresse.
  beforeEach(async () => {
    m.workerAktiv.mockReset().mockResolvedValue(true);
    workerMeldet('SENT');
    tenantId = (
      await owner.tenant.create({
        data: { slug: `einladung-${randomUUID()}`, name: 'Kanzlei Beispiel' },
      })
    ).id;
    tenantIds.push(tenantId);
    const staffId = (
      await owner.staffUser.create({
        data: {
          tenantId,
          email: `${randomUUID()}@example.test`,
          fullName: 'Person Beispiel',
          passwordHash: 'unused',
          isProfessional: true,
          roles: { create: [{ role: 'ADMIN' }] },
        },
      })
    ).id;
    clientId = (
      await owner.client.create({
        data: { tenantId, kind: 'JURPERS', name: 'Max Beispiel GmbH', allowActive: false },
      })
    ).id;
    await createVerifiedLegalEntityGwgFixture(owner, {
      tenantId,
      clientId,
      verifiedBy: staffId,
      registerNumber: `HRB-${randomUUID()}`,
    });
    await owner.client.update({ where: { id: clientId }, data: { allowActive: true } });
    m.session = { user: { tenantId, staffId, roles: ['ADMIN'], permissions: [] } };
  });

  afterAll(async () => {
    if (!db) return;
    const { auditFixturesEntfernen } = await import('@taxtronik/db/testing/audit-aufraeumen');
    await auditFixturesEntfernen(tenantIds);
    await Promise.all([db.prisma.$disconnect(), owner.$disconnect()]);
  });

  const formular = (werte: Record<string, string>) => {
    const daten = new FormData();
    for (const [name, wert] of Object.entries(werte)) daten.set(name, wert);
    return daten;
  };
  /** Werte des Formulars „Anlegen“ der Mandantenakte. */
  const einladen = (werte: Record<string, string> = {}) =>
    inviteContactAction(
      null,
      formular({ clientId, fullName: 'Anna Muster', email: EMAIL, phone: '', role: '', ...werte }),
    );
  /** Kontaktschritt des Assistenten; liefert bei Erfolg das Weiterleitungsziel. */
  const imAssistenten = async (werte: Record<string, string> = {}) => {
    m.ziel = null;
    const daten = formular({
      clientId,
      prefilledContactId: '',
      fullName: 'Anna Muster',
      email: EMAIL,
      phone: '',
      role: '',
      ...werte,
    });
    try {
      return await onboardingAddContactAction(null, daten);
    } catch (error) {
      if (m.ziel === null) throw error;
      return m.ziel;
    }
  };
  const kontakt = () =>
    owner.clientContact.findFirstOrThrow({ where: { tenantId, clientId, email: EMAIL } });
  const auftraege = () => owner.loginLinkRequest.findMany({ where: { tenantId } });
  const letztesEreignis = (action: string) =>
    owner.auditLog.findFirstOrThrow({
      where: { tenantId, action },
      orderBy: { id: 'desc' },
      select: { before: true, after: true },
    });
  const vorhanden = (werte: { active?: boolean } = {}) =>
    owner.clientContact.create({
      data: {
        tenantId,
        clientId,
        email: EMAIL,
        fullName: 'Anna Muster',
        phone: '030 123',
        role: 'Prokura',
        ...werte,
      },
    });

  // Vollprüfung 2026-12-21 (M92).
  describe('Ergebnis des Versands', () => {
    it('meldet den versendeten Link und beim nächsten Versuch die Wartezeit', async () => {
      expect(await einladen({ sendInvite: '1' })).toMatchObject({ ok: true, loginLink: 'sent' });
      const { id } = await kontakt();
      const beauftragt = await auftraege();
      expect(beauftragt).toMatchObject([{ contactId: id, email: EMAIL, withoutIp: false }]);
      expect(m.worker).toHaveBeenCalledExactlyOnceWith('loginLinkDeliver');

      expect(await sendLoginLinkAction({ contactId: id, clientId })).toMatchObject({
        ok: false,
        errorCode: 'RATE_LIMITED',
        error: expect.stringMatching(/Minute/),
      });
      expect(await auftraege()).toEqual(beauftragt);
      expect(m.worker).toHaveBeenCalledTimes(1);

      // Nach einer Minute ist der nächste Link möglich.
      await owner.loginLinkRequest.updateMany({
        where: { tenantId },
        data: { createdAt: new Date(Date.now() - 61_000) },
      });
      expect(await sendLoginLinkAction({ contactId: id, clientId })).toEqual({
        ok: true,
        loginLink: 'sent',
      });
    });

    it('teilt die Wartezeit mit der Anmeldung im Portal', async () => {
      const { id } = await vorhanden();
      const { slug } = await owner.tenant.findUniqueOrThrow({ where: { id: tenantId } });
      await withEmptyContext(
        (tx) =>
          tx.$executeRaw`SELECT app.portal_login_link_request(${slug}, ${EMAIL.toUpperCase()}, NULL, true)`,
      );
      expect(await sendLoginLinkAction({ contactId: id, clientId })).toMatchObject({
        errorCode: 'RATE_LIMITED',
      });
      expect(await auftraege()).toMatchObject([{ contactId: null, withoutIp: true }]);
    });

    it('meldet ohne laufenden Worker einen beauftragten, nicht versendeten Link', async () => {
      m.worker.mockReset();
      m.workerAktiv.mockResolvedValue(false);
      expect(await einladen({ sendInvite: '1' })).toMatchObject({ ok: true, loginLink: 'pending' });
      expect(await auftraege()).toMatchObject([{ status: 'QUEUED' }]);
    });

    it('meldet ohne Freigabe des Mandanten, dass kein Link versendet wurde', async () => {
      await owner.client.update({ where: { id: clientId }, data: { allowActive: false } });
      expect(await einladen({ sendInvite: '1' })).toMatchObject({
        ok: true,
        loginLink: 'not_eligible',
      });
      const { id } = await kontakt();
      expect(await sendLoginLinkAction({ contactId: id, clientId })).toMatchObject({
        ok: false,
        error: expect.stringMatching(/nicht freigegeben/),
      });
      expect(m.worker).not.toHaveBeenCalled();
      expect(await auftraege()).toEqual([]);

      // Der abgelehnte Versuch verbraucht die Drossel nicht.
      await owner.client.update({ where: { id: clientId }, data: { allowActive: true } });
      expect(await sendLoginLinkAction({ contactId: id, clientId })).toMatchObject({ ok: true });
      expect(m.worker).toHaveBeenCalledTimes(1);
    });

    it('meldet einen fehlgeschlagenen Mailversand', async () => {
      workerMeldet('FAILED');
      expect(await einladen({ sendInvite: '1' })).toMatchObject({ ok: true, loginLink: 'failed' });
    });

    it('erwähnt ohne angeforderten Link keinen Versand', async () => {
      const ergebnis = await einladen();
      expect(ergebnis).toMatchObject({ ok: true });
      expect(ergebnis).not.toHaveProperty('loginLink');
      expect(await auftraege()).toEqual([]);
    });

    it('sendet einem deaktivierten Ansprechpartner keinen Link', async () => {
      const { id } = await vorhanden({ active: false });
      expect(await sendLoginLinkAction({ contactId: id, clientId })).toMatchObject({ ok: false });
      expect(await auftraege()).toEqual([]);
    });

    it.each([
      ['sent', 'SENT'],
      ['failed', 'FAILED'],
    ] as const)(
      'nennt im Assistenten nach der Weiterleitung den Ausgang %s',
      async (ausgang, status) => {
        workerMeldet(status);
        expect(await imAssistenten({ sendPortalInvite: 'on' })).toBe(
          `/staff/clients/onboarding/${clientId}?step=gwg&loginLink=${ausgang}`,
        );
      },
    );

    it('nennt im Assistenten eine seit dem Öffnen entzogene Freigabe', async () => {
      await owner.client.update({ where: { id: clientId }, data: { allowActive: false } });
      expect(await imAssistenten({ sendPortalInvite: 'on' })).toBe(
        `/staff/clients/onboarding/${clientId}?step=gwg&loginLink=not_eligible`,
      );
      const { id, fullName, email, phone, role } = await kontakt();
      const prefilledRevision = formRevision({ fullName, email, phone, role });
      expect(await imAssistenten({ prefilledContactId: id, prefilledRevision })).toBe(
        `/staff/clients/onboarding/${clientId}?step=gwg`,
      );
    });
  });

  describe('Auftrag in der Datenbank', () => {
    const beauftrage = (ctx: Parameters<typeof db.withTenantContext>[0], contactId: string) =>
      db.withTenantContext(
        ctx,
        (tx) => tx.$queryRaw<{ outcome: string; request_id: string | null }[]>`
          SELECT * FROM app.login_link_request_for_contact(${contactId}::uuid)`,
      );
    const stand = (ctx: Parameters<typeof db.withTenantContext>[0], requestId: string) =>
      db.withTenantContext(
        ctx,
        async (tx) =>
          (
            await tx.$queryRaw<{ status: string | null }[]>`
              SELECT app.login_link_request_status(${requestId}::uuid) AS status`
          )[0]!.status,
      );
    const person = async (rolle: 'ADMIN' | 'EMPLOYEE', kanzlei = tenantId) => {
      const { id } = await owner.staffUser.create({
        data: {
          tenantId: kanzlei,
          email: `${randomUUID()}@example.test`,
          fullName: 'Paul Probe',
          passwordHash: 'unused',
          roles: { create: [{ role: rolle }] },
        },
      });
      return { tenantId: kanzlei, actorId: id, actorType: 'STAFF' as const };
    };

    it('nimmt nur Personen mit Zugriff auf den Mandanten an', async () => {
      const { id } = await vorhanden();
      await owner.client.update({ where: { id: clientId }, data: { vertraulich: true } });
      const angestellte = await person('EMPLOYEE');
      const { id: fremdeKanzlei } = await owner.tenant.create({
        data: { slug: `einladung-${randomUUID()}`, name: 'Kanzlei Probe' },
      });
      tenantIds.push(fremdeKanzlei);
      for (const ctx of [
        angestellte,
        await person('ADMIN', fremdeKanzlei),
        { tenantId, actorId: null, actorType: 'SYSTEM' as const },
        { tenantId, actorId: id, actorType: 'CLIENT_CONTACT' as const },
      ]) {
        await dbAbgewiesen(beauftrage(ctx, id), {
          sqlState: '42501',
          meldung: 'Kein Zugriff auf den Ansprechpartner',
        });
      }
      const leitung = await person('ADMIN');
      await dbAbgewiesen(beauftrage(leitung, randomUUID()), {
        sqlState: '42501',
        meldung: 'Kein Zugriff auf den Ansprechpartner',
      });
      expect(await auftraege()).toEqual([]);

      await owner.clientResponsibility.create({
        data: { tenantId, clientId, staffId: angestellte.actorId, role: 'HAUPTBEARBEITER' },
      });
      expect(await beauftrage(angestellte, id)).toMatchObject([{ outcome: 'QUEUED' }]);
    });

    it('nennt den Stand nur der Kanzlei und nur für ihre eigenen Aufträge', async () => {
      const { id } = await vorhanden();
      const leitung = await person('ADMIN');
      const [auftrag] = await beauftrage(leitung, id);
      const requestId = auftrag!.request_id!;
      expect(await stand(leitung, requestId)).toBe('QUEUED');
      expect(await stand({ ...leitung, tenantId: randomUUID() }, requestId)).toBeNull();
      expect(
        await stand({ tenantId, actorId: id, actorType: 'CLIENT_CONTACT' }, requestId),
      ).toBeNull();
      // Was das Portal angefordert hat, bleibt ohne Auskunft (S-09).
      await owner.loginLinkRequest.update({ where: { id: requestId }, data: { contactId: null } });
      expect(await stand(leitung, requestId)).toBeNull();
    });
  });

  // Vollprüfung 2026-12-21 (N79).
  describe.each([
    ['Mandantenakte', einladen, { ok: true }],
    ['Onboarding', imAssistenten, expect.stringMatching(/^\/staff\//)],
  ])('vorhandene E-Mail: %s', (_einstieg, anlegen, erfolg) => {
    it('fragt vor der Änderung nach und lässt leere Felder stehen', async () => {
      const { id } = await vorhanden();
      const rueckfrage = await anlegen({ fullName: 'Anna Beispiel' });
      expect(rueckfrage).toMatchObject({
        ok: false,
        errorCode: 'CONFLICT',
        error: expect.stringMatching(/Anna Muster/),
        existingContact: { id, active: true },
      });
      expect(await kontakt()).toMatchObject({
        fullName: 'Anna Muster',
        phone: '030 123',
        role: 'Prokura',
      });
      expect(await owner.auditLog.count({ where: { tenantId } })).toBe(0);

      expect(await anlegen({ fullName: 'Anna Beispiel', confirmedContactId: id })).toEqual(
        typeof erfolg === 'object' && 'ok' in erfolg ? expect.objectContaining(erfolg) : erfolg,
      );
      expect(await kontakt()).toMatchObject({
        id,
        fullName: 'Anna Beispiel',
        phone: '030 123',
        role: 'Prokura',
        active: true,
        icalTokenVersion: 1,
      });
      expect(await letztesEreignis('client_contact.update')).toMatchObject({
        before: { fullName: 'Anna Muster', phone: '030 123', role: 'Prokura', active: true },
        after: { fullName: 'Anna Beispiel', phone: '030 123', role: 'Prokura', active: true },
      });
    });

    it('reaktiviert einen deaktivierten Ansprechpartner nur nach Bestätigung', async () => {
      const { id } = await vorhanden();
      expect(
        await deactivateContactAction(null, formular({ contactId: id, clientId })),
      ).toMatchObject({ ok: true });
      expect(await anlegen()).toMatchObject({
        ok: false,
        errorCode: 'CONFLICT',
        error: expect.stringMatching(/deaktiviert/),
        existingContact: { id, active: false },
      });
      expect(await kontakt()).toMatchObject({ active: false, icalTokenVersion: 2 });

      await anlegen({ confirmedContactId: id, phone: '030 456' });
      expect(await kontakt()).toMatchObject({
        active: true,
        phone: '030 456',
        role: 'Prokura',
        // ACCESS-TENANT-RLS-001: frühere Kalender-Adressen bleiben ungültig.
        icalTokenVersion: 3,
      });
      expect(await letztesEreignis('client_contact.update')).toMatchObject({
        before: { phone: '030 123', active: false },
        after: { phone: '030 456', active: true },
      });
    });

    it('nimmt die Bestätigung für einen anderen Ansprechpartner nicht an', async () => {
      await vorhanden();
      const andere = await owner.clientContact.create({
        data: { tenantId, clientId, email: 'person@example.test', fullName: 'Person Beispiel' },
      });
      expect(
        await anlegen({ fullName: 'Anna Beispiel', confirmedContactId: andere.id }),
      ).toMatchObject({ ok: false, errorCode: 'CONFLICT' });
      expect((await kontakt()).fullName).toBe('Anna Muster');
    });
  });

  it('fragt auch bei zwei gleichzeitigen Anlagen derselben E-Mail nach', async () => {
    const ergebnisse = await Promise.all([
      einladen({ phone: '030 123' }),
      einladen({ phone: '030 456' }),
    ]);
    const { id, phone } = await kontakt();
    expect(ergebnisse.filter((ergebnis) => ergebnis.ok)).toHaveLength(1);
    expect(ergebnisse.find((ergebnis) => !ergebnis.ok)).toMatchObject({
      errorCode: 'CONFLICT',
      existingContact: { id, active: true },
    });
    expect(phone).toBe(ergebnisse[0]!.ok ? '030 123' : '030 456');
  });

  const GELADEN = { fullName: 'Anna Muster', email: EMAIL, phone: '030 123', role: 'Prokura' };

  it('nimmt beim Bearbeiten keinen leeren Namen an', async () => {
    const { id } = await vorhanden();
    const bearbeiten = (fullName: string) =>
      updateContactAction({ contactId: id, clientId, ...GELADEN, fullName, loaded: GELADEN });
    expect(await bearbeiten('   ')).toMatchObject({
      ok: false,
      fieldErrors: { fullName: [expect.any(String)] },
    });
    expect(await bearbeiten(' Anna Beispiel ')).toMatchObject({ ok: true });
    expect((await kontakt()).fullName).toBe('Anna Beispiel');
  });

  // Wie M9: Die Zeile sendet alle Felder. Die alte Adresse wäre wieder die Anmeldeadresse.
  it('stellt mit einer länger offenen Zeile die frühere E-Mail nicht wieder her', async () => {
    const { id } = await vorhanden();
    const bearbeiten = (werte: Partial<typeof GELADEN>) =>
      updateContactAction({ contactId: id, clientId, ...GELADEN, ...werte, loaded: GELADEN });
    expect(await bearbeiten({ email: 'anna.neu@example.test' })).toMatchObject({ ok: true });
    expect(await bearbeiten({ role: 'Geschäftsführung' })).toMatchObject({
      ok: false,
      errorCode: 'CONFLICT',
      error: expect.stringMatching(/neu laden/),
    });
    expect(await owner.clientContact.findUniqueOrThrow({ where: { id } })).toMatchObject({
      email: 'anna.neu@example.test',
      role: 'Prokura',
    });
  });

  it('fragt im Assistenten nach, wenn die vorbelegten Angaben inzwischen geändert wurden', async () => {
    const { id } = await vorhanden();
    await owner.clientContact.update({ where: { id }, data: { phone: '030 999' } });
    const veraltet = { prefilledContactId: id, prefilledRevision: formRevision(GELADEN) };
    expect(await imAssistenten({ ...veraltet, phone: '030 123', role: 'Prokura' })).toMatchObject({
      errorCode: 'CONFLICT',
      existingContact: { id, active: true },
    });
    expect((await kontakt()).phone).toBe('030 999');
  });

  it('übernimmt im Assistenten die Angaben des vorbelegten Ansprechpartners ohne Rückfrage', async () => {
    const { id } = await vorhanden();
    expect(
      await imAssistenten({
        prefilledContactId: id,
        prefilledRevision: formRevision(GELADEN),
        phone: '',
        role: 'Geschäftsführung',
      }),
    ).toMatch(/^\/staff\//);
    expect(await kontakt()).toMatchObject({ phone: null, role: 'Geschäftsführung' });
    expect(await letztesEreignis('client_contact.update')).toMatchObject({
      before: { phone: '030 123', role: 'Prokura' },
      after: { phone: null, role: 'Geschäftsführung' },
    });
  });
});
