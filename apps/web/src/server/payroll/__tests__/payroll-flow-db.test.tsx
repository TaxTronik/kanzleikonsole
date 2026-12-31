// Fachkatalog: PAYROLL-INTAKE-001
// Fachkatalog: DOC-UPLOAD-JOURNAL-001
// Personalvorgang durchgehend gegen echtes PostgreSQL: die echten Actions von
// Kanzlei, Arbeitgeberportal und Gastzugang, die echte Kanzleiseite und der
// echte Uploadweg laufen als taxtronik_app und taxtronik_portal (RLS, Trigger, Audit-Kette). Ersetzt
// werden nur Sitzung, Cookies, Rate-Limit, Next-Cache, Logger und der Object
// Store; dessen Bucket `general` vergibt wie ausgeliefert keine Objektversion.
import { imPortalprozess, portalmodul } from '@taxtronik/db/testing/zwei-prozesse';
import { randomUUID } from 'node:crypto';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { dbSuite } from '@taxtronik/db/testing/db-suite';
import {
  createInboxClient,
  createInboxDbFixture,
  portalSessionOf,
  staffSessionOf,
  type InboxDbFixture,
} from '../../inbox/__tests__/inbox-db-fixture';
import { schliesseUploadsAb } from '@/server/documents/__tests__/upload-abschluss';
import { memoryStorage } from '../../inbox/__tests__/inbox-memory-storage';

const h = vi.hoisted(() => ({
  staff: null as unknown,
  portal: null as unknown,
  cookies: new Map<string, string>(),
}));

vi.mock('@/app/portal/(protected)/payroll/actions', (laden) => portalmodul(laden));
vi.mock('@/app/payroll/employee/actions', (laden) => portalmodul(laden));
vi.mock('@/app/portal/(protected)/payroll/page', (laden) => portalmodul(laden));
vi.mock('@/server/auth/staff', () => ({ staffAuth: async () => h.staff }));
vi.mock('@/server/auth/portal', () => ({ portalAuth: async () => h.portal }));
vi.mock('@/server/logger', () => ({ log: { error: vi.fn(), warn: vi.fn(), info: vi.fn() } }));
vi.mock('@/server/rate-limit', () => ({
  checkPortalWriteLimit: async () => ({ ok: true }),
  checkStaffExportLimit: async () => ({ ok: true }),
  checkRateLimit: async () => ({ ok: true }),
  checkIpOrGlobalLimit: async () => ({ ok: true }),
  getClientIp: () => '127.0.0.1',
}));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));
vi.mock('next/headers', () => ({
  headers: async () => new Headers(),
  cookies: async () => ({
    get: (name: string) => {
      const value = h.cookies.get(name);
      return value === undefined ? undefined : { name, value };
    },
    set: (name: string, value: string) => void h.cookies.set(name, value),
    delete: ({ name }: { name: string }) => void h.cookies.delete(name),
  }),
}));
vi.mock('next/navigation', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/navigation')>()),
  useRouter: () => ({ refresh: vi.fn() }),
}));
vi.mock('@taxtronik/storage', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@taxtronik/storage')>()),
  ...(await import('../../inbox/__tests__/inbox-memory-storage')),
}));

vi.mock('@taxtronik/config', async (original) => ({
  ...(await original<typeof import('@taxtronik/config')>()),
  portalBaseUrl: 'https://portal.example.test',
}));

import { prisma } from '@taxtronik/db';
import { prismaOwner as owner } from '@taxtronik/db/owner-client';
import * as staffActions from '@/app/staff/(protected)/payroll/actions';
import * as employerActions from '@/app/portal/(protected)/payroll/actions';
import * as employeeActions from '@/app/payroll/employee/actions';
import StaffPayrollPage from '@/app/staff/(protected)/payroll/page';
import { underPortalLayout } from '@/__tests__/portal-layout';
import EmployerPayrollPage from '@/app/portal/(protected)/payroll/page';
import { guestRead } from '../capability';
import { portalAccess } from '@/server/actions/portal-access';
import { staffAccess } from '@/server/actions/staff-access';
import { OPEN_UPLOAD_MESSAGE } from '../definition';
import { payrollDownload } from '../download';
import type { PayrollActionResult } from '@/components/payroll-action-form';

