// Fachkatalog: ACCESS-TENANT-RLS-001
// Der Einstieg des Workers (start.ts) in Produktion: Ohne die vorgesehenen Datenbankrollen lädt
// er keine Job-Module und endet mit Code 1. Ports 1 und 2 ersetzen ein fehlendes Redis.
import { spawn, type ChildProcess } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';
import { mitAdminVerbindung } from '@taxtronik/db/testing/admin-verbindung';
import { dbSuite } from '@taxtronik/db/testing/db-suite';
import { rollenUrl } from '@taxtronik/db/testing/portalanmeldung';
import { afterEach, expect, it, vi } from 'vitest';

const STARK = 'nur-fuer-tests-erzeugt-0123456789abcdef';
const umgebung = (): Record<string, string> => ({
  PATH: process.env['PATH']!,
  NODE_ENV: 'production',
  DATABASE_URL: rollenUrl('taxtronik_owner'),
  DATABASE_APP_URL: rollenUrl('taxtronik_app'),
  DATABASE_DRILL_URL: rollenUrl('taxtronik_drill'),
  REDIS_URL: 'redis://127.0.0.1:1',
  REDIS_PORTAL_URL: 'redis://127.0.0.1:2',
  AUTH_SECRET: `kanzlei-${STARK}`,
  SECRET_BOX_KEY: `box-${STARK}`,
  PORTAL_PUBLIC_URL: 'https://portal.example.de',
  S3_ENDPOINT: 'http://127.0.0.1:1',
  S3_ACCESS_KEY: 'storage-access-key',
  S3_SECRET_KEY: `storage-${STARK}`,
  SMTP_HOST: '127.0.0.1',
  SMTP_PORT: '1',
  SMTP_FROM: 'noreply@example.de',
});

dbSuite('Start des Workers in Produktion', { timeout: 120_000 }, () => {
  let worker: ChildProcess | undefined;
  afterEach(() => worker?.kill('SIGKILL'));

  function starte(aenderung: Record<string, string> = {}) {
    const kind = spawn(process.execPath, ['--import', 'tsx', 'src/start.ts'], {
      cwd: fileURLToPath(new URL('../..', import.meta.url)),
      env: { ...umgebung(), ...aenderung } as unknown as NodeJS.ProcessEnv,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    worker = kind;
    const lauf = { ausgabe: '', ende: once(kind, 'exit') };
    for (const strom of [kind.stdout, kind.stderr]) {
      strom.setEncoding('utf8').on('data', (teil: string) => (lauf.ausgabe += teil));
    }
    return lauf;
  }

  it('läuft mit den eigenen Rollen an', async () => {
    const lauf = starte();
    await vi.waitFor(() => expect(lauf.ausgabe).toContain('worker: starting'), 60_000);
  });

  it('endet mit einer anderen Rolle, bevor ein Job-Modul geladen ist', async () => {
    const rolle = `taxtronik_probe_${randomBytes(4).toString('hex')}`;
    await mitAdminVerbindung((admin) =>
      admin.$executeRawUnsafe(`CREATE ROLE "${rolle}" LOGIN PASSWORD '${rolle}'`),
    );
    try {
      for (const feld of ['DATABASE_APP_URL', 'DATABASE_URL']) {
        const lauf = starte({ [feld]: rollenUrl(rolle) });
        expect(await lauf.ende, feld).toEqual([1, null]);
        expect(lauf.ausgabe, feld).toContain(`angemeldet ist er als ${rolle}`);
        // Die Warteschlangen melden ihr fehlendes Redis, sobald sie geladen sind.
        expect(lauf.ausgabe, feld).not.toMatch(/worker: starting|redis/i);
      }
    } finally {
      await mitAdminVerbindung((admin) => admin.$executeRawUnsafe(`DROP ROLE "${rolle}"`));
    }
  });

  it('endet mit fremden Zugängen', async () => {
    const lauf = starte({ PORTAL_AUTH_SECRET: `portal-${STARK}` });
    expect(await lauf.ende).toEqual([1, null]);
    expect(lauf.ausgabe).toContain('PORTAL_AUTH_SECRET darf hier nicht gesetzt sein');
  });
});
