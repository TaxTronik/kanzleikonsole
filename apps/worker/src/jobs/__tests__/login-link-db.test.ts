// Fachkatalog: ACCESS-TENANT-RLS-001, ACCESS-NOTIFICATION-RECIPIENT-001
//
// Anmeldelinks gegen PostgreSQL: Aus einem Auftrag ohne Kontobezug werden Token, Hash und
// E-Mail. Ersetzt sind Mailversand und Logger.
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { hashToken } from '@taxtronik/crypto/token-hash';
import { dbSuite } from '@taxtronik/db/testing/db-suite';

const h = vi.hoisted(() => ({
  sendTemplateMail: vi.fn(),
  log: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));
vi.mock('../../logger', () => ({ log: h.log }));
vi.mock('../../mail', () => ({ sendTemplateMail: h.sendTemplateMail }));

import {
  createActiveClientFixture,
  createStaffFixture,
  createTenantFixture,
  deleteTenantFixtures,
} from '../../__tests__/app-role-db';
import { prismaOwner as owner } from '../../prisma-owner';
import { TenantRun } from '../../tenant-run';
import { MAIL_CEILING_WITHOUT_IP, processLoginLinkRequests } from '../login-link';

const MINUTE = 60_000;
const vor = (ms: number) => new Date(Date.now() - ms);

interface Mail {
  tenantId: string;
  slug: string;
  to: string;
  subjectSuffix: string;
  vars: { link: string; profileCount: number; client: { name: string } };
  fallback: { bodyMd: string };
}

dbSuite('login-link-deliver', () => {
  let tenantId = '';
  let clientId = '';
  let zweiter = '';
  let beendet = '';
  let leitung = '';
  let kollege = '';
  let email = '';
  let contactId = '';

  beforeAll(async () => {
    tenantId = await createTenantFixture(owner, 'login-link');
    leitung = await createStaffFixture(owner, tenantId, { name: 'Leitung', role: 'ADMIN' });
    kollege = await createStaffFixture(owner, tenantId, { name: 'Kollege' });
    clientId = await createActiveClientFixture(owner, tenantId, leitung, 'Alpha');
    zweiter = await createActiveClientFixture(owner, tenantId, leitung, 'Beta');
    beendet = await createActiveClientFixture(owner, tenantId, leitung, 'Gamma');
    await owner.client.update({ where: { id: beendet }, data: { mandateEndedAt: new Date() } });
    await owner.client.update({ where: { id: clientId }, data: { vertraulich: true } });
  });

  beforeEach(async () => {
    vi.clearAllMocks();
    h.sendTemplateMail.mockReset().mockResolvedValue({ ok: true });
    await owner.loginLinkRequest.deleteMany();
    await owner.magicLink.deleteMany({ where: { tenantId } });
    await owner.notification.deleteMany({ where: { tenantId } });
    email = `anna-${randomUUID()}@example.test`;
    contactId = await kontakt(clientId);
  });

  afterAll(async () => {
    await owner.loginLinkRequest.deleteMany();
    await deleteTenantFixtures(owner, [tenantId]);
    await owner.$disconnect();
  });

  const kontakt = async (mandant: string, daten: { email?: string; active?: boolean } = {}) =>
    (
      await owner.clientContact.create({
        data: { tenantId, clientId: mandant, email, fullName: 'Anna Muster', ...daten },
      })
    ).id;
  const auftrag = async (
    daten: Partial<Parameters<typeof owner.loginLinkRequest.create>[0]['data']> = {},
  ) => (await owner.loginLinkRequest.create({ data: { tenantId, email, ...daten } as never })).id;
  const status = async (id: string) =>
    (await owner.loginLinkRequest.findUnique({ where: { id } }))?.status ?? null;
  const links = () => owner.magicLink.findMany({ where: { tenantId } });
  const hinweise = () =>
    owner.notification.findMany({
      where: { tenantId, kind: 'SYSTEM_MAIL_FAILED' },
      select: { staffId: true, resourceId: true, readAt: true },
    });
  const lauf = async () => {
    const run = new TenantRun('login-link-deliver');
    const counts = await processLoginLinkRequests(run);
    run.throwIfFailed();
    return counts;
  };
  const mails = () => h.sendTemplateMail.mock.calls.map(([mail]) => mail as Mail);
  const tokenAus = (mail: Mail) => new URL(mail.vars.link).searchParams.get('token')!;

  it('speichert nur den Hash und schickt den Token allein in der E-Mail', async () => {
    const id = await auftrag({ returnTo: '/portal/documents?x=1' });
    expect(await lauf()).toEqual({ SENT: 1, NOT_ELIGIBLE: 0, FAILED: 0 });
    expect(await status(id)).toBe('SENT');

    const [mail] = mails();
    expect(mail).toMatchObject({
      tenantId,
      slug: 'magic-link',
      to: email,
      subjectSuffix: 'Synthetic Alpha',
      vars: { profileCount: 1, client: { name: 'Synthetic Alpha' } },
    });
    const url = new URL(mail!.vars.link);
    expect(url.pathname).toBe('/portal/login/verify');
    expect(url.searchParams.get('returnTo')).toBe('/portal/documents?x=1');
    const token = tokenAus(mail!);
    expect(Buffer.from(token, 'base64url')).toHaveLength(32);

    const [link] = await links();
    expect(link).toMatchObject({ email, contactId: null, consumedAt: null });
    expect(link!.tokenHash).toBe(hashToken(token));
    const restMs = link!.expiresAt.getTime() - Date.now();
    expect(restMs).toBeGreaterThan(29 * MINUTE);
    expect(restMs).toBeLessThanOrEqual(30 * MINUTE);
  });

  it('schreibt weder Token noch Adresse ins Protokoll', async () => {
    await auftrag();
    await lauf();
    const protokoll = JSON.stringify(Object.values(h.log).flatMap((stufe) => stufe.mock.calls));
    expect(protokoll).not.toContain(tokenAus(mails()[0]!));
    expect(protokoll).not.toContain(email);
  });

  it('bietet bei mehreren offenen Zugängen einen gemeinsamen Link an', async () => {
    await kontakt(zweiter, { email: email.toUpperCase() });
    await kontakt(beendet);
    await auftrag();
    expect(await lauf()).toMatchObject({ SENT: 1 });
    expect(mails()).toHaveLength(1);
    expect(mails()[0]).toMatchObject({
      subjectSuffix: '2 Mandantenprofile',
      vars: { profileCount: 2 },
    });
    expect(mails()[0]!.fallback.bodyMd).toContain('wählen Sie aus');
    expect(await links()).toMatchObject([{ contactId: null }]);
  });

  it('bindet den Link der Kanzlei an den bestellten Zugang', async () => {
    const andere = await kontakt(zweiter);
    await auftrag({ contactId: andere });
    expect(await lauf()).toMatchObject({ SENT: 1 });
    expect(mails()[0]).toMatchObject({ vars: { client: { name: 'Synthetic Beta' } } });
    expect(await links()).toMatchObject([{ contactId: andere }]);
  });

  it.each<[string, () => Promise<unknown>]>([
    ['unbekannter Adresse', () => auftrag({ email: `${randomUUID()}@example.test` })],
    [
      'deaktiviertem Kontakt',
      async () => {
        await owner.clientContact.update({ where: { id: contactId }, data: { active: false } });
        return auftrag();
      },
    ],
    [
      'beendetem Mandat',
      async () => {
        await owner.clientContact.delete({ where: { id: contactId } });
        await kontakt(beendet);
        return auftrag();
      },
    ],
    [
      'Kontakt einer anderen Adresse',
      async () => {
        const andere = await kontakt(zweiter, { email: `${randomUUID()}@example.test` });
        return auftrag({ contactId: andere });
      },
    ],
  ])('stellt bei %s keinen Link aus und schreibt niemandem', async (_wem, anlegen) => {
    const id = (await anlegen()) as string;
    expect(await lauf()).toEqual({ SENT: 0, NOT_ELIGIBLE: 1, FAILED: 0 });
    expect(await status(id)).toBe('NOT_ELIGIBLE');
    expect(mails()).toEqual([]);
    expect(await links()).toEqual([]);
    expect(await hinweise()).toEqual([]);
  });

  it('entwertet einen nicht versendeten Link und meldet es nur Personen mit Zugriff', async () => {
    for (const fehler of [
      () => h.sendTemplateMail.mockRejectedValueOnce(new Error('SMTP nicht erreichbar')),
      () => h.sendTemplateMail.mockResolvedValueOnce({ ok: false }),
    ]) {
      fehler();
      const id = await auftrag();
      expect(await lauf()).toEqual({ SENT: 0, NOT_ELIGIBLE: 0, FAILED: 1 });
      expect(await status(id)).toBe('FAILED');
      expect(await links()).toEqual([]);
      await owner.loginLinkRequest.deleteMany({ where: { tenantId } });
    }
    // Der Mandant ist vertraulich: Der nicht zuständige Kollege erfährt nichts davon.
    expect(kollege).not.toBe('');
    expect(await hinweise()).toMatchObject([
      { staffId: leitung, resourceId: contactId, readAt: null },
    ]);

    // Ein gelungener Versand erledigt den Hinweis.
    await auftrag();
    await lauf();
    expect((await hinweise())[0]!.readAt).not.toBeNull();
  });

  it('begrenzt nur Anforderungen ohne Client-IP über alle ausgestellten Links', async () => {
    await owner.magicLink.createMany({
      data: Array.from({ length: MAIL_CEILING_WITHOUT_IP }, () => ({
        tenantId,
        email: `${randomUUID()}@example.test`,
        tokenHash: hashToken(randomUUID()),
        expiresAt: new Date(Date.now() + MINUTE),
      })),
    });
    const ohneIp = await auftrag({ withoutIp: true });
    expect(await lauf()).toMatchObject({ FAILED: 1 });
    expect(await status(ohneIp)).toBe('FAILED');
    expect(mails()).toEqual([]);
    expect(h.log.warn).toHaveBeenCalledWith({ tenantId }, expect.stringContaining('Obergrenze'));

    await owner.loginLinkRequest.deleteMany({ where: { tenantId } });
    await auftrag({ withoutIp: false });
    expect(await lauf()).toMatchObject({ SENT: 1 });
  });

  it('verschickt bei parallelen Läufen jeden Auftrag einmal', async () => {
    const adressen = Array.from({ length: 6 }, () => `${randomUUID()}@example.test`);
    for (const adresse of adressen) {
      await kontakt(clientId, { email: adresse });
      await auftrag({ email: adresse });
    }
    h.sendTemplateMail.mockImplementation(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
      return { ok: true };
    });
    await Promise.all([lauf(), lauf(), lauf(), lauf()]);
    expect(
      mails()
        .map((mail) => mail.to)
        .sort(),
    ).toEqual(adressen.sort());
  });

  it('hält ein hängender Mailserver nur die eigene Anmeldung auf', async () => {
    const andere = `${randomUUID()}@example.test`;
    await kontakt(clientId, { email: andere });
    await auftrag({ createdAt: vor(1_000) });
    await auftrag({ email: andere });
    let weiter = (): void => undefined;
    h.sendTemplateMail.mockImplementation((mail: Mail) =>
      mail.to === email
        ? new Promise((resolve) => (weiter = () => resolve({ ok: true })))
        : Promise.resolve({ ok: true }),
    );
    const haengend = lauf();
    await vi.waitFor(() => expect(h.sendTemplateMail).toHaveBeenCalledOnce());
    expect(await lauf()).toMatchObject({ SENT: 1 });
    expect(mails().map((mail) => mail.to)).toEqual([email, andere]);
    weiter();
    expect(await haengend).toMatchObject({ SENT: 1 });
  });

  it('versucht einen abgebrochenen Versand nach fünf Minuten erneut, vorher nicht', async () => {
    const id = await auftrag({ status: 'SENDING', startedAt: vor(4 * MINUTE) });
    expect(await lauf()).toEqual({ SENT: 0, NOT_ELIGIBLE: 0, FAILED: 0 });
    await owner.loginLinkRequest.update({
      where: { id },
      data: { startedAt: vor(6 * MINUTE), createdAt: vor(6 * MINUTE) },
    });
    expect(await lauf()).toMatchObject({ SENT: 1 });
  });

  it('lässt Anforderungen aus dem Portal nach 15 Minuten verfallen, Aufträge der Kanzlei nicht', async () => {
    const alt = { createdAt: vor(16 * MINUTE) };
    const ausDemPortal = await auftrag(alt);
    const adresse = `${randomUUID()}@example.test`;
    const bestellt = await kontakt(zweiter, { email: adresse });
    await auftrag({ ...alt, email: adresse, contactId: bestellt });
    expect(await lauf()).toMatchObject({ SENT: 1 });
    expect(mails().map((mail) => mail.to)).toEqual([adresse]);
    expect(await status(ausDemPortal)).toBeNull();
  });

  it('löscht erledigte Aufträge erst, wenn die Grenze je Adresse abgelaufen ist', async () => {
    const erledigt = { status: 'SENT' as const, startedAt: vor(MINUTE) };
    const jung = await auftrag({ ...erledigt, createdAt: vor(30_000) });
    const alt = await auftrag({
      ...erledigt,
      status: 'NOT_ELIGIBLE',
      email: `${randomUUID()}@example.test`,
      createdAt: vor(61_000),
    });
    await lauf();
    expect(await status(jung)).toBe('SENT');
    expect(await status(alt)).toBeNull();
  });
});
