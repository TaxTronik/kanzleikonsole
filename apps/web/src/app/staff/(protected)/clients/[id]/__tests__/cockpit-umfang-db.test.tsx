// Fachkatalog: REMINDER-TICKET-001, GWG-SELF-ONBOARDING-001, WORKFLOW-LIFECYCLE-001,
// RISK-CONFIDENTIAL-ANALYSIS-001, TCMS-NACHWEIS-001
//
// Umfang der Listen eines Mandats gegen PostgreSQL mit der App-Rolle: Das Cockpit
// zeigt jedes offene Element, nennt eine Auswahl als solche und verlinkt den Rest.
import { randomUUID } from 'node:crypto';
import { withTenantContext, type TenantContext } from '@taxtronik/db';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { WorkflowDbFixture } from '@/server/workflows/__tests__/workflow-db-fixture';

const m = vi.hoisted(() => ({ session: null as unknown }));
vi.mock('server-only', () => ({}));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn(), revalidateTag: vi.fn() }));
vi.mock('next/navigation', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/navigation')>()),
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }),
}));
vi.mock('@/server/auth/staff', () => ({
  staffAuth: async () => m.session,
  fibuAuditorAuth: async () => null,
}));
vi.mock('@/server/auth/staff-page', () => ({ requireStaffPage: async () => m.session }));
vi.mock('@/server/risk/availability', () => ({ isRiskLayerAvailable: async () => true }));
vi.mock('../quick-phone-note', () => ({ QuickPhoneNote: () => null }));

import { GET as ladeWiedervorlagen } from '@/app/api/staff/clients/[id]/reminders/route';
import { berlinTodayUtcMidnight } from '@/lib/fmt';
import { loadReminderDetail } from '@/server/reminders/detail';
import {
  listExtractableDocuments,
  loadArchivedResearchResults,
  loadResearchRequests,
  loadResearchResults,
} from '@/server/risk/queries';
import { nachweisDokumenteTx } from '@/server/tcms/durchfuehrung/verweis';
import { workflowDbFixture } from '@/server/workflows/__tests__/workflow-db-fixture';
import { startClientCockpitBlocks } from '../_data';
import {
  BindersCockpitBlock,
  HandoversCockpitBlock,
  PhoneNotesCockpitBlock,
  RemindersCockpitBlock,
  UpcomingCockpitBlock,
} from '../cockpit-blocks';
import { loadGwgPageData } from '../gwg/gwg-page-data';
import SubsumtionListPage from '../subsumtion/page';
import ClientWorkflowsPage from '../workflows/page';

const enabled = process.env['DB_TESTS'] === '1';
if (!enabled && process.env['CI'] === 'true') {
  throw new Error('DB_TESTS=1 fehlt: in CI wird keine DB-Suite übersprungen.');
}

const TAG = 24 * 60 * 60 * 1000;
const nummer = (i: number) => String(i + 1).padStart(3, '0');
const minute = (i: number) => new Date(Date.UTC(2026, 0, 1, 0, i));
const reihe = (anzahl: number) => Array.from({ length: anzahl }, (_, i) => i);
const namen = (html: string, wort: string) => [
  ...new Set(html.match(new RegExp(`${wort} \\d{3}`, 'g')) ?? []),
];

