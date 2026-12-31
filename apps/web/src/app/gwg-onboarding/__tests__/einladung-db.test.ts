// Fachkatalog: GWG-SELF-ONBOARDING-001
// Fachkatalog: GWG-BENEFICIAL-OWNERS-001
// Fachkatalog: GWG-REVERIFICATION-VALIDITY-001
// Fachkatalog: GWG-REPRESENTATIVE-AUTHORITY-001
// Fachkatalog: GWG-IDENTIFICATION-EVIDENCE-001
// Fachkatalog: CLIENT-MANDATE-LIFECYCLE-001
// Fachkatalog: CLIENT-OFFBOARDING-001
// Fachkatalog: DOC-UPLOAD-JOURNAL-001
// Fachkatalog: ACCESS-TENANT-RLS-001
// Weg einer GwG-Einladung gegen PostgreSQL: ausstellen, öffnen, hochladen,
// absenden und mit dem Mandat beenden. Es laufen die echten Actions, die der
// Kanzlei als taxtronik_app, die des Mandanten als taxtronik_portal; nur Sitzung,
// Rate-Limit, Mailversand und Dateispeicher sind ersetzt. Den Abschluss eines Uploads durch den
// Worker stellt `schliesseUploadsAb` nach.
import { imPortalprozess, portalmodul } from '@taxtronik/db/testing/zwei-prozesse';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { dbSuite } from '@taxtronik/db/testing/db-suite';
import { mitAdminVerbindung, ohneSchutztrigger } from '@taxtronik/db/testing/admin-verbindung';
import { anwendungAbgewiesen } from '@taxtronik/db/testing/db-fehler';
import type { TxClient } from '@taxtronik/db';
import type { StaffSession } from '@/server/auth/staff';

const m = vi.hoisted(() => ({
  session: null as unknown,
  audit: vi.fn(),
  logError: vi.fn(),
  putError: null as Error | null,
  /** Läuft, während die Datei im Eingang abgelegt wird. */
  duringPut: undefined as (() => Promise<void>) | undefined,
  /** Läuft, wenn das Portal den Worker anstößt. */
  worker: undefined as (() => Promise<unknown>) | undefined,
}));
vi.mock('../actions', (laden) => portalmodul(laden));
vi.mock('next/headers', () => ({ headers: async () => new Headers() }));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));
vi.mock('@/server/auth/staff', () => ({ staffAuth: async () => m.session }));
vi.mock('@/server/container', () => ({ evidenceService: { record: m.audit } }));
vi.mock('@/server/logger', () => ({
  log: { error: m.logError, warn: vi.fn(), info: vi.fn(), debug: vi.fn() },
}));
vi.mock('@/server/rate-limit', () => ({
  checkRateLimit: async () => ({ ok: true }),
  checkIpOrGlobalLimit: async () => ({ ok: true }),
  getClientIp: () => '192.0.2.1',
}));
vi.mock('@/server/mail/outbox', () => ({ kickMailOutboxDelivery: vi.fn() }));
vi.mock('@/server/mail/kick', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/server/mail/kick')>()),
  kickJob: (job: string) => void (job === 'uploadAbschluss' && m.worker?.()),
}));
vi.mock('@taxtronik/mail/outbox-secrets', () => ({ enqueueSecretMailTx: vi.fn() }));
vi.mock('@/server/n8n/emit', () => ({ emitN8nEvent: vi.fn() }));
vi.mock('@/server/client-assistance/outputs', () => ({ readAssistanceBytes: vi.fn() }));
vi.mock('@taxtronik/storage', async (importOriginal) => {
  const memory = await import('@/server/inbox/__tests__/inbox-memory-storage');
  const { gwgUploadIntent } = await import('@/server/gwg-onboarding/__tests__/gast-upload');
  return {
    ...(await importOriginal<typeof import('@taxtronik/storage')>()),
    fetchVerifiedObjectBytes: memory.fetchVerifiedObjectBytes,
    prepareBytesCommitWithTier: async (input: Parameters<typeof gwgUploadIntent>[0]) =>
      gwgUploadIntent(input),
    legeInEingang: async (input: Parameters<typeof memory.legeInEingang>[0]) => {
      if (m.putError) throw m.putError;
      await m.duringPut?.();
      return memory.legeInEingang(input);
    },
  };
});

import { prisma, withSystemContext, withTenantContext } from '@taxtronik/db';
import { prismaOwner as owner } from '@taxtronik/db/owner-client';
import { PRIVACY_NOTICE_SETTING_KEY } from '@taxtronik/db/privacy-notice';
import { setMandateEndAction } from '@/app/staff/(protected)/clients/[id]/edit/actions';
import { sendInviteAction } from '@/app/staff/(protected)/clients/[id]/gwg/invite-actions';
import {
  finishOffboardingAction,
  prepareOffboardingAction,
} from '@/app/staff/(protected)/mandate-expansion/actions';
import { startGwgCheckCycleTx } from '@/server/gwg/check-cycle';
import { updateIdentityDocumentSetTx } from '@/server/gwg/identity-document-confirmation';
import { removeGwgEvidenceLinkTx } from '@/server/gwg/identity-document-links';
import {
  addIdentityDocumentSetTx,
  extendIdentityDocumentSetTx,
} from '@/server/gwg/identity-document-sets';
import { NO_IDENTITY_PDF_PAGE_COUNTS } from '@/server/gwg/identity-source';
import { identitySubjectOptions } from '@/server/gwg/identity-subject';
import { addGwgPersonTx, updateGwgPersonGeneralTx } from '@/server/gwg/persons';
import { requireGwgReverificationTx } from '@/server/gwg/reverification';
import { gwgIdentityDocumentSetRevision, gwgPersonGeneralRevision } from '@/server/gwg/revisions';
import {
  GENERIC_TOKEN_ERROR,
  loadInviteByRawToken as loadInviteAsGuest,
  type LoadedInviteDraft,
} from '@/server/gwg-onboarding/service';
import { schliesseUploadsAb } from '@/server/documents/__tests__/upload-abschluss';
import { memoryStorage } from '@/server/inbox/__tests__/inbox-memory-storage';
import {
  handoverPreparationHash,
  offboardingSourceTx,
} from '@/server/mandate-expansion/offboarding';
import { fullIdentityViewport } from '@/lib/gwg/identity-viewport';
import { consentForNewDeclaration } from '@/server/privacy/consent';
import { readResolvedConsentOptionsTx } from '@/server/privacy/consent-catalog';
import { consentDisplayRevision, visibleConsentOptions } from '@/server/privacy/consent-display';
import { renderNoticeForTenantTx } from '@/server/privacy/service';
import {
  discardOnboardingUploadAction,
  saveOnboardingDraftAction,
  submitOnboardingAction,
  uploadIdImageAction,
} from '../actions';
import { buildDraftPayload, initialWizardState } from '../draft-sync';
import { emptyOwner } from '../wizard-steps';

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

const ID_CARD = {
  idType: 'PERSONALAUSWEIS' as const,
  idNumber: 'L01X00T47',
  idIssuedBy: 'Stadt Berlin',
  idIssueDate: '2024-01-15',
  idExpiryDate: '2034-01-14',
};
const ADDRESS = {
  street: 'Musterstraße 1, Hinterhaus',
  postalCode: '10115',
  city: 'Berlin',
  countryIso: 'DE',
};
const REPRESENTATIVE = {
  birthDate: '1975-05-06',
  birthPlace: 'Hamburg',
  residence: 'Beispielweg 2, 20095 Hamburg',
  nationality: 'deutsch',
  isPep: true,
};
const MANDATE_ENDED =
  'Das Mandat ist beendet. Eine GwG-Einladung setzt ein laufendes Mandat voraus. Es wurde keine Einladung versendet; der aktuelle Stand wird nachgeladen.';

const loadInviteByRawToken = (token: string) => imPortalprozess(() => loadInviteAsGuest(token));

type SubmitInput = Parameters<typeof submitOnboardingAction>[0];
type SubmittedOwner = SubmitInput['owners'][number];
type SubmittedRepresentative = SubmitInput['representatives'][number];

