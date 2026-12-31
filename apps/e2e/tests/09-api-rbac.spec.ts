// =============================================================================
// 09-api-rbac.spec.ts
//
// Direct API authorization matrix. UI navigation tests are not enough for
// compliance software: protected API routes must fail closed without the right
// session type, and mutating staff APIs must reject cross-origin POSTs.
// =============================================================================
import { type BrowserContext, expect, test } from '@playwright/test';
import { GETRENNTE_PROZESSE, KANZLEI_URL, PORTAL_URL, portalUrl } from './helpers/adressen';
import { loginAsAdmin } from './helpers/auth';
import { loginAsMandant } from './helpers/portal-auth';

const STAFF_DOC_UUID = '00000000-0000-0000-0000-000000000001';

/** Der andere Prozess kennt den Weg nicht; der Entwicklungsserver mit beiden verlangt eine Sitzung. */
const FREMDER_PROZESS = GETRENNTE_PROZESSE ? 404 : 401;

/** Sitzung einer Adresse als Kopfzeile: So schickt sie nur ein Angreifer an die andere. */
async function sitzung(ctx: BrowserContext, adresse: string): Promise<{ cookie: string }> {
  const cookies = (await ctx.cookies(adresse)).filter(({ name }) => name.includes('_session'));
  expect(cookies, `Sitzung unter ${adresse}`).toHaveLength(1);
  return { cookie: `${cookies[0]!.name}=${cookies[0]!.value}` };
}

test.describe.serial('API RBAC matrix', () => {
  test('protected APIs reject anonymous requests', async ({ request }) => {
    const staffSearch = await request.get('/api/staff/search?q=Mustermann');
    expect(staffSearch.status()).toBe(401);

    const staffNotifications = await request.get('/api/staff/notifications/count');
    expect(staffNotifications.status()).toBe(401);

    const staffDocument = await request.get(`/api/staff/documents/${STAFF_DOC_UUID}/download`);
    expect(staffDocument.status()).toBe(401);

    const portalPreview = await request.get(
      portalUrl(`/api/portal/documents/${STAFF_DOC_UUID}/preview-url`),
    );
    expect(portalPreview.status()).toBe(401);
  });

  test('portal session cannot call staff APIs', async ({ browser }) => {
    test.setTimeout(60_000);
    const ctx = await browser.newContext();
    const page = await ctx.newPage();
    await loginAsMandant(page, ctx.request);

    for (const path of [
      '/api/staff/search?q=Mustermann',
      `/api/staff/documents/${STAFF_DOC_UUID}/preview-url`,
    ]) {
      const imPortal = await ctx.request.get(portalUrl(path));
      expect(imPortal.status(), path).toBe(FREMDER_PROZESS);
      const inDerKanzlei = await ctx.request.get(path, { headers: await sitzung(ctx, PORTAL_URL) });
      expect(inDerKanzlei.status(), path).toBe(401);
    }
    // Gegenprobe: Dieselbe Kopfzeile öffnet im Portal die eigene Seite.
    const eigene = await ctx.request.get(portalUrl('/portal/dashboard'), {
      headers: await sitzung(ctx, PORTAL_URL),
      maxRedirects: 0,
    });
    expect(eigene.status()).toBe(200);

    await ctx.close();
  });

  test('staff session cannot call portal APIs', async ({ browser }) => {
    test.setTimeout(60_000);
    const ctx = await browser.newContext();
    const page = await ctx.newPage();
    await loginAsAdmin(page);

    const path = `/api/portal/documents/${STAFF_DOC_UUID}/preview-url`;
    const inDerKanzlei = await ctx.request.get(path);
    expect(inDerKanzlei.status()).toBe(FREMDER_PROZESS);
    const imPortal = await ctx.request.get(portalUrl(path), {
      headers: await sitzung(ctx, KANZLEI_URL),
    });
    expect(imPortal.status()).toBe(401);
    const eigene = await ctx.request.get('/staff/dashboard', {
      headers: await sitzung(ctx, KANZLEI_URL),
      maxRedirects: 0,
    });
    expect(eigene.status()).toBe(200);

    await ctx.close();
  });

  test('staff document commit rejects cross-origin POST before upload semantics', async ({
    page,
  }) => {
    test.setTimeout(60_000);
    await loginAsAdmin(page);

    const res = await page.request.post('/api/staff/documents/commit', {
      headers: { Origin: 'https://evil.example' },
      multipart: {
        file: {
          name: 'csrf.pdf',
          mimeType: 'application/pdf',
          buffer: Buffer.from('%PDF-1.4\n%%EOF\n', 'utf-8'),
        },
        title: 'CSRF must fail',
        classification: 'GENERAL',
      },
    });

    expect(res.status()).toBe(403);
  });
});
