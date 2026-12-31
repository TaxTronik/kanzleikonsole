// Fachkatalog: ACCESS-TENANT-RLS-001, AUDIT-HASH-CHAIN-001
// =============================================================================
// Ein Portalprozess, der mitten in einer Transaktion stehen bleibt, hält ihre Sperren. Die
// Vorgaben seiner Rolle beenden sie, bevor die Kanzlei nach ihren 5 s aufgibt.
// =============================================================================
import { setTimeout as pause } from 'node:timers/promises';
import { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { buildAppClient } from '../app-client';
import type { PrismaClient } from '../client';
import { CANONICAL_ROLE_SETTINGS } from '../restore-security';
import { TX_OPTIONS } from '../tenant-context';
import { alsPortalkontakt, portalClient, rollenUrl } from '../testing/portalanmeldung';
import { portalwelt, type Portalwelt } from './angriff-portal-welt';

let welt: Portalwelt;
let portal: PrismaClient;
let eigentuemer: PrismaClient;
let kanzlei: Client;
beforeAll(async () => {
  welt = await portalwelt();
  portal = portalClient();
  eigentuemer = buildAppClient({ DATABASE_APP_URL: process.env['DATABASE_URL']! });
  kanzlei = new Client({ connectionString: rollenUrl('taxtronik_app') });
  await kanzlei.connect();
  await kanzlei.query(
    `SELECT set_config('app.current_tenant_id', $1, false), set_config('app.current_actor_id', $2, false),
            set_config('app.current_actor_type', 'STAFF', false)`,
    [welt.kanzlei, welt.person],
  );
});
afterAll(async () => {
  await Promise.all([kanzlei.end(), portal.$disconnect(), eigentuemer.$disconnect()]);
  await welt.schliessen();
});

const eintrag = (art: 'STAFF' | 'CLIENT_CONTACT', akteur: string) =>
  `SELECT app.audit_record('${welt.kanzlei}', '${art}', '${akteur}', 'client.update', 'client',
                           '${welt.eigenes.client}', NULL, NULL, NULL, NULL)::text`;
const vorgabe = (name: string) =>
  Number.parseInt(
    CANONICAL_ROLE_SETTINGS.find((v) => v.role === 'taxtronik_portal' && v.name === name)!.value,
  ) * 1_000;

describe('Hängende Transaktion des Portals', () => {
  it('endet vor der Geduld der Kanzlei, eine arbeitende erst nach der des Portals', () => {
    const geduld = CANONICAL_ROLE_SETTINGS.find((v) => v.role === 'taxtronik_app')!;
    expect(geduld).toMatchObject({ name: 'lock_timeout', value: '5s' });
    expect(vorgabe('idle_in_transaction_session_timeout')).toBeLessThan(5_000);
    expect(vorgabe('transaction_timeout')).toBeGreaterThan(TX_OPTIONS.timeout);
  });

  // Eine Grenze am Client überstimmte die Vorgabe der Rolle.
  it('gilt auf der Verbindung, die das Portal benutzt', async () => {
    await expect(
      portal.$queryRaw`SELECT current_setting('lock_timeout') AS sperre,
                              current_setting('idle_in_transaction_session_timeout') AS stillstand,
                              current_setting('transaction_timeout') AS transaktion`,
    ).resolves.toEqual([{ sperre: '5s', stillstand: '4s', transaktion: '20s' }]);
  });

  it('gibt die Prüfkette frei, während die Kanzlei auf ihren Eintrag wartet', async () => {
    let haelt!: () => void;
    const gehalten = new Promise<void>((weiter) => (haelt = weiter));
    let kanzleiFertig!: () => void;
    const fertig = new Promise<void>((weiter) => (kanzleiFertig = weiter));
    const haengt = alsPortalkontakt(portal, eigentuemer, welt.eigenes.kontakt, async (tx) => {
      await tx.$executeRawUnsafe(eintrag('CLIENT_CONTACT', welt.eigenes.kontakt));
      haelt();
      // Der Prozess steht: Es folgt keine Anweisung mehr.
      await Promise.race([fertig, pause(12_000)]);
      await tx.$queryRaw`SELECT 1`;
    }).then(
      () => 'abgeschlossen',
      () => 'beendet',
    );
    await gehalten;
    const beginn = Date.now();
    try {
      await expect(kanzlei.query(eintrag('STAFF', welt.person))).resolves.toMatchObject({
        rowCount: 1,
      });
    } finally {
      kanzleiFertig();
    }
    // Ohne die Vorgabe scheiterte der Eintrag nach 5 s; sofort gelänge er nur ohne Sperre.
    expect(Date.now() - beginn).toBeGreaterThan(2_000);
    await expect(haengt).resolves.toBe('beendet');
  }, 30_000);
});
