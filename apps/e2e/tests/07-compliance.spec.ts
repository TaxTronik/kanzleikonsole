// =============================================================================
// 07-compliance.spec.ts — COMPLIANCE-E2E: GoBD, GwG, DSGVO, Audit, Tenant-Isolation
//
// Testet alle Compliance-relevanten Operationen:
//   GoBD §147 AO (Dokumenten-Compliance), GwG §10-12, DSGVO,
//   Audit-Trail (GoBD), Tenant-Isolation (§203 StGB),
//   Session-Security, Rechnungs-Compliance (XRechnung), Magic-Link-Security,
//   Input-Validation, File-Upload-Security, RBAC, Backup/Restore.
//
// Jeder describe.serial-Block teilt eine Login-Session via storageState.
// =============================================================================
import {
  test,
  expect,
  type APIRequestContext,
  type Browser,
  type Locator,
  type Page,
  type Response,
} from '@playwright/test';
import { createEicarBuffer } from './helpers/eicar';
import { portalUrl } from './helpers/adressen';
import { ADMIN_EMAIL, loginAsAdmin } from './helpers/auth';
import { chooseClient } from './helpers/client-combobox';
import { expectServerActionResponse, gotoReady } from './helpers/page-ready';
import {
  clearMailhogMessages,
  expectPortalDashboardReady,
  loginAsMandant,
  openPortalLogin,
  PORTAL_EMAIL,
  resetMagicLinkLimits,
} from './helpers/portal-auth';
import { flushRedisDb } from './helpers/redis';
import {
  anyVisible,
  becomesVisible,
  firstVisibleCandidate,
  PAGE_READY_TIMEOUT,
} from './helpers/visibility';
import { psql } from './helpers/postgres';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const AUTH_DIR = path.join(os.tmpdir(), 'taxtronik-e2e-auth');

/** ACCESS-CLIENT-MODE-001: Detailseite und Layout können die Freigabe verweigern. */
async function expectClientPageDenied(page: Page, id: string) {
  const res = await page.goto(`/staff/clients/${id}`);
  expect([200, 403, 404]).toContain(res?.status());
  const denied = page.getByText(/^Kein Zugriff auf diesen Mandanten/);
  const missing = page.getByRole('heading', { name: 'Seite nicht gefunden' });
  await expect(denied.or(missing)).toBeVisible();
  if (await denied.isVisible()) {
    await expect(page).toHaveURL(/\/staff\/clients\?denied=1$/);
  }
}
const STAFF_AUTH = path.join(AUTH_DIR, 'staff.json');
const MANDANT_AUTH = path.join(AUTH_DIR, 'mandant.json');

/** Neue Seite mit der Sitzung, die der Login-Test am Anfang dieser Datei ablegt. */
async function openStaffPage(browser: Browser): Promise<Page> {
  expect(fs.existsSync(STAFF_AUTH), 'Staff-Sitzung fehlt: Login-Test dieser Datei prüfen').toBe(
    true,
  );
  const ctx = await browser.newContext({ storageState: STAFF_AUTH });
  return ctx.newPage();
}

let complianceDocumentTitle = '';
let complianceDocumentId = '';
let securityDocumentId = '';

// Origin für CSRF-Header: aus ENV (CI-konfigurierbar) oder Dev-Default.
// NICHT aus page.url() — das ist about:blank vor der ersten Navigation
// und würde Origin: "null" setzen → CSRF-Check schlägt fehl → 403.
const BASE_ORIGIN = process.env['E2E_BASE_URL'] ?? 'http://localhost:3000';

function createMinimalPdf(): Buffer {
  const pdf = [
    '%PDF-1.4',
    '1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj',
    '2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj',
    '3 0 obj<</Type/Page/MediaBox[0 0 612 792]/Parent 2 0 R>>endobj',
    'xref',
    '0 4',
    '0000000000 65535 f ',
    '0000000009 00000 n ',
    '0000000058 00000 n ',
    '0000000115 00000 n ',
    'trailer<</Size 4/Root 1 0 R>>',
    'startxref',
    '190',
    '%%EOF',
  ].join('\n');
  return Buffer.from(pdf, 'utf-8');
}

// Letzter Breadcrumb der Mandantentyp-Ebene (DOCUMENT_SCOPE_LABELS der Web-App).
const DOCUMENT_KIND_LABELS = {
  JURPERS: 'Juristische Personen',
  NATPERS: 'Natürliche Personen',
  PERSGES: 'Personengesellschaften',
} as const;

async function openMustermannDocuments(page: Page): Promise<string> {
  for (const type of ['JURPERS', 'NATPERS', 'PERSGES'] as const) {
    await page.goto(`/staff/documents?type=${type}`);
    await page.waitForLoadState('domcontentloaded');
    // Die Seite streamt nach dem Skelett. Der Breadcrumb kommt im selben
    // Server-Render wie die Mandantenliste; erst danach ist die Verzweigung
    // (Mustermann in diesem Typ oder nicht) entscheidbar.
    await expect(
      anyVisible(page.locator('main').getByText(DOCUMENT_KIND_LABELS[type], { exact: true })),
      `Dokumentenebene ${type} muss geladen werden`,
    ).toBeVisible({ timeout: PAGE_READY_TIMEOUT });
    const link = page.getByRole('link', { name: /Mustermann/ }).first();
    if (await link.isVisible()) {
      await link.click();
      await expect(page).toHaveURL(/\/staff\/documents\?type=.*client=/, { timeout: 10_000 });
      return page.url();
    }
  }
  const text = await page
    .locator('main')
    .innerText()
    .catch(() => '');
  throw new Error(
    `Mustermann-Dokumenten-Scope nicht gefunden. Sichtbarer Inhalt: ${text.slice(0, 500)}`,
  );
}

// =============================================================================
// FIX 3: Direkter DB-Zugriff für echte Tenant-Isolation.
// =============================================================================

function psqlAvailable(): boolean {
  try {
    psql('SELECT 1');
    return true;
  } catch {
    return false;
  }
}

async function readAuditActionsFiltered(page: Page, action: string): Promise<string[]> {
  const qs = new URLSearchParams({ action });
  await page.goto(`/staff/admin/audit?${qs.toString()}`);
  await page.waitForLoadState('domcontentloaded');
  if (page.url().includes('/staff/dashboard') || page.url().includes('/staff/login')) {
    throw new Error('Admin cannot access audit log page — RBAC or session issue');
  }
  await expect(page.getByRole('heading', { name: /Audit-Log/i })).toBeVisible({ timeout: 10_000 });
  await expect(
    page
      .locator('table tbody tr')
      .or(page.getByText(/Keine Einträge|Keine Eintraege/i))
      .first(),
    `Audit-Filter fuer ${action} muss Tabelle oder Leerzustand rendern`,
  ).toBeVisible({ timeout: 10_000 });
  const texts = await page
    .locator('table tbody tr td:nth-child(4)')
    .allInnerTexts()
    .catch(() => [] as string[]);
  return texts.map((t) => t.trim()).filter(Boolean);
}

