// Fachkatalog: DOC-PORTAL-SHARING-001, DOC-UPLOAD-JOURNAL-001, REQ-LIFECYCLE-001
//
// Dokument an einer Portalantwort, über die echte Action und die echte Seite
// gegen PostgreSQL mit der Portalrolle: Angenommen wird nur ein freigegebenes,
// nicht gelöschtes Dokument des Mandanten, und die Seite nennt den Titel nur,
// solange das so bleibt. Dazu den Stand der Virenprüfung und, was Seite und Übersicht nach
// einer Abweisung sagen. Ersetzt sind Sitzung, Logger, Cache, Limit und n8n.
import '@taxtronik/db/testing/portalprozess';
import { randomUUID } from 'node:crypto';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { dbSuite } from '@taxtronik/db/testing/db-suite';
import type { PrismaClient } from '@taxtronik/db';
import { workflowDbFixture } from '@/server/workflows/__tests__/workflow-db-fixture';

const m = vi.hoisted(() => ({ session: null as unknown }));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));
vi.mock('next/headers', () => ({ headers: async () => new Headers() }));
vi.mock('@/server/auth/portal', () => ({ portalAuth: async () => m.session }));
vi.mock('@/server/auth/staff', () => ({
  staffAuth: async () => null,
  fibuAuditorAuth: async () => null,
}));
vi.mock('@/server/logger', () => ({
  log: { error: vi.fn(), warn: vi.fn(), info: vi.fn(), debug: vi.fn() },
}));
vi.mock('@/server/container', async () => {
  const { EvidenceService, LocalTimestampAdapter } = await import('@taxtronik/evidence');
  return { evidenceService: new EvidenceService(new LocalTimestampAdapter()) };
});
vi.mock('@/server/n8n/portal-events', () => ({ meldePortalEreignis: async () => undefined }));
vi.mock('@/server/rate-limit', () => ({
  checkRateLimit: async () => ({ ok: true }),
  checkPortalWriteLimit: async () => ({ ok: true }),
}));
vi.mock('../response-form', () => ({ PortalResponseForm: () => null }));
vi.mock('../auto-profile-switch', () => ({ AutoProfileSwitch: () => null }));
vi.mock('@/components/scan-refresh', () => ({ ScanRefresh: () => null }));

import { underPortalLayout } from '@/__tests__/portal-layout';
import { addPortalResponseAction } from '../actions';
import PortalDashboardPage from '../../../dashboard/page';
import PortalRequestDetailPage from '../page';

