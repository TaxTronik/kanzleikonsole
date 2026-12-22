// Fachkatalog: ACCESS-NOTIFICATION-RECIPIENT-001, ACCESS-CLIENT-MODE-001,
// ACCESS-TENANT-RLS-001
//
// Jede Stelle der Kanzleioberfläche, die einer anderen Person einen Hinweis
// schreibt, über ihre echte Server-Action gegen PostgreSQL mit der App-Rolle:
// Die Aktion läuft durch, die richtige Person erhält den Hinweis, die auslösende
// Person kann ihn nicht lesen, und mit der Erledigung schließt er sich bei allen.
// Ersetzt sind nur Session, Logger, Cache, Warteschlangen und Mailversand.
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PrismaClient } from '@taxtronik/db';
import type { StaffSession } from '@/server/auth/staff';

const m = vi.hoisted(() => ({
  session: null as unknown,
  logError: vi.fn(),
  logWarn: vi.fn(),
}));

vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));
vi.mock('next/headers', () => ({ headers: async () => new Headers() }));
vi.mock('@/server/auth/staff', () => ({
  staffAuth: async () => m.session,
  fibuAuditorAuth: async () => null,
}));
vi.mock('@/server/logger', () => ({
  log: { error: m.logError, warn: m.logWarn, info: vi.fn(), debug: vi.fn() },
}));
vi.mock('@/server/container', async () => {
  const { EvidenceService, LocalTimestampAdapter } = await import('@taxtronik/evidence');
  return { evidenceService: new EvidenceService(new LocalTimestampAdapter()) };
});
vi.mock('@/server/n8n/emit', () => ({ emitN8nEvent: vi.fn(async () => ({ ok: true })) }));
// Redis nicht erreichbar: Die Rückmeldung „erledigt“ geht dann sofort raus.
vi.mock('@/server/jobs/reminder-done-queue', () => ({
  scheduleReminderDoneNotification: async () => false,
  cancelReminderDoneNotification: async () => undefined,
}));

import { withTenantContext } from '@taxtronik/db';
import {
  cancelVacationAction,
  createVacationRequestAction,
  decideVacationAction,
  deleteAbsenceAction,
  endAbsenceAction,
  reportAbsenceAction,
} from '@/app/staff/(protected)/absences/actions';
import {
  acceptAppointmentRequestAction,
  cancelAppointmentAction,
  rejectAppointmentRequestAction,
  updateAppointmentAction,
} from '@/app/staff/(protected)/calendar/actions';
import {
  addReminderNoteAction,
  archiveReminderAction,
  cloneReminderAction,
  createReminderAction,
  markReminderDoneAction,
  reopenReminderAction,
  setReminderAssigneesAction,
  submitResearchResultAction,
} from '@/app/staff/(protected)/clients/[id]/reminders/actions';
import {
  delegateAction,
  updateMarkingAction,
} from '@/app/staff/(protected)/clients/[id]/subsumtion/actions';
import {
  createPhoneNoteAction,
  forwardPhoneNoteAction,
  markNoteReadAction,
  markPhoneNoteDoneAction,
  phoneNoteToReminderAction,
} from '@/app/staff/(protected)/phone-notes/actions';
import { notifyReminderAttachmentTx } from '@/server/reminders/service';
import { createVerifiedLegalEntityGwgFixture } from '../../../../../../packages/db/src/__tests__/gwg-test-fixture';

const enabled = process.env.DB_TESTS === '1';
if (!enabled && process.env.CI === 'true') {
  throw new Error('DB_TESTS=1 fehlt: in CI wird keine DB-Suite übersprungen.');
}

type Person = 'admin' | 'partner' | 'mitarbeit' | 'kollegium' | 'betreuung' | 'personal';
type HintWhere = NonNullable<Parameters<PrismaClient['notification']['findMany']>[0]>['where'];