// =============================================================================
// SECTION 1: Dokumenten-Compliance (GoBD §147 AO)
// =============================================================================
test.describe.serial('GoBD §147 AO — Dokumenten-Compliance', () => {
  test.beforeAll(() => {
    fs.mkdirSync(AUTH_DIR, { recursive: true });
    try {
      fs.unlinkSync(STAFF_AUTH);
    } catch {
      /* best-effort cleanup */
    }
  });

  test('Login as admin', async ({ browser }) => {
    test.setTimeout(60_000);
    const ctx = await browser.newContext();
    const page = await ctx.newPage();
    await loginAsAdmin(page);
    await expect(page).toHaveURL(/\/staff\/dashboard/, { timeout: 15_000 });
    await ctx.storageState({ path: STAFF_AUTH });
    await ctx.close();
  });

  test('1.1 Upload a PDF document', async ({ browser }) => {
    test.setTimeout(60_000);
    if (!fs.existsSync(STAFF_AUTH)) {
      throw new Error(
        'Staff-Login fehlgeschlagen — StorageState nicht vorhanden. Login-Test im selben serial-Block prüfen.',
      );
    }
    const ctx = await browser.newContext({ storageState: STAFF_AUTH });
    const page = await ctx.newPage();

    const scopedDocumentsUrl = await openMustermannDocuments(page);
    expect(page.url()).not.toContain('/staff/login');

    // Die Scope-Ebene streamt nach dem Mandantenklick nach: erst auf einen der
    // Upload-Auslöser warten, dann in dieser Reihenfolge wählen.
    const uploadTrigger = await firstVisibleCandidate([
      page.getByRole('button', { name: /Hochladen/i }).first(),
      page.getByRole('button', { name: /Upload/i }).first(),
      page.getByRole('link', { name: /Hochladen|Dokument.*hochladen|Upload/i }).first(),
    ]);
    if (!uploadTrigger) {
      const allButtons = await page
        .locator('button, a[role="button"]')
        .allInnerTexts()
        .catch(() => [] as string[]);
      throw new Error(
        `Upload button not found on /staff/documents. Available buttons: ${allButtons.join(', ') || '(none)'}`,
      );
    }
    await uploadTrigger.click();

    complianceDocumentTitle = `E2E Compliance Test Dokument ${Date.now()}`;
    const typeSelect = page.locator('#upload-type');
    await expect(typeSelect, 'Upload-Dialog muss die fachliche Dokumentart abfragen').toBeVisible();
    const gobdInvoiceOption = typeSelect.getByRole('option', { name: /^GoBD Rechnung\b/ });
    await expect(
      gobdInvoiceOption,
      'GoBD Rechnung muss als unveränderbarer Kerntyp verfügbar sein',
    ).toBeAttached();
    const gobdInvoiceTypeId = await gobdInvoiceOption.getAttribute('value');
    expect(gobdInvoiceTypeId, 'GoBD Rechnung muss eine Dokumenttyp-ID besitzen').toMatch(
      /^[a-f0-9-]{36}$/i,
    );
    await typeSelect.selectOption(gobdInvoiceTypeId!);
    await expect(
      typeSelect,
      'Der Compliance-Upload muss explizit als GoBD Rechnung klassifiziert sein',
    ).toHaveValue(gobdInvoiceTypeId!);
    await expect(page.getByText(/GoBD · 8 Jahre COMPLIANCE-Lock/i)).toBeVisible({
      timeout: 3000,
    });

    const fileInput = page.locator('#upload-file, input[type="file"]').first();
    await expect(fileInput, 'Upload-Dialog muss ein Datei-Feld enthalten').toBeVisible({
      timeout: 4000,
    });
    await fileInput.setInputFiles({
      name: `e2e-compliance-${Date.now()}.pdf`,
      mimeType: 'application/pdf',
      buffer: createMinimalPdf(),
    });

    const titleInput = page.locator('#upload-title, input[name="title"]');
    await expect(titleInput, 'Upload-Dialog muss ein Titel-Feld enthalten').toBeVisible();
    await titleInput.fill(complianceDocumentTitle);

    const submitBtn = page.locator('button[type="submit"]').filter({ hasText: /Hochladen/ });
    await expect(submitBtn, 'Upload-Dialog muss einen Submit-Button enthalten').toBeVisible({
      timeout: 3000,
    });
    const commitResponse = page.waitForResponse(
      (res) =>
        res.url().includes('/api/staff/documents/commit') && res.request().method() === 'POST',
      { timeout: 30_000 },
    );
    await submitBtn.click();
    const uploadRes = await commitResponse;
    const uploadBody = await uploadRes.json().catch(() => ({}));
    expect(
      uploadRes.status(),
      `Dokumenten-Commit muss erfolgreich sein: ${JSON.stringify(uploadBody)}`,
    ).toBe(200);
    complianceDocumentId = String(uploadBody.documentId ?? '');
    expect(complianceDocumentId, 'Commit-Response muss die Dokument-ID enthalten').toBeTruthy();

    // FIX 2: Statt body-visible — der Upload MUSS das Dokument in der Liste
    // erzeugen. Sonst ist der Upload-Vorgang (GoBD §147 AO) fehlgeschlagen.
    await page.goto(scopedDocumentsUrl);
    await page.waitForLoadState('domcontentloaded');
    await expect(
      page.getByText(complianceDocumentTitle).first(),
      'Hochgeladenes Dokument muss nach Upload in der Dokumentenliste stehen',
    ).toBeVisible({ timeout: 8000 });
    await ctx.close();
  });

  test('1.2 Verify uploaded document appears in list', async ({ browser }) => {
    if (!fs.existsSync(STAFF_AUTH)) {
      throw new Error(
        'Staff-Login fehlgeschlagen — StorageState nicht vorhanden. Login-Test im selben serial-Block prüfen.',
      );
    }
    const ctx = await browser.newContext({ storageState: STAFF_AUTH });
    const page = await ctx.newPage();

    await openMustermannDocuments(page);
    await page.waitForLoadState('domcontentloaded');
    await expect(page).not.toHaveURL(/\/staff\/login/);

    // Konkreten Titel aus Test 1.1 auf der Seite wiederfinden.
    // Falls der Upload in 1.1 fehlgeschlagen ist, ist das hier rot.
    const uploaded = page.getByText(complianceDocumentTitle);
    await expect(uploaded.first()).toBeVisible({ timeout: 5000 });

    await ctx.close();
  });

  test('1.3 Soft-delete a document and verify it is hidden but recoverable', async ({
    browser,
  }) => {
    if (!fs.existsSync(STAFF_AUTH)) {
      throw new Error(
        'Staff-Login fehlgeschlagen — StorageState nicht vorhanden. Login-Test im selben serial-Block prüfen.',
      );
    }
    const ctx = await browser.newContext({ storageState: STAFF_AUTH });
    const page = await ctx.newPage();

    const scopedDocumentsUrl = await openMustermannDocuments(page);
    await page.waitForLoadState('domcontentloaded');
    await expect(page).not.toHaveURL(/\/staff\/login/);

    const documentRow = page.locator(`[data-document-id="${complianceDocumentId}"]`);
    await expect(
      documentRow,
      'Das gerade hochgeladene Dokument muss vor dem Soft-Delete eindeutig sichtbar sein',
    ).toBeVisible({ timeout: 8000 });
    await documentRow.hover();

    const trashBtn = documentRow.getByTitle('Löschen', { exact: true });
    await expect(trashBtn, 'Das konkrete Dokument muss eine Löschaktion anbieten').toBeVisible({
      timeout: 5000,
    });
    await trashBtn.click();

    const dialog = page.getByRole('dialog', { name: /Dokument.*löschen/i });
    await expect(dialog, 'Soft-Delete muss einen bestaetigenden Dialog anzeigen').toBeVisible({
      timeout: 5000,
    });
    await dialog.getByRole('button', { name: /Löschen/i }).click();
    await expect(
      documentRow,
      'Soft-geloeschtes Dokument darf in der aktiven Liste nicht mehr sichtbar sein',
    ).toBeHidden({ timeout: 10_000 });

    const deletedUrl = new URL(scopedDocumentsUrl);
    deletedUrl.searchParams.set('deleted', '1');
    await page.goto(deletedUrl.toString());
    await expect(page).not.toHaveURL(/\/staff\/login/);

    const deletedRow = page.locator(`[data-document-id="${complianceDocumentId}"]`);
    await expect(
      deletedRow,
      'Genau das soft-geloeschte Dokument muss im Papierkorb wiederauffindbar sein',
    ).toBeVisible({ timeout: 8000 });
    await deletedRow.hover();
    const restoreBtn = deletedRow.getByTitle('Wiederherstellen', { exact: true });
    await expect(
      restoreBtn,
      'Das soft-geloeschte Dokument muss wiederherstellbar sein',
    ).toBeVisible({ timeout: 5000 });
    await restoreBtn.click();
    await expect(
      deletedRow,
      'Das wiederhergestellte Dokument muss aus dem Papierkorb verschwinden',
    ).toBeHidden({ timeout: 10_000 });

    await page.goto(scopedDocumentsUrl);
    await expect(
      page.locator(`[data-document-id="${complianceDocumentId}"]`),
      'Das wiederhergestellte Dokument muss erneut in der aktiven Liste stehen',
    ).toBeVisible({ timeout: 8000 });
    await ctx.close();
  });

  test('1.4 Object-Lock metadata validation (retention date)', async ({ browser }) => {
    if (!fs.existsSync(STAFF_AUTH)) {
      throw new Error(
        'Staff-Login fehlgeschlagen — StorageState nicht vorhanden. Login-Test im selben serial-Block prüfen.',
      );
    }
    const ctx = await browser.newContext({ storageState: STAFF_AUTH });
    const page = await ctx.newPage();

    expect(
      complianceDocumentId,
      'Kein Dokument fuer Object-Lock-Check — Test 1.1 muss die ID gesetzt haben',
    ).toBeTruthy();
    await page.goto(`/staff/documents/${complianceDocumentId}`);
    await page.waitForLoadState('domcontentloaded');
    await expect(page).toHaveURL(/\/staff\/documents\/[a-f0-9-]+/);
    const retentionText = page.getByText(/Aufbewahrung bis \d{1,2}\.\d{1,2}\.\d{4}/i);
    await expect(
      retentionText.first(),
      'GoBD-Dokument muss ein sichtbares Aufbewahrungsdatum ausweisen',
    ).toBeVisible({ timeout: 8000 });
    const shaText = page.getByText(/SHA-256/);
    await expect(shaText).toBeVisible({ timeout: 5000 });

    await ctx.close();
  });

  test('1.5 Upload ohne classification/documentTypeId wird mit 400 abgelehnt', async ({
    browser,
  }) => {
    if (!fs.existsSync(STAFF_AUTH)) {
      throw new Error(
        'Staff-Login fehlgeschlagen — StorageState nicht vorhanden. Login-Test im selben serial-Block prüfen.',
      );
    }
    const ctx = await browser.newContext({ storageState: STAFF_AUTH });
    const page = await ctx.newPage();

    // Commit-Endpoint: multipart mit Datei, aber OHNE classification und
    // documentTypeId → Zod-.refine() schlägt fehl → 400.
    const res = await page.request.post('/api/staff/documents/commit', {
      headers: { Origin: BASE_ORIGIN },
      multipart: {
        file: {
          name: 'no-type.pdf',
          mimeType: 'application/pdf',
          buffer: createMinimalPdf(),
        },
        title: 'Upload ohne Typ',
      },
    });

    expect(res.status()).toBe(400);
    const body = await res.json().catch(() => ({}));
    expect(body.error ?? '').toMatch(/validation|classification|documentTypeId/i);

    await ctx.close();
  });

  test('1.6 Upload new version of existing document', async ({ browser }) => {
    if (!fs.existsSync(STAFF_AUTH)) {
      throw new Error(
        'Staff-Login fehlgeschlagen — StorageState nicht vorhanden. Login-Test im selben serial-Block prüfen.',
      );
    }
    const ctx = await browser.newContext({ storageState: STAFF_AUTH });
    const page = await ctx.newPage();

    expect(
      complianceDocumentId,
      'Kein Dokument fuer Version-Upload — Test 1.1 muss die ID gesetzt haben',
    ).toBeTruthy();
    await page.goto(`/staff/documents/${complianceDocumentId}`);
    await page.waitForLoadState('domcontentloaded');
    expect(page.url()).not.toContain('/staff/login');

    const versionsList = page
      .getByRole('heading', { name: 'Versionen', exact: true })
      .locator('xpath=following::ul[1]');
    await expect(versionsList, 'Versionshistorie muss sichtbar sein').toBeVisible({
      timeout: 5000,
    });
    const versionRows = versionsList.locator('li');
    const versionsBefore = await versionRows.count();
    expect(versionsBefore, 'Ausgangsdokument muss mindestens eine Version haben').toBeGreaterThan(
      0,
    );

    const versionFile = page.locator('#version-file');
    await expect(
      versionFile,
      'Formular für eine neue Dokumentversion muss sichtbar sein',
    ).toBeVisible({ timeout: 8000 });
    await versionFile.setInputFiles({
      name: 'updated-e2e-compliance.pdf',
      mimeType: 'application/pdf',
      buffer: createMinimalPdf(),
    });

    const submitBtn = page.getByRole('button', { name: /Neue Version hochladen/i });
    await expect(submitBtn).toBeEnabled({ timeout: 5000 });
    const commitResponse = page.waitForResponse(
      (res) =>
        res.url().includes(`/api/staff/documents/${complianceDocumentId}/new-version/commit`) &&
        res.request().method() === 'POST',
      { timeout: 30_000 },
    );
    await submitBtn.click();
    const versionResponse = await commitResponse;
    const versionBody = (await versionResponse.json().catch(() => null)) as {
      versionNo?: unknown;
      error?: unknown;
    } | null;
    expect(
      versionResponse.status(),
      `Neuversion-Commit muss erfolgreich sein: ${JSON.stringify(versionBody)}`,
    ).toBe(200);
    expect(versionBody?.versionNo, 'API muss die neue fortlaufende Versionsnummer liefern').toBe(
      versionsBefore + 1,
    );

    await expect(
      versionRows,
      'Nach dem Upload muss die Versionshistorie exakt um einen Eintrag wachsen',
    ).toHaveCount(versionsBefore + 1, { timeout: 15_000 });
    await expect(versionRows.first()).toContainText(`v${versionsBefore + 1}`);
    await ctx.close();
  });

  test('1.7 Content-Length-Präfix-Check: >25MiB+1MiB wird mit 413 abgelehnt', async ({
    browser,
  }) => {
    if (!fs.existsSync(STAFF_AUTH)) {
      throw new Error(
        'Staff-Login fehlgeschlagen — StorageState nicht vorhanden. Login-Test im selben serial-Block prüfen.',
      );
    }
    const ctx = await browser.newContext({ storageState: STAFF_AUTH });
    const page = await ctx.newPage();

    // Der Commit-Endpoint prüft deklarierte Content-Length VOR dem Puffern.
    // MAX_UPLOAD_BYTES = 25 * 1024 * 1024. Mit +1 MiB Marge greift der Präfix-Check.
    // Wir schicken einen winzigen Body, lügen aber beim Content-Length-Header.
    // Der Server lehnt VOR dem Lesen ab → 413 (DoS-Schutz).
    const fakeLargeLen = String(25 * 1024 * 1024 + 2 * 1024 * 1024);
    const res = await page.request.post('/api/staff/documents/commit', {
      headers: {
        Origin: BASE_ORIGIN,
        'Content-Length': fakeLargeLen,
        'Content-Type': 'multipart/form-data; boundary=fake',
      },
      data: 'x',
    });

    // 413 ist der erwartete Präfix-Check. 400 ist auch akzeptabel
    // (multipart parse fail), aber NIEMALS 200.
    expect(res.status()).not.toBe(200);
    expect([400, 413]).toContain(res.status());

    await ctx.close();
  });
});

