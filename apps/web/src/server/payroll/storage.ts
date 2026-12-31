import 'server-only';
import { z } from 'zod';
import type { TxClient } from '@taxtronik/db';
import { withEmptyContext, withTenantContext } from '@taxtronik/db/tenant-context';
import {
  prepareBytesCommitWithTier,
  commitPreparedBytes,
  recoverPreparedBytesCommit,
  fetchVerifiedObjectBytes,
  StoredObjectError,
  MAX_UPLOAD_BYTES,
  type PreparedBytesCommit,
} from '@taxtronik/storage';
import { PAYROLL_MAX_ATTACHMENTS } from './definition';
import { payrollGuard, payrollItemTx, payrollTx } from './service';
import { requireGuestHash, guestRead } from './capability';
import { ActionError } from '@/server/actions/action-error';
import type { SurfaceAccess } from '@/server/actions/surface-access';
import { uploadFailureCause } from '@/server/documents/journaled-upload';
import { runPortalUpload } from '@/server/documents/portal-upload';
import { StorageUnavailableError } from '@/server/storage/storage-failure';
import type { PayrollIntake } from '@prisma/client';
/** Kanzlei oder Arbeitgeberkontakt mit Sitzung, `employee` mit dem Einladungslink. */
export type PayrollFileAccess = SurfaceAccess | 'employee';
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
  access: PayrollFileAccess,
  id: string,
  intakeId?: string,
): Promise<PayrollFile | null> {
  if (access === 'employee') {
    const hash = await requireGuestHash();
    const result = await withEmptyContext(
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
  return payrollTx(access, intakeId, (tx, item) =>
    tx.payrollAttachment.findFirst({ where: { id, intakeId: item.id } }),
  );
}
export async function getPayrollFile(
  access: PayrollFileAccess,
  id: string,
  intakeId?: string,
): Promise<PayrollFile> {
  const file = await findPayrollFile(access, id, intakeId);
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

interface PayrollUploadInput {
  intakeId: string;
  filename: string;
  bytes: () => Promise<Buffer>;
}
/** Upload der Kanzlei: Sie legt die Datei selbst ab und kann einen Abbruch fortsetzen. */
type PersistPayrollFileInput = PayrollUploadInput & {
  access: SurfaceAccess;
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
  if (input.access.surface !== 'staff') throw new ActionError('Nur für die Kanzlei.');
  if (input.artifact && input.expectedRevision === undefined)
    throw new ActionError('Prüfexport benötigt einen gebundenen Kanzleistand.');
}

async function resumedPayrollUpload(input: PersistPayrollFileInput): Promise<PendingPayrollUpload> {
  const row = await findPayrollFile(input.access, input.resumeId!, input.intakeId);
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

function payrollUploadValues(filename: string, prepared: PreparedBytesCommit) {
  return {
    filename: [...filename]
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

function assertPayrollUploadMime(detectedMime: string | null, artifact = false): void {
  const allowed = ['application/pdf', 'image/jpeg', 'image/png'];
  if (artifact) allowed.push('application/zip');
  if (!allowed.includes(detectedMime ?? ''))
    throw new ActionError('Nur PDF, PNG oder JPEG zulässig.');
}

function assertPayrollUploadOpen(item: PayrollIntake, input: PersistPayrollFileInput): void {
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
}

async function assertPayrollAttachmentLimitTx(tx: TxClient, intakeId: string): Promise<void> {
  if ((await tx.payrollAttachment.count({ where: { intakeId } })) >= PAYROLL_MAX_ATTACHMENTS)
    throw new ActionError('Anlagenlimit erreicht.');
}

/** Bytes im zulässigen Umfang; geprüft vor Virenscan und Ablage. */
async function payrollUploadBytes(input: PayrollUploadInput): Promise<Buffer> {
  const bytes = await input.bytes();
  if (bytes.length === 0 || bytes.length > MAX_UPLOAD_BYTES)
    throw new ActionError('Datei muss zwischen 1 Byte und 25 MiB groß sein.');
  return bytes;
}

async function newPayrollUpload(input: PersistPayrollFileInput): Promise<PendingPayrollUpload> {
  const tenantId = await payrollTx(
    input.access,
    input.intakeId,
    async (_tx, item) => item.tenantId,
  );
  const bytes = await payrollUploadBytes(input);
  const prepared = await prepareBytesCommitWithTier({ tenantId, fileData: bytes, tier: 'NONE' });
  assertPayrollUploadMime(prepared.detectedMime, input.artifact);
  const row = await payrollTx(input.access, input.intakeId, async (tx, item, g) => {
    assertPayrollUploadOpen(item, input);
    await assertPayrollAttachmentLimitTx(tx, item.id);
    const { id } = await tx.payrollAttachment.create({
      data: {
        ...payrollUploadValues(input.filename, prepared),
        sizeBytes: prepared.sizeBytes,
        tenantId: g.tenantId,
        intakeId: item.id,
        audience: 'STAFF',
        uploadedBy: g.ctx.actorId!,
        revision: item.revision,
      },
      select: { id: true },
    });
    return tx.payrollAttachment.findUniqueOrThrow({ where: { id } });
  });
  return { row, prepared, bytes };
}

function assertPayrollFinalizationAllowed(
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
  if (item.status === 'SUBMITTED') return;
  if (!['DRAFT', 'RETURNED'].includes(item.status) || item.expiresAt <= new Date())
    throw new ActionError('Upload nicht mehr für diesen Stand zulässig.');
}

async function finishPayrollUpload(
  input: PersistPayrollFileInput,
  row: PayrollFile,
  storageVersionId: string | null,
): Promise<void> {
  await payrollTx(input.access, input.intakeId, async (tx, item) => {
    assertPayrollFinalizationAllowed(item, input, row);
    await tx.$queryRaw`SELECT id FROM public.payroll_attachment WHERE id = ${row.id}::uuid FOR UPDATE`;
    const pending = await tx.payrollAttachment.findFirst({
      where: {
        id: row.id,
        intakeId: item.id,
        status: 'PENDING',
        revision: row.revision,
        sha256: row.sha256,
      },
      select: { id: true },
    });
    if (!pending) throw new ActionError('Upload wurde zwischenzeitlich geändert.');
    await tx.payrollAttachment.update({
      where: { id: pending.id },
      data: { status: 'COMPLETE', storageVersionId },
      select: { id: true },
    });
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

/** Uploads des Arbeitgebers im Portal: offener eigener Teil des Vorgangs. */
async function persistEmployerPayrollFile(
  access: SurfaceAccess,
  input: PayrollUploadInput,
): Promise<{ filename: string }> {
  const g = await payrollGuard(access);
  return runPortalUpload({
    tenantId: g.tenantId,
    runTx: (fn) => withTenantContext(g.ctx, fn),
    check: async (tx) => {
      const item = await payrollItemTx(tx, g, input.intakeId);
      if (
        item.revokedAt ||
        !['DRAFT', 'RETURNED'].includes(item.status) ||
        item.expiresAt <= new Date()
      )
        throw new ActionError('Vorgang nicht mehr für Uploads offen.');
      if (item.employerConfirmedAt) throw new ActionError('Arbeitgeberteil bereits bestätigt.');
      await assertPayrollAttachmentLimitTx(tx, item.id);
      return item;
    },
    readBytes: () => payrollUploadBytes(input),
    storage: { tier: 'NONE' },
    afterPrepare: ({ prepared }) => assertPayrollUploadMime(prepared.detectedMime),
    eintragen: async (tx, { prepared, checked: item }) => {
      const values = payrollUploadValues(input.filename, prepared);
      await tx.payrollAttachment.create({
        data: {
          ...values,
          sizeBytes: prepared.sizeBytes,
          tenantId: g.tenantId,
          intakeId: item.id,
          audience: 'EMPLOYER',
          uploadedBy: g.ctx.actorId!,
          revision: item.revision,
        },
        select: { id: true },
      });
      return { filename: values.filename };
    },
  });
}

/** Uploads der beschäftigten Person mit dem Einladungslink; die Datenbank prüft den Vorgang. */
async function persistEmployeePayrollFile(
  input: PayrollUploadInput,
): Promise<{ filename: string }> {
  const hash = await requireGuestHash();
  const guest = await guestRead();
  if (!guest || guest.id !== input.intakeId) throw new ActionError('Zugang abgelaufen.');
  return runPortalUpload({
    tenantId: guest.tenantId,
    runTx: withEmptyContext,
    check: async () => {},
    readBytes: () => payrollUploadBytes(input),
    storage: { tier: 'NONE' },
    afterPrepare: ({ prepared }) => assertPayrollUploadMime(prepared.detectedMime),
    eintragen: async (tx, { prepared }) => {
      const values = payrollUploadValues(input.filename, prepared);
      const [row] = await tx.$queryRaw<Array<{ id: string | null }>>`
        SELECT app.payroll_guest_upload_intent(${hash},${JSON.stringify(values)}::jsonb) AS id`;
      if (!row?.id) throw new ActionError('Upload nicht mehr möglich.');
      return { filename: values.filename };
    },
  });
}

/** Upload aus dem Portal: liegt danach ungeprüft vor, der Worker schließt ihn ab. */
export async function persistPortalPayrollFile(
  input: PayrollUploadInput & { access: PayrollFileAccess },
): Promise<{ filename: string }> {
  const { access } = input;
  try {
    return access === 'employee'
      ? await persistEmployeePayrollFile(input)
      : await persistEmployerPayrollFile(access, input);
  } catch (error) {
    throw uploadFailureCause(error);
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
