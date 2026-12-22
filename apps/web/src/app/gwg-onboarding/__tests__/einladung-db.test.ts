// Fachkatalog: GWG-SELF-ONBOARDING-001
// Fachkatalog: GWG-BENEFICIAL-OWNERS-001
// Fachkatalog: GWG-REVERIFICATION-VALIDITY-001
// Fachkatalog: GWG-REPRESENTATIVE-AUTHORITY-001
// Fachkatalog: CLIENT-MANDATE-LIFECYCLE-001
// Fachkatalog: CLIENT-OFFBOARDING-001
// Fachkatalog: DOC-UPLOAD-JOURNAL-001
// Weg einer GwG-Einladung gegen PostgreSQL: ausstellen, öffnen, hochladen,
// absenden und mit dem Mandat beenden. Es laufen die echten Actions als
// taxtronik_app; nur Sitzung, Rate-Limit, Mailversand und Dateispeicher sind
// ersetzt.
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { TxClient } from '@taxtronik/db';
import type { StaffSession } from '@/server/auth/staff';

const m = vi.hoisted(() => ({
  session: null as unknown,
  audit: vi.fn(),
  putError: null as Error | null,
  /** Läuft, während die Datei im Speicher abgelegt wird. */
  duringPut: undefined as (() => Promise<void>) | undefined,
  failFinalize: false,
  failNotification: false,
}));
vi.mock('next/headers', () => ({ headers: async () => new Headers() }));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));
vi.mock('@/server/auth/staff', () => ({ staffAuth: async () => m.session }));
vi.mock('@/server/auth/revocation', () => ({ revokeAllSessions: async () => undefined }));
vi.mock('@/server/container', () => ({ evidenceService: { record: m.audit } }));
vi.mock('@/server/logger', () => ({
  log: { error: vi.fn(), warn: vi.fn(), info: vi.fn(), debug: vi.fn() },
}));
vi.mock('@/server/rate-limit', () => ({
  checkRateLimit: async () => ({ ok: true }),
  checkIpOrGlobalLimit: async () => ({ ok: true }),
  getClientIp: () => '192.0.2.1',
}));
vi.mock('@/server/mail/outbox', () => ({
  enqueueDirectMailTx: vi.fn(),
  kickMailOutboxDelivery: vi.fn(),
}));
vi.mock('@/server/n8n/emit', () => ({ emitN8nEvent: vi.fn() }));
vi.mock('@/server/client-assistance/outputs', () => ({ readAssistanceBytes: vi.fn() }));
vi.mock('@taxtronik/storage', async (importOriginal) => {
  const memory = await import('@/server/inbox/__tests__/inbox-memory-storage');
  return {
    ...(await importOriginal<typeof import('@taxtronik/storage')>()),
    recoverPreparedBytesCommit: memory.recoverPreparedBytesCommit,
    fetchVerifiedObjectBytes: memory.fetchVerifiedObjectBytes,
    prepareBytesCommitWithTier: async (
      input: Parameters<typeof memory.prepareBytesCommitWithTier>[0],
    ) => ({ ...(await memory.prepareBytesCommitWithTier(input)), detectedMime: 'image/png' }),
    commitPreparedBytes: async (input: Parameters<typeof memory.commitPreparedBytes>[0]) => {
      if (m.putError) throw m.putError;
      await m.duringPut?.();
      return memory.commitPreparedBytes(input);
    },
    deleteObjectVersion: async (bucket: string, key: string) => {
      memory.memoryStorage.objects.delete(`${bucket}/${key}`);
    },
  };
});
vi.mock('@/server/documents/upload-helpers', async (importOriginal) => {
  const original = await importOriginal<typeof import('@/server/documents/upload-helpers')>();
  return {
    ...original,
    finalizePendingDocumentVersion: async (
      ...args: Parameters<typeof original.finalizePendingDocumentVersion>
    ) => {
      if (m.failFinalize) throw new Error('FINALIZE_FAILED');
      return original.finalizePendingDocumentVersion(...args);
    },
  };
});
vi.mock('@/server/notifications/service', async (importOriginal) => {
  const original = await importOriginal<typeof import('@/server/notifications/service')>();
  return {
    ...original,
    notifyMany: async (tx: TxClient, ...rest: unknown[]) => {
      // Ein echter Datenbankfehler: Er bricht die laufende Transaktion ab.
      if (m.failNotification) await tx.$executeRaw`SELECT 1 / 0`;
      return (original.notifyMany as (...args: unknown[]) => unknown)(tx, ...rest);
    },
  };
});