// =============================================================================
// SECTION 2: GwG-Compliance (§10-12 GwG)
// =============================================================================
test.describe.serial('GwG §10-12 — Geldwäschegesetz-Compliance', () => {
  test('2.1 GwG retention page loads', async ({ browser }) => {
    if (!fs.existsSync(STAFF_AUTH)) {
      throw new Error(
        'Staff-Login fehlgeschlagen — StorageState nicht vorhanden. Login-Test im selben serial-Block prüfen.',
      );
    }
    const ctx = await browser.newContext({ storageState: STAFF_AUTH });
    const page = await ctx.newPage();

    await gotoReady(page, '/staff/admin/gwg-retention');

    // Die TaxTronik-GwG-Retention-Funktion muss für Administratoren erreichbar
    // sein; § 8 GwG gibt die Aufbewahrung vor, nicht die konkrete UI.
    // Eine Umleitung auf Dashboard/Login ist ein RBAC-/Session-Fehler → FAIL.
    if (page.url().includes('/staff/dashboard') || page.url().includes('/staff/login')) {
      await ctx.close();
      throw new Error('Admin cannot access GwG retention page — RBAC or session issue');
    }

    // Überschrift oder GwG-Inhalt muss erscheinen (wartet auf den gestreamten Inhalt).
    const heading = page.getByRole('heading', { name: /GwG-Pflichtlöschung/i });
    await expect(
      anyVisible(heading, page.getByText(/GwG|Belege|löschreif/i)),
      'GwG retention page loaded but rendered no GwG content — page broken',
    ).toBeVisible({ timeout: PAGE_READY_TIMEOUT });

    // FIX 4: Die Aufbewahrungsfrist MUSS „5 Jahre" (GwG § 8 Abs. 4) lauten —
    // nicht irgendein GwG-Text. Eine abweichende Frist wäre ein Compliance-Bug.
    const retentionYearText = page.getByText(/5\s?Jahre/);
    await expect(
      retentionYearText.first(),
      'GwG retention period must be "5 Jahre" (§ 8 Abs. 4 GwG)',
    ).toBeVisible({ timeout: 5000 });

    await ctx.close();
  });

  test('2.2 Client detail shows GwG status badge', async ({ browser }) => {
    if (!fs.existsSync(STAFF_AUTH)) {
      throw new Error(
        'Staff-Login fehlgeschlagen — StorageState nicht vorhanden. Login-Test im selben serial-Block prüfen.',
      );
    }
    const ctx = await browser.newContext({ storageState: STAFF_AUTH });
    const page = await ctx.newPage();

    await page.goto('/staff/clients');
    await page.waitForLoadState('domcontentloaded');
    await expect(page).not.toHaveURL(/\/staff\/login/);

    const clientLink = page.getByRole('link', { name: /Mustermann/ }).first();
    await expect(clientLink).toBeVisible({ timeout: 8000 });
    await clientLink.click();
    await expect(page).toHaveURL(/\/staff\/clients\//);

    // Der Cockpit-Kopf rendert neben dem Mandantennamen immer den Status
    // („Aktiv" oder „GwG ausstehend"); er streamt nach dem Skelett.
    await expect(page.getByRole('heading', { level: 1, name: /Mustermann/ })).toBeVisible({
      timeout: PAGE_READY_TIMEOUT,
    });
    const statusBadge = page.locator('.badge-green, .badge-yellow').first();
    await expect(
      statusBadge,
      'Mandanten-Detail muss den GwG-Status als Badge zeigen',
    ).toBeVisible();
    await expect(statusBadge).toHaveText(/Aktiv|GwG|ausstehend|Verifiziert/i);

    await ctx.close();
  });

  test('2.3 GwG-Onboarding public page loads', async ({ page }) => {
    await page.goto(portalUrl('/gwg-onboarding'));
    // FIX 2: Kein body-visible — die öffentliche GwG-Onboarding-Seite muss
    // GwG-relevanten Inhalt (Identifizierung/Geldwäsche) rendern.
    const gwgContent = page.getByText(/GwG|Geldwäsche|Identifizierung|identifizieren/i);
    await expect(gwgContent.first()).toBeVisible({ timeout: 5000 });
  });

  test('2.4 GwG verification workflow states are visible', async ({ browser }) => {
    if (!fs.existsSync(STAFF_AUTH)) {
      throw new Error(
        'Staff-Login fehlgeschlagen — StorageState nicht vorhanden. Login-Test im selben serial-Block prüfen.',
      );
    }
    const ctx = await browser.newContext({ storageState: STAFF_AUTH });
    const page = await ctx.newPage();

    await gotoReady(page, '/staff/admin');

    // FIX 1: Admin-Seite — Umleitung ist ein Fehler, kein Skip.
    if (page.url().includes('/staff/dashboard') || page.url().includes('/staff/login')) {
      await ctx.close();
      throw new Error('Admin cannot access admin dashboard — RBAC or session issue');
    }

    // Die Admin-Übersicht verlinkt die GwG-Pflichtlöschung immer (Schnellzugriffe).
    await expect(page.getByRole('heading', { level: 1, name: 'Administration' })).toBeVisible({
      timeout: PAGE_READY_TIMEOUT,
    });
    await expect(anyVisible(page.getByText(/GwG|Geldwäsche/i))).toBeVisible();

    await ctx.close();
  });
});

// =============================================================================
// SECTION 3: DSGVO-Compliance
// =============================================================================
test.describe.serial('DSGVO — Datenschutz-Grundverordnung', () => {
  test('3.1 DSGVO requests page loads', async ({ browser }) => {
    if (!fs.existsSync(STAFF_AUTH)) {
      throw new Error(
        'Staff-Login fehlgeschlagen — StorageState nicht vorhanden. Login-Test im selben serial-Block prüfen.',
      );
    }
    const ctx = await browser.newContext({ storageState: STAFF_AUTH });
    const page = await ctx.newPage();

    await gotoReady(page, '/staff/admin/dsgvo');

    // FIX 1: DSGVO-Admin-Seite — Umleitung = RBAC/Session-Fehler → FAIL.
    if (page.url().includes('/staff/dashboard') || page.url().includes('/staff/login')) {
      await ctx.close();
      throw new Error('Admin cannot access DSGVO requests page — RBAC or session issue');
    }

    // Erst auf Überschrift oder DSGVO-Inhalt warten (gestreamte Seite), dann verzweigen.
    const heading = page.getByRole('heading', { name: /DSGVO-Anfragen/i });
    await expect(
      anyVisible(heading, page.getByText(/DSGVO|Auskunft|Löschung|Art\./i)),
      'DSGVO requests page loaded but rendered no DSGVO content — page broken',
    ).toBeVisible({ timeout: PAGE_READY_TIMEOUT });
    if (!(await heading.isVisible().catch(() => false))) {
      await expect(page.getByText(/DSGVO|Auskunft/i).first()).toBeVisible();
    } else {
      await expect(heading).toBeVisible();
    }

    await ctx.close();
  });

  test('3.2 Client anonymization UI exists', async ({ browser }) => {
    if (!fs.existsSync(STAFF_AUTH)) {
      throw new Error(
        'Staff-Login fehlgeschlagen — StorageState nicht vorhanden. Login-Test im selben serial-Block prüfen.',
      );
    }
    const ctx = await browser.newContext({ storageState: STAFF_AUTH });
    const page = await ctx.newPage();

    await gotoReady(page, '/staff/admin/dsgvo-retention');

    // Die konfigurierte TaxTronik-Anonymisierungsfunktion muss für
    // Administratoren erreichbar sein; Art. 17 DSGVO schreibt keine konkrete UI vor.
    if (page.url().includes('/staff/dashboard') || page.url().includes('/staff/login')) {
      await ctx.close();
      throw new Error('Admin cannot access DSGVO retention page — RBAC or session issue');
    }

    // Erst auf Überschrift oder Anonymisierungsinhalt warten (gestreamte Seite),
    // dann verzweigen.
    const heading = page.getByRole('heading', { name: /Anonymisierung/i });
    await expect(
      anyVisible(heading, page.getByText(/anonymisierungsrei|Anonymisierung|Mandant/i)),
      'DSGVO retention page loaded but no anonymization content rendered',
    ).toBeVisible({ timeout: PAGE_READY_TIMEOUT });
    if (!(await heading.isVisible().catch(() => false))) {
      await expect(page.getByText(/anonymisierungsrei|Anonymisierung/i).first()).toBeVisible();
    } else {
      await expect(heading).toBeVisible();
      // Die Seite nennt Rechtsgrundlage (Art. 17, Art. 5) und Unwiderruflichkeit
      // im Kopftext unter der Überschrift.
      await expect(
        anyVisible(page.getByText(/unwiderruflich|Art\. 17|Art\. 5/i)),
        'Anonymisierungsseite muss Rechtsgrundlage bzw. Unwiderruflichkeit nennen',
      ).toBeVisible();
    }

    await ctx.close();
  });

  test('3.3 Consent/DSGVO settings in admin sidebar', async ({ browser }) => {
    if (!fs.existsSync(STAFF_AUTH)) {
      throw new Error(
        'Staff-Login fehlgeschlagen — StorageState nicht vorhanden. Login-Test im selben serial-Block prüfen.',
      );
    }
    const ctx = await browser.newContext({ storageState: STAFF_AUTH });
    const page = await ctx.newPage();

    await gotoReady(page, '/staff/admin');

    // FIX 1: Admin-Seite — Umleitung = Fehler.
    if (page.url().includes('/staff/dashboard') || page.url().includes('/staff/login')) {
      await ctx.close();
      throw new Error('Admin cannot access admin page — RBAC or session issue');
    }

    const dsgvoLink = page
      .locator('aside.app-sidebar')
      .getByRole('link', { name: 'Datenschutz', exact: true });
    await expect(dsgvoLink).toBeVisible();
    await expect(dsgvoLink).toHaveAttribute('href', '/staff/admin/privacy');

    // Die DSGVO-Karte der Admin-Übersicht wird immer gerendert (gestreamter Inhalt).
    const dsgvoCard = page.getByText(/Offene DSGVO-Anfragen/);
    await expect(dsgvoCard, 'Admin-Übersicht muss die DSGVO-Karte zeigen').toBeVisible({
      timeout: PAGE_READY_TIMEOUT,
    });

    await ctx.close();
  });
});

// =============================================================================
// SECTION 4: Audit Trail (GoBD)
// =============================================================================
test.describe.serial('Audit Trail — GoBD-Revisionssicherheit', () => {
  test('4.1 Audit log page loads', async ({ browser }) => {
    if (!fs.existsSync(STAFF_AUTH)) {
      throw new Error(
        'Staff-Login fehlgeschlagen — StorageState nicht vorhanden. Login-Test im selben serial-Block prüfen.',
      );
    }
    const ctx = await browser.newContext({ storageState: STAFF_AUTH });
    const page = await ctx.newPage();

    await gotoReady(page, '/staff/admin/audit');

    // Das Audit-Log ist ein TaxTronik-Kontrollmechanismus zur Unterstützung der
    // GoBD-Nachvollziehbarkeit; der Admin-Zugriff ist eine Produktinvariante.
    if (page.url().includes('/staff/dashboard') || page.url().includes('/staff/login')) {
      await ctx.close();
      throw new Error('Admin cannot access audit log page — RBAC or session issue');
    }

    // Überschrift oder Audit-Inhalt muss erscheinen (wartet auf den gestreamten Inhalt).
    const heading = page.getByRole('heading', { name: /Audit-Log/i });
    await expect(
      anyVisible(heading, page.getByText(/Hash-Chain|Prüfer-Link|Noch kein/)),
      'Audit page loaded but rendered no audit content — page broken',
    ).toBeVisible({ timeout: PAGE_READY_TIMEOUT });

    await ctx.close();
  });

  test('4.2 Audit entries have timestamps and actor IDs', async ({ browser }) => {
    if (!fs.existsSync(STAFF_AUTH)) {
      throw new Error(
        'Staff-Login fehlgeschlagen — StorageState nicht vorhanden. Login-Test im selben serial-Block prüfen.',
      );
    }
    const ctx = await browser.newContext({ storageState: STAFF_AUTH });
    const page = await ctx.newPage();

    await gotoReady(page, '/staff/admin/audit');
    if (page.url().includes('/staff/dashboard') || page.url().includes('/staff/login')) {
      await ctx.close();
      throw new Error('Admin cannot access audit log page — RBAC or session issue');
    }

    // Der Login am Anfang dieser Datei hat mindestens einen Eintrag erzeugt.
    for (const name of ['Zeit', 'Akteur', 'Action']) {
      await expect(page.getByRole('columnheader', { name, exact: true })).toBeVisible();
    }
    const cells = page.locator('table tbody tr').first().getByRole('cell');
    await expect(cells.nth(1)).toHaveText(/^\d{2}\.\d{2}\.\d{2}, \d{2}:\d{2}:\d{2}$/);
    await expect(cells.nth(2)).toHaveText(/\S/);

    await ctx.close();
  });

  // FIX 4: Konkrete Action-Labels prüfen. Frühere Tests (Login, Document-Upload)
  // erzeugen Audit-Einträge mit definierten Action-Typen. Diese MÜSSEN in der
  // Tabelle auftauchen — sonst ist der konfigurierte TaxTronik-Audit-Trail lückenhaft.
  test('4.2b Audit log contains specific action types from earlier tests', async ({ browser }) => {
    if (!fs.existsSync(STAFF_AUTH)) {
      throw new Error(
        'Staff-Login fehlgeschlagen — StorageState nicht vorhanden. Login-Test im selben serial-Block prüfen.',
      );
    }
    const ctx = await browser.newContext({ storageState: STAFF_AUTH });
    const page = await ctx.newPage();

    // Der Login in „Login as admin" erzeugt auth.login.success; der Document-
    // Upload in 1.1 erzeugt document.upload. Wir filtern gezielt auf die Action,
    // damit hohe Audit-Volumina nicht von der ersten Cursor-Seite abhängen.
    const loginActions = await readAuditActionsFiltered(page, 'auth.login.success');
    const hasLogin = loginActions.some((a) => a.includes('auth.login.success'));
    const uploadActions = await readAuditActionsFiltered(page, 'document.upload');
    const hasUpload = uploadActions.some((a) => a.includes('document.upload'));
    // auth.login.success MUSS da sein (Login ist Voraussetzung jedes Tests hier).
    expect(
      hasLogin,
      `Audit-Log muss auth.login.success enthalten (sichtbare gefilterte Actions: ${loginActions.join(', ') || 'keine'})`,
    ).toBe(true);
    expect(
      hasUpload,
      `Audit-Log muss document.upload enthalten (sichtbare gefilterte Actions: ${uploadActions.join(', ') || 'keine'})`,
    ).toBe(true);
    expect(complianceDocumentId, 'Upload-Test 1.1 muss eine Dokument-ID hinterlegt haben').toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i,
    );
    const uploadAuditRow = page
      .locator('table tbody tr')
      .filter({ has: page.getByText('document.upload', { exact: true }) })
      .filter({ hasText: `document:${complianceDocumentId.slice(0, 8)}` });
    await expect(
      uploadAuditRow,
      'Audit-Log muss den Upload des in Test 1.1 erzeugten Dokuments eindeutig enthalten',
    ).toHaveCount(1);
    await expect(uploadAuditRow).toBeVisible();

    await ctx.close();
  });

  test('4.3 Audit log is NOT modifiable (no edit/delete buttons)', async ({ browser }) => {
    if (!fs.existsSync(STAFF_AUTH)) {
      throw new Error(
        'Staff-Login fehlgeschlagen — StorageState nicht vorhanden. Login-Test im selben serial-Block prüfen.',
      );
    }
    const ctx = await browser.newContext({ storageState: STAFF_AUTH });
    const page = await ctx.newPage();

    await gotoReady(page, '/staff/admin/audit');
    if (page.url().includes('/staff/dashboard') || page.url().includes('/staff/login')) {
      await ctx.close();
      throw new Error('Admin cannot access audit log page — RBAC or session issue');
    }

    // Erst die Einträge, dann das Fehlen der Knöpfe: Eine leere Seite hat auch keine.
    await expect(page.locator('table tbody tr').first()).toBeVisible();

    const editButtons = page
      .locator('table tbody')
      .getByRole('button', { name: /Bearbeiten|Edit|Ändern/i });
    const deleteButtons = page
      .locator('table tbody')
      .getByRole('button', { name: /Löschen|Delete|Trash/i });

    await expect(editButtons).toHaveCount(0);
    await expect(deleteButtons).toHaveCount(0);

    await ctx.close();
  });

  test('4.4 Hash-Chain integrity banner is visible', async ({ browser }) => {
    if (!fs.existsSync(STAFF_AUTH)) {
      throw new Error(
        'Staff-Login fehlgeschlagen — StorageState nicht vorhanden. Login-Test im selben serial-Block prüfen.',
      );
    }
    const ctx = await browser.newContext({ storageState: STAFF_AUTH });
    const page = await ctx.newPage();

    await gotoReady(page, '/staff/admin/audit');
    if (page.url().includes('/staff/dashboard') || page.url().includes('/staff/login')) {
      await ctx.close();
      throw new Error('Admin cannot access audit log page — RBAC or session issue');
    }

    // Der Hash-Chain-Status ist ein TaxTronik-Integritätskontrollmechanismus.
    // Die GoBD schreiben die Schutzziele, aber keine konkrete UI oder Hash-Technik vor.
    const hashBanner = page.getByText(/^(?:Hash-Chain intakt|Noch kein Prüfergebnis)/i);
    await expect(
      hashBanner.first(),
      'Hash-Chain-Status muss intakt oder als noch nicht geprüft ausgewiesen sein',
    ).toBeVisible({ timeout: 5000 });

    await ctx.close();
  });

  test('4.5 Prüfer-Link (audit token) section exists', async ({ browser }) => {
    if (!fs.existsSync(STAFF_AUTH)) {
      throw new Error(
        'Staff-Login fehlgeschlagen — StorageState nicht vorhanden. Login-Test im selben serial-Block prüfen.',
      );
    }
    const ctx = await browser.newContext({ storageState: STAFF_AUTH });
    const page = await ctx.newPage();

    await gotoReady(page, '/staff/admin/audit');
    if (page.url().includes('/staff/dashboard') || page.url().includes('/staff/login')) {
      await ctx.close();
      throw new Error('Admin cannot access audit log page — RBAC or session issue');
    }

    // Der read-only Prüfer-Link ist eine konfigurierte TaxTronik-Produktfunktion,
    // keine gesetzlich vorgegebene technische Form des Datenzugriffs.
    const prueferLink = page.getByText(/Prüfer-Link/i);
    await expect(
      prueferLink,
      'Prüfer-Link-Sektion muss auf Audit-Seite vorhanden sein',
    ).toBeVisible({ timeout: 5000 });

    await ctx.close();
  });
});

