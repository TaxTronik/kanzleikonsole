// Fachkatalog: ACCESS-TENANT-RLS-001, AUDIT-HASH-CHAIN-001
// =============================================================================
// Ein übernommener Portalprozess hält Sperren. Die Kanzlei muss weiterlesen und
// weiterarbeiten können, auch wenn er seine Transaktion nie beendet.
// =============================================================================
import { setTimeout as pause } from 'node:timers/promises';
import { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { probesitzung, probesitzungenAnlegen, rollenUrl } from '../testing/portalanmeldung';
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

/** SQLSTATE der Kanzlei, während das Portal `sperre` in offener Transaktion hält; `null` = frei. */
async function kanzleiWaehrend(sperre: string, arbeit: string): Promise<string | null> {
  await welt.portal.query('BEGIN');
  try {
    // Eine abgewiesene Sperre ist genau der Sollzustand.
    await welt.portal.query(sperre).catch(() => undefined);
    await kanzlei.query('BEGIN');
    return await kanzlei.query(arbeit).then(
      () => null,
      (fehler: { code: string }) => fehler.code,
    );
  } finally {
    await kanzlei.query('ROLLBACK');
    await welt.portal.query('ROLLBACK');
  }
}

describe('Portalprozess ohne Kontext', () => {
  it.each(['document', 'bwa_plan', 'bwa_plan_line', 'tcms_portal_report'])(
    'hält die Kanzlei nicht vom Lesen aus %s ab',
    async (tabelle) => {
      expect(
        await kanzleiWaehrend(
          `LOCK TABLE public.${tabelle} IN ACCESS EXCLUSIVE MODE`,
          `SELECT 1 FROM public.${tabelle} LIMIT 1`,
        ),
      ).toBeNull();
    },
  );

  it('hält die Prüfkette einer Kanzlei nicht an', async () => {
    // Denselben Schlüssel sperrt jeder Protokolleintrag (packages/evidence, recorder.ts).
    const sperre = `SELECT pg_advisory_xact_lock(
      ('x' || encode(substr(sha256(convert_to('audit-chain:${welt.kanzlei}', 'UTF8')), 1, 8), 'hex'))::bit(64)::bigint)`;
    expect(await kanzleiWaehrend(sperre, sperre)).toBeNull();
  });

  it('steht mit vielen Transaktionen höchstens einmal vor der Kanzlei in der Prüfkette', async () => {
    const eintrag = (art: 'STAFF' | 'CLIENT_CONTACT', akteur: string) =>
      `SELECT app.audit_record('${welt.kanzlei}', '${art}', '${akteur}', 'client.update', 'client',
                               '${welt.eigenes.client}', NULL, NULL, NULL, NULL)`;
    await welt.admin.query(probesitzungenAnlegen('$1'), [welt.eigenes.kontakt]);
    const reihe = await Promise.all([1, 2, 3, 4].map(() => welt.weitereVerbindung()));
    for (const db of reihe) {
      await db.query(`SELECT set_config('app.portal_session', $1, false)`, [
        probesitzung(welt.eigenes.kontakt),
      ]);
      await db.query('BEGIN');
    }
    const [erste, ...folgende] = reihe;
    await erste!.query(eintrag('CLIENT_CONTACT', welt.eigenes.kontakt));
    // Alle übrigen stehen schon an, bevor die Kanzlei kommt, und beenden ihre Transaktion nie.
    const wartend = folgende.map((db) =>
      db.query(eintrag('CLIENT_CONTACT', welt.eigenes.kontakt)).catch(() => undefined),
    );
    await pause(200);
    const kanzleiEintrag = kanzlei.query(eintrag('STAFF', welt.person));
    await pause(100);
    await erste!.query('ROLLBACK');
    await expect(kanzleiEintrag).resolves.toMatchObject({ rowCount: 1 });
    await Promise.all(folgende.map((db) => db.end()));
    await Promise.all(wartend);
  });
});
