// Fachkatalog: ACCESS-TENANT-RLS-001, DOC-UPLOAD-JOURNAL-001, FIBU-PORTAL-001,
// TCMS-NACHWEIS-001
//
// Jeder Uploadweg des Portals als Portalprozess (PostgreSQL, Anmeldung taxtronik_portal):
// Datei im Eingang, Dokument, Protokoll und Bindung gelingen mit den Spaltenrechten der
// Rolle. Die Fassung bleibt ungeprüft, bis der Worker sie abschließt; Ereignis und Übergabe
// an fibu folgen dort (upload-abschluss). Ersetzt sind Object Store, Virenscan und Queues.
import '@taxtronik/db/testing/portalprozess';
import { randomUUID } from 'node:crypto';
import { NextRequest } from 'next/server';
import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { dbSuite } from '@taxtronik/db/testing/db-suite';
import { anwendungAbgewiesen } from '@taxtronik/db/testing/db-fehler';
import { prisma } from '@taxtronik/db';
import { prismaOwner as owner } from '@taxtronik/db/owner-client';
import type * as Speicher from '@taxtronik/storage';

const m = vi.hoisted(() => ({
  portal: null as unknown,
  ablegen: vi.fn(),
  anstoss: vi.fn(),
  log: { error: vi.fn(), warn: vi.fn(), info: vi.fn() },
}));
vi.mock('@/server/logger', () => ({ log: m.log }));
vi.mock('@/server/auth/portal', () => ({ portalAuth: async () => m.portal }));
vi.mock('@/server/http/assert-same-origin', () => ({ assertSameOrigin: () => null }));
vi.mock('@/server/rate-limit', () => ({
  checkPortalWriteLimit: async () => ({ ok: true }),
  getClientIp: () => null,
}));
vi.mock('@/server/mail/kick', () => ({ kickJob: m.anstoss, setzeAnstoss: m.anstoss }));
vi.mock('@/server/fibu/dienst', () => ({ fibuKonfiguriert: () => true }));
vi.mock('@taxtronik/storage', async (original) => {
  const echt = await original<typeof Speicher>();
  return {
    ...echt,
    prepareBytesCommitWithTier: (daten: Parameters<typeof echt.prepareBytesCommitWithTier>[0]) =>
      echt.prepareBytesCommitWithTier({ ...daten, skipScan: true }),
    legeInEingang: m.ablegen,
  };
});

import { SHOWN_CLIENT_FIELD } from '@/lib/shown-client';
import { taxoneEingangAnnehmen } from '@/server/fibu/taxone/eingang';
import { portalAnlageAblegen, portalNachweisAblegen } from '@/server/tcms/portal/anlagen';
import { POST } from '@/app/api/portal/documents/commit/route';
import { portalKontakte } from './portal-kontakte';

const datei = (name: string) =>
  new File([`%PDF-1.7\n${randomUUID()}\n%%EOF`], name, { type: 'application/pdf' });

