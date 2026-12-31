// Fachkatalog: ACCESS-CLIENT-MODE-001
//
// Jede Seite mit einer Kennung in der Adresse beantwortet eine ungültige Kennung
// mit „nicht gefunden“ (oder der Umleitung ohne Zugriff), nicht mit der
// Fehlerseite. Die Testdatenbank verhält sich dabei wie PostgreSQL bei
// uuid-Spalten: Eine Abfrage mit der ungültigen Kennung schlägt fehl.
import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type { ReactElement } from 'react';
import { describe, expect, it, vi } from 'vitest';

const NICHT_GEFUNDEN = 'NEXT_HTTP_ERROR_FALLBACK;404';
const SEITE = 'Seite';
const UNGUELTIG = 'keine-kennung';
const MANDANT = '00000000-0000-4000-8000-00000000c1e1';

const h = vi.hoisted(() => {
  const session = {
    user: {
      tenantId: '00000000-0000-4000-8000-0000000000aa',
      staffId: '00000000-0000-4000-8000-0000000000bb',
      contactId: '00000000-0000-4000-8000-0000000000cc',
      clientId: '00000000-0000-4000-8000-00000000c1e1',
      roles: ['ADMIN'],
      permissions: [],
    },
  };
  const antwort = (modell: string, methode: string, args: unknown[]) => {
    const text = JSON.stringify(args, (_key, value: unknown) =>
      typeof value === 'bigint' ? String(value) : value,
    );
    if (text.includes('keine-kennung')) {
      throw new Error(`invalid input syntax for type uuid (${modell}.${methode})`);
    }
    if (modell === 'auditLog' && /"\d{20,}"/.test(text)) {
      throw new Error('value is out of range for type bigint');
    }
    if (modell === 'client' && /^find(Unique|First)/.test(methode)) return { vertraulich: false };
    if (/^(findMany|groupBy)$/.test(methode)) return [];
    if (methode === 'count') return 0;
    return null;
  };
  const tx = new Proxy({} as Record<string, unknown>, {
    get: (_ziel, modell: string | symbol) =>
      typeof modell === 'symbol'
        ? undefined // Akteurmarke der Transaktion (db/transaction-actor.ts)
        : modell.startsWith('$')
          ? async (...args: unknown[]) => antwort(modell, 'raw', args) ?? []
          : new Proxy({} as Record<string, unknown>, {
              get:
                (_modell, methode: string) =>
                async (...args: unknown[]) =>
                  antwort(modell, methode, args),
            }),
  });
  const withTenantContext = async (_ctx: unknown, run: (tx: unknown) => unknown) => run(tx);
  return { session, withTenantContext };
});

vi.mock('@taxtronik/db', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@taxtronik/db')>()),
  withTenantContext: h.withTenantContext,
}));
vi.mock('@taxtronik/db/tenant-context', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@taxtronik/db/tenant-context')>()),
  withTenantContext: h.withTenantContext,
}));
vi.mock('@/server/auth/staff', () => ({ staffAuth: async () => h.session }));
vi.mock('@/server/auth/fibu-auditor-page', () => ({
  requireFibuAuditorPage: async () => h.session,
}));
vi.mock('@/server/auth/staff-page', () => ({ requireStaffPage: async () => h.session }));
vi.mock('@/server/auth/portal', () => ({ portalAuth: async () => h.session }));
vi.mock('@/server/risk/availability', () => ({ isRiskLayerAvailable: async () => true }));
// Ohne Schreibrecht fragt die Rechteprüfung die Markierungen der Analyse ab.
vi.mock('@/server/auth/rbac', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/server/auth/rbac')>()),
  canWriteClientTx: async () => false,
}));
vi.mock('@/server/settings/module-page', () => ({ requireStaffModulePage: async () => ({}) }));
vi.mock('@/server/settings/portal-module-page', () => ({
  requirePortalModulePage: async () => ({}),
}));

import { PageNotFound } from '@/components/shown-client';

