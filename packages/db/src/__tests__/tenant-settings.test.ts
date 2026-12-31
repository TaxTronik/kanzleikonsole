import { describe, expect, it, vi } from 'vitest';

import {
  deleteTenantSettingValue,
  loadTenantSettings,
  readTenantSettingValue,
  writeTenantSettingValue,
} from '../tenant-settings';
import { anwendungAbgewiesen } from '../testing/db-fehler';

function settingDb() {
  return {
    tenantSetting: {
      findUnique: vi.fn(),
      upsert: vi.fn(),
      deleteMany: vi.fn(),
    },
  };
}

describe('tenant_setting persistence primitive', () => {
  it('liest nur den JSON-Wert ueber den zusammengesetzten Tenant-Key', async () => {
    const db = settingDb();
    db.tenantSetting.findUnique.mockResolvedValue({ value: { enabled: true } });

    await expect(readTenantSettingValue(db as never, 'tenant-1', 'feature')).resolves.toEqual({
      enabled: true,
    });
    expect(db.tenantSetting.findUnique).toHaveBeenCalledWith({
      where: { tenantId_key: { tenantId: 'tenant-1', key: 'feature' } },
      select: { value: true },
    });
  });

  it('unterscheidet eine fehlende Zeile von gespeichertem JSON-null', async () => {
    const db = settingDb();
    db.tenantSetting.findUnique.mockResolvedValueOnce(null).mockResolvedValueOnce({ value: null });

    await expect(
      readTenantSettingValue(db as never, 'tenant-1', 'missing'),
    ).resolves.toBeUndefined();
    await expect(readTenantSettingValue(db as never, 'tenant-1', 'json-null')).resolves.toBeNull();
  });

  it('beantwortet Einzelabfragen aus einer Abfrage und lehnt nicht geladene Schluessel ab', async () => {
    const findMany = vi.fn().mockResolvedValue([
      { key: 'legal', value: { privacyUrl: 'https://example.test' } },
      { key: 'json-null', value: null },
    ]);
    const settings = await loadTenantSettings({ tenantSetting: { findMany } }, 'tenant-1', [
      'legal',
      'json-null',
      'missing',
    ]);

    await expect(readTenantSettingValue(settings, 'tenant-1', 'legal')).resolves.toEqual({
      privacyUrl: 'https://example.test',
    });
    await expect(readTenantSettingValue(settings, 'tenant-1', 'json-null')).resolves.toBeNull();
    await expect(readTenantSettingValue(settings, 'tenant-1', 'missing')).resolves.toBeUndefined();
    await anwendungAbgewiesen(() => readTenantSettingValue(settings, 'tenant-1', 'modules'), {
      meldung: 'modules wurde nicht geladen',
    });
    await anwendungAbgewiesen(() => readTenantSettingValue(settings, 'tenant-2', 'legal'), {
      meldung: 'legal wurde nicht geladen',
    });
    expect(findMany).toHaveBeenCalledTimes(1);
  });

  it('schreibt Create und Update mit identischem Wert und Bearbeiter', async () => {
    const db = settingDb();
    const value = { mode: 'STRICT' };

    await writeTenantSettingValue(db as never, {
      tenantId: 'tenant-1',
      key: 'policy',
      value,
      updatedBy: 'staff-1',
    });

    expect(db.tenantSetting.upsert).toHaveBeenCalledWith({
      where: { tenantId_key: { tenantId: 'tenant-1', key: 'policy' } },
      create: {
        tenantId: 'tenant-1',
        key: 'policy',
        value,
        updatedBy: 'staff-1',
      },
      update: { value, updatedBy: 'staff-1' },
    });
  });

  it('loescht idempotent anhand von Tenant und Key', async () => {
    const db = settingDb();
    await deleteTenantSettingValue(db as never, 'tenant-1', 'obsolete');
    expect(db.tenantSetting.deleteMany).toHaveBeenCalledWith({
      where: { tenantId: 'tenant-1', key: 'obsolete' },
    });
  });
});
