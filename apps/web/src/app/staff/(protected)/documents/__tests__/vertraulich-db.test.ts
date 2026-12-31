// Fachkatalog: ACCESS-INTERNAL-DOCUMENT-001, ACCESS-SEARCH-SCOPE-001
//
// Vertrauliche Dokumente ohne Mandant an den Einstiegen der Oberfläche: kennzeichnen,
// zur Kenntnis nehmen, Ablage, Liste, Titelsuche, globale Suche, Ordner, Detailseite
// und Download. Actions und Routen laufen als taxtronik_app; ersetzt werden Sitzung,
// Cache, Log, Object Store und der Versand an n8n.
import { randomUUID } from 'node:crypto';
import { NextRequest } from 'next/server';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { anwendungAbgewiesen } from '@taxtronik/db/testing/db-fehler';
import { dbSuite } from '@taxtronik/db/testing/db-suite';
import {
  createInboxDbFixture,
  createInboxStaff,
  staffSessionOf,
  type InboxDbFixture,
} from '@/server/inbox/__tests__/inbox-db-fixture';

const h = vi.hoisted(() => ({ session: null as unknown }));
vi.mock('@/server/auth/staff', () => ({ staffAuth: async () => h.session }));
vi.mock('@/server/logger', () => ({ log: { error: vi.fn(), warn: vi.fn(), info: vi.fn() } }));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));
vi.mock('@/server/n8n/emit', () => ({ emitN8nEvent: vi.fn() }));
vi.mock('@taxtronik/storage', async (original) =>
  (await import('@/server/documents/__tests__/memory-object-store')).memoryStorageModule(
    await original(),
  ),
);
vi.mock('next/navigation', async (original) => ({
  ...(await original<typeof import('next/navigation')>()),
  notFound: () => {
    throw new Error('NICHT_GEFUNDEN');
  },
}));
vi.mock('@/server/container', async () => {
  const { EvidenceService, LocalTimestampAdapter } = await import('@taxtronik/evidence');
  return { evidenceService: new EvidenceService(new LocalTimestampAdapter()) };
});

import { prisma, withTenantContext } from '@taxtronik/db';
import { prismaOwner as owner } from '@taxtronik/db/owner-client';
import { loadScopeDocumentsTx } from '@/server/documents/title-search';
import { GET as herunterladen } from '@/app/api/staff/documents/[id]/download/route';
import { POST as neueFassung } from '@/app/api/staff/documents/[id]/new-version/commit/route';
import { GET as vorschau } from '@/app/api/staff/documents/[id]/preview-url/route';
import { POST as hochladen } from '@/app/api/staff/documents/commit/route';
import { GET as sammelDownload } from '@/app/api/staff/documents/download/route';
import { GET as suchen } from '@/app/api/staff/search/route';
import { acknowledgeDocumentAction } from '../acknowledge-actions';
import {
  restoreDocumentAction,
  setDocumentConfidentialAction,
  softDeleteDocumentsAction,
} from '../actions';
import { deleteFolderAction, setDocumentFolderAction } from '../folder-actions';
import { deleteArticleAction } from '../../knowledge/actions';
import DocumentDetailPage from '../[id]/page';

type Rolle = 'ADMIN' | 'PARTNER' | 'EMPLOYEE';

const anfrage = (weg: string, body?: FormData) =>
  new NextRequest(`http://localhost:3000/api/staff/documents/${weg}`, {
    headers: { origin: 'http://localhost:3000' },
    ...(body && { method: 'POST', body }),
  });

