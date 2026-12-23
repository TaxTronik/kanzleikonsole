// Fachkatalog: ACCESS-TENANT-RLS-001
//
// Ansprechpartner anlegen und Login-Link senden gegen PostgreSQL (Rolle
// taxtronik_app): echte Actions der Mandantenakte und des Onboarding-Assistenten
// samt echter Versanddrossel. Ersetzt sind Sitzung samt Widerruf, Mailversand,
// Redis (zählender Ersatz), next/cache und Logger.
//
// Die Kanzlei erfährt, ob ein Link versendet wurde. Ein vorhandener
// Ansprechpartner wird nur nach Bestätigung geändert oder reaktiviert.
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PrismaClient } from '@taxtronik/db';
import { formRevision } from '@/server/actions/form-revision';
import { createVerifiedLegalEntityGwgFixture } from '../../../../../../../../../../packages/db/src/__tests__/gwg-test-fixture';

const m = vi.hoisted(() => ({
  session: null as unknown,
  ziel: null as string | null,
  sendTemplateMail: vi.fn(),
  zaehler: new Map<string, number>(),
}));

vi.mock('server-only', () => ({}));
vi.mock('@/server/logger', () => ({
  log: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));
vi.mock('@/server/redis', () => ({
  getRedis: () => ({
    eval: async (_skript: string, _anzahl: number, schluessel: string, fenster: string) => {
      const anzahl = (m.zaehler.get(schluessel) ?? 0) + 1;
      m.zaehler.set(schluessel, anzahl);
      return [anzahl, Number(fenster)];
    },
  }),
}));
vi.mock('@/server/auth/staff', () => ({ staffAuth: async () => m.session }));
vi.mock('@/server/auth/revocation', () => ({ revokeAllSessions: vi.fn() }));
vi.mock('@/server/mail/dispatch', () => ({ sendTemplateMail: m.sendTemplateMail }));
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

const enabled = process.env['DB_TESTS'] === '1';
if (!enabled && process.env['CI'] === 'true') {
  throw new Error('DB_TESTS=1 fehlt: in CI wird keine DB-Suite übersprungen.');
}

const EMAIL = 'anna.muster@example.test';

(enabled ? describe : describe.skip)('Ansprechpartner einladen (PostgreSQL)', () => {
  let db!: typeof import('@taxtronik/db');
  let owner!: PrismaClient;
  const tenantIds: string[] = [];
  let tenantId = '';
  let clientId = '';

  beforeAll(async () => {
    db = await import('@taxtronik/db');
    owner = db.prismaOwner;
  });

  // Eigene Kanzlei je Fall: Die Versanddrossel zählt je Kanzlei und Adresse.
  beforeEach(async () => {
    m.sendTemplateMail.mockReset().mockResolvedValue({ ok: true, sentViaTemplate: false });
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
  const links = () => owner.magicLink.count({ where: { tenantId } });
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
      expect(m.sendTemplateMail).toHaveBeenCalledTimes(1);
      expect(await links()).toBe(1);

      const { id } = await kontakt();
      expect(await sendLoginLinkAction({ contactId: id, clientId })).toMatchObject({
        ok: false,
        errorCode: 'RATE_LIMITED',
        error: expect.stringMatching(/Minute/),
      });
      expect(m.sendTemplateMail).toHaveBeenCalledTimes(1);
      expect(await links()).toBe(1);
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
      expect(m.sendTemplateMail).not.toHaveBeenCalled();
      expect(await links()).toBe(0);

      // Der abgelehnte Versuch verbraucht die Drossel nicht.
      await owner.client.update({ where: { id: clientId }, data: { allowActive: true } });
      expect(await sendLoginLinkAction({ contactId: id, clientId })).toMatchObject({ ok: true });
      expect(m.sendTemplateMail).toHaveBeenCalledTimes(1);
    });

    it('meldet einen fehlgeschlagenen Mailversand', async () => {
      m.sendTemplateMail.mockRejectedValue(new Error('SMTP nicht erreichbar'));
      expect(await einladen({ sendInvite: '1' })).toMatchObject({ ok: true, loginLink: 'failed' });
      expect(
        await owner.notification.count({ where: { tenantId, kind: 'SYSTEM_MAIL_FAILED' } }),
      ).toBe(1);
    });

    it('erwähnt ohne angeforderten Link keinen Versand', async () => {
      const ergebnis = await einladen();
      expect(ergebnis).toMatchObject({ ok: true });
      expect(ergebnis).not.toHaveProperty('loginLink');
      expect(m.sendTemplateMail).not.toHaveBeenCalled();
    });

    it('sendet einem deaktivierten Ansprechpartner keinen Link', async () => {
      const { id } = await vorhanden({ active: false });
      expect(await sendLoginLinkAction({ contactId: id, clientId })).toMatchObject({ ok: false });
      expect(m.sendTemplateMail).not.toHaveBeenCalled();
    });

    it.each([
      ['sent', undefined],
      ['failed', new Error('SMTP nicht erreichbar')],
    ])('nennt im Assistenten nach der Weiterleitung den Ausgang %s', async (ausgang, fehler) => {
      if (fehler) m.sendTemplateMail.mockRejectedValue(fehler);
      expect(await imAssistenten({ sendPortalInvite: 'on' })).toBe(
        `/staff/clients/onboarding/${clientId}?step=gwg&loginLink=${ausgang}`,
      );
    });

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
