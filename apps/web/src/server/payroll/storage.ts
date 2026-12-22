import 'server-only';
import { z } from 'zod';
import {
  prepareBytesCommitWithTier,
  commitPreparedBytes,
  recoverPreparedBytesCommit,
  fetchVerifiedObjectBytes,
  StoredObjectError,
  MAX_UPLOAD_BYTES,
  type PreparedBytesCommit,
} from '@taxtronik/storage';
import { payrollTx, type PayrollSurface } from './service';
import { requireGuestHash, guestRead, withPayrollCapability } from './capability';
import { ActionError } from '@/server/actions/action-error';
import { StorageUnavailableError } from '@/server/storage/storage-failure';
import type { PayrollIntake } from '@prisma/client';
export type PayrollFile = {
  id: string;
  tenantId: string;
  intakeId: string;
  audience: string;
  revision: number;
  filename: string;
  mimeType: string;
  status: string;
  storageBucket: string;
  storageKey: string;
  storageVersionId: string | null;
  sha256: string;
  sizeBytes: bigint;
};
const rawFile = z.object({
  id: z.uuid(),
  tenant_id: z.uuid(),
  intake_id: z.uuid(),
  audience: z.string(),
  revision: z.number(),
  filename: z.string(),
  mime_type: z.string(),
  status: z.string(),
  storage_bucket: z.string(),
  storage_key: z.string(),
  storage_version_id: z.string().nullable(),
  sha256: z.string(),
  size_bytes: z.union([z.number(), z.string()]),
});
function fromGuest(raw: unknown): PayrollFile {
  const a = rawFile.parse(raw);
  return {
    id: a.id,
    tenantId: a.tenant_id,
    intakeId: a.intake_id,
    audience: a.audience,
    revision: a.revision,
    filename: a.filename,
    mimeType: a.mime_type,
    status: a.status,
    storageBucket: a.storage_bucket,
    storageKey: a.storage_key,
    storageVersionId: a.storage_version_id,
    sha256: a.sha256,
    sizeBytes: BigInt(a.size_bytes),
  };
}
async function findPayrollFile(
  surface: PayrollSurface | 'employee',
  id: string,
  intakeId?: string,
): Promise<PayrollFile | null> {
  if (surface === 'employee') {
    const hash = await requireGuestHash();
    const result = await withPayrollCapability(
      async (tx) =>
        (
          await tx.$queryRaw<
            Array<{ data: unknown }>
          >`SELECT app.payroll_guest_attachment(${hash},${id}::uuid) AS data`
        )[0]?.data,
    );
    return result ? fromGuest(result) : null;
  }
  if (!intakeId) throw new ActionError('Vorgang fehlt.');
  return payrollTx(surface, intakeId, (tx, item) =>
    tx.payrollAttachment.findFirst({ where: { id, intakeId: item.id } }),
  );
}
export async function getPayrollFile(
  surface: PayrollSurface | 'employee',
  id: string,
  intakeId?: string,
): Promise<PayrollFile> {
  const file = await findPayrollFile(surface, id, intakeId);
  if (!file) throw new ActionError('Anlage nicht verfügbar.');
  return file;
}
/** Abbruch nach dem Journaleintrag. Fachliche Gründe nennt die Meldung, technische das Log. */
export class PayrollUploadError extends Error {
  constructor(
    readonly pendingId: string,
    cause: unknown,
  ) {
    super(
      cause instanceof ActionError
        ? cause.message
        : 'Upload gespeichert, aber noch nicht abgeschlossen. Dieselbe Datei mit dieser Upload-ID erneut versuchen: ' +
            pendingId,
      { cause },
    );
    this.name = 'PayrollUploadError';
  }
}

type PersistPayrollFileInput = {
  surface: PayrollSurface | 'employee';
  intakeId: string;
  filename: string;
  bytes: () => Promise<Buffer>;
  resumeId?: string;
  artifact?: boolean;
  expectedRevision?: number;
  onJournal?: (row: PayrollFile) => Promise<void>;
};
type PendingPayrollUpload = {
  row: PayrollFile;
  prepared: PreparedBytesCommit;
  bytes?: Buffer;
};

function assertPayrollArtifactInput(input: PersistPayrollFileInput): void {
  if (input.artifact && (input.surface !== 'staff' || input.expectedRevision === undefined))
    throw new ActionError('Prüfexport benötigt einen gebundenen Kanzleistand.');
}

