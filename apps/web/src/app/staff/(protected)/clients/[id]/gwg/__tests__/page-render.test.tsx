import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  access: vi.fn(),
  context: vi.fn(),
  client: vi.fn(),
  check: vi.fn(),
  history: vi.fn(),
  invites: vi.fn(),
  contacts: vi.fn(),
  assignment: vi.fn(),
  documents: vi.fn(),
  uploads: vi.fn(),
  mail: vi.fn(),
}));
vi.mock('@/server/auth/client-page-access', () => ({ requireClientPageAccess: mocks.access }));
vi.mock('@taxtronik/db', () => ({ withTenantContext: mocks.context }));
vi.mock('@/server/gwg/evidence-documents', () => ({
  findCleanGwgEvidenceDocumentsTx: mocks.documents,
}));
vi.mock('@/app/staff/(protected)/mandate-expansion/structure/gwg-actions', () => ({
  bindGwgStructureAction: vi.fn(),
}));
// Separate async RSC; its own authorisation and mandate queries are outside this page test.
vi.mock('@/components/mandate-expansion/gwg-structure-panel', () => ({
  GwgStructurePanel: () => null,
}));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ refresh: vi.fn() }),
  notFound: () => {
    throw Error('not-found');
  },
}));
vi.mock('../actions', () => ({
  startNewCheckCycleAction: vi.fn(),
  saveRiskAnswersAction: vi.fn(),
  saveLegalEntityDetailsAction: vi.fn(),
  submitCheckForReviewAction: vi.fn(),
  verifyCheckAction: vi.fn(),
  rejectCheckAction: vi.fn(),
}));
vi.mock('../owner-actions', () => ({
  addGwgPersonAction: vi.fn(),
  updateGwgPersonGeneralAction: vi.fn(),
  addBeneficialOwnerRoleAction: vi.fn(),
  updateBeneficialOwnerAction: vi.fn(),
  removeBeneficialOwnerAction: vi.fn(),
}));
vi.mock('../id-document-actions', () => ({
  searchUnlinkedGwgDocumentsAction: vi.fn(),
  addIdDocumentAction: vi.fn(),
  extendIdentityDocumentSetAction: vi.fn(),
  updateIdDocumentsAction: vi.fn(),
  removeGwgEvidenceLinkAction: vi.fn(),
  selectCurrentIdentityDocumentSetAction: vi.fn(),
}));
vi.mock('../invite-actions', () => ({ sendInviteAction: vi.fn(), cancelInviteAction: vi.fn() }));
vi.mock('@/server/mail/resend-actions', () => ({ resendMailOutboxAction: vi.fn() }));

import GwgPage from '../page';
import { loadGwgPageData } from '../gwg-page-data';
import { buildGwgPageModel } from '../gwg-page-model';
import { GwgStructureForm } from '@/components/mandate-expansion/gwg-structure-form';
import { gwgIdentityDocumentSetRevision } from '@/server/gwg/revisions';
import { gwgProfessionalReviewSnapshotHash } from '@/server/gwg/review-snapshot';

