// Fachkatalog: TENANT-DISPLAY-NAME-001
// E21: Name der Instanz statt des Gattungsworts „Kanzlei“. Geprüft werden die
// zentrale Bereinigung (Rückfall, Steuerzeichen, Länge) und der Lesepfad über
// den Branding-Cache der Layout-Einstellungen.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  BRANDING_SETTING_KEY,
  INSTANZ_NAME_MAX_ZEICHEN,
  INSTANZ_NAME_RUECKFALL,
  brandingAnzeigename,
  instanzAnzeigename,
  instanzNameAusQuellen,
  leseInstanzNameTx,
} from '@taxtronik/db/instanz-name';

const m = vi.hoisted(() => ({
  withTenantContext: vi.fn(),
  tenantFindUnique: vi.fn(),
  settingFindUnique: vi.fn(),
  settingFindMany: vi.fn(),
}));

vi.mock('server-only', () => ({}));
vi.mock('@taxtronik/db/tenant-context', () => ({ withTenantContext: m.withTenantContext }));
vi.mock('@taxtronik/db', () => ({ withTenantContext: m.withTenantContext }));

import { readInstanzName, readInstanzNameTx } from '../instanz-name';
import { invalidateBrandingCache } from '../layout-settings';

const tx = {
  tenant: { findUnique: m.tenantFindUnique },
  tenantSetting: { findUnique: m.settingFindUnique, findMany: m.settingFindMany },
  staffUser: { findFirst: async () => null },
  clientContact: { findFirst: async () => null },
};

beforeEach(() => {
  vi.clearAllMocks();
  invalidateBrandingCache();
  m.withTenantContext.mockImplementation(async (_ctx: unknown, fn: (t: object) => unknown) =>
    fn(tx),
  );
  m.tenantFindUnique.mockResolvedValue({ name: 'Muster Steuerberatung' });
  m.settingFindUnique.mockResolvedValue(null);
  // Gespeichertes Branding mit eigenem Anzeigenamen: der Instanzname bleibt tenant.name.
  m.settingFindMany.mockResolvedValue([
    { key: 'branding', value: { displayName: 'Anderer Anzeigename', accentColor: '#112233' } },
  ]);
});

describe('instanzAnzeigename (E21, zentrale Quelle)', () => {
  it('gibt den gespeicherten Namen unverändert zurück', () => {
    expect(instanzAnzeigename('Muster Steuerberatung')).toBe('Muster Steuerberatung');
    expect(instanzAnzeigename('Muster & Partner mbB')).toBe('Muster & Partner mbB');
  });

  it.each([
    ['null', null],
    ['undefined', undefined],
    ['leer', ''],
    ['nur Leerraum', ' \t\n '],
    ['nur Steuer- und Bidi-Zeichen', '\u0000\u202E\u200B\uFEFF'],
  ])('fällt bei %s auf „Kanzlei“ zurück', (_fall, wert) => {
    expect(instanzAnzeigename(wert)).toBe(INSTANZ_NAME_RUECKFALL);
    expect(INSTANZ_NAME_RUECKFALL).toBe('Kanzlei');
  });

  it('zieht Leerraum und Zeilenumbrüche zu einem Leerzeichen zusammen und trimmt', () => {
    expect(instanzAnzeigename('  Muster\r\nSteuerberatung\t GmbH  ')).toBe(
      'Muster Steuerberatung GmbH',
    );
    expect(instanzAnzeigename('Muster\u00A0Steuerberatung')).toBe('Muster Steuerberatung');
  });

  it('entfernt Steuer-, Bidi- und Nullbreite-Zeichen (kein Header- oder Anzeige-Trick)', () => {
    expect(instanzAnzeigename('Muster\u202Egnutarebreuets')).toBe('Mustergnutarebreuets');
    expect(instanzAnzeigename('Muster\u0007 \u200BSteuerberatung')).toBe('Muster Steuerberatung');
    expect(instanzAnzeigename('Muster\u0085Steuerberatung')).toBe('MusterSteuerberatung');
  });

  it('lässt HTML- und Markdown-Zeichen als Text stehen; escapen ist Sache der Ausgabe', () => {
    expect(instanzAnzeigename('<b>Muster</b> **Steuer**')).toBe('<b>Muster</b> **Steuer**');
  });

  it('normalisiert auf NFC', () => {
    expect(instanzAnzeigename('Müller Steuerberatung')).toBe('Müller Steuerberatung');
  });

  it('behält einen Namen mit genau der Höchstlänge', () => {
    const genau = 'M'.repeat(INSTANZ_NAME_MAX_ZEICHEN);
    expect(instanzAnzeigename(genau)).toBe(genau);
    expect(INSTANZ_NAME_MAX_ZEICHEN).toBe(80);
  });

  it('kürzt längere Namen auf die Höchstlänge und endet mit „…“', () => {
    const lang = `${'Muster Steuerberatungsgesellschaft '.repeat(4)}mbH`;
    const ergebnis = instanzAnzeigename(lang);
    expect(Array.from(ergebnis)).toHaveLength(INSTANZ_NAME_MAX_ZEICHEN);
    expect(ergebnis.endsWith('…')).toBe(true);
    expect(ergebnis.startsWith('Muster Steuerberatungsgesellschaft Muster')).toBe(true);
  });

  it('kürzt nach Unicode-Codepunkten, ohne Ersatzpaare zu trennen', () => {
    const ergebnis = instanzAnzeigename('😀'.repeat(INSTANZ_NAME_MAX_ZEICHEN + 5));
    expect(Array.from(ergebnis)).toHaveLength(INSTANZ_NAME_MAX_ZEICHEN);
    expect(ergebnis).toBe(`${'😀'.repeat(INSTANZ_NAME_MAX_ZEICHEN - 1)}…`);
    expect(ergebnis).not.toMatch(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])/);
  });

  it('entfernt Leerraum vor der Auslassung', () => {
    const name = `${'A'.repeat(INSTANZ_NAME_MAX_ZEICHEN - 2)} B${'C'.repeat(10)}`;
    expect(instanzAnzeigename(name)).toBe(`${'A'.repeat(INSTANZ_NAME_MAX_ZEICHEN - 2)}…`);
  });
});