import { prisma, prismaOwner as owner, withSystemContext, withTenantContext } from '@taxtronik/db';
import { PRIVACY_NOTICE_SETTING_KEY } from '@taxtronik/db/privacy-notice';
import { setMandateEndAction } from '@/app/staff/(protected)/clients/[id]/edit/actions';
import { sendInviteAction } from '@/app/staff/(protected)/clients/[id]/gwg/invite-actions';
import {
  finishOffboardingAction,
  prepareOffboardingAction,
} from '@/app/staff/(protected)/mandate-expansion/actions';
import { startGwgCheckCycleTx } from '@/server/gwg/check-cycle';
import { addGwgPersonTx, updateGwgPersonGeneralTx } from '@/server/gwg/persons';
import { gwgPersonGeneralRevision } from '@/server/gwg/revisions';
import {
  GENERIC_TOKEN_ERROR,
  loadInviteByRawToken,
  type LoadedInviteDraft,
} from '@/server/gwg-onboarding/service';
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
import { submitOnboardingAction, uploadIdImageAction } from '../actions';

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

// B-02: lokal per GWG_INVITE_DB_TEST=1, im db-CI-Job per DB_TESTS=1.
const enabled = process.env.GWG_INVITE_DB_TEST === '1' || process.env.DB_TESTS === '1';
if (!enabled && process.env.CI === 'true') {
  throw new Error(
    'GWG_INVITE_DB_TEST=1 oder DB_TESTS=1 fehlt: in CI wird keine DB-Suite übersprungen.',
  );
}
if (enabled) {
  for (const name of ['DATABASE_URL', 'DATABASE_APP_URL']) {
    const { hostname } = new URL(process.env[name] ?? '');
    if (!['localhost', '127.0.0.1', '[::1]'].includes(hostname)) {
      throw new Error(`GWG_INVITE_DB_TEST verlangt eine lokale Adresse in ${name}.`);
    }
  }
}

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
  'Das Mandat ist beendet. Eine GwG-Einladung setzt ein laufendes Mandat voraus.';

type SubmitInput = Parameters<typeof submitOnboardingAction>[0];
type SubmittedOwner = SubmitInput['owners'][number];
type SubmittedRepresentative = SubmitInput['representatives'][number];

