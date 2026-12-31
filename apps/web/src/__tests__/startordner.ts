// Kleinstmöglicher Standalone-Ordner mit dem echten Einstieg (start.ts): Was er startet, gibt
// der Test als `server.js` vor.
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { buendleStart, trenne } from '../../scripts/prozesse-trennen.mjs';

/** `eintraege`: Pfad im Ordner und Inhalt, Objekte als JSON. */
export function neuerOrdner(eintraege: Record<string, unknown>): string {
  const app = realpathSync(mkdtempSync(join(tmpdir(), 'prozesse-')));
  for (const [pfad, inhalt] of Object.entries({
    'package.json': { type: 'module' },
    '.next/BUILD_ID': 'kennung',
    '.next/prerender-manifest.json': { version: 4, routes: {} },
    '.next/server/server-reference-manifest.js': 'ungeteilt',
    ...eintraege,
  })) {
    mkdirSync(dirname(join(app, pfad)), { recursive: true });
    writeFileSync(join(app, pfad), typeof inhalt === 'string' ? inhalt : JSON.stringify(inhalt));
  }
  return app;
}

/** Fertiger Startordner; start.mjs lädt je Prozess `serverJs`. */
export async function startordner(serverJs: string): Promise<string> {
  const app = neuerOrdner({
    '.next/server/server-reference-manifest.json': { node: {}, edge: {} },
    '.next/server/app-paths-manifest.json': {},
    'server.js': serverJs,
  });
  await buendleStart(join(app, 'start.mjs'));
  trenne(app);
  // Der Standalone-Ordner bringt pg mit; hier ist es das des Datenbankpakets.
  const { resolve } = createRequire(
    new URL('../../../../packages/db/package.json', import.meta.url),
  );
  mkdirSync(join(app, 'node_modules'));
  symlinkSync(dirname(resolve('pg/package.json')), join(app, 'node_modules/pg'));
  return app;
}

export const loesche = (ordner: string): void => rmSync(ordner, { recursive: true, force: true });
