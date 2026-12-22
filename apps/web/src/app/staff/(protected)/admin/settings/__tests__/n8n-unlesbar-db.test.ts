// Fachkatalog: AUDIT-HASH-CHAIN-001, ACCESS-TENANT-RLS-001
//
// Nicht entschlüsselbare n8n-Geheimnisse (Schlüsselwechsel ohne passenden
// Schlüsselbund): Die Seite nennt den Zustand, und das Speichern anderer Felder
// lässt den vorhandenen Geheimtext unverändert. Der Weg ist der des Formulars:
// Seite → Formularzustand → FormData → Server Action → PostgreSQL. Ersetzt sind
// Sitzung, Cache, Log und die DNS-basierte Adressprüfung samt Netzaufruf.
import { randomUUID } from 'node:crypto';
import { isValidElement, type ReactNode } from 'react';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const enabled = process.env.N8N_UNREADABLE_DB_TEST === '1' || process.env.DB_TESTS === '1';
if (!enabled && process.env.CI === 'true') {
  throw new Error(
    'N8N_UNREADABLE_DB_TEST=1 oder DB_TESTS=1 fehlt: in CI wird keine DB-Suite übersprungen.',
  );
}

const h = vi.hoisted(() => ({ session: null as unknown, fetch: vi.fn() }));
vi.mock('@/server/auth/staff', () => ({ staffAuth: async () => h.session }));
vi.mock('@/server/logger', () => ({ log: { error: vi.fn(), warn: vi.fn(), info: vi.fn() } }));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));
vi.mock('@/server/http/ssrf-guard', () => ({
  assertN8nUrl: async () => undefined,
  safeFetchN8n: h.fetch,
  urlTargetErrorMessage: () => null,
}));

import { prismaOwner as owner } from '@taxtronik/db';
import { decryptSecret, encryptSecret, SECRET_SLOTS, secretSlotContext } from '@taxtronik/crypto';
import N8nSettingsPage from '../n8n/page';
import { saveN8nAction, testN8nApiAction } from '../n8n-actions';
import {
  createN8nConnectionState,
  n8nConnectionFormData,
  type N8nConnectionState,
} from '../n8n-connection-state';
import type { N8nBrowserConfig } from '../n8n-form-types';

const describeDb = enabled ? describe : describe.skip;
const NEUES_SECRET = 'n'.repeat(40);
const API = 'https://n8n.kanzlei.example/api/v1';

/** Eigenschaften, die die Seite an das Client-Formular übergibt. */
function formularDaten(node: ReactNode): N8nBrowserConfig | null {
  if (Array.isArray(node)) {
    return node.map(formularDaten).find((treffer) => treffer !== null) ?? null;
  }
  if (!isValidElement<{ initial?: object; children?: ReactNode }>(node)) return null;
  const { initial, children } = node.props;
  if (initial && 'hasSigningSecret' in initial) return initial as N8nBrowserConfig;
  return formularDaten(children);
}

