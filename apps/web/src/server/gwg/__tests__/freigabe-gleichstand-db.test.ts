// Fachkatalog: GWG-ACTIVATION-GATE-001
// Fachkatalog: GWG-REPRESENTATIVE-AUTHORITY-001
// Fachkatalog: GWG-BENEFICIAL-OWNERS-001
// Fachkatalog: GWG-REVERIFICATION-VALIDITY-001
// Die Datenbank ist bei der Freigabe die letzte Instanz. Anwendung
// (gwgDecisionGateErrors) und Datenbank (app.gwg_check_has_confirmed_identity
// samt Statuswechsel-Trigger) müssen den Identitätsnachweis deshalb gleich
// beurteilen. Die Fallliste läuft als taxtronik_app durch beide Wege; die
// Abläufe davor gehen über die Produktionsservices bis VERIFIED.
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { ohneSchutztrigger } from '@taxtronik/db/testing/admin-verbindung';
import type { StaffSession } from '@/server/auth/staff';

const audit = vi.hoisted(() => ({ record: vi.fn() }));
vi.mock('@/server/auth/staff', () => ({ staffAuth: async () => null }));
vi.mock('@/server/container', () => ({ evidenceService: { record: audit.record } }));

import {
  prisma,
  prismaOwner as owner,
  withTenantContext,
  type TenantContext,
  type TxClient,
} from '@taxtronik/db';
import { anwendungAbgewiesen, dbAbgewiesen } from '@taxtronik/db/testing/db-fehler';
import { berlinCalendarDate } from '@taxtronik/tax';
import { saveRiskAnswersTx, startGwgCheckCycleTx } from '../check-cycle';
import { submitCheckForReviewTx, verifyCheckTx } from '../check-decisions';
import { updateIdentityDocumentSetTx } from '../identity-document-confirmation';
import {
  addIdentityDocumentSetTx,
  type NewIdentityDocumentSetInput,
} from '../identity-document-sets';
import { NO_IDENTITY_PDF_PAGE_COUNTS } from '../identity-source';
import { storedPersonState } from './stored-person-state';
import { saveLegalEntityDetailsTx } from '../legal-entity';
import { addGwgPersonTx, updateGwgPersonGeneralTx } from '../persons';
import { gwgProfessionalReviewSnapshotHash } from '../review-snapshot';
import {
  gwgIdentityDocumentSetRevision,
  gwgLegalEntityRevision,
  gwgPersonGeneralRevision,
  gwgRiskRevision,
} from '../revisions';
import { DEFAULT_FACTORS } from '../risk-score';

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

// B-02: lokal per GWG_GATE_PARITY_DB_TEST=1, im db-CI-Job per DB_TESTS=1.
const enabled = process.env.GWG_GATE_PARITY_DB_TEST === '1' || process.env.DB_TESTS === '1';
if (!enabled && process.env.CI === 'true') {
  throw new Error(
    'GWG_GATE_PARITY_DB_TEST=1 oder DB_TESTS=1 fehlt: in CI wird keine DB-Suite übersprungen.',
  );
}
if (enabled) {
  for (const name of ['DATABASE_URL', 'DATABASE_APP_URL']) {
    const { hostname } = new URL(process.env[name] ?? '');
    if (!['localhost', '127.0.0.1', '[::1]'].includes(hostname)) {
      throw new Error(`GWG_GATE_PARITY_DB_TEST verlangt eine lokale Adresse in ${name}.`);
    }
  }
}

const ID_CARD = {
  type: 'PERSONALAUSWEIS' as const,
  number: 'L01X00T47',
  issuedBy: 'Stadt Berlin',
  issueDate: '2024-01-15',
  expiryDate: '2034-01-14',
};
const PERSON = {
  birthDate: '1980-01-02',
  birthPlace: 'Berlin',
  residence: 'Musterstraße 1, 10115 Berlin',
  nationality: 'deutsch',
  isPep: false,
};
const MIGRATION = new URL(
  '../../../../../../packages/db/prisma/migrations/20261222112000_gwg_confirmed_identity_parity/migration.sql',
  import.meta.url,
);
const DB_ABLEHNUNG = 'explizit bestaetigte 1:1-Identitaetszuordnung';

