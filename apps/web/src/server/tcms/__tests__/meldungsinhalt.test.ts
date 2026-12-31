// Fachkatalog: TCMS-NACHWEIS-001
import { beforeEach, expect, it, vi } from 'vitest';

const env = vi.hoisted(() => ({
  AUTH_SECRET: 'synthetic-portal-secret-with-at-least-32-chars',
  SECRET_BOX_KEY: 'synthetic-secret-box-key-with-at-least-32-chars' as string | undefined,
}));
vi.mock('@taxtronik/config', () => ({ env }));

import { decryptSecret } from '@taxtronik/crypto';
import { inhaltEntschluesseln, inhaltVerschluesseln } from '../portal/meldungsinhalt';

const [KANZLEI, MELDUNG, ANDERE] = ['1', '2', '3'].map(
  (ziffer) => `${ziffer.repeat(8)}-1111-4111-8111-111111111111`,
) as [string, string, string];
const KLARTEXT = '{"titel":"Beispiel"}';
const PORTAL = env.AUTH_SECRET;

beforeEach(() => {
  Object.assign(env, { AUTH_SECRET: PORTAL, SECRET_BOX_KEY: undefined });
});

it('gibt den Inhalt nur derselben Meldung derselben Kanzlei wieder heraus', () => {
  const wert = inhaltVerschluesseln(KANZLEI, MELDUNG, KLARTEXT);
  expect(wert).toMatch(/^v3:[0-9a-f]{16}:/);
  expect(wert).not.toContain('Beispiel');
  expect(inhaltEntschluesseln(KANZLEI, MELDUNG, wert)).toBe(KLARTEXT);
  expect(() => inhaltEntschluesseln(KANZLEI, ANDERE, wert)).toThrow();
  expect(() => inhaltEntschluesseln(ANDERE, MELDUNG, wert)).toThrow();
  const veraendert = `${wert.slice(0, -4)}AAAA`;
  expect(() => inhaltEntschluesseln(KANZLEI, MELDUNG, veraendert)).toThrow();
});

it('hängt allein am Anmeldegeheimnis des Portals und ist kein Wert der Secret-Box', () => {
  const wert = inhaltVerschluesseln(KANZLEI, MELDUNG, KLARTEXT);
  const kontext = {
    tenantId: KANZLEI,
    scope: `tcms_portal_report/${MELDUNG}`,
    field: 'payload_enc',
  };
  // Auch wenn beide Prozesse dasselbe Geheimnis tragen.
  env.SECRET_BOX_KEY = PORTAL;
  expect(() => decryptSecret(wert, kontext)).toThrow(/nicht konfiguriert/);
  env.SECRET_BOX_KEY = 'synthetic-secret-box-key-with-at-least-32-chars';
  expect(inhaltEntschluesseln(KANZLEI, MELDUNG, wert)).toBe(KLARTEXT);
  env.AUTH_SECRET = 'synthetic-other-secret-with-at-least-32-chars';
  expect(() => inhaltEntschluesseln(KANZLEI, MELDUNG, wert)).toThrow(/passt nicht/);
});