const EMPLOYER_ANSWERS = {
  employmentStart: '2027-02-01',
  jobTitle: 'Buchhaltung',
  workplace: 'Musterstadt',
  employmentType: 'REGULAR',
  weeklyHours: '40',
  grossPay: '4200',
  payBasis: 'MONTHLY',
  immediateRegistrationHint: 'UNKNOWN',
};
const EMPLOYEE_ANSWERS = {
  firstName: 'Anna',
  lastName: 'Muster',
  birthName: 'Muster',
  birthDate: '1990-05-01',
  birthPlace: 'Musterstadt',
  birthCountry: 'Deutschland',
  nationality: 'deutsch',
  address: 'Musterweg 1, 12345 Musterstadt',
  email: 'anna.muster@example.test',
  taxIdState: 'NOT_ASSIGNED',
  svState: 'NOT_ASSIGNED',
  insuranceKind: 'PRIVATE',
  insuranceName: 'Beispielkasse',
  iban: 'DE02120300000000202051',
  accountHolder: 'Anna Muster',
  mainEmployment: 'YES',
};

function form(values: Record<string, string | File>): FormData {
  const data = new FormData();
  for (const [name, value] of Object.entries(values)) data.set(name, value);
  return data;
}
const pdf = (name = 'nachweis.pdf') =>
  new File([`%PDF-1.7 ${randomUUID()}`], name, { type: 'application/pdf' });
const tokenOf = (result: PayrollActionResult) => result.link?.split('#invite=')[1] ?? '';