const tenantId = '11111111-1111-4111-8111-111111111111';
const clientId = '22222222-2222-4222-8222-222222222222';
const staffId = '33333333-3333-4333-8333-333333333333';
const now = new Date('2026-09-07T10:00:00.000Z');
function evidence(overrides: Record<string, unknown> = {}) {
  return {
    id: 'evidence-1',
    gwgCheckId: '44444444-4444-4444-8444-444444444444',
    documentSetId: 'set-1',
    documentId: 'file-1',
    type: 'PERSONALAUSWEIS',
    ownerName: 'Testmandant',
    number: 'DOC123',
    issuedBy: 'Testbehörde',
    issueDate: null,
    expiryDate: new Date('2027-09-07T00:00:00Z'),
    verifiedAt: now,
    naturalClientSubjectId: clientId,
    beneficialOwnerSubjectId: null,
    representativeSubjectId: null,
    identityAssignmentConfirmedAt: now,
    identityAssignmentConfirmedBy: staffId,
    notes: null,
    viewports: null,
    document: {
      id: 'file-1',
      tenantId,
      clientId,
      title: 'Synthetischer Ausweis',
      createdAt: now,
      classification: 'GWG_EVIDENCE',
      deletedAt: null,
      gwgDestructionRequestedAt: null,
      gwgDestroyedAt: null,
      versions: [{ scanStatus: 'CLEAN', scanCompletedAt: now }],
    },
    ...overrides,
  };
}
function owner() {
  return {
    id: 'owner-1',
    fullName: 'Doppelrolle',
    birthDate: new Date('1990-01-01T00:00:00Z'),
    birthPlace: null,
    nationality: 'DE',
    residence: null,
    isPep: false,
    ownershipPct: '75',
    notes: null,
  };
}
function representative() {
  return { ...owner(), id: 'representative-1', position: 0, linkedBeneficialOwnerId: 'owner-1' };
}
function check(overrides: Record<string, unknown> = {}) {
  return {
    id: '44444444-4444-4444-8444-444444444444',
    tenantId,
    clientId,
    status: 'VERIFIED',
    changeScope: 'INITIAL',
    createdAt: now,
    validUntil: new Date('2027-09-07T10:00:00Z'),
    destroyedAt: null,
    verifiedAt: now,
    verifiedBy: staffId,
    reviewSubmittedAt: now,
    reviewSubmittedBy: staffId,
    riskLevel: 'LOW',
    riskScore: 0,
    riskAnswers: {},
    riskBreakdown: null,
    notes: null,
    rejectedReason: null,
    legalForm: 'GmbH',
    registerNumber: null,
    registerAuthority: null,
    noRegisterEntry: false,
    representativeNames: [],
    representatives: [],
    beneficialOwners: [],
    idDocuments: [],
    ownershipStructureNotes: null,
    ...overrides,
  };
}
async function renderPage(value = check()) {
  mocks.check.mockResolvedValue(value);
  return renderToStaticMarkup(
    await GwgPage({
      params: Promise.resolve({ id: clientId }),
      searchParams: Promise.resolve({ from: 'onboarding' }),
    }),
  );
}
beforeEach(() => {
  vi.clearAllMocks();
  vi.useFakeTimers();
  vi.setSystemTime(now);
  mocks.access.mockResolvedValue({ user: { tenantId, staffId, roles: ['ADMIN'] } });
  mocks.client.mockResolvedValue({
    id: clientId,
    tenantId,
    name: 'Testmandant',
    kind: 'NATPERS',
    street: null,
    postalCode: null,
    city: null,
    countryIso: 'DE',
  });
  mocks.history.mockResolvedValue([]);
  mocks.invites.mockResolvedValue([]);
  mocks.contacts.mockResolvedValue([]);
  mocks.documents.mockResolvedValue([]);
  mocks.uploads.mockResolvedValue([]);
  mocks.mail.mockResolvedValue([]);
  mocks.assignment.mockResolvedValue({ id: 'assignment' });
  mocks.context.mockImplementation(async (_context, run) =>
    run({
      client: { findUnique: mocks.client },
      gwgCheck: { findFirst: mocks.check, findMany: mocks.history },
      gwgOnboardingInvite: { findMany: mocks.invites },
      tenantSetting: {
        findUnique: async () => ({
          value: {
            responsibleBody: 'Musterkanzlei',
            supervisoryAuthority: 'Musteraufsicht',
            privacyContact: 'datenschutz@example.test',
          },
        }),
      },
      clientContact: { findMany: mocks.contacts },
      clientResponsibility: { findFirst: mocks.assignment },
      document: { findMany: mocks.uploads },
      mailOutbox: { findMany: mocks.mail },
    }),
  );
});
afterEach(() => vi.useRealTimers());

