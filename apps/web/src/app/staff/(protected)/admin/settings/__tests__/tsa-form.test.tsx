// Fachkatalog: AUDIT-RFC3161-ANCHOR-001
//
// Die TSA-Einstellung nennt die tatsächlich genutzte Zeitstempelstelle, auch
// wenn die Kanzlei nichts gespeichert hat, und belegt keine andere vor.
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { TSA_PROVIDERS } from '@taxtronik/evidence';

const h = vi.hoisted(() => ({ setting: undefined as unknown }));
vi.mock('../actions', () => ({ saveTsaAction: vi.fn(), testTsaAction: vi.fn() }));
vi.mock('@taxtronik/db', () => ({
  withTenantContext: (_ctx: unknown, run: (tx: object) => unknown) => run({}),
}));
vi.mock('@taxtronik/db/tenant-settings', () => ({
  readTenantSettingValue: async () => h.setting,
  writeTenantSettingValue: vi.fn(),
}));

import { readTsaSettings } from '@/server/settings/tsa';
import { TsaForm } from '../tsa-form';

const CTX = { tenantId: 'tenant-1', actorId: 'staff-1', actorType: 'STAFF' as const };

/** Formular aus dem Stand, den die Einstellungsseite über readTsaSettings liest. */
async function render(
  setting: { providerId: string; customUrl: string } | undefined,
  envUrl: string,
  production = true,
): Promise<string> {
  h.setting = setting;
  const { config, active } = await readTsaSettings(CTX, envUrl);
  return renderToStaticMarkup(
    <TsaForm initial={config} active={active} providers={TSA_PROVIDERS} production={production} />,
  );
}

/** Wert des ausgewählten Anbieters; `null`, wenn keiner ausgewählt ist. */
function checkedProvider(html: string): string | null {
  const inputs = html.match(/<input[^>]*type="radio"[^>]*>/g) ?? [];
  const checked = inputs.filter((input) => / checked=""/.test(input));
  expect(checked.length).toBeLessThanOrEqual(1);
  return checked[0] ? (/ value="([^"]*)"/.exec(checked[0])?.[1] ?? '') : null;
}

describe('TsaForm: aktuell genutzte Zeitstempelstelle', () => {
  it('nennt ohne gespeicherte Auswahl die Adresse der Betriebsumgebung', async () => {
    const html = await render(undefined, 'https://tsa.example.test/tsr');
    expect(html).toContain('<strong>Vorgabe der Betriebsumgebung</strong>');
    expect(html).toContain('https://tsa.example.test/tsr');
  });

  it('belegt neben einer Vorgabe der Umgebung keinen anderen Anbieter vor', async () => {
    // Vorher war GlobalSign angekreuzt: Speichern ohne Änderung hätte die Stelle gewechselt.
    expect(checkedProvider(await render(undefined, 'https://tsa.example.test/tsr'))).toBe('');
    expect(checkedProvider(await render(undefined, ''))).toBe('globalsign');
    const stored = { providerId: 'freetsa', customUrl: '' };
    expect(checkedProvider(await render(stored, 'https://tsa.example.test/tsr'))).toBe('freetsa');
  });

  it('bezeichnet die Vorgabe in Produktion nicht als unzulässig', async () => {
    const html = await render(undefined, 'https://tsa.example.test/tsr');
    expect(html).not.toContain('nicht zulässig');
    expect(html).toContain('In Produktion lässt sich nur ein Anbieter speichern.');
    expect(await render(undefined, '', false)).toContain('stempelt die Entwicklungsumgebung lokal');
  });

  it('zeigt weder Zugangsdaten noch Parameter der Adresse', async () => {
    const html = await render(
      undefined,
      'https://nutzer:ge%40heim@tsa.example.test/tsr?token=geheim#rest',
    );
    expect(html).toContain('https://tsa.example.test/tsr');
    expect(html).not.toMatch(/heim|token|nutzer|rest"/);
  });

  it('nennt ohne Auswahl und Umgebung die Standardvorgabe', async () => {
    const html = await render(undefined, '');
    expect(html).toContain('<strong>Standardvorgabe</strong>');
    expect(html).not.toContain('<strong>Vorgabe der Betriebsumgebung</strong>');
  });

  it('zeigt mit gespeicherter Auswahl keinen Hinweis auf eine Vorgabe', async () => {
    const html = await render(
      { providerId: 'freetsa', customUrl: '' },
      'https://tsa.example.test/tsr',
    );
    expect(html).not.toContain('Keine eigene Auswahl gespeichert');
    expect(html).not.toContain('tsa.example.test');
  });
});