dbSuite('GwG-Einladung (PostgreSQL)', () => {
  let tenantId = '';
  let staffId = '';
  let displayRevision = '';
  const actor = () => ({ tenantId, staffId, session: m.session as StaffSession });
  const inTx = <T>(run: (tx: TxClient) => Promise<T>) =>
    withTenantContext({ tenantId, actorId: staffId, actorType: 'STAFF' }, run);

  /** Mandant mit offenem Prüfentwurf, wie ihn die Kanzlei vor der Einladung anlegt. */
  async function newCheck(
    client: { kind: 'JURPERS' | 'NATPERS'; name: string } = {
      kind: 'JURPERS',
      name: 'Max Beispiel GmbH',
    },
  ): Promise<{ clientId: string; checkId: string }> {
    const { id: clientId } = await owner.client.create({
      data: {
        tenantId,
        ...client,
        responsibilities: { create: { staffId, role: 'BERUFSTRAEGER' } },
      },
      select: { id: true },
    });
    const { checkId } = await inTx((tx) =>
      startGwgCheckCycleTx(
        tx,
        { clientId, expectedLatestCheckId: '', changeScope: 'ROUTINE' },
        actor(),
      ),
    );
    return { clientId, checkId };
  }

  type Check = Awaited<ReturnType<typeof newCheck>>;

  async function addRepresentative(check: Check, fullName: string): Promise<string> {
    await inTx((tx) =>
      addGwgPersonTx(
        tx,
        {
          ...check,
          ...REPRESENTATIVE,
          fullName,
          isBeneficialOwner: false,
          isRepresentative: true,
        },
        actor(),
      ),
    );
    const row = await owner.gwgRepresentative.findFirstOrThrow({
      where: { gwgCheckId: check.checkId, fullName },
    });
    return row.id;
  }

  async function invite(check: Check): Promise<string> {
    const sent = await sendInviteAction({
      clientId: check.clientId,
      inviteName: 'Anna Muster',
      inviteEmail: 'anna.muster@example.test',
      gwgCheckId: check.checkId,
    });
    expect(sent).toMatchObject({ ok: true });
    return new URL(sent.link!).searchParams.get('token')!;
  }

  const upload = (token: string, kind: 'ID_DOCUMENT' | 'EXTRA' = 'ID_DOCUMENT') => {
    const form = new FormData();
    form.set('file', new File([randomUUID()], 'ausweis.png', { type: 'image/png' }));
    return uploadIdImageAction({ token, kind }, form);
  };

  /** Vorder- und Rückseite hochladen und wie im Formular binden. */
  async function identitySource(token: string) {
    const [front, back] = [await upload(token), await upload(token)];
    expect([front, back]).toEqual([
      expect.objectContaining({ ok: true }),
      expect.objectContaining({ ok: true }),
    ]);
    return {
      ...ID_CARD,
      idFrontDocumentId: front.documentId!,
      idBackDocumentId: back.documentId!,
      idFrontViewport: fullIdentityViewport(front.versionId!, 'front'),
      idBackViewport: fullIdentityViewport(back.versionId!, 'back'),
      identityAssistedFields: [],
    };
  }

  async function submittedOwner(
    token: string,
    values: Partial<SubmittedOwner> = {},
  ): Promise<SubmittedOwner> {
    return {
      localId: 'neu-1',
      fullName: 'Anna Muster',
      birthDate: '1980-01-02',
      birthPlace: 'Berlin',
      nationality: 'deutsch',
      ...ADDRESS,
      sharePercent: '100',
      isPep: false,
      ...(await identitySource(token)),
      ...values,
    };
  }

  const consent = () => ({
    noticeAcknowledged: true as const,
    signedByName: 'Anna Muster',
    selections: consentForNewDeclaration(),
    displayRevision,
  });

  async function submit(
    token: string,
    owners: SubmittedOwner[],
    representatives: SubmittedRepresentative[],
    contractId?: string,
    draftRevision = 0,
  ) {
    const contract = contractId
      ? { ok: true, documentId: contractId }
      : await upload(token, 'EXTRA');
    expect(contract).toMatchObject({ ok: true });
    return submitOnboardingAction({
      token,
      draftRevision,
      master: { companyName: 'Max Beispiel GmbH', ...ADDRESS },
      legalEntity: { noRegisterEntry: true },
      owners,
      representatives,
      extraDocuments: [{ documentId: contract.documentId!, type: 'GESELLSCHAFTSVERTRAG' }],
      consent: consent(),
    });
  }

  /** Selbstauskunft einer natürlichen Person als Mandant. */
  const submitNatural = (
    token: string,
    owners: SubmittedOwner[],
    clientName = 'Anna Muster',
    representatives: SubmittedRepresentative[] = [],
  ) =>
    submitOnboardingAction({
      token,
      draftRevision: 0,
      master: { companyName: clientName, ...ADDRESS },
      legalEntity: null,
      owners,
      representatives,
      extraDocuments: [],
      consent: consent(),
    });

  const linkedRepresentative = (ownerLocalId: string): SubmittedRepresentative => ({
    localId: 'neu-vertretung',
    fullName: 'Anna Muster',
    linkedOwnerLocalId: ownerLocalId,
    idType: 'PERSONALAUSWEIS',
    idFrontDocumentId: null,
    idBackDocumentId: null,
    identityAssistedFields: [],
  });

  async function openDraft(token: string): Promise<LoadedInviteDraft> {
    const loaded = await loadInviteByRawToken(token);
    if (!loaded.ok) throw new Error('Einladung nicht nutzbar');
    return loaded.invite.draft!;
  }

  const latestInvite = (clientId: string) =>
    owner.gwgOnboardingInvite.findFirstOrThrow({
      where: { clientId },
      orderBy: { createdAt: 'desc' },
    });

  const endMandate = (clientId: string, ended = true) => {
    const form = new FormData();
    form.set('clientId', clientId);
    if (ended) form.set('ended', 'on');
    return setMandateEndAction(null, form);
  };

  /** Beendet das Mandat über die Übergabe; nur die Archivierung des Protokolls ist nachgestellt. */
  async function finishHandover(clientId: string) {
    const { hash } = await inTx((tx) => offboardingSourceTx(tx, actor().session, clientId));
    const prepare = new FormData();
    for (const [name, value] of Object.entries({
      clientId,
      expectedHash: hash,
      endDate: '2026-01-31',
      recipient: 'Beispiel KG, Marktplatz 1',
      handoverNote: 'Fristen übernimmt die Beispiel KG.',
      retentionNote: 'Keine individuellen Ausnahmen bekannt.',
      confirmed: 'on',
    })) {
      prepare.set(name, value);
    }
    expect(await prepareOffboardingAction(null, prepare)).toEqual({ ok: true });
    const run = await owner.mandateOffboarding.findFirstOrThrow({
      where: { clientId },
      include: { documents: true },
    });
    const sourceHash = handoverPreparationHash(run);
    await ohneSchutztrigger(async (tx) => {
      const document = await tx.document.create({
        data: {
          tenantId,
          clientId,
          title: 'Übergabeprotokoll',
          classification: 'GOBD_TAX',
          mimeType: 'application/pdf',
          versions: {
            create: {
              versionNo: 1,
              storageBucket: 'gobd',
              storageKey: `tenants/${tenantId}/none/${randomUUID()}.pdf`,
              sha256: Buffer.alloc(32, 1),
              sizeBytes: 8n,
              createdById: staffId,
              scanStatus: 'CLEAN',
              scanCompletedAt: new Date(),
            },
          },
        },
        include: { versions: true },
      });
      await tx.mandateArtifact.create({
        data: {
          tenantId,
          clientId,
          offboardingId: run.id,
          sourceKey: `offboarding:${run.id}:PROTOCOL`,
          sourceHash,
          generatorVersion: 'test',
          manifest: {},
          kind: 'OFFBOARDING',
          groupKey: 'PROTOCOL',
          classification: 'GOBD_TAX',
          documentId: document.id,
          documentVersionId: document.versions[0]!.id,
          status: 'READY',
          createdBy: staffId,
        },
      });
    });
    const finish = new FormData();
    finish.set('id', run.id);
    finish.set('expectedHash', sourceHash);
    finish.set('confirmed', 'on');
    return finishOffboardingAction(null, finish);
  }

  beforeAll(async () => {
    const [role] = await prisma.$queryRaw<Array<{ name: string }>>`SELECT current_user AS name`;
    expect(role?.name).toBe('taxtronik_app');
    tenantId = (
      await owner.tenant.create({
        data: { slug: `gwg-invite-${randomUUID()}`, name: 'Musterkanzlei' },
      })
    ).id;
    staffId = (
      await owner.staffUser.create({
        data: {
          tenantId,
          email: `${randomUUID()}@example.test`,
          fullName: 'Erika Beispiel',
          passwordHash: 'synthetic',
          isProfessional: true,
          roles: { create: { role: 'ADMIN' } },
        },
      })
    ).id;
    m.session = { user: { tenantId, staffId, roles: ['ADMIN'], permissions: [] } };
    await owner.tenantSetting.create({
      data: { tenantId, key: 'modules', value: { mandateOffboarding: true } },
    });
    await owner.tenantSetting.create({
      data: {
        tenantId,
        key: PRIVACY_NOTICE_SETTING_KEY,
        value: {
          responsibleBody: 'Musterkanzlei, Musterstraße 1, 10115 Berlin',
          dpoContact: 'nicht benannt',
          supervisoryAuthority: 'Musteraufsicht, Berlin',
          privacyContact: 'datenschutz@example.test',
          drittlandServices: 'keine',
        },
      },
    });
    displayRevision = await withSystemContext(tenantId, async (tx) =>
      consentDisplayRevision(
        await renderNoticeForTenantTx(tx, tenantId),
        visibleConsentOptions(await readResolvedConsentOptionsTx(tx, tenantId)),
      ),
    );
  });

  beforeEach(() => {
    m.audit.mockReset();
    m.logError.mockReset();
    m.audit.mockResolvedValue(undefined);
    m.putError = null;
    m.duringPut = undefined;
    m.worker = () => schliesseUploadsAb(owner, tenantId, { speicher: memoryStorage });
  });

  afterAll(async () => {
    // Unveränderliche Test-Belege halten den Tenant; die Trigger ruhen nur hier.
    if (tenantId) {
      await ohneSchutztrigger(async (tx) => {
        await tx.documentVersion.deleteMany({ where: { document: { tenantId } } });
        await tx.storageOrphan.deleteMany({ where: { tenantId } });
        await tx.gwgIdDocument.deleteMany({ where: { check: { client: { tenantId } } } });
        await tx.mandateArtifact.deleteMany({ where: { tenantId } });
        await tx.mandateOffboarding.deleteMany({ where: { tenantId } });
        await tx.document.deleteMany({ where: { tenantId } });
        await tx.auditLog.deleteMany({ where: { tenantId } });
      });
      await owner.tenant.delete({ where: { id: tenantId } });
    }
    await Promise.all([owner.$disconnect(), prisma.$disconnect()]);
  });

  describe('Angaben zu Vertretungen', () => {
    it('behält beim Absenden, was die Kanzlei je Vertretung erfasst hat', async () => {
      const check = await newCheck();
      const representativeId = await addRepresentative(check, 'Max Muster');
      const token = await invite(check);
      const draft = await openDraft(token);
      expect(draft.representatives).toMatchObject([
        { id: representativeId, fullName: 'Max Muster' },
      ]);

      await expect(
        submit(
          token,
          [await submittedOwner(token)],
          [
            linkedRepresentative('neu-1'),
            {
              localId: representativeId,
              fullName: 'Max Muster',
              linkedOwnerLocalId: null,
              ...(await identitySource(token)),
            },
          ],
        ),
      ).resolves.toEqual({ ok: true });

      const stored = await owner.gwgCheck.findUniqueOrThrow({
        where: { id: check.checkId },
        include: { representatives: { orderBy: { position: 'asc' } } },
      });
      expect(stored.representatives).toMatchObject([
        // Doppelrolle: Angaben der verknüpften wirtschaftlich berechtigten Person.
        {
          fullName: 'Anna Muster',
          birthDate: new Date('1980-01-02T00:00:00.000Z'),
          birthPlace: 'Berlin',
          residence: 'Musterstraße 1, Hinterhaus, 10115 Berlin, DE',
          nationality: 'deutsch',
          isPep: false,
        },
        {
          id: representativeId,
          fullName: 'Max Muster',
          ...REPRESENTATIVE,
          birthDate: new Date(`${REPRESENTATIVE.birthDate}T00:00:00.000Z`),
        },
      ]);
      expect(stored.representativeNames).toEqual(['Anna Muster', 'Max Muster']);
    });

    it('übernimmt sie nicht für eine andere Person unter derselben Vertretung', async () => {
      const check = await newCheck();
      const renamedId = await addRepresentative(check, 'Max Muster');
      const sameId = await addRepresentative(check, 'Erika Beispiel');
      const token = await invite(check);

      await expect(
        submit(
          token,
          [await submittedOwner(token)],
          [
            {
              localId: renamedId,
              fullName: 'Moritz Muster',
              linkedOwnerLocalId: null,
              ...(await identitySource(token)),
            },
            {
              localId: sameId,
              fullName: 'erika  Beispiel',
              linkedOwnerLocalId: null,
              ...(await identitySource(token)),
            },
          ],
        ),
      ).resolves.toEqual({ ok: true });

      const stored = await owner.gwgCheck.findUniqueOrThrow({
        where: { id: check.checkId },
        include: { representatives: { orderBy: { position: 'asc' } } },
      });
      expect(stored.representatives).toMatchObject([
        {
          id: renamedId,
          fullName: 'Moritz Muster',
          birthDate: null,
          birthPlace: null,
          residence: null,
          nationality: null,
          isPep: null,
        },
        // Nur Schreibweise des Namens geändert: dieselbe Person.
        {
          id: sameId,
          ...REPRESENTATIVE,
          birthDate: new Date(`${REPRESENTATIVE.birthDate}T00:00:00.000Z`),
        },
      ]);
    });

    it('entwertet den Link, wenn die Kanzlei eine Angabe der Vertretung ändert', async () => {
      const check = await newCheck();
      const representativeId = await addRepresentative(check, 'Max Muster');
      const token = await invite(check);
      const stored = await owner.gwgRepresentative.findUniqueOrThrow({
        where: { id: representativeId },
      });
      await inTx((tx) =>
        updateGwgPersonGeneralTx(
          tx,
          {
            ...check,
            ...REPRESENTATIVE,
            isPep: false,
            representativeId,
            fullName: 'Max Muster',
            expectedRevision: gwgPersonGeneralRevision(stored),
          },
          actor(),
        ),
      );

      await expect(loadInviteByRawToken(token)).resolves.toEqual({
        ok: false,
        error: GENERIC_TOKEN_ERROR,
      });
    });
  });

  it('speichert einen Bruch als Angabe und belegt Anteil und Anschrift der nächsten Einladung unverändert vor', async () => {
    const check = await newCheck();
    const token = await invite(check);
    await expect(
      submit(
        token,
        [await submittedOwner(token, { sharePercent: '1/3' })],
        [linkedRepresentative('neu-1')],
      ),
    ).resolves.toEqual({ ok: true });
    const [stored] = await owner.gwgBeneficialOwner.findMany({
      where: { gwgCheckId: check.checkId },
    });
    expect(stored).toMatchObject({ ownershipPct: null, notes: 'Anteil: 1/3' });

    // Die Kanzlei ergänzt eine Notiz und bittet erneut um Angaben.
    await owner.gwgBeneficialOwner.update({
      where: { id: stored!.id },
      data: { notes: 'Rückfrage gestellt\nAnteil: 1/3' },
    });
    const second = await invite(check);
    const [draftOwner] = (await openDraft(second)).owners;
    expect(draftOwner).toMatchObject({ id: stored!.id, sharePercent: '1/3', ...ADDRESS });

    await expect(
      submit(
        second,
        [
          await submittedOwner(second, {
            localId: stored!.id,
            sharePercent: '12.500 EUR von 25.000 EUR',
          }),
        ],
        [linkedRepresentative(stored!.id)],
      ),
    ).resolves.toEqual({ ok: true });
    await expect(
      owner.gwgBeneficialOwner.findUniqueOrThrow({ where: { id: stored!.id } }),
    ).resolves.toMatchObject({
      ownershipPct: null,
      notes: 'Rückfrage gestellt\nAnteil: 12.500 EUR von 25.000 EUR',
    });
  });

  // GWG-IDENTIFICATION-EVIDENCE-001: Die Personen werden bei jeder Selbstauskunft neu angelegt.
  // Ihre Ausweise verlieren dabei kurz die Zuordnung und erhalten sie mit den Angaben zurück.
  describe('erneute Selbstauskunft und Ausweise', () => {
    const ANNA = {
      fullName: 'Anna Muster',
      birthDate: '1980-01-02',
      birthPlace: 'Berlin',
      nationality: 'deutsch',
      ...ADDRESS,
      sharePercent: '100',
      isPep: false,
    };
    type DraftPerson =
      LoadedInviteDraft['owners'][number] | LoadedInviteDraft['representatives'][number];
    /** Ausweisangaben, wie das Formular sie vorbelegt. */
    const prefilled = (person: DraftPerson) => ({
      idType: person.idType,
      idNumber: person.idNumber,
      idIssuedBy: person.idIssuedBy,
      idIssueDate: person.idIssueDate,
      idExpiryDate: person.idExpiryDate,
      idFrontDocumentId: person.idFront!.documentId,
      idBackDocumentId: person.idBack!.documentId,
      idFrontViewport: person.idFront!.viewport!,
      idBackViewport: person.idBack!.viewport!,
      identityAssistedFields: [],
    });
    type Identity = Partial<ReturnType<typeof prefilled>>;

    /** Reicht den vorbelegten Entwurf ein; `changes` ersetzt Angaben je Person. */
    async function resubmit(
      token: string,
      changes: { owner?: Identity & { fullName?: string }; representative?: Identity } = {},
    ) {
      const { owners, representatives } = await openDraft(token);
      return submit(
        token,
        owners.map((person) => ({
          localId: person.id,
          ...ANNA,
          ...prefilled(person),
          ...changes.owner,
        })),
        representatives.map((person) =>
          person.linkedOwnerId
            ? { ...linkedRepresentative(person.linkedOwnerId), localId: person.id }
            : {
                localId: person.id,
                fullName: person.fullName,
                linkedOwnerLocalId: null,
                ...prefilled(person),
                ...changes.representative,
              },
        ),
      );
    }

    /** Erste Selbstauskunft: getrennte Personen oder eine Person in beiden Rollen. */
    async function submitted(roles: 'getrennt' | 'doppelt'): Promise<Check> {
      const check = await newCheck();
      const token = await invite(check);
      const representative =
        roles === 'doppelt'
          ? linkedRepresentative('neu-1')
          : {
              localId: 'neu-2',
              fullName: 'Max Muster',
              linkedOwnerLocalId: null,
              ...(await identitySource(token)),
            };
      await expect(submit(token, [await submittedOwner(token)], [representative])).resolves.toEqual(
        { ok: true },
      );
      return check;
    }

    const identityRows = (check: Check, superseded = false) =>
      owner.gwgIdDocument.findMany({
        where: {
          gwgCheckId: check.checkId,
          type: { in: ['PERSONALAUSWEIS', 'REISEPASS'] },
          supersededAt: superseded ? { not: null } : null,
        },
        orderBy: { documentId: 'asc' },
      });

    it.each(['getrennt', 'doppelt'] as const)(
      'nimmt die vorbelegten Dateien an (Rollen: %s)',
      async (roles) => {
        const check = await submitted(roles);
        const before = await identityRows(check);
        expect(before).toHaveLength(roles === 'getrennt' ? 4 : 2);

        // Völlig unverändert, danach mit einer berichtigten Nummer.
        await expect(resubmit(await invite(check))).resolves.toEqual({ ok: true });
        expect(await identityRows(check)).toEqual(before);
        const changed = { idNumber: 'L01X00T48' };
        await expect(
          resubmit(await invite(check), { owner: changed, representative: changed }),
        ).resolves.toEqual({ ok: true });
        expect(await identityRows(check)).toEqual(
          before.map((entry) => ({ ...entry, number: 'L01X00T48' })),
        );
        expect(await identityRows(check, true)).toEqual([]);
      },
    );

    // Gegenprüfung 2026-12-23: Wer nur eine Seite austauschte, konnte nie absenden.
    it.each(
      (['owner', 'representative', 'doppelt'] as const).flatMap((person) =>
        (['Rückseite', 'Vorderseite', 'beide Seiten'] as const).map(
          (side) => [side, person] as const,
        ),
      ),
    )('%s ersetzt (%s): löst den bisherigen Ausweis dieser Person ab', async (side, person) => {
      const check = await submitted(person === 'doppelt' ? 'doppelt' : 'getrennt');
      const token = await invite(check);
      const draft = await openDraft(token);
      const shown = person === 'representative' ? draft.representatives[0]! : draft.owners[0]!;
      const before = await identityRows(check);
      const own = [shown.idFront!.documentId, shown.idBack!.documentId];
      const others = before.filter((entry) => !own.includes(entry.documentId!));
      const { idFrontDocumentId, idFrontViewport, idBackDocumentId, idBackViewport } =
        await identitySource(token);
      const replaced = {
        ...(side !== 'Rückseite' && { idFrontDocumentId, idFrontViewport }),
        ...(side !== 'Vorderseite' && { idBackDocumentId, idBackViewport }),
      };
      await expect(
        resubmit(token, {
          [person === 'representative' ? 'representative' : 'owner']: replaced,
        }),
      ).resolves.toEqual({ ok: true });

      const files = [
        side === 'Rückseite' ? own[0]! : idFrontDocumentId,
        side === 'Vorderseite' ? own[1]! : idBackDocumentId,
      ];
      const active = await identityRows(check);
      const current = active.filter((entry) => files.includes(entry.documentId!));
      expect(current).toHaveLength(2);
      expect(active.filter((entry) => !files.includes(entry.documentId!))).toEqual(others);
      const [subject] = before.filter((entry) => own.includes(entry.documentId!));
      const assignment = {
        beneficialOwnerSubjectId: subject!.beneficialOwnerSubjectId,
        representativeSubjectId: subject!.representativeSubjectId,
      };
      for (const entry of current) {
        expect(entry).toMatchObject({ ...assignment, documentSetId: current[0]!.documentSetId });
      }
      expect(current[0]!.documentSetId).not.toBe(subject!.documentSetId);

      // Der bisherige Ausweis bleibt bei seiner Person sichtbar.
      const old = await identityRows(check, true);
      expect(old.map((entry) => entry.documentId)).toEqual(
        own.filter((documentId) => !files.includes(documentId)).sort(),
      );
      for (const entry of old) {
        expect(entry).toMatchObject({
          ...assignment,
          documentSetId: subject!.documentSetId,
          supersededByDocumentSetId: current[0]!.documentSetId,
        });
      }
      await expect(
        owner.auditLog.findFirstOrThrow({
          where: { tenantId, action: 'gwg.onboarding.submit' },
          orderBy: { id: 'desc' },
        }),
      ).resolves.toMatchObject({ after: { supersededIdentityCount: old.length } });

      // Die nächste Einladung zeigt den neuen Ausweis und lässt sich wieder absenden.
      const third = await invite(check);
      const next = await openDraft(third);
      const nextPerson = person === 'representative' ? next.representatives[0]! : next.owners[0]!;
      expect([nextPerson.idFront?.documentId, nextPerson.idBack?.documentId]).toEqual(files);
      await expect(resubmit(third)).resolves.toEqual({ ok: true });
      expect(await identityRows(check)).toEqual(active);
      // Gegenprüfung 2026-12-23: Jede weitere Selbstauskunft nahm alten Ausweisen die Person.
      expect(await identityRows(check, true)).toEqual(old);
    });

    it('erledigt nur die Hinweise zum abgelösten Ausweis', async () => {
      const check = await submitted('getrennt');
      const rows = await identityRows(check);
      await owner.notification.createMany({
        data: rows.map((entry) => ({
          tenantId,
          kind: 'GWG_ID_EXPIRY_SOON' as const,
          title: 'Ausweisdokument läuft bald ab',
          resourceType: 'gwg_id_document',
          resourceId: entry.id,
        })),
      });
      const token = await invite(check);
      const { idBackDocumentId, idBackViewport } = await identitySource(token);
      await expect(
        resubmit(token, { owner: { idBackDocumentId, idBackViewport } }),
      ).resolves.toEqual({ ok: true });

      const [old] = await identityRows(check, true);
      const notices = await owner.notification.findMany({
        where: { resourceId: { in: rows.map((entry) => entry.id) } },
      });
      expect(notices).toHaveLength(4);
      expect(notices.filter((notice) => notice.readAt).map((notice) => notice.resourceId)).toEqual([
        old!.id,
      ]);
    });

    it('ordnet den alten Ausweis keiner anderen Person zu, die unter derselben ID genannt wird', async () => {
      const check = await submitted('getrennt');
      const [previous] = (await openDraft(await invite(check))).owners;
      const token = await invite(check);
      await expect(
        resubmit(token, {
          owner: { fullName: 'Erika Beispiel', ...(await identitySource(token)) },
        }),
      ).resolves.toEqual({ ok: true });
      expect(await identityRows(check, true)).toEqual([]);
      const old = (await identityRows(check)).filter((entry) =>
        [previous!.idFront!.documentId, previous!.idBack!.documentId].includes(entry.documentId!),
      );
      expect(old).toHaveLength(2);
      for (const entry of old) {
        expect(entry).toMatchObject({
          beneficialOwnerSubjectId: null,
          representativeSubjectId: null,
          supersededAt: null,
        });
      }
    });

    /** Geprüfte Datei der Kanzlei in der Akte des Mandanten. */
    function officeDocument(check: Check): Promise<string> {
      return owner.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT set_config('app.current_tenant_id',${tenantId},true), set_config('app.current_actor_id',${staffId},true), set_config('app.current_actor_type','STAFF',true)`;
        const document = await tx.document.create({
          data: {
            tenantId,
            clientId: check.clientId,
            title: 'Neuer Ausweis',
            classification: 'GWG_EVIDENCE',
            mimeType: 'image/png',
            versions: {
              create: {
                versionNo: 1,
                storageBucket: 'gwg',
                storageKey: `tenants/${tenantId}/gwg/${randomUUID()}.png`,
                storageVersionId: randomUUID(),
                sha256: Buffer.alloc(32, 2),
                sizeBytes: 8n,
                createdById: staffId,
                scanStatus: 'CLEAN',
                scanCompletedAt: new Date(),
              },
            },
          },
        });
        return document.id;
      });
    }

    const UNCONFIRMED = {
      identityAssignmentConfirmedAt: null,
      identityAssignmentConfirmedBy: null,
      verifiedAt: null,
    };
    type IdentityRow = Awaited<ReturnType<typeof identityRows>>[number];
    interface OfficeConfirmation {
      intents?: Array<'save' | 'confirm'>;
      /** Stand einer älteren Seite; sonst gilt der jetzt gezeigte. */
      personState?: string;
    }
    const shownSets = (rows: IdentityRow[]) =>
      Object.fromEntries(
        rows.map(({ documentSetId }) => [
          documentSetId,
          gwgIdentityDocumentSetRevision(
            rows.filter((entry) => entry.documentSetId === documentSetId),
          ),
        ]),
      );

    /** Personenstand, den die GwG-Seite jetzt für diese Auswahl zeigt. */
    async function shownPersonState(check: Check, subjectKey: string): Promise<string> {
      const { client, ...people } = await owner.gwgCheck.findUniqueOrThrow({
        where: { id: check.checkId },
        select: {
          client: { select: { name: true, kind: true } },
          representatives: true,
          beneficialOwners: true,
        },
      });
      return identitySubjectOptions({
        clientId: check.clientId,
        clientName: client.name,
        clientKind: client.kind,
        ...people,
      }).find((option) => option.key === subjectKey)!.personState;
    }

    /** Die Kanzlei ordnet den einzigen Ausweis einer Person zu und bestätigt ihn. */
    async function confirmByOffice(
      check: Check,
      rows: IdentityRow[],
      subjectKey: string,
      { intents = ['save', 'confirm'], personState = '' }: OfficeConfirmation = {},
    ) {
      for (const intent of intents) {
        const current = await owner.gwgIdDocument.findMany({
          where: { id: { in: rows.map((entry) => entry.id) } },
        });
        const expectedPersonState = personState || (await shownPersonState(check, subjectKey));
        await inTx((tx) =>
          updateIdentityDocumentSetTx(
            tx,
            {
              ...check,
              intent,
              documentSetId: rows[0]!.documentSetId,
              type: 'PERSONALAUSWEIS',
              subjectKey,
              number: ID_CARD.idNumber,
              issuedBy: ID_CARD.idIssuedBy,
              issueDate: ID_CARD.idIssueDate,
              expiryDate: ID_CARD.idExpiryDate,
              expectedRevision: gwgIdentityDocumentSetRevision(current),
              expectedPersonState,
            },
            actor(),
            NO_IDENTITY_PDF_PAGE_COUNTS,
          ),
        );
      }
    }

    /** Die Kanzlei tauscht den Ausweis der Vertretung gegen eine Datei aus der Akte. */
    async function replaceByOffice(check: Check): Promise<string> {
      const documentId = await officeDocument(check);
      const rows = await identityRows(check);
      const { representativeSubjectId } = rows.find((entry) => entry.representativeSubjectId)!;
      await inTx((tx) =>
        addIdentityDocumentSetTx(
          tx,
          {
            ...check,
            type: 'PERSONALAUSWEIS',
            subjectKey: `representative:${representativeSubjectId}`,
            replacementMode: 'subject',
            shownIdentitySets: shownSets(rows),
            viewports: [],
            documentIds: [documentId],
          },
          actor(),
          NO_IDENTITY_PDF_PAGE_COUNTS,
        ),
      );
      return documentId;
    }

    // Gegenprüfung 2026-12-23: Der abgelöste Ausweis zählte mit, der Link war sofort ungültig.
    it.each(['getrennt', 'doppelt'] as const)(
      'öffnet den Link, nachdem die Kanzlei einen Ausweis ersetzt hat (Rollen: %s)',
      async (roles) => {
        const check = await submitted(roles);
        const outdated = await invite(check);
        const documentId = await replaceByOffice(check);
        await expect(loadInviteByRawToken(outdated)).resolves.toMatchObject({ ok: false });

        const token = await invite(check);
        const draft = await openDraft(token);
        const person = roles === 'doppelt' ? draft.owners[0]! : draft.representatives[0]!;
        expect([person.idFront?.documentId, person.idBack]).toEqual([documentId, null]);
        const { idBackDocumentId, idBackViewport } = await identitySource(token);
        const complete = {
          idNumber: 'L01X00T49',
          idIssuedBy: 'Stadt Berlin',
          idIssueDate: '2025-01-15',
          idExpiryDate: '2035-01-14',
          idBackDocumentId,
          idBackViewport,
        };
        await expect(
          submitDraftWithBack(
            token,
            draft,
            roles === 'doppelt' ? 'owner' : 'representative',
            complete,
          ),
        ).resolves.toEqual({ ok: true });
        const current = (await identityRows(check)).filter((entry) => entry.number === 'L01X00T49');
        expect(current.map((entry) => entry.documentId).sort()).toEqual(
          [documentId, idBackDocumentId].sort(),
        );
        expect(new Set(current.map((entry) => entry.documentSetId)).size).toBe(1);
        expect(await identityRows(check, true)).toHaveLength(2);
      },
    );

    /** Ergänzt die fehlende Rückseite; die übrigen Angaben bleiben vorbelegt. */
    async function submitDraftWithBack(
      token: string,
      draft: LoadedInviteDraft,
      person: 'owner' | 'representative',
      complete: Identity,
    ) {
      const identity = (entry: DraftPerson, own: boolean) =>
        own
          ? {
              idType: entry.idType,
              idFrontDocumentId: entry.idFront!.documentId,
              idFrontViewport: entry.idFront!.viewport!,
              identityAssistedFields: [],
              ...complete,
            }
          : prefilled(entry);
      return submit(
        token,
        draft.owners.map(
          (entry) =>
            ({
              localId: entry.id,
              ...ANNA,
              ...identity(entry, person === 'owner'),
            }) as SubmittedOwner,
        ),
        draft.representatives.map((entry) =>
          entry.linkedOwnerId
            ? { ...linkedRepresentative(entry.linkedOwnerId), localId: entry.id }
            : ({
                localId: entry.id,
                fullName: entry.fullName,
                linkedOwnerLocalId: null,
                ...identity(entry, person === 'representative'),
              } as SubmittedRepresentative),
        ),
      );
    }

    it('belegt abgelöste Rechtsträgernachweise nicht vor und nimmt sie nicht an', async () => {
      const check = await submitted('doppelt');
      const contract = await owner.gwgIdDocument.findFirstOrThrow({
        where: { gwgCheckId: check.checkId, type: 'GESELLSCHAFTSVERTRAG' },
      });
      const extraDocuments = async () => (await openDraft(await invite(check))).extraDocuments;
      expect(await extraDocuments()).toMatchObject([{ documentId: contract.documentId }]);
      await owner.gwgIdDocument.update({
        where: { id: contract.id },
        data: { supersededAt: new Date(), supersededByDocumentSetId: randomUUID() },
      });
      expect(await extraDocuments()).toEqual([]);

      const token = await invite(check);
      const [person] = (await openDraft(token)).owners;
      await expect(
        submit(
          token,
          [{ localId: person!.id, ...ANNA, ...prefilled(person!) }],
          [linkedRepresentative(person!.id)],
          contract.documentId!,
        ),
      ).resolves.toEqual({
        ok: false,
        error: expect.stringMatching(/^Eine Datei steht nicht zur Verfügung/),
      });
    });

    it('stellt bei mehreren aktuellen Ausweisen einer Person keine Einladung aus', async () => {
      const check = await submitted('doppelt');
      await replaceByOffice(check);
      // Altbestand aus der Zeit, als eine Person mehrere aktive Ausweise haben konnte.
      await owner.gwgIdDocument.updateMany({
        where: { gwgCheckId: check.checkId },
        data: { supersededAt: null, supersededByDocumentSetId: null },
      });
      const attempt = await sendInviteAction({
        clientId: check.clientId,
        inviteName: 'Anna Muster',
        inviteEmail: 'anna.muster@example.test',
        gwgCheckId: check.checkId,
      });
      expect(attempt).toEqual({
        ok: false,
        errorCode: 'CONFLICT',
        error:
          'Für mindestens eine Person sind mehrere aktuelle Ausweise hinterlegt. Es wurde keine Einladung versendet; der aktuelle Stand wird nachgeladen. Bitte zuerst nicht zugeordnete Ausweise ihrer Person zuordnen und je Person einen Ausweis als aktuell festlegen.',
      });
      await expect(
        owner.gwgOnboardingInvite.count({
          where: { clientId: check.clientId, status: 'PENDING' },
        }),
      ).resolves.toBe(0);
    });

    // Gegenprüfung 2026-12-23: Die Sperre verwies auf das Festlegen, das hier nicht geht.
    it('nennt bei zu vielen Dateien die überzählige und lädt nach dem Lösen wieder ein', async () => {
      const check = await submitted('doppelt');
      const rows = await identityRows(check);
      // Altbestand: Heute lässt die Anwendung höchstens zwei Dateien je Ausweis zu.
      const {
        id: _id,
        viewports: _viewports,
        identityAssistedFields: _assisted,
        ...shared
      } = rows[0]! as IdentityRow & { identityAssistedFields?: unknown };
      const extra = await owner.gwgIdDocument.create({
        data: { ...shared, documentId: await officeDocument(check), notes: null },
      });
      const attempt = () =>
        sendInviteAction({
          clientId: check.clientId,
          inviteName: 'Anna Muster',
          inviteEmail: 'anna.muster@example.test',
          gwgCheckId: check.checkId,
        });
      await expect(attempt()).resolves.toEqual({
        ok: false,
        errorCode: 'CONFLICT',
        error:
          'Mindestens ein aktueller Ausweis hat mehr als zwei Dateien. Es wurde keine Einladung versendet; der aktuelle Stand wird nachgeladen. Bitte zuerst die Zuordnung der überzähligen Datei entfernen.',
      });

      const shownIdentitySets = shownSets(await identityRows(check));
      await inTx((tx) =>
        removeGwgEvidenceLinkTx(
          tx,
          { ...check, gwgIdDocumentId: extra.id, shownIdentitySets },
          actor(),
        ),
      );
      await expect(attempt()).resolves.toMatchObject({ ok: true });
    });

    // Gegenprüfung 2026-12-23: Eine unveränderte Einreichung löste die ergänzte Datei ab.
    it('behält eine Datei, die die Kanzlei neben einem beidseitigen PDF ergänzt hat', async () => {
      const check = await newCheck();
      const token = await invite(check);
      const source = await identitySource(token);
      const half = { ...source.idFrontViewport, height: 0.5 };
      await expect(
        submit(
          token,
          [
            await submittedOwner(token, {
              ...source,
              idFrontViewport: half,
              idBackDocumentId: source.idFrontDocumentId,
              idBackViewport: { ...half, side: 'back', y: 0.5 },
            }),
          ],
          [linkedRepresentative('neu-1')],
        ),
      ).resolves.toEqual({ ok: true });
      const rows = await identityRows(check);
      expect(rows).toHaveLength(1);
      await inTx(async (tx) =>
        extendIdentityDocumentSetTx(
          tx,
          {
            ...check,
            targetDocumentSetId: rows[0]!.documentSetId,
            documentIds: [await officeDocument(check)],
            shownIdentitySets: shownSets(rows),
          },
          actor(),
        ),
      );
      const before = await identityRows(check);
      expect(before).toHaveLength(2);

      await expect(resubmit(await invite(check))).resolves.toEqual({ ok: true });
      expect(await identityRows(check)).toEqual(before);
      await expect(
        resubmit(await invite(check), { owner: { idNumber: 'L01X00T48' } }),
      ).resolves.toEqual({ ok: true });
      expect(await identityRows(check)).toEqual(
        before.map((entry) => ({ ...entry, number: 'L01X00T48' })),
      );
      expect(await identityRows(check, true)).toEqual([]);

      // Erst ein Austausch beginnt einen neuen Ausweis.
      const third = await invite(check);
      const { idBackDocumentId, idBackViewport } = await identitySource(third);
      const idFrontViewport = { ...half, height: 1 };
      await expect(
        resubmit(third, { owner: { idFrontViewport, idBackDocumentId, idBackViewport } }),
      ).resolves.toEqual({ ok: true });
      expect((await identityRows(check, true)).map((entry) => entry.documentId)).toEqual(
        before
          .map((entry) => entry.documentId)
          .filter((documentId) => documentId !== rows[0]!.documentId),
      );
    });

    // Gegenprüfung 2026-12-23: Beides ging mit jeder weiteren Selbstauskunft verloren.
    it('lässt einem schon abgelösten Ausweis Person und Bestätigung', async () => {
      const check = await submitted('doppelt');
      const rows = await identityRows(check);
      await confirmByOffice(check, rows, `representative:${rows[0]!.representativeSubjectId}`);
      await replaceByOffice(check);
      const old = await identityRows(check, true);
      expect(old).toHaveLength(2);
      for (const entry of old) {
        expect(entry.representativeSubjectId).toBe(rows[0]!.representativeSubjectId);
        expect(entry.identityAssignmentConfirmedAt).toBeInstanceOf(Date);
        expect(entry.identityAssignmentConfirmedBy).toBe(staffId);
      }

      const token = await invite(check);
      const { idBackDocumentId, idBackViewport } = await identitySource(token);
      await expect(
        submitDraftWithBack(token, await openDraft(token), 'owner', {
          idNumber: 'L01X00T49',
          idIssuedBy: 'Stadt Berlin',
          idIssueDate: '2025-01-15',
          idExpiryDate: '2035-01-14',
          idBackDocumentId,
          idBackViewport,
        }),
      ).resolves.toEqual({ ok: true });
      expect(await identityRows(check, true)).toEqual(old);

      // Geänderte Angaben entwerten die Bestätigung wie bei einer Änderung durch die Kanzlei.
      const next = await invite(check);
      const [person] = (await openDraft(next)).owners;
      await expect(
        submit(
          next,
          [{ localId: person!.id, ...ANNA, ...prefilled(person!), birthPlace: 'Hamburg' }],
          [linkedRepresentative(person!.id)].map((entry) => ({
            ...entry,
            localId: rows[0]!.representativeSubjectId!,
          })),
        ),
      ).resolves.toEqual({ ok: true });
      expect(await identityRows(check, true)).toEqual(
        old.map((entry) => ({ ...entry, ...UNCONFIRMED })),
      );
    });

    // Gegenprüfung 2026-12-23: Die alten Ausweise wechselten mit der Rolle auf die andere Kennung
    // der Person und verloren dabei ihre Bestätigung.
    it.each([
      ['owner', 'hinzukommt und wieder endet'],
      ['representative', 'getrennt von der anderen weiterläuft'],
    ] as const)(
      'lässt alten Ausweisen auf der ID %s die Bestätigung, wenn eine Rolle %s',
      async (side, _verlauf) => {
        const ownerSide = side === 'owner';
        const check = await submitted(ownerSide ? 'getrennt' : 'doppelt');
        const rows = (await identityRows(check)).filter(
          (entry) => !ownerSide || entry.beneficialOwnerSubjectId,
        );
        const [{ beneficialOwnerSubjectId, representativeSubjectId }] = rows as [IdentityRow];
        const subjectId = (beneficialOwnerSubjectId ?? representativeSubjectId)!;
        await confirmByOffice(check, rows, `${side}:${subjectId}`);
        const replacing = await invite(check);
        await expect(
          resubmit(replacing, { owner: await identitySource(replacing) }),
        ).resolves.toEqual({ ok: true });
        const old = await identityRows(check, true);
        expect(old).toHaveLength(2);
        for (const entry of old) {
          expect(entry).toMatchObject({ beneficialOwnerSubjectId, representativeSubjectId });
          expect(entry.identityAssignmentConfirmedAt).toBeInstanceOf(Date);
        }

        const submitRoles = async (own: 'verknüpft' | 'getrennt') => {
          const token = await invite(check);
          const { owners, representatives } = await openDraft(token);
          const anna = owners[0]!;
          const others = representatives
            .filter((person) => !person.linkedOwnerId)
            .map((person) => ({
              localId: person.id,
              fullName: person.fullName,
              linkedOwnerLocalId: null,
              ...prefilled(person),
            }));
          const second =
            own === 'verknüpft'
              ? [linkedRepresentative(anna.id)]
              : ownerSide
                ? []
                : [
                    {
                      localId: subjectId,
                      fullName: 'Anna Muster',
                      linkedOwnerLocalId: null,
                      ...(await identitySource(token)),
                    },
                  ];
          await expect(
            submit(
              token,
              [{ localId: anna.id, ...ANNA, ...prefilled(anna) }],
              [...others, ...second],
            ),
          ).resolves.toEqual({ ok: true });
          expect(await identityRows(check, true)).toEqual(old);
        };
        if (ownerSide) await submitRoles('verknüpft');
        await submitRoles('getrennt');
      },
    );

    // Gegenprüfung 2026-12-23: Den Ausweis natürlicher Personen ordnet die Kanzlei dem Mandanten
    // zu. Das Formular zeigte ihn dann nicht, und ein neuer löste ihn nicht ab.
    describe('natürliche Person als Mandant', () => {
      const confirmed = async (check: Check) => {
        const [result] = await owner.$queryRaw<Array<{ confirmed: boolean }>>`
          SELECT app.gwg_check_has_confirmed_identity(${check.checkId}::uuid) AS confirmed`;
        return result!.confirmed;
      };

      async function naturalCheck(): Promise<Check & { rows: IdentityRow[] }> {
        const check = await newCheck({ kind: 'NATPERS', name: 'Anna Muster' });
        const token = await invite(check);
        await expect(submitNatural(token, [await submittedOwner(token)])).resolves.toEqual({
          ok: true,
        });
        await confirmByOffice(check, await identityRows(check), `client:${check.clientId}`);
        const rows = await identityRows(check);
        expect(rows.map((entry) => entry.naturalClientSubjectId)).toEqual([
          check.clientId,
          check.clientId,
        ]);
        await expect(confirmed(check)).resolves.toBe(true);
        return { ...check, rows };
      }

      // Der offene Entwurf behält beim Wechsel der Mandantenart die Vertretungen des
      // Rechtsträgers; das Formular scheiterte an ihnen.
      it('GWG-REPRESENTATIVE-AUTHORITY-001: nimmt die Selbstauskunft nach dem Wechsel vom Rechtsträger an', async () => {
        const check = await newCheck();
        await addRepresentative(check, 'Erika Beispiel');
        await inTx(async (tx) => {
          await tx.client.update({
            where: { id: check.clientId },
            data: { kind: 'NATPERS', name: 'Anna Muster' },
          });
          await requireGwgReverificationTx(tx, { tenantId, clientId: check.clientId });
        });
        const token = await invite(check);
        const loaded = await loadInviteByRawToken(token);
        if (!loaded.ok) throw new Error('Einladung nicht nutzbar');
        const { client, draft } = loaded.invite;
        expect(draft!.representatives).toMatchObject([{ fullName: 'Erika Beispiel' }]);
        const { representatives } = initialWizardState({
          savedDraft: null,
          initialDraft: draft,
          client,
          inviteName: 'Anna Muster',
        });
        expect(representatives).toEqual([]);
        // Abgesendet wird, was das Formular daraus gemacht hat.
        const submitted = representatives.map(({ id, fullName }) => ({
          ...linkedRepresentative(''),
          localId: id,
          fullName,
          linkedOwnerLocalId: null,
        }));
        await expect(
          submitNatural(token, [await submittedOwner(token)], undefined, submitted),
        ).resolves.toEqual({ ok: true });
        const stored = await owner.gwgCheck.findUniqueOrThrow({
          where: { id: check.checkId },
          include: { beneficialOwners: true, representatives: true },
        });
        expect(stored).toMatchObject({
          representativeNames: [],
          representatives: [],
          beneficialOwners: [{ fullName: 'Anna Muster' }],
        });
      });

      it('belegt den zugeordneten Ausweis vor und lässt die Zuordnung stehen', async () => {
        const { rows, ...check } = await naturalCheck();
        const token = await invite(check);
        const [person] = (await openDraft(token)).owners;
        expect(person).toMatchObject({ fullName: 'Anna Muster', idNumber: ID_CARD.idNumber });
        await expect(
          submitNatural(token, [{ localId: person!.id, ...ANNA, ...prefilled(person!) }]),
        ).resolves.toEqual({ ok: true });
        expect(await identityRows(check)).toEqual(
          rows.map((entry) => ({ ...entry, ...UNCONFIRMED })),
        );
        await expect(confirmed(check)).resolves.toBe(false);
      });

      it.each([
        ['mit unverändertem Namen', 'Anna Muster'],
        ['mit überall geändertem Namen', 'Anna Beispiel'],
      ])('löst ihn bei anderen Dateien ab (%s)', async (_label, fullName) => {
        const { rows, ...check } = await naturalCheck();
        const token = await invite(check);
        const [person] = (await openDraft(token)).owners;
        const next = { ...(await submittedOwner(token)), localId: person!.id, fullName };
        await expect(submitNatural(token, [next], fullName)).resolves.toEqual({ ok: true });

        const current = await identityRows(check);
        expect(current.map((entry) => entry.documentId).sort()).toEqual(
          [next.idFrontDocumentId, next.idBackDocumentId].sort(),
        );
        for (const entry of current) {
          expect(entry).toMatchObject({
            naturalClientSubjectId: null,
            beneficialOwnerSubjectId: person!.id,
            verifiedAt: null,
          });
        }
        // Der alte Ausweis bleibt beim Mandanten; bestätigt ist er nur für denselben Namen.
        const old = await identityRows(check, true);
        expect(old).toEqual(
          rows.map((entry) => ({
            ...entry,
            ...(fullName !== 'Anna Muster' && UNCONFIRMED),
            supersededAt: expect.any(Date),
            supersededByDocumentSetId: current[0]!.documentSetId,
          })),
        );
        await expect(confirmed(check)).resolves.toBe(false);

        // Nach der Zuordnung durch die Kanzlei gilt der neue, und die nächste Einladung geht.
        await confirmByOffice(check, current, `client:${check.clientId}`);
        await expect(confirmed(check)).resolves.toBe(true);
        const third = await invite(check);
        const [again] = (await openDraft(third)).owners;
        expect(again!.idFront?.documentId).toBe(next.idFrontDocumentId);
        await expect(
          submitNatural(
            third,
            [{ localId: again!.id, ...ANNA, fullName, ...prefilled(again!) }],
            fullName,
          ),
        ).resolves.toEqual({ ok: true });
        expect(await identityRows(check, true)).toEqual(old);
      });

      // Schon früher abgelöste behielten sie; bestätigt waren sie nur für den alten Namen.
      it.each(['Selbstauskunft', 'Kanzlei'] as const)(
        'nimmt allen alten Ausweisen die Bestätigung, wenn der Name wechselt (%s)',
        async (source) => {
          const { rows, ...check } = await naturalCheck();
          const submitNext = async (fullName: string) => {
            const token = await invite(check);
            const [person] = (await openDraft(token)).owners;
            const next = { ...(await submittedOwner(token)), localId: person!.id, fullName };
            await expect(submitNatural(token, [next], fullName)).resolves.toEqual({ ok: true });
          };
          await submitNext('Anna Muster');
          await confirmByOffice(check, await identityRows(check), `client:${check.clientId}`);
          const old = await identityRows(check, true);
          expect(old.map((entry) => entry.verifiedAt)).toEqual(
            rows.map((entry) => entry.verifiedAt),
          );

          if (source === 'Selbstauskunft') await submitNext('Anna Beispiel');
          else {
            const change = (data: { street?: string; name?: string }) =>
              inTx(async (tx) => {
                await tx.client.update({ where: { id: check.clientId }, data });
                await requireGwgReverificationTx(tx, { tenantId, clientId: check.clientId });
              });
            // Eine neue Anschrift lässt den Verlauf stehen.
            await change({ street: 'Marktplatz 7' });
            expect(await identityRows(check, true)).toEqual(old);
            await change({ name: 'Anna Beispiel' });
          }
          const after = await identityRows(check, true);
          expect(after).toHaveLength(source === 'Selbstauskunft' ? 4 : 2);
          for (const entry of after)
            expect(entry).toMatchObject({ ...UNCONFIRMED, naturalClientSubjectId: check.clientId });
        },
      );

      // Die Seite zeigt die erfassten Personenangaben; bestätigt wurde ohne Vergleich mit ihnen.
      it('bestätigt nur gegen die gezeigten Personenangaben', async () => {
        const { rows: _, ...check } = await naturalCheck();
        const subjectKey = `client:${check.clientId}`;
        const personState = await shownPersonState(check, subjectKey);
        const token = await invite(check);
        const [person] = (await openDraft(token)).owners;
        await expect(
          submitNatural(token, [
            { localId: person!.id, ...ANNA, birthDate: '1985-05-05', ...prefilled(person!) },
          ]),
        ).resolves.toEqual({ ok: true });
        const current = await identityRows(check);
        await anwendungAbgewiesen(
          confirmByOffice(check, current, subjectKey, { intents: ['confirm'], personState }),
          /Angaben der zugeordneten Person wurden zwischenzeitlich geändert/,
        );
        await confirmByOffice(check, current, subjectKey, { intents: ['confirm'] });
        await expect(confirmed(check)).resolves.toBe(true);
      });

      it('nimmt ihm die Bestätigung, wenn niemand wie der Mandant heißt', async () => {
        const { rows, ...check } = await naturalCheck();
        const token = await invite(check);
        await expect(
          submitNatural(token, [await submittedOwner(token, { fullName: 'Erika Beispiel' })]),
        ).resolves.toEqual({ ok: true });
        const kept = (await identityRows(check)).filter((entry) => entry.naturalClientSubjectId);
        expect(kept).toEqual(rows.map((entry) => ({ ...entry, ...UNCONFIRMED })));
        await expect(confirmed(check)).resolves.toBe(false);
        const [person] = (await openDraft(await invite(check))).owners;
        expect(person!.idFront?.documentId).not.toBe(rows[0]!.documentId);
      });
    });
  });

  it('schließt die Einreichung ab, wenn die Benachrichtigung in der Datenbank scheitert', async () => {
    const check = await newCheck();
    const token = await invite(check);
    const failing = [
      `CREATE FUNCTION public.probe_hinweisfehler() RETURNS trigger LANGUAGE plpgsql
         AS $$ BEGIN RAISE division_by_zero; END $$`,
      `CREATE TRIGGER probe_hinweisfehler BEFORE INSERT ON public.notification
         FOR EACH ROW WHEN (NEW.tenant_id = '${tenantId}')
         EXECUTE FUNCTION public.probe_hinweisfehler()`,
    ];
    await mitAdminVerbindung(async (admin) => {
      for (const statement of failing) await admin.$executeRawUnsafe(statement);
      try {
        await expect(
          submit(token, [await submittedOwner(token)], [linkedRepresentative('neu-1')]),
        ).resolves.toEqual({ ok: true });
      } finally {
        await admin.$executeRawUnsafe('DROP FUNCTION public.probe_hinweisfehler() CASCADE');
      }
    });
    expect(m.logError).toHaveBeenCalledWith(
      expect.objectContaining({ component: 'gwg-onboarding-submit', clientId: check.clientId }),
      'GwG onboarding submit notification failed',
    );

    const submitted = await latestInvite(check.clientId);
    expect(submitted.status).toBe('SUBMITTED');
    await expect(
      owner.gwgBeneficialOwner.count({ where: { gwgCheckId: check.checkId } }),
    ).resolves.toBe(1);
    // Die Einwilligung folgt erst nach der Benachrichtigung und ist mit gespeichert.
    await expect(owner.clientConsent.count({ where: { clientId: check.clientId } })).resolves.toBe(
      1,
    );
    await expect(
      owner.notification.count({ where: { tenantId, resourceId: submitted.id } }),
    ).resolves.toBe(0);
  });

  // Prüfung 2026-12-25: Ein veraltetes Fenster übermittelte ohne die neueren Angaben und
  // löschte sie; dieselbe Speicherung nach verlorener Antwort galt als fremde Änderung.
  describe('Zwischenstand und zwei Geräte', () => {
    const payload = (...names: string[]) =>
      buildDraftPayload({
        step: 3,
        reached: 4,
        master: { companyName: 'Max Beispiel GmbH', ...ADDRESS },
        owners: names.map((name, index) => ({ ...emptyOwner(name), id: `owner-${index + 1}` })),
        representatives: [],
        extraDocs: [],
        noRegisterEntry: true,
      });
    const save = (token: string, revision: number, ...names: string[]) =>
      saveOnboardingDraftAction({ token, revision, payload: payload(...names) });
    const storedDraft = async (clientId: string) =>
      owner.gwgOnboardingDraft.findUnique({
        where: { inviteId: (await latestInvite(clientId)).id },
      });

    it('nimmt eine Einreichung nur auf dem aktuellen Zwischenstand an', async () => {
      const check = await newCheck();
      const token = await invite(check);
      const send = async (draftRevision: number) =>
        submit(
          token,
          [await submittedOwner(token)],
          [linkedRepresentative('neu-1')],
          undefined,
          draftRevision,
        );
      await expect(save(token, 0, 'Anna Muster')).resolves.toMatchObject({ ok: true, revision: 1 });
      await expect(save(token, 1, 'Anna Muster', 'Berta Muster')).resolves.toMatchObject({
        ok: true,
        revision: 2,
      });

      for (const outdated of [1, 0]) {
        await expect(send(outdated)).resolves.toEqual({
          ok: false,
          conflict: true,
          error: expect.stringMatching(/anderen Gerät geändert.*nichts übermittelt/),
        });
      }
      await expect(latestInvite(check.clientId)).resolves.toMatchObject({
        status: 'STARTED',
        submittedAt: null,
      });
      await expect(storedDraft(check.clientId)).resolves.toMatchObject({
        revision: 2,
        payload: { owners: [{ fullName: 'Anna Muster' }, { fullName: 'Berta Muster' }] },
      });
      await expect(
        owner.gwgBeneficialOwner.count({ where: { gwgCheckId: check.checkId } }),
      ).resolves.toBe(0);

      await expect(send(2)).resolves.toEqual({ ok: true });
      await expect(storedDraft(check.clientId)).resolves.toBeNull();
    });

    it('meldet den Konflikt auch, wenn das andere Gerät ein Ausweisfoto ersetzt hat', async () => {
      const check = await newCheck();
      const token = await invite(check);
      const person = await submittedOwner(token);
      const contract = await upload(token, 'EXTRA');
      const send = (draftRevision: number, submitted = person) =>
        submit(
          token,
          [submitted],
          [linkedRepresentative('neu-1')],
          contract.documentId,
          draftRevision,
        );
      await expect(save(token, 0, 'Anna Muster')).resolves.toMatchObject({ revision: 1 });
      await expect(
        discardOnboardingUploadAction({ token, documentId: person.idFrontDocumentId }),
      ).resolves.toEqual({ ok: true });
      const front = await upload(token);
      await expect(save(token, 1, 'Anna Beispiel')).resolves.toMatchObject({ revision: 2 });

      await expect(send(1)).resolves.toMatchObject({ ok: false, conflict: true });
      // Auf dem aktuellen Stand bleibt es bei der Meldung zum Dokument.
      await expect(send(2)).resolves.toEqual({
        ok: false,
        error: expect.stringMatching(/^Eine Datei steht nicht zur Verfügung/),
      });
      await expect(latestInvite(check.clientId)).resolves.toMatchObject({ submittedAt: null });
      await expect(storedDraft(check.clientId)).resolves.toMatchObject({ revision: 2 });

      await expect(
        send(2, {
          ...person,
          idFrontDocumentId: front.documentId!,
          idFrontViewport: fullIdentityViewport(front.versionId!, 'front'),
        }),
      ).resolves.toEqual({ ok: true });
    });

    it('bestätigt die Wiederholung desselben Standes und meldet nur fremden Inhalt', async () => {
      const check = await newCheck();
      const token = await invite(check);
      const first = await save(token, 0, 'Anna Muster');
      expect(first).toMatchObject({ ok: true, revision: 1 });
      await expect(save(token, 0, 'Anna Muster')).resolves.toEqual(first);
      await expect(save(token, 0, 'Berta Muster')).resolves.toMatchObject({ conflict: true });

      const second = await save(token, 1, 'Anna Beispiel');
      expect(second).toMatchObject({ ok: true, revision: 2 });
      await expect(save(token, 1, 'Anna Beispiel')).resolves.toEqual(second);
      await expect(save(token, 1, 'Berta Muster')).resolves.toMatchObject({ conflict: true });
      await expect(storedDraft(check.clientId)).resolves.toMatchObject({
        revision: 2,
        payload: { owners: [{ fullName: 'Anna Beispiel' }] },
      });
    });
  });

  describe('Mandatsende', () => {
    it('widerruft offene Einladungen und verweigert neue, bis das Mandat wieder läuft', async () => {
      const check = await newCheck();
      const token = await invite(check);
      const owners = [await submittedOwner(token)];

      await expect(endMandate(check.clientId)).resolves.toMatchObject({ ok: true });

      await expect(latestInvite(check.clientId)).resolves.toMatchObject({
        status: 'CANCELLED',
        cancellationReason: 'Mandat beendet',
        cancelledByStaff: staffId,
        tokenHash: '',
      });
      expect(m.audit).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({
          action: 'client.mandate.end',
          after: expect.objectContaining({ cancelledGwgInvites: 1 }),
        }),
      );
      await expect(loadInviteByRawToken(token)).resolves.toEqual({
        ok: false,
        error: GENERIC_TOKEN_ERROR,
      });
      await expect(upload(token)).resolves.toEqual({ ok: false, error: GENERIC_TOKEN_ERROR });
      await expect(
        submitOnboardingAction({
          token,
          draftRevision: 0,
          master: { companyName: 'Max Beispiel GmbH', ...ADDRESS },
          legalEntity: { noRegisterEntry: true },
          owners,
          representatives: [linkedRepresentative('neu-1')],
          extraDocuments: [],
          consent: {
            noticeAcknowledged: true,
            signedByName: 'Anna Muster',
            selections: consentForNewDeclaration(),
            displayRevision,
          },
        }),
      ).resolves.toEqual({ ok: false, error: GENERIC_TOKEN_ERROR });

      await expect(
        sendInviteAction({
          clientId: check.clientId,
          inviteName: 'Anna Muster',
          inviteEmail: 'anna.muster@example.test',
          gwgCheckId: check.checkId,
        }),
      ).resolves.toEqual({ ok: false, error: MANDATE_ENDED, errorCode: 'CONFLICT' });

      await expect(endMandate(check.clientId, false)).resolves.toMatchObject({ ok: true });
      await expect(invite(check)).resolves.toEqual(expect.any(String));
      // Die Wiederaufnahme belebt den alten Link nicht.
      await expect(loadInviteByRawToken(token)).resolves.toMatchObject({ ok: false });
    });

    it('widerruft offene Einladungen auch mit dem Abschluss der Mandatsübergabe', async () => {
      const check = await newCheck();
      const token = await invite(check);

      await expect(finishHandover(check.clientId)).resolves.toMatchObject({ ok: true });

      await expect(latestInvite(check.clientId)).resolves.toMatchObject({
        status: 'CANCELLED',
        cancellationReason: 'Mandat beendet',
        tokenHash: '',
      });
      await expect(loadInviteByRawToken(token)).resolves.toEqual({
        ok: false,
        error: GENERIC_TOKEN_ERROR,
      });
      await expect(
        sendInviteAction({
          clientId: check.clientId,
          inviteName: 'Anna Muster',
          inviteEmail: 'anna.muster@example.test',
          gwgCheckId: check.checkId,
        }),
      ).resolves.toEqual({ ok: false, error: MANDATE_ENDED, errorCode: 'CONFLICT' });
    });

    it('entwertet eine noch offene Einladung aus der Zeit vor dieser Regel beim Öffnen', async () => {
      const check = await newCheck();
      const token = await invite(check);
      await owner.client.update({
        where: { id: check.clientId },
        data: { mandateEndedAt: new Date() },
      });

      await expect(loadInviteByRawToken(token)).resolves.toEqual({
        ok: false,
        error: GENERIC_TOKEN_ERROR,
      });
      await expect(latestInvite(check.clientId)).resolves.toMatchObject({ status: 'CANCELLED' });
    });
  });

  describe('Virenprüfung und gescheiterter Upload', () => {
    const documents = (clientId: string) =>
      owner.document.findMany({
        where: { clientId },
        select: { versions: { select: { scanStatus: true } } },
      });

    it('legt den Upload in den Eingang; geprüft und gespeichert ist er erst durch den Worker', async () => {
      const check = await newCheck();
      const token = await invite(check);
      const vorher = new Set(memoryStorage.objects.keys());
      const neue = () => [...memoryStorage.objects.keys()].filter((key) => !vorher.has(key));
      m.duringPut = async () => expect(await documents(check.clientId)).toEqual([]);
      const pruefen = m.worker!;
      m.worker = async () => {
        expect(await documents(check.clientId)).toEqual([
          { versions: [{ scanStatus: 'PENDING' }] },
        ]);
        expect(neue()).toEqual([expect.stringMatching(`^eingang/tenants/${tenantId}/gwg/`)]);
        await pruefen();
      };

      await expect(upload(token)).resolves.toMatchObject({ ok: true });
      await expect(documents(check.clientId)).resolves.toEqual([
        { versions: [{ scanStatus: 'CLEAN' }] },
      ]);
      expect(neue()).toEqual([expect.stringMatching(`^gwg/tenants/${tenantId}/gwg/`)]);
    });

    it('verwirft eine Datei, die der Worker abweist, und meldet es sofort', async () => {
      const check = await newCheck();
      const token = await invite(check);
      m.worker = () => schliesseUploadsAb(owner, tenantId, { abweisen: true });

      await expect(upload(token)).resolves.toEqual({
        ok: false,
        error: expect.stringMatching(/^Die Virenprüfung hat die Datei nicht freigegeben/),
      });
      await expect(documents(check.clientId)).resolves.toEqual([]);
    });

    it('nimmt die Einreichung erst an, wenn alle Dateien geprüft sind', async () => {
      const check = await newCheck();
      const token = await invite(check);
      const pruefen = m.worker!;
      const person = await submittedOwner(token);
      m.worker = undefined;
      const vertrag = await upload(token, 'EXTRA');
      const absenden = () =>
        submit(token, [person], [linkedRepresentative('neu-1')], vertrag.documentId);

      await expect(absenden()).resolves.toEqual({
        ok: false,
        error: expect.stringMatching(/^Die Virenprüfung Ihrer Dateien läuft noch/),
      });
      await pruefen();
      await expect(absenden()).resolves.toEqual({ ok: true });
    });

    it('hängt nach einem parallel abgeschlossenen Absenden nichts mehr an die Einladung', async () => {
      const check = await newCheck();
      const token = await invite(check);
      // Zwischen Vorprüfung und Eintrag sendet dieselbe Person das Formular ab.
      m.duringPut = async () => {
        const { count } = await owner.gwgOnboardingInvite.updateMany({
          where: { clientId: check.clientId, status: { in: ['PENDING', 'STARTED'] } },
          data: { status: 'SUBMITTED', submittedAt: new Date() },
        });
        expect(count).toBe(1);
      };

      await expect(upload(token)).resolves.toMatchObject({ ok: false });
      await expect(documents(check.clientId)).resolves.toEqual([]);
    });

    it('trägt nichts ein, wenn der Speicher den Upload nicht annimmt', async () => {
      const check = await newCheck();
      const token = await invite(check);
      m.putError = new Error('socket hang up');

      await expect(upload(token)).resolves.toMatchObject({ ok: false });
      await expect(documents(check.clientId)).resolves.toEqual([]);
    });
  });
});
