// =============================================================================
// Mandanten-Cockpit-Layout pro Tenant — 12-Spalten Grid analog Dashboard
//
// Statt nur einer Reihenfolge speichert das Layout konkrete X/Y/W/H-Positionen
// pro Block. Admin editiert per Drag-and-Drop + Resize unter
// /staff/admin/settings/modules; Änderung gilt für alle Mitarbeiter (Tenant-
// global, anders als das pro-User Dashboard).
//
// Module-Toggles (modules.ts) entscheiden weiterhin OB ein Block gerendert
// wird — dieses Layout entscheidet nur WO. Position bleibt erhalten, wenn ein
// Modul vorübergehend deaktiviert ist. Aus dem Layout entfernte Blöcke merkt
// sich die Einstellung in `hidden`.
// =============================================================================

import type { TxClient } from '@taxtronik/db';
import type { TenantContext } from '@taxtronik/db';
import { readTenantSettingValue, writeTenantSettingValue } from '@taxtronik/db/tenant-settings';
import {
  ALL_CLIENT_BLOCKS,
  BLOCK_SIZE,
  DEFAULT_CLIENT_LAYOUT,
  type ClientBlockKey,
  type ClientGridItem,
  type ClientLayoutConfig,
} from './client-layout-shared';
import { readLayoutSettingsSource, SETTING_KEY_CLIENT_LAYOUT as KEY } from './layout-settings';

export {
  ALL_CLIENT_BLOCKS,
  BLOCK_SIZE,
  CLIENT_BLOCK_LABELS,
  DEFAULT_CLIENT_LAYOUT,
} from './client-layout-shared';
export type { ClientBlockKey, ClientGridItem, ClientLayoutConfig } from './client-layout-shared';

/**
 * Gespeicherte Form. `hidden` nennt die bewusst entfernten Blöcke; ein Block,
 * der weder hier noch in `items` steht, kam erst nach dem Speichern hinzu.
 * Ältere Layouts kennen das Feld nicht.
 */
interface StoredClientLayout extends ClientLayoutConfig {
  hidden: ClientBlockKey[];
}

function isClientBlock(id: unknown): id is ClientBlockKey {
  return (ALL_CLIENT_BLOCKS as unknown[]).includes(id);
}

/** Bekannte Blöcke mit vollständiger Position, jeder höchstens einmal. */
function validItems(items: readonly unknown[]): ClientGridItem[] {
  const valid: ClientGridItem[] = [];
  for (const raw of items) {
    if (!raw || typeof raw !== 'object') continue;
    const { id, x, y, w, h } = raw as Record<string, unknown>;
    if (!isClientBlock(id) || valid.some((item) => item.id === id)) continue;
    valid.push({
      id,
      x: Number(x ?? 0),
      y: Number(y ?? 0),
      w: Number(w ?? BLOCK_SIZE[id].w),
      h: Number(h ?? BLOCK_SIZE[id].h),
    });
  }
  return valid;
}

/** Seit dem Speichern hinzugekommene Blöcke unten anhängen. */
function appendBlocks(items: ClientGridItem[], added: ClientBlockKey[]): ClientGridItem[] {
  const maxY = items.reduce((acc, it) => Math.max(acc, it.y + it.h), 0);
  return [
    ...items,
    ...added.map((id, i) => {
      const def = BLOCK_SIZE[id];
      return {
        id,
        x: def.w >= 12 ? 0 : (i % 2) * 6,
        y: maxY + Math.floor(i / 2) * def.h,
        w: def.w,
        h: def.h,
      };
    }),
  ];
}

function fromStored(value: unknown): ClientLayoutConfig {
  const stored = (value ?? {}) as { items?: unknown; hidden?: unknown };
  // Legacy-Format (alte order-Variante) oder unbekannt → Default
  if (!Array.isArray(stored.items)) return DEFAULT_CLIENT_LAYOUT;

  const items = validItems(stored.items);
  const present = new Set(items.map((item) => item.id));
  const missing = ALL_CLIENT_BLOCKS.filter((key) => !present.has(key));

  if (Array.isArray(stored.hidden)) {
    const hidden = new Set<unknown>(stored.hidden);
    return {
      items: appendBlocks(
        items,
        missing.filter((key) => !hidden.has(key)),
      ),
    };
  }

  // Ohne `hidden` stammt das Layout aus einer früheren Version. Fehlen dort
  // mehr als zwei Blöcke, ist der Standard sauberer als ein Mix mit
  // überlappenden Positionen.
  return missing.length > 2 ? DEFAULT_CLIENT_LAYOUT : { items: appendBlocks(items, missing) };
}

export async function readClientLayoutTx(
  tx: TxClient,
  tenantId: string,
): Promise<ClientLayoutConfig> {
  return clientLayoutFromSetting(await readTenantSettingValue(tx, tenantId, KEY));
}

function clientLayoutFromSetting(value: unknown): ClientLayoutConfig {
  return value === undefined ? DEFAULT_CLIENT_LAYOUT : fromStored(value);
}

/** Anordnung für eine Person der Kanzlei; je Anfrage mit den Layout-Einstellungen gelesen. */
export async function readClientLayout(
  ctx: TenantContext & { actorType: 'STAFF' },
): Promise<ClientLayoutConfig> {
  return clientLayoutFromSetting((await readLayoutSettingsSource(ctx)).clientLayout);
}

/**
 * AUDIT-HASH-CHAIN-001: use the caller transaction to commit setting and audit together.
 * Liefert den gespeicherten Stand; Blöcke, die in `cfg` fehlen, gelten als entfernt.
 */
export async function writeClientLayoutTx(
  tx: TxClient,
  ctx: TenantContext,
  cfg: ClientLayoutConfig,
): Promise<StoredClientLayout> {
  const items = validItems(cfg.items);
  const stored: StoredClientLayout = {
    items,
    hidden: ALL_CLIENT_BLOCKS.filter((key) => !items.some((item) => item.id === key)),
  };
  await writeTenantSettingValue(tx, {
    tenantId: ctx.tenantId,
    key: KEY,
    value: stored as object,
    updatedBy: ctx.actorId,
  });
  return stored;
}
