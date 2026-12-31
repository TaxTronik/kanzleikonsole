import type { Prisma } from '@prisma/client';
import { isContactTransaction } from './transaction-actor';

/**
 * Kleinster gemeinsamer Persistenzbaustein fuer `tenant_setting`.
 *
 * Der Aufrufer bleibt fuer Tenant-Kontext/RLS, Validierung, Normalisierung und
 * gegebenenfalls Verschluesselung verantwortlich. Hier wird ausschliesslich
 * das immer gleiche zusammengesetzte Key-/Upsert-Protokoll gekapselt.
 *
 * Die Tabelle traegt auch Zugangsdaten. Ein Kontakt des Portals liest deshalb ueber
 * `app.portal_settings` mit fester Schluesselliste; jeder andere Schluessel ist ein Fehler
 * (ACCESS-TENANT-RLS-001).
 */
export interface TenantSettingReader {
  tenantSetting: {
    findUnique(args: {
      where: { tenantId_key: { tenantId: string; key: string } };
      select: { value: true };
    }): Promise<{ value: unknown } | null>;
  };
}

export interface TenantSettingWriter {
  tenantSetting: {
    upsert(args: {
      where: { tenantId_key: { tenantId: string; key: string } };
      create: {
        tenantId: string;
        key: string;
        value: Prisma.InputJsonValue;
        updatedBy?: string;
      };
      update: { value: Prisma.InputJsonValue; updatedBy?: string };
    }): Promise<unknown>;
  };
}

export interface TenantSettingDeleter {
  tenantSetting: {
    deleteMany(args: { where: { tenantId: string; key: string } }): Promise<unknown>;
  };
}

async function readPortalSettings(
  db: object,
  keys: readonly string[],
): Promise<Array<{ key: string; value: unknown }>> {
  return (db as Pick<Prisma.TransactionClient, '$queryRaw'>).$queryRaw`
    SELECT key, value FROM app.portal_settings(${[...keys]}::text[])`;
}

export async function readTenantSettingValue(
  db: TenantSettingReader,
  tenantId: string,
  key: string,
): Promise<unknown | undefined> {
  if (isContactTransaction(db)) return (await readPortalSettings(db, [key]))[0]?.value;
  const row = await db.tenantSetting.findUnique({
    where: { tenantId_key: { tenantId, key } },
    select: { value: true },
  });
  return row?.value;
}

export interface TenantSettingBatchReader {
  tenantSetting: {
    findMany(args: {
      where: { tenantId: string; key: { in: string[] } };
      select: { key: true; value: true };
    }): Promise<Array<{ key: string; value: unknown }>>;
  };
}

/**
 * Liest mehrere Schluessel eines Tenants mit EINER Abfrage. Fehlende Schluessel
 * fehlen in der Map, genau wie `readTenantSettingValue` dann `undefined` liefert.
 */
export async function readTenantSettingValues(
  db: TenantSettingBatchReader,
  tenantId: string,
  keys: readonly string[],
): Promise<Map<string, unknown>> {
  if (keys.length === 0) return new Map();
  const rows = isContactTransaction(db)
    ? await readPortalSettings(db, keys)
    : await db.tenantSetting.findMany({
        where: { tenantId, key: { in: [...keys] } },
        select: { key: true, value: true },
      });
  return new Map(rows.map((row) => [row.key, row.value]));
}

/**
 * Liest mehrere Schluessel mit EINER Abfrage und beantwortet daraus die Einzelabfragen der
 * Leser (`readLegalTx`, `getSmtpStatusTx`, ...). Ein nicht geladener Schluessel ist ein Fehler
 * und nie „nicht gesetzt“. Gilt fuer die Transaktion, in der er entstand; nicht aufbewahren.
 */
export async function loadTenantSettings(
  db: TenantSettingBatchReader,
  tenantId: string,
  keys: readonly string[],
): Promise<TenantSettingReader> {
  const values = await readTenantSettingValues(db, tenantId, keys);
  return {
    tenantSetting: {
      findUnique: async ({ where: { tenantId_key: gefragt } }) => {
        if (gefragt.tenantId !== tenantId || !keys.includes(gefragt.key)) {
          throw new Error(`Einstellung ${gefragt.key} wurde nicht geladen.`);
        }
        return values.has(gefragt.key) ? { value: values.get(gefragt.key) } : null;
      },
    },
  };
}

export interface WriteTenantSettingInput {
  tenantId: string;
  key: string;
  /** Domain interfaces are accepted after their owning module normalized them. */
  value: Prisma.InputJsonValue | object;
  updatedBy?: string | null;
}

export async function writeTenantSettingValue(
  db: TenantSettingWriter,
  input: WriteTenantSettingInput,
): Promise<void> {
  const updatedBy = input.updatedBy ?? undefined;
  const value = input.value as Prisma.InputJsonValue;
  await db.tenantSetting.upsert({
    where: { tenantId_key: { tenantId: input.tenantId, key: input.key } },
    create: {
      tenantId: input.tenantId,
      key: input.key,
      value,
      updatedBy,
    },
    update: { value, updatedBy },
  });
}

export async function deleteTenantSettingValue(
  db: TenantSettingDeleter,
  tenantId: string,
  key: string,
): Promise<void> {
  await db.tenantSetting.deleteMany({ where: { tenantId, key } });
}