dbSuite('PAYROLL-INTAKE-001 Personalvorgang', () => {
  let f: InboxDbFixture;

  beforeAll(async () => {
    const [role] = await prisma.$queryRaw<Array<{ name: string }>>`SELECT current_user AS name`;
    expect(role?.name).toBe('taxtronik_app');
    f = await createInboxDbFixture(owner);
    await owner.tenantSetting.create({
      data: { tenantId: f.tenantId, key: 'modules', value: { payrollIntake: true } },
    });
  });

  beforeEach(() => {
    h.staff = staffSessionOf(f.tenantId, f.adminId, 'ADMIN');
    h.portal = portalSessionOf(f);
    h.cookies.clear();
    memoryStorage.failCommits = 0;
  });

  async function intake(
    label = 'Anna Muster',
    target: { clientId: string; contactId: string } = f,
  ): Promise<string> {
    const due = new Date(Date.now() + 5 * 86_400_000).toISOString().slice(0, 10);
    const created = await staffActions.createPayrollAction(
      form({ clientId: target.clientId, contactId: target.contactId, label, due }),
    );
    expect(created).toMatchObject({ ok: true });
    return created.link!.split('id=')[1]!;
  }
  const row = (id: string) => owner.payrollIntake.findUniqueOrThrow({ where: { id } });
  const revisionOf = async (id: string) => String((await row(id)).revision);

  async function enter(result: PayrollActionResult): Promise<void> {
    expect(result).toMatchObject({ ok: true });
    h.cookies.clear();
    expect(await employeeActions.enterEmployeeAction(form({ token: tokenOf(result) }))).toEqual(
      expect.objectContaining({ ok: true }),
    );
  }
  const saveEmployee = async (id: string, submit: boolean) =>
    employeeActions.saveEmployeeAction(
      form({
        ...EMPLOYEE_ANSWERS,
        id,
        revision: await revisionOf(id),
        submit: submit ? '1' : '0',
        ...(submit ? { confirmed: 'on' } : {}),
      }),
    );
  const confirmEmployer = async (id: string) =>
    employerActions.saveEmployerAction(
      form({
        ...EMPLOYER_ANSWERS,
        id,
        revision: await revisionOf(id),
        submit: '1',
        confirmed: 'on',
      }),
    );
  const review = async (id: string, decision: string) =>
    staffActions.reviewPayrollAction(
      form({ id, revision: await revisionOf(id), decision, note: 'Angaben vollständig geprüft.' }),
    );
  const issuedAudits = async (id: string) =>
    (
      await owner.auditLog.findMany({
        where: { tenantId: f.tenantId, resourceId: id, action: 'payroll.invite_issued' },
        orderBy: { id: 'asc' },
        select: { actorType: true, actorId: true },
      })
    ).map((event) => [event.actorType, event.actorId]);

  async function staffPage(id?: string, page?: string): Promise<string> {
    return renderToStaticMarkup(
      await StaffPayrollPage({
        searchParams: Promise.resolve({ ...(id ? { id } : {}), ...(page ? { page } : {}) }),
      }),
    );
  }

  describe('Arbeitnehmerlink', () => {
    it('stellt der Arbeitgeberkontakt nur aus, solange nichts gespeichert ist', async () => {
      const id = await intake();
      const issue = () => employerActions.issueEmployeeInviteAction(form({ id }));
      await issue();
      await enter(await issue());

      const saved = await saveEmployee(id, false);
      expect(saved).toEqual({ ok: true, revision: await revisionOf(id) });
      const refused = await issue();
      expect(refused.ok).toBe(false);
      expect(refused.error).toContain('stellt jetzt nur noch');
      // Die Sitzung der arbeitnehmenden Person läuft weiter.
      expect((await imPortalprozess(guestRead))?.answers).toMatchObject({
        iban: EMPLOYEE_ANSWERS.iban,
      });

      const replacement = await staffActions.issueEmployeeInviteAction(form({ id }));
      // Die Kanzlei-Domain kann auf das Kanzleinetz begrenzt sein.
      expect(replacement.link).toContain('https://portal.example.test/payroll/employee#invite=');
      expect(await imPortalprozess(guestRead)).toBeNull();
      await enter(replacement);
      expect((await imPortalprozess(guestRead))?.answers).toMatchObject({ lastName: 'Muster' });
      expect(await issuedAudits(id)).toEqual([
        ['CLIENT_CONTACT', f.contactId],
        ['CLIENT_CONTACT', f.contactId],
        ['STAFF', f.adminId],
      ]);
    });

    it('bleibt nach der Rückgabe der Kanzlei vorbehalten; das Portal bietet ihn nicht mehr an', async () => {
      const id = await intake();
      const button = 'Persönlichen Arbeitnehmerlink erstellen';
      expect(
        renderToStaticMarkup(
          await underPortalLayout(EmployerPayrollPage({ searchParams: Promise.resolve({}) })),
        ),
      ).toContain(button);
      await enter(await staffActions.issueEmployeeInviteAction(form({ id })));
      expect(await saveEmployee(id, true)).toMatchObject({ ok: true });
      expect(await review(id, 'RETURNED')).toEqual({ ok: true });

      const refused = await employerActions.issueEmployeeInviteAction(form({ id }));
      expect(refused.error).toContain('stellt jetzt nur noch');
      const section = renderToStaticMarkup(
        await underPortalLayout(EmployerPayrollPage({ searchParams: Promise.resolve({}) })),
      )
        .split('<section')
        .find((part) => part.includes(id));
      expect(section).toContain('Einen neuen Link stellt');
      expect(section).not.toContain(button);
    });

    it('nimmt im Gastzugang keine Angaben für einen anderen Vorgang an', async () => {
      const [first, second] = [await intake('Person A'), await intake('Person B')];
      await enter(await staffActions.issueEmployeeInviteAction(form({ id: second })));
      // Ein noch offenes Fenster zeigt den Vorgang der ersten Person.
      const wrong = await employeeActions.saveEmployeeAction(
        form({ ...EMPLOYEE_ANSWERS, id: first, revision: '0', submit: '0' }),
      );
      expect(wrong).toMatchObject({ ok: false });
      const upload = await employeeActions.uploadEmployeeAction(form({ id: first, file: pdf() }));
      expect(upload).toMatchObject({ ok: false });
      expect((await imPortalprozess(guestRead))?.answers).toEqual({});
      expect(await owner.payrollAttachment.count({ where: { intakeId: second } })).toBe(0);
    });
  });

  describe('Anlagen', () => {
    it('werden auf allen drei Wegen abgeschlossen, gelesen und exportiert', async () => {
      const id = await intake();
      await enter(await staffActions.issueEmployeeInviteAction(form({ id })));
      const uploads = [
        await staffActions.uploadPayrollAction(form({ id, file: pdf('kanzlei.pdf') })),
        await employerActions.uploadEmployerPayrollAction(form({ id, file: pdf('ag.pdf') })),
        await employeeActions.uploadEmployeeAction(form({ id, file: pdf('an.pdf') })),
      ];
      expect(uploads).toMatchObject([{ ok: true }, { ok: true }, { ok: true }]);
      const rows = await owner.payrollAttachment.findMany({ where: { intakeId: id } });
      const idOf = (audience: string) => rows.find((a) => a.audience === audience)!.id;
      const staende = async () =>
        Object.fromEntries(
          (await owner.payrollAttachment.findMany({ where: { intakeId: id } })).map((a) => [
            a.audience,
            a.status,
          ]),
        );
      const abrufe = async () => [
        await payrollDownload(staffAccess, idOf('STAFF'), id),
        await imPortalprozess(() => payrollDownload(portalAccess, idOf('EMPLOYER'), id)),
        await imPortalprozess(() => payrollDownload('employee', idOf('EMPLOYEE'))),
        await payrollDownload(staffAccess, idOf('EMPLOYEE'), id),
      ];
      // Bis der Worker geprüft hat, ruft niemand eine Datei aus dem Portal ab.
      expect(await staende()).toEqual({
        EMPLOYEE: 'PENDING',
        EMPLOYER: 'PENDING',
        STAFF: 'COMPLETE',
      });
      expect((await abrufe()).map((response) => response.status)).toEqual([200, 404, 404, 404]);
      expect(await schliesseUploadsAb(owner, f.tenantId, { speicher: memoryStorage })).toBe(2);
      expect(await staende()).toEqual({
        EMPLOYEE: 'COMPLETE',
        EMPLOYER: 'COMPLETE',
        STAFF: 'COMPLETE',
      });
      for (const response of await abrufe()) {
        expect(response.status).toBe(200);
        expect(await response.text()).toMatch(/^%PDF-1\.7 /);
      }

      expect(await saveEmployee(id, true)).toMatchObject({ ok: true });
      expect(await confirmEmployer(id)).toMatchObject({ ok: true });
      expect(await review(id, 'REVIEWED')).toEqual({ ok: true });
      for (const kind of ['PDF', 'ZIP']) {
        const exported = await staffActions.createPayrollExportAction(form({ id, kind }));
        expect(exported).toMatchObject({ ok: true });
        const file = await payrollDownload(staffAccess, exported.link!.split('/').at(-1)!, id);
        expect(file.status).toBe(200);
      }
    });

    /** Upload der Kanzlei, dessen Speicherschritt nach dem Journal abbricht. */
    async function brokenStaffUpload(id: string, file: File): Promise<string> {
      memoryStorage.failCommits = 1;
      const broken = await staffActions.uploadPayrollAction(form({ id, file }));
      expect(broken).toMatchObject({ ok: false, pendingId: expect.any(String) });
      return broken.pendingId!;
    }

    it('der Kanzlei halten nur deren Prüfung auf und lassen sich danach abschließen', async () => {
      const id = await intake();
      await enter(await staffActions.issueEmployeeInviteAction(form({ id })));
      const file = pdf();
      const pendingId = await brokenStaffUpload(id, file);
      expect(await saveEmployee(id, true)).toMatchObject({ ok: true });
      expect(await confirmEmployer(id)).toMatchObject({ ok: true });
      expect((await row(id)).status).toBe('SUBMITTED');

      const blocked = await review(id, 'REVIEWED');
      expect(blocked).toEqual({
        ok: false,
        error: 'Offene Kanzleiuploads zuerst abschließen oder verwerfen.',
      });
      expect(await staffPage(id)).toContain('Unterbrochenen Upload wiederaufnehmen');
      // Neue Anlagen nimmt der eingereichte Vorgang nicht mehr an.
      expect(await staffActions.uploadPayrollAction(form({ id, file: pdf() }))).toMatchObject({
        ok: false,
      });
      expect(
        await staffActions.uploadPayrollAction(form({ id, file, resumeId: pendingId })),
      ).toMatchObject({ ok: true });
      expect(await review(id, 'REVIEWED')).toEqual({ ok: true });
    });

    it('verwirft die Kanzlei mit Nachweis und Vormerkung zur Speicherbereinigung', async () => {
      const id = await intake();
      const file = pdf();
      const pendingId = await brokenStaffUpload(id, file);
      const pending = await owner.payrollAttachment.findUniqueOrThrow({ where: { id: pendingId } });
      expect(await staffPage(id)).toContain('Upload verwerfen');
      expect(
        await staffActions.discardPayrollUploadAction(form({ id, attachmentId: pendingId })),
      ).toMatchObject({ ok: true });
      expect(await owner.payrollAttachment.count({ where: { id: pendingId } })).toBe(0);
      expect(
        await owner.storageOrphan.findFirst({
          where: { storageKey: pending.storageKey },
          select: { storageBucket: true, storageVersionId: true, intent: true, cleanedAt: true },
        }),
      ).toEqual({
        storageBucket: pending.storageBucket,
        storageVersionId: '',
        intent: true,
        cleanedAt: null,
      });
      expect(
        await owner.auditLog.count({
          where: { tenantId: f.tenantId, resourceId: id, action: 'payroll.upload_discarded' },
        }),
      ).toBe(1);

      const done = await staffActions.uploadPayrollAction(form({ id, file }));
      expect(done).toMatchObject({ ok: true });
      const complete = await owner.payrollAttachment.findFirstOrThrow({ where: { intakeId: id } });
      expect(
        await staffActions.discardPayrollUploadAction(form({ id, attachmentId: complete.id })),
      ).toMatchObject({ ok: false });
      expect(await owner.payrollAttachment.count({ where: { id: complete.id } })).toBe(1);
    });

    it('der Beteiligten halten die Abgabe auf, bis der Worker geprüft hat', async () => {
      const id = await intake();
      await enter(await staffActions.issueEmployeeInviteAction(form({ id })));
      const parties = [
        {
          upload: (data: FormData) => employeeActions.uploadEmployeeAction(data),
          submit: () => saveEmployee(id, true),
        },
        {
          upload: (data: FormData) => employerActions.uploadEmployerPayrollAction(data),
          submit: () => confirmEmployer(id),
        },
      ];
      for (const { upload, submit } of parties) {
        // Scheitert der Speicher, bleibt keine Zeile zurück.
        memoryStorage.failCommits = 1;
        expect(await upload(form({ id, file: pdf() }))).toMatchObject({ ok: false });
        expect(
          await owner.payrollAttachment.count({ where: { intakeId: id, status: 'PENDING' } }),
        ).toBe(0);

        expect(await upload(form({ id, file: pdf() }))).toMatchObject({ ok: true });
        expect(await submit()).toEqual({ ok: false, error: OPEN_UPLOAD_MESSAGE });
        await schliesseUploadsAb(owner, f.tenantId, { speicher: memoryStorage });
        // Auch eine abgewiesene Datei hält nichts auf; die Kanzlei sieht den Stand.
        expect(await upload(form({ id, file: pdf() }))).toMatchObject({ ok: true });
        await schliesseUploadsAb(owner, f.tenantId, { abweisen: true });
        expect(await submit()).toMatchObject({ ok: true });
      }
      expect((await row(id)).status).toBe('SUBMITTED');
    });
  });

  it('ersetzt einen Nachweis zur Sofortmeldung nicht aus einer älteren Ansicht', async () => {
    const id = await intake();
    const gelesen = await revisionOf(id);
    const festhalten = (revision: string, evidence: string) =>
      staffActions.recordImmediateRegistrationAction(
        form({ id, revision, status: 'EVIDENCE_RECORDED', evidence }),
      );
    const erster = await festhalten(gelesen, 'Protokoll der Meldung vom 21.12.2026');
    expect(erster).toEqual({ ok: true, revision: await revisionOf(id) });
    expect(await festhalten(gelesen, 'Andere Angabe aus älterer Ansicht')).toEqual({
      ok: false,
      error: 'Vorgang zwischenzeitlich geändert oder widerrufen.',
    });
    expect(
      await owner.payrollExternalTask.findFirstOrThrow({ where: { intakeId: id } }),
    ).toMatchObject({ evidence: 'Protokoll der Meldung vom 21.12.2026' });
    // Der zurückgegebene Stand trägt die nächste eigene Fassung.
    expect(await festhalten(erster.revision!, 'Ergänztes Protokoll vom 21.12.2026')).toMatchObject({
      ok: true,
    });
  });

  describe('Übersicht der Kanzlei', () => {
    it.each([
      ['beendetes', { mandateEndedAt: new Date() }],
      ['gesperrtes', { allowActive: false }],
    ])('bleibt mit neuestem Vorgang an ein %s Mandat nutzbar', async (_name, change) => {
      const running = await intake('Laufender Vorgang');
      const other = await createInboxClient(owner, f.tenantId, f.adminId);
      const closed = await intake('Vorgang am Mandatsende', other);
      expect(await staffPage()).toContain('Beschäftigung und Vergütung');
      await owner.client.update({ where: { id: other.clientId }, data: change });

      for (const html of [await staffPage(), await staffPage(closed)]) {
        expect(html).toContain('Mandat nicht aktiv.');
        expect(html).toContain('Vorgang am Mandatsende');
        expect(html).toContain(`href="/staff/payroll?id=${running}"`);
        expect(html).toContain('Neuen Personalvorgang vorbereiten');
        expect(html).not.toContain('Beschäftigung und Vergütung');
      }
      const detail = await staffPage(running);
      expect(detail).toContain('Beschäftigung und Vergütung');
      expect(detail).not.toContain('Mandat nicht aktiv.');
    });

    it('führt seitenweise zu jedem Vorgang', async () => {
      const where = { tenantId: f.tenantId };
      // Mehr als die 200 Vorgänge, bei denen die Übersicht früher endete.
      while ((await owner.payrollIntake.count({ where })) <= 200) await intake('Listenvorgang');
      const linked = new Set<string>();
      for (const page of ['1', '2', '3', '4', '5'])
        for (const match of (await staffPage(undefined, page)).matchAll(
          /href="\/staff\/payroll\?id=([0-9a-f-]{36})/g,
        ))
          linked.add(match[1]!);
      const all = await owner.payrollIntake.findMany({ where, select: { id: true } });
      expect([...linked].sort()).toEqual(all.map((item) => item.id).sort());
    }, 60_000);

    it('zeigt alle Revisionen und Prüfversuche eines Vorgangs', async () => {
      const id = await intake();
      for (let round = 1; round <= 21; round += 1) {
        const saved = await staffActions.saveEmployerDraftAction(
          form({ id, revision: await revisionOf(id), submit: '0', jobTitle: `Entwurf ${round}` }),
        );
        expect(saved).toEqual({ ok: true, revision: await revisionOf(id) });
        expect(await staffActions.checkDatevGateAction(form({ id }))).toMatchObject({ ok: true });
      }
      const [revisions, checks] = await Promise.all([
        owner.payrollRevision.findMany({ where: { intakeId: id }, select: { revision: true } }),
        owner.payrollExport.count({ where: { intakeId: id } }),
      ]);
      expect(checks).toBe(21);
      const html = await staffPage(id);
      for (const { revision } of revisions) expect(html).toContain(`Revision ${revision}: `);
      expect(html.split('<li class="border-t py-2">')).toHaveLength(checks + 1);
    });
  });
});
