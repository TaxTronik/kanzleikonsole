// =============================================================================
// pnpm verify:client-access [--alt <Datenbank>] [--json <Datei>]
//
// Vergleicht je Person und Tabelle, was die Datenbank zeigt, mit der Regel der Anwendung
// und, mit --alt, mit einer Kopie von vor der Änderung (gleicher Server, gleiche Rollen).
// Liest nur und gibt nur Zahlen und Kennungen aus. Ablauf: docs/operations/day-2-operations.md,
// „Zugriff je Person prüfen“.
//
// DATABASE_URL (taxtronik_owner) liefert Personen und Soll, DATABASE_APP_URL die Sicht.
// Ende mit 1, wenn jemand zu viel sieht oder etwas verloren hat.
// =============================================================================

import { writeFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { Client } from 'pg';
import { createPostgresAdapter } from '../src/prisma-adapter';
import { PrismaClient } from '../src/prisma-client';
import {
  FRISTEN_UND_AUFGABEN,
  vergleiche,
  type Messwert,
  type Vergleich,
} from './client-access-comparison';

const STUNDE = 3_600_000;
/** Mehr Befunde je Kanzlei stehen nur in der Datei. */
const HOECHSTENS = 50;

function url(name: 'DATABASE_URL' | 'DATABASE_APP_URL', datenbank?: string): string {
  const wert = process.env[name];
  if (!wert) {
    console.error(`[verify:client-access] ${name} nicht gesetzt.`);
    process.exit(2);
  }
  if (!datenbank) return wert;
  const ziel = new URL(wert);
  ziel.pathname = `/${encodeURIComponent(datenbank)}`;
  return ziel.href;
}

async function lesend(connectionString: string, schnappschuss?: string): Promise<Client> {
  const db = new Client({ connectionString });
  await db.connect();
  await db.query('BEGIN ISOLATION LEVEL REPEATABLE READ, READ ONLY');
  if (schnappschuss) await db.query(`SET TRANSACTION SNAPSHOT '${schnappschuss}'`);
  await db.query('SET LOCAL statement_timeout = 0');
  return db;
}

const summe = (werte: Messwert[], welche: 'alt' | 'neu' | 'soll') =>
  werte.reduce((bisher, w) => bisher + (w[welche]?.anzahl ?? 0), 0);

const wer = (m: { konto: string; person: string }) => `${m.konto} ${m.person}`.trim();

function jePerson(v: Vergleich): void {
  for (const person of new Set(v.messwerte.map((m) => m.person))) {
    const werte = v.messwerte.filter((m) => m.person === person);
    const fristen = werte.filter((m) => FRISTEN_UND_AUFGABEN.includes(m.tabelle));
    const mitAlt = werte.some((m) => m.alt);
    const zahlen = [
      ...(mitAlt ? [`alt ${summe(werte, 'alt')}`] : []),
      `neu ${summe(werte, 'neu')}`,
      ...(werte.some((m) => m.soll) ? [`Soll ${summe(werte, 'soll')}`] : []),
      ...(mitAlt
        ? [`Fristen und Aufgaben alt ${summe(fristen, 'alt')}, neu ${summe(fristen, 'neu')}`]
        : []),
    ];
    console.log(`  ${wer(werte[0]!)}: ${zahlen.join(', ')}`);
  }
}

function zeigen(v: Vergleich): void {
  console.log(
    `\nKanzlei ${v.kanzlei}: Modus ${v.modus}, ${v.personen} Personen, ${v.tabellen} Tabellen`,
  );
  jePerson(v);
  for (const b of v.befunde.slice(0, HOECHSTENS)) {
    console.log(
      `  FEHLER ${b.art}: ${wer(b)} ${b.tabelle}, ${b.anzahl} Zeilen: ${b.kennungen.join(' ')}`,
    );
  }
  if (v.befunde.length > HOECHSTENS) {
    console.log(`  und ${v.befunde.length - HOECHSTENS} weitere Befunde, vollständig mit --json`);
  }
  if (v.zugewiesen.length > 0) {
    console.log('  Zugewiesen, Mandant aber nicht zugänglich (je Zeile entscheiden):');
    for (const z of v.zugewiesen) {
      console.log(`    ${z.person} ${z.bezug} ${z.kennung}, Mandant ${z.mandanten.join(' ')}`);
    }
  }
}

const { values: optionen } = parseArgs({
  options: { alt: { type: 'string' }, json: { type: 'string' } },
});

const prisma = new PrismaClient({ adapter: createPostgresAdapter(url('DATABASE_URL')) });
const owner = await lesend(url('DATABASE_URL'));
const { rows: schnappschuss } = await owner.query<{ id: string }>(
  'SELECT pg_export_snapshot() AS id',
);
const id = schnappschuss[0]!.id;
const neu = await lesend(url('DATABASE_APP_URL'), id);
const alt = optionen.alt ? await lesend(url('DATABASE_APP_URL', optionen.alt)) : undefined;
try {
  const ergebnisse = await prisma.$transaction(
    async (ownerTx) => {
      await ownerTx.$executeRawUnsafe('SET TRANSACTION READ ONLY');
      await ownerTx.$executeRawUnsafe(`SET TRANSACTION SNAPSHOT '${id}'`);
      const kanzleien = await owner.query<{ id: string }>('SELECT id FROM tenant ORDER BY id');
      const liste: Vergleich[] = [];
      for (const kanzlei of kanzleien.rows) {
        liste.push(await vergleiche({ neu, owner, ownerTx, ...(alt ? { alt } : {}) }, kanzlei.id));
      }
      return liste;
    },
    { isolationLevel: 'RepeatableRead', timeout: STUNDE, maxWait: 20_000 },
  );
  ergebnisse.forEach(zeigen);
  if (optionen.json) writeFileSync(optionen.json, `${JSON.stringify(ergebnisse, null, 2)}\n`);
  const befunde = ergebnisse.flatMap((v) => v.befunde).length;
  console.log(`\n${befunde === 0 ? 'Bestanden' : `${befunde} Befunde`}.`);
  process.exitCode = befunde === 0 ? 0 : 1;
} finally {
  await Promise.all([owner.end(), neu.end(), alt?.end(), prisma.$disconnect()]);
}
