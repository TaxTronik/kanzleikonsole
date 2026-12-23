// Fachkatalog: RISK-CONFIDENTIAL-ANALYSIS-001
//
// Vertrauliche Subsumtion gegen PostgreSQL mit der App-Rolle. Titel, Dokumente
// des Aktenregals und Delegationsnotizen verraten den Fall: Unbeteiligte sehen
// davon nichts, Zugewiesene nur ihre Textstelle unter neutralem Titel, die volle
// Stufe alles.
import type { ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { StaffSession } from '@/server/auth/staff';
import type { RiskDbFixture } from '@/server/risk/__tests__/risk-db-fixture';

const enabled = process.env.DB_TESTS === '1';
if (!enabled && process.env.CI === 'true') {
  throw new Error('DB_TESTS=1 ist in der Datenbank-CI verpflichtend.');
}

const h = vi.hoisted(() => ({
  session: null as StaffSession | null,
  notFound: new Error('notFound'),
}));

vi.mock('server-only', () => ({}));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));
vi.mock('next/navigation', () => ({
  notFound: () => {
    throw h.notFound;
  },
  redirect: (ziel: string) => {
    throw new Error(`redirect ${ziel}`);
  },
  useRouter: () => ({ refresh: vi.fn() }),
}));
vi.mock('@/server/auth/staff', () => ({ staffAuth: async () => h.session }));
vi.mock('@/server/auth/client-page-access', () => ({
  requireClientPageAccess: async () => h.session,
}));
vi.mock('@/server/settings/module-page', () => ({
  requireModulePage: async () => ({ risk: true, subsumtionFloatingToolbarDefault: false }),
}));
vi.mock('@/server/settings/modules', async (original) => ({
  ...(await original<typeof import('@/server/settings/modules')>()),
  readModules: async () => ({ risk: true }),
}));
vi.mock('@/server/risk/availability', () => ({ isRiskLayerAvailable: async () => true }));
vi.mock('../../workflows/workflow-section', () => ({ WorkflowSection: () => null }));
vi.mock('../../workflows/start-form', () => ({ StartWorkflowForm: () => null }));
vi.mock('@/components/document-explorer', () => ({
  DocumentExplorer: (props: { scopeLabel: string; documents: Array<{ title: string }> }) => (
    <p>
      Aktenregal {props.scopeLabel}: {props.documents.map((d) => d.title).join(', ')}
    </p>
  ),
}));
vi.mock('../subsumtion-workspace', () => ({
  SubsumtionWorkspace: ({ aktenregal, aufgaben: _, ...props }: { [key: string]: ReactNode }) => (
    <section>
      <p>{JSON.stringify(props)}</p>
      {aktenregal}
    </section>
  ),
}));

import { withTenantContext } from '@taxtronik/db';
import { riskDbFixture } from '@/server/risk/__tests__/risk-db-fixture';
import { delegateMarking } from '@/server/risk/delegate';
import { listExtractableDocuments } from '@/server/risk/queries';
import { decideSubsumtionAction, loadSubsumtionRights } from '@/server/risk/rights';
import { loadAnalysisDocuments } from '@/server/documents/managed-docs';
import { cloneReminderTx } from '@/server/reminders/service';
import { buildClientTimeline } from '@/server/timeline/build';
import { loadClientDocumentsPage } from '../../_data';
import AnalysisPage from '../[analysisId]/page';
import SubsumtionListPage from '../page';
import { setAnalysisVertraulichAction } from '../actions';

const TITEL = 'Selbstanzeige Probe';
const DOKUMENT = 'Recherche Selbstanzeige.md';
const NEUTRAL = 'Vertrauliche Subsumtion';
const GEHEIM = /Selbstanzeige|verdeckte|Verdeckte|KStG/;
const ALLE_DOKUMENTE = { deleted: false, folder: 'all', q: '', page: 1 };