describe('GWG-REVERIFICATION-VALIDITY-001 / GWG-RETENTION-DESTRUCTION-001: current page validity', () => {
  it('offers the onboarding continuation for a still valid verified check', async () => {
    const html = await renderPage();
    expect(html).toContain('Mandant ist verifiziert.');
    expect(html).toContain(`/staff/clients/onboarding/${clientId}?step=poa`);
  });
  it.each([new Date(now.getTime() - 1), now])(
    'does not show a verified check past its validity instant as released (%s)',
    async (validUntil) => {
      const html = await renderPage(check({ validUntil }));
      expect(html).not.toContain('Mandant ist verifiziert.');
      expect(html).not.toContain('?step=poa');
      expect(html).toContain('Prüfung ist abgelaufen.');
      expect(html).toContain('<span class="badge badge-red">Abgelaufen/ersetzt</span>');
    },
  );
  it.each(['VERIFIED', 'DRAFT', 'IN_REVIEW'])(
    'renders a destroyed %s skeleton without persons, evidence or decision controls',
    async (status) => {
      const html = await renderPage(check({ status, destroyedAt: now }));
      // GWG-RETENTION-DESTRUCTION-001: Ohne neuen Zyklus käme der Mandant nie wieder zu einer Prüfung.
      expect(html).toContain('Neue Prüfung beginnen');
      expect(html).toContain('Aus der vernichteten Prüfung wird nichts übernommen.');
      expect(html).not.toContain('Noch aufbewahrte Identifizierungsangaben');
      expect(html).not.toContain('Mandant ist verifiziert.');
      expect(html).not.toContain('?step=poa');
      expect(html).toContain('Prüfaufzeichnung wurde vernichtet.');
      expect(html).not.toContain('Allgemeine Angaben');
      expect(html).not.toContain('Ausweis fehlt');
      expect(html).not.toContain('gwg-risk-');
      expect(html).not.toContain('name="reviewSnapshotHash"');
      expect(html).not.toContain('Verifizieren und Mandant aktivieren');
      expect(html).not.toContain('Berufsträger-Prüfmodus');
    },
  );
});

