// Fachkatalog: ACCESS-NOTIFICATION-RECIPIENT-001, ACCESS-CLIENT-MODE-001,
// ACCESS-TENANT-RLS-001, REQ-LIFECYCLE-001, TAX-NOTICE-DECISION-001
//
// Jede Stelle im Mandantenportal, die der Kanzlei einen Hinweis schreibt, über
// ihre echte Server-Action gegen PostgreSQL mit der Portalrolle im Kontext
// CLIENT_CONTACT: Die Aktion läuft durch, der Hinweis erreicht die zuständigen
// Personen auch beim vertraulichen Mandanten, und der Kontakt kann ihn nicht
// lesen. Ohne aktive zuständige Person geht er an die Leitung, nie ins Leere.
// Das Prüferkonto ist überall als erstes zuständig und erhält nie einen Hinweis.
// Personen, Rollen, Zuständigkeiten und Einstellungen der Kanzlei sind der Rolle
// verschlossen.
// Ersetzt sind nur Session, Logger, Cache und Ratenbegrenzung. Die
// Signatur einer Vollmacht prüft sign-contact-db.test.ts, die Mandantenpost
// portal-flow-db.test.ts.
import '@taxtronik/db/testing/portalprozess';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { dbSuite } from '@taxtronik/db/testing/db-suite';
import { dbAbgewiesen } from '@taxtronik/db/testing/db-fehler';
import type { PrismaClient } from '@taxtronik/db';
import type { PortalSession } from '@/server/auth/portal';

const m = vi.hoisted(() => ({
  session: null as unknown,
  logError: vi.fn(),
  emit: vi.fn(async () => ({ ok: true })),
}));

vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));
vi.mock('next/headers', () => ({ headers: async () => new Headers() }));
vi.mock('@/server/auth/portal', () => ({ portalAuth: async () => m.session }));
vi.mock('@/server/auth/staff', () => ({
  staffAuth: async () => null,
  fibuAuditorAuth: async () => null,
}));
vi.mock('@/server/logger', () => ({
  log: { error: m.logError, warn: vi.fn(), info: vi.fn(), debug: vi.fn() },
}));
vi.mock('@/server/container', async () => {
  const { EvidenceService, LocalTimestampAdapter } = await import('@taxtronik/evidence');
  return { evidenceService: new EvidenceService(new LocalTimestampAdapter()) };
});
vi.mock('@/server/n8n/portal-events', () => ({ meldePortalEreignis: m.emit }));
vi.mock('@/server/rate-limit', () => ({
  checkRateLimit: async () => ({ ok: true }),
  checkPortalWriteLimit: async () => ({ ok: true }),
}));

import { withTenantContext } from '@taxtronik/db';
import { mitAdminVerbindung } from '@taxtronik/db/testing/admin-verbindung';
import {
  cancelAppointmentRequestAction,
  createAppointmentRequestAction,
} from '@/app/portal/(protected)/appointments/actions';
import {
  saveSubmissionDraftAction,
  submitSubmissionAction,
} from '@/app/portal/(protected)/forms/[id]/actions';
import { respondInteractionAction } from '@/app/portal/(protected)/interactions/actions';
import { addPortalResponseAction } from '@/app/portal/(protected)/requests/[id]/actions';
import { submitMasterChangeAction } from '@/app/portal/(protected)/stammdaten/actions';
import { submitTaxChangeAction } from '@/app/portal/(protected)/stammdaten/tax-actions';
import { loadTaxMasterDataTx } from '@/server/tax-master-data/service';
import { createVerifiedLegalEntityGwgFixture } from '@taxtronik/db/testing/gwg-fixture';

type Person = 'admin' | 'betreuung' | 'kollegium' | 'pruefer';

const MODULE = { feedbackSurveys: true, noticeDecisions: true, taxNotices: true };

