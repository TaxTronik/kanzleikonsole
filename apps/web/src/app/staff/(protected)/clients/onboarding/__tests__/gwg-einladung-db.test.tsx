// @vitest-environment jsdom
// Fachkatalog: GWG-SELF-ONBOARDING-001, GWG-RETENTION-DESTRUCTION-001, CLIENT-MANDATE-LIFECYCLE-001
//
// Gegenprüfung 2026-12-23: Die Mandatsanlage bot „Einladung senden“ auch zu eingereichten,
// abgelehnten, abgelaufenen und vernichteten Prüfungen an; der Server wies das dort immer ab.
// Echte Seite und Actions gegen PostgreSQL (Rolle taxtronik_app); ersetzt sind Sitzung,
// next/cache, Weiterleitung, Mailanstoß und n8n.
import { randomUUID } from 'node:crypto';
import { act, cleanup, fireEvent, screen } from '@testing-library/react';
import { afterAll, afterEach, beforeAll, expect, it, vi } from 'vitest';
import { dbSuite } from '@taxtronik/db/testing/db-suite';
import { renderServer } from '@/__tests__/render-helpers';
import {
  createInboxDbFixture,
  staffSessionOf,
  type InboxDbFixture,
} from '@/server/inbox/__tests__/inbox-db-fixture';

const h = vi.hoisted(() => {
  // jsdom bringt ein eigenes Uint8Array mit; Prisma prüft Bytes gegen das von Node.
  globalThis.Uint8Array = Object.getPrototypeOf(Buffer) as Uint8ArrayConstructor;
  class Weiterleitung extends Error {
    constructor(readonly pfad: string) {
      super('Weiterleitung');
    }
  }
  return { session: null as unknown, router: { refresh: vi.fn(), push: vi.fn() }, Weiterleitung };
});
vi.mock('@/server/auth/staff', () => ({ staffAuth: async () => h.session }));
vi.mock('@/server/auth/portal', () => ({ portalAuth: async () => null }));
vi.mock('@/server/logger', () => ({
  log: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn(), revalidateTag: vi.fn() }));
vi.mock('next/navigation', async (original) => ({
  ...(await original<typeof import('next/navigation')>()),
  useRouter: () => h.router,
  redirect: (href: string) => {
    throw new h.Weiterleitung(href);
  },
}));
vi.mock('@/server/mail/outbox', async (original) => ({
  ...(await original<typeof import('@/server/mail/outbox')>()),
  kickMailOutboxDelivery: vi.fn(),
}));
vi.mock('@/server/n8n/emit', () => ({ emitN8nEvent: vi.fn() }));

import { prisma } from '@taxtronik/db';
import { prismaOwner as owner } from '@taxtronik/db/owner-client';
import { ohneSchutztrigger } from '@taxtronik/db/testing/admin-verbindung';
import { PRIVACY_NOTICE_SETTING_KEY } from '@taxtronik/db/privacy-notice';
import { loadGwgPageData } from '../../[id]/gwg/gwg-page-data';
import GwgPage from '../../[id]/gwg/page';
import { sendInviteAction } from '../../[id]/gwg/invite-actions';
import { onboardingCaptureGwgInOfficeAction, onboardingSendGwgAction } from '../[id]/actions';
import OnboardingStepPage from '../[id]/page';

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

const OLD = new Date('2010-03-01T12:00:00.000Z');
const STATUS = ['DRAFT', 'IN_REVIEW', 'VERIFIED', 'REJECTED', 'EXPIRED'] as const;
type Status = (typeof STATUS)[number];