const ROLES: Record<Person, 'ADMIN' | 'PARTNER' | 'EMPLOYEE'> = {
  admin: 'ADMIN',
  partner: 'PARTNER',
  mitarbeit: 'EMPLOYEE',
  kollegium: 'EMPLOYEE',
  betreuung: 'EMPLOYEE',
  personal: 'EMPLOYEE',
};
const NAMES: Record<Person, string> = {
  admin: 'Person Leitung',
  partner: 'Person Partnerschaft',
  mitarbeit: 'Person Mitarbeit',
  kollegium: 'Person Kollegium',
  betreuung: 'Person Betreuung',
  personal: 'Person Personalwesen',
};
const PERMISSIONS: Partial<Record<Person, string[]>> = { personal: ['ABSENCE_DECIDE'] };

(enabled ? describe : describe.skip)('Hinweise an andere Personen aus der Oberfläche', () => {
  let owner!: PrismaClient;
  let app!: PrismaClient;
  let tenantId = '';
  let openClientId = '';
  let secretClientId = '';
  let contactId = '';
  const staff = {} as Record<Person, string>;

  function signIn(person: Person): void {
    m.session = {
      user: {
        id: staff[person],
        staffId: staff[person],
        tenantId,
        email: `${person}@example.test`,
        name: NAMES[person],
        fullName: NAMES[person],
        roles: [ROLES[person]],
        permissions: PERMISSIONS[person] ?? [],
        accountKind: 'STAFF',
      },
    } as unknown as StaffSession;
  }

  /** Führt eine Action als diese Person aus und verlangt den Erfolg. */
  async function as<T extends { ok: boolean }>(person: Person, action: () => Promise<T>) {
    signIn(person);
    const result = await action();
    expect(m.logError.mock.calls, 'unerwarteter Fehler in der Action').toEqual([]);
    expect(result).toMatchObject({ ok: true });
    return result;
  }

  const form = (values: Record<string, string | string[]>) => {
    const data = new FormData();
    for (const [key, value] of Object.entries(values)) {
      for (const item of [value].flat()) data.append(key, item);
    }
    return data;
  };

  const nameOf = (staffId: string | null) =>
    (Object.keys(staff) as Person[]).find((person) => staff[person] === staffId) ?? staffId;

  /** Offene Hinweise als „empfangende Person: Art“, aus Sicht der Datenbankverwaltung. */
  async function open(where: HintWhere = {}): Promise<string[]> {
    const rows = await owner.notification.findMany({
      where: { tenantId, readAt: null, ...where },
      select: { staffId: true, kind: true },
    });
    return rows.map((row) => `${nameOf(row.staffId)}: ${row.kind}`).sort();
  }

  /** Was die Person selbst als App-Rolle liest (Glocke, Widget, Übersicht). */
  const visible = (person: Person) =>
    withTenantContext({ tenantId, actorId: staff[person], actorType: 'STAFF' }, (tx) =>
      tx.notification.findMany({ select: { staffId: true, title: true } }),
    );

  /** Niemand liest Hinweise, die an eine andere Person gerichtet sind. */
  async function expectNoForeignHints() {
    for (const person of Object.keys(staff) as Person[]) {
      const foreign = (await visible(person)).filter((row) => row.staffId !== staff[person]);
      expect(foreign, `fremde Hinweise bei ${person}`).toEqual([]);
    }
  }

  async function setMode(mode: 'OPEN' | 'RESTRICTED') {
    await owner.tenantSetting.upsert({
      where: { tenantId_key: { tenantId, key: 'access' } },
      create: { tenantId, key: 'access', value: { clientAccessMode: mode } },
      update: { value: { clientAccessMode: mode } },
    });
  }

  beforeAll(async () => {
    ({ prismaOwner: owner, prisma: app } = await import('@taxtronik/db'));
    const suffix = randomUUID();
    tenantId = (
      await owner.tenant.create({
        data: { slug: `hinweise-web-${suffix}`, name: 'Kanzlei Beispiel' },
      })
    ).id;
    await owner.tenantSetting.create({
      data: { tenantId, key: 'modules', value: { risk: true } },
    });
    for (const person of Object.keys(ROLES) as Person[]) {
      staff[person] = (
        await owner.staffUser.create({
          data: {
            tenantId,
            email: `${person}-${suffix}@example.test`,
            fullName: NAMES[person],
            passwordHash: 'x',
            roles: { create: { role: ROLES[person] } },
          },
        })
      ).id;
    }
    await owner.staffPermission.create({
      data: { staffUserId: staff.personal, permission: 'ABSENCE_DECIDE' },
    });
    openClientId = (
      await owner.client.create({ data: { tenantId, kind: 'NATPERS', name: 'Anna Muster' } })
    ).id;
    secretClientId = (
      await owner.client.create({
        data: { tenantId, kind: 'JURPERS', name: 'Max Beispiel GmbH', vertraulich: true },
      })
    ).id;
    // Dokumente entstehen erst nach abgeschlossener GwG-Prüfung.
    await createVerifiedLegalEntityGwgFixture(owner, {
      tenantId,
      clientId: secretClientId,
      verifiedBy: staff.admin,
      registerNumber: `HRB-HINWEIS-${suffix}`,
    });
    await owner.client.update({ where: { id: secretClientId }, data: { allowActive: true } });
    await owner.clientResponsibility.create({
      data: {
        tenantId,
        clientId: secretClientId,
        staffId: staff.betreuung,
        role: 'HAUPTBEARBEITER',
      },
    });
    contactId = (
      await owner.clientContact.create({
        data: {
          tenantId,
          clientId: openClientId,
          fullName: 'Anna Muster',
          email: `anna-${suffix}@example.test`,
          notificationsEnabled: false,
        },
      })
    ).id;
  });

  beforeEach(async () => {
    m.logError.mockReset();
    m.logWarn.mockReset();
    await setMode('OPEN');
    await owner.notification.deleteMany({ where: { tenantId } });
  });

  afterAll(async () => {
    // Append-only Nachweise: Der synthetische Tenant bleibt in der Wegwerf-DB.
    await Promise.all([owner.$disconnect(), app.$disconnect()]);
  });

  describe('Abwesenheiten (ohne Mandantenbezug)', () => {
    const vacation = () =>
      form({ startDate: '2027-01-04', endDate: '2027-01-08', reason: 'Erholung' });
    const requestOf = async (person: Person) =>
      (
        await owner.vacationRequest.findFirstOrThrow({
          where: { tenantId, staffId: staff[person] },
          orderBy: { createdAt: 'desc' },
        })
      ).id;

    it('meldet den Urlaubsantrag allen Entscheidenden und das Ergebnis zurück', async () => {
      await as('mitarbeit', () => createVacationRequestAction(null, vacation()));
      expect(await open()).toEqual([
        'admin: VACATION_REQUESTED',
        'partner: VACATION_REQUESTED',
        'personal: VACATION_REQUESTED',
      ]);
      await expectNoForeignHints();
      expect(await visible('partner')).toEqual([
        { staffId: staff.partner, title: 'Urlaubsantrag: Person Mitarbeit' },
      ]);

      const requestId = await requestOf('mitarbeit');
      await as('personal', () => decideVacationAction(null, form({ requestId, approve: '1' })));
      expect(await open()).toEqual(['mitarbeit: VACATION_DECISION']);
    });

    it('schließt den Antrag beim Zurückziehen auch bei den Entscheidenden', async () => {
      await as('kollegium', () => createVacationRequestAction(null, vacation()));
      expect(await open()).toHaveLength(3);
      const requestId = await requestOf('kollegium');
      await as('kollegium', () => cancelVacationAction(null, form({ requestId })));
      expect(await open()).toEqual([]);
    });

    it('meldet eine Abwesenheit und schließt sie mit Ende und Löschen', async () => {
      const report = () =>
        reportAbsenceAction(null, form({ kind: 'SICKNESS', startDate: '2026-12-21', endDate: '' }));
      const latest = async () =>
        (
          await owner.absence.findFirstOrThrow({
            where: { tenantId, staffId: staff.partner },
            orderBy: { createdAt: 'desc' },
          })
        ).id;
      await as('partner', report);
      expect(await open()).toEqual(['admin: ABSENCE_REPORTED', 'personal: ABSENCE_REPORTED']);
      await expectNoForeignHints();
      const ended = await latest();
      await as('partner', () => endAbsenceAction(null, form({ id: ended })));
      expect(await open()).toEqual([]);

      await as('partner', report);
      const removed = await latest();
      expect(await open()).toHaveLength(2);
      await as('partner', () => deleteAbsenceAction(null, form({ id: removed })));
      expect(await open()).toEqual([]);
    });
  });

  describe('Telefonnotizen', () => {
    const note = (patch: Record<string, string> = {}) =>
      form({ callerName: 'Anna Muster', subject: 'Rückruf', body: 'Bitte zurückrufen', ...patch });
    const latestNote = async () =>
      (
        await owner.phoneNote.findFirstOrThrow({
          where: { tenantId },
          orderBy: { createdAt: 'desc' },
        })
      ).id;

    it('leitet ohne Mandant weiter, überträgt und schließt bei allen', async () => {
      await as('mitarbeit', () =>
        createPhoneNoteAction(null, note({ forwardToStaff: staff.kollegium })),
      );
      expect(await open()).toEqual(['kollegium: PHONE_NOTE_FORWARDED']);
      await expectNoForeignHints();

      const id = await latestNote();
      await as('mitarbeit', () => forwardPhoneNoteAction({ id, toStaffId: staff.partner }));
      expect(await open()).toEqual(['partner: PHONE_NOTE_FORWARDED']);

      // Lesen schließt nur den eigenen Hinweis, Erledigen den aller Beteiligten.
      await as('kollegium', () => markNoteReadAction(null, form({ noteId: id })));
      expect(await open()).toEqual(['partner: PHONE_NOTE_FORWARDED']);
      await as('kollegium', () => markPhoneNoteDoneAction({ id }));
      expect(await open()).toEqual([]);
    });

    it('leitet beim vertraulichen Mandanten nur an Berechtigte weiter', async () => {
      await as('admin', () =>
        createPhoneNoteAction(
          null,
          note({ clientId: secretClientId, forwardToStaff: staff.betreuung }),
        ),
      );
      expect(await open()).toEqual(['betreuung: PHONE_NOTE_FORWARDED']);
      const id = await latestNote();

      signIn('betreuung');
      expect(await forwardPhoneNoteAction({ id, toStaffId: staff.kollegium })).toMatchObject({
        ok: false,
        error: expect.stringContaining('keinen Zugriff auf diesen Mandanten'),
      });
      expect(await open()).toEqual(['betreuung: PHONE_NOTE_FORWARDED']);

      await as('betreuung', () =>
        phoneNoteToReminderAction({ id, dueDate: '2027-01-15', assigneeStaffId: staff.admin }),
      );
      expect(await open({ kind: 'CLIENT_REMINDER_ASSIGNED' })).toEqual([
        'admin: CLIENT_REMINDER_ASSIGNED',
      ]);
    });
  });

  describe('Wiedervorlagen', () => {
    const create = (clientId: string | null, assigneeStaffIds: string[]) =>
      createReminderAction(
        null,
        form({
          clientId: clientId ?? 'intern',
          dueDate: '2027-01-15',
          subject: 'Unterlagen prüfen',
          assigneeStaffIds,
        }),
      );
    const latest = async () =>
      (
        await owner.clientReminder.findFirstOrThrow({
          where: { tenantId },
          orderBy: { ticketNumber: 'desc' },
        })
      ).id;

    it('meldet die Zuweisung mit Mandant und als interne Aufgabe', async () => {
      await as('mitarbeit', () => create(openClientId, [staff.kollegium, staff.partner]));
      expect(await open()).toEqual([
        'kollegium: CLIENT_REMINDER_ASSIGNED',
        'partner: CLIENT_REMINDER_ASSIGNED',
      ]);
      await expectNoForeignHints();
      await owner.notification.deleteMany({ where: { tenantId } });

      await as('kollegium', () => create(null, [staff.mitarbeit]));
      expect(await open({ clientId: null })).toEqual(['mitarbeit: CLIENT_REMINDER_ASSIGNED']);
    });

    it('meldet beim vertraulichen Mandanten in beide Richtungen', async () => {
      await as('admin', () => create(secretClientId, [staff.betreuung]));
      expect(await open({ clientId: secretClientId })).toEqual([
        'betreuung: CLIENT_REMINDER_ASSIGNED',
      ]);
      const id = await latest();
      await as('betreuung', () => addReminderNoteAction({ id, body: 'Belege fehlen noch.' }));
      expect(await open({ kind: 'CLIENT_REMINDER_NOTE' })).toEqual(['admin: CLIENT_REMINDER_NOTE']);

      // Ohne Zugriff auf den Mandanten entsteht keine Zuweisung.
      signIn('admin');
      expect(await create(secretClientId, [staff.kollegium])).toMatchObject({ ok: false });
      expect(await open({ staffId: staff.kollegium })).toEqual([]);
    });

    it('meldet im eingeschränkten Zugriffsmodus an Zuständige und Leitung', async () => {
      await setMode('RESTRICTED');
      await as('betreuung', () => create(secretClientId, [staff.partner]));
      expect(await open()).toEqual(['partner: CLIENT_REMINDER_ASSIGNED']);
      signIn('mitarbeit');
      expect(await create(openClientId, [staff.partner])).toMatchObject({ ok: false });
      expect(await open()).toEqual(['partner: CLIENT_REMINDER_ASSIGNED']);
    });

    it('meldet Rückfragen und Erwähnungen, jede Nachricht für sich', async () => {
      await as('mitarbeit', () => create(openClientId, [staff.kollegium]));
      const id = await latest();
      await owner.notification.deleteMany({ where: { tenantId } });
      await as('kollegium', () => addReminderNoteAction({ id, body: 'Erste Rückfrage' }));
      await as('kollegium', () =>
        addReminderNoteAction({ id, body: 'Bitte ansehen, @Person Partnerschaft' }),
      );
      expect(await open()).toEqual([
        'mitarbeit: CLIENT_REMINDER_NOTE',
        'mitarbeit: CLIENT_REMINDER_NOTE',
        'partner: CLIENT_REMINDER_MENTION',
      ]);
      await expectNoForeignHints();
    });

    it('verteilt um: entfernte Person verliert, neue Person erhält den Hinweis', async () => {
      await as('mitarbeit', () => create(openClientId, [staff.kollegium]));
      const id = await latest();
      await as('mitarbeit', () =>
        setReminderAssigneesAction({
          id,
          loadedStaffIds: [staff.kollegium],
          staffIds: [staff.betreuung],
        }),
      );
      expect(await open()).toEqual(['betreuung: CLIENT_REMINDER_ASSIGNED']);
    });

    it('meldet die Erledigung zurück und schließt die Hinweise der übrigen', async () => {
      await as('mitarbeit', () => create(openClientId, [staff.kollegium, staff.partner]));
      const id = await latest();
      await as('kollegium', () => markReminderDoneAction({ id }));
      expect(m.logWarn).not.toHaveBeenCalled();
      expect(await open()).toEqual(['mitarbeit: CLIENT_REMINDER_DONE']);

      await as('kollegium', () => reopenReminderAction({ id }));
      expect(await open()).toEqual([]);

      await as('partner', () => markReminderDoneAction({ id }));
      expect(await open()).toEqual(['mitarbeit: CLIENT_REMINDER_DONE']);
      await as('admin', () => archiveReminderAction({ id }));
      expect(await open()).toEqual([]);
    });

    it('meldet das Nachfassen den Beteiligten der Ursprungsstufe', async () => {
      await as('mitarbeit', () => create(openClientId, [staff.kollegium]));
      const id = await latest();
      await owner.notification.deleteMany({ where: { tenantId } });
      await as('admin', () =>
        cloneReminderAction({
          id,
          alsNachfrage: true,
          dueDate: '2027-01-20',
          assigneeStaffIds: [staff.partner],
        }),
      );
      expect(await open()).toEqual([
        'kollegium: CLIENT_REMINDER_FOLLOWUP',
        'mitarbeit: CLIENT_REMINDER_FOLLOWUP',
        'partner: CLIENT_REMINDER_ASSIGNED',
      ]);
      await expectNoForeignHints();
    });

    it('meldet eine angehängte Datei den Beteiligten', async () => {
      await as('admin', () => create(secretClientId, [staff.betreuung]));
      const id = await latest();
      await owner.notification.deleteMany({ where: { tenantId } });
      const documentId = (
        await owner.document.create({
          data: {
            tenantId,
            clientId: secretClientId,
            ownerStaffId: staff.betreuung,
            reminderId: id,
            title: 'Beleg',
            classification: 'GENERAL',
            mimeType: 'application/pdf',
            origin: 'STAFF_UPLOAD',
          },
        })
      ).id;
      await withTenantContext(
        { tenantId, actorId: staff.betreuung, actorType: 'STAFF' },
        async (tx) =>
          notifyReminderAttachmentTx(tx, {
            tenantId,
            reminderId: id,
            documentId,
            documentTitle: 'Beleg',
            uploadedBy: staff.betreuung,
          }),
      );
      expect(await open({ resourceType: 'document', resourceId: documentId })).toEqual([
        'admin: CLIENT_REMINDER_ATTACHMENT',
      ]);
    });
  });

  describe('Termine', () => {
    const appointment = (clientId: string | null, ownerStaffId: string) =>
      owner.appointment.create({
        data: {
          tenantId,
          ownerStaffId,
          createdByStaff: staff.mitarbeit,
          clientId,
          title: 'Jahresgespräch',
          startsAt: new Date('2027-01-12T09:00:00.000Z'),
          endsAt: new Date('2027-01-12T10:00:00.000Z'),
        },
        select: { id: true },
      });
    const stand = async (id: string) =>
      (
        await owner.appointment.findUniqueOrThrow({ where: { id }, select: { updatedAt: true } })
      ).updatedAt.toISOString();
    const update = async (
      id: string,
      clientId: string | null,
      ownerStaffId: string,
      status: string,
    ) =>
      updateAppointmentAction(
        null,
        form({
          id,
          expectedUpdatedAt: await stand(id),
          title: 'Jahresgespräch',
          ownerStaffId,
          clientId: clientId ?? '',
          kind: 'CLIENT_MEETING',
          status,
          startsAt: '2027-01-12T10:00',
          endsAt: '2027-01-12T11:00',
        }),
      );
    const appointmentRequest = () =>
      owner.appointmentRequest.create({
        data: {
          tenantId,
          clientId: openClientId,
          createdByContact: contactId,
          subject: 'Beratung',
          proposedSlots: [{ startsAt: '2027-01-13T10:00', endsAt: '2027-01-13T11:00' }],
        },
        select: { id: true },
      });
    /** Hinweise zur Anfrage aus dem Portal an zwei Zuständige. */
    const requestHints = (resourceId: string) =>
      owner.notification.createMany({
        data: [staff.kollegium, staff.partner].map((staffId) => ({
          tenantId,
          clientId: openClientId,
          staffId,
          kind: 'APPOINTMENT_REQUESTED' as const,
          title: 'Terminanfrage: Beratung',
          href: '/staff/calendar',
          resourceType: 'appointment_request',
          resourceId,
        })),
      });

    it('meldet den Wechsel der Zuständigkeit und schließt mit Erledigung und Absage', async () => {
      const { id } = await appointment(openClientId, staff.mitarbeit);
      await as('mitarbeit', () => update(id, openClientId, staff.kollegium, 'PLANNED'));
      expect(await open()).toEqual(['kollegium: APPOINTMENT_REQUESTED']);
      await as('mitarbeit', () => update(id, openClientId, staff.partner, 'PLANNED'));
      expect(await open()).toEqual(['partner: APPOINTMENT_REQUESTED']);
      await expectNoForeignHints();
      await as('admin', () => update(id, openClientId, staff.partner, 'DONE'));
      expect(await open()).toEqual([]);

      const internal = await appointment(null, staff.mitarbeit);
      await as('mitarbeit', () => update(internal.id, null, staff.kollegium, 'PLANNED'));
      expect(await open()).toEqual(['kollegium: APPOINTMENT_REQUESTED']);
      const expectedUpdatedAt = await stand(internal.id);
      await as('mitarbeit', () => cancelAppointmentAction({ id: internal.id, expectedUpdatedAt }));
      expect(await open()).toEqual([]);
    });

    it('meldet beim vertraulichen Mandanten nur an Berechtigte', async () => {
      const { id } = await appointment(secretClientId, staff.admin);
      await as('admin', () => update(id, secretClientId, staff.betreuung, 'PLANNED'));
      expect(await open()).toEqual(['betreuung: APPOINTMENT_REQUESTED']);
      signIn('admin');
      expect(await update(id, secretClientId, staff.kollegium, 'PLANNED')).toMatchObject({
        ok: false,
      });
      expect(await open()).toEqual(['betreuung: APPOINTMENT_REQUESTED']);
    });

    it('schließt die Anfrage mit Annahme und Ablehnung bei allen Zuständigen', async () => {
      const accepted = await appointmentRequest();
      await requestHints(accepted.id);
      await as('mitarbeit', () =>
        acceptAppointmentRequestAction({
          requestId: accepted.id,
          slotIndex: 0,
          ownerStaffId: staff.kollegium,
        }),
      );
      expect(await open({ resourceType: 'appointment_request' })).toEqual([]);
      expect(await open({ resourceType: 'appointment' })).toEqual([
        'kollegium: APPOINTMENT_REQUESTED',
      ]);

      await owner.notification.deleteMany({ where: { tenantId } });
      const rejected = await appointmentRequest();
      await requestHints(rejected.id);
      expect(await open()).toHaveLength(2);
      await as('mitarbeit', () => rejectAppointmentRequestAction({ requestId: rejected.id }));
      expect(await open()).toEqual([]);
    });
  });

  describe('Risikorecherche', () => {
    async function marking(clientId: string) {
      const analysis = await owner.riskAnalysis.create({
        data: {
          tenantId,
          clientId,
          createdById: staff.admin,
          sourceText: 'Synthetischer Sachverhalt',
          textHash: 'synthetic',
          katalogVersion: 'test-1',
          engineVersion: 'test-1',
          vertraulich: clientId === secretClientId,
        },
      });
      const row = await owner.riskMarking.create({
        data: {
          tenantId,
          analysisId: analysis.id,
          start: 0,
          end: 12,
          matchedText: 'Synthetische',
          begriff: 'Begriff',
          normAnker: [],
          herkunft: 'BERATER',
        },
      });
      return { clientId, analysisId: analysis.id, markingId: row.id };
    }

    it('meldet Delegation und eingereichtes Ergebnis', async () => {
      const ids = await marking(secretClientId);
      await as('admin', () => delegateAction({ ...ids, assigneeStaffId: staff.betreuung }));
      expect(await open()).toEqual(['betreuung: RISK_MARKING_ASSIGNED']);
      await expectNoForeignHints();

      const { reminderId } = await owner.riskMarking.findUniqueOrThrow({
        where: { id: ids.markingId },
      });
      await as('betreuung', () =>
        submitResearchResultAction({
          reminderId: reminderId!,
          clientId: secretClientId,
          body: 'Ergebnis der Recherche',
        }),
      );
      expect(await open()).toEqual(['admin: REQUEST_RESPONDED']);
      await expectNoForeignHints();
    });

    it('meldet die Zuweisung im Feld Verantwortlich und schließt mit dem Abschluss', async () => {
      const ids = await marking(openClientId);
      await as('partner', () =>
        updateMarkingAction({
          ...ids,
          loaded: { verantwortlichId: null },
          verantwortlichId: staff.kollegium,
        }),
      );
      expect(await open()).toEqual(['kollegium: RISK_MARKING_ASSIGNED']);
      await as('partner', () =>
        updateMarkingAction({
          ...ids,
          loaded: { verantwortlichId: staff.kollegium },
          verantwortlichId: staff.admin,
        }),
      );
      expect(await open()).toEqual(['admin: RISK_MARKING_ASSIGNED']);
      await expectNoForeignHints();
      await as('partner', () =>
        updateMarkingAction({
          ...ids,
          loaded: { status: 'OFFEN' },
          status: 'KONTROLLIERT',
        }),
      );
      expect(await open()).toEqual([]);
    });
  });
});
