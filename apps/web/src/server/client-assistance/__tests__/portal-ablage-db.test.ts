// Fachkatalog: CLIENT-ASSISTANCE-001, DOC-PORTAL-SHARING-001, ACCESS-TENANT-RLS-001
//
// Assistent im Portal gegen PostgreSQL mit der Portalrolle: Angaben speichern, einreichen und
// als Dokument ablegen. Die Ausgabe ist ein ungeprüfter Upload wie jeder andere; den Abschluss
// durch den Worker stellt `schliesseUploadsAb` nach. Ersetzt sind
// Session, Logger, Ratenbegrenzung, Cache und Object Store.
import { imKanzleiprozess } from '@taxtronik/db/testing/portalprozess';
import { randomUUID } from 'node:crypto';
import { beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { dbSuite } from '@taxtronik/db/testing/db-suite';
import {
  createInboxDbFixture,
  portalSessionOf,
  staffSessionOf,
  type InboxDbFixture,
} from '@/server/inbox/__tests__/inbox-db-fixture';
import { schliesseUploadsAb } from '@/server/documents/__tests__/upload-abschluss';
import { memoryStorage } from '@/server/inbox/__tests__/inbox-memory-storage';

const h = vi.hoisted(() => ({ staff: null as unknown, portal: null as unknown }));
vi.mock('@/server/auth/staff', () => ({ staffAuth: async () => h.staff }));
vi.mock('@/server/auth/portal', () => ({ portalAuth: async () => h.portal }));
vi.mock('@/server/logger', () => ({ log: { error: vi.fn(), warn: vi.fn(), info: vi.fn() } }));
vi.mock('@/server/rate-limit', () => ({
  checkPortalWriteLimit: async () => ({ ok: true }),
  checkStaffExportLimit: async () => ({ ok: true }),
}));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));
vi.mock('@taxtronik/storage', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@taxtronik/storage')>()),
  ...(await import('@/server/inbox/__tests__/inbox-memory-storage')),
}));

import { prisma, withTenantContext } from '@taxtronik/db';
import { prismaOwner as owner } from '@taxtronik/db/owner-client';
import {
  archiveAction,
  reimportAction,
  saveAction,
} from '@/app/portal/(protected)/client-assistance/actions';
import { staffAccess } from '@/server/actions/staff-access';
import { CASE_DEFINITIONS } from '../definitions';
import { archiveAssistance } from '../outputs';
import { DOCX_MIME } from '../snapshot';

const EIGENBELEG = {
  date: '2026-10-01',
  recipient: 'Max Beispiel GmbH',
  amount: '12,50',
  purpose: 'Parkgebühr',
  missingReason: 'Automat ohne Belegdruck',
  creator: 'Anna Muster',
};
const BEWIRTUNG = {
  date: '2026-10-01',
  place: 'Gasthaus Muster',
  host: 'Anna Muster',
  participants: 'Max Beispiel, Beispiel GmbH',
  occasion: 'Besprechung zum Projekt Muster',
  amount: '80,00',
  tip: '5,00',
};