dbSuite('GwG-Einladung in der Mandatsanlage (PostgreSQL)', () => {
  let f: InboxDbFixture;

  beforeAll(async () => {
    f = await createInboxDbFixture(owner);
    h.session = staffSessionOf(f.tenantId, f.adminId, 'ADMIN');
    await datenschutzangaben(ANGABEN);
  });
  afterEach(cleanup);
  afterAll(async () => {
    if (f) {
      const { auditFixturesEntfernen } = await import('@taxtronik/db/testing/audit-aufraeumen');
      await auditFixturesEntfernen([f.tenantId]);
    }
    await Promise.all([prisma.$disconnect(), owner.$disconnect()]);
  });

  const ANGABEN = {
    responsibleBody: 'Musterkanzlei, Musterstraße 1, 10115 Berlin',
    supervisoryAuthority: 'Musteraufsicht, Berlin',
    privacyContact: 'datenschutz@example.test',
  };
  async function datenschutzangaben(value: Partial<typeof ANGABEN> | null): Promise<void> {
    const where = { tenantId: f.tenantId, key: PRIVACY_NOTICE_SETTING_KEY };
    await owner.tenantSetting.deleteMany({ where });
    if (value) await owner.tenantSetting.create({ data: { ...where, value } });
  }

  async function mandant(status: Status | null): Promise<{ clientId: string }> {
    const { id: clientId } = await owner.client.create({
      data: { tenantId: f.tenantId, kind: 'NATPERS', name: 'Anna Muster', createdAt: OLD },
    });
    if (!status) return { clientId };
    const { id } = await owner.gwgCheck.create({
      data: {
        tenantId: f.tenantId,
        clientId,
        status: status === 'VERIFIED' ? 'DRAFT' : status,
        createdAt: OLD,
        updatedAt: OLD,
      },
    });
    if (status === 'VERIFIED') {
      // Altbestand: freigegeben, aber ohne dokumentierte Übergabe an den Berufsträger.
      await ohneSchutztrigger(async (tx) => {
        await tx.gwgCheck.update({
          where: { id },
          data: { status, verifiedAt: OLD, verifiedBy: f.adminId, updatedAt: OLD },
        });
      });
    }
    return { clientId };
  }

  /** Selbstauskunft eingereicht, Aufbewahrung abgelaufen, Prüfung samt Einladung vernichtet. */
  async function vernichtet(status: Status) {
    const { clientId } = await mandant(status);
    const { id: checkId } = await owner.gwgCheck.findFirstOrThrow({ where: { clientId } });
    const invite = await owner.gwgOnboardingInvite.create({
      data: {
        tenantId: f.tenantId,
        clientId,
        gwgCheckId: checkId,
        inviteName: 'Anna Muster',
        inviteEmail: 'anna@example.test',
        tokenHash: randomUUID(),
        status: 'SUBMITTED',
        createdByStaff: f.adminId,
        createdAt: OLD,
        updatedAt: OLD,
        submittedAt: OLD,
        expiresAt: OLD,
      },
    });
    const mandatsende = (mandateEndedAt: Date | null) =>
      ohneSchutztrigger(async (tx) => {
        await tx.client.update({ where: { id: clientId }, data: { mandateEndedAt } });
      });
    if (status === 'VERIFIED') await mandatsende(OLD);
    await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT set_config('app.current_tenant_id',${f.tenantId},true), set_config('app.current_actor_id',${f.adminId},true), set_config('app.current_actor_type','STAFF',true)`;
      await tx.$queryRaw`SELECT app.destroy_gwg_check(${checkId}::uuid)::text`;
    });
    // Mandat danach wieder aufgenommen.
    if (status === 'VERIFIED') await mandatsende(null);
    return { clientId, inviteId: invite.id };
  }

  const oeffnen = (clientId: string) =>
    renderServer(
      OnboardingStepPage({
        params: Promise.resolve({ id: clientId }),
        searchParams: Promise.resolve({ step: 'gwg' }),
      }),
    );
  const sendeknopf = () => screen.queryByRole('button', { name: /^(Einladung|Erneut) senden$/ });
  const einladungen = (clientId: string) =>
    owner.gwgOnboardingInvite.findMany({
      where: { clientId, status: 'PENDING' },
      select: { inviteEmail: true },
    });
  const formular = (felder: Record<string, string>) => {
    const data = new FormData();
    for (const [name, wert] of Object.entries(felder)) data.set(name, wert);
    return data;
  };
  /** Pfad der Weiterleitung nach Erfolg, sonst das Ergebnis der Action. */
  const ziel = (action: Promise<unknown>) =>
    action.catch((error: unknown) => {
      if (error instanceof h.Weiterleitung) return error.pfad;
      throw error;
    });
  /** Sendet mit dem aktuellen Stand, auch wo die Seite kein Formular anbietet. */
  async function serverNimmtAn(clientId: string): Promise<boolean> {
    const letzte = await owner.gwgOnboardingInvite.findFirst({
      where: { clientId },
      orderBy: { createdAt: 'desc' },
    });
    const ergebnis = await ziel(
      onboardingSendGwgAction(
        null,
        formular({
          clientId,
          expectedLatestInviteId: letzte?.id ?? '',
          inviteName: 'Anna Muster',
          inviteEmail: 'anna@example.test',
        }),
      ),
    );
    if (ergebnis === `/staff/clients/onboarding/${clientId}?step=poa`) return true;
    expect(ergebnis).toMatchObject({ ok: false, errorCode: 'CONFLICT' });
    return false;
  }

  const neuBeginnen = async (clientId: string) =>
    expect(await ziel(onboardingCaptureGwgInOfficeAction(null, formular({ clientId })))).toBe(
      `/staff/clients/${clientId}/gwg?from=onboarding`,
    );

  /** Altbestand, den das Formular nicht darstellen kann: Die Einladung ließe sich nicht öffnen. */
  async function mitAusweisen(ausweise: Array<{ number: string; documentSetId?: string }>) {
    const { clientId } = await mandant('DRAFT');
    const { id: gwgCheckId } = await owner.gwgCheck.findFirstOrThrow({ where: { clientId } });
    const person = await owner.gwgBeneficialOwner.create({
      data: { gwgCheckId, fullName: 'Anna Muster' },
    });
    for (const ausweis of ausweise) {
      await owner.gwgIdDocument.create({
        data: {
          gwgCheckId,
          type: 'PERSONALAUSWEIS',
          ownerName: 'Anna Muster',
          beneficialOwnerSubjectId: person.id,
          ...ausweis,
        },
      });
    }
    return { clientId };
  }
  const zweiAusweise = () => mitAusweisen([{ number: 'L01X00T47' }, { number: 'L01X00T48' }]);
  const dreiDateien = () => {
    const seite = { number: 'L01X00T47', documentSetId: randomUUID() };
    return mitAusweisen([seite, seite, seite]);
  };

  const FAELLE: Array<[string, () => Promise<{ clientId: string }>]> = [
    ['ohne Prüfung', () => mandant(null)],
    ...STATUS.map((s): (typeof FAELLE)[number] => [s, () => mandant(s)]),
    ...STATUS.map((s): (typeof FAELLE)[number] => [`${s}, vernichtet`, () => vernichtet(s)]),
    ...[null, 'DRAFT' as const].map((s): (typeof FAELLE)[number] => [
      `${s ?? 'ohne Prüfung'}, Mandat beendet`,
      async () => {
        const ziel = await mandant(s);
        await owner.client.update({
          where: { id: ziel.clientId },
          data: { mandateEndedAt: new Date() },
        });
        return ziel;
      },
    ]),
    ['DRAFT, zwei aktuelle Ausweise einer Person', zweiAusweise],
    ['DRAFT, ein Ausweis mit drei Dateien', dreiDateien],
  ];

  it.each(FAELLE)(
    '%s: bietet sie genau dann an, wenn der Server sie annimmt',
    async (_f, anlegen) => {
      const { clientId } = await anlegen();
      await oeffnen(clientId);
      const angeboten = Boolean(sendeknopf());
      expect(Boolean(screen.queryByLabelText(/^Name des Mandanten/))).toBe(angeboten);
      // Ohne Formular führt ein Weg zur GwG-Prüfung; selbst erfassen lässt sie sich immer.
      if (!angeboten) {
        const wege = screen.getAllByRole('link').map((link) => link.getAttribute('href'));
        expect(wege).toContain(`/staff/clients/${clientId}/gwg?from=onboarding`);
      }
      expect(screen.getByRole('button', { name: 'Selbst erfassen' })).toBeTruthy();
      expect(await serverNimmtAn(clientId)).toBe(angeboten);
      expect(await einladungen(clientId)).toHaveLength(angeboten ? 1 : 0);
    },
  );

  const gwgSeite = (clientId: string) =>
    renderServer(
      GwgPage({ params: Promise.resolve({ id: clientId }), searchParams: Promise.resolve({}) }),
    );

  it.each(FAELLE)(
    'GwG-Seite, %s: bietet sie genau dann an, wenn der Server sie annimmt',
    async (_f, anlegen) => {
      const { clientId } = await anlegen();
      await gwgSeite(clientId);
      const knopf = screen.queryByRole<HTMLButtonElement>('button', { name: '+ Einladung senden' });
      const angeboten = Boolean(knopf && !knopf.disabled);
      const seite = await loadGwgPageData({ tenantId: f.tenantId, clientId, staffId: f.adminId });
      const ergebnis = await sendInviteAction({
        clientId,
        inviteName: 'Anna Muster',
        inviteEmail: 'anna@example.test',
        gwgCheckId: seite!.check?.id,
        expectedLatestInviteId: seite!.latestInviteId,
      });
      expect(ergebnis).toMatchObject(
        angeboten ? { ok: true } : { ok: false, errorCode: 'CONFLICT' },
      );
      expect(await einladungen(clientId)).toHaveLength(angeboten ? 1 : 0);
    },
  );

  // Ohne diese Angaben bleibt das Formular für den Mandanten gesperrt (Erstinstallation 2026-12-31).
  it.each([
    ['fehlen', null, null],
    ['unvollständig sind', { ...ANGABEN, supervisoryAuthority: ' ' }, 'DRAFT' as const],
  ])('lädt nicht ein, solange die Datenschutzangaben %s', async (_f, angaben, status) => {
    const { clientId } = await mandant(status);
    expect(await serverNimmtAn(clientId)).toBe(true);
    const vorher = await owner.gwgOnboardingInvite.findMany({ where: { clientId } });
    const mails = () => owner.mailOutbox.count({ where: { tenantId: f.tenantId, clientId } });
    const mailsVorher = await mails();
    await datenschutzangaben(angaben);
    try {
      await oeffnen(clientId);
      expect(sendeknopf()).toBeNull();
      expect(screen.getByText(/Datenschutzangaben .*Administration → Datenschutz/)).toBeTruthy();
      cleanup();
      await gwgSeite(clientId);
      expect(
        screen.getByRole<HTMLButtonElement>('button', { name: '+ Einladung senden' }).disabled,
      ).toBe(true);
      expect(screen.getByText(/Datenschutzangaben .*Administration → Datenschutz/)).toBeTruthy();

      const stand = await loadGwgPageData({ tenantId: f.tenantId, clientId, staffId: f.adminId });
      const eingabe = { clientId, inviteName: 'Anna Muster', inviteEmail: 'anna@example.test' };
      const abweisung = {
        ok: false,
        errorCode: 'CONFLICT',
        error: expect.stringMatching(
          /Datenschutzangaben .*keine Einladung versendet.*Administration → Datenschutz/,
        ),
      };
      expect(
        await sendInviteAction({
          ...eingabe,
          gwgCheckId: stand!.check?.id,
          expectedLatestInviteId: stand!.latestInviteId,
        }),
      ).toMatchObject(abweisung);
      expect(
        await ziel(
          onboardingSendGwgAction(
            null,
            formular({ ...eingabe, expectedLatestInviteId: stand!.latestInviteId ?? '' }),
          ),
        ),
      ).toMatchObject(abweisung);
      // Die frühere Einladung bleibt, wie sie war, und es geht keine Mail hinaus.
      expect(await owner.gwgOnboardingInvite.findMany({ where: { clientId } })).toEqual(vorher);
      expect(await mails()).toBe(mailsVorher);
    } finally {
      await datenschutzangaben(ANGABEN);
    }
    expect(await serverNimmtAn(clientId)).toBe(true);
  });

  it.each([
    [
      'mehrere aktuelle Ausweise',
      zweiAusweise,
      /legen Sie je Person einen Ausweis als aktuell fest/,
    ],
    ['zu viele Dateien', dreiDateien, /entfernen Sie .*die Zuordnung der überzähligen Datei/i],
  ])('nennt %s als Grund und führt zur GwG-Prüfung', async (_f, anlegen, grund) => {
    const { clientId } = await anlegen();
    await oeffnen(clientId);
    expect(screen.getByText(grund)).toBeTruthy();
    expect(screen.getByRole('link', { name: 'GwG-Prüfung öffnen' })).toBeTruthy();
    cleanup();
    // Dort steht derselbe Ausweg.
    await gwgSeite(clientId);
    expect(screen.getByText(grund)).toBeTruthy();
  });

  it.each([
    ['IN_REVIEW', /zur Freigabe eingereicht/, 'Einreichung prüfen'],
    ['VERIFIED', /keinen vollständigen, dokumentierten/, 'Neuen Prüfzyklus starten'],
    ['REJECTED', /wurde abgelehnt/, 'Neuen Prüfzyklus starten'],
    ['EXPIRED', /ist abgelaufen/, 'Neuen Prüfzyklus starten'],
  ] as const)('%s: nennt den Stand und den nächsten Schritt', async (status, grund, weg) => {
    const { clientId } = await mandant(status);
    await oeffnen(clientId);
    expect(screen.getByText(grund)).toBeTruthy();
    expect(screen.getByRole('link', { name: weg })).toBeTruthy();
  });

  it.each(STATUS)(
    'vernichtete Prüfung (%s): keine Platzhalter, nach Neubeginn Einladung',
    async (status) => {
      const { clientId, inviteId } = await vernichtet(status);
      await oeffnen(clientId);
      expect(screen.getByText(/^Die letzte GwG-Prüfung wurde vernichtet\./)).toBeTruthy();
      expect(screen.getByRole('link', { name: 'Neue Prüfung beginnen' })).toBeTruthy();
      expect(screen.queryByText('Einreichung prüfen')).toBeNull();
      expect(document.body.textContent).not.toMatch(/VERNICHTET|vernichtet\+/);
      cleanup();

      await neuBeginnen(clientId);
      await oeffnen(clientId);
      expect(document.body.textContent).not.toMatch(/VERNICHTET|vernichtet\+/);
      fireEvent.change(screen.getByLabelText(/^Name des Mandanten/), {
        target: { value: 'Anna Muster' },
      });
      fireEvent.change(screen.getByLabelText(/^E-Mail/), { target: { value: 'neu@example.test' } });
      const daten = new FormData((sendeknopf() as HTMLButtonElement).form!);
      expect(daten.get('expectedLatestInviteId')).toBe(inviteId);
      await act(async () => {
        expect(await ziel(onboardingSendGwgAction(null, daten))).toMatch(/step=poa$/);
      });
      expect(await einladungen(clientId)).toEqual([{ inviteEmail: 'neu@example.test' }]);
    },
  );

  it('die GwG-Seite zeigt sie nach dem Neubeginn nicht und stellt trotzdem aus', async () => {
    const { clientId, inviteId } = await vernichtet('IN_REVIEW');
    await neuBeginnen(clientId);
    const seite = await loadGwgPageData({ tenantId: f.tenantId, clientId, staffId: f.adminId });
    expect(seite).toMatchObject({ invites: [], latestInviteId: inviteId });
    expect(seite!.checkHistory).toHaveLength(2);
    expect(
      await sendInviteAction({
        clientId,
        inviteName: 'Anna Muster',
        inviteEmail: 'neu@example.test',
        gwgCheckId: seite!.check!.id,
        expectedLatestInviteId: seite!.latestInviteId,
      }),
    ).toMatchObject({ ok: true });
  });
});
