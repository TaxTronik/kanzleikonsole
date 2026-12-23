// Getrennte Domains für Kanzlei und Portal: Der Reverse-Proxy reicht nur die Pfade durch,
// die docs/operations/subdomain-trennung.md nennt; alles Übrige beantwortet er mit 404.
// Eine neue Seite außerhalb dieser Listen fiele erst im Betrieb auf.
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { REACHABILITY_PROBES } from '@/lib/reachable-refresh';

const SRC = join(dirname(fileURLToPath(import.meta.url)), '..');
const PUBLIC = join(SRC, '../public');
const doc = readFileSync(join(SRC, '../../../docs/operations/subdomain-trennung.md'), 'utf8');

/** Pfadliste eines Caddy-Matchers; `*` steht dort nur am Ende. */
function reaches(matcher: string): (path: string) => boolean {
  const list = new RegExp(`@${matcher} path (.+)`, 'u').exec(doc)?.[1]?.trim().split(/\s+/u) ?? [];
  expect(list.length).toBeGreaterThan(5);
  return (path) =>
    list.some((entry) =>
      entry.endsWith('*') ? path.startsWith(entry.slice(0, -1)) : path === entry,
    );
}
const staff = reaches('staffPaths');
const portal = reaches('portalPaths');

/** Nur von innen aufgerufen: Healthcheck des Containers und Statusseite der Anmeldung. */
const INTERNAL = new Set(['/api/live', '/api/health/detail']);

const ENTRY = /^(?:page\.tsx|route\.tsx?|icon\.svg)$/u;
function paths(directory: string, prefix: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    if (entry.isDirectory()) {
      if (entry.name.startsWith('__')) return [];
      const group = entry.name.startsWith('(');
      return paths(join(directory, entry.name), group ? prefix : `${prefix}/${entry.name}`);
    }
    if (!ENTRY.test(entry.name)) return [];
    return [entry.name === 'icon.svg' ? `${prefix}/icon.svg` : prefix || '/'];
  });
}
/** Dateien aus `public`; die Ausweiserkennung legt erst der Build dort ab. */
const files = readdirSync(PUBLIC, { recursive: true, withFileTypes: true })
  .filter((entry) => entry.isFile())
  .map((entry) => `/${relative(PUBLIC, join(entry.parentPath, entry.name)).replaceAll('\\', '/')}`);
const identityAssets = /target = path\.resolve\([\s\S]*?'\.\.\/public(\/[\w-]+)'/u.exec(
  readFileSync(join(SRC, '../scripts/prepare-identity-assets.mjs'), 'utf8'),
)?.[1];

const all = [...new Set(paths(join(SRC, 'app'), ''))].filter((path) => !INTERNAL.has(path));

describe('dokumentierte Pfadlisten der getrennten Domains', () => {
  it('reichen jede Seite und Route der App auf einer der beiden Domains durch', () => {
    expect(all.length).toBeGreaterThan(200);
    expect(all.filter((path) => !staff(path) && !portal(path))).toEqual([]);
  });

  it('trennen Kanzlei und Portal', () => {
    const surface = (name: string) =>
      all.filter((path) => path.startsWith(`/${name}/`) || path.startsWith(`/api/${name}/`));
    expect(surface('staff').filter((path) => !staff(path) || portal(path))).toEqual([]);
    expect(surface('portal').filter((path) => !portal(path) || staff(path))).toEqual([]);
  });

  it('reichen gemeinsame Dateien samt Ausweiserkennung auf beiden Domains durch', () => {
    expect(files).toContain('/.well-known/security.txt');
    expect(identityAssets).toBe('/identity-assets');
    const shared = [
      ...files,
      `${identityAssets}/ocr-worker.js`,
      `${identityAssets}/wasm/kern.wasm`,
    ];
    expect(shared.filter((path) => !staff(path) || !portal(path))).toEqual([]);
  });

  it('nennen öffentliche Seiten dort, wohin ihre Links zeigen', () => {
    const domains = (path: string) => [staff(path) && 'staff', portal(path) && 'portal'];
    // Neue Prüfer-Links nennen das Portal, früher kopierte noch die Kanzlei-Adresse.
    expect(domains('/audit-verify/kennung')).toEqual(['staff', 'portal']);
    for (const path of ['/gwg-onboarding', '/poa/sign', '/payroll/employee']) {
      expect(domains(path), path).toEqual([false, 'portal']);
    }
    // Client-IP-Prüfung beim Deploy über NEXTAUTH_URL.
    expect(staff('/api/health/client-ip')).toBe(true);
  });

  it('lassen die Erreichbarkeitsprüfung vor dem Nachladen auf beiden Domains zu', () => {
    expect(staff(REACHABILITY_PROBES.staff)).toBe(true);
    expect(portal(REACHABILITY_PROBES.portal)).toBe(true);
    for (const path of Object.values(REACHABILITY_PROBES)) {
      expect(existsSync(join(SRC, 'app', path, 'route.ts')), path).toBe(true);
    }
  });
});