async function resumedPayrollUpload(input: PersistPayrollFileInput): Promise<PendingPayrollUpload> {
  const row = await findPayrollFile(input.surface, input.resumeId!, input.intakeId);
  // Ein noch offenes Formular kennt die Kennung eines inzwischen verworfenen Uploads.
  if (!row)
    throw new ActionError(
      'Der begonnene Upload wurde verworfen. Bitte die Datei erneut hochladen.',
    );
  return {
    row,
    prepared: {
      tenantId: row.tenantId,
      tier: 'NONE',
      targetBucket: row.storageBucket,
      targetKey: row.storageKey,
      sha256: Buffer.from(row.sha256, 'hex'),
      sizeBytes: row.sizeBytes,
      immutable: false,
      retentionUntil: null,
      detectedMime: row.mimeType,
    },
  };
}

function payrollUploadValues(input: PersistPayrollFileInput, prepared: PreparedBytesCommit) {
  return {
    filename: [...input.filename]
      .map((character) =>
        character.charCodeAt(0) < 32 || character === '/' || character === '\\' ? '_' : character,
      )
      .join('')
      .slice(0, 180),
    mimeType: prepared.detectedMime!,
    storageBucket: prepared.targetBucket,
    storageKey: prepared.targetKey,
    sha256: prepared.sha256.toString('hex'),
    sizeBytes: prepared.sizeBytes.toString(),
  };
}

function assertPayrollUploadMime(
  input: PersistPayrollFileInput,
  detectedMime: string | null,
): void {
  const allowed = ['application/pdf', 'image/jpeg', 'image/png'];
  if (input.artifact) allowed.push('application/zip');
  if (!allowed.includes(detectedMime ?? ''))
    throw new ActionError('Nur PDF, PNG oder JPEG zulässig.');
}

function assertStaffPayrollUploadOpen(item: PayrollIntake, input: PersistPayrollFileInput): void {
  if (
    item.revokedAt ||
    (!input.artifact &&
      (!['DRAFT', 'RETURNED'].includes(item.status) || item.expiresAt <= new Date()))
  )
    throw new ActionError('Vorgang nicht mehr für Uploads offen.');
  if (input.artifact && item.status !== 'REVIEWED')
    throw new ActionError('PDF/ZIP erst nach Kanzleiprüfung.');
  if (input.artifact && item.revision !== input.expectedRevision)
    throw new ActionError('Prüfstand wurde geändert.');
  if (input.surface === 'portal' && item.employerConfirmedAt)
    throw new ActionError('Arbeitgeberteil bereits bestätigt.');
}

async function createGuestPayrollUploadRow(
  values: ReturnType<typeof payrollUploadValues>,
): Promise<PayrollFile> {
  const hash = await requireGuestHash();
  const id = await withPayrollCapability(
    async (tx) =>
      (
        await tx.$queryRaw<
          Array<{ id: string | null }>
        >`SELECT app.payroll_guest_upload_intent(${hash},${JSON.stringify(values)}::jsonb) AS id`
      )[0]?.id,
  );
  if (!id) throw new ActionError('Upload nicht mehr möglich.');
  return getPayrollFile('employee', id);
}

async function createStaffPayrollUploadRow(
  input: PersistPayrollFileInput,
  prepared: PreparedBytesCommit,
  values: ReturnType<typeof payrollUploadValues>,
): Promise<PayrollFile> {
  return payrollTx(input.surface as PayrollSurface, input.intakeId, async (tx, item, g) => {
    assertStaffPayrollUploadOpen(item, input);
    if ((await tx.payrollAttachment.count({ where: { intakeId: item.id } })) >= 60)
      throw new ActionError('Anlagenlimit erreicht.');
    return tx.payrollAttachment.create({
      data: {
        ...values,
        sizeBytes: prepared.sizeBytes,
        tenantId: g.tenantId,
        intakeId: item.id,
        audience: input.surface === 'portal' ? 'EMPLOYER' : 'STAFF',
        uploadedBy: g.ctx.actorId!,
        revision: item.revision,
      },
    });
  });
}

async function newPayrollUpload(input: PersistPayrollFileInput): Promise<PendingPayrollUpload> {
  const guest = input.surface === 'employee' ? await guestRead() : null;
  if (input.surface === 'employee' && (!guest || guest.id !== input.intakeId))
    throw new ActionError('Zugang abgelaufen.');
  const tenantId =
    guest?.tenantId ??
    (await payrollTx(
      input.surface as PayrollSurface,
      input.intakeId,
      async (_tx, item) => item.tenantId,
    ));
  const bytes = await input.bytes();
  if (bytes.length === 0 || bytes.length > MAX_UPLOAD_BYTES)
    throw new ActionError('Datei muss zwischen 1 Byte und 25 MiB groß sein.');
  const prepared = await prepareBytesCommitWithTier({ tenantId, fileData: bytes, tier: 'NONE' });
  assertPayrollUploadMime(input, prepared.detectedMime);
  const values = payrollUploadValues(input, prepared);
  const row =
    input.surface === 'employee'
      ? await createGuestPayrollUploadRow(values)
      : await createStaffPayrollUploadRow(input, prepared, values);
  return { row, prepared, bytes };
}

