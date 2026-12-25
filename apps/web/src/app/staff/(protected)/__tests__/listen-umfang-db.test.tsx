// Fachkatalog: GWG-SCREENING-001, STBVV-CALCULATION-001, DSGVO-CONSENT-SNAPSHOT-001,
// DSGVO-REQUEST-DEADLINE-001, POA-LIFECYCLE-001, TAX-MASTER-DATA-001,
// VDB-PREPARATION-001, MANDATE-STRUCTURE-001, CLIENT-OFFBOARDING-001,
// WORKFLOW-DEPENDENCY-001, REMINDER-TICKET-001, TCMS-SAMPLE-PROOF-001
//
// Umfang der Listen im Personalbereich gegen PostgreSQL mit der App-Rolle: Jede Liste
// nennt ihre Gesamtzahl, Offenes steht vor Erledigtem, Älteres bleibt über die
// Seitennavigation erreichbar. Ersetzt sind Sitzung und Browserteile.
import { randomUUID } from 'node:crypto';
import type { ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { WorkflowDbFixture } from '@/server/workflows/__tests__/workflow-db-fixture';

const h = vi.hoisted(() => ({ session: null as unknown }));
vi.mock('server-only', () => ({}));
vi.mock('@/server/auth/staff', () => ({ staffAuth: async () => h.session }));
vi.mock('@/server/auth/portal', () => ({ portalAuth: async () => null }));
vi.mock('@/server/auth/staff-page', () => ({ requireStaffPage: async () => h.session }));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn(), revalidateTag: vi.fn() }));
vi.mock('next/navigation', async (original) => ({
  ...(await original<typeof import('next/navigation')>()),
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }),
}));
// Eigene Serverkomponenten: renderToStaticMarkup wartet nicht auf sie.
vi.mock('../mandate-expansion/common', async (original) => ({
  ...(await original<typeof import('../mandate-expansion/common')>()),
  ExpansionNavigation: () => null,
}));
vi.mock('@taxtronik/risk-layer', async (original) => ({
  ...(await original<typeof import('@taxtronik/risk-layer')>()),
  isRiskLayerConfigured: () => true,
}));
vi.mock('@/components/mandate-expansion/gwg-structure-panel', () => ({
  GwgStructurePanel: () => null,
}));
vi.mock('../stbvv/calculator-form', () => ({
  FeeCalculatorForm: ({ template }: { template?: { title: string } }) =>
    template ? <p>Vorlage: {template.title}</p> : null,
  FeeDraftForm: () => null,
}));

import { withTenantContext, type TenantContext } from '@taxtronik/db';
import { DEFAULT_BOOLEAN_TENANT_MODULES } from '@taxtronik/db/tenant-modules';
import { anwendungAbgewiesen } from '@taxtronik/db/testing/db-fehler';
import { berlinTodayUtcMidnight, berlinYmd } from '@/lib/fmt';
import { evidenceService } from '@/server/container';
import { loadGwgStructureHistoryTx } from '@/server/mandate-expansion/gwg-structure';
import { saveStructureTx } from '@/server/mandate-expansion/service';
import { zieheLosStichprobe } from '@/server/risk';
import { workflowDbFixture } from '@/server/workflows/__tests__/workflow-db-fixture';
import AbsencesPage from '../absences/page';
import DsgvoPage from '../admin/dsgvo/page';
import QuantenlosPage from '../admin/quantenlos/page';
import CalendarPage from '../calendar/page';
import ChangeRequestsPage from '../clients/[id]/change-requests/page';
import PrivacyPage from '../clients/[id]/privacy/page';
import ScreeningPage from '../clients/[id]/screening/page';
import StbvvPage from '../clients/[id]/stbvv/page';
import type { RenderCtx } from '../dashboard/widgets/_shared';
import { CalendarWidget } from '../dashboard/widgets/calendar';
import {
  PhoneNotesWidget,
  TaxDeadlines,
  UnreviewedNotices,
  UpcomingRequests,
} from '../dashboard/widgets/list-widgets';
import { Bookmarks, MyReminders, PersonalNotes } from '../dashboard/widgets/personal';
import KnowledgePage from '../knowledge/page';
import DependenciesPage from '../mandate-expansion/dependencies/page';
import OffboardingPage from '../mandate-expansion/offboarding/page';
import StructurePage from '../mandate-expansion/structure/page';
import VdbPage from '../mandate-expansion/vdb/page';
import PhoneNotesPage from '../phone-notes/page';
import PoaPage from '../poa/page';