describe('GWG-RISK-REVIEW-001 / GWG-SELF-ONBOARDING-001: page workflow and review authority', () => {
  it('keeps history, master data, invitation, persons, evidence and risk in workflow order', async () => {
    mocks.client.mockResolvedValue({ id: clientId, tenantId, name: 'Test GmbH', kind: 'JURPERS' });
    mocks.history.mockResolvedValue([check()]);
    const html = await renderPage(
      check({
        status: 'DRAFT',
        reviewSubmittedAt: null,
        representatives: [representative()],
        beneficialOwners: [owner()],
      }),
    );
    const markers = [
      'Prüfverlauf (1)',
      'Stammdaten und gesetzliche Vertretung',
      '<ol class="stepper">',
      'Einladung an den Mandanten',
      '>Personen<',
      'Neue Person erfassen',
      '>Allgemeine Angaben<',
      '>Zugeordnete Rollen<',
      'Rechtsträger- und Registernachweise',
      '>Risikobewertung<',
    ];
    const positions = markers.map((marker) =>
      html.indexOf(
        marker,
        marker === '>Risikobewertung<' ? html.indexOf('Rechtsträger- und Registernachweise') : 0,
      ),
    );
    expect(positions.every((position) => position >= 0)).toBe(true);
    expect([...positions].sort((left, right) => left - right)).toEqual(positions);
    expect(html).toContain('1 Person');
    expect(html.match(/Nachweis hinzufügen/g)).toHaveLength(5);
    const registerSummary = html
      .match(/<details\b[^>]*><summary>[\s\S]*?<\/summary>/g)
      ?.find((summary) => summary.includes('Handelsregisterauszug'));
    expect(registerSummary).toBeDefined();
    expect(registerSummary).not.toMatch(/<details[^>]*\bopen=/);
  });
  it('GWG-OCR-ASSIST-001 nennt bei der Person, was der Mandant aus dem Ausweis übernommen hat', async () => {
    mocks.client.mockResolvedValue({ id: clientId, tenantId, name: 'Test GmbH', kind: 'JURPERS' });
    mocks.history.mockResolvedValue([check()]);
    const html = await renderPage(
      check({
        status: 'DRAFT',
        reviewSubmittedAt: null,
        representatives: [{ ...representative(), identityAssistedFields: [] }],
        beneficialOwners: [{ ...owner(), identityAssistedFields: ['fullName', 'idNumber'] }],
      }),
    );
    expect(html).toContain('Aus dem Ausweis übernommen: ');
    expect(html).toContain('Vollständiger Name, Ausweisnummer. Der Mandant hat diese Angaben');
    expect(html).toContain('das ist keine Prüfung');
    // Ohne Herkunftsangabe kein Hinweis.
    const plain = await renderPage(
      check({ status: 'DRAFT', reviewSubmittedAt: null, beneficialOwners: [owner()] }),
    );
    expect(plain).not.toContain('Aus dem Ausweis übernommen');
  });
  it('binds professional confirmation to the unchanged persisted snapshot', async () => {
    const value = check({ status: 'IN_REVIEW' });
    const html = await renderPage(value);
    expect(html).toContain('Berufsträger-Prüfmodus');
    expect(html).toContain('Verifizieren und Mandant aktivieren');
    const data = await loadGwgPageData({ tenantId, clientId, staffId });
    const hash = gwgProfessionalReviewSnapshotHash({ ...data!.check!, client: data!.client });
    expect(html).toContain(`name="reviewSnapshotHash" value="${hash}"`);
    expect(mocks.assignment).toHaveBeenCalledWith({
      where: {
        tenantId,
        clientId,
        staffId,
        role: 'BERUFSTRAEGER',
        staff: { tenantId, active: true, isProfessional: true, roles: { some: {} } },
      },
      select: { id: true },
    });
    expect(mocks.context).toHaveBeenCalledWith(
      { tenantId, actorId: staffId, actorType: 'STAFF' },
      expect.any(Function),
    );
  });
  it('does not offer final approval to an ADMIN without the fresh professional assignment', async () => {
    mocks.assignment.mockResolvedValue(null);
    const html = await renderPage(check({ status: 'IN_REVIEW' }));
    expect(html).not.toContain('Berufsträger-Prüfmodus');
    expect(html).not.toContain('Verifizieren und Mandant aktivieren');
    expect(html).not.toContain('name="reviewSnapshotHash"');
  });
  // Fachkatalog: ACCESS-CLIENT-MODE-001
  it('checks access to the URL client before loading any tenant data', async () => {
    await renderPage();
    expect(mocks.access).toHaveBeenCalledWith(clientId);
    expect(mocks.access.mock.invocationCallOrder[0]).toBeLessThan(
      mocks.context.mock.invocationCallOrder[0]!,
    );
  });
  // Fachkatalog: ACCESS-CLIENT-MODE-001
  it('does not load any tenant data before the client access guard succeeds', async () => {
    mocks.access.mockRejectedValue(new Error('redirect:/staff/clients?denied=1'));
    await expect(renderPage()).rejects.toThrow('redirect:/staff/clients?denied=1');
    expect(mocks.context).not.toHaveBeenCalled();
  });
  // Die Seite gilt nur gegenüber Änderungen, die vor ihrem Laden gespeichert waren.
  it('merkt sich als Ladezeitpunkt den Beginn, nicht das Ende der Abfragen', async () => {
    mocks.client.mockImplementation(async () => {
      vi.setSystemTime(now.getTime() + 5_000);
      return { id: clientId, tenantId, name: 'Testmandant', kind: 'NATPERS' };
    });
    mocks.check.mockResolvedValue(check());
    const data = await loadGwgPageData({ tenantId, clientId, staffId });
    expect(Date.now()).toBe(now.getTime() + 5_000);
    expect(data!.loadedAt).toBe(now.getTime());
  });
  it('stops loading when the client does not exist', async () => {
    mocks.client.mockResolvedValue(null);
    await expect(renderPage()).rejects.toThrow('not-found');
    expect(mocks.check).not.toHaveBeenCalled();
  });
  it('shows the last invitation without reading unused uploaded documents', async () => {
    mocks.invites.mockResolvedValue([
      {
        id: 'invite-1',
        status: 'SUBMITTED',
        inviteName: 'Testkontakt',
        inviteEmail: 'test@example.test',
        createdAt: now,
        expiresAt: now,
        submittedAt: now,
        uploadedDocumentIds: ['never-load'],
      },
    ]);
    const html = await renderPage();
    expect(html).toContain('Testkontakt');
    expect(html).toContain('test@example.test');
    expect(mocks.uploads).not.toHaveBeenCalled();
  });
  // Fachkatalog: GWG-SELF-ONBOARDING-001
  it('zeigt eine nie abgeschlossene Einladung nach Ablauf als abgelaufen statt als offen', async () => {
    mocks.invites.mockResolvedValue([
      {
        id: 'invite-expired',
        status: 'PENDING',
        inviteName: 'Nie geöffnet',
        inviteEmail: 'nie@example.test',
        createdAt: new Date(now.getTime() - 10 * 86_400_000),
        expiresAt: new Date(now.getTime() - 86_400_000),
        submittedAt: null,
      },
    ]);
    const html = await renderPage(check({ status: 'DRAFT', reviewSubmittedAt: null }));
    expect(html).toContain('Keine Einladung');
    expect(html).not.toContain('Einladung offen');
    expect(html).toContain(' · abgelaufen');
    expect(html).toContain('Abgelaufen');
    expect(html).not.toContain('Zurückziehen');
  });
  // Fachkatalog: GWG-SELF-ONBOARDING-001, CLIENT-MANDATE-LIFECYCLE-001
  it('sperrt neue Einladungen nach dem Mandatsende mit Grund', async () => {
    mocks.client.mockResolvedValue({
      id: clientId,
      tenantId,
      name: 'Testmandant',
      kind: 'NATPERS',
      mandateEndedAt: now,
    });
    const html = await renderPage(check({ status: 'DRAFT', reviewSubmittedAt: null }));
    expect(html).toContain(
      'Das Mandat ist beendet. Einladungen setzen ein laufendes Mandat voraus.',
    );
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*>\+ Einladung senden/);
  });
  // Gegenprüfung 2026-12-23: Der Zyklus entstand, erst danach wies der Server die Einladung ab.
  it.each([
    ['laufendes Mandat', {}, true],
    ['beendetes Mandat', { mandateEndedAt: now }, false],
    ['anonymisierter Mandant', { anonymizedAt: now }, false],
  ])('%s: neuer Zyklus mit passender Einladungswahl', async (_label, state, offered) => {
    mocks.client.mockResolvedValue({
      id: clientId,
      tenantId,
      name: 'Testmandant',
      kind: 'NATPERS',
      ...state,
    });
    mocks.contacts.mockResolvedValue([
      { id: 'contact-1', fullName: 'Anna Muster', email: 'anna@example.test', role: null },
    ]);
    const html = await renderPage();
    expect(html).toContain('Änderung erfassen und Prüfung neu starten');
    expect(html.includes('direkt beim Mandanten anfordern')).toBe(offered);
  });
  // Fachkatalog: GWG-SELF-ONBOARDING-001, GWG-BENEFICIAL-OWNERS-001
  it('zeigt der Kanzlei eine Anteilsangabe im Wortlaut, wenn sie keine Prozentangabe ist', async () => {
    mocks.client.mockResolvedValue({ id: clientId, tenantId, name: 'Test GmbH', kind: 'JURPERS' });
    const draft = { status: 'DRAFT', reviewSubmittedAt: null };
    const html = await renderPage(
      check({
        ...draft,
        beneficialOwners: [{ ...owner(), ownershipPct: null, notes: 'Anteil: 1/3' }],
      }),
    );
    expect(html).toMatch(/Anteil laut Selbstauskunft<\/dt><dd[^>]*>1\/3</);
    expect(await renderPage(check({ ...draft, beneficialOwners: [owner()] }))).not.toContain(
      'laut Selbstauskunft',
    );
  });
  // Fachkatalog: GWG-IDENTIFICATION-EVIDENCE-001, GWG-SELF-ONBOARDING-001
  it('zeigt bei natürlichen Mandanten die erfassten Angaben statt einer nicht speicherbaren Maske', async () => {
    const draft = { status: 'DRAFT', reviewSubmittedAt: null };
    const ohne = await renderPage(check(draft));
    expect(ohne).toContain('bisher liegen keine vor');
    expect(ohne).not.toContain('Nicht erfasst');

    const auskunft = {
      ...owner(),
      fullName: 'Anna Muster',
      birthPlace: 'Berlin',
      residence: 'Marktplatz 1, 10115 Berlin',
      isPep: true,
      identityAssistedFields: ['birthPlace'],
    };
    const zweite = {
      ...owner(),
      id: 'owner-2',
      fullName: 'Max Beispiel',
      ownershipPct: null,
      notes: 'Anteil: ein Viertel',
    };
    const mitAuskunft = check({ ...draft, beneficialOwners: [auskunft, zweite] });
    const html = await renderPage(mitAuskunft);
    const auszug = html.slice(html.indexOf('Erfasste Personenangaben'));
    for (const angabe of ['Anna Muster', '1990-01-01', 'Berlin', 'Marktplatz 1', '75 %'])
      expect(auszug).toContain(angabe);
    expect(html).toContain('<span class="badge badge-red">PEP</span>');
    // Der Herkunftshinweis steht bei der Person, deren Angaben übernommen wurden.
    expect(html.split('Aus dem Ausweis übernommen')).toHaveLength(2);
    expect(auszug.indexOf('Aus dem Ausweis übernommen')).toBeGreaterThan(
      auszug.indexOf('Anna Muster'),
    );
    expect(auszug.indexOf('Aus dem Ausweis übernommen')).toBeLessThan(
      auszug.indexOf('Max Beispiel'),
    );
    // Ohne eigenen Personendatensatz wies der Server jedes Speichern ab.
    const allgemein = html.slice(html.indexOf('Allgemeine Angaben'), html.indexOf('Rolle(n)'));
    expect(allgemein).not.toContain('Allgemeine Angaben speichern');
    expect(allgemein.slice(0, allgemein.indexOf('Selbstauskunft'))).not.toContain('Bearbeiten');

    // Auch die Kanzlei kann eine Person erfasst haben, trotz eingereichter Einladung: Aus der
    // Selbstauskunft stammt nachweislich nur ein Anteil im Wortlaut.
    const einladung = { id: 'invite-1', status: 'SUBMITTED', createdAt: now, expiresAt: now };
    mocks.invites.mockResolvedValue([{ ...einladung, gwgCheckId: mitAuskunft.id }]);
    const eingereicht = await renderPage(mitAuskunft);
    expect(eingereicht).toContain('Anteil: 75 %');
    expect(eingereicht).toContain('Anteil laut Selbstauskunft: ein Viertel');
    expect(eingereicht.split('laut Selbstauskunft')).toHaveLength(2);
    expect(eingereicht).not.toContain('Angaben aus der Selbstauskunft');
  });
  it('F-08: zeigt den Zustellstatus der Einladungsmail statt eines pauschalen Versands', async () => {
    mocks.invites.mockResolvedValue([
      {
        id: 'invite-open',
        status: 'PENDING',
        inviteName: 'Offen',
        inviteEmail: 'offen@example.test',
        createdAt: now,
        expiresAt: new Date(now.getTime() + 86_400_000),
        submittedAt: null,
      },
    ]);
    mocks.mail.mockResolvedValue([
      {
        resourceId: 'invite-open',
        purpose: 'gwg-invite',
        kind: 'DIRECT',
        status: 'FAILED',
        recipientsAttempted: 1,
        recipientsAccepted: 0,
        createdAt: now,
      },
    ]);
    const html = await renderPage();
    expect(mocks.mail).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { resourceType: 'gwg_onboarding_invite', resourceId: { in: ['invite-open'] } },
      }),
    );
    expect(html).toContain('GwG-Einladung: Versand fehlgeschlagen – bitte prüfen');
  });
  it('C4: zeigt den Zustellstatus der Begrüßungsmail an der Freigabe mit „Erneut senden“', async () => {
    const verified = check();
    mocks.history.mockResolvedValue([verified]);
    mocks.mail.mockImplementation(async (args: { where: Record<string, unknown> }) => {
      if (args.where['resourceType'] !== 'gwg_check' && !args.where['id']) return [];
      return args.where['id']
        ? [{ id: 'outbox-welcome' }]
        : [
            {
              id: 'outbox-welcome',
              resourceId: verified.id,
              purpose: 'gwg-activated',
              kind: 'CLIENT_CONTACTS',
              status: 'FAILED',
              recipientsAttempted: 2,
              recipientsAccepted: 0,
              createdAt: now,
              lastError: null,
            },
          ];
    });

    const html = await renderPage(verified);

    expect(mocks.mail).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { resourceType: 'gwg_check', resourceId: { in: [verified.id] } },
      }),
    );
    expect(html).toContain('Begrüßungsmail an den Mandanten');
    expect(html).toContain('Begrüßungsmail nach GwG-Freigabe: Versand fehlgeschlagen');
    expect(html).toContain('Erneut senden');
  });
});

