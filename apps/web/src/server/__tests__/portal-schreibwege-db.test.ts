// Fachkatalog: ACCESS-TENANT-RLS-001
//
// Schreibwege des Portals gegen PostgreSQL mit der Portalrolle. Ihr fehlt an den Tabellen fast
// jedes Leserecht; eine Bedingung an eine Inhaltsspalte lässt das Schreiben scheitern. Ersetzt
// sind Session, Logger, Ratenbegrenzung, Cache und Weiterleitung.
import '@taxtronik/db/testing/portalprozess';
import { beforeAll, expect, it, vi } from 'vitest';
import { dbSuite } from '@taxtronik/db/testing/db-suite';
import {
  createInboxDbFixture,
  portalSessionOf,
  type InboxDbFixture,
} from '@/server/inbox/__tests__/inbox-db-fixture';

const h = vi.hoisted(() => ({ portal: null as unknown, ziel: '' }));
vi.mock('@/server/auth/portal', () => ({ portalAuth: async () => h.portal }));
vi.mock('@/server/logger', () => ({ log: { error: vi.fn(), warn: vi.fn(), info: vi.fn() } }));
vi.mock('@/server/rate-limit', () => ({ checkPortalWriteLimit: async () => ({ ok: true }) }));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));
vi.mock('next/navigation', () => ({
  redirect: (ziel: string) => {
    h.ziel = ziel;
  },
}));

import { prisma, withTenantContext } from '@taxtronik/db';
import { prismaOwner as owner } from '@taxtronik/db/owner-client';
import {
  createPlanAction,
  deletePlanAction,
  updatePlanAction,
} from '@/app/portal/(protected)/bwa/plan/actions';
import { saveSubmissionDraftAction } from '@/app/portal/(protected)/forms/[id]/actions';
import { formRevision } from '@/server/actions/form-revision';
import { bwaPlanState } from '@/server/actions/record-states';
import { toActionError } from '@/server/actions/to-action-error';
import {
  savePortalAccessibleDisplayAction,
  savePortalAccessibleDisplayOptionsAction,
} from '@/server/actions/accessible-display-portal';