class Zurueckrollen extends Error {}

(enabled ? describe : describe.skip)('GwG-Freigabe: Anwendung und Datenbank gleich', () => {
  let tenantId = '';
  let staffId = '';
  let session: StaffSession;
  const actor = () => ({ tenantId, staffId, session });
  const ctx = (): TenantContext => ({ tenantId, actorId: staffId, actorType: 'STAFF' });
  const inTx = <T>(run: (tx: TxClient) => Promise<T>) => withTenantContext(ctx(), run);

  /** Führt `run` als App-Rolle aus und verwirft jede Änderung. */
  async function verworfen(run: (tx: TxClient) => Promise<unknown>): Promise<void> {
    try {
      await inTx(async (tx) => {
        await run(tx);
        throw new Zurueckrollen();
      });
    } catch (error) {
      if (!(error instanceof Zurueckrollen)) throw error;
    }
  }

  /** Stellt einen Altbestand her, den die heutigen Trigger nicht mehr zulassen. */
  const ohneTrigger = <T>(run: (tx: TxClient) => Promise<T>): Promise<T> =>
    ohneSchutztrigger(async (tx) => {
      return run(tx);
    });

  async function newCheck(
    kind: 'JURPERS' | 'NATPERS' = 'JURPERS',
  ): Promise<{ clientId: string; checkId: string }> {
    const { id: clientId } = await owner.client.create({
      data: {
        tenantId,
        kind,
        name: kind === 'JURPERS' ? 'Max Beispiel GmbH' : 'Anna Muster',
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

  /** GwG-Beleg der Akte, ohne Angabe mit abgeschlossener Dateiprüfung. */
  function evidence(clientId: string, scanStatus: 'CLEAN' | 'PENDING' = 'CLEAN'): Promise<string> {
    return owner.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT set_config('app.current_tenant_id',${tenantId},true), set_config('app.current_actor_id',${staffId},true), set_config('app.current_actor_type','STAFF',true)`;
      const { id } = await tx.document.create({
        data: {
          tenantId,
          clientId,
          title: 'Nachweis',
          classification: 'GWG_EVIDENCE',
          mimeType: 'image/jpeg',
        },
        select: { id: true },
      });
      await tx.documentVersion.create({
        data: {
          documentId: id,
          versionNo: 1,
          storageBucket: 'gwg-test',
          storageKey: `gwg-test/${id}/v1`,
          sha256: Buffer.alloc(32, 0x7a),
          sizeBytes: 1n,
          immutable: false,
          scanStatus,
          scanCompletedAt: scanStatus === 'CLEAN' ? new Date() : null,
          createdById: staffId,
        },
      });
      return id;
    });
  }

  async function addPerson(
    check: Check,
    fullName: string,
    roles: { owner?: boolean; representative?: boolean },
  ): Promise<{ ownerId: string | null; representativeId: string | null }> {
    await inTx((tx) =>
      addGwgPersonTx(
        tx,
        {
          ...check,
          ...PERSON,
          fullName,
          isBeneficialOwner: Boolean(roles.owner),
          isRepresentative: Boolean(roles.representative),
          ...(roles.owner ? { ownershipPct: 50 } : {}),
        },
        actor(),
      ),
    );
    const where = { gwgCheckId: check.checkId, fullName };
    return {
      ownerId: (await owner.gwgBeneficialOwner.findFirst({ where }))?.id ?? null,
      representativeId: (await owner.gwgRepresentative.findFirst({ where }))?.id ?? null,
    };
  }

  const LEGAL_SELECT = {
    legalForm: true,
    registerNumber: true,
    registerAuthority: true,
    noRegisterEntry: true,
    representativeNames: true,
    representatives: {
      select: { id: true, fullName: true, position: true, linkedBeneficialOwnerId: true },
      orderBy: { position: 'asc' as const },
    },
    ownershipStructureNotes: true,
  };

  /** Speichert die Rechtsträgerdaten wie das Formular (unveränderte Vertretung, sofern nicht angegeben). */
  async function saveLegalEntity(
    check: Check,
    representatives?: Array<{
      id?: string | null;
      fullName: string;
      isNew?: boolean;
      linkedBeneficialOwnerId?: string | null;
    }>,
  ) {
    const stored = await owner.gwgCheck.findUniqueOrThrow({
      where: { id: check.checkId },
      select: LEGAL_SELECT,
    });
    return inTx((tx) =>
      saveLegalEntityDetailsTx(
        tx,
        {
          ...check,
          legalForm: 'GmbH',
          registerNumber: 'HRB 12345',
          registerAuthority: 'Amtsgericht Musterstadt',
          noRegisterEntry: false,
          representatives: representatives ?? stored.representatives,
          ownershipStructureNotes: 'Zwei Beteiligte zu je 50 Prozent.',
          expectedRevision: gwgLegalEntityRevision(stored),
        },
        actor(),
      ),
    );
  }

  function addEvidenceSet(
    check: Check,
    input: Pick<NewIdentityDocumentSetInput, 'type' | 'documentIds'> &
      Partial<NewIdentityDocumentSetInput>,
  ) {
    return inTx((tx) =>
      addIdentityDocumentSetTx(
        tx,
        {
          ...check,
          replacementMode: 'none',
          replaceDocumentSetId: '',
          shownIdentitySets: {},
          viewports: [],
          ...input,
        },
        actor(),
        NO_IDENTITY_PDF_PAGE_COUNTS,
      ),
    );
  }

  /** Registerauszug, Transparenzregister und Risikobewertung für die Freigabe. */
  async function completeAroundIdentity(check: Check): Promise<void> {
    for (const type of ['HANDELSREGISTERAUSZUG', 'TRANSPARENZREGISTER_AUSZUG'] as const) {
      await addEvidenceSet(check, { type, documentIds: [await evidence(check.clientId)] });
    }
    await saveRisk(check);
  }

  async function saveRisk(check: Check): Promise<void> {
    const stored = await owner.gwgCheck.findUniqueOrThrow({
      where: { id: check.checkId },
      select: { riskAnswers: true, riskScore: true, riskLevel: true },
    });
    await inTx((tx) =>
      saveRiskAnswersTx(
        tx,
        {
          ...check,
          answers: Object.fromEntries(DEFAULT_FACTORS.map((factor) => [factor.key, 0])),
          expectedRevision: gwgRiskRevision(stored),
        },
        actor(),
      ),
    );
  }

  /** Erfasst und bestätigt einen Ausweis über die Produktionsservices. */
  async function identify(check: Check, subjectKey: string): Promise<string> {
    const documentId = await evidence(check.clientId);
    await addEvidenceSet(check, { ...ID_CARD, subjectKey, documentIds: [documentId] });
    const rows = await owner.gwgIdDocument.findMany({
      where: { gwgCheckId: check.checkId, documentId },
    });
    const expectedPersonState = await storedPersonState(owner, check.checkId, subjectKey);
    await inTx((tx) =>
      updateIdentityDocumentSetTx(
        tx,
        {
          ...check,
          ...ID_CARD,
          subjectKey,
          documentSetId: rows[0]!.documentSetId,
          intent: 'confirm',
          expectedRevision: gwgIdentityDocumentSetRevision(rows),
          expectedPersonState,
        },
        actor(),
        NO_IDENTITY_PDF_PAGE_COUNTS,
      ),
    );
    return rows[0]!.documentSetId;
  }

  /** Einreichen und Freigeben, wie es Kanzlei und Berufsträger tun. */
  async function approve(check: Check): Promise<string> {
    await inTx((tx) => submitCheckForReviewTx(tx, check, actor()));
    const stored = await owner.gwgCheck.findUniqueOrThrow({
      where: { id: check.checkId },
      include: {
        client: true,
        beneficialOwners: true,
        representatives: true,
        idDocuments: {
          include: {
            document: { include: { versions: { orderBy: { versionNo: 'desc' }, take: 1 } } },
          },
        },
      },
    });
    await inTx((tx) =>
      verifyCheckTx(
        tx,
        { ...check, reviewSnapshotHash: gwgProfessionalReviewSnapshotHash(stored) },
        actor(),
      ),
    );
    const { status } = await owner.gwgCheck.findUniqueOrThrow({ where: { id: check.checkId } });
    return status;
  }

  const names = async (check: Check) =>
    (await owner.gwgCheck.findUniqueOrThrow({ where: { id: check.checkId } })).representativeNames;

  beforeAll(async () => {
    const [role] = await prisma.$queryRaw<Array<{ name: string }>>`SELECT current_user AS name`;
    expect(role?.name).toBe('taxtronik_app');
    tenantId = (
      await owner.tenant.create({
        data: { slug: `gwg-parity-${randomUUID()}`, name: 'Musterkanzlei' },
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
    session = {
      user: { tenantId, staffId, roles: ['ADMIN'], permissions: [] },
    } as unknown as StaffSession;
  });

  beforeEach(() => {
    audit.record.mockReset();
    audit.record.mockResolvedValue(undefined);
  });

  afterAll(async () => {
    if (tenantId) await owner.tenant.delete({ where: { id: tenantId } });
    await Promise.all([owner.$disconnect(), prisma.$disconnect()]);
  });

  describe('Vertreterliste', () => {
    it('gibt eine nach den Rechtsträgerdaten erfasste und allein ausgewiesene Vertretung frei', async () => {
      const check = await newCheck();
      await addPerson(check, 'Anna Muster', { owner: true, representative: true });
      await saveLegalEntity(check);
      const second = await addPerson(check, 'Max Muster', { representative: true });
      expect(await names(check)).toEqual(['Anna Muster', 'Max Muster']);

      await identify(check, `representative:${second.representativeId}`);
      await completeAroundIdentity(check);
      expect(await approve(check)).toBe('VERIFIED');
    });

    it('hält die Liste bei einer Namenskorrektur vor den Rechtsträgerdaten lückenlos', async () => {
      const check = await newCheck();
      await addPerson(check, 'Anna Muster', { owner: true, representative: true });
      const second = await addPerson(check, 'Max Mustr', { representative: true });
      const stored = await owner.gwgRepresentative.findUniqueOrThrow({
        where: { id: second.representativeId! },
      });
      await inTx((tx) =>
        updateGwgPersonGeneralTx(
          tx,
          {
            ...check,
            ...PERSON,
            representativeId: stored.id,
            fullName: 'Max Muster',
            expectedRevision: gwgPersonGeneralRevision(stored),
          },
          actor(),
        ),
      );
      expect(await names(check)).toEqual(['Anna Muster', 'Max Muster']);
    });

    it('repariert eine abweichende Liste beim erneuten Speichern unveränderter Angaben', async () => {
      const check = await newCheck();
      await addPerson(check, 'Anna Muster', { owner: true, representative: true });
      await addPerson(check, 'Max Muster', { representative: true });
      await saveLegalEntity(check);
      await owner.gwgCheck.update({
        where: { id: check.checkId },
        data: { representativeNames: ['Anna Muster'] },
      });

      await saveLegalEntity(check);
      expect(await names(check)).toEqual(['Anna Muster', 'Max Muster']);
    });

    it('bildet die Liste einer Folgeprüfung aus den Vertretungen des Vorgängers', async () => {
      const check = await newCheck();
      const first = await addPerson(check, 'Anna Muster', { owner: true, representative: true });
      const second = await addPerson(check, 'Max Muster', { representative: true });
      await saveLegalEntity(check);
      await identify(check, `representative:${first.representativeId}`);
      await completeAroundIdentity(check);
      await owner.gwgRepresentative.update({
        where: { id: second.representativeId! },
        data: { isPep: true },
      });
      expect(await approve(check)).toBe('VERIFIED');
      await ohneTrigger((tx) =>
        tx.gwgCheck.update({
          where: { id: check.checkId },
          data: { representativeNames: ['Anna Muster'] },
        }),
      );

      const { checkId } = await inTx((tx) =>
        startGwgCheckCycleTx(
          tx,
          {
            clientId: check.clientId,
            expectedLatestCheckId: check.checkId,
            changeScope: 'ROUTINE',
          },
          actor(),
        ),
      );
      expect(await names({ ...check, checkId })).toEqual(['Anna Muster', 'Max Muster']);
      expect(
        await owner.gwgRepresentative.findFirstOrThrow({
          where: { gwgCheckId: checkId, fullName: 'Max Muster' },
        }),
      ).toMatchObject({
        birthDate: new Date(PERSON.birthDate),
        birthPlace: PERSON.birthPlace,
        residence: PERSON.residence,
        nationality: PERSON.nationality,
        isPep: true,
      });
      // Der freigegebene Vorgänger bleibt unverändert.
      expect(await names(check)).toEqual(['Anna Muster']);
    });

    it('stellt die Liste beim Einreichen aus den Vertretungen her', async () => {
      const check = await newCheck();
      await addPerson(check, 'Anna Muster', { owner: true, representative: true });
      const second = await addPerson(check, 'Max Muster', { representative: true });
      await saveLegalEntity(check);
      await identify(check, `representative:${second.representativeId}`);
      await completeAroundIdentity(check);
      await owner.gwgCheck.update({
        where: { id: check.checkId },
        data: { representativeNames: [] },
      });
      expect(await approve(check)).toBe('VERIFIED');
      expect(await names(check)).toEqual(['Anna Muster', 'Max Muster']);
    });

    it('der Datenabgleich der Migration ändert nur offene Prüfungen ohne offene Einladung', async () => {
      const [backfill] =
        /^UPDATE public\."gwg_check"[\s\S]*?;$/m.exec(readFileSync(MIGRATION, 'utf8')) ?? [];
      expect(backfill).toBeDefined();
      const stand = async () => {
        const check = await newCheck();
        await addPerson(check, 'Anna Muster', { representative: true });
        await addPerson(check, 'Max Muster', { representative: true });
        return check;
      };
      const [draft, review, invited, verified, rejected] = [
        await stand(),
        await stand(),
        await stand(),
        await stand(),
        await stand(),
      ];
      const stale = ['Anna Muster'];
      try {
        await ohneTrigger(async (tx) => {
          for (const [check, status] of [
            [draft, 'DRAFT'],
            [review, 'IN_REVIEW'],
            [invited, 'DRAFT'],
            [verified, 'VERIFIED'],
            [rejected, 'REJECTED'],
          ] as const) {
            await tx.gwgCheck.update({
              where: { id: check.checkId },
              data: {
                status,
                representativeNames: stale,
                verifiedAt: status === 'VERIFIED' ? new Date() : null,
              },
            });
          }
          await tx.gwgOnboardingInvite.create({
            data: {
              tenantId,
              clientId: invited.clientId,
              inviteEmail: 'mandant@example.test',
              inviteName: 'Anna Muster',
              tokenHash: randomUUID(),
              expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
              gwgCheckId: invited.checkId,
              boundCheckRevision: 'a'.repeat(64),
              createdByStaff: staffId,
            },
          });
          await tx.$executeRawUnsafe(backfill!);
          const after = await tx.gwgCheck.findMany({
            where: { client: { tenantId } },
            select: { id: true, representativeNames: true },
          });
          const list = (check: Check) =>
            after.find((entry) => entry.id === check.checkId)?.representativeNames;
          expect(list(draft)).toEqual(['Anna Muster', 'Max Muster']);
          expect(list(review)).toEqual(['Anna Muster', 'Max Muster']);
          expect(list(invited)).toEqual(stale);
          expect(list(verified)).toEqual(stale);
          expect(list(rejected)).toEqual(stale);
          throw new Zurueckrollen();
        });
      } catch (error) {
        if (!(error instanceof Zurueckrollen)) throw error;
      }
    });
  });

  it('gibt eine nachträglich zugewiesene Vertreterrolle mit dem Ausweis am Berechtigten frei', async () => {
    const check = await newCheck();
    const person = await addPerson(check, 'Anna Muster', { owner: true });
    const documentSetId = await identify(check, `owner:${person.ownerId}`);
    await saveLegalEntity(check, [
      { fullName: 'Anna Muster', isNew: true, linkedBeneficialOwnerId: person.ownerId },
    ]);
    await completeAroundIdentity(check);

    expect(await owner.gwgIdDocument.findFirstOrThrow({ where: { documentSetId } })).toMatchObject({
      beneficialOwnerSubjectId: person.ownerId,
      representativeSubjectId: null,
      identityAssignmentConfirmedBy: staffId,
    });
    expect(await approve(check)).toBe('VERIFIED');
  });

  describe('gemeinsame Fallliste', () => {
    interface Stand extends Check {
      /** Vertretung ohne Rolle als Berechtigter. */
      representativeId: string;
      /** Berechtigter mit verknüpfter Vertreterrolle. */
      linkedOwnerId: string;
      linkedRepresentativeId: string;
      /** Berechtigter ohne Vertreterrolle. */
      soleOwnerId: string;
    }

    type Zuordnung = Partial<
      Record<
        'naturalClientSubjectId' | 'beneficialOwnerSubjectId' | 'representativeSubjectId',
        string
      >
    >;

    const day = (offset: number) =>
      new Date(berlinCalendarDate(new Date()).getTime() + offset * 24 * 60 * 60 * 1000);

    /** Bestätigter Ausweissatz direkt in der Datenbank (Trigger bleiben aktiv). */
    async function idSet(
      stand: Check,
      subject: Zuordnung,
      ownerName: string,
      change: {
        files?: number;
        scanStatus?: 'CLEAN' | 'PENDING';
        confirmed?: boolean;
        supersededAt?: Date;
        expiryDate?: Date;
        number?: string | null;
      } = {},
    ): Promise<void> {
      const documentIds: string[] = [];
      for (let index = 0; index < (change.files ?? 1); index += 1) {
        documentIds.push(await evidence(stand.clientId, change.scanStatus));
      }
      const documentSetId = randomUUID();
      const confirmedAt = change.confirmed === false ? null : new Date();
      await owner.gwgIdDocument.createMany({
        data: documentIds.map((documentId) => ({
          ...subject,
          gwgCheckId: stand.checkId,
          type: 'PERSONALAUSWEIS' as const,
          ownerName,
          documentId,
          documentSetId,
          number: change.number === undefined ? ID_CARD.number : change.number,
          issuedBy: ID_CARD.issuedBy,
          issueDate: new Date(ID_CARD.issueDate),
          expiryDate: change.expiryDate ?? new Date(ID_CARD.expiryDate),
          identityAssignmentConfirmedAt: confirmedAt,
          identityAssignmentConfirmedBy: confirmedAt ? staffId : null,
          verifiedAt: confirmedAt,
          supersededAt: change.supersededAt ?? null,
        })),
      });
    }

    const vertretung = (stand: Stand, change?: Parameters<typeof idSet>[3]) =>
      idSet(stand, { representativeSubjectId: stand.representativeId }, 'Max Muster', change);
    const verknuepft = (stand: Stand, change?: Parameters<typeof idSet>[3]) =>
      idSet(stand, { beneficialOwnerSubjectId: stand.linkedOwnerId }, 'Anna Muster', change);

    const FAELLE: Array<{
      fall: string;
      annehmen: boolean;
      stand: (stand: Stand) => Promise<unknown>;
    }> = [
      { fall: 'Ausweis an der Vertretung', annehmen: true, stand: (s) => vertretung(s) },
      { fall: 'Vorder- und Rückseite', annehmen: true, stand: (s) => vertretung(s, { files: 2 }) },
      {
        fall: 'Ausweis am Berechtigten mit Vertreterrolle',
        annehmen: true,
        stand: (s) => verknuepft(s),
      },
      {
        fall: 'Ausweis an der Vertreterrolle eines Berechtigten',
        annehmen: true,
        stand: (s) =>
          idSet(s, { representativeSubjectId: s.linkedRepresentativeId }, 'Anna Muster'),
      },
      {
        fall: 'Ausweis läuft heute ab',
        annehmen: true,
        stand: (s) => vertretung(s, { expiryDate: day(0) }),
      },
      {
        fall: 'Ausweis gestern abgelaufen',
        annehmen: false,
        stand: (s) => vertretung(s, { expiryDate: day(-1) }),
      },
      {
        fall: 'Vertreterliste weicht von den Vertretungen ab',
        annehmen: true,
        stand: async (s) => {
          await vertretung(s);
          await owner.gwgCheck.update({
            where: { id: s.checkId },
            data: { representativeNames: ['Anna Muster'] },
          });
        },
      },
      { fall: 'kein Ausweis', annehmen: false, stand: async () => undefined },
      {
        fall: 'Ausweis am Berechtigten ohne Vertreterrolle',
        annehmen: false,
        stand: (s) => idSet(s, { beneficialOwnerSubjectId: s.soleOwnerId }, 'Erika Muster'),
      },
      {
        fall: 'Ausweis ohne Zuordnung',
        annehmen: false,
        stand: (s) => idSet(s, {}, 'Max Muster', { confirmed: false }),
      },
      {
        fall: 'unbestätigte Zuordnung',
        annehmen: false,
        stand: (s) => vertretung(s, { confirmed: false }),
      },
      {
        fall: 'unbestätigte Zuordnung am Berechtigten',
        annehmen: false,
        stand: (s) => verknuepft(s, { confirmed: false }),
      },
      {
        fall: 'Ausweisnummer fehlt',
        annehmen: false,
        stand: (s) => vertretung(s, { number: null }),
      },
      {
        fall: 'abgelöster Ausweissatz',
        annehmen: false,
        stand: (s) => vertretung(s, { supersededAt: new Date() }),
      },
      {
        fall: 'abgelöster und aktueller Ausweissatz',
        annehmen: true,
        stand: async (s) => {
          await vertretung(s, { supersededAt: new Date() });
          await vertretung(s);
        },
      },
      { fall: 'drei Dateien im Satz', annehmen: false, stand: (s) => vertretung(s, { files: 3 }) },
      {
        fall: 'zwei aktive Sätze derselben Vertretung',
        annehmen: false,
        stand: async (s) => {
          await vertretung(s);
          await vertretung(s);
        },
      },
      {
        fall: 'je ein aktiver Satz an beiden Rollen derselben Person',
        annehmen: false,
        stand: async (s) => {
          await verknuepft(s);
          await idSet(s, { representativeSubjectId: s.linkedRepresentativeId }, 'Anna Muster');
        },
      },
      {
        fall: 'aktive Sätze zweier Personen',
        annehmen: true,
        stand: async (s) => {
          await vertretung(s);
          await verknuepft(s);
        },
      },
      {
        fall: 'Dateiprüfung des Ausweises noch offen',
        annehmen: false,
        stand: (s) => vertretung(s, { scanStatus: 'PENDING' }),
      },
    ];

    /** Beurteilung desselben Standes: einmal über die Anwendung, einmal nur über die Datenbank. */
    async function beurteile(check: Check, annehmen: boolean): Promise<void> {
      const anwendung = () => verworfen((tx) => submitCheckForReviewTx(tx, check, actor()));
      const datenbank = () =>
        verworfen(async (tx) => {
          await tx.gwgCheck.update({
            where: { id: check.checkId },
            data: { status: 'VERIFIED', verifiedAt: new Date(), verifiedBy: staffId },
          });
          await tx.client.update({ where: { id: check.clientId }, data: { allowActive: true } });
        });
      if (annehmen) {
        await anwendung();
        await datenbank();
        return;
      }
      await anwendungAbgewiesen(anwendung, /usweis/, 'Anwendung');
      await dbAbgewiesen(datenbank, { sqlState: '23514', meldung: DB_ABLEHNUNG }, 'Datenbank');
    }

    it.each(FAELLE)('Rechtsträger: $fall (annehmen: $annehmen)', async (fall) => {
      const check = await newCheck();
      const linked = await addPerson(check, 'Anna Muster', { owner: true, representative: true });
      const second = await addPerson(check, 'Max Muster', { representative: true });
      const sole = await addPerson(check, 'Erika Muster', { owner: true });
      await saveLegalEntity(check);
      await completeAroundIdentity(check);
      await fall.stand({
        ...check,
        representativeId: second.representativeId!,
        linkedOwnerId: linked.ownerId!,
        linkedRepresentativeId: linked.representativeId!,
        soleOwnerId: sole.ownerId!,
      });
      await beurteile(check, fall.annehmen);
    });

    it.each([
      { fall: 'Ausweis am Mandanten', annehmen: true, change: {} },
      {
        fall: 'unbestätigte Zuordnung',
        annehmen: false,
        change: { confirmed: false },
      },
      {
        fall: 'abgelöster Ausweissatz',
        annehmen: false,
        change: { supersededAt: new Date() },
      },
    ])('natürliche Person: $fall (annehmen: $annehmen)', async ({ annehmen, change }) => {
      const check = await newCheck('NATPERS');
      await saveRisk(check);
      await idSet(check, { naturalClientSubjectId: check.clientId }, 'Anna Muster', change);
      await beurteile(check, annehmen);
    });

    it('misst eine bereits freigegebene Prüfung nicht nachträglich an den Satzregeln', async () => {
      const check = await newCheck('NATPERS');
      await saveRisk(check);
      const subject = { naturalClientSubjectId: check.clientId };
      await idSet(check, subject, 'Anna Muster');
      expect(await approve(check)).toBe('VERIFIED');
      const confirmed = () =>
        owner.$queryRaw<Array<{ ok: boolean }>>`
          SELECT app.gwg_check_has_confirmed_identity(${check.checkId}::uuid) AS ok`;
      const { viewports: _viewports, ...original } = await owner.gwgIdDocument.findFirstOrThrow({
        where: { gwgCheckId: check.checkId },
      });
      const documentIds = [await evidence(check.clientId), await evidence(check.clientId)];
      await ohneTrigger((tx) =>
        tx.gwgIdDocument.createMany({
          data: documentIds.map((documentId) => ({
            ...original,
            id: randomUUID(),
            documentId,
          })),
        }),
      );
      expect(await confirmed()).toEqual([{ ok: true }]);
      await ohneTrigger((tx) =>
        tx.gwgCheck.update({ where: { id: check.checkId }, data: { status: 'IN_REVIEW' } }),
      );
      expect(await confirmed()).toEqual([{ ok: false }]);
    });

    it('rechnet den Ablauftag in Kanzleizeit, unabhängig von der Zeitzone der Sitzung', async () => {
      const check = await newCheck('NATPERS');
      await idSet(check, { naturalClientSubjectId: check.clientId }, 'Anna Muster', {
        expiryDate: day(0),
      });
      // Zu jeder Uhrzeit hat mindestens eine der beiden Zonen ein anderes Datum als Berlin.
      for (const zone of ['Etc/GMT+12', 'Pacific/Kiritimati']) {
        for (const [offset, expected] of [
          [0, true],
          [-1, false],
        ] as const) {
          await owner.gwgIdDocument.updateMany({
            where: { gwgCheckId: check.checkId },
            data: { expiryDate: day(offset) },
          });
          await owner.$transaction(async (tx) => {
            await tx.$queryRaw`SELECT set_config('TimeZone', ${zone}, true)`;
            const [row] = await tx.$queryRaw<Array<{ ok: boolean }>>`
              SELECT app.gwg_check_has_confirmed_identity(${check.checkId}::uuid) AS ok`;
            expect(row?.ok, `${zone}, Tag ${offset}`).toBe(expected);
          });
        }
      }
    });
  });
});
