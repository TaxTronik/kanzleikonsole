import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Prisma } from '@prisma/client';
import { PrismaClient } from '../prisma-client';
import { createPostgresAdapter, optionalDatabaseUrl } from '../prisma-adapter';
import { dbAbgewiesen } from '../testing/db-fehler';

const hasDatabase = Boolean(process.env['DATABASE_URL']);
if (process.env['CI'] === 'true' && !hasDatabase) {
  throw new Error('DSGVO-Evidence-Test braucht DATABASE_URL in CI.');
}
const describeWithDatabase = hasDatabase ? describe : describe.skip;

const owner = new PrismaClient({
  adapter: createPostgresAdapter(optionalDatabaseUrl(process.env['DATABASE_URL'])),
});

let tenantId: string;
let staffId: string;

beforeAll(async () => {
  const tenant = await owner.tenant.create({
    data: { slug: `test-dsgvo-evidence-${Date.now()}`, name: 'DSGVO Evidence Test' },
  });
  tenantId = tenant.id;
  staffId = (
    await owner.staffUser.create({
      data: {
        tenantId,
        email: `dsgvo-evidence-${Date.now()}@test.local`,
        fullName: 'DSGVO Test Staff',
        passwordHash: 'x',
      },
    })
  ).id;
});

afterAll(async () => {
  if (tenantId) await owner.tenant.delete({ where: { id: tenantId } });
  await owner.$disconnect();
});

const receivedAt = new Date('2026-07-01T00:00:00.000Z');
const responseSentAt = new Date('2026-07-10T00:00:00.000Z');

function baseData() {
  return {
    tenantId,
    type: 'ACCESS' as const,
    subjectType: 'EXTERNAL' as const,
    subjectEmail: 'person@example.com',
    subjectName: 'Betroffene Person',
    description: 'Auskunftsersuchen',
    receivedAt,
    dueDate: new Date('2026-08-01T00:00:00.000Z'),
    createdByStaff: staffId,
  };
}

describeWithDatabase('DSGVO-Abschlussnachweis (Migration 03510)', () => {
  it('blockiert Ablehnung ohne nachgewiesenen Antwortversand', async () => {
    await dbAbgewiesen(
      owner.dsgvoRequest.create({
        data: {
          ...baseData(),
          status: 'REJECTED',
          rejectionReason: 'Identität konnte nicht bestätigt werden.',
          completedAt: new Date(),
          completedByStaff: staffId,
        },
      }),
      {
        sqlState: '23514',
        meldung:
          'new row for relation "dsgvo_request" violates check constraint "dsgvo_request_rejected_reason_check"',
      },
    );
  });

  it('blockiert einen Antworttag vor dem Eingang', async () => {
    await dbAbgewiesen(
      owner.dsgvoRequest.create({
        data: {
          ...baseData(),
          status: 'COMPLETED',
          notes: 'Auskunft vollständig bearbeitet.',
          responseSentAt: new Date('2026-06-30T00:00:00.000Z'),
          responseMethod: 'Portal',
          resultSha256: new Uint8Array(32),
          resultPreparedAt: new Date('2026-07-08T10:00:00.000Z'),
          resultPreparedBy: staffId,
          resultReviewedAt: new Date('2026-07-09T10:00:00.000Z'),
          resultReviewedBy: staffId,
          completedAt: new Date(),
          completedByStaff: staffId,
        },
      }),
      {
        sqlState: '23514',
        meldung:
          'new row for relation "dsgvo_request" violates check constraint "dsgvo_request_completed_evidence_check"',
      },
    );
  });

  it('blockiert Ergebnis-Hashes mit falscher Länge', async () => {
    await dbAbgewiesen(
      owner.dsgvoRequest.create({
        data: {
          ...baseData(),
          status: 'COMPLETED',
          notes: 'Auskunft vollständig bearbeitet.',
          responseSentAt,
          responseMethod: 'Portal',
          resultSha256: new Uint8Array(31),
          resultPreparedAt: new Date('2026-07-08T10:00:00.000Z'),
          resultPreparedBy: staffId,
          resultReviewedAt: new Date('2026-07-09T10:00:00.000Z'),
          resultReviewedBy: staffId,
          completedAt: new Date(),
          completedByStaff: staffId,
        },
      }),
      {
        sqlState: '23514',
        meldung:
          'new row for relation "dsgvo_request" violates check constraint "dsgvo_request_result_hash_check"',
      },
    );
  });

  it('akzeptiert keine beliebige oder tenantfremde Ergebnisdokument-ID', async () => {
    await dbAbgewiesen(
      owner.dsgvoRequest.create({
        data: {
          ...baseData(),
          status: 'COMPLETED',
          notes: 'Auskunft vollständig bearbeitet.',
          responseSentAt,
          responseMethod: 'Portal',
          resultDocumentId: '00000000-0000-0000-0000-000000000001',
          resultReviewedAt: new Date('2026-07-09T10:00:00.000Z'),
          resultReviewedBy: staffId,
          completedAt: new Date(),
          completedByStaff: staffId,
        },
      }),
      /Ergebnisdokument/i,
    );
  });

  it('friert einen belastbar abgeschlossenen Nachweis ein', async () => {
    const request = await owner.dsgvoRequest.create({
      data: {
        ...baseData(),
        status: 'COMPLETED',
        notes: 'Auskunft vollständig bearbeitet und geprüft.',
        responseSentAt,
        responseMethod: 'Mandantenportal',
        resultSha256: new Uint8Array(32),
        resultPreparedAt: new Date('2026-07-08T10:00:00.000Z'),
        resultPreparedBy: staffId,
        resultReviewedAt: new Date('2026-07-09T10:00:00.000Z'),
        resultReviewedBy: staffId,
        completedAt: new Date('2026-07-10T10:00:00.000Z'),
        completedByStaff: staffId,
      },
    });

    await dbAbgewiesen(
      owner.dsgvoRequest.update({
        where: { id: request.id },
        data: { notes: 'Nachträglich verändert' },
      }),
      /unveränderlich/i,
    );
  });

  it('DSGVO-REQUEST-EVIDENCE-001: setzt einen Antrag in Bearbeitung nicht auf Eingegangen zurück', async () => {
    const { id } = await owner.dsgvoRequest.create({ data: baseData() });
    const aendern = (data: Prisma.DsgvoRequestUpdateInput) =>
      owner.dsgvoRequest.update({ where: { id }, data });
    await aendern({ status: 'IN_PROGRESS' });
    await dbAbgewiesen(aendern({ status: 'RECEIVED' }), {
      sqlState: '23001',
      meldung: 'DSGVO-Antrag: Statuswechsel IN_PROGRESS → RECEIVED ist nicht zulässig.',
    });
    await expect(aendern({ notes: 'Rückfrage zur Identität.' })).resolves.toMatchObject({
      status: 'IN_PROGRESS',
    });
    await expect(
      aendern({
        status: 'REJECTED',
        rejectionReason: 'Identität konnte nicht bestätigt werden.',
        responseSentAt,
        responseMethod: 'Brief',
        completedAt: new Date('2026-07-10T10:00:00.000Z'),
        completedByStaff: staffId,
      }),
    ).resolves.toMatchObject({ status: 'REJECTED' });
  });
});