dbSuite('Uploads aus dem Portal (PostgreSQL)', () => {
  let k!: Awaited<ReturnType<typeof portalKontakte>>;
  beforeAll(async () => {
    k = await portalKontakte();
    m.portal = { user: { ...k.ich, name: 'Max Beispiel', email: 'max@example.test' } };
  });
  beforeEach(() => {
    vi.clearAllMocks();
  });
  afterAll(() => Promise.all([owner.$disconnect(), prisma.$disconnect()]));

  const g = () => ({
    ctx: {
      tenantId: k.ich.tenantId,
      actorId: k.ich.contactId,
      actorType: 'CLIENT_CONTACT' as const,
    },
    ...k.ich,
  });
  /** Dokument, Protokoll und Journal nach einem Upload mit diesem Titel. */
  async function abgelegt(title: string) {
    const dokument = await owner.document.findFirstOrThrow({
      where: { tenantId: k.ich.tenantId, title },
      include: { versions: true },
    });
    expect(dokument).toMatchObject({
      clientId: k.ich.clientId,
      origin: 'PORTAL_UPLOAD',
      ownerStaffId: null,
      versions: [{ versionNo: 1, createdById: k.ich.contactId }],
    });
    expect(
      await owner.auditLog.count({
        where: {
          tenantId: k.ich.tenantId,
          action: 'document.upload',
          resourceId: dokument.id,
          actorType: 'CLIENT_CONTACT',
          actorId: k.ich.contactId,
        },
      }),
    ).toBe(1);
    const [fassung] = dokument.versions;
    expect(fassung).toMatchObject({
      scanStatus: 'PENDING',
      scanCompletedAt: null,
      storageVersionId: null,
      immutable: false,
    });
    expect(m.ablegen).toHaveBeenCalledWith(
      expect.objectContaining({
        prepared: expect.objectContaining({ targetKey: fassung!.storageKey }),
      }),
    );
    // Die ungeprüfte Zeile ist die Speicherabsicht; ein Journal führt das Portal nicht.
    expect(await owner.storageOrphan.count({ where: { storageKey: fassung!.storageKey } })).toBe(0);
    expect(m.anstoss).toHaveBeenCalledWith('uploadAbschluss');
    return dokument.id;
  }

  it('Dokumente: legt den Upload ungeprüft ab', async () => {
    const form = new FormData();
    form.set('file', datei('Beleg.pdf'));
    form.set('title', 'Beleg Portal');
    form.set(SHOWN_CLIENT_FIELD, k.ich.clientId);
    const antwort = await POST(
      new NextRequest('http://localhost/api/portal/documents/commit', {
        method: 'POST',
        body: form,
      }),
    );
    const id = await abgelegt('Beleg Portal');
    expect([antwort.status, await antwort.json()]).toEqual([200, { ok: true, documentId: id }]);
    expect(m.log.error).not.toHaveBeenCalled();
  });

  it('taxone: legt den Beleg ab und bindet ihn an fibu', async () => {
    const ergebnis = await taxoneEingangAnnehmen(
      {
        tenantId: k.ich.tenantId,
        mandantId: k.ich.clientId,
        kontaktId: k.ich.contactId,
        ip: null,
        userAgent: null,
      },
      [datei('Rechnung taxone.pdf')],
    );
    expect(ergebnis).toMatchObject({ angenommen: ['Rechnung taxone.pdf'], abgewiesen: [] });
    const id = await abgelegt('Rechnung taxone.pdf');
    const bindung = { documentId: id, vonArt: 'MANDANT', createdBy: k.ich.contactId } as const;
    expect(await owner.fibuDocumentReference.count({ where: bindung })).toBe(1);
  });

  it('Tax-CMS: legt Anlage und Nachweis ab und verknüpft sie', async () => {
    const meldung = await portalAnlageAblegen(g(), datei('Meldung.pdf'), randomUUID());
    const durchfuehrung = randomUUID().replaceAll('-', '');
    const nachweis = await portalNachweisAblegen(g(), datei('Nachweis.pdf'), durchfuehrung);
    for (const [titel, verknuepfung, bezug] of [
      ['Meldung.pdf', meldung.verknuepfungId, { tcmsSubject: 'EVENT' }],
      [
        'Nachweis.pdf',
        nachweis.verknuepfungId,
        { tcmsSubject: 'EXECUTION', tcmsExecutionId: durchfuehrung },
      ],
    ] as const) {
      const documentId = await abgelegt(titel);
      expect(
        await owner.tcmsDocumentReference.findUniqueOrThrow({ where: { id: verknuepfung } }),
      ).toMatchObject({ documentId, createdBy: k.ich.contactId, ...bezug });
    }
  });

  it('trägt nach einem Fehler im Object Store nichts ein', async () => {
    m.ablegen.mockRejectedValueOnce(new Error('Object Store nicht erreichbar'));
    const titel = 'Gescheitert.pdf';
    await anwendungAbgewiesen(
      () => portalAnlageAblegen(g(), datei(titel)),
      /Object Store nicht erreichbar/,
    );
    expect(await owner.document.count({ where: { tenantId: k.ich.tenantId, title: titel } })).toBe(
      0,
    );
    expect(await owner.storageOrphan.count({ where: { tenantId: k.ich.tenantId } })).toBe(0);
    expect(m.anstoss).not.toHaveBeenCalled();
  });
});