// =============================================================================
// SECTION 5: Tenant Isolation (§203 StGB)
// =============================================================================
// FIX 3: Echte Mandantentrennung mit einem ZWEITEN Tenant. Eine erfundene UUID
// (alter Test 5.2/5.3) beweist nur, dass Nicht-Existenz abgelehnt wird — nicht,
// dass eine EXISTIERENDE fremde Mandant unsichtbar ist. Hier legen wir via psql
// einen echten zweiten Tenant + Mandanten an und versuchen, als admin (Tenant A)
// darauf zuzugreifen. §203 StGB verlangt strikte Trennung.
let TENANT_B_CLIENT_ID: string | null = null;

test.describe.serial('Tenant Isolation — §203 StGB Mandantentrennung', () => {
  test.beforeAll(() => {
    // Lege zweiten Tenant „Fremd Kanzlei" + Mandanten „Fremd Mandant GmbH" an.
    // Wenn Postgres/Docker nicht erreichbar ist, wird der neue Test übersprungen
    // (infra-abhängig) — aber 5.1–5.4 laufen weiterhin.
    //
    // Hinweis: Prisma @updatedAt hat keinen DB-Default → wir setzen updated_at
    // explizit. created_at hat @default(now()) und wird von Postgres gefüllt.
    if (!psqlAvailable()) return;
    try {
      psql(
        `INSERT INTO tenant (slug, name, updated_at) ` +
          `VALUES ('fremd-kanzlei', 'Fremd Kanzlei', now()) ` +
          `ON CONFLICT (slug) DO NOTHING`,
      );
      const tenantBId = psql(`SELECT id FROM tenant WHERE slug = 'fremd-kanzlei'`);
      if (!tenantBId) return;
      psql(
        // allow_active=false: ein frischer Mandant ohne verifizierten GwG-Check
        // darf nicht aktiv sein (DB-Trigger »allow_active erfordert gwg_check«).
        // Für den Tenant-Isolation-Test reicht Existenz in Tenant B.
        `INSERT INTO client (tenant_id, kind, name, allow_active, updated_at) ` +
          `VALUES ('${tenantBId}', 'JURPERS', 'Fremd Mandant GmbH', false, now()) ` +
          `ON CONFLICT DO NOTHING`,
      );
      TENANT_B_CLIENT_ID = psql(
        `SELECT id FROM client WHERE tenant_id = '${tenantBId}' AND name = 'Fremd Mandant GmbH' ORDER BY created_at DESC LIMIT 1`,
      );
    } catch {
      TENANT_B_CLIENT_ID = null;
    }
  });

  test('5.1 Admin only sees own tenant clients', async ({ browser }) => {
    if (!fs.existsSync(STAFF_AUTH)) {
      throw new Error(
        'Staff-Login fehlgeschlagen — StorageState nicht vorhanden. Login-Test im selben serial-Block prüfen.',
      );
    }
    const ctx = await browser.newContext({ storageState: STAFF_AUTH });
    const page = await ctx.newPage();

    await page.goto('/staff/clients');
    await page.waitForLoadState('domcontentloaded');
    await expect(page).not.toHaveURL(/\/staff\/login/);

    await expect(page.getByText('Mustermann GmbH').first()).toBeVisible({ timeout: 8000 });
    // FIX 3: Fremd-Mandant aus Tenant B darf in Tenant As Liste NICHT auftauchen.
    if (TENANT_B_CLIENT_ID) {
      // Die Liste steht (Mustermann sichtbar); 2 s Beobachtungsfenster für den
      // fremden Mandanten, sichtbar in irgendeinem Treffer.
      const foreignLeak = page.getByText('Fremd Mandant GmbH');
      const leaked = await becomesVisible(foreignLeak, 2000);
      expect(
        leaked,
        'Fremder Mandant (Tenant B) darf in Tenant As Client-Liste nicht sichtbar sein',
      ).toBe(false);
    }

    await ctx.close();
  });

  // Fachkatalog: ACCESS-CLIENT-MODE-001. Layout und Detailseite prüfen den Zugriff.
  test('5.2 Unbekannte Mandanten-ID führt zur Sperrmeldung oder 404', async ({ browser }) => {
    if (!fs.existsSync(STAFF_AUTH)) {
      throw new Error(
        'Staff-Login fehlgeschlagen — StorageState nicht vorhanden. Login-Test im selben serial-Block prüfen.',
      );
    }
    const ctx = await browser.newContext({ storageState: STAFF_AUTH });
    const page = await ctx.newPage();

    const fakeUuid = '00000000-0000-4000-8000-000000000999';
    await expectClientPageDenied(page, fakeUuid);

    await ctx.close();
  });

  test('5.3 Cross-tenant API call returns 403/404', async ({ browser }) => {
    if (!fs.existsSync(STAFF_AUTH)) {
      throw new Error(
        'Staff-Login fehlgeschlagen — StorageState nicht vorhanden. Login-Test im selben serial-Block prüfen.',
      );
    }
    const ctx = await browser.newContext({ storageState: STAFF_AUTH });
    const request = ctx.request;

    const fakeUuid = '00000000-0000-4000-8000-000000000888';
    const res = await request.get(`/api/staff/clients/${fakeUuid}`);

    // Cross-tenant or non-existent UUID must NOT return 200
    expect(res.status()).not.toBe(200);
    expect([401, 403, 404]).toContain(res.status());

    await ctx.close();
  });

  // FIX 3: Der echte Cross-Tenant-Test. Tenant B hat einen existierenden
  // Mandanten (oben per psql angelegt). Admin (Tenant A) darf ihn über UI UND
  // API nicht sehen — sonst §203 StGB-Verstoß (Datenleck an fremde Kanzlei).
  test('5.3b Real cross-tenant access to existing Tenant-B client is blocked', async ({
    browser,
  }) => {
    if (!fs.existsSync(STAFF_AUTH)) {
      throw new Error(
        'Staff-Login fehlgeschlagen — StorageState nicht vorhanden. Login-Test im selben serial-Block prüfen.',
      );
    }
    // Tenant-Isolation ist Kernschutz (§203 StGB). Wenn der Tenant-B-Seed
    // nicht klappt, ist das ein Fehler — kein Skip.
    if (!TENANT_B_CLIENT_ID) {
      TENANT_B_CLIENT_ID =
        psql(
          `SELECT c.id FROM client c JOIN tenant t ON t.id = c.tenant_id WHERE t.slug = 'fremd-kanzlei' AND c.name = 'Fremd Mandant GmbH' ORDER BY c.created_at DESC LIMIT 1`,
        ) || null;
    }
    if (!TENANT_B_CLIENT_ID) {
      throw new Error(
        'Tenant-B-Setup fehlgeschlagen — Tenant-Isolation kann nicht getestet werden. ' +
          'psql-Verbindung prüfen (docker exec oder localhost).',
      );
    }
    const ctx = await browser.newContext({ storageState: STAFF_AUTH });
    const page = await ctx.newPage();

    await expectClientPageDenied(page, TENANT_B_CLIENT_ID);
    const foreignData = page.getByText('Fremd Mandant GmbH');
    const leaked = await becomesVisible(foreignData, 2000);
    expect(leaked, 'Fremder Mandantenname darf nicht im DOM auftauchen').toBe(false);

    // (2) API-Versuch: GET /api/staff/clients/<Tenant-B-Client-ID>/export
    const apiRes = await page.request.get(`/api/staff/clients/${TENANT_B_CLIENT_ID}/export`, {
      headers: { Origin: BASE_ORIGIN },
    });
    expect(apiRes.status(), 'API darf fremden Mandanten nicht exportieren (§203 StGB)').not.toBe(
      200,
    );
    expect([401, 403, 404]).toContain(apiRes.status());

    await ctx.close();
  });

  test('5.4 Health endpoint shows DB connectivity (indirect RLS check)', async ({ browser }) => {
    if (!fs.existsSync(STAFF_AUTH)) {
      throw new Error(
        'Staff-Login fehlgeschlagen — StorageState nicht vorhanden. Login-Test im selben serial-Block prüfen.',
      );
    }
    const ctx = await browser.newContext({ storageState: STAFF_AUTH });
    const request = ctx.request;

    const res = await request.get('/api/health/detail');
    if (res.status() === 200) {
      const body = await res.json();
      expect(body).toHaveProperty('services');
      expect(body.services).toHaveProperty('postgres');
      expect(body.services.postgres).toHaveProperty('ok');
    } else {
      expect([401, 403, 200, 503]).toContain(res.status());
    }

    await ctx.close();
  });
});

