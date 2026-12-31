// Fachkatalog: ACCESS-TENANT-RLS-001
//
// Was ein Kontakt im Portal in beliebiger Zahl anlegt, lädt keine Seite der Kanzlei ganz
// (docs/adr/0027): Jede zeigt die neuesten Einträge und nennt die Gesamtzahl. Die Seiten des Portals
// prüft listen-umfang-db.test.tsx. Gegen PostgreSQL mit der App-Rolle; ersetzt sind Sitzung und
// Browserteile.
import { randomUUID } from 'node:crypto';
import type { ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { dbSuite } from '@taxtronik/db/testing/db-suite';
import type { WorkflowDbFixture } from '@/server/workflows/__tests__/workflow-db-fixture';

const h = vi.hoisted(() => ({ session: null as unknown }));
vi.mock('@/server/auth/staff', () => ({ staffAuth: async () => h.session }));
vi.mock('@/server/auth/portal', () => ({ portalAuth: async () => null }));
vi.mock('@/server/auth/staff-page', () => ({ requireStaffPage: async () => h.session }));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn(), revalidateTag: vi.fn() }));
vi.mock('next/navigation', async (original) => ({
  ...(await original<typeof import('next/navigation')>()),
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }),
}));

import { withTenantContext } from '@taxtronik/db';
import { BWA_PLAN_AXES } from '@/lib/bwa-plan';
import { RESSOURCENARTEN } from '@/server/audit/client-scope';
import { offboardingSourceTx } from '@/server/mandate-expansion/offboarding';
import { PAYROLL_SCHEMA } from '@/server/payroll/definition';
import { workflowDbFixture } from '@/server/workflows/__tests__/workflow-db-fixture';
import AuditPage from '../admin/audit/page';
import CalendarPage from '../calendar/page';
import { loadUpcomingBlockTx } from '../clients/[id]/_data';
import BwaPage from '../clients/[id]/bwa/page';
import BwaPlansPage from '../clients/[id]/bwa/plans/page';
import { UpcomingCockpitBlock } from '../clients/[id]/cockpit-blocks';
import InboxThreadPage from '../inbox/[id]/page';
import InvoicePage from '../invoices/[id]/page';
import PayrollPage from '../payroll/page';
import RequestPage from '../requests/[id]/page';

const reihe = (anzahl: number) => Array.from({ length: anzahl }, (_, i) => i);
const nummer = (i: number) => String(i + 1).padStart(3, '0');
const minute = (i: number) => new Date(Date.UTC(2026, 0, 1, 0, i));