describeDb('Nicht lesbare n8n-Geheimnisse (PostgreSQL)', () => {
  let tenantId = '';
  let signatur = '';
  let apiKey = '';

  const kontext = (slot: (typeof SECRET_SLOTS)[keyof typeof SECRET_SLOTS], tenant = tenantId) =>
    secretSlotContext(slot, { tenantId: tenant });
  const lies = () => owner.n8nConnection.findUniqueOrThrow({ where: { tenantId } });
  const letztesAudit = () =>
    owner.auditLog.findFirstOrThrow({
      where: { tenantId, action: 'tenant.settings.n8n.update' },
      orderBy: { id: 'desc' },
    });
  async function formular(patch: Partial<N8nConnectionState> = {}) {
    const daten = formularDaten(await N8nSettingsPage())!;
    return n8nConnectionFormData({ ...createN8nConnectionState(daten), ...patch });
  }

  beforeAll(async () => {
    const suffix = randomUUID();
    tenantId = (await owner.tenant.create({ data: { slug: `n8n-${suffix}`, name: 'n8n-Test' } }))
      .id;
    const staffId = (
      await owner.staffUser.create({
        data: {
          tenantId,
          email: `${suffix}@example.test`,
          fullName: 'Anna Muster',
          passwordHash: 'x',
          roles: { create: { role: 'ADMIN' } },
        },
      })
    ).id;
    h.session = { user: { tenantId, staffId, roles: ['ADMIN'], permissions: [] } };
  });

  beforeEach(async () => {
    h.fetch.mockReset();
    // Geheimtexte eines anderen Mandantenkontexts: mit dem vorhandenen
    // Schlüsselbund an dieser Stelle nicht entschlüsselbar.
    const fremd = randomUUID();
    signatur = encryptSecret('s'.repeat(40), kontext(SECRET_SLOTS.n8nSigningSecret, fremd));
    apiKey = encryptSecret('api-key-synthetisch', kontext(SECRET_SLOTS.n8nApiKey, fremd));
    const werte = {
      name: 'Kanzlei n8n',
      kind: 'SELF_HOSTED' as const,
      routingMode: 'EXPLICIT' as const,
      enabled: true,
      apiBaseUrl: API,
      signingSecretEncrypted: signatur,
      apiKeyEncrypted: apiKey,
    };
    await owner.n8nConnection.upsert({
      where: { tenantId },
      create: { tenantId, ...werte },
      update: werte,
    });
    await owner.n8nWebhookEndpoint.deleteMany({ where: { tenantId } });
    await owner.n8nWebhookEndpoint.create({
      data: {
        tenantId,
        connectionId: (await lies()).id,
        name: 'Route',
        productionUrl: 'https://n8n.kanzlei.example/webhook/route',
        enabled: true,
        verificationOk: true,
      },
    });
  });

  it('nennt der Seite den Zustand, ohne den Geheimtext mitzugeben', async () => {
    const seite = await N8nSettingsPage();
    expect(formularDaten(seite)).toMatchObject({
      hasSigningSecret: true,
      signingSecretUnreadable: true,
      hasApiKey: true,
      apiKeyUnreadable: true,
    });
    expect(JSON.stringify(seite)).not.toContain(signatur);
  });

  it('behält beide Geheimtexte und die Freigabe der Routen beim Ändern anderer Felder', async () => {
    const ergebnis = await saveN8nAction(null, await formular({ name: 'Umbenannt' }));
    expect(ergebnis).toMatchObject({ ok: true, message: 'Verbindung gespeichert.' });
    expect(await lies()).toMatchObject({
      name: 'Umbenannt',
      signingSecretEncrypted: signatur,
      apiKeyEncrypted: apiKey,
    });
    expect((await letztesAudit()).after).toMatchObject({
      signingSecret: '***',
      apiKey: '***',
      signingSecretChanged: false,
    });
    expect(await owner.n8nWebhookEndpoint.findFirstOrThrow({ where: { tenantId } })).toMatchObject({
      enabled: true,
      verificationOk: true,
    });
  });

  it('ersetzt nur das neu eingegebene Geheimnis', async () => {
    const eingabe = await formular({ hmacSecret: NEUES_SECRET, keepHmac: false });
    expect(await saveN8nAction(null, eingabe)).toMatchObject({ ok: true });
    const wert = await lies();
    expect(
      decryptSecret(wert.signingSecretEncrypted!, kontext(SECRET_SLOTS.n8nSigningSecret)),
    ).toBe(NEUES_SECRET);
    expect(wert.apiKeyEncrypted).toBe(apiKey);
    expect((await letztesAudit()).after).toMatchObject({ signingSecretChanged: true });
  });

  it('entfernt ein unlesbares Geheimnis nur auf ausdrücklichen Wunsch', async () => {
    expect(await saveN8nAction(null, await formular({ keepHmac: false }))).toMatchObject({
      ok: true,
    });
    expect(await lies()).toMatchObject({ signingSecretEncrypted: null, apiKeyEncrypted: apiKey });
    expect((await letztesAudit()).after).toMatchObject({
      signingSecret: null,
      signingSecretChanged: true,
    });
  });

  it('lässt den unlesbaren API-Key nicht zu einer anderen Instanz wechseln', async () => {
    const eingabe = await formular({ apiBaseUrl: 'https://andere.example/api/v1' });
    expect(await saveN8nAction(null, eingabe)).toMatchObject({
      ok: false,
      error: expect.stringContaining('zeigt auf eine andere n8n-Instanz'),
    });
    expect(await lies()).toMatchObject({ apiBaseUrl: API, apiKeyEncrypted: apiKey });
  });

  it('meldet beim API-Test den nicht lesbaren Schlüssel, ohne n8n anzusprechen', async () => {
    expect(await testN8nApiAction(null, await formular())).toMatchObject({
      ok: false,
      error: expect.stringContaining('nicht lesbar'),
    });
    expect(h.fetch).not.toHaveBeenCalled();
  });

  it('überschreibt eine unlesbare Alt-Konfiguration nicht mit leeren Geheimnissen', async () => {
    await owner.n8nWebhookEndpoint.deleteMany({ where: { tenantId } });
    await owner.n8nConnection.deleteMany({ where: { tenantId } });
    const value = {
      webhookBaseUrl: 'https://n8n.kanzlei.example/webhook',
      hmacEncrypted: signatur,
      apiBaseUrl: API,
      apiKeyEncrypted: apiKey,
    };
    await owner.tenantSetting.create({ data: { tenantId, key: 'integrations.n8n', value } });

    expect(await saveN8nAction(null, await formular())).toMatchObject({
      ok: false,
      error: expect.stringContaining('nicht lesbar'),
    });
    expect(await owner.n8nConnection.count({ where: { tenantId } })).toBe(0);
    expect(
      (await owner.tenantSetting.findFirstOrThrow({ where: { tenantId, key: 'integrations.n8n' } }))
        .value,
    ).toEqual(value);

    // Mit neu eingegebenen Geheimnissen löst die Verbindung den Alt-Eintrag ab.
    const neu = await formular({
      hmacSecret: NEUES_SECRET,
      keepHmac: false,
      apiKey: 'neuer-key',
      keepApiKey: false,
    });
    expect(await saveN8nAction(null, neu)).toMatchObject({ ok: true });
    expect(await owner.tenantSetting.count({ where: { tenantId } })).toBe(0);
    expect(decryptSecret((await lies()).apiKeyEncrypted!, kontext(SECRET_SLOTS.n8nApiKey))).toBe(
      'neuer-key',
    );
  });
});