describe('instanzNameAusQuellen (eine Stelle für die Wahl der Quelle)', () => {
  it('nimmt tenant.name, auch wenn ein Branding-Anzeigename gespeichert ist', () => {
    expect(
      instanzNameAusQuellen({
        tenantName: 'Muster Steuerberatung',
        branding: { displayName: 'Anderer Anzeigename' },
      }),
    ).toBe('Muster Steuerberatung');
  });

  it('fällt ohne tenant.name auf „Kanzlei“ zurück, nicht auf das Branding', () => {
    expect(
      instanzNameAusQuellen({ tenantName: ' ', branding: { displayName: 'Anderer Anzeigename' } }),
    ).toBe('Kanzlei');
    expect(instanzNameAusQuellen({ tenantName: null, branding: undefined })).toBe('Kanzlei');
  });

  it('bereinigt über instanzAnzeigename', () => {
    expect(instanzNameAusQuellen({ tenantName: ' Muster\tSteuerberatung ', branding: null })).toBe(
      'Muster Steuerberatung',
    );
  });

  it('liest den Branding-Anzeigenamen nur aus einem Objekt mit Text', () => {
    expect(brandingAnzeigename({ displayName: 'Muster' })).toBe('Muster');
    expect(brandingAnzeigename({ displayName: 3 })).toBeNull();
    expect(brandingAnzeigename(['Muster'])).toBeNull();
    expect(brandingAnzeigename(undefined)).toBeNull();
    expect(BRANDING_SETTING_KEY).toBe('branding');
  });
});

describe('leseInstanzNameTx', () => {
  it('liest tenant.name und Branding des eigenen Tenants und bereinigt den Namen', async () => {
    m.tenantFindUnique.mockResolvedValue({ name: '  Muster\nSteuerberatung ' });
    m.settingFindUnique.mockResolvedValue({ value: { displayName: 'Anderer Anzeigename' } });
    await expect(leseInstanzNameTx(tx, 'tenant-a')).resolves.toBe('Muster Steuerberatung');
    expect(m.tenantFindUnique).toHaveBeenCalledWith({
      where: { id: 'tenant-a' },
      select: { name: true },
    });
    expect(m.settingFindUnique).toHaveBeenCalledWith({
      where: { tenantId_key: { tenantId: 'tenant-a', key: 'branding' } },
      select: { value: true },
    });
  });

  it('fällt ohne sichtbaren Tenant (RLS, fremder Tenant) auf „Kanzlei“ zurück', async () => {
    m.tenantFindUnique.mockResolvedValue(null);
    await expect(leseInstanzNameTx(tx, 'tenant-fremd')).resolves.toBe('Kanzlei');
  });
});

describe('readInstanzName / readInstanzNameTx (Web-App)', () => {
  const PORTAL = {
    tenantId: 'tenant-a',
    actorId: 'contact-a',
    actorType: 'CLIENT_CONTACT',
  } as const;

  it('nimmt tenant.name, nicht den Anzeigenamen des Brandings', async () => {
    await expect(readInstanzName(PORTAL)).resolves.toBe('Muster Steuerberatung');
  });

  it('bereinigt und kürzt auch auf diesem Weg (zentrale Funktion)', async () => {
    m.tenantFindUnique.mockResolvedValue({ name: `\u202E${'X'.repeat(200)}` });
    const name = await readInstanzName(PORTAL);
    expect(Array.from(name)).toHaveLength(INSTANZ_NAME_MAX_ZEICHEN);
    expect(name.startsWith('X')).toBe(true);
  });

  it('liest in einer offenen Transaktion über den Branding-Cache nur einmal je Fenster', async () => {
    await expect(readInstanzNameTx(tx as never, 'tenant-a')).resolves.toBe('Muster Steuerberatung');
    m.tenantFindUnique.mockResolvedValue({ name: 'Neuer Name' });
    await expect(readInstanzNameTx(tx as never, 'tenant-a')).resolves.toBe('Muster Steuerberatung');
    expect(m.tenantFindUnique).toHaveBeenCalledTimes(1);

    invalidateBrandingCache('tenant-a');
    await expect(readInstanzNameTx(tx as never, 'tenant-a')).resolves.toBe('Neuer Name');
  });

  it('fällt bei leerem tenant.name auf „Kanzlei“ zurück', async () => {
    m.tenantFindUnique.mockResolvedValue({ name: '   ' });
    await expect(readInstanzName(PORTAL)).resolves.toBe('Kanzlei');
  });
});