dbSuite('Was ein Kontakt ohne Mengengrenze anlegt', () => {
  let f!: WorkflowDbFixture;
  let basis!: { tenantId: string; clientId: string };
  let contactId = '';

  beforeAll(async () => {
    f = await workflowDbFixture();
    h.session = {
      user: { ...f.session.user, permissions: ['PORTAL_INBOX_MANAGE', 'PAYROLL_MANAGE'] },
    };
    basis = { tenantId: f.tenantId, clientId: f.clientId };
    await f.owner.staffPermission.createMany({
      data: (['PORTAL_INBOX_MANAGE', 'PAYROLL_MANAGE'] as const).map((permission) => ({
        staffUserId: f.staffId,
        permission,
      })),
    });
    await f.owner.tenantSetting.updateMany({
      where: { tenantId: f.tenantId, key: 'modules' },
      data: { value: { appointments: true, bwa: true, invoices: true, payrollIntake: true } },
    });
    await f.owner.tenantSetting.create({
      data: { tenantId: f.tenantId, key: 'portal.features', value: { clientInbox: true } },
    });
    contactId = (await f.owner.clientContact.findFirstOrThrow({ where: basis })).id;
  });
  afterAll(async () => f?.close());

  const seite = async (Page: unknown, id: string, suche: Record<string, string> = {}) =>
    renderToStaticMarkup(
      await (
        Page as (props: {
          params: Promise<{ id: string }>;
          searchParams: Promise<Record<string, string>>;
        }) => Promise<ReactNode>
      )({ params: Promise.resolve({ id }), searchParams: Promise.resolve(suche) }),
    );
  const ablage = () => `tenants/${f.tenantId}/none/2026/12/${randomUUID()}.bin`;
  /** `zahl` Einträge „Wort 001“ aufwärts: Die Seite zeigt alle bis auf den ältesten. */
  const zeigtNeueste = (
    html: string,
    wort: string,
    zahl: number,
    satz = `Angezeigt werden die ${zahl - 1} neuesten von ${zahl}.`,
  ) => {
    const gezeigt = new Set(html.match(new RegExp(`${wort} \\d{3}`, 'g')) ?? []);
    expect([...gezeigt].sort()).toEqual(
      reihe(zahl)
        .slice(1)
        .map((i) => `${wort} ${nummer(i)}`),
    );
    expect(html).toContain(satz);
  };

  it('Terminanfragen: im Kalender und in der Akte', async () => {
    await f.owner.appointmentRequest.createMany({
      data: reihe(101).map((i) => ({
        ...basis,
        createdByContact: contactId,
        subject: `Anliegen ${nummer(i)}`,
        proposedSlots: [],
        createdAt: minute(i),
      })),
    });
    const kalender = await seite(CalendarPage, f.clientId);
    zeigtNeueste(kalender, 'Anliegen', 101);
    expect(kalender).toContain('Offene Terminanfragen (101)');

    const daten = withTenantContext(
      { tenantId: f.tenantId, actorId: f.staffId, actorType: 'STAFF' },
      (tx) =>
        loadUpcomingBlockTx(tx, f.clientId, { taxNotices: false, appointments: true }, new Date()),
    );
    const akte = renderToStaticMarkup(
      await UpcomingCockpitBlock({
        data: daten.then((data) => ({ ...data, staffList: [], formerStaff: [] })),
        client: { id: f.clientId, name: 'Muster GmbH' },
        showTax: false,
        showAppts: true,
        staffId: f.staffId,
        now: new Date(),
      } as unknown as Parameters<typeof UpcomingCockpitBlock>[0]),
    );
    zeigtNeueste(akte, 'Anliegen', 101);
    expect(akte).toContain('101 Anfragen');
  });

  it('Antworten auf eine Anforderung', async () => {
    const { id } = await f.owner.request.create({
      data: { ...basis, title: 'Belege', description: 'x', createdByStaff: f.staffId },
    });
    await f.owner.requestResponse.createMany({
      data: reihe(201).map((i) => ({
        requestId: id,
        authorType: 'CLIENT_CONTACT' as const,
        authorId: contactId,
        message: `Antwort ${nummer(i)}`,
        createdAt: minute(i),
      })),
    });
    const html = await seite(RequestPage, id);
    zeigtNeueste(html, 'Antwort', 201);
    expect(html).toContain('Konversation (201)');
    expect(html.indexOf('Antwort 002')).toBeLessThan(html.indexOf('Antwort 201'));
  });

  it('Nachrichten eines Vorgangs im Postfach', async () => {
    const { id } = await f.owner.portalInboxThread.create({
      data: {
        ...{ ...basis, subject: 'Rückfrage', createdByContactId: contactId },
        ...{ createdAt: minute(0), lastMessageAt: minute(0) },
      },
    });
    const nachrichten = {
      data: reihe(501).map((i) => ({
        ...basis,
        threadId: id,
        authorType: 'CLIENT_CONTACT' as const,
        authorId: contactId,
        body: `Nachricht ${nummer(i)}`,
        clientMutationId: randomUUID(),
        createdAt: minute(i),
      })),
    };
    await f.owner.$transaction(async (tx) => {
      await tx.$queryRaw`
        SELECT set_config('app.current_tenant_id', ${f.tenantId}, true),
               set_config('app.current_actor_id', ${contactId}, true),
               set_config('app.current_actor_type', 'CLIENT_CONTACT', true)`;
      await tx.portalInboxMessage.createMany(nachrichten);
    });
    const html = await seite(InboxThreadPage, id);
    zeigtNeueste(html, 'Nachricht', 501);
    expect(html.indexOf('Nachricht 002')).toBeLessThan(html.indexOf('Nachricht 501'));
  });

  it('Ressourcenarten: die Auswahl der Protokollseite stammt nicht aus den Einträgen', async () => {
    await withTenantContext(
      { tenantId: f.tenantId, actorId: contactId, actorType: 'CLIENT_CONTACT' },
      (tx) => tx.$queryRaw`
        SELECT count(*)::int FROM generate_series(1, 200) i,
          LATERAL app.audit_record(${f.tenantId}::uuid, 'CLIENT_CONTACT', ${contactId}::uuid,
            'portal.probe', 'erfunden-' || i, NULL, NULL, NULL, NULL, NULL)`,
    );
    const html = await seite(AuditPage, '');
    expect(html).toContain('erfunden-200');
    const [auswahl] = html.match(/<select id="resourceType".*?<\/select>/) ?? [''];
    expect([...auswahl.matchAll(/<option value="([^"]+)"/g)].map(([, art]) => art)).toEqual(
      RESSOURCENARTEN,
    );
  });

  it('BWA-Planungen: in der Übersicht und im Vergleich, die der Kanzlei gehen vor', async () => {
    await f.owner.bwaPeriod.create({
      data: {
        ...basis,
        periodType: 'YEAR',
        periodKey: '2025',
        fromDate: new Date('2025-01-01'),
        toDate: new Date('2025-12-31'),
        source: 'ADDISON',
        importedById: f.staffId,
      },
    });
    // Älter und für ein früheres Jahr als jede Planung des Kontakts.
    await f.owner.bwaPlan.create({
      data: {
        ...basis,
        name: 'Planung der Kanzlei',
        year: 2026,
        createdBy: f.staffId,
        createdByType: 'STAFF',
        updatedAt: new Date('2025-01-01'),
      },
    });
    for (const i of reihe(100)) {
      await f.owner.bwaPlan.create({
        data: {
          ...basis,
          name: `Plan ${nummer(i)}`,
          year: 2027,
          createdBy: contactId,
          createdByType: 'CLIENT_CONTACT',
          updatedAt: minute(i),
          lines: { create: BWA_PLAN_AXES.map((axis) => ({ axis, amount: 1 })) },
        },
      });
    }
    for (const Page of [BwaPage, BwaPlansPage]) {
      const html = await seite(Page, f.clientId);
      const satz = 'Angezeigt werden die 100 neuesten von 101. Planungen der Kanzlei gehen vor.';
      zeigtNeueste(html, 'Plan', 100, satz);
      expect(html.indexOf('Planung der Kanzlei')).toBeGreaterThan(html.indexOf('Plan 002'));
    }
  });

  it('Anlagen eines Lohnvorgangs', async () => {
    const { id: intakeId } = await f.owner.payrollIntake.create({
      data: {
        ...basis,
        employeeLabel: 'Anna Muster',
        schemaSnapshot: PAYROLL_SCHEMA,
        expiresAt: new Date('2099-01-01'),
        createdByStaff: f.staffId,
      },
    });
    await f.owner.payrollEmployeeData.create({ data: { tenantId: f.tenantId, intakeId } });
    await f.owner.payrollAttachment.createMany({
      data: reihe(201).map((i) => ({
        tenantId: f.tenantId,
        intakeId,
        audience: 'EMPLOYER',
        uploadedBy: contactId,
        revision: 0,
        filename: `Anlage ${nummer(i)}`,
        mimeType: 'application/pdf',
        storageBucket: 'general',
        storageKey: ablage(),
        sha256: 'a'.repeat(64),
        sizeBytes: 1n,
        createdAt: minute(i),
      })),
    });
    zeigtNeueste(await seite(PayrollPage, intakeId, { id: intakeId }), 'Anlage', 201);
  });

  it('Mandatsende: ungeprüfte Dokumente werden nicht geladen', async () => {
    const dokument = (title: string, scanStatus: string) =>
      f.owner.document.create({
        data: {
          ...{ ...basis, title, origin: 'PORTAL_UPLOAD', classification: 'GENERAL' },
          mimeType: 'application/pdf',
          versions: {
            create: {
              ...{ versionNo: 1, sizeBytes: 1n, sha256: Buffer.alloc(32), createdById: contactId },
              ...{ storageBucket: 'general', storageKey: ablage(), scanStatus },
              ...(scanStatus === 'CLEAN' && { storageVersionId: 'v1', scanCompletedAt: minute(0) }),
            },
          },
        },
      });
    const geprueft = await dokument('Geprüft', 'CLEAN');
    const ungeprueft = await dokument('Ungeprüft', 'PENDING');
    const geladen: string[] = [];
    const { snapshot } = await withTenantContext(
      { tenantId: f.tenantId, actorId: f.staffId, actorType: 'STAFF' },
      (tx) => {
        const findMany = async (args: Parameters<typeof tx.document.findMany>[0]) => {
          const zeilen = await tx.document.findMany(args);
          geladen.push(...zeilen.map(({ id }) => id));
          return zeilen;
        };
        const beobachtet = Object.create(tx, { document: { value: { findMany } } }) as typeof tx;
        return offboardingSourceTx(beobachtet, f.session, f.clientId);
      },
    );
    expect(geladen).toContain(geprueft.id);
    expect(geladen).not.toContain(ungeprueft.id);
    expect(snapshot.documents.map(({ title }) => title)).toContain('Geprüft');
  });

  it('Rechnungsdateien: kein Upload eines Kontakts unter dem Titel eines Belegs', async () => {
    const { id, number } = await f.owner.invoice.create({
      data: {
        ...{ ...basis, number: '2026-0001', subject: 'Beratung', createdByStaff: f.staffId },
        ...{ issueDate: new Date('2026-08-07'), dueDate: new Date('2026-09-20') },
        ...{ netAmount: 100, vatRate: 19, vatAmount: 19, totalAmount: 119 },
      },
    });
    const beleg = (origin: 'OTHER' | 'PORTAL_UPLOAD', form: string) =>
      f.owner.document.create({
        data: {
          ...{ ...basis, origin, title: `Rechnung ${number} (${form})` },
          ...{ classification: 'GOBD_INVOICE', mimeType: 'application/pdf' },
          versions: {
            create: {
              ...{ versionNo: 1, sizeBytes: 1n, sha256: Buffer.alloc(32), createdById: f.staffId },
              ...{ storageBucket: 'general', storageKey: ablage(), storageVersionId: 'v1' },
              scanStatus: 'PENDING',
            },
          },
        },
      });
    await beleg('OTHER', 'ZUGFeRD');
    await beleg('PORTAL_UPLOAD', 'XRechnung');
    const html = await seite(InvoicePage, id);
    expect(html).toContain(`Rechnung ${number} (ZUGFeRD)`);
    expect(html).not.toContain(`Rechnung ${number} (XRechnung)`);
  });
});
