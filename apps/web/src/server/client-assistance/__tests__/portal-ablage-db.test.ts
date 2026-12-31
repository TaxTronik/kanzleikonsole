// Fachkatalog: CLIENT-ASSISTANCE-001, DOC-PORTAL-SHARING-001, ACCESS-TENANT-RLS-001
//
// Assistent im Portal gegen PostgreSQL mit der App-Rolle: Angaben speichern, einreichen und
// als Dokument ablegen. Bis zum Ende der Ablage ist die Ausgabe nicht freigegeben; der
// Kontakt führt sie trotzdem weiter, weil sie als seine eigene vermerkt ist. Die Probe
// nimmt ihm alle Rechte, die kein Portalweg braucht. Ersetzt sind Session, Logger,
// Ratenbegrenzung, Cache und Object Store.
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { dbSuite } from '@taxtronik/db/testing/db-suite';
import {
  createInboxDbFixture,
  portalSessionOf,
  staffSessionOf,
  type InboxDbFixture,
} from '@/server/inbox/__tests__/inbox-db-fixture';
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

import { prisma, prismaOwner as owner, withTenantContext } from '@taxtronik/db';
import { portalprobeAn, portalprobeAus } from '@taxtronik/db/testing/portalrechte';
import { archiveAction, saveAction } from '@/app/portal/(protected)/client-assistance/actions';
import { archiveAssistance } from '../outputs';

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
    expect(rolle?.name).toBe('taxtronik_app');
    f = await createInboxDbFixture(owner);
    await owner.tenantSetting.create({
      data: { tenantId: f.tenantId, key: 'modules', value: { expenseAssistance: true } },
    });
    h.portal = portalSessionOf(f);
    h.staff = staffSessionOf(f.tenantId, f.adminId, 'ADMIN');
    await portalprobeAn();
  });
  beforeEach(() => {
    memoryStorage.failCommits = 0;
  });
  afterAll(portalprobeAus);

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

  it('legt die eigene Ausgabe ab und gibt sie am Ende frei', async () => {
    const id = await eingereicht('EIGENBELEG', EIGENBELEG);
    expect(await ablegen(id, 'EIGENBELEG')).toMatchObject({ ok: true });
    const { status, documentVersion } = await ausgabe(id);
    expect(status).toBe('READY');
    expect(documentVersion!.document).toMatchObject({
      origin: 'PORTAL_ASSISTANCE',
      classification: 'GOBD_INVOICE',
      sharedWithClientAt: expect.any(Date),
    });
    expect(await sichtbar(documentVersion!.document.id)).toBe(1);
  });

  it('führt eine unterbrochene Ablage mit demselben Dokument zu Ende', async () => {
    const id = await eingereicht('EIGENBELEG', EIGENBELEG);
    memoryStorage.failCommits = 1;
    expect(await ablegen(id, 'EIGENBELEG')).toMatchObject({
      ok: false,
      error: expect.stringContaining('Ausgabe noch nicht vollständig abgelegt.'),
    });
    const offen = await ausgabe(id);
    expect(offen.status).toBe('PENDING');
    expect(offen.documentVersion!.document.sharedWithClientAt).toBeNull();

    expect(await ablegen(id, 'EIGENBELEG')).toMatchObject({ ok: true });
    const fertig = await ausgabe(id);
    expect(fertig.status).toBe('READY');
    expect(fertig.documentVersion!.document.id).toBe(offen.documentVersion!.document.id);
    expect(fertig.documentVersion!.document.sharedWithClientAt).not.toBeNull();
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
            storageKey: `probe/${randomUUID()}`,
            storageBucket: 'memory-gobd',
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
    await archiveAssistance('staff', {
      id,
      clientId: f.clientId,
      kind: 'EIGENBELEG',
      revision: 1,
      format: 'pdf',
    });
    const { documentVersion } = await ausgabe(id);
    expect(documentVersion!.document.origin).not.toBe('PORTAL_ASSISTANCE');
    expect(await sichtbar(documentVersion!.document.id)).toBe(0);
    expect(await ablegen(id, 'EIGENBELEG')).toMatchObject({
      ok: false,
      error: 'Die Kanzleiausgabe ist noch nicht für das Portal freigegeben.',
    });
  });
});