// =============================================================================
// SECTION 6: Session & Cookie Security
// =============================================================================
test.describe('Session & Cookie Security', () => {
  // FIX 4: Der exakte Staff-Session-Cookie-Name (Single Source of Truth:
  // apps/web/src/server/auth/session-cookie.ts). In Dev: __taxtronik_staff_session.
  const STAFF_COOKIE_RE = /^(__Host-|__Secure-|__)?taxtronik[_-]?staff/i;

  test('6.1 Login sets session cookie', async ({ page }) => {
    test.setTimeout(60_000);
    await loginAsAdmin(page);
    await expect(page).toHaveURL(/\/staff\/dashboard/, { timeout: 15_000 });

    const cookies = await page.context().cookies();
    const sessionCookie = cookies.find((c) => STAFF_COOKIE_RE.test(c.name));
    expect(sessionCookie, 'Login muss ein taxtronik*staff Session-Cookie setzen').toBeDefined();

    if (sessionCookie) {
      // FIX 4: Cookie-Name MUSS dem taxtronik*staff-Muster entsprechen.
      expect(sessionCookie.name).toMatch(STAFF_COOKIE_RE);
      expect(sessionCookie.httpOnly).toBe(true);
      expect(['lax', 'strict', 'Lax', 'Strict']).toContain(sessionCookie.sameSite);
      if (page.url().startsWith('http://')) {
        expect(sessionCookie.secure, 'HTTP-E2E darf kein Secure-Session-Cookie setzen').toBe(false);
      }
    }
  });

  test('6.2 Logout clears session cookie', async ({ page }) => {
    test.setTimeout(60_000);
    await loginAsAdmin(page);
    await expect(page).toHaveURL(/\/staff\/dashboard/, { timeout: 15_000 });

    const cookiesBefore = await page.context().cookies();
    const sessionCookie = cookiesBefore.find((c) => STAFF_COOKIE_RE.test(c.name));
    expect(sessionCookie, 'Session-Cookie muss vor Logout existieren').toBeDefined();
    const cookieName = sessionCookie?.name;

    // Verzweigung mit Rückfall auf die Logout-URL: bis zu 5 s auf den
    // Abmelden-Button der Sidebar warten.
    const logoutBtn = page.getByRole('button', { name: /Abmelden/i });
    const logoutVisible = await becomesVisible(logoutBtn, 5000);

    if (logoutVisible) {
      await logoutBtn.click();
    } else {
      await page.goto('/staff/logout');
    }
    await expect(page).toHaveURL(/\/staff\/login/, { timeout: 15_000 });

    // FIX 4: Nach Logout MUSS das konkrete Session-Cookie weg sein — nicht nur
    // „body visible". Wir prüfen beim exakten Namen, dass Wert leer/Setup-Cookie
    // entfernt wurde.
    const cookiesAfter = await page.context().cookies();
    const after = cookiesAfter.find((c) => c.name === cookieName);
    expect(
      after?.value,
      `Session-Cookie „${cookieName}" muss nach Logout geleert/gelöscht sein`,
    ).toBeFalsy();

    // Ein Zurueck-Navigieren darf weder eine neue Session herstellen noch
    // einen geschuetzten Dashboard-Snapshot aus dem Back/Forward Cache zeigen.
    await page.goBack();
    await expect(page).toHaveURL(/\/staff\/login/, { timeout: 15_000 });
  });

  test('6.3 Portal logout clears session cookie', async ({ page, request }) => {
    test.setTimeout(60_000);
    await loginAsMandant(page, request);

    const cookiesBefore = await page.context().cookies();
    const sessionCookie = cookiesBefore.find((c) => /taxtronik[_-]?portal/i.test(c.name));
    expect(sessionCookie, 'Portal-Session-Cookie muss vor Logout existieren').toBeDefined();

    const logoutResponsePromise = page.waitForResponse(
      (response) =>
        response.request().method() === 'POST' &&
        new URL(response.url()).pathname === '/api/portal/logout',
    );
    await page.getByRole('button', { name: /Abmelden/i }).click();
    const logoutResponse = await logoutResponsePromise;
    const logoutBody =
      logoutResponse.status() === 303 ? '' : (await logoutResponse.text()).slice(0, 500);
    const logoutRequestHeaders = await logoutResponse.request().allHeaders();
    expect(
      logoutResponse.status(),
      `Portal-Logout muss mit Redirect antworten. origin=${logoutRequestHeaders['origin'] ?? 'fehlt'} sec-fetch-site=${logoutRequestHeaders['sec-fetch-site'] ?? 'fehlt'} body=${logoutBody}`,
    ).toBe(303);
    await expect(page).toHaveURL(/\/portal\/login/, { timeout: 15_000 });

    const cookiesAfter = await page.context().cookies();
    const after = cookiesAfter.find((c) => c.name === sessionCookie?.name);
    expect(
      after?.value,
      `Portal-Session-Cookie „${sessionCookie?.name}" muss nach Logout geleert/gelöscht sein`,
    ).toBeFalsy();
  });

  test('6.4 Protected routes redirect to login when session expires', async ({ page }) => {
    await page.goto('/staff/dashboard');
    await expect(page).toHaveURL(/\/staff\/login/);

    await page.goto('/staff/clients');
    await expect(page).toHaveURL(/\/staff\/login/);
  });
});

