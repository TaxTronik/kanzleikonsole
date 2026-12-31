import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => {
  return {
    portalActionGuard: vi.fn(),
    withTenantContext: vi.fn(),
    checkPortalWriteLimit: vi.fn(),
    checkRateLimit: vi.fn(),
    assertPortalFeature: vi.fn(),
    deleteObject: vi.fn(),
    deleteObjectVersion: vi.fn(),
    evidenceRecord: vi.fn(),
    emitN8nEvent: vi.fn(),
    recipients: vi.fn(),
    notifyMany: vi.fn(),
    notifyResponse: vi.fn(),
    revalidatePath: vi.fn(),
  };
});

vi.mock('next/cache', () => ({ revalidatePath: h.revalidatePath }));
vi.mock('@taxtronik/db', () => ({ withTenantContext: h.withTenantContext }));
vi.mock('@taxtronik/storage', async () => {
  const { storageJournal } = await import('@/server/documents/__tests__/storage-journal-fake');
  return {
    prepareBytesCommitWithTier: storageJournal.prepare,
    commitPreparedBytes: storageJournal.commit,
    deleteObject: h.deleteObject,
    deleteObjectVersion: h.deleteObjectVersion,
  };
});
vi.mock('@/server/db/prisma-owner', async () => {
  const { storageJournal } = await import('@/server/documents/__tests__/storage-journal-fake');
  return { prismaOwner: storageJournal.owner };
});
vi.mock('@/server/logger', () => ({ log: { error: vi.fn(), warn: vi.fn(), info: vi.fn() } }));
vi.mock('@/server/container', () => ({ evidenceService: { record: h.evidenceRecord } }));
vi.mock('@/server/db/prisma-bytes', () => ({ prismaBytes: (value: unknown) => value }));
vi.mock('@/server/n8n/emit', () => ({ emitN8nEvent: h.emitN8nEvent }));
// ACCESS-NOTIFICATION-RECIPIENT-001: Auswahl und Rückfall belegt portal-producers-db.test.ts.
vi.mock('@/server/notifications/service', () => ({ notifyMany: h.notifyMany }));
vi.mock('@/server/notifications/client-recipients', () => ({
  BETREUENDE_ROLLEN: ['BERUFSTRAEGER', 'HAUPTBEARBEITER'],
  resolveClientEventRecipientsTx: h.recipients,
}));
vi.mock('@/server/requests/client-response', () => ({ notifyClientResponseTx: h.notifyResponse }));
vi.mock('@/server/rate-limit', () => ({
  checkRateLimit: h.checkRateLimit,
  checkPortalWriteLimit: h.checkPortalWriteLimit,
}));
vi.mock('@/server/settings/portal-features', () => ({
  assertPortalFeature: h.assertPortalFeature,
}));
vi.mock('@/server/auth/rbac', async () => ({
  // F-03: echtes Fehler-Mapping statt Nachbau (toActionError, Fehlerklassen).
  ...(await import('@/server/actions/to-action-error')),
}));
vi.mock('@/server/actions/portal-action', async () => ({
  ActionError: (await import('@/server/actions/action-error')).ActionError,
  portalActionGuard: h.portalActionGuard,
  // K-02: echter mehrphasiger Ablauf über dem Gate-Mock.
  portalAction: (
    await vi.importActual<typeof import('@/server/actions/action-runner')>(
      '@/server/actions/action-runner',
    )
  ).createActionRunner(h.portalActionGuard),
}));

import {
  discardFormFileAction,
  saveSubmissionDraftAction,
  submitSubmissionAction,
  uploadFormFileAction,
} from '../actions';
import { storageJournal } from '@/server/documents/__tests__/storage-journal-fake';
import { MAX_UPLOAD_BYTES_BY_KIND } from '@/lib/upload-limits.mjs';
import { freezeFormSchema } from '@/server/forms/schema-snapshot';
import { formAnswerProgress } from '@/server/workflows/dashboard-policy';

// P-19: Jeder Schreibpfad, der Antworten ändert, speichert im selben Update den
// Fortschritt dieser Antworten. Die Dokument-IDs der Fixtures sind keine UUIDs;
// das einzige Feld zählt deshalb nie als ausgefüllt.
const PROGRESS_FILE_MISSING = {
  answerProgressAt: expect.any(Date),
  answerProgressFilled: 0,
  answerProgressTotal: 1,
  answerProgressRequiredFilled: 0,
  answerProgressRequiredTotal: 0,
};

