// Fachkatalog: DOC-UPLOAD-JOURNAL-001, DOC-OBJECT-LOCK-001, DOC-VERSION-IMMUTABILITY-001
// Fachkatalog: ACCESS-TENANT-RLS-001, PORTAL-INBOX-SUBMISSION-001, PAYROLL-INTAKE-001
// =============================================================================
// upload-abschluss gegen PostgreSQL: Der Worker prüft, was das Portal ungeprüft eingetragen hat,
// legt es mit seiner Frist ab und trägt das Ergebnis ein. Geschrieben wird im SYSTEM-Kontext über
// taxtronik_app; Objektspeicher und Virenscanner sind ersetzt (mocks/speicher.ts).
//
// Die Uhr der Läufe steht im Jahr 2001, wie `createdAt` der Zeilen: Fremde Uploads derselben
// Datenbank fallen durch den Speicher ohne Datei nicht auf und bleiben offen.
// =============================================================================
import { createHash, randomUUID } from 'node:crypto';
import { afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import type { DocumentClassification, DocumentOrigin, Prisma } from '@prisma/client';
import { ohneSchutztrigger } from '@taxtronik/db/testing/admin-verbindung';
import { dbSuite } from '@taxtronik/db/testing/db-suite';
import { sitzung, wartetAufSperre } from '@taxtronik/db/testing/sperren';
import {
  assertAppRoleConnection,
  createActiveClientFixture,
  createStaffFixture,
  createTenantFixture,
} from '../../__tests__/app-role-db';

const m = vi.hoisted(() => ({
  belege: vi.fn(async (..._args: unknown[]) => undefined),
  ereignis: vi.fn(async (..._args: unknown[]) => undefined),
}));
vi.mock('bullmq', () => import('./mocks/bullmq'));
vi.mock('../../queues', () => ({ connection: {}, queues: { fibuBelege: { add: m.belege } } }));
vi.mock('../../logger', () => ({
  log: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));
vi.mock('../../n8n-emit', () => ({ emitN8nEventFromWorker: m.ereignis }));
vi.mock('@taxtronik/storage', async (laden) =>
  (await import('./mocks/speicher')).mitSpeicher(laden),
);

import { prisma, withSystemContext, type TxClient } from '@taxtronik/db';
import { EvidenceService, LocalTimestampAdapter } from '@taxtronik/evidence';
import { prismaOwner as owner } from '../../prisma-owner';
import { startRunBudget } from '../../run-budget';
import { TenantRun } from '../../tenant-run';
import { runUploadAbschluss, Wartezeiten } from '../upload-abschluss';
import { speicher } from './mocks/speicher';

const MINUTE = 60_000;
const BEGINN = new Date('2001-03-01T10:00:00.000Z');
const nach = (minuten: number) => new Date(BEGINN.getTime() + minuten * MINUTE);

dbSuite('Uploads aus dem Portal abschließen (PostgreSQL)', () => {
  let tenantId = '';
  let clientId = '';
  let staffId = '';
  let fuehrendId = '';
  let kontaktId = '';
  let wartezeiten = new Wartezeiten();

  const lauf = async (uhr = nach(1)) => {
    const run = new TenantRun('upload-abschluss');
    const ergebnis = await runUploadAbschluss(run, startRunBudget(), wartezeiten, () => uhr);
    return { ...ergebnis, fehler: run.failed };
  };
  const schluessel = (stufe = 'none') => `tenants/${tenantId}/${stufe}/2001/03/${randomUUID()}.bin`;

  interface Vorgabe {
    stufe?: 'none' | 'gwg' | 'gobd';
    classification?: DocumentClassification;
    origin?: DocumentOrigin | null;
    dokument?: Partial<Prisma.DocumentUncheckedCreateInput>;
    fassung?: Partial<Prisma.DocumentVersionUncheckedCreateInput>;
  }
  const BUCKET = { none: 'general', gwg: 'gwg', gobd: 'gobd' };

  /** Zeile, wie das Portal sie einträgt; die Datei liegt im Eingang. */
  async function dokument(inhalt: string, vorgabe: Vorgabe = {}) {
    const { stufe = 'none', classification = 'GENERAL', origin = 'PORTAL_UPLOAD' } = vorgabe;
    const key = schluessel(stufe);
    const sha256 = speicher.lege('eingang', key, inhalt, BEGINN);
    const { id, versions } = await owner.document.create({
      data: {
        tenantId,
        clientId,
        title: 'beleg.pdf',
        classification,
        mimeType: 'application/pdf',
        ...(origin ? { origin } : {}),
        ...vorgabe.dokument,
        versions: {
          create: {
            versionNo: 1,
            storageBucket: BUCKET[stufe],
            storageKey: key,
            sha256: new Uint8Array(sha256),
            sizeBytes: BigInt(Buffer.byteLength(inhalt)),
            createdById: kontaktId,
            createdAt: BEGINN,
            ...vorgabe.fassung,
          },
        },
      },
      select: { id: true, versions: { select: { id: true } } },
    });
    return { id, versionId: versions[0]!.id, key, ort: `${BUCKET[stufe]}/${key}` };
  }
  /** Anlage der Mandantenpost, wie das Portal sie einträgt; bei CONSUMED mit ihrer Nachricht. */
  async function anlage(inhalt: string, status: 'OPEN' | 'EXPIRED' | 'CONSUMED' = 'OPEN') {
    const key = schluessel();
    const sha256 = speicher.lege('eingang', key, inhalt, BEGINN);
    const zeile = await ohneSchutztrigger(async (tx) => {
      const { id: batchId } = await tx.portalInboxUploadBatch.create({
        data: {
          tenantId,
          clientId,
          createdByContactId: kontaktId,
          purpose: 'NEW_THREAD',
          status,
          ...(status === 'CONSUMED'
            ? { consumedAt: BEGINN, manifestSha256: new Uint8Array(32) }
            : {}),
        },
      });
      const abgesendet =
        status === 'CONSUMED'
          ? await tx.portalInboxThread.create({
              data: {
                tenantId,
                clientId,
                subject: 'Belege',
                createdByContactId: kontaktId,
                messages: {
                  create: {
                    authorType: 'CLIENT_CONTACT',
                    authorId: kontaktId,
                    body: 'Anbei',
                    clientMutationId: randomUUID(),
                  },
                },
              },
              select: { id: true, messages: { select: { id: true } } },
            })
          : null;
      const { id } = await tx.portalInboxAttachment.create({
        data: {
          tenantId,
          clientId,
          batchId,
          messageId: abgesendet?.messages[0]!.id ?? null,
          originalName: 'beleg.pdf',
          mimeType: 'application/pdf',
          storageBucket: 'general',
          storageKey: key,
          sha256: new Uint8Array(sha256),
          sizeBytes: BigInt(Buffer.byteLength(inhalt)),
          position: 0,
          createdAt: BEGINN,
        },
      });
      return { id, batchId, threadId: abgesendet?.id };
    });
    return { ...zeile, key };
  }
  const stand = async (versionId: string) => {
    const { document, ...fassung } = await owner.documentVersion.findUniqueOrThrow({
      where: { id: versionId },
      select: {
        scanStatus: true,
        scanCompletedAt: true,
        storageVersionId: true,
        immutable: true,
        document: { select: { retentionUntil: true } },
      },
    });
    return { ...fassung, retentionUntil: document.retentionUntil };
  };
  const OFFEN = {
    scanStatus: 'PENDING',
    scanCompletedAt: null,
    storageVersionId: null,
    immutable: false,
    retentionUntil: null,
  };
  const protokoll = (resourceId: string) =>
    owner.auditLog.findMany({
      where: { tenantId, resourceId },
      orderBy: { id: 'asc' },
      select: { action: true, actorType: true, after: true },
    });
  /** Offene Hinweise der Kanzlei zu abgewiesenen Dateien. */
  const hinweise = () =>
    owner.notification.findMany({
      where: { tenantId, kind: 'UPLOAD_REJECTED', readAt: null },
      orderBy: { createdAt: 'asc' },
      select: { staffId: true, clientId: true, resourceType: true, resourceId: true, href: true },
    });
  const formular = async (data: Partial<Prisma.FormSubmissionUncheckedCreateInput>) => {
    const { id: templateId } = await owner.formTemplate.create({
      data: { tenantId, name: `Fragebogen ${randomUUID()}`, createdByStaff: staffId },
    });
    const { id } = await owner.formSubmission.create({
      data: {
        tenantId,
        clientId,
        templateId,
        name: 'Fragebogen',
        createdByStaff: fuehrendId,
        ...data,
      },
    });
    return id;
  };
  /** Lauf, während ein anderer Vorgang erst `zuerst` sperrt und dann, wenn der Lauf wartet, `danach`. */
  const waehrendGesperrt = async (
    zuerst: (tx: TxClient) => Promise<unknown>,
    danach: (tx: TxClient) => Promise<unknown>,
  ) => {
    const { abschluss } = await withSystemContext(tenantId, async (tx) => {
      await zuerst(tx);
      const abschluss = lauf();
      await wartetAufSperre(owner, await sitzung(tx), abschluss);
      await danach(tx);
      return { abschluss };
    });
    return abschluss;
  };
  const imEingang = () => [...speicher.objekte.keys()].filter((ort) => ort.startsWith('eingang/'));

  beforeAll(async () => {
    await assertAppRoleConnection(prisma);
    tenantId = await createTenantFixture(owner, 'upload-abschluss');
    staffId = await createStaffFixture(owner, tenantId, { name: 'zustaendig' });
    clientId = await createActiveClientFixture(owner, tenantId, staffId, 'upload');
    await owner.clientResponsibility.create({
      data: { tenantId, clientId, staffId, role: 'HAUPTBEARBEITER' },
    });
    fuehrendId = await createStaffFixture(owner, tenantId, { name: 'fuehrend' });
    ({ id: kontaktId } = await owner.clientContact.create({
      data: {
        tenantId,
        clientId,
        email: `${randomUUID()}@example.test`,
        fullName: 'Anna Muster',
      },
      select: { id: true },
    }));
  });
  beforeEach(() => {
    speicher.leere();
    wartezeiten = new Wartezeiten();
    m.belege.mockClear();
    m.ereignis.mockReset();
  });
  // Was offen blieb, soll den nächsten Fall nicht treffen.
  afterEach(async () => {
    await owner.notification.deleteMany({ where: { tenantId } });
    await owner.documentVersion.updateMany({
      where: { document: { tenantId }, scanStatus: 'PENDING', immutable: false },
      data: { scanStatus: 'SCAN_ERROR', scanCompletedAt: new Date() },
    });
  });

  it('legt eine saubere Datei ab, gibt sie frei und meldet sie einmal', async () => {
    const upload = await dokument('sauber');
    expect(await lauf()).toMatchObject({ geprueft: 1, abgewiesen: 0, fehler: 0 });
    expect(await stand(upload.versionId)).toEqual({
      scanStatus: 'CLEAN',
      scanCompletedAt: nach(1),
      storageVersionId: speicher.objekte.get(upload.ort)!.versionId,
      immutable: false,
      retentionUntil: null,
    });
    expect(imEingang()).toEqual([]);
    expect(await protokoll(upload.id)).toMatchObject([
      { action: 'document.upload.complete', actorType: 'SYSTEM' },
    ]);
    expect(m.ereignis).toHaveBeenCalledExactlyOnceWith(
      'document.uploaded',
      {
        tenantId,
        documentId: upload.id,
        classification: 'GENERAL',
        clientId,
        isGobd: false,
        source: 'portal',
      },
      { tenantId, dedupeKey: `document.uploaded:${upload.id}` },
    );
    expect(await lauf()).toMatchObject({ geprueft: 0, aufgeraeumt: 0 });
    expect(await hinweise()).toEqual([]);
  });

  it.each([
    ['gobd', 'GOBD_INVOICE', '2010-01-01'],
    ['gwg', 'GWG_EVIDENCE', '2007-01-01'],
  ] as const)(
    'setzt Sperre und Frist (%s) ab dem Eintrag, nicht ab der Prüfung',
    async (stufe, classification, frist) => {
      const upload = await dokument('mit Frist', { stufe, classification });
      expect(await lauf(new Date('2002-01-02T10:00:00.000Z'))).toMatchObject({ geprueft: 1 });
      const { retentionUntil, ...fassung } = await stand(upload.versionId);
      expect(fassung).toMatchObject({ scanStatus: 'CLEAN', immutable: true });
      expect(retentionUntil!.toISOString().slice(0, 10)).toBe(frist);
      expect(speicher.objekte.get(upload.ort)!.retentionUntil).toEqual(retentionUntil);
      expect(m.ereignis).not.toHaveBeenCalled();
    },
  );

  it('weist eine befallene Datei ab; am Ziel steht nichts', async () => {
    const upload = await dokument('BEFALLEN');
    expect(await lauf()).toMatchObject({ geprueft: 0, abgewiesen: 1, fehler: 0 });
    expect(await stand(upload.versionId)).toMatchObject({
      scanStatus: 'INFECTED',
      storageVersionId: null,
    });
    expect([...speicher.objekte.keys()]).toEqual([]);
    expect(await protokoll(upload.id)).toMatchObject([
      { action: 'document.upload.rejected', after: { grund: 'INFIZIERT' } },
    ]);
    expect(m.ereignis).not.toHaveBeenCalled();
    expect(await hinweise()).toEqual([
      {
        staffId,
        clientId,
        resourceType: 'document',
        resourceId: upload.id,
        href: `/staff/documents/${upload.id}`,
      },
    ]);
  });

  // REQ-LIFECYCLE-001: Ob die Datei noch einmal kommen soll, entscheidet die Kanzlei.
  it('führt den Hinweis zur Anforderung, ohne sie wieder zu öffnen', async () => {
    const upload = await dokument('BEFALLEN');
    const { id } = await owner.request.create({
      data: {
        tenantId,
        clientId,
        title: 'Belege',
        description: 'Bitte senden',
        status: 'RESPONDED',
        createdByStaff: fuehrendId,
        responses: {
          create: {
            authorType: 'CLIENT_CONTACT',
            authorId: kontaktId,
            message: 'Anbei',
            documentId: upload.id,
          },
        },
      },
      select: { id: true },
    });
    expect(await lauf()).toMatchObject({ abgewiesen: 1, fehler: 0 });
    expect(await hinweise()).toEqual([
      {
        staffId: fuehrendId,
        clientId,
        resourceType: 'request',
        resourceId: id,
        href: `/staff/requests/${id}`,
      },
    ]);
    expect((await owner.request.findUniqueOrThrow({ where: { id } })).status).toBe('RESPONDED');
  });

  // Dort steht die Datei, und Schließen, Wiederöffnen oder Prüfen erledigt den Hinweis.
  it.each([true, false])(
    'führt den Hinweis zur Datei eines Formulars zum Formular (mit Anforderung: %s)',
    async (angefordert) => {
      const id = await formular({
        status: 'SUBMITTED',
        submittedAt: BEGINN,
        createdByStaff: angefordert ? staffId : fuehrendId,
        ...(angefordert
          ? {
              requests: {
                create: {
                  tenantId,
                  clientId,
                  title: 'Belege',
                  description: 'Bitte senden',
                  status: 'RESPONDED',
                  createdByStaff: fuehrendId,
                },
              },
            }
          : {}),
      });
      for (const formFieldKey of ['beleg', 'nachweis']) {
        await dokument('BEFALLEN', { dokument: { formSubmissionId: id, formFieldKey } });
      }
      expect(await lauf()).toMatchObject({ abgewiesen: 2, fehler: 0 });
      expect(await hinweise()).toEqual([
        {
          staffId: fuehrendId,
          clientId,
          resourceType: 'form_submission',
          resourceId: id,
          href: `/staff/forms/submissions/${id}`,
        },
      ]);
    },
  );

  // Der Mandant sieht den Stand im Formular und kann es so nicht absenden.
  it.each(['PENDING', 'DRAFT'] as const)(
    'meldet der Kanzlei nichts, solange das Formular nicht abgegeben ist (%s)',
    async (status) => {
      const id = await formular({ status });
      const { versionId } = await dokument('BEFALLEN', {
        dokument: { formSubmissionId: id, formFieldKey: 'beleg' },
      });
      expect(await lauf()).toMatchObject({ abgewiesen: 1, fehler: 0 });
      expect((await stand(versionId)).scanStatus).toBe('INFECTED');
      expect(await hinweise()).toEqual([]);
    },
  );

  it('meldet die Abweisung, wenn der Mandant das Formular in diesem Augenblick abgibt', async () => {
    const id = await formular({ status: 'DRAFT' });
    await dokument('BEFALLEN', { dokument: { formSubmissionId: id, formFieldKey: 'beleg' } });
    const abschluss = await waehrendGesperrt(
      (tx) => tx.$queryRaw`SELECT id FROM form_submission WHERE id = ${id}::uuid FOR UPDATE`,
      (tx) =>
        tx.formSubmission.update({
          where: { id },
          data: { status: 'SUBMITTED', submittedAt: BEGINN },
        }),
    );
    expect(abschluss).toMatchObject({ abgewiesen: 1, fehler: 0 });
    expect(await hinweise()).toMatchObject([{ resourceType: 'form_submission', resourceId: id }]);
  });

  it('nimmt nur die eingetragenen Bytes an', async () => {
    const upload = await dokument('geprüft');
    speicher.lege('eingang', upload.key, 'getauscht', BEGINN);
    expect(await lauf()).toMatchObject({ abgewiesen: 1 });
    expect((await stand(upload.versionId)).scanStatus).toBe('SCAN_ERROR');
    expect(speicher.objekte.has(upload.ort)).toBe(false);
    expect(await protokoll(upload.id)).toMatchObject([{ after: { grund: 'ABWEICHEND' } }]);
  });

  it('wartet eine Stunde auf eine fehlende Datei und gibt dann auf', async () => {
    const upload = await dokument('verloren');
    speicher.leere();
    expect(await lauf(nach(59))).toMatchObject({ geprueft: 0, abgewiesen: 0, fehler: 0 });
    expect(await stand(upload.versionId)).toEqual(OFFEN);
    expect(await lauf(nach(61))).toMatchObject({ abgewiesen: 1 });
    expect((await stand(upload.versionId)).scanStatus).toBe('SCAN_ERROR');
  });

  it('versucht es nach einem einzelnen Fehler im selben Lauf noch einmal', async () => {
    const upload = await dokument('Verbindung reißt einmal ab');
    speicher.beimScan = async () => {
      speicher.beimScan = undefined;
      throw new Error('read ECONNRESET');
    };
    expect(await lauf()).toMatchObject({ geprueft: 1, fehler: 1 });
    expect((await stand(upload.versionId)).scanStatus).toBe('CLEAN');
  });

  it('lässt bei einem Ausfall die Datei offen und die anderen weiterlaufen', async () => {
    const [erste, zweite] = [await dokument('scheitert'), await dokument('läuft')];
    speicher.beimScan = async (inhalt) => {
      if (inhalt === 'scheitert') throw new Error('Virenscanner nicht erreichbar');
    };
    expect(await lauf()).toMatchObject({ geprueft: 1, abgewiesen: 0, fehler: 2 });
    expect((await stand(erste.versionId)).scanStatus).toBe('PENDING');
    expect((await stand(zweite.versionId)).scanStatus).toBe('CLEAN');
    // Erst nach einer Pause wieder, dann mit Erfolg.
    speicher.beimScan = undefined;
    expect(await lauf()).toMatchObject({ geprueft: 0, fehler: 0 });
    expect(await lauf(nach(2))).toMatchObject({ geprueft: 1 });
    expect((await stand(erste.versionId)).scanStatus).toBe('CLEAN');
  });

  it('nimmt andere Dateien an, während 33.000 warten, und danach auch die wartende', async () => {
    const [wartende, neue] = [await dokument('wartet'), await dokument('neu')];
    for (const id of [wartende.versionId, ...Array.from({ length: 33_000 }, () => randomUUID())]) {
      wartezeiten.scheitert(id, BEGINN.getTime());
      wartezeiten.scheitert(id, nach(1).getTime());
    }
    expect(await lauf()).toMatchObject({ geprueft: 1, fehler: 0 });
    expect((await stand(neue.versionId)).scanStatus).toBe('CLEAN');
    expect(await stand(wartende.versionId)).toEqual(OFFEN);
    expect(await lauf(nach(2))).toMatchObject({ geprueft: 1 });
    expect((await stand(wartende.versionId)).scanStatus).toBe('CLEAN');
  });

  it('findet eine schon abgelegte Datei nach einem Abbruch wieder', async () => {
    const upload = await dokument('abgebrochen', { stufe: 'gwg', classification: 'GWG_EVIDENCE' });
    speicher.nachAblage = async () => {
      throw new Error('Worker beendet');
    };
    expect(await lauf()).toMatchObject({ geprueft: 0, fehler: 2 });
    const abgelegt = speicher.objekte.get(upload.ort)!;
    speicher.nachAblage = undefined;
    // Auch über den Jahreswechsel dieselbe Frist wie am Objekt.
    expect(await lauf(new Date('2002-01-02T10:00:00.000Z'))).toMatchObject({ geprueft: 1 });
    expect(await stand(upload.versionId)).toMatchObject({
      scanStatus: 'CLEAN',
      storageVersionId: abgelegt.versionId,
      retentionUntil: abgelegt.retentionUntil,
    });
  });

  it('merkt eine Datei zum Löschen vor, deren Zeile während der Prüfung verschwand', async () => {
    const upload = await dokument('verworfen');
    speicher.nachAblage = async () => {
      await owner.document.delete({ where: { id: upload.id } });
    };
    expect(await lauf()).toMatchObject({ geprueft: 0, verworfen: 1, fehler: 0 });
    expect(
      await owner.storageOrphan.findMany({
        where: { storageKey: upload.key },
        select: { storageBucket: true, storageVersionId: true, tenantId: true },
      }),
    ).toEqual([
      {
        storageBucket: 'general',
        storageVersionId: speicher.objekte.get(upload.ort)!.versionId,
        tenantId,
      },
    ]);
    expect(imEingang()).toEqual([]);
  });

  it('rührt offene Uploads der Kanzlei und Altbestand nicht an', async () => {
    const kanzlei = await dokument('Kanzlei', { origin: null });
    const altbestand = await dokument('früher', {
      stufe: 'gobd',
      classification: 'GOBD_INVOICE',
      fassung: { immutable: true },
    });
    expect(await lauf(nach(5))).toMatchObject({ geprueft: 0, abgewiesen: 0, fehler: 0 });
    for (const { versionId } of [kanzlei, altbestand]) {
      expect((await stand(versionId)).scanStatus).toBe('PENDING');
    }
  });

  it('räumt den Eingang nach einer Stunde, aber keine offene Datei', async () => {
    const offen = await dokument('bleibt');
    speicher.beimScan = async () => {
      throw new Error('Virenscanner nicht erreichbar');
    };
    speicher.lege('eingang', schluessel(), 'ohne Zeile', BEGINN);
    speicher.lege('eingang', schluessel(), 'eben erst', nach(60));
    expect(await lauf(nach(61))).toMatchObject({ aufgeraeumt: 1 });
    expect(imEingang()).toHaveLength(2);
    expect(imEingang()).toContain(`eingang/${offen.key}`);
  });

  it('gibt Belege für fibu erst nach dem Ergebnis weiter, auch abgewiesene', async () => {
    for (const inhalt of ['Beleg', 'Beleg BEFALLEN']) {
      const upload = await dokument(inhalt, { stufe: 'gobd', classification: 'GOBD_INVOICE' });
      const { sha256 } = await owner.documentVersion.findUniqueOrThrow({
        where: { id: upload.versionId },
        select: { sha256: true },
      });
      await ohneSchutztrigger((tx) =>
        tx.fibuDocumentReference.create({
          data: {
            tenantId,
            clientId,
            documentId: upload.id,
            documentVersionId: upload.versionId,
            sha256,
            fibuSubject: 'BELEG',
            fibuBelegZweck: 'TAXONE_EINGANG',
            vonArt: 'MANDANT',
            vonId: kontaktId,
            createdBy: kontaktId,
          },
        }),
      );
      m.belege.mockClear();
      await lauf();
      expect(m.belege).toHaveBeenCalledExactlyOnceWith(
        'einreichen',
        expect.objectContaining({ dokumentId: upload.id, versionId: upload.versionId }),
        expect.objectContaining({ jobId: expect.any(String) }),
      );
    }
    expect(m.ereignis).not.toHaveBeenCalled();
  });

  // CLIENT-ASSISTANCE-001: Die Frist beginnt mit der Fassung, hier im Jahr vor dem Upload.
  it('stellt die Ausgabe eines Assistenten bereit', async () => {
    const upload = await dokument('Ausgabe', {
      stufe: 'gobd',
      classification: 'GOBD_INVOICE',
      origin: 'PORTAL_ASSISTANCE',
    });
    const { id } = await ohneSchutztrigger(async (tx) => {
      const { id: caseId } = await tx.clientAssistanceCase.create({
        data: {
          tenantId,
          clientId,
          kind: 'EIGENBELEG',
          title: 'Eigenbeleg',
          schemaSnapshot: {},
          answers: {},
        },
      });
      const { id: revisionId } = await tx.clientAssistanceRevision.create({
        data: {
          caseId,
          revision: 1,
          answers: {},
          status: 'SUBMITTED',
          snapshotHash: '0'.repeat(64),
          actorId: kontaktId,
          actorType: 'CLIENT_CONTACT',
          occurredAt: new Date('2000-12-01T10:00:00.000Z'),
        },
      });
      return tx.clientAssistanceOutput.create({
        data: {
          revisionId,
          format: 'pdf',
          generatorVersion: '1',
          snapshotHash: '0'.repeat(64),
          manifest: {},
          status: 'PENDING',
          outputHash: createHash('sha256').update('Ausgabe').digest('hex'),
          documentVersionId: upload.versionId,
          createdBy: kontaktId,
          actorType: 'CLIENT_CONTACT',
        },
      });
    });
    await lauf();
    expect(await owner.clientAssistanceOutput.findUnique({ where: { id } })).toMatchObject({
      status: 'READY',
      completedAt: nach(1),
    });
    expect((await stand(upload.versionId)).retentionUntil).toEqual(
      new Date('2009-01-01T00:00:00.000Z'),
    );
  });

  it('schließt Anlagen der Mandantenpost ab, aber keine abgelaufener Entwürfe', async () => {
    const [sauber, befallen, abgelaufen] = [
      await anlage('sauber'),
      await anlage('BEFALLEN', 'CONSUMED'),
      await anlage('abgelaufen', 'EXPIRED'),
    ];
    expect(await lauf()).toMatchObject({ geprueft: 1, abgewiesen: 1, fehler: 0 });
    const zeile = ({ id }: { id: string }) =>
      owner.portalInboxAttachment.findUniqueOrThrow({
        where: { id },
        select: { scanStatus: true, storageVersionId: true, decision: true },
      });
    expect(await Promise.all([sauber, befallen, abgelaufen].map(zeile))).toEqual([
      {
        scanStatus: 'CLEAN',
        storageVersionId: speicher.objekte.get(`general/${sauber.key}`)!.versionId,
        decision: 'PENDING_REVIEW',
      },
      { scanStatus: 'BLOCKED', storageVersionId: null, decision: 'BLOCKED' },
      { scanStatus: 'PENDING', storageVersionId: null, decision: 'PENDING_REVIEW' },
    ]);
    expect(await protokoll(sauber.id)).toMatchObject([{ action: 'portal_inbox.upload.complete' }]);
    expect(await hinweise()).toMatchObject([
      {
        staffId,
        clientId,
        resourceType: 'portal_inbox_thread',
        resourceId: befallen.threadId,
        href: `/staff/inbox/${befallen.threadId}`,
      },
    ]);

    // Ein Entwurf mit abgewiesener Datei lässt sich nicht absenden: Die Kanzlei erfährt nichts.
    await owner.notification.deleteMany({ where: { tenantId } });
    await anlage('Entwurf BEFALLEN');
    expect(await lauf()).toMatchObject({ abgewiesen: 1, fehler: 0 });
    expect(await hinweise()).toEqual([]);
  });

  // Absenden und Verwerfen im Portal sperren erst Stapel oder Dokument, dann die Datei.
  it('wartet auf das Absenden, ohne die Anlage festzuhalten', async () => {
    const { id, batchId } = await anlage('wird gerade abgesendet');
    const abschluss = await waehrendGesperrt(
      (tx) => tx.$queryRaw`
        SELECT id FROM portal_inbox_upload_batch WHERE id = ${batchId}::uuid FOR UPDATE`,
      (tx) => tx.$queryRaw`
        SELECT id FROM portal_inbox_attachment WHERE id = ${id}::uuid FOR UPDATE`,
    );
    expect(abschluss).toMatchObject({ geprueft: 1, fehler: 0 });
  });

  it('wartet auf das Verwerfen, ohne die Fassung festzuhalten', async () => {
    const { id, versionId } = await dokument('wird vielleicht verworfen');
    const abschluss = await waehrendGesperrt(
      (tx) => tx.$queryRaw`SELECT id FROM document WHERE id = ${id}::uuid FOR UPDATE`,
      (tx) => tx.$queryRaw`
        SELECT id FROM document_version WHERE id = ${versionId}::uuid FOR UPDATE`,
    );
    expect(abschluss).toMatchObject({ geprueft: 1, fehler: 0 });
  });

  // Eine Antwort sperrt erst den Verlauf, dann die Prüfkette.
  it('meldet eine Abweisung, ohne die Prüfkette festzuhalten', async () => {
    const { threadId } = await anlage('BEFALLEN', 'CONSUMED');
    const abschluss = await waehrendGesperrt(
      (tx) => tx.$queryRaw`
        SELECT id FROM portal_inbox_thread WHERE id = ${threadId}::uuid FOR UPDATE`,
      (tx) =>
        new EvidenceService(new LocalTimestampAdapter()).record(tx, {
          tenantId,
          actorType: 'SYSTEM',
          actorId: null,
          action: 'probe',
          resourceType: 'portal_inbox_thread',
          resourceId: threadId!,
        }),
    );
    expect(abschluss).toMatchObject({ abgewiesen: 1, fehler: 0 });
  });

  it('schließt Lohnanlagen auch nach Ablauf des Vorgangs ab', async () => {
    const anlage = async (inhalt: string) => {
      const key = schluessel();
      const sha256 = speicher.lege('eingang', key, inhalt, BEGINN);
      const { id } = await ohneSchutztrigger(async (tx) => {
        const { id: intakeId } = await tx.payrollIntake.create({
          data: {
            tenantId,
            clientId,
            employeeLabel: 'Anna Muster',
            schemaSnapshot: {},
            expiresAt: new Date(Date.now() - MINUTE),
            createdByStaff: fuehrendId,
          },
        });
        return tx.payrollAttachment.create({
          data: {
            tenantId,
            intakeId,
            audience: 'EMPLOYER',
            uploadedBy: kontaktId,
            revision: 1,
            filename: 'vertrag.pdf',
            mimeType: 'application/pdf',
            storageBucket: 'general',
            storageKey: key,
            sha256: sha256.toString('hex'),
            sizeBytes: BigInt(Buffer.byteLength(inhalt)),
            createdAt: BEGINN,
          },
        });
      });
      return id;
    };
    const [sauber, befallen] = [await anlage('sauber'), await anlage('BEFALLEN')];
    expect(await lauf()).toMatchObject({ geprueft: 1, abgewiesen: 1, fehler: 0 });
    const status = async (id: string) =>
      (await owner.payrollAttachment.findUniqueOrThrow({ where: { id } })).status;
    expect([await status(sauber), await status(befallen)]).toEqual(['COMPLETE', 'BLOCKED']);
    const { intakeId } = await owner.payrollAttachment.findUniqueOrThrow({
      where: { id: befallen },
    });
    expect(await hinweise()).toMatchObject([
      { staffId: fuehrendId, resourceType: 'client', href: `/staff/payroll?id=${intakeId}` },
    ]);
  });
});