// =============================================================================
// SECTION 7: Rechnungs/GoBD-Compliance (XRechnung)
// =============================================================================
const STAFF_TENANT_ID = `(SELECT tenant_id FROM staff_user WHERE email = '${ADMIN_EMAIL}')`;

/** Rechnungsmodus der Testkanzlei; die übrigen Moduleinstellungen bleiben. */
function setInvoiceMode(mode: string): void {
  psql(`
    INSERT INTO tenant_setting (tenant_id, key, value, updated_at)
    VALUES (${STAFF_TENANT_ID}, 'modules', '{"invoiceMode":"${mode}"}'::jsonb, now())
    ON CONFLICT (tenant_id, key) DO UPDATE
      SET value = tenant_setting.value || EXCLUDED.value, updated_at = now()`);
}

/**
 * Pflichtangaben einer E-Rechnung, die der Dev-Seed offen lässt: Kanzlei und
 * Empfänger. Vorhandene Angaben bleiben.
 */
function ensureInvoiceAddresses(): void {
  const seller = {
    name: 'Musterkanzlei GmbH',
    street: 'Musterstraße 1',
    postalCode: '10115',
    city: 'Berlin',
    email: 'rechnung@example.test',
    phone: '030 000000',
    vatId: 'DE123456789',
  };
  psql(`
    INSERT INTO tenant_setting (tenant_id, key, value, updated_at)
    VALUES (${STAFF_TENANT_ID}, 'invoicing.seller', '${JSON.stringify(seller)}'::jsonb, now())
    ON CONFLICT (tenant_id, key) DO UPDATE
      SET value = EXCLUDED.value || jsonb_strip_nulls(tenant_setting.value), updated_at = now();
    UPDATE client
       SET street = COALESCE(street, 'Beispielweg 2'), postal_code = COALESCE(postal_code, '10115'),
           city = COALESCE(city, 'Berlin'), updated_at = now()
     WHERE tenant_id = ${STAFF_TENANT_ID} AND name = 'Mustermann GmbH'`);
}

// Beide Rechnungsmodi nacheinander: Im Dev-Seed gilt die Vorgabe EXTERNAL, die
// In-App-Rechnung liefe sonst in keinem CI-Lauf.
for (const mode of ['EXTERNAL', 'IN_APP'] as const) {
  test.describe.serial(`Rechnungs-Compliance — XRechnung & GoBD (${mode})`, () => {
    let previousMode = '';
    let invoiceHref = '';

    test.beforeAll(() => {
      previousMode = psql(
        `SELECT value->>'invoiceMode' FROM tenant_setting
          WHERE tenant_id = ${STAFF_TENANT_ID} AND key = 'modules'`,
      );
      setInvoiceMode(mode);
      if (mode === 'IN_APP') ensureInvoiceAddresses();
    });

    test.afterAll(() => {
      if (previousMode) setInvoiceMode(previousMode);
      else
        psql(`UPDATE tenant_setting SET value = value - 'invoiceMode'
               WHERE tenant_id = ${STAFF_TENANT_ID} AND key = 'modules'`);
    });

    test('7.1 New invoice page loads', async ({ browser }) => {
      const page = await openStaffPage(browser);
      const external = mode === 'EXTERNAL';
      await gotoReady(page, '/staff/invoices/new', page.locator(external ? '#pdf' : '#subject'));
      await expect(
        page.getByRole('heading', {
          level: 1,
          name: external ? 'PDF-Rechnung hochladen' : 'Neue Rechnung',
          exact: true,
        }),
      ).toBeVisible();
      await page.context().close();
    });

    test('7.2 Create invoice with line items', async ({ browser }) => {
      const page = await openStaffPage(browser);
      const subject = page.locator('#subject');
      await gotoReady(page, '/staff/invoices/new', subject);
      // Serversuche (ClientCombobox) statt eines vorgeladenen <select>.
      await chooseClient(page, page.locator('#clientId'), 'Mustermann GmbH');
      await subject.fill('E2E Compliance Test Rechnung');

      if (mode === 'EXTERNAL') {
        const externalNumber = `E2E-EXT-${Date.now()}`;
        await page.locator('#number').fill(externalNumber);
        await page.locator('#totalAmount').fill('550,00');
        await page.locator('#pdf').setInputFiles({
          name: 'e2e-compliance-invoice.pdf',
          mimeType: 'application/pdf',
          buffer: createMinimalPdf(),
        });
        await page.getByRole('button', { name: /Rechnung speichern.*Mandant senden/i }).click();
        await page.waitForURL(/\/staff\/invoices\/[a-f0-9-]{36}$/, { timeout: 15_000 });
        await expect(page.getByRole('heading', { name: externalNumber })).toBeVisible();
      } else {
        await page.locator('#pos-0-description').fill('Compliance Beratung Q1');
        await page.locator('#pos-0-unitPrice').fill('200,00');
        await page.getByRole('button', { name: 'Position', exact: true }).click();
        await page.locator('#pos-1-description').fill('Compliance Prüfung Q1');
        await page.locator('#pos-1-unitPrice').fill('350,00');
        await page.getByRole('button', { name: 'Rechnung anlegen', exact: true }).click();
        await page.waitForURL(/\/staff\/invoices\/[a-f0-9-]{36}$/, { timeout: 15_000 });
        await expect(page.getByText('Entwurf', { exact: true })).toBeVisible();

        const row = (text: string) => page.getByRole('row').filter({ hasText: text });
        await expect(row('Compliance Beratung Q1')).toContainText('200,00 €');
        await expect(row('Compliance Prüfung Q1')).toContainText('350,00 €');
        await expect(row('USt (19 %)')).toContainText('104,50 €');
        await expect(row('Brutto')).toContainText('654,50 €');
      }
      invoiceHref = new URL(page.url()).pathname;
      await page.context().close();
    });

    test('7.3 Invoice list contains the new invoice', async ({ browser }) => {
      const page = await openStaffPage(browser);
      await gotoReady(page, '/staff/invoices');
      await expect(
        page.locator(`table a[href="${invoiceHref}"]`).first(),
        'Die im E2E erzeugte Rechnung muss in der Rechnungsliste auftauchen',
      ).toBeVisible();
      await page.context().close();
    });

    test('7.4 Configured invoice export/archive is verifiable', async ({ browser }) => {
      const page = await openStaffPage(browser);
      if (mode === 'EXTERNAL') {
        await gotoReady(page, invoiceHref);
        await expect(
          page.getByText(/application\/pdf/i),
          'EXTERNAL-Rechnung muss eine GoBD-archivierte PDF anzeigen',
        ).toBeVisible();
      } else {
        const res = await page.request.get(`/api${invoiceHref}/xrechnung`);
        const xml = await res.text();
        expect(res.status(), `XRechnung-Endpoint: ${xml.slice(0, 300)}`).toBe(200);
        expect(xml).toContain('<rsm:CrossIndustryInvoice');
        for (const text of [
          'E2E Compliance Test Rechnung',
          'Compliance Beratung Q1',
          'Compliance Prüfung Q1',
          '<ram:GrandTotalAmount>654.50</ram:GrandTotalAmount>',
        ]) {
          expect(xml).toContain(text);
        }
      }
      await page.context().close();
    });

    test('7.5 Mark invoice as sent and verify', async ({ browser }) => {
      test.setTimeout(120_000);
      const page = await openStaffPage(browser);
      await gotoReady(page, invoiceHref);
      const sent = page.locator('.badge-yellow').filter({ hasText: /^Versendet$/ });
      // Eine hochgeladene Rechnung geht schon beim Speichern an den Mandanten.
      if (mode === 'IN_APP') {
        await expect(sent).toHaveCount(0);
        await page.getByRole('button', { name: 'An Mandant übergeben', exact: true }).click();
      }
      // Das Archiv der E-Rechnung darf beim Versand bis zu 45 s dauern.
      await expect(sent).toBeVisible({ timeout: 60_000 });
      await page.context().close();
    });
  });
}

// =============================================================================
// SECTION 8: Magic Link Security
// =============================================================================

interface MailhogMessage {
  Content?: { Headers?: Record<string, string[]>; Body?: string };
}

/** Text der Mail ohne die Umbrüche und Escapes von Quoted-Printable. */
const mailText = (msg: MailhogMessage) =>
  (msg.Content?.Body ?? '')
    .replace(/=\r?\n/g, '')
    .replace(/=3D/g, '=')
    .replace(/=EE=80=85/g, '');

/**
 * Der Portal-Login wartet den Versand absichtlich nicht ab (gleiche
 * Antwortzeit für alle Adressen, requestMagicLink): Die
 * Erfolgsmeldung kommt vor der Mail. Ein fester Wartewert mit einer einzigen
 * Abfrage riss unter Runner-Last (CI-Lauf 2291). MailHog wird deshalb bis zum
 * Eintreffen abgefragt; die Frist begrenzt nur den Fehlerfall.
 */
async function expectMailhogMessage(
  request: APIRequestContext,
  mailhogUrl: string,
  matches: (msg: MailhogMessage) => boolean,
  message: string,
): Promise<void> {
  await expect
    .poll(
      async () => {
        const res = await request.get(`${mailhogUrl}/api/v2/messages?limit=5`);
        if (!res.ok()) return `MailHog API antwortet mit HTTP ${res.status()}`;
        const data = (await res.json()) as { items?: MailhogMessage[] };
        return (data.items ?? []).some(matches);
      },
      { message, timeout: 15_000 },
    )
    .toBe(true);
}