describe('GWG-IDENTIFICATION-EVIDENCE-001 / GWG-BENEFICIAL-OWNERS-001 / GWG-REPRESENTATIVE-AUTHORITY-001: evidence projection', () => {
  it('zeigt den Ausweis bis Berliner Mitternacht als prüfbar, danach in Übersicht und Detail als abgelaufen', async () => {
    const snapshot = check({
      status: 'DRAFT',
      reviewSubmittedAt: null,
      idDocuments: [
        evidence({
          issueDate: new Date('2024-07-01'),
          expiryDate: new Date('2026-07-01'),
          verifiedAt: null,
          identityAssignmentConfirmedAt: null,
          identityAssignmentConfirmedBy: null,
        }),
      ],
    });
    vi.setSystemTime(new Date('2026-07-01T21:59:59.999Z'));
    const before = await renderPage(snapshot);
    expect(before).toContain('Als geprüft markieren');
    expect(before).not.toContain('Ausweis abgelaufen');
    vi.setSystemTime(new Date('2026-07-01T22:00:00Z'));
    const after = await renderPage(snapshot);
    expect(after).not.toContain('Als geprüft markieren');
    expect(after.match(/>Ausweis abgelaufen</g)).toHaveLength(2);
  });
  it('shows linked owner evidence under the single representative/owner person and preserves raw CAS revisions', async () => {
    mocks.client.mockResolvedValue({ id: clientId, tenantId, name: 'Test GmbH', kind: 'JURPERS' });
    const doc = evidence({
      naturalClientSubjectId: null,
      beneficialOwnerSubjectId: 'owner-1',
      ownerName: 'Doppelrolle',
      viewports: { legacyField: true },
    });
    const html = await renderPage(
      check({
        representatives: [representative()],
        beneficialOwners: [owner()],
        idDocuments: [doc],
      }),
    );
    expect(html).toContain('1 Person');
    expect(html).toContain('WB 75 %');
    expect(html).toContain('DOC123');
    expect(html).not.toContain('Nicht zugeordnete Nachweise');
    const data = await loadGwgPageData({ tenantId, clientId, staffId });
    const model = buildGwgPageModel(data!, now);
    expect(model.persons).toHaveLength(1);
    expect(model.persons[0]!.groups).toHaveLength(1);
    expect(model.persons[0]!.groups[0]!.revision).toBe(gwgIdentityDocumentSetRevision([doc]));
  });
  // Den Rückweg im Browser prüft apps/e2e/tests/33-zurueck.spec.ts.
  it.each(['DRAFT', 'IN_REVIEW', 'VERIFIED'])(
    'GWG-RISK-REVIEW-001: kein Formular (%s) lässt den Browser frühere Eingaben einsetzen',
    async (status) => {
      mocks.client.mockResolvedValue({
        id: clientId,
        tenantId,
        name: 'Test GmbH',
        kind: 'JURPERS',
      });
      const html =
        (await renderPage(
          check({
            status,
            representatives: [representative()],
            beneficialOwners: [owner()],
            idDocuments: [
              evidence({ naturalClientSubjectId: null, beneficialOwnerSubjectId: 'owner-1' }),
            ],
          }),
        )) +
        renderToStaticMarkup(
          <GwgStructureForm
            action={vi.fn()}
            clientId={clientId}
            hint={null}
            target={{
              checkId: 'check-1',
              checkCreatedOn: '01.08.2026',
              shownClientKind: 'JURPERS',
              versionId: 'version-1',
              versionRevision: 1,
              contentHash: 'abc',
              bindingRevision: 0,
            }}
          />,
        );
      const forms = html.match(/<form[^>]*>/g) ?? [];
      expect(forms.length).toBeGreaterThan(1);
      expect(forms.filter((form) => !form.includes('autoComplete="off"'))).toEqual([]);
    },
  );
  // GwG-Schwelle „mehr als 25 Prozent“: Ein gerundeter Anteil stünde auf der falschen Seite.
  it.each([
    ['24.90', '24,9'],
    ['25.10', '25,1'],
    ['33.33', '33,33'],
  ])('nennt den Anteil %s ungerundet mit Dezimalkomma', async (ownershipPct, text) => {
    mocks.client.mockResolvedValue({ id: clientId, tenantId, name: 'Test GmbH', kind: 'JURPERS' });
    const html = await renderPage(
      check({
        representatives: [representative()],
        beneficialOwners: [{ ...owner(), ownershipPct }],
      }),
    );
    expect(html).toContain(`WB ${text} %`);
  });
  it('keeps superseded sets out of current identity status and renders them as history', async () => {
    const html = await renderPage(
      check({
        idDocuments: [
          evidence(),
          evidence({ id: 'old-evidence', documentSetId: 'old-set', supersededAt: now }),
        ],
      }),
    );
    expect(html).toContain('Ausweis bestätigt');
    expect(html).not.toContain('Mehrere aktive Ausweise');
    expect(html).toContain('Alte Ausweise (1)');
  });
  it.each([
    { tenantId: 'other-tenant' },
    { clientId: 'other-client' },
    { classification: 'CLIENT_DOCUMENT' },
    { deletedAt: now },
    { gwgDestructionRequestedAt: now },
    { gwgDestroyedAt: now },
    { versions: [] },
    { versions: [{ scanStatus: 'PENDING', scanCompletedAt: null }] },
    { versions: [{ scanStatus: 'CLEAN', scanCompletedAt: null }] },
  ])('does not expose an unavailable file in the rendered evidence (%j)', async (unavailable) => {
    const doc = evidence();
    const html = await renderPage(
      check({ idDocuments: [{ ...doc, document: { ...doc.document, ...unavailable } }] }),
    );
    expect(html).not.toContain('Synthetischer Ausweis');
    expect(html).not.toContain('/api/documents/file-1');
    expect(html).toContain('DOC123');
  });
  // Fachkatalog: GWG-RETENTION-DESTRUCTION-001
  it.each([
    ['DRAFT', 'Entwurf'],
    ['IN_REVIEW', 'In Prüfung'],
    ['VERIFIED', 'Verifiziert'],
    ['REJECTED', 'Abgelehnt'],
    ['EXPIRED', 'Abgelaufen'],
  ])(
    'zeigt eine vernichtete Prüfung (%s) im Verlauf nicht als offen oder gültig',
    async (status, label) => {
      const destroyed = check({ status, destroyedAt: now });
      mocks.history.mockResolvedValue([destroyed]);
      const html = await renderPage(destroyed);
      const verlauf = html.slice(html.indexOf('Prüfverlauf (1)'), html.indexOf('</details>'));
      expect(verlauf.match(/<span class="badge[^"]*">[^<]*<\/span>/g)).toEqual([
        '<span class="badge badge-gray">Vernichtet</span>',
      ]);
      expect(verlauf).toContain(`Status bis dahin: ${label}`);
      expect(verlauf).not.toContain('· aktuell');
    },
  );
  it('does not render retained person/document details for a destroyed legal-entity check', async () => {
    mocks.client.mockResolvedValue({ id: clientId, tenantId, name: 'Test GmbH', kind: 'JURPERS' });
    const html = await renderPage(
      check({
        destroyedAt: now,
        representatives: [representative()],
        beneficialOwners: [owner()],
        idDocuments: [evidence()],
      }),
    );
    expect(html).not.toContain('Doppelrolle');
    expect(html).not.toContain('Synthetischer Ausweis');
    expect(html).not.toContain('Stammdaten bearbeiten');
    expect(html).not.toContain('Nachweis hinzufügen');
    expect(html).toContain('Neue Prüfung beginnen');
  });
});
