// `next dev` schreibt je Server Action ihre Argumente ins Terminal, bei der
// Anmeldung also E-Mail und Passwort im Klartext. Maßgeblich ist der Wert, den
// Next nach dem Mischen mit seinen Vorgaben verwendet (renderOpts
// .logServerFunctions = Boolean(logging.serverFunctions)).
import { fileURLToPath } from 'node:url';
import { PHASE_DEVELOPMENT_SERVER } from 'next/constants';
import loadConfig from 'next/dist/server/config';
import { defaultConfig } from 'next/dist/server/config-shared';
import { expect, it } from 'vitest';
import nextConfig from '../../next.config.mjs';

const WEB = fileURLToPath(new URL('../../', import.meta.url));

function logsServerFunctions(config: { logging?: false | { serverFunctions?: boolean } }): boolean {
  return typeof config.logging === 'object' && Boolean(config.logging.serverFunctions);
}

it('next dev protokolliert keine Argumente von Server Actions', async () => {
  // Ohne eigene Einstellung wären sie im Protokoll.
  expect(logsServerFunctions(defaultConfig)).toBe(true);
  const effective = await loadConfig(PHASE_DEVELOPMENT_SERVER, WEB, { customConfig: nextConfig });
  expect(logsServerFunctions(effective)).toBe(false);
});