test.describe('Magic Link Security', () => {
  test.beforeEach(async ({ request }) => {
    // Die Suite verwendet absichtlich dieselbe Portal-Adresse. Sowohl das
    // Issue-Limit (1/60s pro Tenant/E-Mail) als auch das IP-Limit (5/15min)
    // duerfen deshalb nicht aus vorherigen, unabhaengigen Tests hineinlecken.
    // Der Hook laeuft auch vor Playwright-Retries und macht diese deterministisch.
    await resetMagicLinkLimits();
    await clearMailhogMessages(request);
  });

  test('8.1 Magic-Link-Anfrage liefert E-Mail in MailHog', async ({ page, request }) => {
    test.setTimeout(30_000);

    // MailHog ist ein Pflichtservice im Paranoid-CI. Wenn er nicht erreichbar
    // ist, ist das ein Infrastruktur-Fehler → FAIL, nicht skip.
    const mailhogUrl = process.env['E2E_MAILHOG_URL'] ?? 'http://127.0.0.1:8025';
    const mhCheck = await request.get(`${mailhogUrl}/api/v1/health`).catch(() => null);
    expect(mhCheck, 'MailHog muss erreichbar sein (Pflichtservice)').not.toBeNull();

    await openPortalLogin(page);
    await page.getByLabel('E-Mail-Adresse').fill(PORTAL_EMAIL);
    await page.getByRole('button', { name: /Login-Link anfordern/i }).click();

    // Erfolgsmeldung MUSS erscheinen — SMTP/MailHog ist Pflicht
    await expect(
      page.getByText(/Login-Link verschickt/i),
      'Magic-Link muss verschickt werden (SMTP muss funktionieren)',
    ).toBeVisible({ timeout: 10_000 });

    // Mail MUSS in MailHog ankommen
    await expectMailhogMessage(
      request,
      mailhogUrl,
      (msg) => {
        const headers = msg.Content?.Headers ?? {};
        const to = Array.isArray(headers['To']) ? headers['To'].join(' ') : (headers['To'] ?? '');
        // An dieselbe Adresse geht auch die Mail zur Rechnung aus Abschnitt 7.
        return to.includes(PORTAL_EMAIL) && mailText(msg).includes('/portal/login/verify');
      },
      'Magic-Link-Mail muss in MailHog für PORTAL_EMAIL ankommen',
    );
  });

  test('8.2 Magic-Link-Mail enthält Token-Parameter', async ({ page, request }) => {
    test.setTimeout(30_000);

    const mailhogUrl = process.env['E2E_MAILHOG_URL'] ?? 'http://127.0.0.1:8025';

    await openPortalLogin(page);
    await page.getByLabel('E-Mail-Adresse').fill(PORTAL_EMAIL);
    await page.getByRole('button', { name: /Login-Link anfordern/i }).click();

    await expect(page.getByText(/Login-Link verschickt/i)).toBeVisible({ timeout: 10_000 });

    await expectMailhogMessage(
      request,
      mailhogUrl,
      (msg) => mailText(msg).includes('token='),
      'Magic-Link-Mail muss einen Token-Parameter enthalten',
    );
  });

  test('8.3 Invalid/expired token is rejected without consuming anything', async ({ page }) => {
    // Seit 666c7ab inspiziert die Verify-Seite den Token beim GET read-only
    // (konsumiert wird weiterhin ausschliesslich per explizitem POST der
    // Profil-Auswahl). Ein ungueltiger Token liefert daher direkt den
    // Fehlerzustand — ohne Bestaetigungs-Button, ohne Session.
    await page.goto(portalUrl('/portal/login/verify?token=invalid-token-12345'));
    await expect(
      page.getByText('Der Link ist ungültig, abgelaufen oder wurde bereits verwendet.', {
        exact: true,
      }),
      'Ungültiger Token muss den Fehlerzustand zeigen',
    ).toBeVisible();
    await expect(
      page.getByRole('link', { name: /Neuen Link anfordern/i }),
      'Fehlerzustand muss den Weg zurück zum Login anbieten',
    ).toBeVisible();
    // Kein Profil-Bestätigungs-Button für ungültige Tokens.
    await expect(page.getByRole('button', { name: /öffnen/i })).toHaveCount(0);

    // Es darf keine Portal-Session entstanden sein: geschützte Seite leitet
    // zurück zum Login.
    await page.goto(portalUrl('/portal/dashboard'));
    await expect(page, 'Ungültiger Token darf keine Session erzeugen').toHaveURL(
      /\/portal\/login/,
      { timeout: 10_000 },
    );
  });

  test('8.4 Rate limiting on magic link requests', async ({ page }) => {
    // Gleiche feste Adresse wie 04-rate-limit.spec.ts für deterministisches
    // Verhalten. Das Limit ist per-IP (5/15min), nicht per-E-Mail.
    // Redis sollte vor diesem Test geflusht sein (CI macht das).
    const RATE_LIMIT_EMAIL = 'compliance-rate-limit-test@taxtronik.local';
    // Jede Anfrage muss den Server erreichen, bevor die nächste Navigation sie
    // abbrechen kann: Die Antwort kommt erst nach dem Antwortfenster von
    // 250–500 ms (antiTimingDelay), ein fester Wartewert wäre kürzer.
    for (let i = 0; i < 5; i++) {
      await openPortalLogin(page);
      await page.getByLabel('E-Mail-Adresse').fill(RATE_LIMIT_EMAIL);
      await expectServerActionResponse(page, () =>
        page.getByRole('button', { name: /Login-Link anfordern/i }).click(),
      );
    }

    // 6. Anfrage MUSS blockiert werden
    await openPortalLogin(page);
    await page.getByLabel('E-Mail-Adresse').fill(RATE_LIMIT_EMAIL);
    await page.getByRole('button', { name: /Login-Link anfordern/i }).click();

    await expect(
      page.getByText(/Zu viele Anfragen/i),
      '6. Magic-Link-Anfrage muss per IP-Rate-Limit blockiert werden',
    ).toBeVisible({ timeout: 10_000 });

    await flushRedisDb();
  });
});

// =============================================================================
// SECTION 9: Input Validation & Injection Prevention
// =============================================================================

/** Sucht im Kopf der Seite und liefert die Antwort des Servers auf genau diesen Begriff. */
async function searchGlobally(page: Page, query: string): Promise<Response> {
  const [response] = await Promise.all([
    page.waitForResponse((candidate) => {
      const url = new URL(candidate.url());
      return url.pathname === '/api/staff/search' && url.searchParams.get('q') === query;
    }),
    page.getByRole('combobox', { name: 'Globale Suche' }).fill(query),
  ]);
  return response;
}

/** Sucht über das Filterfeld der Mandantenliste (GET, lädt das Dokument neu). */
async function searchClientList(page: Page, query: string): Promise<void> {
  const input = page.getByRole('searchbox', { name: 'Mandanten durchsuchen' });
  await gotoReady(page, '/staff/clients', input);
  await input.fill(query);
  const [response] = await Promise.all([
    page.waitForResponse((candidate) => {
      const url = new URL(candidate.url());
      return url.pathname === '/staff/clients' && url.searchParams.get('q') === query;
    }),
    input.press('Enter'),
  ]);
  expect(response.status(), 'Mandantenliste muss die Suche beantworten').toBe(200);
}

/** Beide Suchen behandeln die Eingabe als Text: beantwortet, kein Treffer, weiter benutzbar. */
async function expectSearchedAsText(page: Page, query: string): Promise<void> {
  await searchClientList(page, query);
  await expect(page.getByRole('heading', { name: 'Keine Treffer', exact: true })).toBeVisible();

  const panel = page.getByRole('listbox', { name: 'Suchergebnisse' });
  await gotoReady(page, '/staff/clients', page.getByRole('combobox', { name: 'Globale Suche' }));
  const response = await searchGlobally(page, query);
  expect(response.status(), 'Globale Suche muss antworten').toBe(200);
  expect((await response.json()).results).toEqual([]);
  await expect(panel).toHaveText('Keine Treffer.');

  await searchGlobally(page, 'Mustermann');
  await expect(panel.getByRole('option', { name: /^Mustermann GmbH(?:\s|$)/ })).toBeVisible();
}

test.describe.serial('Input Validation — XSS/SQL Injection', () => {
  test('9.1 XSS in client name field is escaped', async ({ browser }) => {
    const page = await openStaffPage(browser);
    const id = randomUUID();
    const marker = id.slice(0, 8);
    const name = `Probe ${marker} <img src=x onerror=alert(1)> GmbH`;
    // allow_active=false: aktiv verlangt einen verifizierten GwG-Check.
    psql(`INSERT INTO client (id, tenant_id, kind, name, allow_active, updated_at)
          VALUES ('${id}', ${STAFF_TENANT_ID}, 'JURPERS', '${name}', false, now())`);
    // Wörtlich sichtbar heißt maskiert: Als Markup verschwände der Text und ein
    // <img> stünde im Dokument.
    const expectLiteral = async (output: Locator) => {
      await expect(output).toBeVisible();
      await expect(page.locator('img[src="x"]')).toHaveCount(0);
    };

    await gotoReady(page, `/staff/clients/${id}`);
    await expectLiteral(page.getByRole('heading', { level: 1, name, exact: true }));

    await searchClientList(page, marker);
    await expectLiteral(page.getByRole('table').getByRole('link', { name, exact: true }));

    await gotoReady(page, '/staff/clients', page.getByRole('combobox', { name: 'Globale Suche' }));
    await searchGlobally(page, marker);
    await expectLiteral(
      page.getByRole('listbox', { name: 'Suchergebnisse' }).getByText(name, { exact: true }),
    );
    await page.context().close();
  });

  test('9.2 SQL injection patterns in search are escaped', async ({ browser }) => {
    const page = await openStaffPage(browser);
    for (const pattern of ["' OR '1'='1", "'; DROP TABLE client; --"]) {
      await expectSearchedAsText(page, pattern);
    }
    await page.context().close();
  });

  test('9.3 Very long inputs are handled gracefully', async ({ browser }) => {
    const page = await openStaffPage(browser);
    await expectSearchedAsText(page, 'A'.repeat(5000));
    await page.context().close();
  });
});

// =============================================================================
// SECTION 10: File Upload Security
// =============================================================================
test.describe.serial('File Upload Security — ClamAV & Validation', () => {
  test('10.1 EICAR-Testdatei wird von ClamAV abgelehnt (422, nicht 200)', async ({ browser }) => {
    if (!fs.existsSync(STAFF_AUTH)) {
      throw new Error(
        'Staff-Login fehlgeschlagen — StorageState nicht vorhanden. Login-Test im selben serial-Block prüfen.',
      );
    }
    const ctx = await browser.newContext({ storageState: STAFF_AUTH });
    const page = await ctx.newPage();

    const eicarBuffer = createEicarBuffer();

    // Authentifizierter POST an den echten Commit-Endpoint.
    // Kein .catch — wenn der Request wirft, muss der Test rot werden.
    const res = await page.request.post('/api/staff/documents/commit', {
      headers: { Origin: BASE_ORIGIN },
      multipart: {
        file: {
          name: 'eicar-test.com',
          mimeType: 'application/octet-stream',
          buffer: eicarBuffer,
        },
        title: 'EICAR Test',
        classification: 'GENERAL',
      },
    });

    const status = res.status();
    // 200 = Malware wurde akzeptiert → SECURITY FAILURE
    expect(status, 'EICAR darf niemals mit 200 durchkommen').not.toBe(200);
    // 500 = Server-Crash, kein Schutz → auch rot
    expect(status, '500 ist ein Fehler, kein ClamAV-Schutz').not.toBe(500);
    // Mit korrektem Origin + Auth MUSS ClamAV greifen → 422 INFECTED.
    // 401/403 bedeuten Setup-Fehler (CSRF/Auth), kein ClamAV-Beweis.
    expect(status, 'EICAR muss von ClamAV mit 422 abgelehnt werden').toBe(422);

    // Body muss INFECTED enthalten
    const body = await res.json().catch(() => ({}));
    expect(body.error ?? '', 'Response-Body muss INFECTED-Präfix haben').toMatch(/INFECTED/i);

    await ctx.close();
  });

  test('10.2 Double-Extension-Datei (invoice.pdf.exe) wird nicht als .exe gespeichert', async ({
    browser,
  }) => {
    if (!fs.existsSync(STAFF_AUTH)) {
      throw new Error(
        'Staff-Login fehlgeschlagen — StorageState nicht vorhanden. Login-Test im selben serial-Block prüfen.',
      );
    }
    const ctx = await browser.newContext({ storageState: STAFF_AUTH });
    const page = await ctx.newPage();

    // Commit mit .pdf.exe Datei. Der Server ERKENNT den MIME via Magic Bytes
    // (PDF), speichert aber den Originalnamen sanitized. Wichtig: die Datei
    // darf nicht als application/x-msscan ausgeführt werden.
    const res = await page.request.post('/api/staff/documents/commit', {
      headers: { Origin: BASE_ORIGIN },
      multipart: {
        file: {
          name: 'invoice.pdf.exe',
          mimeType: 'application/x-msdownload',
          buffer: createMinimalPdf(),
        },
        title: 'Double Ext Test',
        classification: 'GENERAL',
      },
    });

    // Die Datei ist ein gültiges PDF (Magic Bytes) → ClamAV lässt sie durch.
    // Aber der erkannte MIME muss application/pdf sein, nicht x-msdownload.
    // 200 ist OK (Datei wird angenommen), 400/422 auch (falls Policy das ablehnt).
    // 500 ist ein Fehler.
    expect(res.status()).not.toBe(500);
    if (res.status() === 200) {
      const body = await res.json().catch(() => ({}));
      expect(body.documentId, 'Commit-Response muss die Dokument-ID enthalten').toBeTruthy();
      securityDocumentId = String(body.documentId);
      const preview = await page.request.get(`/api/staff/documents/${body.documentId}/preview-url`);
      expect(
        preview.status(),
        'Preview-Metadaten fuer Double-Extension-Dokument muessen abrufbar sein',
      ).toBe(200);
      const previewBody = await preview.json();
      expect(previewBody.mimeType ?? '').toContain('pdf');
      expect(previewBody.mimeType ?? '').not.toMatch(/msdownload|executable|octet-stream/i);
    }

    await ctx.close();
  });

  test('10.3 Dokument-Detailseite zeigt SHA-256-Hash', async ({ browser }) => {
    if (!fs.existsSync(STAFF_AUTH)) {
      throw new Error(
        'Staff-Login fehlgeschlagen — StorageState nicht vorhanden. Login-Test im selben serial-Block prüfen.',
      );
    }
    const ctx = await browser.newContext({ storageState: STAFF_AUTH });
    const page = await ctx.newPage();

    const documentId = complianceDocumentId || securityDocumentId;
    expect(
      documentId,
      'Kein Dokument fuer SHA-Check — vorheriger Upload muss die ID gesetzt haben',
    ).toBeTruthy();
    await page.goto(`/staff/documents/${documentId}`);
    await page.waitForLoadState('domcontentloaded');
    expect(page.url()).not.toContain('/staff/login');
    expect(page.url()).toContain('/staff/documents/');

    // SHA-256 muss auf der Detailseite stehen
    const shaText = page.getByText(/SHA-256/i).first();
    await expect(shaText).toBeVisible({ timeout: 5000 });

    await ctx.close();
  });
});