/** F-09: Datei binär als File in FormData; Metadaten vom File. */
function uploadFile(input: {
  submissionId: string;
  fieldKey: string;
  fileName: string;
  mimeType: string;
  base64: string;
}) {
  const upload = new FormData();
  upload.set(
    'file',
    new File([Buffer.from(input.base64, 'base64')], input.fileName, { type: input.mimeType }),
  );
  return uploadFormFileAction(
    { submissionId: input.submissionId, fieldKey: input.fieldKey },
    upload,
  );
}

const SUBMISSION_ID = '11111111-1111-4111-8111-111111111111';

/** FORM-SCHEMA-SNAPSHOT-001: eingefrorener Stand, wie ihn die Datenbank bei der Anlage bildet. */
function schemaSnapshot(fields: Array<Record<string, unknown>>) {
  return {
    version: 1,
    name: 'Formular Muster',
    description: null,
    introMd: null,
    fields: fields.map((field) => ({
      id: String(field['key']),
      options: null,
      helpText: null,
      defaultValue: null,
      minValue: null,
      maxValue: null,
      ...field,
    })),
  };
}

function submission() {
  return {
    id: SUBMISSION_ID,
    tenantId: 'tenant-1',
    clientId: 'client-1',
    status: 'DRAFT',
    requestId: 'request-1',
    schemaSnapshot: schemaSnapshot([{ key: 'name', label: 'Name', required: true, type: 'TEXT' }]),
  };
}

function fileSubmission(answers: Record<string, unknown> = {}) {
  return {
    ...submission(),
    answers,
    schemaSnapshot: schemaSnapshot([
      {
        key: 'beleg',
        label: 'Beleg',
        required: false,
        type: 'FILE',
        minValue: null,
        maxValue: null,
        options: null,
      },
    ]),
  };
}

function mockTx(updateCount = 1) {
  const tx = {
    $queryRaw: vi.fn().mockResolvedValue([{ id: 'request-1' }]),
    $executeRaw: storageJournal.executeRaw,
    formSubmission: {
      findUnique: vi.fn().mockResolvedValue(submission()),
      updateMany: vi.fn().mockResolvedValue({ count: updateCount }),
    },
    request: {
      findMany: vi.fn().mockResolvedValue([{ id: 'request-1', status: 'OPEN' }]),
      findFirst: vi.fn().mockResolvedValue({ id: 'request-1', status: 'OPEN' }),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
    },
    document: {
      findMany: vi.fn().mockResolvedValue([]),
      findFirst: vi.fn().mockResolvedValue(null),
    },
    formSubmissionRevisionFile: { findFirst: vi.fn().mockResolvedValue(null) },
    storageOrphan: {
      upsert: vi.fn().mockResolvedValue({}),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
    },
  };
  h.withTenantContext.mockImplementation(
    async (_ctx: unknown, run: (client: typeof tx) => unknown) => run(tx),
  );
  return tx;
}

