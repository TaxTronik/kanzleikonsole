// Fachkatalog: FIBU-PORTAL-001, ACCESS-TENANT-RLS-001
// K-N01: Profilwechsel in einem zweiten Tab. Die Portal-Sitzung gilt für alle
// Tabs; der erste zeigt weiter den früheren Mandanten. Jede Aktion der Mandantin
// verlangt deshalb als erstes Argument den angezeigten Mandanten und vergleicht
// ihn mit der Sitzung. Die Aktionen kommen aus dem Verzeichnis, nicht aus einer
// Liste: Eine neue Aktion ohne Abgleich macht diesen Test rot.
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { PROFILE_SWITCHED } from '@/lib/shown-client';

const h = vi.hoisted(() => ({
  withTenantContext: vi.fn(),
  /** Schreib-, Lauf- oder Leselimit, je nach Aktion. */
  limit: vi.fn(),
  rufe: vi.fn(),
}));

vi.mock('server-only', () => ({}));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));
vi.mock('next/headers', () => ({ headers: async () => new Headers() }));
vi.mock('@/server/logger', () => ({ log: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));
vi.mock('@/server/actions/audit', () => ({ audit: vi.fn() }));
vi.mock('@/server/auth/staff', () => ({
  staffAuth: async () => null,
  fibuAuditorAuth: async () => null,
}));
vi.mock('@/server/auth/portal', () => ({
  portalAuth: async () => ({
    user: { tenantId: 'tenant', contactId: 'kontakt-b', clientId: 'mandant-b' },
  }),
}));
vi.mock('@taxtronik/db/tenant-context', () => ({ withTenantContext: h.withTenantContext }));
vi.mock('@/server/rate-limit', () => ({
  checkPortalWriteLimit: h.limit,
  checkPortalRunLimit: h.limit,
  checkPortalAnswerLimit: h.limit,
  checkPortalReadLimit: h.limit,
}));
vi.mock('@/server/settings/modules', async (original) => ({
  ...(await original<typeof import('@/server/settings/modules')>()),
  assertModuleEnabled: async () => undefined,
}));
vi.mock('@/server/fibu/dienst', async (original) => ({
  ...(await original<typeof import('@/server/fibu/dienst')>()),
  fibuClient: () => ({ rufe: h.rufe }),
  assertFibuAktivTx: async () => undefined,
}));
vi.mock('@/server/fibu/akteur', async (original) => ({
  ...(await original<typeof import('@/server/fibu/akteur')>()),
  portalAkteurTx: async () => ({
    tnt: 'tenant',
    sub: 'kontakt-b',
    knd: 'MANDANT',
    nam: 'Anna Muster',
    cli: { id: 'mandant-b' },
  }),
}));

type Aktion = (...argumente: unknown[]) => Promise<{ ok: boolean; error?: string }>;

const BEREICH = fileURLToPath(new URL('..', import.meta.url));
const VERZEICHNIS = join(BEREICH, '_aktionen');

/** Dateien mit Server-Actions unter /portal/taxone, relativ zum Bereich. */
const DATEIEN = readdirSync(BEREICH, { recursive: true, withFileTypes: true })
  .filter((eintrag) => eintrag.isFile() && /\.tsx?$/.test(eintrag.name))
  .map((eintrag) => join(eintrag.parentPath, eintrag.name))
  .filter((pfad) => !pfad.includes('__tests__'))
  .filter((pfad) => /^\s*['"]use server['"]/m.test(readFileSync(pfad, 'utf8')))
  .map((pfad) => relative(BEREICH, pfad).replaceAll('\\', '/'))
  .sort();

const AKTIONEN: Array<[string, Aktion]> = [];
for (const datei of readdirSync(VERZEICHNIS).sort()) {
  const name = datei.replace(/\.ts$/, '');
  if (!DATEIEN.includes(`_aktionen/${datei}`)) continue;
  const modul = (await import(`../_aktionen/${name}.ts`)) as Record<string, unknown>;
  for (const [aktion, wert] of Object.entries(modul)) {
    AKTIONEN.push([`${name}.${aktion}`, wert as Aktion]);
  }
}

beforeEach(() => {
  vi.clearAllMocks();
  h.limit.mockResolvedValue({ ok: true });
  h.withTenantContext.mockImplementation(async (_ctx: unknown, fn: (tx: unknown) => unknown) =>
    fn({}),
  );
  h.rufe.mockResolvedValue({ daten: {}, requestId: 'r', status: 200 });
});

it('erfasst alle Server-Actions von taxone im Portal', () => {
  expect(DATEIEN.filter((datei) => !/^_aktionen\/[a-z]+\.ts$/.test(datei))).toEqual([]);
  expect(DATEIEN).toHaveLength(5);
  expect(AKTIONEN.length).toBeGreaterThan(64);
  expect(AKTIONEN.filter(([, aktion]) => typeof aktion !== 'function')).toEqual([]);
});

describe.each(AKTIONEN)('%s', (_name, aktion) => {
  it.each<[string, unknown[]]>([
    ['einen anderen Mandanten zeigt', ['mandant-a', new FormData()]],
    ['keinen Mandanten mitsendet', []],
    ['einen leeren Wert sendet', ['', new FormData()]],
    ['nur die Eingabe sendet', [{ name: 'Beispiel GmbH' }]],
  ])('schreibt nichts, wenn die Seite %s', async (_lage, argumente) => {
    expect(await aktion(...argumente)).toEqual({ ok: false, error: PROFILE_SWITCHED });
    expect(h.limit).not.toHaveBeenCalled();
    expect(h.withTenantContext).not.toHaveBeenCalled();
    expect(h.rufe).not.toHaveBeenCalled();
  });

  it('arbeitet für den angezeigten Mandanten der Sitzung', async () => {
    const ergebnis = await aktion('mandant-b', new FormData());
    expect(ergebnis.error).not.toBe(PROFILE_SWITCHED);
  });
});
