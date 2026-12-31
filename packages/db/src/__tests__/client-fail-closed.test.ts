// =============================================================================
// Fail-closed RLS-Backstop des App-DB-Clients (reiner Logik-Test, kein Postgres)
//
// Sicherheitsinvariant: Der App-Client (Request-Pfad) darf NIEMALS still auf die
// Owner-Verbindung (DATABASE_URL, BYPASSRLS) zurückfallen. Sonst läge jede
// Tenant-Query ohne RLS-Filter offen → Cross-Tenant-Leak, § 203 StGB.
//
// Dieser Bug existierte real (buildClient() fiel auf DATABASE_URL zurück) und
// wäre von den RLS-Integrationstests NICHT gefangen worden, weil die ihre
// Clients selbst konstruieren. Daher dieser deterministische Guard.
// =============================================================================

import { describe, it, expect } from 'vitest';
import { resolveAppDatasourceUrl, type AppDatasourceEnv } from '../app-client';

const APP_URL = 'postgresql://taxtronik_app:pw@db:5432/taxtronik?schema=public';
const OWNER_URL = 'postgresql://taxtronik:pw@db:5432/taxtronik?schema=public';

/** Umgebung, die auch die Owner-Verbindung kennt; der App-Client darf sie nicht lesen. */
const mitOwner = (env: AppDatasourceEnv): AppDatasourceEnv =>
  Object.assign({ DATABASE_URL: OWNER_URL }, env);

describe('resolveAppDatasourceUrl — fail-closed RLS-Backstop', () => {
  it('Produktion ohne DATABASE_APP_URL: wirft (kein Owner-Fallback)', () => {
    expect(() => resolveAppDatasourceUrl(mitOwner({ NODE_ENV: 'production' }))).toThrow(
      /DATABASE_APP_URL/,
    );
  });

  it('Produktion ohne beide URLs: wirft ebenfalls', () => {
    expect(() => resolveAppDatasourceUrl({ NODE_ENV: 'production' })).toThrow(/DATABASE_APP_URL/);
  });

  it.each(['development', 'test', undefined])(
    'NODE_ENV=%s ohne DATABASE_APP_URL: kein Rückfall auf die Owner-URL',
    (nodeEnv) => {
      expect(resolveAppDatasourceUrl(mitOwner({ NODE_ENV: nodeEnv }))).toBeUndefined();
    },
  );

  it.each(['production', 'development', 'test', undefined])(
    'NODE_ENV=%s mit beiden URLs: nutzt die App-URL',
    (nodeEnv) => {
      const env = mitOwner({ NODE_ENV: nodeEnv, DATABASE_APP_URL: APP_URL });
      expect(resolveAppDatasourceUrl(env)).toBe(APP_URL);
    },
  );
});
