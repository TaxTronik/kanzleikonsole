// Fachkatalog: REMINDER-TICKET-001, WORKFLOW-LIFECYCLE-001, TCMS-DIENST-001
//
// Deaktivieren eines Kontos gegen PostgreSQL mit der App-Rolle: Die Seite zeigt,
// was der Person noch zugewiesen ist und wo es umverteilt wird.
import { generateKeyPairSync, randomBytes } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderServerMarkup } from '@/__tests__/render-helpers';
import type { RiskDbFixture } from '@/server/risk/__tests__/risk-db-fixture';

const m = vi.hoisted(() => ({ session: null as unknown, revoke: vi.fn(async () => undefined) }));
vi.mock('server-only', () => ({}));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));
vi.mock('next/headers', () => ({ headers: async () => new Headers() }));
vi.mock('next/navigation', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/navigation')>()),
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }),
}));
vi.mock('@/server/auth/staff', () => ({
  staffAuth: async () => m.session,
  fibuAuditorAuth: async () => null,
}));
vi.mock('@/server/auth/revocation', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/server/auth/revocation')>()),
  revokeAllSessions: m.revoke,
}));
vi.mock('../create-form', () => ({ CreateUserForm: () => null }));

import { withTenantContext } from '@taxtronik/db';
import { readModulesTx } from '@/server/settings/modules';
import { loadOpenWorkTx, openWorkSummary } from '@/server/staff/open-work';
import { riskDbFixture } from '@/server/risk/__tests__/risk-db-fixture';
import { tcmsDienstZuruecksetzen } from '@/server/tcms/dienst';
import { workflowDbFixture } from '@/server/workflows/__tests__/workflow-db-fixture';
import { setActiveAction } from '../actions';
import UsersAdminPage from '../page';

const enabled = process.env.DB_TESTS === '1';
if (!enabled && process.env.CI === 'true') {
  throw new Error('DB_TESTS=1 fehlt: in CI wird keine DB-Suite übersprungen.');
}