// =============================================================================
// SECTION 11: Authorization & RBAC
// =============================================================================
test.describe('Authorization & RBAC', () => {
  test('11.1 Admin can access admin routes', async ({ page }) => {
    test.setTimeout(60_000);
    // FIX 1: Login-Fehler ist ein echter Fehler (DEV_SKIP_TOTP=true gesetzt) —
    // kein Skip, der eine kaputte Auth-Grundlage versteckt.
    await loginAsAdmin(page);
    await expect(page).toHaveURL(/\/staff\/dashboard/, { timeout: 15_000 });

    await gotoReady(page, '/staff/admin');

    // FIX 1: admin@… MUSS die Admin-Rolle haben. Redirect = RBAC-Bug → FAIL.
    if (page.url().includes('/staff/dashboard') || page.url().includes('/staff/login')) {
      throw new Error('Admin account lacks ADMIN role — redirected away from /staff/admin');
    }

    const adminHeading = page.getByRole('heading', { name: /Administration/i });
    await expect(adminHeading).toBeVisible({ timeout: 5000 });
  });

  test('11.2 Non-admin cannot access admin routes', async ({ browser }) => {
    const ctx = await browser.newContext();
    const page = await ctx.newPage();

    await page.goto('/staff/admin/audit');
    await expect(page).toHaveURL(/\/staff\/login/);

    await page.goto('/staff/admin/dsgvo');
    await expect(page).toHaveURL(/\/staff\/login/);

    await ctx.close();
  });

  test('11.3 Admin sees DSGVO settings in sidebar', async ({ page }) => {
    test.setTimeout(60_000);
    // FIX 1: Login muss funktionieren (DEV_SKIP_TOTP) — kein Skip bei Fehler.
    await loginAsAdmin(page);
    await expect(page).toHaveURL(/\/staff\/dashboard/, { timeout: 15_000 });

    const adminSidebar = page.locator('aside.app-sidebar');
    const dsgvoLink = adminSidebar.getByRole('link', {
      name: 'Datenschutz',
      exact: true,
    });
    const settingsLink = adminSidebar.getByRole('link', {
      name: 'Einstellungen',
      exact: true,
    });

    await expect(dsgvoLink).toBeVisible();
    await expect(dsgvoLink).toHaveAttribute('href', '/staff/admin/privacy');
    await expect(settingsLink).toBeVisible();
    await expect(settingsLink).toHaveAttribute('href', '/staff/admin/settings');
  });
});

// =============================================================================
// SECTION 12: Backup & Restore
// =============================================================================
test.describe.serial('Backup & Restore — betriebliche Aufbewahrungskontrollen', () => {
  test('12.1 Admin dashboard shows backup info', async ({ browser }) => {
    if (!fs.existsSync(STAFF_AUTH)) {
      throw new Error(
        'Staff-Login fehlgeschlagen — StorageState nicht vorhanden. Login-Test im selben serial-Block prüfen.',
      );
    }
    const ctx = await browser.newContext({ storageState: STAFF_AUTH });
    const page = await ctx.newPage();

    await gotoReady(page, '/staff/admin');

    // Die konfigurierte Backup-Übersicht muss für Administratoren erreichbar sein.
    if (page.url().includes('/staff/dashboard') || page.url().includes('/staff/login')) {
      await ctx.close();
      throw new Error('Admin cannot access admin dashboard — RBAC or session issue');
    }

    // Die sichtbare Backup-Information ist eine TaxTronik-Betriebskontrolle;
    // § 147 AO schreibt keine konkrete Dashboard-Darstellung vor.
    const backupText = page.getByText(/Backup|Sicherung|gesichert|Restore/i);
    await expect(
      backupText.first(),
      'Admin-Dashboard muss die konfigurierte Backup/Restore-Info zeigen',
    ).toBeVisible({ timeout: 5000 });

    await ctx.close();
  });

  test('12.2 Audit archive page shows archive segments', async ({ browser }) => {
    if (!fs.existsSync(STAFF_AUTH)) {
      throw new Error(
        'Staff-Login fehlgeschlagen — StorageState nicht vorhanden. Login-Test im selben serial-Block prüfen.',
      );
    }
    const ctx = await browser.newContext({ storageState: STAFF_AUTH });
    const page = await ctx.newPage();

    await gotoReady(page, '/staff/admin/archive');

    // Das konfigurierte Audit-Archiv muss für Administratoren erreichbar sein.
    if (page.url().includes('/staff/dashboard') || page.url().includes('/staff/login')) {
      await ctx.close();
      throw new Error('Admin cannot access audit archive page — RBAC or session issue');
    }

    // FIX 1: Archiv-Heading muss da sein — kein Skip bei „nicht gefunden".
    const heading = page.getByRole('heading', { name: /Archiv|Audit-Archiv/i });
    await expect(heading.first(), 'Audit-Archiv muss eine Archiv-Überschrift haben').toBeVisible({
      timeout: 5000,
    });

    await ctx.close();
  });

  test('12.3 Health detail shows S3/Object-Store connectivity (backup storage)', async ({
    browser,
  }) => {
    if (!fs.existsSync(STAFF_AUTH)) {
      throw new Error(
        'Staff-Login fehlgeschlagen — StorageState nicht vorhanden. Login-Test im selben serial-Block prüfen.',
      );
    }
    const ctx = await browser.newContext({ storageState: STAFF_AUTH });
    const request = ctx.request;

    const res = await request.get('/api/health/detail');
    if (res.status() === 200) {
      const body = await res.json();
      expect(body).toHaveProperty('services');
      expect(body.services).toHaveProperty('objectStore');
    } else {
      expect([401, 403, 503]).toContain(res.status());
    }

    await ctx.close();
  });

  test('12.4 Health check returns ok/degraded status', async ({ request }) => {
    const res = await request.get('/api/health');
    expect([200, 503]).toContain(res.status());
    const body = await res.json();
    expect(body).toHaveProperty('status');
    expect(['ok', 'degraded']).toContain(body.status);
    expect(body).toHaveProperty('timestamp');
  });
});

// =============================================================================
// SECTION 13: Portal Login & DSGVO Export
// =============================================================================
test.describe.serial('Portal Compliance — DSGVO Export & Consent', () => {
  test.afterAll(() => {
    try {
      fs.unlinkSync(STAFF_AUTH);
    } catch {
      /* best-effort cleanup */
    }
    try {
      fs.unlinkSync(MANDANT_AUTH);
    } catch {
      /* best-effort cleanup */
    }
    try {
      fs.rmdirSync(AUTH_DIR);
    } catch {
      /* best-effort cleanup */
    }
  });

  test('Portal login for compliance tests', async ({ browser }) => {
    const ctx = await browser.newContext();
    const page = await ctx.newPage();
    const request = ctx.request;

    try {
      await loginAsMandant(page, request);
      await expectPortalDashboardReady(page);
      await ctx.storageState({ path: MANDANT_AUTH });
    } catch (e) {
      // MailHog/SMTP sind Pflichtservices im Paranoid-CI.
      // Wenn der Portal-Login fehlschlägt, ist das ein Fehler, kein Skip.
      throw new Error(
        `Portal-Login fehlgeschlagen (MailHog/SMTP Pflichtservice): ${(e as Error).message}`,
        { cause: e },
      );
    } finally {
      await ctx.close();
    }
  });

  test('13.1 Portal settings page loads (consent/DSGVO settings)', async ({ browser }) => {
    if (!fs.existsSync(MANDANT_AUTH)) {
      throw new Error('Portal-Login fehlgeschlagen — StorageState nicht vorhanden.');
    }
    const ctx = await browser.newContext({ storageState: MANDANT_AUTH });
    const page = await ctx.newPage();

    await gotoReady(page, portalUrl('/portal/settings'));

    const settingsContent = page.getByText(/Einstellung|Benachrichtigung|DSGVO/i);
    await expect(
      settingsContent.first(),
      'Portal settings content must be visible for consent/DSGVO settings',
    ).toBeVisible();

    await ctx.close();
  });

  test('13.2 Portal document page verifies shared docs access', async ({ browser }) => {
    if (!fs.existsSync(MANDANT_AUTH)) {
      throw new Error('Portal-Login fehlgeschlagen — StorageState nicht vorhanden.');
    }
    const ctx = await browser.newContext({ storageState: MANDANT_AUTH });
    const page = await ctx.newPage();

    await gotoReady(page, portalUrl('/portal/documents'));

    // Die Portal-Dokumentenseite rendert ihre Überschrift immer.
    const heading = page.getByRole('heading', { name: /Dokumente/i });
    await expect(heading.first(), 'Portal-Dokumentenseite muss laden').toBeVisible();

    await ctx.close();
  });
});