describe.skipIf(!enabled)('RISK-CONFIDENTIAL-ANALYSIS-001: vertrauliche Subsumtion', () => {
  let f!: RiskDbFixture;
  beforeAll(async () => {
    f = await riskDbFixture();
  });
  afterAll(async () => f?.close());
  beforeEach(() => {
    h.session = f.session;
  });

  async function fall(vertraulich = true) {
    const { id } = await f.analyse({ title: TITEL, vertraulich });
    const markierung = await f.markierung(id);
    const dokument = await f.owner.document.create({
      data: {
        tenantId: f.tenantId,
        clientId: f.clientId,
        analysisId: id,
        title: DOKUMENT,
        classification: 'GENERAL',
        mimeType: 'text/markdown',
      },
      select: { id: true },
    });
    return { id, markierungId: markierung.id, dokumentId: dokument.id };
  }

  const seite = async (analysisId: string) =>
    renderToStaticMarkup(
      await AnalysisPage({
        params: Promise.resolve({ id: f.clientId, analysisId }),
        searchParams: Promise.resolve({}),
      }),
    );
  const liste = async () =>
    renderToStaticMarkup(await SubsumtionListPage({ params: Promise.resolve({ id: f.clientId }) }));
  const akte = async (person: 'voll' | 'eingeschränkt') => {
    const [ctx, session] =
      person === 'voll' ? [f.ctx, f.session] : [f.kollegeCtx, f.kollegeSession];
    const daten = await loadClientDocumentsPage(ctx, session, f.clientId, ALLE_DOKUMENTE);
    return daten!.documents.map((d) => d.id);
  };
  /** Auswahl der Quelldokumente beim Anlegen einer Subsumtion. */
  const quellen = async (ctx: RiskDbFixture['ctx']) =>
    (await listExtractableDocuments(ctx, f.clientId)).map((d) => d.id);
  const zeitleiste = async (analysisId: string, ctx = f.kollegeCtx) => {
    const events = await buildClientTimeline(ctx, { clientId: f.clientId });
    return events.find((event) => event.id === `ra:${analysisId}`);
  };
  const ticket = (id: string) =>
    f.owner.clientReminder.findUniqueOrThrow({
      where: { id },
      select: { subject: true, notes: true },
    });

  it('zeigt Unbeteiligten weder Seite, Titel noch Dokumente', async () => {
    const { id, dokumentId } = await fall();
    h.session = f.kollegeSession;

    await expect(seite(id)).rejects.toBe(h.notFound);
    expect(await liste()).not.toContain(id);
    expect(await akte('eingeschränkt')).not.toContain(dokumentId);
    expect(await quellen(f.kollegeCtx)).not.toContain(dokumentId);
    const ereignis = await zeitleiste(id);
    expect(ereignis!.title).toBe('Subsumtion analysiert (vertraulich)');
    expect(ereignis!.href).toBeUndefined();
  });

  it('zeigt Zugewiesenen ihre Textstelle unter neutralem Titel, ohne Aktenregal', async () => {
    const { id, markierungId, dokumentId } = await fall();
    await f.owner.riskMarking.update({
      where: { id: markierungId },
      data: { verantwortlichId: f.kollegeId },
    });
    h.session = f.kollegeSession;

    const html = await seite(id);
    expect(html).toContain(NEUTRAL);
    expect(html).toContain('verdeckte Gewinnausschüttung');
    expect(html).not.toContain('Selbstanzeige');
    expect(html).not.toContain('Aktenregal');
    const eintraege = await liste();
    expect(eintraege).toContain(id);
    expect(eintraege).toContain(NEUTRAL);
    expect(eintraege).not.toContain('Selbstanzeige');
    expect(await akte('eingeschränkt')).not.toContain(dokumentId);
    expect(await loadAnalysisDocuments(f.kollegeCtx, id)).toEqual([]);
    const ereignis = await zeitleiste(id);
    expect(ereignis!.title).toBe('Subsumtion analysiert (vertraulich)');
    expect(ereignis!.href).toBe(`/staff/clients/${f.clientId}/subsumtion/${id}`);
  });

  it('zeigt die Textstelle auch, wer nur an der Wiedervorlage zuständig ist', async () => {
    // Umverteilt wird am Ticket; die Markierung nennt weiter die erste Person.
    const { id, markierungId } = await fall();
    await f.markierung(id, { start: 0, end: 15, matchedText: 'Die Gesellschaft' });
    await f.rechercheauftrag(markierungId, { ticket: f.kollegeId, markierung: f.staffId });
    h.session = f.kollegeSession;

    const html = await seite(id);
    expect(html).toContain('verdeckte Gewinnausschüttung');
    expect(html).not.toMatch(/Die Gesellschaft|Selbstanzeige/);
    expect(await liste()).toContain(id);
    expect((await zeitleiste(id))!.href).toBe(`/staff/clients/${f.clientId}/subsumtion/${id}`);
    // Rechercheaufträge nach außen gibt weiterhin nur die Zuweisung an der Markierung frei.
    const rechte = await withTenantContext(f.kollegeCtx, (tx) =>
      loadSubsumtionRights(tx, f.kollegeSession, { clientId: f.clientId, analysisId: id }),
    );
    expect(decideSubsumtionAction(rechte, 'recherche', markierungId)).toBe(false);
  });

  it('zeigt der vollen Stufe und bei offenen Subsumtionen allen alles', async () => {
    const vertraulich = await fall();
    const offen = await fall(false);

    const html = await seite(vertraulich.id);
    expect(html).toContain(TITEL);
    expect(html).toContain(`Aktenregal ${TITEL}: ${DOKUMENT}`);
    expect(await akte('voll')).toEqual(
      expect.arrayContaining([vertraulich.dokumentId, offen.dokumentId]),
    );
    expect(await quellen(f.ctx)).toEqual(
      expect.arrayContaining([vertraulich.dokumentId, offen.dokumentId]),
    );
    expect(await quellen(f.kollegeCtx)).toContain(offen.dokumentId);
    expect((await zeitleiste(vertraulich.id, f.ctx))!.title).toContain(TITEL);

    h.session = f.kollegeSession;
    expect(await seite(offen.id)).toContain(`Aktenregal ${TITEL}: ${DOKUMENT}`);
    expect(await akte('eingeschränkt')).toContain(offen.dokumentId);
  });

  it('delegiert ohne Begriff, Normanker und Zitat in der Wiedervorlage', async () => {
    const { id, markierungId } = await fall();
    const { reminderId } = await delegateMarking(
      f.ctx,
      {
        markingId: markierungId,
        createdByStaffId: f.staffId,
        assigneeStaffId: f.kollegeId,
        notes: 'Bitte bis Freitag prüfen.',
      },
      f.session,
    );

    const { subject, notes } = await ticket(reminderId);
    expect(subject).toBe(`Risiko-Recherche: ${NEUTRAL}`);
    expect(notes).toBe(`Analyse: ${id}\nMarkierung: ${markierungId}\n\nBitte bis Freitag prüfen.`);
    // Die zugewiesene Person sieht diese Textstelle ohnehin.
    const meldung = await f.owner.notification.findFirstOrThrow({
      where: { resourceId: markierungId, staffId: f.kollegeId },
    });
    expect(meldung.title).toContain('Verdeckte Gewinnausschüttung');
  });

  it('bereinigt bestehende Wiedervorlagen beim Kennzeichnen und protokolliert die Zahl', async () => {
    const { id, markierungId } = await fall(false);
    const { reminderId } = await delegateMarking(
      f.ctx,
      {
        markingId: markierungId,
        createdByStaffId: f.staffId,
        assigneeStaffId: f.kollegeId,
        notes: 'Bitte bis Freitag prüfen.',
      },
      f.session,
    );
    expect((await ticket(reminderId)).notes).toMatch(GEHEIM);
    const nachfrage = await withTenantContext(f.ctx, (tx) =>
      cloneReminderTx(
        tx,
        reminderId,
        { tenantId: f.tenantId, staffId: f.staffId },
        { alsNachfrage: true, dueDate: new Date('2027-02-01') },
        f.session,
      ),
    );
    const wiedervorlage = async (subject: string, notes: string) =>
      (
        await f.owner.clientReminder.create({
          data: {
            tenantId: f.tenantId,
            clientId: f.clientId,
            dueDate: new Date('2027-02-01'),
            createdByStaff: f.staffId,
            subject,
            notes,
          },
        })
      ).id;
    const verweis = `Bitte fachlich reviewen: /staff/clients/${f.clientId}/subsumtion/${id}`;
    const review = await wiedervorlage(`Quantenlos-Review: ${TITEL}`, verweis);
    const eigene = await wiedervorlage('Unterlagen anfordern', 'Begriff: Kontoauszug');

    const ergebnis = await setAnalysisVertraulichAction({ analysisId: id, vertraulich: true });
    expect(ergebnis).toEqual({ ok: true });

    const auftrag = `Analyse: ${id}\nMarkierung: ${markierungId}\n\nBitte bis Freitag prüfen.`;
    expect(await ticket(reminderId)).toEqual({
      subject: `Risiko-Recherche: ${NEUTRAL}`,
      notes: auftrag,
    });
    const folge = await ticket(nachfrage.id);
    expect(folge.subject).toMatch(new RegExp(`Risiko-Recherche: ${NEUTRAL}$`));
    expect(folge.notes).toBe(auftrag);
    expect(await ticket(review)).toEqual({
      subject: `Quantenlos-Review: ${NEUTRAL}`,
      notes: verweis,
    });
    expect(await ticket(eigene)).toEqual({
      subject: 'Unterlagen anfordern',
      notes: 'Begriff: Kontoauszug',
    });
    const eintrag = (await f.audits(id)).at(-1);
    expect(eintrag).toMatchObject({
      action: 'subsumtion.vertraulich.gesetzt',
      after: { vertraulich: true, neutralisierteWiedervorlagen: 3 },
    });
  });
});
