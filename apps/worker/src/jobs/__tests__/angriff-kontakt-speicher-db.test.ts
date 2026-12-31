// =============================================================================
// Speicherbereinigung bei einem Vormerk, den ein Kontakt auf ein gebundenes Objekt lenkt.
//
// `app.discard_open_form_upload` merkt den Speicherort der Formularfassung zur
// Löschung vor. Diesen Speicherort kann ein Kontakt mit beliebigem SQL setzen
// (packages/db, angriff-kontakt-dokumente). Die Bereinigung muss deshalb jede Tabelle
// kennen, die ein Objekt bindet, auch die Anlagen eines Personalvorgangs.
// Fachkatalog: DOC-UPLOAD-JOURNAL-001, PAYROLL-INTAKE-001
// =============================================================================

import { createHash, randomUUID } from 'node:crypto';
import { expect, it, vi } from 'vitest';
import { dbSuite } from '@taxtronik/db/testing/db-suite';
import { createVerifiedLegalEntityGwgFixture } from '@taxtronik/db/testing/gwg-fixture';

const h = vi.hoisted(() => ({ geloescht: [] as string[] }));

vi.mock('bullmq', () => import('./mocks/bullmq'));
vi.mock('../../queues', () => ({ connection: {}, queues: {} }));
vi.mock('../../logger', () => ({
  log: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));
vi.mock('../../maintenance-backlog', () => ({
  recordMaintenanceBacklog: async () => ({ count: 0 }),
}));
vi.mock('@taxtronik/storage', () => ({
  NULL_VERSION_ID: 'null',
  recoverPreparedBytesCommit: async (vorbereitet: object) => ({
    ...vorbereitet,
    storageVersionId: 'v1',
  }),
  deleteObjectVersion: async (_bucket: string, key: string) => {
    h.geloescht.push(key);
  },
}));

import { prismaOwner as owner } from '../../prisma-owner';
import { runStorageOrphanCleanup } from '../storage-orphan-cleanup';

const ANGELEGT = new Date('2001-01-01T00:00:00.000Z');
const LAUF = new Date('2001-01-01T01:00:00.000Z');

dbSuite('Speicherbereinigung und gebundene Anlagen (DOC-UPLOAD-JOURNAL-001)', () => {
  it('löscht die Datei einer abgeschlossenen Lohnanlage nicht', async () => {
    const { id: tenantId } = await owner.tenant.create({
      data: { slug: `speicher-${randomUUID()}`, name: 'Kanzlei Beispiel' },
    });
    const { id: staffId } = await owner.staffUser.create({
      data: {
        tenantId,
        email: `${randomUUID()}@example.test`,
        fullName: 'Max Beispiel',
        passwordHash: 'synthetisch',
      },
    });
    const { id: clientId } = await owner.client.create({
      data: { tenantId, kind: 'JURPERS', name: 'Muster GmbH', allowActive: false },
    });
    await createVerifiedLegalEntityGwgFixture(owner, {
      tenantId,
      clientId,
      verifiedBy: staffId,
      registerNumber: 'HRB-1',
    });
    await owner.client.update({ where: { id: clientId }, data: { allowActive: true } });
    const { id: intakeId } = await owner.payrollIntake.create({
      data: {
        tenantId,
        clientId,
        employeeLabel: 'Anna Muster',
        schemaSnapshot: {},
        expiresAt: new Date(Date.now() + 86_400_000),
        createdByStaff: staffId,
      },
    });
    const bytes = Buffer.from('Nachweis');
    const ort = {
      storageBucket: 'general',
      storageKey: `tenants/${tenantId}/none/2001/01/${randomUUID()}.bin`,
    };
    const anlage = await owner.payrollAttachment.create({
      data: {
        ...ort,
        tenantId,
        intakeId,
        audience: 'STAFF',
        uploadedBy: staffId,
        revision: 0,
        filename: 'nachweis.pdf',
        mimeType: 'application/pdf',
        sha256: createHash('sha256').update(bytes).digest('hex'),
        sizeBytes: BigInt(bytes.length),
      },
    });
    await owner.payrollAttachment.update({
      where: { id: anlage.id },
      data: { status: 'COMPLETE' },
    });
    // So steht der Vormerk nach dem Verwerfen einer Formularfassung.
    await owner.storageOrphan.create({
      data: {
        ...ort,
        tenantId,
        source: 'portal-form-upload-discarded',
        storageVersionId: 'v1',
        sha256: new Uint8Array(createHash('sha256').update(bytes).digest()),
        sizeBytes: BigInt(bytes.length),
        immutable: false,
        createdAt: ANGELEGT,
      },
    });

    await runStorageOrphanCleanup(LAUF);

    expect(h.geloescht).toEqual([]);
  });
});