dbSuite('Vertrauliche Dokumente ohne Mandant', () => {
  let f: InboxDbFixture;
  const personen = {} as Record<Rolle, string>;
  const als = (rolle: Rolle) => {
    h.session = staffSessionOf(f.tenantId, personen[rolle], rolle);
  };
  const dokument = async (daten: {
    vertraulich?: boolean;
    clientId?: string;
    reminderId?: string;
    folderId?: string;
    deletedAt?: Date;
  }) =>
    (
      await owner.document.create({
        data: {
          tenantId: f.tenantId,
          title: `Protokoll ${randomUUID()}`,
          classification: 'STAFF_PRIVATE',
          mimeType: 'application/pdf',
          ...daten,
        },
        select: { id: true },
      })
    ).id;
  const stand = (id: string) =>
    owner.document.findUniqueOrThrow({
      where: { id },
      select: { vertraulich: true, acknowledgedByStaff: true, deletedAt: true, folderId: true },
    });
  const ereignisse = async (resourceId: string) =>
    (
      await owner.auditLog.findMany({
        where: { tenantId: f.tenantId, resourceId },
        orderBy: { id: 'asc' },
        select: { action: true, actorId: true },
      })
    ).map(({ action, actorId }) => [action, actorId]);
  const liste = (rolle: Rolle, q = '', folderId: string | null = null) =>
    withTenantContext(
      { tenantId: f.tenantId, actorId: personen[rolle], actorType: 'STAFF' },
      (tx) =>
        loadScopeDocumentsTx(tx, {
          tenantId: f.tenantId,
          clientId: null,
          folderId,
          deleted: false,
          q,
          cap: 1000,
        }),
    );

  const ablegen = async (werte: Record<string, string> = {}, vertraulich = true) => {
    const body = new FormData();
    body.set('file', new Blob(['Notiz'], { type: 'text/plain' }), 'notiz.txt');
    const title = `Ablage ${randomUUID()}`;
    const felder = {
      title,
      classification: 'STAFF_PRIVATE',
      ...(vertraulich && { vertraulich: '1' }),
      ...werte,
    };
    for (const [feld, wert] of Object.entries(felder)) body.set(feld, wert);
    const antwort = await hochladen(anfrage('commit', body));
    const abgelegt = await owner.document.findMany({
      where: { tenantId: f.tenantId, title },
      select: { id: true, vertraulich: true, clientId: true },
    });
    return { status: antwort.status, antwort: (await antwort.json()) as object, abgelegt };
  };

  beforeAll(async () => {
    const [role] = await prisma.$queryRaw<Array<{ name: string }>>`SELECT current_user AS name`;
    expect(role?.name).toBe('taxtronik_app');
    f = await createInboxDbFixture(owner);
    for (const rolle of ['ADMIN', 'PARTNER', 'EMPLOYEE'] as const) {
      personen[rolle] = await createInboxStaff(owner, f.tenantId, {
        role: rolle,
        fullName: 'Max Beispiel',
      });
    }
  });
  beforeEach(() => als('EMPLOYEE'));

  describe('Kenntnisnahme', () => {
    it.each(['ADMIN', 'PARTNER', 'EMPLOYEE'] as const)('ohne Kennzeichen durch %s', async (r) => {
      const documentId = await dokument({});
      als(r);
      expect(await acknowledgeDocumentAction({ documentId, acknowledged: true })).toMatchObject({
        ok: true,
      });
      expect((await stand(documentId)).acknowledgedByStaff).toBe(personen[r]);
    });

    it.each(['ADMIN', 'PARTNER'] as const)('vertraulicher Dokumente durch %s', async (r) => {
      const documentId = await dokument({ vertraulich: true });
      als(r);
      expect(await acknowledgeDocumentAction({ documentId, acknowledged: true })).toMatchObject({
        ok: true,
      });
      expect((await stand(documentId)).acknowledgedByStaff).toBe(personen[r]);
    });

    it('vertraulicher Dokumente nicht durch die übrigen Personen', async () => {
      const documentId = await dokument({ vertraulich: true });
      expect(await acknowledgeDocumentAction({ documentId, acknowledged: true })).toEqual({
        ok: false,
        error: 'Dokument nicht gefunden.',
      });
      expect((await stand(documentId)).acknowledgedByStaff).toBeNull();
      expect(await ereignisse(documentId)).toEqual([]);
    });
  });

  describe('Kennzeichen', () => {
    it.each(['ADMIN', 'PARTNER'] as const)('setzt und hebt auf: %s', async (r) => {
      const documentId = await dokument({});
      als(r);
      for (const vertraulich of [true, true, false, false]) {
        expect(await setDocumentConfidentialAction({ documentId, vertraulich })).toMatchObject({
          ok: true,
        });
        expect((await stand(documentId)).vertraulich).toBe(vertraulich);
      }
      // Ein unveränderter Stand hinterlässt keinen Eintrag.
      expect(await ereignisse(documentId)).toEqual([
        ['document.vertraulich.gesetzt', personen[r]],
        ['document.vertraulich.aufgehoben', personen[r]],
      ]);
    });

    it('lehnt die übrigen Personen ab, auch beim Aufheben', async () => {
      for (const vorher of [false, true]) {
        const documentId = await dokument({ vertraulich: vorher });
        expect(
          await setDocumentConfidentialAction({ documentId, vertraulich: !vorher }),
        ).toMatchObject({
          ok: false,
          error: 'Vertraulichkeit ändern können nur Admin und Partner.',
        });
        expect((await stand(documentId)).vertraulich).toBe(vorher);
        expect(await ereignisse(documentId)).toEqual([]);
      }
    });

    it('lehnt Mandantendokumente ab', async () => {
      als('ADMIN');
      const mandant = await dokument({ clientId: f.clientId });
      expect(
        await setDocumentConfidentialAction({ documentId: mandant, vertraulich: true }),
      ).toMatchObject({
        ok: false,
        error: 'Bei einem Mandantendokument entscheidet der Zugriff auf den Mandanten.',
      });
    });

    it('lehnt die Datei eines Wissensartikels ab, bis er gelöscht ist', async () => {
      als('ADMIN');
      const { id: articleId } = await owner.kbArticle.create({
        data: {
          tenantId: f.tenantId,
          title: 'Leitfaden',
          slug: `leitfaden-${randomUUID()}`,
          body: 'Beispiel',
          authorId: personen.ADMIN,
        },
        select: { id: true },
      });
      const anhang = await dokument({});
      await owner.kbAttachment.create({
        data: {
          tenantId: f.tenantId,
          articleId,
          documentId: anhang,
          draftToken: randomUUID(),
          displayName: 'Leitfaden',
          mimeType: 'application/pdf',
          uploadedBy: personen.ADMIN,
        },
      });
      expect(
        await setDocumentConfidentialAction({ documentId: anhang, vertraulich: true }),
      ).toMatchObject({ ok: false, error: expect.stringContaining('Wissensartikel') });
      expect((await stand(anhang)).vertraulich).toBe(false);

      const formular = new FormData();
      formular.set('id', articleId);
      await anwendungAbgewiesen(deleteArticleAction(null, formular), 'NEXT_REDIRECT');
      expect(
        await setDocumentConfidentialAction({ documentId: anhang, vertraulich: true }),
      ).toMatchObject({ ok: true });
      expect((await stand(anhang)).vertraulich).toBe(true);
    });

    it('lehnt den Anhang einer internen Wiedervorlage ab; die beteiligte Person behält ihn', async () => {
      const { id: reminderId } = await owner.clientReminder.create({
        data: {
          tenantId: f.tenantId,
          dueDate: new Date('2027-01-15'),
          subject: 'Interne Aufgabe',
          createdByStaff: personen.EMPLOYEE,
        },
        select: { id: true },
      });
      const documentId = await dokument({ reminderId });
      als('ADMIN');
      expect(await setDocumentConfidentialAction({ documentId, vertraulich: true })).toMatchObject({
        ok: false,
        error: expect.stringContaining('Vorgang'),
      });
      expect(await ereignisse(documentId)).toEqual([]);
      expect((await liste('EMPLOYEE')).docs.map((d) => d.id)).toContain(documentId);
    });
  });

  describe('Ablage', () => {
    it.each(['ADMIN', 'PARTNER'] as const)('vertraulich durch %s', async (r) => {
      als(r);
      expect(await ablegen()).toMatchObject({
        status: 200,
        abgelegt: [{ vertraulich: true, clientId: null }],
      });
    });

    it('vertraulich nicht durch die übrigen Personen', async () => {
      expect(await ablegen()).toEqual({
        status: 400,
        antwort: {
          error: 'CONFIDENTIAL_FORBIDDEN: Vertraulich ablegen können nur Admin und Partner.',
        },
        abgelegt: [],
      });
    });

    it('vertraulich nicht am Mandanten und nicht an einem Vorgang', async () => {
      als('ADMIN');
      const bezuege: Record<string, string>[] = [
        { clientId: f.clientId },
        { reminderId: randomUUID() },
        { workflowItemId: randomUUID() },
        { analysisId: randomUUID() },
      ];
      for (const bezug of bezuege) {
        expect(await ablegen(bezug)).toMatchObject({
          status: 400,
          antwort: { error: expect.stringMatching(/^CONFIDENTIAL_NOT_INTERNAL: /) },
          abgelegt: [],
        });
      }
    });

    it('ohne Kennzeichen legen alle ab, und alle sehen es', async () => {
      const { status, abgelegt } = await ablegen({}, false);
      expect({ status, abgelegt }).toMatchObject({
        status: 200,
        abgelegt: [{ vertraulich: false, clientId: null }],
      });
      expect((await liste('EMPLOYEE')).docs.map((d) => d.id)).toContain(abgelegt[0]!.id);
    });
  });

  it('erscheint in der globalen Suche nur bei Admin und Partner', async () => {
    const begriff = randomUUID();
    const { id } = await owner.document.create({
      data: {
        tenantId: f.tenantId,
        title: `Protokoll ${begriff}`,
        classification: 'STAFF_PRIVATE',
        mimeType: 'application/pdf',
        vertraulich: true,
      },
    });
    const treffer = async () => {
      const antwort = await suchen(
        new NextRequest(`http://localhost:3000/api/staff/search?q=${begriff}`),
      );
      expect(antwort.status).toBe(200);
      return (await antwort.text()).includes(id);
    };
    expect(await treffer()).toBe(false);
    als('PARTNER');
    expect(await treffer()).toBe(true);
  });

  it('gibt die Datei auf jedem Weg nur an Admin und Partner', async () => {
    als('ADMIN');
    const id = (await ablegen()).abgelegt[0]!.id;
    const pfad = { params: Promise.resolve({ id }) };
    const wege = () =>
      Promise.all([
        herunterladen(anfrage(`${id}/download`), pfad),
        vorschau(anfrage(`${id}/preview-url?stream=1`), pfad),
        sammelDownload(anfrage(`download?ids=${id}`)),
      ]);

    als('EMPLOYEE');
    for (const antwort of await wege()) {
      expect(antwort.status).toBe(404);
      expect(await antwort.text()).not.toContain('Notiz');
    }
    const body = new FormData();
    body.set('file', new Blob(['Ersatz'], { type: 'text/plain' }), 'notiz.txt');
    expect((await neueFassung(anfrage(`${id}/new-version/commit`, body), pfad)).status).toBe(404);
    expect(await owner.documentVersion.count({ where: { documentId: id } })).toBe(1);
    expect(await ereignisse(id)).toEqual([['document.upload', personen.ADMIN]]);

    als('PARTNER');
    const [download, ansicht, sammlung] = await wege();
    expect([download!.status, ansicht!.status, sammlung!.status]).toEqual([200, 200, 200]);
    expect(await download!.text()).toBe('Notiz');
    expect(await ansicht!.text()).toBe('Notiz');
  });

  it('erscheint nur bei Admin und Partner in Liste und Titelsuche', async () => {
    const [vertraulich, offen] = [await dokument({ vertraulich: true }), await dokument({})];
    const gefunden = async (r: Rolle, q?: string) => {
      const { docs, docsTotal } = await liste(r, q);
      expect(docsTotal).toBe(docs.length);
      return docs.filter((d) => [vertraulich, offen].includes(d.id)).map((d) => d.vertraulich);
    };
    for (const q of ['', 'protokoll']) {
      expect((await gefunden('ADMIN', q)).sort(), q).toEqual([false, true]);
      expect((await gefunden('PARTNER', q)).sort(), q).toEqual([false, true]);
      expect(await gefunden('EMPLOYEE', q), q).toEqual([false]);
    }
  });

  it('öffnet die Detailseite nur für Admin und Partner', async () => {
    const id = await dokument({ vertraulich: true });
    const seite = () => DocumentDetailPage({ params: Promise.resolve({ id }) });
    await anwendungAbgewiesen(seite(), 'NICHT_GEFUNDEN');
    als('PARTNER');
    await expect(seite()).resolves.toBeTruthy();
  });

  it('stellen nur Admin und Partner aus dem Papierkorb wieder her', async () => {
    const documentId = await dokument({ vertraulich: true, deletedAt: new Date() });
    expect(await restoreDocumentAction({ documentId })).toMatchObject({ ok: false });
    expect((await stand(documentId)).deletedAt).not.toBeNull();
    als('PARTNER');
    expect(await restoreDocumentAction({ documentId })).toMatchObject({ ok: true });
    expect((await stand(documentId)).deletedAt).toBeNull();
  });

  it('lässt sich von den übrigen Personen weder löschen noch verschieben', async () => {
    const { id: folderId } = await owner.documentFolder.create({
      data: { tenantId: f.tenantId, name: `Leitung ${randomUUID()}` },
      select: { id: true },
    });
    const documentId = await dokument({ vertraulich: true, folderId });
    const unveraendert = await stand(documentId);

    expect(await softDeleteDocumentsAction({ documentIds: [documentId] })).toMatchObject({
      done: 0,
    });
    expect(await setDocumentFolderAction({ documentId, folderId: null })).toMatchObject({
      ok: false,
      error: 'Dokument nicht gefunden.',
    });
    expect(await stand(documentId)).toEqual(unveraendert);

    // Der Ordner selbst ist nicht vertraulich; sein Inhalt wandert beim Löschen eine
    // Ebene nach oben und bleibt verborgen.
    expect(await deleteFolderAction({ folderId })).toMatchObject({ ok: true });
    expect(await stand(documentId)).toEqual({ ...unveraendert, folderId: null });
    expect((await liste('EMPLOYEE')).docs.map((d) => d.id)).not.toContain(documentId);
  });
});