dbSuite('Dokument an einer Portalantwort (PostgreSQL)', () => {
  let f!: Awaited<ReturnType<typeof workflowDbFixture>>;
  let owner!: PrismaClient;

  beforeAll(async () => {
    f = await workflowDbFixture();
    owner = f.owner;
    const kontakt = await owner.clientContact.findFirstOrThrow({ where: { clientId: f.clientId } });
    m.session = {
      user: {
        tenantId: f.tenantId,
        clientId: f.clientId,
        contactId: kontakt.id,
        fullName: kontakt.fullName,
        email: kontakt.email,
      },
    };
  });
  afterAll(async () => f?.close());

  const dokument = (title: string, stand: { sharedWithClientAt?: Date; deletedAt?: Date }) =>
    owner.document.create({
      data: {
        tenantId: f.tenantId,
        clientId: f.clientId,
        title,
        classification: 'GENERAL',
        mimeType: 'application/pdf',
        ...stand,
      },
      select: { id: true },
    });

  const antworte = async (documentId: string, wiederGeoeffnet?: string) => {
    const id = wiederGeoeffnet ?? (await anforderung());
    const daten = new FormData();
    daten.set('requestId', id);
    daten.set('message', 'Anbei die Belege.');
    daten.set('documentId', documentId);
    return { requestId: id, ergebnis: await addPortalResponseAction(daten) };
  };
  const anforderung = async () => {
    const { id } = await owner.request.create({
      data: {
        tenantId: f.tenantId,
        clientId: f.clientId,
        title: 'Belege',
        description: 'Bitte senden',
        createdByStaff: f.staffId,
      },
    });
    return id;
  };
  const seite = async (id: string) =>
    renderToStaticMarkup(
      await underPortalLayout(PortalRequestDetailPage({ params: Promise.resolve({ id }) })),
    );

  it.each([
    ['nie freigegebenes', {}],
    ['gelöschtes', { sharedWithClientAt: new Date(), deletedAt: new Date() }],
  ] as const)('lehnt ein %s Dokument ab', async (_fall, stand) => {
    const { id } = await dokument('Interner Vermerk', stand);
    const { requestId, ergebnis } = await antworte(id);
    expect(ergebnis).toEqual({ ok: false, error: 'Dokument nicht gefunden.' });
    expect(await owner.requestResponse.count({ where: { requestId } })).toBe(0);
    expect(await seite(requestId)).not.toContain('Interner Vermerk');
  });

  /** Fassung im genannten Prüfstand, wie nach einem Upload aus dem Portal. */
  const fassung = (documentId: string, scanStatus: string) =>
    owner.documentVersion.create({
      data: {
        documentId,
        versionNo: 1,
        storageBucket: 'general',
        storageKey: `tenants/${f.tenantId}/none/2026/12/${randomUUID()}.bin`,
        sha256: new Uint8Array(32),
        sizeBytes: 1n,
        createdById: f.staffId,
        scanStatus,
        scanCompletedAt: scanStatus === 'PENDING' ? null : new Date(),
      },
      select: { id: true },
    });

  it('zeigt an der Antwort den Stand der Virenprüfung', async () => {
    const { id } = await dokument('beleg.pdf', { sharedWithClientAt: new Date() });
    const version = await fassung(id, 'PENDING');
    const { requestId, ergebnis } = await antworte(id);
    expect(ergebnis).toMatchObject({ ok: true });
    expect(await seite(requestId)).toContain('Virenprüfung läuft');

    const stand = (scanStatus: string) =>
      owner.documentVersion.update({
        where: version,
        data: { scanStatus, scanCompletedAt: new Date() },
      });
    await stand('INFECTED');
    expect(await seite(requestId)).toContain('Virenprüfung nicht bestanden');
    // Der Mandant kann nicht erneut antworten; ob er es soll, entscheidet die Kanzlei.
    expect((await owner.request.findUniqueOrThrow({ where: { id: requestId } })).status).toBe(
      'RESPONDED',
    );
  });

  const SATZ =
    'Ihre Datei wurde abgewiesen und liegt nicht vor. Kanzlei Beispiel ist informiert und meldet sich bei Ihnen, falls die Datei noch einmal gebraucht wird.';
  const uebersicht = async () =>
    renderToStaticMarkup(await underPortalLayout(PortalDashboardPage()));
  /** Nur die Anforderungen des Falls sollen in der Übersicht stehen. */
  const schliesseAlle = () =>
    owner.request.updateMany({ where: { tenantId: f.tenantId }, data: { status: 'CLOSED' } });

  // Fachkatalog: REQ-LIFECYCLE-001
  it.each(['INFECTED', 'SCAN_ERROR'])(
    'nennt eine beantwortete Anforderung nicht erledigt, solange ihre letzte Datei abgewiesen ist (%s)',
    async (scanStatus) => {
      const anhang = async () => {
        const { id } = await dokument('beleg.pdf', { sharedWithClientAt: new Date() });
        return { id, version: await fassung(id, 'PENDING') };
      };
      const pruefe = (version: { id: string }, stand: string) =>
        owner.documentVersion.update({
          where: version,
          data: { scanStatus: stand, scanCompletedAt: new Date() },
        });
      await schliesseAlle();

      const erste = await anhang();
      const { requestId } = await antworte(erste.id);
      const status = (stand: 'OPEN' | 'CLOSED') =>
        owner.request.update({ where: { id: requestId }, data: { status: stand } });
      expect(await uebersicht()).toContain('Aktuell ist nichts offen');

      await pruefe(erste.version, scanStatus);
      for (const html of [await seite(requestId), await uebersicht()]) {
        expect(html).toContain(SATZ);
        expect(html).not.toMatch(/Aktuell ist nichts offen|Anforderung ist abgeschlossen/);
      }
      expect(await uebersicht()).toContain(`href="/portal/requests/${requestId}"`);

      // Wieder geöffnet zählt sie als offen; nach einer sauberen Datei ist nichts mehr zu sagen.
      await status('OPEN');
      expect(await seite(requestId)).not.toContain(SATZ);
      expect(await uebersicht()).toMatch(/1 offen/);
      const zweite = await anhang();
      expect(await antworte(zweite.id, requestId)).toMatchObject({ ergebnis: { ok: true } });
      await pruefe(zweite.version, 'CLEAN');
      expect(await seite(requestId)).toContain('Diese Anforderung ist abgeschlossen.');
      expect(await uebersicht()).toContain('Aktuell ist nichts offen');

      // Hat die Kanzlei sie geschlossen, ist die Sache auch mit abgewiesener Datei erledigt.
      await pruefe(zweite.version, scanStatus);
      expect(await uebersicht()).toContain(SATZ);
      await status('CLOSED');
      expect(await seite(requestId)).toContain('Diese Anforderung ist abgeschlossen.');
      expect(await uebersicht()).toContain('Aktuell ist nichts offen');
    },
  );

  it('nennt sie auch nicht erledigt, wenn die Datei des abgegebenen Formulars abgewiesen ist', async () => {
    await schliesseAlle();
    const { tenantId, clientId, staffId } = f;
    const { id: templateId } = await owner.formTemplate.create({
      data: { tenantId, name: `Fragebogen ${randomUUID()}`, createdByStaff: staffId },
    });
    const form = await owner.formSubmission.create({
      data: { tenantId, clientId, templateId, name: 'Fragebogen', createdByStaff: staffId },
    });
    const requestId = await anforderung();
    const { id } = await dokument('beleg.pdf', { sharedWithClientAt: new Date() });
    await owner.document.update({
      where: { id },
      data: { formSubmissionId: form.id, formFieldKey: 'beleg' },
    });
    const version = await fassung(id, 'PENDING');
    await owner.formSubmission.update({
      where: { id: form.id },
      data: {
        requestId,
        status: 'SUBMITTED',
        submittedAt: new Date(),
        answers: { beleg: { documentId: id, fileName: 'beleg.pdf' } },
      },
    });
    const status = (stand: 'OPEN' | 'RESPONDED') =>
      owner.request.update({
        where: { id: requestId },
        data: { status: stand, formSubmissionId: form.id },
      });
    await status('RESPONDED');
    expect(await uebersicht()).toContain('Aktuell ist nichts offen');

    await owner.documentVersion.update({
      where: version,
      data: { scanStatus: 'INFECTED', scanCompletedAt: new Date() },
    });
    for (const html of [await seite(requestId), await uebersicht()]) {
      expect(html).toContain(SATZ);
      expect(html).not.toMatch(/Aktuell ist nichts offen|Anforderung ist abgeschlossen/);
    }

    // Wieder geöffnet antwortet der Mandant mit einer Nachricht; das Formular bleibt abgegeben.
    await status('OPEN');
    const daten = new FormData();
    daten.set('requestId', requestId);
    daten.set('message', 'Die Angaben stehen jetzt hier.');
    expect(await addPortalResponseAction(daten)).toMatchObject({ ok: true });
    expect(await seite(requestId)).toContain('Diese Anforderung ist abgeschlossen.');
    expect(await uebersicht()).toContain('Aktuell ist nichts offen');
  });

  it('nennt nach bestandener Prüfung nur das Dokument', async () => {
    const { id } = await dokument('beleg.pdf', { sharedWithClientAt: new Date() });
    await fassung(id, 'CLEAN');
    const { requestId } = await antworte(id);
    expect(await seite(requestId)).not.toContain('Virenprüfung');
  });

  it.each(['INFECTED', 'SCAN_ERROR'])('nimmt eine abgewiesene Datei nicht an (%s)', async (s) => {
    const { id } = await dokument('beleg.pdf', { sharedWithClientAt: new Date() });
    await fassung(id, s);
    const { requestId, ergebnis } = await antworte(id);
    expect(ergebnis).toEqual({
      ok: false,
      error: 'Die Datei hat die Virenprüfung nicht bestanden. Bitte hängen Sie eine andere an.',
    });
    expect((await owner.request.findUniqueOrThrow({ where: { id: requestId } })).status).toBe(
      'OPEN',
    );
  });

  it('nimmt das freigegebene Dokument an und nennt es nur, solange es freigegeben ist', async () => {
    const titel = `Belege ${randomUUID()}`;
    const { id } = await dokument(titel, { sharedWithClientAt: new Date() });
    const { requestId, ergebnis } = await antworte(id);
    expect(ergebnis).toMatchObject({ ok: true });
    expect(await seite(requestId)).toContain(`Beigefügtes Dokument: ${titel}`);

    await owner.document.update({ where: { id }, data: { sharedWithClientAt: null } });
    const danach = await seite(requestId);
    expect(danach).not.toContain(titel);
    expect(danach).toContain('Beigefügtes Dokument: nicht mehr freigegeben');
  });
});