describe('Formular-Lifecycle', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    h.portalActionGuard.mockResolvedValue({
      ok: true,
      tenantId: 'tenant-1',
      contactId: 'contact-1',
      clientId: 'client-1',
      ctx: { tenantId: 'tenant-1', actorId: 'contact-1', actorType: 'CLIENT_CONTACT' },
    });
    h.checkPortalWriteLimit.mockResolvedValue({ ok: true });
    h.checkRateLimit.mockResolvedValue({ ok: true });
    h.assertPortalFeature.mockResolvedValue(undefined);
    storageJournal.reset();
    h.deleteObject.mockResolvedValue(undefined);
    h.deleteObjectVersion.mockResolvedValue(undefined);
    h.evidenceRecord.mockResolvedValue(undefined);
    h.emitN8nEvent.mockResolvedValue(undefined);
    h.recipients.mockResolvedValue(['staff-1']);
  });

  it('speichert Drafts ausschließlich aus PENDING oder DRAFT', async () => {
    const tx = mockTx();

    const result = await saveSubmissionDraftAction({
      submissionId: SUBMISSION_ID,
      answers: { name: 'Mara' },
    });

    expect(result).toMatchObject({ ok: true });
    expect(tx.formSubmission.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          id: SUBMISSION_ID,
          clientId: 'client-1',
          status: { in: ['PENDING', 'DRAFT'] },
        },
      }),
    );
  });

  // Fachkatalog: YEAR-END-CAMPAIGN-001
  it('P-19 speichert beim Entwurf und bei der Abgabe den Fortschritt genau dieser Antworten', async () => {
    const tx = mockTx();
    const field = {
      options: null,
      helpText: null,
      defaultValue: null,
      minValue: null,
      maxValue: null,
    };
    const schemaSnapshot = freezeFormSchema({
      name: 'Checkliste',
      description: null,
      introMd: null,
      fields: [
        { ...field, id: 'f1', key: 'name', label: 'Name', type: 'TEXT', required: true },
        { ...field, id: 'f2', key: 'info', label: 'Info', type: 'INFO_TEXT', required: false },
        { ...field, id: 'f3', key: 'betrag', label: 'Betrag', type: 'MONEY', required: false },
        { ...field, id: 'f4', key: 'ok', label: 'Bestätigt', type: 'CHECKBOX', required: true },
      ],
    });
    tx.formSubmission.findUnique.mockResolvedValue({
      ...submission(),
      answers: {},
      schemaSnapshot,
    } as never);
    const draft = { name: 'Mara', betrag: 0, ok: false };
    const final = { name: 'Mara', betrag: 0, ok: true };

    expect(
      await saveSubmissionDraftAction({ submissionId: SUBMISSION_ID, answers: draft }),
    ).toMatchObject({ ok: true });
    expect(await submitSubmissionAction({ submissionId: SUBMISSION_ID, answers: final })).toEqual({
      ok: true,
    });

    const [saved, submitted] = tx.formSubmission.updateMany.mock.calls.map(
      ([args]) => (args as { data: Record<string, unknown> }).data,
    );
    // Nullbetrag zählt; die Pflicht-Checkbox erst, wenn sie bestätigt ist.
    expect(formAnswerProgress(schemaSnapshot, draft)).toMatchObject({
      filled: 2,
      total: 3,
      requiredFilled: 1,
      requiredTotal: 2,
    });
    expect(saved).toEqual({
      answers: draft,
      status: 'DRAFT',
      answerProgressAt: expect.any(Date),
      answerProgressFilled: 2,
      answerProgressTotal: 3,
      answerProgressRequiredFilled: 1,
      answerProgressRequiredTotal: 2,
    });
    expect(submitted).toMatchObject({
      answers: final,
      status: 'SUBMITTED',
      answerProgressAt: expect.any(Date),
      answerProgressFilled: 3,
      answerProgressTotal: 3,
      answerProgressRequiredFilled: 2,
      answerProgressRequiredTotal: 2,
    });
  });

  it('YEAR-END-CAMPAIGN-001 detaches an archived source from the current draft without deleting its historical bytes', async () => {
    const tx = mockTx();
    const documentId = '22222222-2222-4222-8222-222222222222';
    tx.formSubmission.findUnique.mockResolvedValue(
      fileSubmission({ beleg: { documentId, fileName: 'old.pdf' } }),
    );
    tx.document.findFirst.mockResolvedValue({
      id: documentId,
      title: 'old.pdf',
      versions: [{ id: 'old-version' }, { id: 'later-version' }],
    } as never);
    tx.formSubmissionRevisionFile.findFirst.mockResolvedValue({ id: 'frozen-file' } as never);
    const result = await discardFormFileAction({
      submissionId: SUBMISSION_ID,
      fieldKey: 'beleg',
      documentId,
    });
    expect(result).toEqual({ ok: true });
    expect(tx.formSubmission.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({ data: { answers: { beleg: null }, ...PROGRESS_FILE_MISSING } }),
    );
    expect(h.deleteObject).not.toHaveBeenCalled();
    expect(h.deleteObjectVersion).not.toHaveBeenCalled();
    expect(
      tx.$queryRaw.mock.calls.some((call) =>
        (call[0] as TemplateStringsArray).join('?').includes('journal_open_form_upload_discard'),
      ),
    ).toBe(false);
  });

  it('emittiert bei verlorenem Submit-Claim weder Evidenz noch Event', async () => {
    mockTx(0);

    const result = await submitSubmissionAction({
      submissionId: SUBMISSION_ID,
      answers: { name: 'Mara' },
    });

    expect(result).toEqual({ ok: false, error: 'Formular wurde bereits übermittelt.' });
    expect(h.evidenceRecord).not.toHaveBeenCalled();
    expect(h.emitN8nEvent).not.toHaveBeenCalled();
  });

  it('setzt die verknüpfte Anforderung in derselben Transaktion auf RESPONDED', async () => {
    const tx = mockTx();

    const result = await submitSubmissionAction({
      submissionId: SUBMISSION_ID,
      answers: { name: 'Mara' },
    });

    expect(result).toEqual({ ok: true });
    expect(tx.request.updateMany).toHaveBeenCalledWith({
      where: {
        id: { in: ['request-1'] },
        tenantId: 'tenant-1',
        clientId: 'client-1',
        status: { in: ['OPEN', 'IN_PROGRESS'] },
      },
      data: { status: 'RESPONDED' },
    });
    expect(h.evidenceRecord).toHaveBeenCalledTimes(2);
    expect(h.evidenceRecord).toHaveBeenNthCalledWith(
      1,
      tx,
      expect.objectContaining({
        action: 'request.responded',
        resourceId: 'request-1',
        after: expect.objectContaining({ status: 'RESPONDED', source: 'FORM_SUBMISSION' }),
      }),
    );
    expect(h.emitN8nEvent).toHaveBeenCalledWith(
      'request.responded',
      expect.objectContaining({ requestId: 'request-1', formSubmissionId: SUBMISSION_ID }),
      { tenantId: 'tenant-1' },
    );
    expect(h.notifyResponse).toHaveBeenCalledWith(
      tx,
      expect.objectContaining({ requestId: 'request-1', event: 'Formular eingegangen' }),
    );
    expect(h.notifyMany).not.toHaveBeenCalled();
  });

  it.each(['CLOSED', 'CANCELLED', 'RESPONDED'])(
    'sperrt Draft und Submit, sobald die verknüpfte Anforderung %s ist',
    async (status) => {
      const tx = mockTx();
      tx.request.findFirst.mockResolvedValue({ id: 'request-1', status });

      await expect(
        saveSubmissionDraftAction({ submissionId: SUBMISSION_ID, answers: { name: 'Mara' } }),
      ).resolves.toEqual({
        ok: false,
        error: 'Diese Anforderung ist abgeschlossen. Das Formular ist gesperrt.',
      });
      await expect(
        submitSubmissionAction({ submissionId: SUBMISSION_ID, answers: { name: 'Mara' } }),
      ).resolves.toEqual({
        ok: false,
        error: 'Diese Anforderung ist abgeschlossen. Das Formular ist gesperrt.',
      });
      expect(tx.formSubmission.updateMany).not.toHaveBeenCalled();
      expect(h.emitN8nEvent).not.toHaveBeenCalled();
    },
  );

  it('sperrt einen Legacy-Fallback mit gemischten offenen und geschlossenen Requests', async () => {
    const tx = mockTx();
    tx.formSubmission.findUnique.mockResolvedValue({ ...submission(), requestId: null });
    tx.request.findMany.mockResolvedValue([
      { id: 'request-1', status: 'OPEN' },
      { id: 'request-2', status: 'CLOSED' },
    ]);
    tx.request.findFirst.mockImplementation(({ where }: { where: { id: string } }) =>
      Promise.resolve({
        id: where.id,
        status: where.id === 'request-1' ? 'OPEN' : 'CLOSED',
      }),
    );

    const result = await saveSubmissionDraftAction({
      submissionId: SUBMISSION_ID,
      answers: { name: 'Mara' },
    });

    expect(result).toEqual({
      ok: false,
      error: 'Diese Anforderung ist abgeschlossen. Das Formular ist gesperrt.',
    });
    expect(tx.formSubmission.updateMany).not.toHaveBeenCalled();
    expect(tx.$queryRaw).toHaveBeenCalledTimes(3); // Submission + beide Requests
  });

  it('nimmt ohne gespeicherten Vorlagenstand weder Entwurf noch Abgabe an (FORM-SCHEMA-SNAPSHOT-001)', async () => {
    const tx = mockTx();
    tx.formSubmission.findUnique.mockResolvedValue({ ...submission(), schemaSnapshot: null });
    const input = { submissionId: SUBMISSION_ID, answers: { name: 'Anna Muster' } };
    const abgelehnt = {
      ok: false,
      error: 'Zu diesem Formular ist kein Vorlagenstand gespeichert.',
    };

    await expect(submitSubmissionAction(input)).resolves.toEqual(abgelehnt);
    await expect(saveSubmissionDraftAction(input)).resolves.toEqual(abgelehnt);
    expect(tx.formSubmission.updateMany).not.toHaveBeenCalled();
  });

  it('validiert Feldtyp, Auswahl und Grenzen serverseitig vor dem Submit', async () => {
    const tx = mockTx();
    tx.formSubmission.findUnique.mockResolvedValue({
      ...submission(),
      schemaSnapshot: schemaSnapshot([
        {
          key: 'email',
          label: 'E-Mail',
          required: true,
          type: 'EMAIL',
          minValue: null,
          maxValue: null,
          options: null,
        },
      ]),
    });

    const result = await submitSubmissionAction({
      submissionId: SUBMISSION_ID,
      answers: { email: 'keine-mail' },
    });

    expect(result.ok).toBe(false);
    expect(result.error).toContain('gültige E-Mail-Adresse');
    expect(tx.formSubmission.updateMany).not.toHaveBeenCalled();
    expect(h.emitN8nEvent).not.toHaveBeenCalled();
  });

  it.each([
    ['Draft', saveSubmissionDraftAction],
    ['Submit', submitSubmissionAction],
  ])(
    'lässt einen gebundenen Upload durch einen stale %s-Payload nicht verschwinden',
    async (_name, action) => {
      const tx = mockTx();
      tx.formSubmission.findUnique.mockResolvedValue(
        fileSubmission({
          beleg: {
            documentId: '22222222-2222-4222-8222-222222222222',
            fileName: 'beleg.pdf',
          },
        }),
      );
      tx.document.findMany.mockResolvedValue([
        {
          id: '22222222-2222-4222-8222-222222222222',
          title: 'beleg.pdf',
          formFieldKey: 'beleg',
        },
      ]);

      const result = await action({ submissionId: SUBMISSION_ID, answers: {} });

      expect(result).toEqual({
        ok: false,
        error:
          'Formulardateien wurden zwischenzeitlich geändert. Bitte laden Sie das Formular neu.',
      });
      expect(tx.formSubmission.updateMany).not.toHaveBeenCalled();
      expect(h.emitN8nEvent).not.toHaveBeenCalled();
    },
  );

  it('akzeptiert bei FILE-Antworten keinen manipulierten Dateinamen', async () => {
    const tx = mockTx();
    tx.formSubmission.findUnique.mockResolvedValue(fileSubmission());
    tx.document.findMany.mockResolvedValue([
      {
        id: '22222222-2222-4222-8222-222222222222',
        title: 'kanonisch.pdf',
        formFieldKey: 'beleg',
      },
    ]);

    const result = await saveSubmissionDraftAction({
      submissionId: SUBMISSION_ID,
      answers: {
        beleg: {
          documentId: '22222222-2222-4222-8222-222222222222',
          fileName: 'irreführend.pdf',
        },
      },
    });

    expect(result.ok).toBe(false);
    expect(result.error).toContain('Formulardateien wurden zwischenzeitlich geändert');
    expect(tx.formSubmission.updateMany).not.toHaveBeenCalled();
  });

  // Fachkatalog: DOC-UPLOAD-JOURNAL-001
  it('lehnt Folgeupload im belegten FILE-Feld vor Scan, Journal und Object-Write ab', async () => {
    const tx = mockTx();
    tx.formSubmission.findUnique.mockResolvedValue(fileSubmission());
    tx.document.findFirst.mockResolvedValue({ id: 'document-existing' });
    const documentCreate = vi.fn();
    Object.assign(tx.document, { create: documentCreate });

    const result = await uploadFile({
      submissionId: SUBMISSION_ID,
      fieldKey: 'beleg',
      fileName: 'zweiter-beleg.pdf',
      mimeType: 'application/pdf',
      base64: Buffer.from('test').toString('base64'),
    });

    expect(result).toEqual({
      ok: false,
      error:
        'Für dieses Feld wurde bereits eine Datei hochgeladen. Bitte entfernen Sie diese zuerst.',
    });
    expect(documentCreate).not.toHaveBeenCalled();
    // K-06: Die gemeinsame Vorpruefung erkennt das belegte Feld vor dem Write.
    expect(storageJournal.events).toEqual([]);
  });
  it.each([null, undefined])(
    'YEAR-END-CAMPAIGN-001 appends replacement bytes after explicitly detaching a historical source (%s)',
    async (value) => {
      const tx = mockTx();
      tx.formSubmission.findUnique.mockResolvedValue(
        fileSubmission(value === null ? { beleg: null } : {}),
      );
      tx.document.findFirst.mockResolvedValue({ id: 'document-existing' });
      tx.formSubmissionRevisionFile.findFirst.mockResolvedValue({ id: 'archived-file' } as never);
      const update = vi.fn().mockResolvedValue({ id: 'document-existing' });
      const create = vi.fn();
      const findUnique = vi.fn().mockResolvedValue({
        id: 'document-existing',
        tenantId: 'tenant-1',
        clientId: 'client-1',
        formSubmissionId: SUBMISSION_ID,
        formFieldKey: 'beleg',
        classification: 'GENERAL',
        deletedAt: null,
        sharedWithClientAt: new Date(),
        versions: [{ versionNo: 2 }],
      });
      Object.assign(tx.document, { update, create, findUnique });
      const versionCreate = vi.fn().mockResolvedValue({});
      Object.assign(tx, { documentVersion: { create: versionCreate } });
      expect(
        await uploadFile({
          submissionId: SUBMISSION_ID,
          fieldKey: 'beleg',
          fileName: 'correction.pdf',
          mimeType: 'application/pdf',
          base64: Buffer.from('test').toString('base64'),
        }),
      ).toEqual({ ok: true, documentId: 'document-existing' });
      expect(create).not.toHaveBeenCalled();
      expect(versionCreate).toHaveBeenCalledWith({
        data: expect.objectContaining({
          documentId: 'document-existing',
          versionNo: 3,
          storageVersionId: storageJournal.objects[0]!.versionId,
          mimeType: 'application/pdf',
        }),
      });
      // DOC-VERSION-IMMUTABILITY-001: Der Dokumenttyp bleibt der der ersten Fassung.
      expect(update).toHaveBeenCalledWith(
        expect.objectContaining({ data: { title: 'correction.pdf' } }),
      );
      expect(tx.formSubmission.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          data: {
            status: 'DRAFT',
            answers: { beleg: { documentId: 'document-existing', fileName: 'correction.pdf' } },
            ...PROGRESS_FILE_MISSING,
          },
        }),
      );
      expect(h.deleteObjectVersion).not.toHaveBeenCalled();
    },
  );
  it('YEAR-END-CAMPAIGN-001 allows an explicitly detached optional historical file to stay absent, while retaining the source', async () => {
    const tx = mockTx();
    tx.formSubmission.findUnique.mockResolvedValue(fileSubmission({ beleg: null }));
    const result = await saveSubmissionDraftAction({ submissionId: SUBMISSION_ID, answers: {} });
    expect(result).toMatchObject({ ok: true });
    expect(tx.document.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          OR: [
            { id: { in: [] } },
            { versions: { none: { formSubmissionRevisionFiles: { some: {} } } } },
          ],
        }),
      }),
    );
    expect(h.deleteObjectVersion).not.toHaveBeenCalled();
  });

  // F-09: binärer FormData-Upload bis exakt zur Formular-Grenze; ein Byte mehr
  // scheitert vor Scan, Journal und Object-Write.
  it('F-09: nimmt eine Datei genau an der Grenze an und lehnt ein Byte mehr vor dem Scan ab', async () => {
    const tx = mockTx();
    tx.formSubmission.findUnique.mockResolvedValue(fileSubmission());
    Object.assign(tx.document, { create: vi.fn().mockResolvedValue({ id: 'document-1' }) });
    Object.assign(tx, { documentVersion: { create: vi.fn().mockResolvedValue({}) } });
    const limit = MAX_UPLOAD_BYTES_BY_KIND.portalFormFile;
    const send = (size: number) => {
      const upload = new FormData();
      upload.set('file', new File([new Uint8Array(size)], 'scan.pdf', { type: 'application/pdf' }));
      return uploadFormFileAction({ submissionId: SUBMISSION_ID, fieldKey: 'beleg' }, upload);
    };

    await expect(send(limit + 1)).resolves.toEqual({
      ok: false,
      error: 'Datei zu groß (max. 10 MB).',
    });
    expect(storageJournal.events).toEqual([]);

    await expect(send(limit)).resolves.toEqual({ ok: true, documentId: 'document-1' });
    expect(storageJournal.objects).toEqual([expect.objectContaining({ sizeBytes: BigInt(limit) })]);
  });

  it('serialisiert parallele Uploads desselben Felds auf genau ein Dokument', async () => {
    const tx = mockTx();
    let currentAnswers: Record<string, unknown> = {};
    let liveDocument: { id: string; title: string } | null = null;
    tx.formSubmission.findUnique.mockImplementation(() =>
      Promise.resolve(fileSubmission(currentAnswers)),
    );
    tx.document.findFirst.mockImplementation(() => Promise.resolve(liveDocument));
    const documentCreate = vi.fn().mockImplementation(({ data }: { data: { title: string } }) => {
      liveDocument = { id: 'document-winner', title: data.title };
      return Promise.resolve(liveDocument);
    });
    Object.assign(tx.document, { create: documentCreate });
    Object.assign(tx, { documentVersion: { create: vi.fn().mockResolvedValue({}) } });
    tx.formSubmission.updateMany.mockImplementation(({ data }: { data: { answers?: unknown } }) => {
      if (data.answers && typeof data.answers === 'object') {
        currentAnswers = data.answers as Record<string, unknown>;
      }
      return Promise.resolve({ count: 1 });
    });

    // Modelliert den transaktionsgebundenen FOR-UPDATE-Lock der Submission:
    // Beide Storage-Commits dürfen parallel fertig werden, die beiden
    // abschließenden DB-Callbacks sehen den Feldzustand aber nacheinander.
    let transactionTail = Promise.resolve();
    h.withTenantContext.mockImplementation(
      (_ctx: unknown, run: (client: typeof tx) => Promise<unknown>) => {
        const ready = transactionTail;
        let release!: () => void;
        transactionTail = new Promise<void>((resolve) => {
          release = resolve;
        });
        return ready.then(() => run(tx)).finally(release);
      },
    );

    const input = {
      submissionId: SUBMISSION_ID,
      fieldKey: 'beleg',
      fileName: 'beleg.pdf',
      mimeType: 'application/pdf',
      base64: Buffer.from('test').toString('base64'),
    };
    const results = await Promise.all([uploadFile(input), uploadFile(input)]);

    expect(results).toEqual(
      expect.arrayContaining([
        { ok: true, documentId: 'document-winner' },
        {
          ok: false,
          error:
            'Für dieses Feld wurde bereits eine Datei hochgeladen. Bitte entfernen Sie diese zuerst.',
        },
      ]),
    );
    // Beide Vorpruefungen sehen das Feld noch frei; der Verlierer scheitert in
    // der Nachpruefung, seine Speicherabsicht bleibt fuer den Worker offen.
    expect(storageJournal.objects).toHaveLength(2);
    expect(documentCreate).toHaveBeenCalledTimes(1);
    expect(storageJournal.openIntents()).toEqual([
      expect.objectContaining({ source: 'portal.form.file', storageVersionId: expect.any(String) }),
    ]);
    expect(storageJournal.rows.filter((row) => row.resolution === 'REFERENCED')).toHaveLength(1);
    expect(storageJournal.events).not.toContain('compensate');
    expect(currentAnswers).toEqual({
      beleg: { documentId: 'document-winner', fileName: 'beleg.pdf' },
    });
  });

  it('bindet einen Upload explizit an Submission und FILE-Feld und gibt ihn sofort frei', async () => {
    const tx = mockTx();
    tx.formSubmission.findUnique.mockResolvedValue({
      ...submission(),
      answers: {},
      schemaSnapshot: schemaSnapshot([
        {
          key: 'beleg',
          label: 'Beleg',
          required: false,
          type: 'FILE',
          minValue: null,
          maxValue: null,
          options: null,
        },
      ]),
    });
    const documentCreate = vi.fn().mockResolvedValue({ id: 'document-1' });
    const versionCreate = vi.fn().mockResolvedValue({});
    Object.assign(tx.document, { create: documentCreate });
    Object.assign(tx, { documentVersion: { create: versionCreate } });

    const result = await uploadFile({
      submissionId: SUBMISSION_ID,
      fieldKey: 'beleg',
      fileName: 'beleg.pdf',
      mimeType: 'application/octet-stream',
      base64: Buffer.from('%PDF-1.7 test').toString('base64'),
    });

    expect(result).toEqual({ ok: true, documentId: 'document-1' });
    expect(documentCreate).toHaveBeenCalledWith({
      data: expect.objectContaining({
        tenantId: 'tenant-1',
        clientId: 'client-1',
        formSubmissionId: SUBMISSION_ID,
        formFieldKey: 'beleg',
        mimeType: 'application/pdf',
        sharedWithClientAt: expect.any(Date),
      }),
    });
    expect(tx.formSubmission.updateMany).toHaveBeenCalledWith({
      where: {
        id: SUBMISSION_ID,
        clientId: 'client-1',
        status: { in: ['PENDING', 'DRAFT'] },
      },
      data: {
        status: 'DRAFT',
        answers: {
          beleg: { documentId: 'document-1', fileName: 'beleg.pdf' },
        },
        ...PROGRESS_FILE_MISSING,
      },
    });
  });

  it('löscht einen eigenen Formular-Upload vor Submit physisch und trennt den Draft', async () => {
    const tx = mockTx();
    tx.formSubmission.findUnique.mockResolvedValue({
      ...submission(),
      answers: {
        beleg: {
          documentId: '22222222-2222-4222-8222-222222222222',
          fileName: 'beleg.pdf',
        },
      },
      schemaSnapshot: schemaSnapshot([
        {
          key: 'beleg',
          label: 'Beleg',
          required: false,
          type: 'FILE',
          minValue: null,
          maxValue: null,
          options: null,
        },
      ]),
    });
    const documentFindFirst = vi.fn().mockResolvedValue({
      id: '22222222-2222-4222-8222-222222222222',
      title: 'beleg.pdf',
      versions: [
        {
          storageBucket: 'general',
          storageKey: 'tenant-1/form-upload.bin',
          storageVersionId: 'version-1',
          immutable: false,
          scanStatus: 'CLEAN',
          sha256: Buffer.alloc(32, 2),
          sizeBytes: 123n,
        },
      ],
    });
    const documentDeleteMany = vi.fn().mockResolvedValue({ count: 1 });
    Object.assign(tx.document, {
      findFirst: documentFindFirst,
      deleteMany: documentDeleteMany,
    });
    tx.$queryRaw.mockImplementation((query: TemplateStringsArray) =>
      Promise.resolve(
        query.join('?').includes('journal_open_form_upload_discard')
          ? [{ orphanId: 'orphan-1' }]
          : [{ id: 'request-1' }],
      ),
    );

    const result = await discardFormFileAction({
      submissionId: SUBMISSION_ID,
      fieldKey: 'beleg',
      documentId: '22222222-2222-4222-8222-222222222222',
    });

    expect(result).toEqual({ ok: true });
    expect(h.deleteObjectVersion).toHaveBeenCalledWith(
      'general',
      'tenant-1/form-upload.bin',
      'version-1',
    );
    expect(tx.formSubmission.updateMany).toHaveBeenCalledWith({
      where: {
        id: SUBMISSION_ID,
        clientId: 'client-1',
        status: { in: ['PENDING', 'DRAFT'] },
      },
      data: { answers: { beleg: null }, ...PROGRESS_FILE_MISSING },
    });
    expect(documentDeleteMany).toHaveBeenCalledWith({
      where: expect.objectContaining({
        id: '22222222-2222-4222-8222-222222222222',
        formSubmissionId: SUBMISSION_ID,
        formFieldKey: 'beleg',
      }),
    });
    expect(h.evidenceRecord).toHaveBeenCalledWith(
      tx,
      expect.objectContaining({ action: 'form.submission.upload.discard' }),
    );
    const journalCall = tx.$queryRaw.mock.calls.find((call) =>
      (call[0] as TemplateStringsArray).join('?').includes('journal_open_form_upload_discard'),
    );
    expect(journalCall).toBeDefined();
    expect(journalCall?.slice(1)).toEqual([
      SUBMISSION_ID,
      'beleg',
      '22222222-2222-4222-8222-222222222222',
    ]);
    // Das Portal erhaelt bewusst kein UPDATE-Recht auf das SYSTEM-Journal.
    // Dessen Abschluss uebernimmt der idempotente Orphan-Cleanup-Worker.
    expect(tx.storageOrphan.updateMany).not.toHaveBeenCalled();
  });
});
