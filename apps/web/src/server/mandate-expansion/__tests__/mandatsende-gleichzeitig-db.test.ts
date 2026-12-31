// Fachkatalog: CLIENT-OFFBOARDING-001, ACCESS-TENANT-RLS-001
//
// Der Abschluss einer Übergabe beendet das Mandat unter einer Sperre der Mandantenzeile.
// Wer gleichzeitig etwas zu dem Mandat anlegt, wartet darauf; keiner von beiden scheitert
// an einer Verklemmung.
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { dbSuite } from '@taxtronik/db/testing/db-suite';
import { anwendungAbgewiesen } from '@taxtronik/db/testing/db-fehler';
import { ohneSchutztrigger } from '@taxtronik/db/testing/admin-verbindung';
import { sitzung, wartetAufSperre } from '@taxtronik/db/testing/sperren';
import { createVerifiedLegalEntityGwgFixture } from '@taxtronik/db/testing/gwg-fixture';
import type { PrismaClient, TxClient } from '@taxtronik/db';
import type { StaffSession } from '@/server/auth/staff';

vi.mock('@/server/auth/staff', () => ({ staffAuth: vi.fn() }));
vi.mock('@/server/container', () => ({ evidenceService: { record: vi.fn() } }));

import {
  finishOffboardingTx,
  handoverPreparationHash,
  offboardingSourceTx,
  prepareOffboardingTx,
} from '../offboarding';

const SHA = Buffer.alloc(32, 7);