function assertStaffPayrollFinalizationAllowed(
  item: PayrollIntake,
  input: PersistPayrollFileInput,
  row: PayrollFile,
): void {
  if (item.revokedAt) throw new ActionError('Upload nicht mehr für diesen Stand zulässig.');
  if (input.artifact) {
    if (
      item.status !== 'REVIEWED' ||
      item.revision !== input.expectedRevision ||
      row.revision !== item.revision
    )
      throw new ActionError('Upload nicht mehr für diesen Stand zulässig.');
    return;
  }
  // Eine begonnene Kanzleianlage darf den eingereichten Vorgang noch erreichen;
  // sie hielte sonst die Kanzleiprüfung dauerhaft auf.
  if (input.surface === 'staff' && item.status === 'SUBMITTED') return;
  if (
    !['DRAFT', 'RETURNED'].includes(item.status) ||
    item.expiresAt <= new Date() ||
    (input.surface === 'portal' && !!item.employerConfirmedAt)
  )
    throw new ActionError('Upload nicht mehr für diesen Stand zulässig.');
}

async function finishPayrollUpload(
  input: PersistPayrollFileInput,
  row: PayrollFile,
  storageVersionId: string | null,
): Promise<void> {
  if (input.surface === 'employee') {
    const hash = await requireGuestHash();
    const done = await withPayrollCapability(
      async (tx) =>
        (
          await tx.$queryRaw<
            Array<{ done: boolean }>
          >`SELECT app.payroll_guest_upload_finish(${hash},${row.id}::uuid,${storageVersionId}::text) AS done`
        )[0]?.done,
    );
    if (!done) throw new ActionError('Upload nicht mehr für diesen Stand zulässig.');
    return;
  }
  await payrollTx(input.surface, input.intakeId, async (tx, item) => {
    assertStaffPayrollFinalizationAllowed(item, input, row);
    const updated = await tx.payrollAttachment.updateMany({
      where: {
        id: row.id,
        intakeId: item.id,
        status: 'PENDING',
        revision: row.revision,
        sha256: row.sha256,
      },
      data: { status: 'COMPLETE', storageVersionId },
    });
    if (updated.count !== 1) throw new ActionError('Upload wurde zwischenzeitlich geändert.');
  });
}

async function commitPayrollUpload(
  input: PersistPayrollFileInput,
  pending: PendingPayrollUpload,
): Promise<PayrollFile> {
  await input.onJournal?.(pending.row);
  const existing = await recoverPreparedBytesCommit(pending.prepared);
  const commit =
    existing ??
    (await commitPreparedBytes({
      prepared: pending.prepared,
      fileData: pending.bytes ?? (await input.bytes()),
    }));
  // Der Bucket `general` führt keine Objektversionen; Speicherort, Größe und
  // SHA-256 binden die Datei auch ohne Versionskennung.
  await finishPayrollUpload(input, pending.row, commit.storageVersionId);
  return { ...pending.row, status: 'COMPLETE', storageVersionId: commit.storageVersionId };
}

export async function persistPayrollFile(input: PersistPayrollFileInput): Promise<PayrollFile> {
  assertPayrollArtifactInput(input);
  const pending = input.resumeId
    ? await resumedPayrollUpload(input)
    : await newPayrollUpload(input);
  if (pending.row.status === 'COMPLETE') return pending.row;
  try {
    return await commitPayrollUpload(input, pending);
  } catch (error) {
    throw new PayrollUploadError(pending.row.id, error);
  }
}
/** R-05: gebundene Fassung über den gemeinsamen, immer prüfenden Leseweg. */
export async function payrollFileBytes(row: PayrollFile): Promise<Buffer<ArrayBuffer>> {
  if (row.status !== 'COMPLETE') throw new ActionError('Anlage noch nicht verfügbar.');
  try {
    return await fetchVerifiedObjectBytes(
      { bucket: row.storageBucket, key: row.storageKey, versionId: row.storageVersionId },
      { sizeBytes: row.sizeBytes, sha256: row.sha256 },
    );
  } catch (error) {
    if (!(error instanceof StoredObjectError))
      throw new StorageUnavailableError(error, { component: 'payroll-file', attachmentId: row.id });
    if (error.reason === 'MISSING_BODY') throw new ActionError('Datei nicht verfügbar.');
    if (error.reason === 'TOO_LARGE') throw new ActionError('Datei zu groß.');
    throw new ActionError('Dateiintegrität konnte nicht bestätigt werden.');
  }
}