dbSuite('Schreibwege des Portals mit der Portalrolle', () => {
  let f: InboxDbFixture;

  beforeAll(async () => {
    const [rolle] = await prisma.$queryRaw<Array<{ name: string }>>`SELECT current_user AS name`;
    expect(rolle?.name).toBe('taxtronik_portal');
    f = await createInboxDbFixture(owner);
    h.portal = portalSessionOf(f);
  });

  const planung = (id: string) =>
    owner.bwaPlan.findUnique({
      where: { id },
      select: { name: true, status: true, lines: { select: { axis: true, note: true } } },
    });

  it('legt eine eigene Planung auf Grundlage einer BWA an, ändert und löscht sie', async () => {
    const { id: basePeriodId } = await owner.bwaPeriod.create({
      data: {
        tenantId: f.tenantId,
        clientId: f.clientId,
        periodType: 'YEAR',
        periodKey: '2026',
        fromDate: new Date('2026-01-01'),
        toDate: new Date('2026-12-31'),
        source: 'MANUAL',
        importedById: f.adminId,
      },
    });
    await createPlanAction(f.clientId, {
      name: 'Plan Muster',
      year: 2027,
      basePeriodId,
      status: 'DRAFT',
      notes: null,
      lines: [
        { axis: 'REVENUE', amount: 1000, note: 'Probe' },
        { axis: 'PERSONNEL', amount: 400 },
      ],
    });
    const planId = h.ziel.split('/').at(-1)!;
    expect(await planung(planId)).toMatchObject({ name: 'Plan Muster', status: 'DRAFT' });

    const stand = await owner.bwaPlan.findUniqueOrThrow({
      where: { id: planId },
      include: { lines: true },
    });
    const aenderung = {
      planId,
      expectedRevision: formRevision(bwaPlanState(stand)),
      name: 'Plan Muster, Fassung 2',
      status: 'FINAL' as const,
      notes: 'Probe',
      lines: [{ axis: 'REVENUE' as const, amount: 1200, note: null }],
    };
    const geaendert = await updatePlanAction(aenderung);
    expect(geaendert).toEqual({ ok: true, revision: expect.any(String) });
    expect(await planung(planId)).toEqual({
      name: 'Plan Muster, Fassung 2',
      status: 'FINAL',
      lines: [{ axis: 'REVENUE', note: null }],
    });
    expect(await updatePlanAction(aenderung)).toMatchObject({ ok: false, errorCode: 'CONFLICT' });

    expect(await deletePlanAction({ planId })).toEqual({ ok: true });
    expect(await planung(planId)).toBeNull();
  });

  it('lässt eine Planung der Kanzlei stehen', async () => {
    const { id: planId } = await owner.bwaPlan.create({
      data: {
        tenantId: f.tenantId,
        clientId: f.clientId,
        name: 'Plan der Kanzlei',
        year: 2027,
        createdBy: f.adminId,
        createdByType: 'STAFF',
        updatedBy: f.adminId,
        updatedByType: 'STAFF',
      },
    });
    expect(await deletePlanAction({ planId })).toEqual({
      ok: false,
      error: 'Diese Planung können Sie nur ansehen.',
    });
    expect(await planung(planId)).not.toBeNull();
  });

  it('speichert ein Formular bis zur Größengrenze und sagt darüber, woran es liegt', async () => {
    const felder = ['a', 'b', 'c', 'd', 'e'];
    const { id: templateId } = await owner.formTemplate.create({
      data: {
        tenantId: f.tenantId,
        name: 'Fragebogen Muster',
        createdByStaff: f.adminId,
        fields: {
          create: felder.map((key, position) => ({ position, key, label: key, type: 'TEXTAREA' })),
        },
      },
    });
    const { id: submissionId } = await owner.formSubmission.create({
      data: {
        tenantId: f.tenantId,
        clientId: f.clientId,
        templateId,
        name: 'Fragebogen Muster',
        createdByStaff: f.adminId,
      },
    });
    // Ein Anführungszeichen belegt im Formular zwei Byte und in der Zeile vier.
    const antworten = (keys: string[]) =>
      Object.fromEntries(keys.map((key) => [key, '"'.repeat(49_900)]));
    const zuGross = {
      ok: false,
      error: 'Ihre Angaben sind zu umfangreich. Bitte kürzen Sie die Texte.',
    };
    expect(
      await saveSubmissionDraftAction({ submissionId, answers: antworten(felder.slice(0, 4)) }),
    ).toMatchObject({ ok: true });
    expect(await saveSubmissionDraftAction({ submissionId, answers: antworten(felder) })).toEqual(
      zuGross,
    );
    // Dieselbe Meldung, wenn erst die Datenbank die Zeile abweist.
    const abgewiesen = await withTenantContext(
      { tenantId: f.tenantId, actorId: f.contactId, actorType: 'CLIENT_CONTACT' },
      (tx) =>
        tx.formSubmission.updateMany({
          where: { id: submissionId },
          data: { answers: { a: 'x'.repeat(1_100_000) } },
        }),
    ).catch(toActionError);
    expect(abgewiesen).toEqual(zuGross);
  });

  it('speichert die Anzeigeeinstellungen des eigenen Profils', async () => {
    const profil = `portal:${f.tenantId}:${f.contactId}`;
    expect(await savePortalAccessibleDisplayAction(profil, true)).toEqual({ ok: true });
    expect(
      await savePortalAccessibleDisplayOptionsAction(profil, { fontSize: 'extra-large' }),
    ).toEqual({
      ok: true,
    });
    expect(
      await owner.clientContact.findUniqueOrThrow({
        where: { id: f.contactId },
        select: { accessibleDisplay: true, accessibleDisplayFontSize: true },
      }),
    ).toEqual({ accessibleDisplay: true, accessibleDisplayFontSize: 'extra-large' });

    await owner.clientContact.update({ where: { id: f.contactId }, data: { active: false } });
    expect(await savePortalAccessibleDisplayAction(profil, false)).toMatchObject({ ok: false });
    expect(
      await savePortalAccessibleDisplayOptionsAction(profil, { fontSize: 'standard' }),
    ).toEqual({ ok: false, error: 'Benutzerprofil nicht gefunden oder deaktiviert.' });
  });
});
