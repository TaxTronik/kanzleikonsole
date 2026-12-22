// Fachkatalog: REMINDER-TICKET-001
//
// Klonen und Umverteilen gegen PostgreSQL mit der App-Rolle, nachdem eine
// zuständige Person deaktiviert wurde oder keinen Zugriff mehr hat.
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { WorkflowDbFixture } from '@/server/workflows/__tests__/workflow-db-fixture';

const m = vi.hoisted(() => ({ session: null as unknown }));
vi.mock('server-only', () => ({}));
vi.mock('@/server/auth/staff', () => ({ staffAuth: async () => m.session }));
vi.mock('@/server/jobs/reminder-done-queue', () => ({
  scheduleReminderDoneNotification: vi.fn(),
  cancelReminderDoneNotification: vi.fn(),
}));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));

import { workflowDbFixture } from '@/server/workflows/__tests__/workflow-db-fixture';
import { cloneReminderAction, setReminderAssigneesAction } from '../actions';

const enabled = process.env.DB_TESTS === '1';
if (!enabled && process.env.CI === 'true') {
  throw new Error('DB_TESTS=1 fehlt: in CI wird keine DB-Suite übersprungen.');
}

(enabled ? describe : describe.skip)('Ticket mit nicht mehr zuweisbarer Person', () => {
  let f!: WorkflowDbFixture;
  let quelle = '';

  beforeAll(async () => {
    f = await workflowDbFixture();
    m.session = f.session;
    await f.owner.tenantSetting.update({
      where: { tenantId_key: { tenantId: f.tenantId, key: 'modules' } },
      data: { value: { reminders: true } },
    });
  });
  afterAll(async () => f?.close());

  const ticket = async (zustaendige: string[]) =>
    (
      await f.owner.clientReminder.create({
        data: {
          tenantId: f.tenantId,
          clientId: f.clientId,
          subject: 'Belege prüfen',
          dueDate: new Date('2027-01-15T00:00:00.000Z'),
          createdByStaff: f.staffId,
          assignees: { create: zustaendige.map((staffId) => ({ staffId })) },
        },
      })
    ).id;
  const zustaendige = async (reminderId: string) =>
    (
      await f.owner.clientReminderAssignee.findMany({
        where: { reminderId },
        select: { staffId: true },
      })
    )
      .map((a) => a.staffId)
      .sort();
  const klone = async (id: string) => {
    const result = await cloneReminderAction({ id, alsNachfrage: false, dueDate: '2027-02-01' });
    expect(result).toMatchObject({ ok: true, id: expect.any(String) });
    return zustaendige((result as { id: string }).id);
  };

  beforeEach(async () => {
    await f.owner.staffUser.update({ where: { id: f.kollegeId }, data: { active: false } });
    quelle = await ticket([f.staffId, f.kollegeId]);
  });

  it('lässt sich ohne die deaktivierte Person klonen', async () => {
    expect(await klone(quelle)).toEqual([f.staffId]);
    // Die Zuweisung am Original bleibt nachvollziehbar.
    expect(await zustaendige(quelle)).toEqual([f.staffId, f.kollegeId].sort());
  });

  it('fällt beim Klonen auf die anlegende Person zurück', async () => {
    expect(await klone(await ticket([f.kollegeId]))).toEqual([f.staffId]);
  });

  it('übernimmt eine Person ohne Mandantenzugriff nicht', async () => {
    await f.owner.staffUser.update({ where: { id: f.kollegeId }, data: { active: true } });
    await f.owner.client.update({ where: { id: f.clientId }, data: { vertraulich: true } });
    try {
      expect(await klone(quelle)).toEqual([f.staffId]);
    } finally {
      await f.owner.client.update({ where: { id: f.clientId }, data: { vertraulich: false } });
    }
  });

  it('verlangt bei ausdrücklicher Auswahl weiter aktive Personen', async () => {
    const auswahl = { alsNachfrage: false, dueDate: '2027-02-01', assigneeStaffIds: [f.kollegeId] };
    expect(await cloneReminderAction({ id: quelle, ...auswahl })).toEqual({
      ok: false,
      error: 'Mindestens eine zuständige Person ist unbekannt oder inaktiv.',
    });
  });

  it('lässt sich auf die verbliebene Person umverteilen', async () => {
    expect(
      await setReminderAssigneesAction({
        id: quelle,
        loadedStaffIds: [f.staffId, f.kollegeId],
        staffIds: [f.staffId],
      }),
    ).toMatchObject({ ok: true });
    expect(await zustaendige(quelle)).toEqual([f.staffId]);
  });
});