/** Kennungen des Tax-CMS sind keine UUIDs; diese Seiten prüfen sie mit den Schemas des Vertrags. */
const TCMS_KENNUNG = new Map([
  ['portal/(protected)/tcms/aufgaben/[id]/page.tsx', 'id'],
  ['staff/(protected)/clients/[id]/tcms/durchfuehrungen/[did]/page.tsx', 'did'],
  ['staff/(protected)/clients/[id]/tcms/feststellungen/[fid]/page.tsx', 'fid'],
]);
/** Kein Datenbankschlüssel: Prüftoken der Audit-Bestätigung. */
const KEINE_KENNUNG = new Set(['audit-verify/[token]/page.tsx']);

const APP = resolve(process.cwd(), 'src/app');
const seiten = (readdirSync(APP, { recursive: true }) as string[])
  .filter((datei) => /\[[^\]]+\]/.test(datei) && /[\\/]page\.tsx$/.test(datei))
  .map((datei) => datei.replaceAll('\\', '/'))
  .filter((datei) => !KEINE_KENNUNG.has(datei))
  .sort();

const kennungen = (seite: string) =>
  [...seite.matchAll(/\[([^\]]+)\]/g)].map((treffer) => treffer[1]!);

/** Je Seite: jede Kennung einzeln ungültig, ein übergeordneter Mandant sonst gültig. */
const faelle = seiten.flatMap((seite) =>
  kennungen(seite)
    .filter((name) => TCMS_KENNUNG.get(seite) !== name)
    .map((name) => [seite, name] as const),
);

type Seite = (props: object) => Promise<ReactElement<{ children?: ReactElement }>>;

async function oeffne(
  seite: string,
  params: Record<string, string>,
  searchParams: Record<string, string> = {},
): Promise<string> {
  const { default: Seite } = (await import(/* @vite-ignore */ join(APP, seite))) as {
    default: Seite;
  };
  return Seite({
    params: Promise.resolve(params),
    searchParams: Promise.resolve(searchParams),
  }).then(
    // Portalseiten setzen „nicht gefunden“ in ihre Hülle (components/portal-page.tsx).
    (element) => (element.props.children?.type === PageNotFound ? NICHT_GEFUNDEN : SEITE),
    (error: Error & { digest?: string }) => error.digest ?? `Fehler: ${error.message}`,
  );
}

describe('Kennungen in Seitenadressen', () => {
  it('findet die Seiten', () => expect(seiten.length).toBeGreaterThan(40));

  it.each(faelle)('%s: ungültige Kennung „%s“', { timeout: 60_000 }, async (seite, name) => {
    const ergebnis = await oeffne(
      seite,
      Object.fromEntries(kennungen(seite).map((k) => [k, k === name ? UNGUELTIG : MANDANT])),
    );
    // Ein unbekannter Mandant ist von einem gesperrten nicht zu unterscheiden.
    const mandant = name === 'id' && seite.startsWith('staff/(protected)/clients/');
    expect(ergebnis).toMatch(
      mandant ? /^NEXT_REDIRECT;.*\/staff\/clients\?denied=1/ : new RegExp(`^${NICHT_GEFUNDEN}$`),
    );
  });

  it.each([...TCMS_KENNUNG])('%s prüft „%s“ mit dem Schema des Tax-CMS', (seite, name) => {
    expect(readFileSync(join(APP, seite), 'utf8')).toMatch(
      new RegExp(`IdSchema\\.safeParse\\(${name}\\)`),
    );
  });

  it.each(['9'.repeat(30), '0x10', '-1', ' ', '1.5'])(
    'Audit-Eintrag: „%s“ ist keine laufende Nummer',
    async (id) => {
      expect(await oeffne('staff/(protected)/admin/audit/[id]/page.tsx', { id })).toBe(
        NICHT_GEFUNDEN,
      );
    },
  );

  it.each([
    ['knowledge', { cat: UNGUELTIG }],
    ['workflows', { clientId: UNGUELTIG }],
    ['absences/calendar', { weeks: UNGUELTIG }],
  ])('%s übergeht einen ungültigen Filter in der Adresse', async (seite, filter) => {
    expect(await oeffne(`staff/(protected)/${seite}/page.tsx`, {}, filter)).toBe(SEITE);
  });
});
