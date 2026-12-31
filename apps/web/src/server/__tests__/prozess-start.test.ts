import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { pruefeProzessmanifest } from '../prozess-start';

let ordner: string;
beforeEach(() => {
  ordner = mkdtempSync(join(tmpdir(), 'prozess-start-'));
  mkdirSync(join(ordner, '.next/server'), { recursive: true });
  vi.stubEnv('NODE_ENV', 'production');
  vi.stubEnv('TAXTRONIK_PROZESS', 'portal');
});
afterEach(() => {
  rmSync(ordner, { recursive: true, force: true });
  vi.unstubAllEnvs();
});

const manifest = (inhalt: object) =>
  writeFileSync(
    join(ordner, '.next/server/server-reference-manifest.json'),
    JSON.stringify(inhalt),
  );

it('nimmt das Manifest des eigenen Prozesses an', async () => {
  manifest({ prozess: 'portal', node: {} });
  await expect(pruefeProzessmanifest(ordner)).resolves.toBe('portal');
});

it('bricht bei einem fremden, ungeteilten oder fehlenden Manifest ab', async () => {
  await expect(pruefeProzessmanifest(ordner)).rejects.toThrow(/ENOENT/u);
  manifest({ prozess: 'kanzlei', node: {} });
  await expect(pruefeProzessmanifest(ordner)).rejects.toThrow(/start\.mjs/u);
  manifest({ node: {} });
  await expect(pruefeProzessmanifest(ordner)).rejects.toThrow(/start\.mjs/u);
});

it('bricht ohne Rolle ab', async () => {
  manifest({ prozess: 'portal', node: {} });
  vi.stubEnv('TAXTRONIK_PROZESS', undefined);
  await expect(pruefeProzessmanifest(ordner)).rejects.toThrow(/TAXTRONIK_PROZESS/u);
});
