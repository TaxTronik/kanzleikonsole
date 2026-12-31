// Fachkatalog: ACCESS-TENANT-RLS-001
// Ein übernommener Portalprozess ohne jede Sitzung hält weder die Arbeit der Kanzlei noch den
// Restore-Drill auf.
import { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { rollenUrl } from '../testing/portalanmeldung';
import { portalwelt, type Portalwelt } from './angriff-portal-welt';

let welt: Portalwelt;
let kanzlei: Client;

beforeAll(async () => {
  welt = await portalwelt();
  kanzlei = new Client({ connectionString: rollenUrl('taxtronik_app') });
  await kanzlei.connect();
  await kanzlei.query(
    `SELECT set_config('app.current_tenant_id', $1, false), set_config('app.current_actor_id', $2, false),
            set_config('app.current_actor_type', 'STAFF', false), set_config('lock_timeout', '500ms', false)`,
    [welt.kanzlei, welt.person],
  );
});
afterAll(async () => {
  await kanzlei.end();
  await welt.schliessen();
});

describe('Portalprozess ohne Sitzung', () => {
  it('sperrt keinen Mandanten der Kanzlei', async () => {
    await welt.portal.query('BEGIN');
    try {
      await welt.portal.query(
        `SELECT set_config('app.portal_session', '', true), set_config('app.current_tenant_id', $1, true)`,
        [welt.kanzlei],
      );
      // Eine Abweisung ist ebenso gut.
      await welt.portal
        .query('SELECT app.lock_own_client($1, $2)', [welt.kanzlei, welt.fremdes.client])
        .catch(() => undefined);
      const frei = await kanzlei
        .query('SELECT 1 FROM client WHERE id = $1 FOR UPDATE', [welt.fremdes.client])
        .then(
          (r) => r.rowCount,
          (fehler: { code: string }) => fehler.code,
        );
      expect(frei).toBe(1);
    } finally {
      await welt.portal.query('ROLLBACK');
    }
  });

  it('meldet sich nicht an der Vorlage neuer Datenbanken an', async () => {
    const url = new URL(rollenUrl('taxtronik_portal'));
    url.pathname = '/template1';
    const c = new Client({ connectionString: url.toString() });
    const ergebnis = await c.connect().then(
      () => 'angemeldet',
      (fehler: { code: string }) => fehler.code,
    );
    await c.end().catch(() => undefined);
    expect(ergebnis).toBe('42501');
  });
});