dbSuite.each([
  { fall: 'offener Mandant', vertraulich: false },
  { fall: 'vertraulicher Mandant', vertraulich: true },
])('Hinweise aus dem Mandantenportal: $fall', ({ vertraulich }) => {
  let owner!: PrismaClient;
  let app!: PrismaClient;
  let tenantId = '';
  let clientId = '';
  let contactId = '';
  const staff = {} as Record<Person, string>;

  const asContact = <T>(work: Parameters<typeof withTenantContext<T>>[1]) =>
    withTenantContext({ tenantId, actorId: contactId, actorType: 'CLIENT_CONTACT' }, work);

  async function open(): Promise<string[]> {
    const rows = await owner.notification.findMany({
      where: { tenantId, readAt: null },
      select: { staffId: true, clientId: true, kind: true },
    });
    for (const row of rows) expect(row.clientId).toBe(clientId);
    const nameOf = (id: string | null) =>
      (Object.keys(staff) as Person[]).find((person) => staff[person] === id) ?? 'alle';
    return rows.map((row) => `${nameOf(row.staffId)}: ${row.kind}`).sort();
  }

  async function expectWritten(expected: string[]) {
    expect(m.logError.mock.calls).toEqual([]);
    expect(await open()).toEqual(expected);
    await dbAbgewiesen(
      asContact((tx) => tx.notification.count()),
      { sqlState: '42501', meldung: 'permission denied for table notification' },
    );
  }

  beforeAll(async () => {
    ({ prisma: app } = await import('@taxtronik/db'));
    ({ prismaOwner: owner } = await import('@taxtronik/db/owner-client'));
    const suffix = randomUUID();
    tenantId = (
      await owner.tenant.create({
        data: { slug: `hinweise-portal-${suffix}`, name: 'Kanzlei Beispiel' },
      })
    ).id;
    await owner.tenantSetting.create({
      data: { tenantId, key: 'modules', value: MODULE },
    });
    for (const person of ['admin', 'betreuung', 'kollegium', 'pruefer'] as const) {
      staff[person] = (
        await owner.staffUser.create({
          data: {
            tenantId,
            email: `${person}-${suffix}@example.test`,
            fullName: `Person ${person}`,
            passwordHash: 'x',
            ...(person === 'pruefer'
              ? { accountKind: 'FIBU_AUDITOR' as const }
              : { roles: { create: { role: person === 'admin' ? 'ADMIN' : 'EMPLOYEE' } } }),
          },
        })
      ).id;
    }
    clientId = (
      await owner.client.create({
        data: { tenantId, kind: 'JURPERS', name: 'Max Beispiel GmbH', vertraulich },
      })
    ).id;
    // Anforderungen entstehen erst nach abgeschlossener GwG-Prüfung.
    await createVerifiedLegalEntityGwgFixture(owner, {
      tenantId,
      clientId,
      verifiedBy: staff.admin,
      registerNumber: `HRB-PORTAL-${suffix}`,
    });
    await owner.client.update({ where: { id: clientId }, data: { allowActive: true } });
    for (const staffId of [staff.pruefer, staff.betreuung])
      await owner.clientResponsibility.create({
        data: { tenantId, clientId, staffId, role: 'HAUPTBEARBEITER' },
      });
    contactId = (
      await owner.clientContact.create({
        data: {
          tenantId,
          clientId,
          fullName: 'Anna Muster',
          email: `anna-${suffix}@example.test`,
        },
      })
    ).id;
    m.session = {
      user: { contactId, clientId, tenantId, fullName: 'Anna Muster' },
    } as unknown as PortalSession;
  });

  beforeEach(async () => {
    m.logError.mockReset();
    await owner.notification.deleteMany({ where: { tenantId } });
    await owner.clientMasterChangeRequest.deleteMany({ where: { tenantId } });
    await owner.staffUser.update({ where: { id: staff.betreuung }, data: { active: true } });
    await owner.clientResponsibility.updateMany({
      where: { clientId },
      data: { role: 'HAUPTBEARBEITER' },
    });
  });

  afterAll(async () => {
    // Append-only Nachweise: Der synthetische Tenant bleibt in der Wegwerf-DB.
    await Promise.all([owner.$disconnect(), app.$disconnect()]);
  });

  const requestAppointment = (preferredStaffId: string) => {
    const data = new FormData();
    data.set('shownClientId', clientId);
    data.set('subject', 'Beratung');
    data.set('preferredStaffId', preferredStaffId);
    data.set('slot0_starts', '2099-01-13T10:00');
    data.set('slot0_ends', '2099-01-13T11:00');
    return createAppointmentRequestAction(null, data);
  };

  const createRequest = (createdByStaff: string, formSubmissionId?: string) =>
    owner.request.create({
      data: {
        tenantId,
        clientId,
        title: 'Belege',
        description: 'Bitte senden',
        createdByStaff,
        ...(formSubmissionId ? { formSubmissionId } : {}),
      },
    });

  const respond = (requestId: string, message = 'Anbei die Belege.') => {
    const data = new FormData();
    data.set('requestId', requestId);
    data.set('message', message);
    return addPortalResponseAction(data);
  };

  async function createForm(createdByStaff: string) {
    const template = await owner.formTemplate.create({
      data: {
        tenantId,
        name: `Fragebogen ${randomUUID()}`,
        createdByStaff,
        fields: { create: { position: 0, key: 'name', label: 'Name', type: 'TEXT' } },
      },
    });
    return owner.formSubmission.create({
      data: { tenantId, clientId, templateId: template.id, name: 'Fragebogen', createdByStaff },
    });
  }

  const leaveOnlyLeadership = {
    'nur eine fachliche Zuständigkeit': () =>
      owner.clientResponsibility.updateMany({ where: { clientId }, data: { role: 'FACHLICH' } }),
    'zuständige Person inaktiv': () =>
      owner.staffUser.update({ where: { id: staff.betreuung }, data: { active: false } }),
  };

  it('meldet eine Terminanfrage und schließt sie beim Zurückziehen', async () => {
    const request = requestAppointment;
    const created = await request('');
    expect(created).toMatchObject({ ok: true });
    await expectWritten(['betreuung: APPOINTMENT_REQUESTED']);
    expect(await cancelAppointmentRequestAction({ id: created.id! })).toMatchObject({ ok: true });
    expect(await open()).toEqual([]);

    // Wunschperson: die Leitung immer, andere nur mit Zugriff auf den Mandanten.
    expect(await request(staff.admin)).toMatchObject({ ok: true });
    await expectWritten(['admin: APPOINTMENT_REQUESTED']);
    await owner.notification.deleteMany({ where: { tenantId } });
    expect(await request(staff.kollegium)).toMatchObject({ ok: !vertraulich });
    expect(await open()).toEqual(vertraulich ? [] : ['kollegium: APPOINTMENT_REQUESTED']);
    await owner.notification.deleteMany({ where: { tenantId } });
    expect(await request(staff.pruefer)).toMatchObject({
      ok: false,
      error: 'Die ausgewählte Person ist für diesen Mandanten nicht verfügbar.',
    });
    expect(await open()).toEqual([]);
  });

  it('meldet die Antwort auf eine Anforderung an die anlegende Person', async () => {
    expect(await respond((await createRequest(staff.betreuung)).id)).toMatchObject({ ok: true });
    await expectWritten(['betreuung: REQUEST_RESPONDED']);
    await owner.notification.deleteMany({ where: { tenantId } });
    expect(await respond((await createRequest(staff.admin)).id)).toMatchObject({ ok: true });
    await expectWritten(['admin: REQUEST_RESPONDED']);
    await owner.notification.deleteMany({ where: { tenantId } });
    expect(await respond((await createRequest(staff.pruefer)).id)).toMatchObject({ ok: true });
    await expectWritten(['betreuung: REQUEST_RESPONDED']);
  });

  it.each(Object.entries(leaveOnlyLeadership))(
    'meldet eine Terminanfrage an die Leitung: %s',
    async (_situation, arrange) => {
      await arrange();
      expect(await requestAppointment('')).toMatchObject({ ok: true });
      await expectWritten(['admin: APPOINTMENT_REQUESTED']);
    },
  );

  it('meldet eine Antwort ohne aktive anlegende Person an die Zuständigen, sonst an die Leitung', async () => {
    const former = await owner.staffUser.create({
      data: {
        tenantId,
        email: `ehemals-${randomUUID()}@example.test`,
        fullName: 'Person ehemals',
        passwordHash: 'x',
        active: false,
        roles: { create: { role: 'ADMIN' } },
      },
    });
    expect(await respond((await createRequest(former.id)).id)).toMatchObject({ ok: true });
    await expectWritten(['betreuung: REQUEST_RESPONDED']);

    await owner.notification.deleteMany({ where: { tenantId } });
    await leaveOnlyLeadership['zuständige Person inaktiv']();
    expect(await respond((await createRequest(staff.betreuung)).id)).toMatchObject({ ok: true });
    await expectWritten(['admin: REQUEST_RESPONDED']);
  });

  it('meldet die Antwort auf eine automatisch erzeugte Anforderung an die Zuständigen', async () => {
    const deadline = await owner.taxDeadline.create({
      data: {
        tenantId,
        clientId,
        kind: 'USTA_MONATLICH',
        period: `2026-${randomUUID().slice(0, 4)}`,
        dueDate: new Date('2099-01-10T00:00:00.000Z'),
      },
    });
    const { id } = await createRequest(staff.admin);
    // Beide Zeiger entstehen wie im Worker in einer Transaktion.
    await owner.$transaction([
      owner.request.update({ where: { id }, data: { taxDeadlineId: deadline.id } }),
      owner.taxDeadline.update({
        where: { id: deadline.id },
        data: {
          requestId: id,
          status: 'REMINDED',
          autoRequestNotificationStatus: 'QUEUED',
          autoRequestNotificationNextAttemptAt: new Date(),
        },
      }),
    ]);
    expect(await respond(id)).toMatchObject({ ok: true });
    await expectWritten(['betreuung: REQUEST_RESPONDED']);
  });

  it('meldet Stammdatenänderungen ohne aktive zuständige Person an die Leitung', async () => {
    await leaveOnlyLeadership['zuständige Person inaktiv']();
    expect(await submitMasterChangeAction({ clientId, fields: { city: 'Berlin' } })).toMatchObject({
      ok: true,
    });
    await expectWritten(['admin: CLIENT_MASTER_CHANGE_REQUEST']);

    await owner.notification.deleteMany({ where: { tenantId } });
    await owner.clientMasterChangeRequest.deleteMany({ where: { tenantId } });
    const { revision } = await asContact((tx) => loadTaxMasterDataTx(tx, tenantId, clientId));
    expect(
      await submitTaxChangeAction({
        clientId,
        expectedRevision: revision,
        draft: { vatId: 'DE123456789', registrations: [] },
      }),
    ).toMatchObject({ ok: true });
    await expectWritten(['admin: CLIENT_MASTER_CHANGE_REQUEST']);
  });

  it('meldet ohne jede berechtigte aktive Person kanzleiweit', async () => {
    await leaveOnlyLeadership['zuständige Person inaktiv']();
    await owner.staffUser.update({ where: { id: staff.admin }, data: { active: false } });
    try {
      expect(await requestAppointment('')).toMatchObject({ ok: true });
      await expectWritten(['alle: APPOINTMENT_REQUESTED']);
    } finally {
      await owner.staffUser.update({ where: { id: staff.admin }, data: { active: true } });
    }
  });

  it('meldet die Abgabe eines Formulars mit und ohne Anforderung', async () => {
    const linked = await createForm(staff.betreuung);
    const request = await createRequest(staff.betreuung, linked.id);
    const answers = { name: 'Anna Muster' };
    expect(await submitSubmissionAction({ submissionId: linked.id, answers })).toEqual({
      ok: true,
    });
    await expectWritten(['betreuung: REQUEST_RESPONDED']);
    // Am Formular, damit ihn die Prüfung schließt und eine ungelesene Rückfrage
    // zur selben Anforderung ihn nicht verdrängt.
    expect(await owner.notification.findFirstOrThrow({ where: { tenantId } })).toMatchObject({
      resourceType: 'form_submission',
      resourceId: linked.id,
      href: `/staff/requests/${request.id}`,
    });

    await owner.notification.deleteMany({ where: { tenantId } });
    await leaveOnlyLeadership['zuständige Person inaktiv']();
    const direct = await createForm(staff.betreuung);
    expect(await submitSubmissionAction({ submissionId: direct.id, answers })).toEqual({
      ok: true,
    });
    await expectWritten(['admin: REQUEST_RESPONDED']);
    expect(await owner.notification.findFirstOrThrow({ where: { tenantId } })).toMatchObject({
      resourceType: 'form_submission',
      resourceId: direct.id,
      href: `/staff/forms/submissions/${direct.id}`,
    });
  });

  // REQ-LIFECYCLE-001: Eine Rückfrage beantwortet die Anforderung nicht,
  // solange das verknüpfte Formular fehlt.
  it('hält die Anforderung nach einer Rückfrage offen, bis das Formular abgegeben ist', async () => {
    const form = await createForm(staff.betreuung);
    const { id } = await createRequest(staff.betreuung, form.id);
    const status = async () =>
      (await owner.request.findUniqueOrThrow({ where: { id }, select: { status: true } })).status;
    const answers = { name: 'Anna Muster' };

    m.emit.mockClear();
    expect(await respond(id, 'Welches Jahr ist gemeint?')).toEqual({ ok: true });
    expect(await status()).toBe('OPEN');
    expect(m.emit).not.toHaveBeenCalled();
    await expectWritten(['betreuung: REQUEST_RESPONDED']);

    expect(await saveSubmissionDraftAction({ submissionId: form.id, answers })).toMatchObject({
      ok: true,
    });
    expect(await submitSubmissionAction({ submissionId: form.id, answers })).toEqual({ ok: true });
    expect(await status()).toBe('RESPONDED');
    expect(m.emit).toHaveBeenCalledOnce();
    // Die Rückfrage ist noch ungelesen; die Abgabe meldet sich trotzdem.
    await expectWritten(['betreuung: REQUEST_RESPONDED', 'betreuung: REQUEST_RESPONDED']);
    expect(
      await owner.notification.count({
        where: { tenantId, title: 'Belege — Formular eingegangen' },
      }),
    ).toBe(1);
    expect(await respond(id)).toMatchObject({
      ok: false,
      error: 'Diese Anforderung ist bereits abgeschlossen.',
    });
  });

  it('beantwortet die Anforderung mit einer Antwort nach der Formularabgabe', async () => {
    const form = await createForm(staff.betreuung);
    const { id } = await createRequest(staff.betreuung, form.id);
    await owner.formSubmission.update({
      where: { id: form.id },
      data: { status: 'SUBMITTED', submittedAt: new Date() },
    });
    expect(await respond(id)).toEqual({ ok: true });
    expect(await owner.request.findUniqueOrThrow({ where: { id } })).toMatchObject({
      status: 'RESPONDED',
    });
  });

  // Ohne Modul lässt sich das Formular nicht mehr öffnen; die Anforderung bliebe
  // sonst für immer offen.
  it('beantwortet die Anforderung mit der Nachricht, wenn das Modul Formulare aus ist', async () => {
    const form = await createForm(staff.betreuung);
    const { id } = await createRequest(staff.betreuung, form.id);
    const modules = (value: object) =>
      owner.tenantSetting.updateMany({ where: { tenantId, key: 'modules' }, data: { value } });
    await modules({ ...MODULE, forms: false });
    try {
      expect(await respond(id)).toEqual({ ok: true });
      expect(await submitSubmissionAction({ submissionId: form.id, answers: {} })).toMatchObject({
        ok: false,
      });
    } finally {
      await modules(MODULE);
    }
    expect(await owner.request.findUniqueOrThrow({ where: { id } })).toMatchObject({
      status: 'RESPONDED',
    });
  });

  it('meldet Änderungen der Stammdaten und Steuerdaten', async () => {
    expect(await submitMasterChangeAction({ clientId, fields: { city: 'Berlin' } })).toMatchObject({
      ok: true,
    });
    await expectWritten(['betreuung: CLIENT_MASTER_CHANGE_REQUEST']);

    await owner.notification.deleteMany({ where: { tenantId } });
    await owner.clientMasterChangeRequest.deleteMany({ where: { tenantId } });
    const { revision } = await asContact((tx) => loadTaxMasterDataTx(tx, tenantId, clientId));
    expect(
      await submitTaxChangeAction({
        clientId,
        expectedRevision: revision,
        draft: { vatId: 'DE123456789', registrations: [] },
      }),
    ).toMatchObject({ ok: true });
    await expectWritten(['betreuung: CLIENT_MASTER_CHANGE_REQUEST']);
  });

  /** Offene Anfrage der Kanzlei an den Kontakt; `antworten` läuft über die Action. */
  async function anfrage(
    kind: 'FEEDBACK' | 'NOTICE',
    sourceId: string,
    snapshot: object,
    createdByStaff: string,
  ) {
    const request = await owner.request.create({
      data: {
        tenantId,
        clientId,
        title: 'Rückmeldung',
        description: 'Bitte antworten',
        createdByStaff,
      },
    });
    const { id } = await owner.clientInteraction.create({
      data: {
        tenantId,
        clientId,
        contactId,
        kind,
        sourceId,
        requestId: request.id,
        snapshot,
        expiresAt: new Date(Date.now() + 86_400_000),
        createdByStaff,
      },
    });
    return { id };
  }
  const antworten = (id: string, response: string) => {
    const data = new FormData();
    data.set('id', id);
    data.set('response', response);
    return respondInteractionAction(data);
  };

  const rueckmeldung = async (createdByStaff = staff.admin) => {
    const workflow = await owner.workflowInstance.create({
      data: {
        tenantId,
        clientId,
        name: 'Jahresabschluss',
        status: 'COMPLETED',
        completedAt: new Date(),
        startedByStaff: staff.admin,
      },
    });
    return anfrage(
      'FEEDBACK',
      workflow.id,
      { version: 1, title: 'Jahresabschluss' },
      createdByStaff,
    );
  };

  /** Geprüfter Bescheid mit freigegebenem Dokument samt Anfrage an den Kontakt. */
  async function bescheidAnfrage() {
    const dokument = await owner.document.create({
      data: {
        tenantId,
        clientId,
        title: 'Bescheid Muster',
        classification: 'GENERAL',
        mimeType: 'application/pdf',
        sharedWithClientAt: new Date(),
        versions: {
          create: {
            versionNo: 1,
            storageKey: `tenants/${tenantId}/none/${randomUUID()}`,
            storageBucket: 'general',
            sha256: Buffer.alloc(32, 1),
            sizeBytes: 10n,
            createdById: staff.admin,
          },
        },
      },
      include: { versions: true },
    });
    const bescheid = await owner.taxNotice.create({
      data: {
        tenantId,
        clientId,
        kind: 'EST',
        period: '2025',
        noticeDate: new Date('2026-10-01T00:00:00Z'),
        appealDeadline: new Date('2026-11-05T00:00:00Z'),
        status: 'GEPRUEFT',
        documentId: dokument.id,
        createdByStaff: staff.admin,
      },
    });
    const { id } = await anfrage(
      'NOTICE',
      bescheid.id,
      {
        version: 1,
        title: 'Bescheid Muster',
        explanation: 'Bitte prüfen.',
        noticeUpdatedAt: bescheid.updatedAt.toISOString(),
        documentId: dokument.id,
        documentVersionId: dokument.versions[0]!.id,
        documentSha256: '01'.repeat(32),
        assessedAmount: null,
        appealDeadline: '2026-11-05',
      },
      staff.admin,
    );
    return { id, bescheidId: bescheid.id };
  }

  it('meldet eine kritische Rückmeldung an die zuständige Person', async () => {
    const { id } = await rueckmeldung();
    expect(await antworten(id, '1')).toMatchObject({ ok: true });
    await expectWritten(['betreuung: REQUEST_RESPONDED']);
  });

  it('meldet eine Rückmeldung ohne aktive zuständige Person der anlegenden, sonst der Leitung', async () => {
    await leaveOnlyLeadership['zuständige Person inaktiv']();
    // Ohne Zuständigkeit sieht nur die Leitung den vertraulichen Mandanten.
    for (const [anlegende, erwartet] of [
      [staff.kollegium, vertraulich ? 'admin' : 'kollegium'],
      [staff.pruefer, 'admin'],
    ] as const) {
      await owner.notification.deleteMany({ where: { tenantId } });
      const { id } = await rueckmeldung(anlegende);
      expect(await antworten(id, '2')).toMatchObject({ ok: true });
      await expectWritten([`${erwartet}: REQUEST_RESPONDED`]);
    }
  });

  it('meldet die Entscheidung zu einem Bescheid an die zuständige Person', async () => {
    const { id } = await bescheidAnfrage();
    expect(await antworten(id, 'APPEAL_REQUESTED')).toMatchObject({ ok: true });
    await expectWritten(['betreuung: REQUEST_RESPONDED']);
  });

  // Eine Policy, die die Änderung der Anforderung abweist, meldet keinen Fehler: Die
  // Aktion trifft null Zeilen. Der Trigger interaction_scope sperrt die Anforderung vor
  // der Antwort und weist sie dann ab; sonst gälte die Rückmeldung als gesendet, während
  // die Anforderung offen bleibt.
  it('nimmt keine Rückmeldung an, wenn die Anforderung offen bliebe', async () => {
    const { id } = await rueckmeldung();
    await mitAdminVerbindung((admin) =>
      admin.$executeRawUnsafe(`CREATE POLICY portalprobe_nur_lesen ON public.request
        AS RESTRICTIVE FOR UPDATE USING (app.current_actor_type() <> 'CLIENT_CONTACT')`),
    );
    try {
      expect(await antworten(id, '1')).toMatchObject({ ok: false });
    } finally {
      await mitAdminVerbindung((admin) =>
        admin.$executeRawUnsafe('DROP POLICY portalprobe_nur_lesen ON public.request'),
      );
    }
    const zeile = await owner.clientInteraction.findUniqueOrThrow({
      where: { id },
      include: { request: { select: { status: true } } },
    });
    expect(zeile).toMatchObject({ status: 'OPEN', response: null, request: { status: 'OPEN' } });
    expect(await open()).toEqual([]);
    expect(await antworten(id, '1')).toMatchObject({ ok: true });
  });

  it('nimmt keine Entscheidung zu einem Bescheid an, den die Kanzlei gerade ändert', async () => {
    const { id, bescheidId } = await bescheidAnfrage();
    let antwort: ReturnType<typeof antworten> | undefined;
    await owner.$transaction(async (tx) => {
      const [backend] = await tx.$queryRaw<Array<{ pid: number }>>`SELECT pg_backend_pid() AS pid`;
      await tx.taxNotice.update({ where: { id: bescheidId }, data: { reviewNotes: 'Nachtrag' } });
      antwort = antworten(id, 'APPEAL_REQUESTED');
      // Ohne Sperre liest die Antwort den alten Stand und geht durch.
      await vi.waitFor(
        async () => {
          const [wartend] = await owner.$queryRaw<Array<{ n: number }>>`
            SELECT count(*)::int AS n FROM pg_stat_activity
             WHERE ${backend!.pid}::int = ANY (pg_blocking_pids(pid))`;
          expect(wartend?.n).toBeGreaterThan(0);
        },
        { timeout: 4_000, interval: 25 },
      );
    });
    expect(await antwort).toMatchObject({
      ok: false,
      error: expect.stringContaining('Der Bescheidstand wurde geändert.'),
    });
    expect(await open()).toEqual([]);
  });
});
