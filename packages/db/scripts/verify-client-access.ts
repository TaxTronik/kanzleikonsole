// =============================================================================
// pnpm verify:client-access [--alt <Datenbank>] [--json <Datei>] [--parallel <n>]
//                           [--minuten <n>] [--stichprobe <n>] [--vollstaendig]
// In einer Installation: ./taxtronik werkzeug client-access, mit denselben Angaben.
//
// Prüft je Person und Tabelle, ob die Datenbank genau das zeigt, was die Zugriffsregeln
// vorsehen, und nennt mit --alt, was sich gegenüber einer Kopie von vor der Änderung
// geändert hat (gleicher Server, gleiche Rollen). Liest nur und gibt nur Zahlen und
// Kennungen aus. Ablauf: docs/operations/day-2-operations.md, „Zugriff je Person prüfen“.
//
// DATABASE_URL (taxtronik_owner) liefert Personen und Soll, DATABASE_APP_URL die Sicht.
// Ende mit 0: wie vorgesehen; 1: jemand sieht zu viel oder zu wenig; 2: nicht geprüft.
// =============================================================================

import { writeFileSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import { resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { Client } from 'pg';
import { createPostgresAdapter } from '../src/prisma-adapter';
import { PrismaClient } from '../src/prisma-client';
import { vergleiche, type Vergleich } from './client-access-comparison';
import { ergebnisZeigen, hatAbweichung, kanzleiZeigen } from './client-access-report';

const STUNDE = 3_600_000;
const NICHT_GEPRUEFT = 2;
const MANDANTENGRENZE = '20261229100600_mandantengrenze_postausgang';

/** Woran die Prüfung scheitert, ohne dass etwas über den Zugriff gesagt wäre. */
class NichtPruefbar extends Error {}

function url(name: 'DATABASE_URL' | 'DATABASE_APP_URL', datenbank?: string): string {
  const wert = process.env[name];
  if (!wert) throw new NichtPruefbar(`${name} ist nicht gesetzt.`);
  if (!datenbank) return wert;
  const ziel = new URL(wert);
  ziel.pathname = `/${encodeURIComponent(datenbank)}`;
  return ziel.href;
}

function ganzeZahl(name: string, text: string | undefined, vorgabe: number): number {
  if (text === undefined) return vorgabe;
  const wert = Number(text);
  if (!Number.isInteger(wert) || wert < 1) {
    throw new NichtPruefbar(`--${name} erwartet eine ganze Zahl ab 1: ${text}`);
  }
  return wert;
}

const offen: Client[] = [];

async function lesend(connectionString: string, schnappschuss?: string): Promise<Client> {
  const db = new Client({ connectionString });
  await db.connect();
  offen.push(db);
  await db.query('BEGIN ISOLATION LEVEL REPEATABLE READ, READ ONLY');
  if (schnappschuss) await db.query(`SET TRANSACTION SNAPSHOT '${schnappschuss}'`);
  for (const einstellung of [
    'statement_timeout = 0',
    'transaction_timeout = 0',
    'idle_in_transaction_session_timeout = 0',
    // Viele kurze Abfragen: Übersetzen und Helfer kosten mehr, als sie bringen.
    'jit = off',
    'max_parallel_workers_per_gather = 0',
  ]) {
    await db.query(`SET LOCAL ${einstellung}`);
  }
  return db;
}

async function schnappschussVon(db: Client): Promise<string> {
  return (await db.query<{ id: string }>('SELECT pg_export_snapshot() AS id')).rows[0]!.id;
}

/** Mehrere Verbindungen der App-Rolle mit demselben Stand. */
async function appVerbindungen(anzahl: number, ziel: string, schnappschuss?: string) {
  const erste = await lesend(ziel, schnappschuss);
  const { rows } = await erste.query<{ frei: boolean }>(
    `SELECT NOT row_security_active('public.client'::regclass) AS frei`,
  );
  if (rows[0]!.frei) {
    throw new NichtPruefbar(
      'Für die Rolle aus DATABASE_APP_URL gelten die Zugriffsregeln der Datenbank nicht. Erwartet ist taxtronik_app.',
    );
  }
  const id = schnappschuss ?? (await schnappschussVon(erste));
  const weitere = Array.from({ length: anzahl - 1 }, () => lesend(ziel, id));
  return [erste, ...(await Promise.all(weitere))];
}

async function eigentuemerPruefen(owner: Client): Promise<void> {
  const { rows } = await owner.query<{ frei: boolean; aktuell: boolean }>(
    `SELECT NOT row_security_active('public.client'::regclass) AS frei,
            EXISTS (SELECT 1 FROM _prisma_migrations
                     WHERE migration_name = $1 AND finished_at IS NOT NULL) AS aktuell`,
    [MANDANTENGRENZE],
  );
  if (!rows[0]!.frei) {
    throw new NichtPruefbar(
      'Die Rolle aus DATABASE_URL sieht nicht alle Zeilen. Erwartet ist taxtronik_owner.',
    );
  }
  if (!rows[0]!.aktuell) {
    throw new NichtPruefbar(
      'Diese Datenbank ist noch auf einem Stand vor der Mandantengrenze. Erst das Update einspielen, dann prüfen.',
    );
  }
}

const beginn = Date.now();
const vergangen = () => Math.round((Date.now() - beginn) / 1000);

const melden = (text: string) => {
  const s = vergangen();
  console.error(`[${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}] ${text}`);
};

/** Die Fehler, die beim Einrichten vorkommen, in einem Satz. */
function erklaert(fehler: unknown): string {
  // Node bündelt gescheiterte Verbindungen und lässt den Text dann leer.
  const erster = fehler instanceof AggregateError ? (fehler.errors[0] as unknown) : fehler;
  if (!(erster instanceof Error)) return String(erster);
  const { code } = erster as { code?: string };
  if (code === '3D000') return `Die Datenbank gibt es auf diesem Server nicht: ${erster.message}`;
  if (code === '28P01') return `Die Anmeldung wurde abgewiesen: ${erster.message}`;
  if (code === 'ECONNREFUSED') return `Der Datenbankserver antwortet nicht: ${erster.message}`;
  return erster.message;
}

async function pruefen(): Promise<number> {
  const { values: optionen } = parseArgs({
    options: {
      alt: { type: 'string' },
      json: { type: 'string' },
      parallel: { type: 'string' },
      minuten: { type: 'string' },
      stichprobe: { type: 'string' },
      vollstaendig: { type: 'boolean' },
    },
  });
  // Der Datenbankserver läuft meist auf demselben Rechner; ihm bleibt die halbe Leistung.
  const kerne = Math.min(8, Math.max(2, Math.floor(availableParallelism() / 2)));
  const parallel = ganzeZahl('parallel', optionen.parallel, kerne);
  // pnpm wechselt in den Ordner des Pakets; gemeint ist der Ordner des Aufrufs.
  const json = optionen.json && resolve(process.env['INIT_CWD'] ?? '.', optionen.json);
  const stichprobe = ganzeZahl('stichprobe', optionen.stichprobe, 100);
  const minuten = ganzeZahl('minuten', optionen.minuten, 3);
  const zeit = optionen.vollstaendig ? Infinity : minuten * 60_000;
  if (new URL(url('DATABASE_URL')).pathname !== new URL(url('DATABASE_APP_URL')).pathname) {
    throw new NichtPruefbar('DATABASE_URL und DATABASE_APP_URL nennen verschiedene Datenbanken.');
  }
  const owner = await lesend(url('DATABASE_URL'));
  await eigentuemerPruefen(owner);
  const id = await schnappschussVon(owner);
  const neu = await appVerbindungen(parallel, url('DATABASE_APP_URL'), id);
  const alt = optionen.alt
    ? await appVerbindungen(parallel, url('DATABASE_APP_URL', optionen.alt))
    : undefined;
  const prisma = new PrismaClient({ adapter: createPostgresAdapter(url('DATABASE_URL')) });
  try {
    const ergebnisse = await prisma.$transaction(
      async (ownerTx) => {
        await ownerTx.$executeRawUnsafe('SET TRANSACTION READ ONLY');
        await ownerTx.$executeRawUnsafe(`SET TRANSACTION SNAPSHOT '${id}'`);
        // Die Zeit für weitere Kontakte verteilt sich nach deren Zahl.
        const kanzleien = await owner.query<{ id: string; anteil: number }>(
          `SELECT t.id, count(c.id)::float8 / greatest(1, sum(count(c.id)) OVER ()) AS anteil
             FROM tenant t LEFT JOIN client_contact c ON c.tenant_id = t.id AND c.active
            GROUP BY t.id ORDER BY t.id`,
        );
        const liste: Vergleich[] = [];
        for (const { id: kanzlei, anteil } of kanzleien.rows) {
          const vorgabe = { stichprobe, zeit: zeit * (anteil || 1), fortschritt: melden };
          liste.push(
            await vergleiche({ neu, owner, ownerTx, ...(alt ? { alt } : {}) }, kanzlei, vorgabe),
          );
        }
        return liste;
      },
      { isolationLevel: 'RepeatableRead', timeout: 24 * STUNDE, maxWait: 20_000 },
    );
    if (ergebnisse.length === 0) throw new NichtPruefbar('Diese Datenbank enthält keine Kanzlei.');
    if (json) writeFileSync(json, `${JSON.stringify(ergebnisse, null, 2)}\n`);
    const ausgabe = [
      ...ergebnisse.flatMap((v) => kanzleiZeigen(v, Boolean(alt))),
      ...ergebnisZeigen(ergebnisse, json),
    ];
    console.log(ausgabe.join('\n'));
    melden(`fertig, ${parallel} Verbindungen je Datenbank`);
    return ergebnisse.some(hatAbweichung) ? 1 : 0;
  } finally {
    await prisma.$disconnect();
  }
}

try {
  process.exitCode = await pruefen();
} catch (fehler) {
  console.log(
    `\nERGEBNIS: NICHT GEPRÜFT\n${erklaert(fehler)}\nÜber den Zugriff sagt das nichts. Ursache beheben und den Befehl wiederholen.`,
  );
  if (!(fehler instanceof NichtPruefbar)) console.error(fehler);
  process.exitCode = NICHT_GEPRUEFT;
} finally {
  await Promise.allSettled(offen.map((db) => db.end()));
}
