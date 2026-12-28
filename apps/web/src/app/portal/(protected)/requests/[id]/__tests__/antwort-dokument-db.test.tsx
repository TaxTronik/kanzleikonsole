// Fachkatalog: DOC-PORTAL-SHARING-001
//
// Dokument an einer Portalantwort, über die echte Action und die echte Seite
// gegen PostgreSQL mit der App-Rolle: Angenommen wird nur ein freigegebenes,
// nicht gelöschtes Dokument des Mandanten, und die Seite nennt den Titel nur,
// solange das so bleibt. Ersetzt sind Sitzung, Logger, Cache, Limit und n8n.
import { randomUUID } from 'node:crypto';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { PrismaClient } from '@taxtronik/db';
import { workflowDbFixture } from '@/server/workflows/__tests__/workflow-db-fixture';

const m = vi.hoisted(() => ({ session: null as unknown }));
vi.mock('server-only', () => ({}));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));
vi.mock('next/headers', () => ({ headers: async () => new Headers() }));
vi.mock('@/server/auth/portal', () => ({ portalAuth: async () => m.session }));
vi.mock('@/server/auth/portal-profiles', () => ({ findPortalProfilesForContact: vi.fn() }));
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
vi.mock('@/server/n8n/emit', () => ({ emitN8nEvent: async () => ({ ok: true }) }));
vi.mock('@/server/rate-limit', () => ({
  checkRateLimit: async () => ({ ok: true }),
  checkPortalWriteLimit: async () => ({ ok: true }),
}));
vi.mock('../response-form', () => ({ PortalResponseForm: () => null }));
vi.mock('../auto-profile-switch', () => ({ AutoProfileSwitch: () => null }));

import { underPortalLayout } from '@/__tests__/portal-layout';
import { addPortalResponseAction } from '../actions';
import PortalRequestDetailPage from '../page';

const enabled = process.env.DB_TESTS === '1';
if (!enabled && process.env.CI === 'true') {
  throw new Error('DB_TESTS=1 fehlt: in CI wird keine DB-Suite übersprungen.');
}

(enabled ? describe : describe.skip)('Dokument an einer Portalantwort (PostgreSQL)', () => {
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

  const antworte = async (documentId: string) => {
    const { id } = await owner.request.create({
      data: {
        tenantId: f.tenantId,
        clientId: f.clientId,
        title: 'Belege',
        description: 'Bitte senden',
        createdByStaff: f.staffId,
      },
    });
    const daten = new FormData();
    daten.set('requestId', id);
    daten.set('message', 'Anbei die Belege.');
    daten.set('documentId', documentId);
    return { requestId: id, ergebnis: await addPortalResponseAction(daten) };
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