(enabled ? describe : describe.skip)('Offene Vorgänge einer deaktivierten Person', () => {
  let f!: RiskDbFixture;
  let instanceId = '';
  let analysisId = '';

  const schalteModule = (value: Record<string, boolean>) =>
    f.owner.tenantSetting.update({
      where: { tenantId_key: { tenantId: f.tenantId, key: 'modules' } },
      data: { value },
    });
  const ALLE = {
    reminders: true,
    workflows: true,
    phoneNotes: true,
    appointments: true,
    risk: true,
  };
  const wiedervorlage = (subject: string, data: object = {}) =>
    f.owner.clientReminder.create({
      data: {
        tenantId: f.tenantId,
        clientId: f.clientId,
        subject,
        dueDate: new Date('2027-01-15T00:00:00.000Z'),
        createdByStaff: f.staffId,
        assignees: { create: { staffId: f.kollegeId } },
        ...data,
      },
    });
  const termin = (title: string, startsAt: Date, data: object = {}) =>
    f.owner.appointment.create({
      data: {
        tenantId: f.tenantId,
        clientId: f.clientId,
        title,
        startsAt,
        endsAt: new Date(startsAt.getTime() + 3_600_000),
        ownerStaffId: f.kollegeId,
        createdByStaff: f.staffId,
        ...data,
      },
    });
  const zettel = (subject: string, data: object = {}) =>
    f.owner.phoneNote.create({
      data: {
        tenantId: f.tenantId,
        callerName: 'Erika Beispiel',
        subject,
        body: 'Bitte zurückrufen.',
        takenByStaff: f.staffId,
        forwardToStaff: f.kollegeId,
        ...data,
      },
    });

  beforeAll(async () => {
    f = await riskDbFixture();
    m.session = {
      user: { ...f.session.user, id: f.staffId, fullName: 'Anna Muster', accountKind: 'STAFF' },
    };
  });
  afterAll(async () => f?.close());

  beforeEach(async () => {
    await schalteModule(ALLE);
    for (const table of ['clientReminder', 'phoneNote', 'appointment', 'workflowInstance'] as const)
      await (f.owner[table] as { deleteMany(args: object): Promise<unknown> }).deleteMany({
        where: { tenantId: f.tenantId },
      });
    // Archivierte Subsumtionen sind unveränderlich und bleiben stehen.
    await f.owner.riskMarking.deleteMany({
      where: { tenantId: f.tenantId, analysis: { archivedAt: null } },
    });
    await f.owner.clientResponsibility.deleteMany({ where: { tenantId: f.tenantId } });
    await f.owner.staffUser.update({ where: { id: f.kollegeId }, data: { active: true } });

    await f.owner.clientResponsibility.create({
      data: {
        tenantId: f.tenantId,
        clientId: f.clientId,
        staffId: f.kollegeId,
        role: 'HAUPTBEARBEITER',
      },
    });
    await wiedervorlage('Belege prüfen');
    await wiedervorlage('Schon erledigt', { doneAt: new Date(), doneByStaff: f.staffId });
    const schritt = await f.schritt('TASK', {}, { assigneeStaffId: f.kollegeId });
    instanceId = schritt.instanceId;
    await zettel('Rückruf');
    await zettel('Rückruf erledigt', { doneAt: new Date() });
    const inEinemMonat = new Date(Date.now() + 30 * 86_400_000);
    await termin('Jahresgespräch', inEinemMonat);
    await termin('Abgesagtes Gespräch', inEinemMonat, { status: 'CANCELLED' });
    await termin('Vergangenes Gespräch', new Date(Date.now() - 86_400_000));
    const zustaendig = { verantwortlichId: f.kollegeId };
    analysisId = (await f.analyse()).id;
    await f.markierung(analysisId, { ...zustaendig, begriff: 'Mietspiegel' });
    await f.markierung(analysisId, { ...zustaendig, begriff: 'Geprüft', status: 'KONTROLLIERT' });
    const archiv = await f.analyse();
    await f.markierung(archiv.id, { ...zustaendig, begriff: 'Archiviert' });
    await f.archivieren(archiv.id);
  });

  /** Seitentext, Hinweisbereich (falls vorhanden) und dessen Links. */
  const zeige = async () => {
    const html = await renderServerMarkup(UsersAdminPage());
    const bereich =
      html.match(
        /<section[^>]*aria-label="Offene Vorgänge deaktivierter Konten"[\s\S]*?<\/section>/,
      )?.[0] ?? null;
    const links = [...(bereich ?? '').matchAll(/<a[^>]*href="([^"]*)"[^>]*>([\s\S]*?)<\/a>/g)].map(
      ([, href, name]) => ({ name: name!, href: href! }),
    );
    return { html, bereich, links };
  };
  const deaktiviere = () => setActiveAction({ userId: f.kollegeId, active: false });

  it('kennt vor dem Deaktivieren, was zugewiesen ist, und zeigt noch keinen Hinweis', async () => {
    expect((await zeige()).bereich).toBeNull();
    const offen = await withTenantContext(
      { tenantId: f.tenantId, actorId: f.staffId, actorType: 'STAFF' },
      async (tx) =>
        loadOpenWorkTx(tx, {
          modules: await readModulesTx(tx, f.tenantId),
          staffIds: [f.staffId, f.kollegeId],
          detailIds: new Set(),
        }),
    );
    expect(openWorkSummary(offen.get(f.kollegeId) ?? [])).toBe(
      '1 Mandatszuständigkeit, 1 Wiedervorlage, 1 Workflow-Schritt, 1 Telefonzettel, 1 Termin, 1 Markierung',
    );
    expect(offen.has(f.staffId)).toBe(false);
  });

  it('listet danach jeden offenen Vorgang mit dem Ort der Umverteilung', async () => {
    expect(await deaktiviere()).toMatchObject({ ok: true });
    const { html, bereich, links } = await zeige();
    expect(bereich).toContain('Max Beispiel');
    const ticket = await f.owner.clientReminder.findFirstOrThrow({
      where: { tenantId: f.tenantId, subject: 'Belege prüfen' },
    });
    expect(links).toEqual([
      {
        name: 'Max Beispiel GmbH (Hauptbearbeitung)',
        href: `/staff/clients/${f.clientId}/edit`,
      },
      {
        name: `#${ticket.ticketNumber} Belege prüfen`,
        href: `/staff/reminders/${ticket.ticketNumber}`,
      },
      {
        name: 'Unterlagen (Vorgang, Max Beispiel GmbH)',
        href: `/staff/clients/${f.clientId}/workflows`,
      },
      { name: 'Rückruf', href: '/staff/phone-notes' },
      {
        name: expect.stringMatching(/^Jahresgespräch \(\d{1,2}\.\d{1,2}\.\d{4}\)$/),
        href: expect.stringMatching(/^\/staff\/calendar\?month=\d{4}-\d{2}$/),
      },
      {
        name: 'Mietspiegel (Max Beispiel GmbH)',
        href: expect.stringMatching(
          new RegExp(`^/staff/clients/${f.clientId}/subsumtion/${analysisId}\\?`),
        ),
      },
    ]);
    // Erledigtes, Abgesagtes, Vergangenes und Archiviertes ist nichts zum Umverteilen.
    for (const name of [
      'Schon erledigt',
      'Rückruf erledigt',
      'Abgesagtes',
      'Vergangenes',
      'Geprüft (',
      'Archiviert',
    ]) {
      expect(html).not.toContain(name);
    }
  });

  it('verschwindet, sobald alles umverteilt ist', async () => {
    await deaktiviere();
    const an = { staffId: f.staffId };
    const tenantId = f.tenantId;
    await f.owner.clientResponsibility.deleteMany({ where: { tenantId } });
    await f.owner.clientReminderAssignee.updateMany({ where: { staffId: f.kollegeId }, data: an });
    await f.owner.workflowItem.updateMany({
      where: { instanceId },
      data: { assigneeStaffId: f.staffId },
    });
    await f.owner.phoneNote.updateMany({
      where: { tenantId },
      data: { forwardToStaff: f.staffId },
    });
    await f.owner.appointment.updateMany({
      where: { tenantId },
      data: { ownerStaffId: f.staffId },
    });
    await f.owner.riskMarking.updateMany({
      where: { analysisId },
      data: { verantwortlichId: null },
    });
    expect((await zeige()).bereich).toBeNull();
  });

  it('verschwindet auch, wenn das Konto wieder aktiviert wird', async () => {
    await deaktiviere();
    expect((await zeige()).bereich).not.toBeNull();
    await setActiveAction({ userId: f.kollegeId, active: true });
    expect((await zeige()).bereich).toBeNull();
  });

  it('verweist nicht auf abgeschaltete Module', async () => {
    await schalteModule(
      Object.fromEntries(Object.keys(ALLE).map((key) => [key, key === 'reminders'])),
    );
    await deaktiviere();
    expect((await zeige()).links.map((link) => link.href)).toEqual([
      `/staff/clients/${f.clientId}/edit`,
      expect.stringMatching(/^\/staff\/reminders\/\d+$/),
    ]);
  });

  it('sagt bei aktivem Tax-CMS, dass dessen Zuständigkeiten in der Übersicht fehlen', async () => {
    const hinweis = 'Zuständigkeiten im Tax-CMS stehen nicht in dieser Übersicht.';
    vi.stubEnv('TCMS_DEPLOYMENT', 'managed');
    vi.stubEnv('TCMS_URL', 'http://tcms-api:3200');
    vi.stubEnv('TCMS_SERVICE_TOKEN', randomBytes(32).toString('base64url'));
    vi.stubEnv(
      'TCMS_ACTOR_PRIVATE_KEY',
      generateKeyPairSync('ed25519')
        .privateKey.export({ format: 'der', type: 'pkcs8' })
        .toString('base64'),
    );
    vi.stubEnv('TCMS_ACTOR_KEY_ID', 'kk-1');
    tcmsDienstZuruecksetzen();
    try {
      await schalteModule({ ...ALLE, tcms: true });
      expect((await zeige()).html).not.toContain(hinweis);
      await deaktiviere();
      const { html } = await zeige();
      expect(html).toContain(hinweis);
      expect(html).toContain('href="/staff/tcms"');
      await schalteModule(ALLE);
      expect((await zeige()).html).not.toContain(hinweis);
    } finally {
      vi.unstubAllEnvs();
      tcmsDienstZuruecksetzen();
    }
  });

  it('lässt beendete Mandate aus', async () => {
    await f.owner.client.update({
      where: { id: f.clientId },
      data: { mandateEndedAt: new Date() },
    });
    try {
      await deaktiviere();
      expect((await zeige()).bereich).not.toContain('Mandatszuständigkeit');
    } finally {
      await f.owner.client.update({ where: { id: f.clientId }, data: { mandateEndedAt: null } });
    }
  });

  it('nennt bei vielen Vorgängen die Gesamtzahl', async () => {
    for (let i = 0; i < 24; i += 1) await wiedervorlage(`Ticket ${i}`);
    await deaktiviere();
    const { bereich, links } = await zeige();
    expect(bereich).toContain('25 Wiedervorlagen');
    expect(links.filter((link) => link.href.startsWith('/staff/reminders/'))).toHaveLength(20);
    expect(bereich).toContain('und 5 weitere');
  });

  it('zeigt Vorgänge einer anderen Kanzlei nie', async () => {
    const fremd = await workflowDbFixture();
    await fremd.owner.clientResponsibility.create({
      data: {
        tenantId: fremd.tenantId,
        clientId: fremd.clientId,
        staffId: fremd.kollegeId,
        role: 'HAUPTBEARBEITER',
      },
    });
    await fremd.owner.staffUser.update({
      where: { id: fremd.kollegeId },
      data: { active: false },
    });
    expect((await zeige()).bereich).toBeNull();
  });
});