(enabled ? describe : describe.skip)('Umfang der Listen eines Mandats', () => {
  let f!: WorkflowDbFixture;
  let basis!: { tenantId: string; clientId: string };
  let ctx!: TenantContext;
  const modules = {
    taxNotices: true,
    appointments: true,
    reminders: true,
    phoneNotes: true,
    binders: true,
    handovers: true,
    workflows: true,
    risk: true,
  };

  beforeAll(async () => {
    f = await workflowDbFixture();
    m.session = f.session;
    basis = { tenantId: f.tenantId, clientId: f.clientId };
    ctx = { tenantId: f.tenantId, actorId: f.staffId, actorType: 'STAFF' };
    await f.owner.tenantSetting.updateMany({
      where: { tenantId: f.tenantId, key: 'modules' },
      data: { value: modules },
    });
  });
  afterAll(async () => f?.close());

  const cockpit = async () => {
    const loads = startClientCockpitBlocks(ctx, f.session, f.clientId, modules);
    const html = renderToStaticMarkup(
      <>
        {await UpcomingCockpitBlock({
          data: loads.upcoming,
          client: { id: f.clientId, name: 'Max Beispiel GmbH' },
          showTax: true,
          showAppts: true,
          staffId: f.staffId,
          now: new Date(),
        })}
        {await RemindersCockpitBlock({
          data: loads.reminders,
          clientId: f.clientId,
          staffId: f.staffId,
          isAdmin: true,
        })}
        {await PhoneNotesCockpitBlock({
          data: loads.phoneNotes,
          clientId: f.clientId,
          contacts: [],
          staffId: f.staffId,
        })}
        {await BindersCockpitBlock({ data: loads.binders, clientId: f.clientId })}
        {await HandoversCockpitBlock({ data: loads.handovers, clientId: f.clientId })}
      </>,
    );
    await Promise.all(Object.values(loads));
    return html;
  };
  const tag = (n: number) => new Date(berlinTodayUtcMidnight().getTime() + n * TAG);

  it('Pendelordner und Anlieferungen vollständig: Es gibt keine zweite Liste', async () => {
    const stueck = (wort: string) =>
      reihe(51).map((i) => ({
        ...basis,
        label: `${wort} ${nummer(i)}`,
        createdByStaff: f.staffId,
        createdAt: minute(i),
      }));
    await f.owner.pendingBinder.createMany({ data: stueck('Ordner') });
    await f.owner.clientHandover.createMany({ data: stueck('Karton') });
    const html = await cockpit();
    expect(namen(html, 'Ordner')).toHaveLength(51);
    expect(namen(html, 'Karton')).toHaveLength(51);
  });

  it('jede offene Terminanfrage; weitere Termine mit Verweis', async () => {
    await f.owner.appointmentRequest.createMany({
      data: reihe(11).map((i) => ({
        ...basis,
        subject: `Anliegen ${nummer(i)}`,
        proposedSlots: [],
        createdAt: minute(i),
      })),
    });
    const termine = (von: number, bis: number) =>
      f.owner.appointment.createMany({
        data: reihe(bis)
          .slice(von)
          .map((i) => ({
            ...basis,
            title: `Gespräch ${nummer(i)}`,
            ownerStaffId: f.staffId,
            createdByStaff: f.staffId,
            startsAt: new Date(Date.UTC(2099, 0, 1 + i, 9)),
            endsAt: new Date(Date.UTC(2099, 0, 1 + i, 10)),
          })),
      });
    const fristen = (von: number, bis: number) =>
      f.owner.taxDeadline.createMany({
        data: reihe(bis)
          .slice(von)
          .map((i) => ({
            ...basis,
            kind: 'USTA_MONATLICH' as const,
            period: `Periode ${nummer(i)}`,
            dueDate: tag(i + 1),
          })),
      });
    await termine(0, 5);
    await fristen(0, 12);
    const alle = await cockpit();
    expect(namen(alle, 'Anliegen')).toHaveLength(11);
    expect(alle).toContain('11 Anfragen');
    expect(alle).not.toMatch(/Weitere (Steuertermine|Termine)/);

    await termine(5, 6);
    await fristen(12, 13);
    const auswahl = await cockpit();
    expect(namen(auswahl, 'Gespräch')).toHaveLength(5);
    expect(namen(auswahl, 'Periode')).toHaveLength(12);
    expect(auswahl).toMatch(/href="\/staff\/calendar"[^>]*>Weitere Termine/);
    expect(auswahl).toMatch(
      /href="\/staff\/tax-deadlines\?view=list&amp;q=Max%20Beispiel%20GmbH"[^>]*>Weitere Steuertermine/,
    );
  });

  it('jede offene Wiedervorlage, auch beim Nachladen; Erledigtes als Auswahl', async () => {
    const wiedervorlagen = (anzahl: number, erledigt: boolean) =>
      f.owner.clientReminder.createMany({
        data: reihe(anzahl).map((i) => ({
          ...basis,
          subject: `${erledigt ? 'Fertig' : 'Aufgabe'} ${nummer(i)}`,
          dueDate: new Date('2027-01-15'),
          createdByStaff: f.staffId,
          ...(erledigt ? { doneAt: minute(i), doneByStaff: f.staffId } : {}),
        })),
      });
    await wiedervorlagen(51, false);
    await wiedervorlagen(51, true);
    const html = await cockpit();
    expect(html).toContain('Wiedervorlagen (51)');
    expect(namen(html, 'Aufgabe')).toHaveLength(51);
    expect(html).toContain('Die 50 zuletzt erledigten');

    const antwort = await ladeWiedervorlagen(new Request('https://fixture.test/'), {
      params: Promise.resolve({ id: f.clientId }),
    });
    const { items } = (await antwort.json()) as { items: Array<{ subject: string }> };
    expect(items.filter((item) => item.subject.startsWith('Aufgabe'))).toHaveLength(51);
    expect(items).toHaveLength(101);
  });

  it('jeder offene Telefonzettel; Erledigtes als Auswahl mit Verweis', async () => {
    const zettel = (anzahl: number, erledigt: boolean) =>
      f.owner.phoneNote.createMany({
        data: reihe(anzahl).map((i) => ({
          ...basis,
          callerName: 'Erika Beispiel',
          subject: `${erledigt ? 'Erledigt' : 'Anruf'} ${nummer(i)}`,
          body: 'x',
          takenByStaff: f.staffId,
          createdAt: minute(i),
          ...(erledigt ? { doneAt: minute(i), doneByStaff: f.staffId } : {}),
        })),
      });
    await zettel(21, false);
    await zettel(20, true);
    // Der Verweis führt zu den Zetteln dieses Mandats, nicht zu denen der Kanzlei.
    expect(await cockpit()).toContain(`href="/staff/phone-notes?clientId=${f.clientId}"`);
    await zettel(1, true);
    const html = await cockpit();
    expect(namen(html, 'Anruf')).toHaveLength(21);
    expect(html).toContain('Die 20 zuletzt erledigten');
  });

  it('GwG: aktive Einladung auch hinter zehn jüngeren, Prüfverlauf vollständig', async () => {
    await f.owner.gwgOnboardingInvite.createMany({
      data: reihe(11).map((i) => ({
        ...basis,
        inviteEmail: 'max@example.test',
        inviteName: `Einladung ${nummer(i)}`,
        tokenHash: randomUUID(),
        expiresAt: new Date('2099-01-01'),
        ...(i === 0 ? { boundClientRevision: 'a'.repeat(64) } : { status: 'EXPIRED' as const }),
        createdByStaff: f.staffId,
        createdAt: minute(i),
      })),
    });
    const daten = await loadGwgPageData({
      tenantId: f.tenantId,
      clientId: f.clientId,
      staffId: f.staffId,
    });
    expect(daten!.invites).toHaveLength(11);
    expect(daten!.invites.filter((invite) => invite.status === 'PENDING')).toHaveLength(1);
  });

  it('Workflows: Archiv mit voller Zahl, seitenweise', async () => {
    await f.owner.workflowInstance.createMany({
      data: reihe(26).map((i) => ({
        ...basis,
        name: `Vorgang ${nummer(i)}`,
        startedByStaff: f.staffId,
        status: 'COMPLETED' as const,
        startedAt: minute(i),
        completedAt: minute(i + 1),
      })),
    });
    const seite = async (suche: Record<string, string>) =>
      renderToStaticMarkup(
        await ClientWorkflowsPage({
          params: Promise.resolve({ id: f.clientId }),
          searchParams: Promise.resolve(suche),
        }),
      );
    /** Folgt einem Link der Seitennavigation wie ein Klick. */
    const folge = async (html: string, richtung: 'Weiter' | 'Zurück') => {
      const nav = html.slice(html.indexOf('<nav'));
      const link = new RegExp(`href="([^"]+)"[^>]*>(?:<svg(?:(?!</a>).)*)?${richtung}`).exec(nav);
      const ziel = new URL(link![1]!.replaceAll('&amp;', '&'), 'https://fixture.test');
      expect(ziel.pathname).toBe(`/staff/clients/${f.clientId}/workflows`);
      return seite(Object.fromEntries(ziel.searchParams));
    };
    const erste = await seite({});
    expect(erste).toContain('26 abgeschlossene');
    expect(erste).not.toMatch(/<details[^>]* open/);
    expect(await seite({ filter: 'mine' })).toMatch(/workflows\?filter=mine&amp;/);

    const zweite = await folge(erste, 'Weiter');
    expect(zweite).toMatch(/<details[^>]* open/);
    expect(new Set([...namen(erste, 'Vorgang'), ...namen(zweite, 'Vorgang')]).size).toBe(26);
    // Auch zurück auf der ersten Archivseite bleibt das Archiv aufgeklappt.
    const wieder = await folge(zweite, 'Zurück');
    expect(namen(wieder, 'Vorgang')).toEqual(namen(erste, 'Vorgang'));
    expect(wieder).toMatch(/<details[^>]* open/);
  });

  it('Ticketverlauf: jedes Folgeticket', async () => {
    const ticket = (subject: string, predecessorId?: string) =>
      f.owner.clientReminder.create({
        data: {
          ...basis,
          subject,
          predecessorId,
          dueDate: new Date('2027-01-15'),
          createdByStaff: f.staffId,
        },
      });
    const { id } = await ticket('Ausgang');
    for (const i of reihe(21)) await ticket(`Folge ${nummer(i)}`, id);
    const detail = await loadReminderDetail(ctx, f.session, id);
    expect(detail!.folgestufen).toHaveLength(21);
  });

  it('Subsumtion: alle Analysen, Quelldokumente, Aufträge und Ergebnisse', async () => {
    await f.owner.riskAnalysis.createMany({
      data: reihe(101).map((i) => ({
        ...basis,
        sourceText: 'Sachverhalt',
        title: `Analyse ${nummer(i)}`,
        textHash: 'x',
        katalogVersion: 'test',
        engineVersion: 'test',
        createdById: f.staffId,
        createdAt: minute(i),
      })),
    });
    const liste = renderToStaticMarkup(
      await SubsumtionListPage({ params: Promise.resolve({ id: f.clientId }) }),
    );
    expect(namen(liste, 'Analyse')).toHaveLength(101);

    const analyse = await f.owner.riskAnalysis.findFirstOrThrow({ where: basis });
    const auftraege = await f.owner.riskResearchRequest.createManyAndReturn({
      data: reihe(101).map((i) => ({
        tenantId: f.tenantId,
        analysisId: analyse.id,
        title: `Auftrag ${nummer(i)}`,
        anonymizedPayload: {},
        mapping: {},
        createdById: f.staffId,
      })),
      select: { id: true },
    });
    const ergebnisse = (archivedAt: Date | null) =>
      reihe(101).map((i) => ({
        tenantId: f.tenantId,
        researchRequestId: auftraege[0]!.id,
        body: 'Ergebnis',
        archivedAt,
        receivedAt: minute(i),
      }));
    await f.owner.riskResearchResult.createMany({
      data: [...ergebnisse(null), ...ergebnisse(new Date())],
    });
    expect(await loadResearchRequests(ctx, analyse.id)).toHaveLength(101);
    expect(await loadResearchResults(ctx, analyse.id)).toHaveLength(101);
    expect(await loadArchivedResearchResults(ctx, analyse.id)).toHaveLength(101);
  });

  it('Dokumentauswahl für Subsumtion und Durchführungsnachweis: jedes wählbare Dokument', async () => {
    const dokumente = await f.owner.document.createManyAndReturn({
      data: reihe(201).map((i) => ({
        ...basis,
        title: `Beleg ${nummer(i)}`,
        classification: 'GENERAL' as const,
        mimeType: 'application/pdf',
        createdAt: minute(i),
      })),
      select: { id: true },
    });
    await f.owner.documentVersion.createMany({
      data: dokumente.map(({ id }) => ({
        documentId: id,
        versionNo: 1,
        storageBucket: 'test',
        storageKey: id,
        sha256: Buffer.alloc(32, 1),
        sizeBytes: 1n,
        scanStatus: 'CLEAN',
        scanCompletedAt: new Date(),
        createdById: f.staffId,
      })),
    });
    expect(await listExtractableDocuments(ctx, f.clientId)).toHaveLength(201);
    const wahl = await withTenantContext(ctx, (tx) =>
      nachweisDokumenteTx(tx, { tenantId: f.tenantId, mandantId: f.clientId }),
    );
    expect(wahl).toHaveLength(201);
  });
});
