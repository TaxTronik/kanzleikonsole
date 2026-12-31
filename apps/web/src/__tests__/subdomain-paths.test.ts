// Getrennte Domains für Kanzlei und Portal: Der Reverse-Proxy wählt nach der Adresse den
// Prozess, die Pfade trennen die Prozesse selbst (lib/prozess-routen.ts). Geprüft wird das
// Caddy-Beispiel aus docs/operations/subdomain-trennung.md; die nginx-Vorlage prüft
// scripts/tests/nginx-template.test.mjs, das verwaltete Traefik traefik-upload.test.mjs.
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import type { Prozess } from '@/lib/prozess';
import { pfadZuEintrag, prozessFuer } from '@/lib/prozess-routen';
import { REACHABILITY_PROBES } from '@/lib/reachable-refresh';

const SRC = join(dirname(fileURLToPath(import.meta.url)), '..');
const PUBLIC = join(SRC, '../public');
const doc = readFileSync(join(SRC, '../../../docs/operations/subdomain-trennung.md'), 'utf8');

const caddy = /```caddy\n(staff\.[\s\S]+?)```/u.exec(doc)?.[1] ?? '';
const PORTS: Record<string, Prozess> = { '3000': 'kanzlei', '3001': 'portal' };

/** Prozess, an den das Beispiel einen Pfad der Adresse leitet. */
function ziel(domain: 'staff' | 'portal', pfad: string): Prozess | undefined {
  const block = new RegExp(`^${domain}\\.\\S+ \\{\\n([\\s\\S]*?)^\\}`, 'mu').exec(caddy)?.[1] ?? '';
  const regeln = [
    ...block.matchAll(/(?:handle (?:(\/\S*)\* )?\{\s*)?reverse_proxy 127\.0\.0\.1:(\d+)/gu),
  ];
  const regel = regeln.find(([, praefix]) => praefix === undefined || pfad.startsWith(praefix));
  return PORTS[regel?.[2] ?? ''];
}

const pfade = readdirSync(join(SRC, 'app'), { recursive: true, withFileTypes: true })
  .filter((datei) => datei.isFile() && /^(?:page|route)\.tsx?$/u.test(datei.name))
  .map((datei) => relative(join(SRC, 'app'), datei.parentPath).replaceAll('\\', '/'))
  .map((ordner) => pfadZuEintrag(`/${ordner ? `${ordner}/` : ''}page`));

describe('Adressen von Kanzlei und Portal im dokumentierten Proxy', () => {
  it('leiten jede Seite und Route an den Prozess, der sie bedient', () => {
    const von = (prozess: string) => pfade.filter((pfad) => prozessFuer(pfad) === prozess);
    expect(von('kanzlei').length).toBeGreaterThan(150);
    expect(von('portal').length).toBeGreaterThan(50);
    expect(von('kanzlei').filter((pfad) => ziel('staff', pfad) !== 'kanzlei')).toEqual([]);
    expect(von('portal').filter((pfad) => ziel('portal', pfad) !== 'portal')).toEqual([]);
    // Bereitschaft und Startseite beantwortet unter jeder Adresse deren eigener Prozess.
    expect(von('beide').filter((pfad) => ziel('staff', pfad) !== 'kanzlei')).toEqual([]);
    expect(von('beide').filter((pfad) => ziel('portal', pfad) !== 'portal')).toEqual([]);
  });

  it('führen den Prüflink unter der Portaladresse zur Kanzlei, sonst keinen ihrer Wege', () => {
    const beimPortal = pfade.filter((pfad) => ziel('portal', pfad) === 'kanzlei');
    expect(beimPortal).toEqual(['/audit-verify/[token]']);
    // Früher kopierte Prüflinks nennen noch die Kanzleiadresse.
    expect(ziel('staff', '/audit-verify/kennung')).toBe('kanzlei');
  });

  it('bekommen gemeinsame Dateien samt Ausweiserkennung aus beiden Prozessen', () => {
    /** Dateien aus `public`; die Ausweiserkennung legt erst der Build dort ab. */
    const dateien = readdirSync(PUBLIC, { recursive: true, withFileTypes: true })
      .filter((datei) => datei.isFile())
      .map((datei) => relative(PUBLIC, join(datei.parentPath, datei.name)))
      .map((pfad) => `/${pfad.replaceAll('\\', '/')}`);
    expect(dateien).toContain('/.well-known/security.txt');
    const ausweise = /target = path\.resolve\([\s\S]*?'\.\.\/public(\/[\w-]+)'/u.exec(
      readFileSync(join(SRC, '../scripts/prepare-identity-assets.mjs'), 'utf8'),
    )?.[1];
    expect(ausweise).toBe('/identity-assets');
    const alle = [...dateien, `${ausweise}/ocr-worker.js`, `${ausweise}/wasm/kern.wasm`];
    expect(alle.filter((pfad) => prozessFuer(pfad) !== 'beide')).toEqual([]);
  });

  it('erreichen die Erreichbarkeitsprüfung vor dem Nachladen im eigenen Prozess', () => {
    expect(prozessFuer(REACHABILITY_PROBES.staff)).toBe('kanzlei');
    expect(prozessFuer(REACHABILITY_PROBES.portal)).toBe('portal');
    for (const pfad of Object.values(REACHABILITY_PROBES)) {
      expect(existsSync(join(SRC, 'app', pfad, 'route.ts')), pfad).toBe(true);
    }
  });
});
