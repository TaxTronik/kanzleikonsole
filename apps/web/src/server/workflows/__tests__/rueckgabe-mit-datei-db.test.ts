// Fachkatalog: YEAR-END-CAMPAIGN-001, DOC-VERSION-IMMUTABILITY-001
//
// Kampagnenformular mit Datei der Stufe Ohne über die echten Einstiege: Upload und
// Abgabe im Portal, Rückgabe der Kanzlei, Ersetzen, erneute Abgabe, zweite Rückgabe
// und Abruf der früheren Fassungen (Vollprüfung 2026-12-21, S1). Der Objektspeicher
// vergibt wie der ausgelieferte im Bucket `general` keine Objektversion.
import { portalmodul } from '@taxtronik/db/testing/zwei-prozesse';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { dbSuite } from '@taxtronik/db/testing/db-suite';
import type { WorkflowDbFixture } from './workflow-db-fixture';

const m = vi.hoisted(() => ({ staff: null as unknown, portal: null as unknown }));

vi.mock('@/app/api/portal/form-revision-files/[id]/route', (laden) => portalmodul(laden));
vi.mock('@/app/portal/(protected)/forms/[id]/actions', (laden) => portalmodul(laden));
vi.mock('@/server/logger', () => ({
  log: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));
vi.mock('@/server/auth/staff', () => ({ staffAuth: async () => m.staff }));
vi.mock('@/server/auth/portal', () => ({ portalAuth: async () => m.portal }));
vi.mock('@/server/rate-limit', () => ({
  checkRateLimit: async () => ({ ok: true }),
  checkPortalWriteLimit: async () => ({ ok: true }),
}));
vi.mock('@/server/n8n/emit', () => ({ emitN8nEvent: async () => undefined }));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));
vi.mock('@taxtronik/storage', async (importOriginal) =>
  (await import('@/server/documents/__tests__/memory-object-store')).memoryStorageModule(
    await importOriginal(),
  ),
);

import { GET as portalRevisionFile } from '@/app/api/portal/form-revision-files/[id]/route';
import { GET as staffRevisionFile } from '@/app/api/staff/form-revision-files/[id]/route';
import {
  discardFormFileAction,
  submitSubmissionAction,
  uploadFormFileAction,
} from '@/app/portal/(protected)/forms/[id]/actions';
import {
  returnCampaignSubmissionAction,
  rolloutCampaignAction,
} from '@/app/staff/(protected)/year-end/actions';
import { memoryObjects } from '@/server/documents/__tests__/memory-object-store';
import { schliesseUploadsAb } from '@/server/documents/__tests__/upload-abschluss';
import { freezeFormSchema } from '@/server/forms/schema-snapshot';
import { workflowDbFixture } from './workflow-db-fixture';

let f!: WorkflowDbFixture;
dbSuite('Rückgabe einer Einreichung mit Datei', () => {
  beforeAll(async () => {
    f = await workflowDbFixture();
    const kontakt = await f.owner.clientContact.findFirstOrThrow({
      where: { clientId: f.clientId },
    });
    m.staff = f.session;
    m.portal = {
      user: {
        tenantId: f.tenantId,
        clientId: f.clientId,
        contactId: kontakt.id,
        name: kontakt.fullName,
        email: kontakt.email,
      },
    };
  });
  afterAll(async () => f?.close());

  const FELD = 'inventur';

  async function kampagne() {
    const template = await f.owner.formTemplate.create({
      data: {
        tenantId: f.tenantId,
        name: `Checkliste ${randomUUID()}`,
        createdByStaff: f.staffId,
        fields: {
          create: [{ position: 0, key: FELD, label: 'Inventur', type: 'FILE', required: true }],
        },
      },
      include: { fields: true },
    });
    const { id: campaignId } = await f.owner.yearEndCampaign.create({
      data: {
        tenantId: f.tenantId,
        name: 'Jahreswechsel 2026',
        year: 2026,
        templateId: template.id,
        schemaSnapshot: freezeFormSchema(template) as object,
        dueAt: new Date('2026-12-31T22:59:00Z'),
        createdByStaff: f.staffId,
      },
    });
    const data = new FormData();
    data.set('campaignId', campaignId);
    data.append('clientId', f.clientId);
    expect(await rolloutCampaignAction(data)).toEqual({ ok: true });
    return f.owner.yearEndCampaignEntry.findFirstOrThrow({ where: { campaignId } });
  }

  async function hochladen(submissionId: string, fileName: string, inhalt: string) {
    const upload = new FormData();
    upload.set('file', new File([`%PDF-1.7\n${inhalt}`], fileName, { type: 'application/pdf' }));
    const result = await uploadFormFileAction({ submissionId, fieldKey: FELD }, upload);
    expect(result).toMatchObject({ ok: true });
    await schliesseUploadsAb(f.owner, f.tenantId, { speicher: memoryObjects });
    return { documentId: result.documentId!, fileName };
  }

  async function zurueckgeben(entry: { id: string; submissionId: string }) {
    const { updatedAt } = await f.owner.formSubmission.findUniqueOrThrow({
      where: { id: entry.submissionId },
    });
    const data = new FormData();
    data.set('entryId', entry.id);
    data.set('note', 'Bitte den Inventurbestand ergänzen.');
    data.set('updatedAt', updatedAt.toISOString());
    return returnCampaignSubmissionAction(data);
  }

  it('gibt eine Einreichung mit Datei zweimal zurück und liefert beide früheren Fassungen', async () => {
    const entry = await kampagne();
    const { submissionId } = entry;
    const abgeben = (datei: { documentId: string; fileName: string }) =>
      submitSubmissionAction({ submissionId, answers: { [FELD]: datei } });

    const erste = await hochladen(submissionId, 'inventur.pdf', 'erster Stand');
    expect(await abgeben(erste)).toMatchObject({ ok: true });
    expect(await zurueckgeben(entry)).toEqual({ ok: true });

    // Ersetzen löst die eingereichte Datei nur vom Entwurf.
    expect(
      await discardFormFileAction({ submissionId, fieldKey: FELD, documentId: erste.documentId }),
    ).toMatchObject({ ok: true });
    const zweite = await hochladen(submissionId, 'inventur-neu.pdf', 'zweiter Stand');
    expect(await abgeben(zweite)).toMatchObject({ ok: true });
    expect(await zurueckgeben(entry)).toEqual({ ok: true });

    const files = await f.owner.formSubmissionRevisionFile.findMany({
      where: { revision: { submissionId } },
      orderBy: { revision: { sequence: 'asc' } },
      include: { documentVersion: true },
    });
    expect(
      files.map(({ documentVersion: v }) => [v.storageBucket, v.storageVersionId, v.versionNo]),
    ).toEqual([
      ['general', expect.any(String), 1],
      ['general', expect.any(String), 2],
    ]);
    for (const GET of [staffRevisionFile, portalRevisionFile]) {
      const abruf = await Promise.all(
        files.map(async ({ id }) => {
          const response = await GET(new Request('http://localhost/datei'), {
            params: Promise.resolve({ id }),
          });
          return [
            response.status,
            response.headers.get('content-disposition'),
            await response.text(),
          ];
        }),
      );
      expect(abruf).toEqual([
        [200, 'attachment; filename="inventur.pdf"', '%PDF-1.7\nerster Stand'],
        [200, 'attachment; filename="inventur-neu.pdf"', '%PDF-1.7\nzweiter Stand'],
      ]);
    }
  });
});