(enabled ? describe : describe.skip)('GwG-Einladung (PostgreSQL)', () => {
  let tenantId = '';
  let staffId = '';
  let displayRevision = '';
  const actor = () => ({ tenantId, staffId, session: m.session as StaffSession });
  const inTx = <T>(run: (tx: TxClient) => Promise<T>) =>
    withTenantContext({ tenantId, actorId: staffId, actorType: 'STAFF' }, run);

  /** Mandant mit offenem Prüfentwurf, wie ihn die Kanzlei vor der Einladung anlegt. */
  async function newCheck(): Promise<{ clientId: string; checkId: string }> {
    const { id: clientId } = await owner.client.create({
      data: {
        tenantId,
        kind: 'JURPERS',
        name: 'Max Beispiel GmbH',
        responsibilities: { create: { tenantId, staffId, role: 'BERUFSTRAEGER' } },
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

  async function submit(
    token: string,
    owners: SubmittedOwner[],
    representatives: SubmittedRepresentative[],
  ) {
    const contract = await upload(token, 'EXTRA');
    expect(contract).toMatchObject({ ok: true });
    return submitOnboardingAction({
      token,
      master: { companyName: 'Max Beispiel GmbH', ...ADDRESS },
      legalEntity: { noRegisterEntry: true },
      owners,
      representatives,
      extraDocuments: [{ documentId: contract.documentId!, type: 'GESELLSCHAFTSVERTRAG' }],
      consent: {
        noticeAcknowledged: true,
        signedByName: 'Anna Muster',
        selections: consentForNewDeclaration(),
        displayRevision,
      },
    });
  }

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
    await owner.$transaction(async (tx) => {
      await tx.$executeRaw`SET LOCAL session_replication_role = replica`;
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
              storageKey: `tenants/${tenantId}/${randomUUID()}.pdf`,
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
    m.audit.mockResolvedValue(undefined);
    m.putError = null;
    m.duringPut = undefined;
    m.failFinalize = false;
    m.failNotification = false;
  });

  afterAll(async () => {
    // Unveränderliche Test-Belege halten den Tenant; die Trigger ruhen nur hier.
    if (tenantId) {
      await owner.$transaction(async (tx) => {
        await tx.$executeRaw`SET LOCAL session_replication_role = replica`;
        await tx.documentVersion.deleteMany({ where: { document: { tenantId } } });
        await tx.gwgIdDocument.deleteMany({ where: { check: { client: { tenantId } } } });
        await tx.mandateArtifact.deleteMany({ where: { tenantId } });
        await tx.mandateOffboarding.deleteMany({ where: { tenantId } });
        await tx.document.deleteMany({ where: { tenantId } });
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

  it('schließt die Einreichung ab, wenn die Benachrichtigung in der Datenbank scheitert', async () => {
    const check = await newCheck();
    const token = await invite(check);
    m.failNotification = true;

    await expect(
      submit(token, [await submittedOwner(token)], [linkedRepresentative('neu-1')]),
    ).resolves.toEqual({ ok: true });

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
      ).resolves.toEqual({ ok: false, error: MANDATE_ENDED });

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
      ).resolves.toEqual({ ok: false, error: MANDATE_ENDED });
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

  describe('gescheiterter Upload', () => {
    const documents = (clientId: string) =>
      owner.document.findMany({
        where: { clientId },
        select: { versions: { select: { scanStatus: true } } },
      });

    it('entfernt nach gescheiterter Finalisierung Datei und leeren Dokumentsatz', async () => {
      const check = await newCheck();
      const token = await invite(check);
      const before = memoryStorage.objects.size;
      m.failFinalize = true;

      await expect(upload(token)).resolves.toMatchObject({ ok: false });
      expect(memoryStorage.objects.size).toBe(before);
      await expect(documents(check.clientId)).resolves.toEqual([]);

      m.failFinalize = false;
      await expect(upload(token)).resolves.toMatchObject({ ok: true });
      await expect(documents(check.clientId)).resolves.toEqual([
        { versions: [{ scanStatus: 'CLEAN' }] },
      ]);
    });

    it('hängt nach einem parallel abgeschlossenen Absenden nichts mehr an die Einladung', async () => {
      const check = await newCheck();
      const token = await invite(check);
      const before = memoryStorage.objects.size;
      // Zwischen Vorprüfung und Finalisierung sendet dieselbe Person das Formular ab.
      m.duringPut = async () => {
        const { count } = await owner.gwgOnboardingInvite.updateMany({
          where: { clientId: check.clientId, status: { in: ['PENDING', 'STARTED'] } },
          data: { status: 'SUBMITTED', submittedAt: new Date() },
        });
        expect(count).toBe(1);
      };

      await expect(upload(token)).resolves.toMatchObject({ ok: false });
      expect(memoryStorage.objects.size).toBe(before);
      await expect(documents(check.clientId)).resolves.toEqual([]);
    });

    it('entfernt den leeren Dokumentsatz, wenn der Speicher den Upload ablehnt', async () => {
      const check = await newCheck();
      const token = await invite(check);
      m.putError = Object.assign(new Error('AccessDenied'), {
        $metadata: { httpStatusCode: 403 },
      });

      await expect(upload(token)).resolves.toMatchObject({ ok: false });
      await expect(documents(check.clientId)).resolves.toEqual([]);
    });

    it('behält die Speicherabsicht, wenn der Speicher nicht antwortet', async () => {
      const check = await newCheck();
      const token = await invite(check);
      m.putError = new Error('socket hang up');

      await expect(upload(token)).resolves.toMatchObject({ ok: false });
      await expect(documents(check.clientId)).resolves.toEqual([
        { versions: [{ scanStatus: 'PENDING' }] },
      ]);
    });
  });
});