dbSuite('Mandatsende und gleichzeitige Anlage (PostgreSQL)', () => {
  let db!: typeof import('@taxtronik/db');
  let owner!: PrismaClient;
  let tenantId = '';
  let staffId = '';
  let templateId = '';
  let session!: StaffSession;

  beforeAll(async () => {
    db = await import('@taxtronik/db');
    ({ prismaOwner: owner } = await import('@taxtronik/db/owner-client'));
    const seed = randomUUID();
    tenantId = (
      await owner.tenant.create({ data: { slug: `mandatsende-${seed}`, name: 'Beispiel' } })
    ).id;
    staffId = (
      await owner.staffUser.create({
        data: {
          tenantId,
          email: `${seed}@example.test`,
          fullName: 'Paula Probe',
          passwordHash: 'unused',
          roles: { create: { role: 'ADMIN' } },
        },
      })
    ).id;
    templateId = (
      await owner.formTemplate.create({
        data: { tenantId, name: 'Fragebogen', createdByStaff: staffId },
      })
    ).id;
    session = {
      user: { tenantId, staffId, roles: ['ADMIN'], permissions: [] },
    } as unknown as StaffSession;
  });

  afterAll(async () => {
    await Promise.all([db?.prisma.$disconnect(), owner?.$disconnect()]);
  });

  const alsPerson = <T>(fn: (tx: TxClient) => Promise<T>) =>
    db.withTenantContext({ tenantId, actorId: staffId, actorType: 'STAFF' }, fn);

  /** Aktives Mandat mit vorbereiteter Übergabe und archiviertem Protokoll. */
  async function uebergabe() {
    const { id: clientId } = await owner.client.create({
      data: { tenantId, kind: 'JURPERS', name: 'Beispiel GmbH' },
    });
    await createVerifiedLegalEntityGwgFixture(owner, { tenantId, clientId, verifiedBy: staffId });
    await owner.client.update({ where: { id: clientId }, data: { allowActive: true } });
    const dokument = async (title: string, classification: 'GOBD_INVOICE' | 'STAFF_PRIVATE') => {
      const { id: documentId } = await owner.document.create({
        data: { tenantId, clientId, title, classification, mimeType: 'application/pdf' },
      });
      const { id: documentVersionId } = await owner.documentVersion.create({
        data: {
          documentId,
          versionNo: 1,
          storageBucket: 'gobd',
          storageKey: `tenants/${tenantId}/none/${documentId}`,
          sha256: SHA,
          sizeBytes: 812n,
          scanStatus: 'CLEAN',
          scanCompletedAt: new Date(),
          createdById: staffId,
        },
      });
      return { documentId, documentVersionId };
    };
    const beleg = await dokument('Rechnung', 'GOBD_INVOICE');
    const offboardingId = await alsPerson(async (tx) =>
      prepareOffboardingTx(tx, session, {
        clientId,
        expectedHash: (await offboardingSourceTx(tx, session, clientId)).hash,
        endDate: '2026-06-30',
        versionIds: [],
        sensitiveVersionIds: [],
        handoverNote: 'Übergabevermerk',
        retentionNote: 'Aufbewahrungsvermerk',
        recipient: 'Beispiel KG, Marktplatz 1',
      }),
    );
    const lauf = await owner.mandateOffboarding.findUniqueOrThrow({
      where: { id: offboardingId },
      include: { documents: true },
    });
    const hash = handoverPreparationHash(lauf);
    const protokoll = await dokument('Protokoll', 'STAFF_PRIVATE');
    await ohneSchutztrigger((tx) =>
      tx.mandateArtifact.create({
        data: {
          tenantId,
          clientId,
          offboardingId,
          sourceKey: `offboarding:${offboardingId}`,
          sourceHash: hash,
          generatorVersion: 'test/1',
          manifest: {},
          kind: 'OFFBOARDING',
          groupKey: 'PROTOCOL',
          classification: 'STAFF_PRIVATE',
          status: 'READY',
          outputHash: SHA.toString('hex'),
          createdBy: staffId,
          ...protokoll,
        },
      }),
    );
    // Eine offene Einladung, die der Abschluss widerruft.
    await owner.gwgOnboardingInvite.create({ data: einladung(clientId) });
    return {
      clientId,
      beleg,
      abschliessen: () => alsPerson((tx) => finishOffboardingTx(tx, session, offboardingId, hash)),
    };
  }

  const einladung = (clientId: string) => ({
    tenantId,
    clientId,
    inviteEmail: 'paula@example.test',
    inviteName: 'Paula Probe',
    tokenHash: randomUUID(),
    expiresAt: new Date('2099-01-01T00:00:00Z'),
    boundClientRevision: 'a'.repeat(64),
    createdByStaff: staffId,
  });

  type Uebergabe = Awaited<ReturnType<typeof uebergabe>>;
  const anlagen: Array<[string, (tx: TxClient, u: Uebergabe) => Promise<unknown>]> = [
    [
      'document',
      (tx, { clientId }) =>
        tx.document.create({
          data: {
            tenantId,
            clientId,
            title: 'Neu',
            classification: 'GENERAL',
            mimeType: 'application/pdf',
          },
        }),
    ],
    [
      'request',
      (tx, { clientId }) =>
        tx.request.create({
          data: {
            tenantId,
            clientId,
            title: 'Unterlagen',
            description: 'Bitte einreichen',
            createdByStaff: staffId,
          },
        }),
    ],
    [
      'mandate_structure_version',
      (tx, { clientId }) =>
        tx.mandateStructureVersion.create({
          data: {
            tenantId,
            clientId,
            revision: 1,
            contentHash: 'a'.repeat(64),
            createdBy: staffId,
          },
        }),
    ],
    [
      'form_submission',
      (tx, { clientId }) =>
        tx.formSubmission.create({
          data: { tenantId, clientId, templateId, name: 'Fragebogen', createdByStaff: staffId },
        }),
    ],
    [
      'gwg_onboarding_invite',
      (tx, { clientId }) => tx.gwgOnboardingInvite.create({ data: einladung(clientId) }),
    ],
    [
      'tcms_document_reference',
      (tx, { clientId, beleg }) =>
        tx.tcmsDocumentReference.create({
          data: {
            tenantId,
            clientId,
            ...beleg,
            sha256: SHA,
            tcmsSubject: 'EXECUTION',
            tcmsExecutionId: 'durchfuehrung01',
            createdBy: staffId,
          },
        }),
    ],
    [
      'fibu_document_reference',
      (tx, { clientId, beleg }) =>
        tx.fibuDocumentReference.create({
          data: {
            tenantId,
            clientId,
            ...beleg,
            sha256: SHA,
            fibuSubject: 'BELEG',
            fibuBelegZweck: 'FIBU_BELEG',
            createdBy: staffId,
          },
        }),
    ],
  ];

  it.each(anlagen)('%s: Anlage und Abschluss stehen zugleich an', async (_tabelle, anlegen) => {
    const u = await uebergabe();
    let beide: Promise<PromiseSettledResult<unknown>[]> | undefined;
    await owner.$transaction(
      async (tx) => {
        await tx.$queryRaw`SELECT id FROM client WHERE id = ${u.clientId}::uuid FOR UPDATE`;
        const halter = await sitzung(tx);
        const abschluss = u.abschliessen();
        await wartetAufSperre(owner, halter, abschluss);
        const [erste] = await owner.$queryRaw<Array<{ pid: number }>>`
          SELECT pid FROM pg_stat_activity WHERE ${halter}::int = ANY (pg_blocking_pids(pid))`;
        const anlage = alsPerson((tx2) => anlegen(tx2, u));
        beide = Promise.allSettled([abschluss, anlage]);
        await wartetAufSperre(owner, erste!.pid, anlage);
      },
      { timeout: 20_000 },
    );
    expect(await beide!).toMatchObject([{ status: 'fulfilled' }, { status: 'fulfilled' }]);
    const mandant = await owner.client.findUniqueOrThrow({ where: { id: u.clientId } });
    expect(mandant.mandateEndedAt).toEqual(new Date('2026-06-30T00:00:00Z'));
  });

  it.each(anlagen)('%s: der Abschluss wartet auf eine offene Anlage', async (tabelle, anlegen) => {
    const u = await uebergabe();
    let abschluss: ReturnType<typeof u.abschliessen> | undefined;
    await alsPerson(async (tx) => {
      await anlegen(tx, u);
      abschluss = u.abschliessen();
      await wartetAufSperre(owner, await sitzung(tx), abschluss);
    });
    // Der Abschluss sieht die neue Anforderung und verlangt eine neue Vorbereitung.
    if (tabelle === 'request') {
      await anwendungAbgewiesen(abschluss!, { meldung: /Akte oder Mandatsstatus geändert/ });
    } else {
      await expect(abschluss).resolves.toMatchObject({ clientId: u.clientId });
      const offen = await owner.gwgOnboardingInvite.count({
        where: { clientId: u.clientId, status: { in: ['PENDING', 'STARTED'] } },
      });
      expect(offen).toBe(0);
    }
  });
});