const enabled = process.env['DB_TESTS'] === '1';
if (!enabled && process.env['CI'] === 'true') {
  throw new Error('DB_TESTS=1 fehlt: in CI wird keine DB-Suite übersprungen.');
}

type Suche = Record<string, string | undefined>;
type Seite = (props: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Suche>;
}) => Promise<ReactNode>;

const TAG = 24 * 60 * 60 * 1000;
const nummer = (i: number) => String(i + 1).padStart(3, '0');
const minute = (i: number) => new Date(Date.UTC(2026, 0, 1, 0, i));
const reihe = (anzahl: number) => Array.from({ length: anzahl }, (_, i) => i);
/** Bezeichnungen „Wort 001“ in Reihenfolge ihres Erscheinens, je einmal. */
const namen = (html: string, wort: string) => [
  ...new Set(html.match(new RegExp(`${wort} \\d{3}`, 'g')) ?? []),
];

(enabled ? describe : describe.skip)('Umfang der Listen im Personalbereich', () => {
  let f!: WorkflowDbFixture;
  let basis!: { tenantId: string; clientId: string };
  let contactId = '';
  let ctx!: TenantContext;

  beforeAll(async () => {
    f = await workflowDbFixture();
    h.session = f.session;
    basis = { tenantId: f.tenantId, clientId: f.clientId };
    ctx = { tenantId: f.tenantId, actorId: f.staffId, actorType: 'STAFF' };
    await f.owner.client.create({
      data: { tenantId: f.tenantId, kind: 'NATPERS', name: 'Zweitmandat Beispiel' },
    });
    await f.owner.tenantSetting.updateMany({
      where: { tenantId: f.tenantId, key: 'modules' },
      data: {
        value: {
          sanctionsScreening: true,
          feeCalculator: true,
          knowledge: true,
          phoneNotes: true,
          poa: true,
          officeCalendar: true,
          appointments: true,
          taxNotices: true,
          reminders: true,
          mandateStructure: true,
          mandateOffboarding: true,
          vdbPreparation: true,
          workflowDependencies: true,
          risk: true,
        },
      },
    });
    contactId = (await f.owner.clientContact.findFirstOrThrow({ where: basis })).id;
  });
  afterAll(async () => f?.close());

  const zeige = async (Page: unknown, suche: Suche = {}) =>
    renderToStaticMarkup(
      await (Page as Seite)({
        params: Promise.resolve({ id: f.clientId }),
        searchParams: Promise.resolve(suche),
      }),
    );
  /** Alle Seiten einer Liste; jede Bezeichnung darf nur auf einer Seite stehen. */
  const blaettern = async (Page: unknown, wort: string, seiten: number, suche: Suche = {}) => {
    const alle: string[] = [];
    for (const page of reihe(seiten)) {
      alle.push(...namen(await zeige(Page, { ...suche, page: String(page + 1) }), wort));
    }
    expect(new Set(alle).size).toBe(alle.length);
    return alle;
  };

  it('Abwesenheiten: alle offenen Anträge, exakte Vertretungszahl, eigene Listen geblättert', async () => {
    const tag = (n: number) => new Date(berlinTodayUtcMidnight().getTime() + n * TAG);
    await f.owner.vacationRequest.createMany({
      data: [
        // Der eigene älteste Antrag ist noch offen, dazu 31 offene einer anderen Person.
        ...reihe(31).map((i) => ({
          tenantId: f.tenantId,
          staffId: f.staffId,
          startDate: tag(i - 400),
          endDate: tag(i - 400),
          workdays: 1,
          status: i === 0 ? ('PENDING' as const) : ('REJECTED' as const),
          decisionNote: `Vermerk ${nummer(i)}`,
        })),
        ...reihe(31).map((i) => ({
          tenantId: f.tenantId,
          staffId: f.kollegeId,
          startDate: tag(i + 30),
          endDate: tag(i + 30),
          workdays: 1,
          reason: `Reise ${nummer(i)}`,
        })),
        {
          tenantId: f.tenantId,
          staffId: f.kollegeId,
          startDate: tag(0),
          endDate: tag(0),
          workdays: 1,
          status: 'APPROVED' as const,
        },
      ],
    });
    await f.owner.absence.createMany({
      data: [
        ...reihe(31).map((i) => ({
          tenantId: f.tenantId,
          staffId: f.staffId,
          startDate: tag(i - 400),
          endDate: i === 0 ? null : tag(i - 400),
          notes: `Eigene ${nummer(i)}`,
        })),
        ...reihe(31).map((i) => ({
          tenantId: f.tenantId,
          staffId: f.kollegeId,
          startDate: tag(-40 + i),
          endDate: tag(0),
          notes: `Team ${nummer(i)}`,
        })),
      ],
    });
    await f.owner.clientResponsibility.create({ data: { ...basis, staffId: f.kollegeId } });
    await f.owner.request.createMany({
      data: reihe(201).map((i) => ({
        ...basis,
        title: `Beleg ${nummer(i)}`,
        description: 'x',
        createdByStaff: f.staffId,
      })),
    });

    const erste = await zeige(AbsencesPage);
    expect(erste).toContain('32 Urlaubsanträge zur Entscheidung');
    expect(namen(erste, 'Reise')).toHaveLength(31);
    expect(namen(erste, 'Team')).toHaveLength(31);
    expect(erste).toContain('201 offen');
    // Die Vertretung erreicht jede offene Anforderung, die übrigen aufklappbar.
    expect(erste).toContain('193 weitere');
    expect(namen(erste, 'Beleg')).toHaveLength(201);
    // Eigenes: Offenes zuerst, je Liste eine eigene Seitenzahl.
    expect(erste).toContain('Zurückziehen');
    expect(namen(erste, 'Eigene')[0]).toBe('Eigene 001');
    expect(erste).toContain('href="/staff/absences?antraege=2"');
    expect(erste).toContain('href="/staff/absences?meldungen=2"');
    const zweite = await zeige(AbsencesPage, { antraege: '2', meldungen: '2' });
    expect(new Set([...namen(erste, 'Vermerk'), ...namen(zweite, 'Vermerk')]).size).toBe(31);
    expect(new Set([...namen(erste, 'Eigene'), ...namen(zweite, 'Eigene')]).size).toBe(31);
  });

  it('DSGVO-Anfragen: über alle Seiten', async () => {
    await f.owner.dsgvoRequest.createMany({
      data: reihe(201).map((i) => ({
        tenantId: f.tenantId,
        type: 'ACCESS' as const,
        subjectType: 'EXTERNAL' as const,
        subjectEmail: 'max@example.test',
        subjectName: `Person ${nummer(i)}`,
        description: 'x',
        receivedAt: new Date('2026-12-01'),
        dueDate: new Date(Date.UTC(2027, 0, 1 + i)),
        createdByStaff: f.staffId,
        createdAt: minute(i),
      })),
    });
    expect(await zeige(DsgvoPage)).toContain('1–50 von 201');
    expect(await blaettern(DsgvoPage, 'Person', 5)).toHaveLength(201);
  });

  it('Stammdaten-Änderungen: alter offener Antrag vor 50 jüngeren entschiedenen', async () => {
    await f.owner.clientMasterChangeRequest.createMany({
      data: reihe(51).map((i) => ({
        ...basis,
        contactId,
        fields: { city: 'Musterstadt' },
        note: `Bitte ${nummer(i)}`,
        createdAt: minute(i),
        ...(i === 0
          ? {}
          : { status: 'REJECTED' as const, decidedBy: f.staffId, decidedAt: minute(i) }),
      })),
    });
    const alle = await blaettern(ChangeRequestsPage, 'Bitte', 3);
    expect(alle.slice(0, 2)).toEqual(['Bitte 001', 'Bitte 051']);
    expect(alle).toHaveLength(51);
  });

  it('Einwilligungen: Historie vollständig, aktueller Stand auf jeder Seite', async () => {
    await f.owner.clientConsent.createMany({
      data: reihe(26).map((i) => ({
        ...basis,
        noticeVersion: 1,
        noticeSnapshot: 'Hinweis',
        consents: {},
        source: 'STAFF',
        signedByName: `Zeichnung ${nummer(i)}`,
        createdAt: minute(i),
      })),
    });
    const erste = await zeige(PrivacyPage);
    expect(erste).toContain('1–25 von 26');
    const zweite = await zeige(PrivacyPage, { page: '2' });
    expect(zweite).toContain('durch Zeichnung 026');
    expect(namen(zweite.split('Historie</h2>')[1]!, 'Zeichnung')).toEqual(['Zeichnung 001']);
  });

  it('Screening: jeder unveränderliche Prüflauf erreichbar', async () => {
    await f.owner.screeningRun.createMany({
      data: reihe(51).map((i) => ({
        ...basis,
        kind: 'PEP',
        subject: { name: `Lauf ${nummer(i)}` },
        result: {},
        createdBy: f.staffId,
        createdAt: minute(i),
      })),
    });
    const erste = await zeige(ScreeningPage);
    expect(erste).toContain('Unveränderliche Prüfläufe (51)');
    expect(await blaettern(ScreeningPage, 'Lauf', 3)).toHaveLength(51);
  });

  it('Gebührenkalkulationen: auch die älteste erreichbar und kopierbar', async () => {
    const quotes = reihe(51).map((i) => ({
      ...basis,
      id: randomUUID(),
      title: `Kalkulation ${nummer(i)}`,
      lawVersion: 'Test',
      inputs: {},
      result: { grossCents: 100 },
      createdBy: f.staffId,
      createdAt: minute(i),
    }));
    await f.owner.stbvvQuote.createMany({ data: quotes });
    expect(await blaettern(StbvvPage, 'Kalkulation', 3)).toHaveLength(51);
    expect(await zeige(StbvvPage, { kopie: quotes[0]!.id })).toContain('Vorlage: Kalkulation 001');
    expect(await zeige(StbvvPage, { kopie: 'keine-id' })).not.toContain('Vorlage:');
  });

  it('Telefonzettel: Zahlen aus dem Bestand, ältere Zettel erreichbar', async () => {
    await f.owner.phoneNote.createMany({
      data: reihe(130).map((i) => ({
        ...basis,
        callerName: 'Erika Beispiel',
        subject: `Zettel ${nummer(i)}`,
        body: 'x',
        takenByStaff: f.staffId,
        createdAt: minute(i),
        ...(i < 120 ? {} : { doneAt: minute(i), doneByStaff: f.staffId, readAt: minute(i) }),
        ...(i < 110 ? {} : { readAt: minute(i) }),
      })),
    });
    const erste = await zeige(PhoneNotesPage);
    expect(erste).toContain('120 offen');
    expect(erste).toContain('110 ungelesen');
    expect(await blaettern(PhoneNotesPage, 'Zettel', 3)).toHaveLength(130);

    // Je Mandat: nur dessen Zettel und Zahlen, auch beim Blättern; der Weg aus der Akte.
    const zweites = await f.owner.client.findFirstOrThrow({
      where: { tenantId: f.tenantId, name: 'Zweitmandat Beispiel' },
    });
    await f.owner.phoneNote.createMany({
      data: reihe(51).map((i) => ({
        tenantId: f.tenantId,
        clientId: zweites.id,
        callerName: 'Max Muster',
        subject: `Notiz ${nummer(i)}`,
        body: 'x',
        takenByStaff: f.staffId,
        createdAt: minute(i),
        ...(i === 0 ? {} : { doneAt: minute(i), doneByStaff: f.staffId, readAt: minute(i) }),
      })),
    });
    const nurZweites = { clientId: zweites.id };
    const jeMandat = await zeige(PhoneNotesPage, nurZweites);
    expect(jeMandat).toContain(`name="clientId" value="${zweites.id}"`);
    expect(jeMandat).toContain('Zweitmandat Beispiel');
    expect(jeMandat).toContain('1 offen');
    expect(jeMandat).toContain('1–50 von 51');
    expect(jeMandat).toContain(`href="/staff/phone-notes?clientId=${zweites.id}&amp;page=2"`);
    expect(namen(jeMandat, 'Zettel')).toEqual([]);
    expect(await blaettern(PhoneNotesPage, 'Notiz', 2, nurZweites)).toHaveLength(51);
    // Eine unbekannte oder gesperrte Kennung liefert keine Auskunft.
    await anwendungAbgewiesen(zeige(PhoneNotesPage, { clientId: randomUUID() }), {
      meldung: /404/,
    });
    await anwendungAbgewiesen(zeige(PhoneNotesPage, { clientId: 'keine-kennung' }), {
      meldung: /404/,
    });
    await f.owner.client.update({ where: { id: zweites.id }, data: { vertraulich: true } });
    const admin = h.session;
    h.session = {
      user: { tenantId: f.tenantId, staffId: f.kollegeId, roles: ['EMPLOYEE'], permissions: [] },
    };
    await anwendungAbgewiesen(zeige(PhoneNotesPage, nurZweites), { meldung: /404/ });
    h.session = admin;
    await f.owner.client.update({ where: { id: zweites.id }, data: { vertraulich: false } });
  });

  it('Vollmachten: Übersicht über alle Seiten, je Mandat vollständig', async () => {
    await f.owner.powerOfAttorney.createMany({
      data: reihe(201).map((i) => ({
        ...basis,
        signerEmail: 'max@example.test',
        signerName: 'Max Beispiel',
        subject: `Vollmacht ${nummer(i)}`,
        scope: 'x',
        validFrom: new Date('2026-01-01'),
        createdByStaff: f.staffId,
        createdAt: minute(i),
      })),
    });
    expect(await zeige(PoaPage)).toContain('1–50 von 201');
    expect(await blaettern(PoaPage, 'Vollmacht', 5)).toHaveLength(201);
    const jeMandat = await blaettern(PoaPage, 'Vollmacht', 5, { clientId: f.clientId });
    expect(jeMandat).toHaveLength(201);
  });

  it('Wissensdatenbank: Artikel und Suchtreffer mit Gesamtzahl', async () => {
    await f.owner.kbArticle.createMany({
      data: reihe(51).map((i) => ({
        tenantId: f.tenantId,
        title: `Anleitung ${nummer(i)}`,
        slug: `anleitung-${nummer(i)}`,
        body: 'Reisekostenabrechnung',
        authorId: f.staffId,
        published: i > 0,
      })),
    });
    expect(await zeige(KnowledgePage)).not.toContain('Seitennavigation');
    await f.owner.kbArticle.updateMany({
      where: { tenantId: f.tenantId },
      data: { published: true },
    });
    expect(await blaettern(KnowledgePage, 'Anleitung', 2)).toHaveLength(51);
    const treffer = await zeige(KnowledgePage, { q: 'Reisekostenabrechnung' });
    expect(treffer).toContain('51 Treffer');
    expect(treffer).toContain('href="/staff/knowledge?q=Reisekostenabrechnung&amp;page=2"');
    expect(
      await blaettern(KnowledgePage, 'Anleitung', 2, { q: 'Reisekostenabrechnung' }),
    ).toHaveLength(51);
  });

  it('Quantenlos: jede Ziehung samt Nachschau und Nachweisprüfung erreichbar', async () => {
    const heute = berlinYmd(new Date());
    await withTenantContext(ctx, (tx) =>
      evidenceService.record(tx, {
        tenantId: f.tenantId,
        actorType: 'STAFF',
        actorId: f.staffId,
        action: 'client.update.administrative',
        resourceType: 'client',
        resourceId: f.clientId,
      }),
    );
    for (const i of reihe(11)) {
      await zieheLosStichprobe(
        ctx,
        { zeitraum: { von: heute, bis: heute }, k: 1, backend: 'csprng', rahmenTyp: 'audit' },
        {
          losZiehen: async ({ rahmen }) => ({
            ok: true,
            status: 'fertig',
            nachweis: {
              protokoll_version: 1,
              gezogen_am: new Date().toISOString(),
              rahmen: { commitment: `Ziehung ${nummer(i)}`, n: rahmen.length },
              k: 1,
              stichprobe: [rahmen[0]!],
              entropie: { quelle_klasse: 'csprng', backend: 'csprng' },
              ableitung: { extraktor: 'sha256-vn', drbg: 'hmac-drbg-sha256' },
            },
          }),
        },
      );
    }
    const erste = await zeige(QuantenlosPage);
    expect(namen(erste, 'Ziehung')).toHaveLength(10);
    expect(namen(erste, 'Ziehung')[0]).toBe('Ziehung 011');
    expect(erste).toContain('1–10 von 11');
    expect(await blaettern(QuantenlosPage, 'Ziehung', 2)).toHaveLength(11);
    const zweite = await zeige(QuantenlosPage, { page: '2' });
    expect(zweite).toContain('Nachweis prüfen');
  });

  it('Kalender: jede Entscheidung und jede Terminmail der letzten Tage', async () => {
    const vor = (minuten: number) => new Date(Date.now() - minuten * 60_000);
    await f.owner.appointmentRequest.createMany({
      data: reihe(21).map((i) => ({
        ...basis,
        subject: `Anliegen ${nummer(i)}`,
        proposedSlots: [],
        status: 'REJECTED' as const,
        decidedAt: vor(i),
        decidedByStaff: f.staffId,
      })),
    });
    const termine = await f.owner.appointment.createManyAndReturn({
      data: reihe(21).map((i) => ({
        ...basis,
        title: `Gespräch ${nummer(i)}`,
        ownerStaffId: f.staffId,
        createdByStaff: f.staffId,
        startsAt: new Date(Date.UTC(2099, 0, 1 + i, 9)),
        endsAt: new Date(Date.UTC(2099, 0, 1 + i, 10)),
      })),
      select: { id: true },
    });
    await f.owner.mailOutbox.createMany({
      data: termine.map(({ id }, i) => ({
        ...basis,
        kind: 'CLIENT_CONTACTS' as const,
        purpose: 'appointment-changed',
        resourceType: 'appointment',
        resourceId: id,
        staffHref: '/staff/calendar',
        payload: { templateSlug: 'appointment-changed' },
        nextAttemptAt: new Date('2099-01-01'),
        createdAt: vor(i),
      })),
    });
    const html = await zeige(CalendarPage);
    expect(namen(html, 'Anliegen')).toHaveLength(21);
    expect(namen(html, 'Gespräch')).toHaveLength(21);
  });

  it('Mandatsorganisation: Vollmachten der VDB-Seite geblättert, alle Nachweise und Fassungen', async () => {
    // Die 201 Vollmachten des Falls „Vollmachten“ sind schon angelegt.
    const vollmachten = await f.owner.powerOfAttorney.count({ where: basis });
    expect(vollmachten).toBe(201);
    const { id: documentId } = await f.owner.document.create({
      data: { ...basis, title: 'Meldebeleg', classification: 'GENERAL', mimeType: 'text/plain' },
      select: { id: true },
    });
    await f.owner.documentVersion.createMany({
      data: reihe(301).map((i) => ({
        documentId,
        versionNo: i + 1,
        storageBucket: 'test',
        storageKey: `meldebeleg/${i}`,
        sha256: Buffer.alloc(32, 1),
        sizeBytes: 1n,
        scanStatus: 'CLEAN',
        scanCompletedAt: new Date(),
        createdById: f.staffId,
        createdAt: minute(i),
      })),
    });
    const erste = await zeige(VdbPage, { clientId: f.clientId });
    expect(erste).toContain('1–20 von 201');
    expect(erste).toContain('Meldebeleg · Version 1<');
    expect(erste.match(/Version 301</g)).toHaveLength(20);
    expect(await zeige(VdbPage, { clientId: f.clientId, page: '11' })).toContain('201–201 von 201');

    const { id: structureVersionId } = await f.owner.mandateStructureVersion.create({
      data: { ...basis, revision: 1, contentHash: 'x', createdBy: f.staffId },
      select: { id: true },
    });
    await f.owner.mandateArtifact.createMany({
      data: reihe(51).map((i) => ({
        ...basis,
        structureVersionId,
        sourceKey: `structure:${i}`,
        sourceHash: 'x',
        generatorVersion: `Fassung ${nummer(i)}`,
        manifest: {},
        kind: 'STRUCTURE',
        groupKey: 'STRUCTURE',
        classification: 'GENERAL',
        createdBy: f.staffId,
        createdAt: minute(i),
      })),
    });
    const struktur = await zeige(StructurePage, { clientId: f.clientId });
    expect(namen(struktur, 'Fassung')).toHaveLength(51);

    await f.owner.mandateOffboarding.createMany({
      data: reihe(21).map((i) => ({
        ...basis,
        endDate: new Date('2026-12-31'),
        sourceHash: `stand:${i}`,
        sourceSnapshot: {},
        handoverNote: '',
        retentionNote: '',
        recipient: `Nachfolge ${nummer(i)}`,
        createdBy: f.staffId,
        createdAt: minute(i),
        // Offen ist je Mandant höchstens eine Übergabe.
        completedAt: i < 20 ? minute(i) : null,
      })),
    });
    const uebergabe = await zeige(OffboardingPage, { clientId: f.clientId });
    expect(uebergabe.match(/Empfänger: Nachfolge \d{3}/g)).toHaveLength(21);

    const verlauf = await withTenantContext(ctx, async (tx) => {
      const zweitesMandat = await tx.client.findFirstOrThrow({
        where: { name: 'Zweitmandat Beispiel' },
        select: { id: true },
      });
      const structureId = await saveStructureTx(tx, f.session, {
        clientId: zweitesMandat.id,
        expectedRevision: 0,
        note: '',
        nodes: [
          {
            key: randomUUID(),
            kind: 'CLIENT',
            label: 'Zweitmandat Beispiel',
            linkedClientId: zweitesMandat.id,
            x: 0,
            y: 0,
          },
        ],
        edges: [],
      });
      const { contentHash } = await tx.mandateStructureVersion.findUniqueOrThrow({
        where: { id: structureId },
        select: { contentHash: true },
      });
      const pruefung = await tx.gwgCheck.create({
        data: { tenantId: f.tenantId, clientId: zweitesMandat.id },
        select: { id: true },
      });
      await tx.gwgStructureBinding.createMany({
        data: reihe(51).map((i) => ({
          tenantId: f.tenantId,
          clientId: zweitesMandat.id,
          gwgCheckId: pruefung.id,
          structureVersionId: structureId,
          structureHash: contentHash,
          revision: i + 1,
          note: 'Arbeitsgrundlage',
          createdBy: f.staffId,
        })),
      });
      return loadGwgStructureHistoryTx(tx, f.session, zweitesMandat.id);
    });
    expect(verlauf).toHaveLength(51);
  });

  it('Abhängigkeiten: Bereitschaft vollständig, ältere Schritte über die Suche wählbar', async () => {
    const { id: andererMandant } = await f.owner.client.findFirstOrThrow({
      where: { tenantId: f.tenantId, name: 'Zweitmandat Beispiel' },
    });
    const vorgang = (clientId: string, name: string, titel: string[]) =>
      f.owner.workflowInstance.create({
        data: {
          tenantId: f.tenantId,
          clientId,
          name,
          assessmentYear: 2025,
          startedByStaff: f.staffId,
          items: {
            create: titel.map((title, i) => ({ title, position: i, createdAt: minute(i) })),
          },
        },
        select: { items: { select: { id: true }, orderBy: { position: 'asc' } } },
      });
    const vor = await vorgang(andererMandant, 'Feststellung', ['Alte Vorleistung', 'Alt frei']);
    const nach = await vorgang(f.clientId, 'Erklärung', ['Alter Nachfolger']);
    await vorgang(andererMandant, 'Altvorgang', ['Ohne Verbindung']);
    await f.owner.workflowDependency.create({
      data: {
        tenantId: f.tenantId,
        predecessorItemId: vor.items[0]!.id,
        successorItemId: nach.items[0]!.id,
        createdBy: f.staffId,
      },
    });
    const { id: instanceId } = await f.owner.workflowInstance.create({
      data: { ...basis, name: 'Neuer Vorgang', startedByStaff: f.staffId },
      select: { id: true },
    });
    await f.owner.workflowItem.createMany({
      data: reihe(1001).map((i) => ({ instanceId, title: `Neu ${i}`, position: i })),
    });

    const alle = await zeige(DependenciesPage);
    expect(alle).toContain('Wartet auf Vorleistungen');
    expect(alle).toMatch(/<h3[^>]*>[^<]*Alter Nachfolger/);
    expect(alle).not.toMatch(/<option[^>]*>[^<]*Alt frei/);
    expect(alle).toContain('Zur Auswahl stehen die 1.000 neuesten Schritte');

    // Auch die Jahresbestätigung nennt ihre Auswahl; die Suche holt ältere Vorgänge herein.
    const jahre = (html: string) =>
      html.slice(html.indexOf('<details'), html.indexOf('</details>'));
    expect(jahre(alle)).not.toContain('Altvorgang');
    expect(jahre(alle)).toContain('Ältere erscheinen nach einer Suche');
    expect(jahre(await zeige(DependenciesPage, { vorleistung: 'altvorgang' }))).toContain(
      'Altvorgang',
    );

    const gesucht = await zeige(DependenciesPage, {
      vorleistung: 'zweitmandat 2025 frei',
      nachfolger: 'nachfolger',
    });
    const [von, zu] = gesucht.match(/<select[\s\S]*?<\/select>/g)!;
    expect(von!.match(/<option[^>]*value="[^"]+"/g)).toHaveLength(1);
    expect(von).toContain('Alt frei');
    expect(zu!.match(/<option[^>]*value="[^"]+"/g)).toHaveLength(1);
    expect(zu).toContain('Alter Nachfolger');
    expect(gesucht).not.toMatch(/Zur Auswahl stehen|Ältere erscheinen/);
    // Die Bereitschaft hängt nicht an der Suche.
    expect(gesucht).toContain('Wartet auf Vorleistungen');
  });

  describe('Dashboard', () => {
    const widget = (Widget: (ctx: RenderCtx) => Promise<ReactNode>) =>
      withTenantContext(ctx, async (tx) =>
        renderToStaticMarkup(
          await Widget({
            tx,
            staffId: f.staffId,
            tenantId: f.tenantId,
            modules: { ...DEFAULT_BOOLEAN_TENANT_MODULES, taxNotices: true, appointments: true },
          }),
        ),
      );

    it('persönliche Notizen und Lesezeichen vollständig: Nur das Widget zeigt sie', async () => {
      const eigen = { tenantId: f.tenantId, staffId: f.staffId };
      await f.owner.staffNote.createMany({
        data: reihe(51).map((i) => ({ ...eigen, body: `Notiz ${nummer(i)}` })),
      });
      await f.owner.staffBookmark.createMany({
        data: reihe(31).map((i) => ({
          ...eigen,
          resourceType: 'tax_news_item',
          resourceId: randomUUID(),
          label: `Merker ${nummer(i)}`,
        })),
      });
      expect(namen(await widget(PersonalNotes), 'Notiz')).toHaveLength(51);
      expect(namen(await widget(Bookmarks), 'Merker')).toHaveLength(31);
    });

    it('ungeprüfte Bescheide vollständig; Auswahlen nennen den Weg zum Rest', async () => {
      const tag = (n: number) => new Date(berlinTodayUtcMidnight().getTime() + n * TAG);
      await f.owner.taxNotice.createMany({
        data: reihe(21).map((i) => ({
          ...basis,
          kind: 'EST' as const,
          period: '2025',
          createdByStaff: f.staffId,
          noticeDate: tag(-1),
          createdAt: minute(i),
        })),
      });
      const bescheide = await widget(UnreviewedNotices);
      expect(bescheide.match(/\/notices"/g)).toHaveLength(21);

      const anlegen = async (von: number, bis: number) => {
        const zeilen = reihe(bis).slice(von);
        await f.owner.taxDeadline.createMany({
          data: zeilen.map((i) => ({
            ...basis,
            kind: 'USTA_MONATLICH' as const,
            period: `Periode ${nummer(i)}`,
            dueDate: tag(1),
          })),
        });
        await f.owner.clientReminder.createMany({
          data: zeilen.map((i) => ({
            ...basis,
            subject: `Aufgabe ${nummer(i)}`,
            dueDate: tag(i),
            createdByStaff: f.staffId,
          })),
        });
        await f.owner.request.createMany({
          data: zeilen.map((i) => ({
            ...basis,
            title: `Fällig ${nummer(i)}`,
            description: 'x',
            dueAt: tag(i),
            createdByStaff: f.staffId,
          })),
        });
      };
      const auswahlen = [
        [TaxDeadlines, '/staff/tax-deadlines?view=list'],
        [MyReminders, '/staff/reminders'],
        [UpcomingRequests, '/staff/requests?status=OUTSTANDING&amp;sort=due&amp;dir=asc'],
      ] as const;
      await anlegen(0, 20);
      for (const [Widget] of auswahlen) expect(await widget(Widget)).not.toContain('>Weitere');
      expect(await widget(CalendarWidget)).not.toContain('>Weitere');
      await anlegen(20, 26);
      for (const [Widget, href] of auswahlen)
        expect(await widget(Widget)).toMatch(
          new RegExp(`<a[^>]*href="${href.replaceAll('?', '\\?')}"[^>]*>Weitere`),
        );
      expect(await widget(CalendarWidget)).toContain('Weitere Termine im Kalender');
      expect(await widget(PhoneNotesWidget)).toContain('Weitere Telefonzettel');
    });
  });
});