dbSuite('Ablage des Assistenten im Portal', () => {
  let f: InboxDbFixture;

  beforeAll(async () => {
    const [rolle] = await prisma.$queryRaw<Array<{ name: string }>>`SELECT current_user AS name`;
    expect(rolle?.name).toBe('taxtronik_portal');
    f = await createInboxDbFixture(owner);
    await owner.tenantSetting.create({
      data: {
        tenantId: f.tenantId,
        key: 'modules',
        value: { expenseAssistance: true, clientProcedures: true },
      },
    });
    h.portal = portalSessionOf(f);
    h.staff = staffSessionOf(f.tenantId, f.adminId, 'ADMIN');
  });
  beforeEach(() => {
    memoryStorage.failCommits = 0;
  });

  async function eingereicht(
    kind: 'EIGENBELEG' | 'BEWIRTUNG',
    antworten: Record<string, string>,
    sourceVersionId = '',
  ) {
    const daten = new FormData();
    for (const [name, wert] of Object.entries({
      clientId: f.clientId,
      kind,
      revision: '0',
      intent: 'submit',
      confirmed: 'on',
      sourceVersionId,
    }))
      daten.set(name, wert);
    for (const [name, wert] of Object.entries(antworten)) daten.set(`answer.${name}`, wert);
    const ergebnis = await saveAction(null, daten);
    expect(ergebnis).toEqual({ ok: true, id: expect.any(String) });
    return (ergebnis as { id: string }).id;
  }
  function ablegen(id: string, kind: string, format = 'pdf') {
    const daten = new FormData();
    for (const [name, wert] of Object.entries({
      id,
      clientId: f.clientId,
      kind,
      revision: '1',
      format,
    }))
      daten.set(name, wert);
    return archiveAction(daten);
  }
  const ausgabe = (caseId: string) =>
    owner.clientAssistanceOutput.findFirstOrThrow({
      where: { revision: { caseId } },
      select: { status: true, documentVersion: { select: { document: true } } },
    });
  const sichtbar = (documentId: string) =>
    withTenantContext(
      { tenantId: f.tenantId, actorId: f.contactId, actorType: 'CLIENT_CONTACT' },
      (tx) => tx.document.count({ where: { id: documentId } }),
    );

  it('legt die eigene Ausgabe ab; fertig ist sie nach der Prüfung durch den Worker', async () => {
    const id = await eingereicht('EIGENBELEG', EIGENBELEG);
    expect(await ablegen(id, 'EIGENBELEG')).toMatchObject({ ok: true });
    const offen = await ausgabe(id);
    expect(offen.status).toBe('PENDING');
    expect(offen.documentVersion!.document).toMatchObject({
      origin: 'PORTAL_ASSISTANCE',
      classification: 'GOBD_INVOICE',
      sharedWithClientAt: expect.any(Date),
      retentionUntil: null,
    });
    // Noch einmal aufgerufen entsteht kein zweites Dokument.
    expect(await ablegen(id, 'EIGENBELEG')).toMatchObject({ ok: true });
    expect(await schliesseUploadsAb(owner, f.tenantId, { speicher: memoryStorage })).toBe(1);
    const { status, documentVersion } = await ausgabe(id);
    expect(status).toBe('READY');
    expect(await sichtbar(documentVersion!.document.id)).toBe(1);
  });

  it('verweist nach einem Fund auf eine neue Fassung', async () => {
    const id = await eingereicht('EIGENBELEG', EIGENBELEG);
    expect(await ablegen(id, 'EIGENBELEG')).toMatchObject({ ok: true });
    await schliesseUploadsAb(owner, f.tenantId, { abweisen: true });
    expect(await ablegen(id, 'EIGENBELEG')).toMatchObject({
      ok: false,
      error: expect.stringContaining('Bitte eine neue Fassung anlegen.'),
    });
  });

  it('ändert einen Entwurf, bis er eingereicht ist, und nur in der angezeigten Fassung', async () => {
    const speichern = (id: string, revision: string, purpose: string) => {
      const daten = new FormData();
      const felder = { id, clientId: f.clientId, kind: 'EIGENBELEG', revision, intent: 'draft' };
      for (const [name, wert] of Object.entries(felder)) daten.set(name, wert);
      for (const [name, wert] of Object.entries({ ...EIGENBELEG, purpose }))
        daten.set(`answer.${name}`, wert);
      return saveAction(null, daten);
    };
    const neu = await speichern('', '0', 'Parkgebühr');
    expect(neu).toEqual({ ok: true, id: expect.any(String) });
    const { id } = neu as { id: string };
    expect(await speichern(id, '1', 'Maut')).toEqual({ ok: true, id });
    expect(await speichern(id, '1', 'Fähre')).toMatchObject({ ok: false });
    expect(
      await owner.clientAssistanceCase.findUniqueOrThrow({
        where: { id },
        select: { revision: true, status: true, answers: true },
      }),
    ).toMatchObject({ revision: 2, status: 'DRAFT', answers: { purpose: 'Maut' } });
  });

  it('übernimmt eine korrigierte Word-Datei als neue Fassung', async () => {
    const { id } = await owner.clientAssistanceCase.create({
      data: {
        tenantId: f.tenantId,
        clientId: f.clientId,
        kind: 'PROCEDURE',
        title: 'Verfahrensdokumentation Muster',
        schemaSnapshot: JSON.parse(JSON.stringify(CASE_DEFINITIONS.PROCEDURE)),
        answers: {},
        revision: 1,
        status: 'SUBMITTED',
      },
    });
    const word = await owner.document.create({
      data: {
        tenantId: f.tenantId,
        clientId: f.clientId,
        title: 'Verfahrensdokumentation Muster',
        classification: 'GOBD_TAX',
        mimeType: DOCX_MIME,
        sharedWithClientAt: new Date(),
        versions: {
          create: {
            versionNo: 1,
            storageKey: `tenants/${f.tenantId}/gobd/${randomUUID()}.bin`,
            storageBucket: 'gobd',
            sha256: Buffer.alloc(32, 4),
            sizeBytes: 10n,
            mimeType: DOCX_MIME,
            createdById: f.adminId,
            scanStatus: 'CLEAN',
            scanCompletedAt: new Date(),
          },
        },
      },
      include: { versions: true },
    });
    const daten = new FormData();
    for (const [name, wert] of Object.entries({
      id,
      clientId: f.clientId,
      kind: 'PROCEDURE',
      revision: '1',
      documentVersionId: word.versions[0]!.id,
      confirmed: 'on',
    }))
      daten.set(name, wert);
    expect(await reimportAction(daten)).toEqual({ ok: true, id });
    expect(await owner.clientAssistanceCase.findUniqueOrThrow({ where: { id } })).toMatchObject({
      revision: 2,
      externalDocumentVersionId: word.versions[0]!.id,
      submittedByContact: f.contactId,
    });
  });

  it('trägt nichts ein, solange die Datei nicht abgelegt ist, und gelingt danach', async () => {
    const id = await eingereicht('EIGENBELEG', EIGENBELEG);
    memoryStorage.failCommits = 1;
    expect(await ablegen(id, 'EIGENBELEG')).toMatchObject({
      ok: false,
      error: expect.stringContaining('Die Ausgabe konnte nicht vorbereitet werden.'),
    });
    expect(await ausgabe(id)).toEqual({ status: 'RESERVED', documentVersion: null });
    expect(await ablegen(id, 'EIGENBELEG')).toMatchObject({ ok: true });
    expect((await ausgabe(id)).status).toBe('PENDING');
  });

  it('verbindet einen freigegebenen Originalbeleg nur, solange er freigegeben ist', async () => {
    const beleg = await owner.document.create({
      data: {
        tenantId: f.tenantId,
        clientId: f.clientId,
        title: 'Bewirtungsbeleg Muster',
        classification: 'GOBD_INVOICE',
        mimeType: 'application/pdf',
        sharedWithClientAt: new Date(),
        versions: {
          create: {
            versionNo: 1,
            storageKey: `tenants/${f.tenantId}/gobd/${randomUUID()}.bin`,
            storageBucket: 'gobd',
            sha256: Buffer.alloc(32, 3),
            sizeBytes: 10n,
            createdById: f.adminId,
            scanStatus: 'CLEAN',
            scanCompletedAt: new Date(),
          },
        },
      },
      include: { versions: true },
    });
    const id = await eingereicht('BEWIRTUNG', BEWIRTUNG, beleg.versions[0]!.id);
    expect(await ablegen(id, 'BEWIRTUNG')).toMatchObject({ ok: true });

    await owner.document.update({ where: { id: beleg.id }, data: { sharedWithClientAt: null } });
    expect(await ablegen(id, 'BEWIRTUNG')).toMatchObject({
      ok: false,
      error: 'Die gebundene Dokumentfassung ist nicht verfügbar oder nicht mehr freigegeben.',
    });
  });

  it('zeigt eine Ausgabe der Kanzlei erst nach deren Freigabe', async () => {
    const id = await eingereicht('EIGENBELEG', EIGENBELEG);
    await imKanzleiprozess(() =>
      archiveAssistance(staffAccess, {
        id,
        clientId: f.clientId,
        kind: 'EIGENBELEG',
        revision: 1,
        format: 'pdf',
      }),
    );
    const { documentVersion } = await ausgabe(id);
    expect(documentVersion!.document.origin).not.toBe('PORTAL_ASSISTANCE');
    expect(await sichtbar(documentVersion!.document.id)).toBe(0);
    expect(await ablegen(id, 'EIGENBELEG')).toMatchObject({
      ok: false,
      error: 'Die Kanzleiausgabe ist noch nicht für das Portal freigegeben.',
    });
  });
});
