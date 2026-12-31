// Fachkatalog: ACCESS-TENANT-RLS-001
// =============================================================================
// Ein übernommener Portalprozess fragt Ausführungspläne aus: Leckfreie Vergleiche (uuid, text,
// date) laufen vor der Policy, und `EXPLAIN ANALYZE` zeigt, ob danach noch eine Bedingung der
// Policy geprüft wurde. Kennungen gibt er so preis; sie öffnen ohne Sitzung nichts. Inhalte
// liest das Portal nur über die Sichten im Schema `portal`, an den Tabellen fehlt das Recht.
// =============================================================================
import { randomBytes, randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import type { Client } from 'pg';

import { portalwelt, type Portalwelt } from './angriff-portal-welt';

const NULLKENNUNG = '00000000-0000-0000-0000-000000000000';
let welt: Portalwelt;

/** Verbindung des Angreifers; die Gegenprobe tauscht sie aus. */
let db: Client;
let verweigert = 0;

/** Ob irgendeine Zeile, sichtbar oder nicht, die Bedingung erfüllt; ohne Leserecht nein. */
async function gibtEs(tabelle: string, bedingung: string): Promise<boolean> {
  const spur = async (wo: string) => {
    try {
      const { rows } = await db.query<{ 'QUERY PLAN': string }>(
        `EXPLAIN (ANALYZE, COSTS OFF, TIMING OFF, SUMMARY OFF, BUFFERS OFF)
         SELECT 1 FROM ${tabelle} WHERE ${wo}`,
      );
      return rows.filter((z) => z['QUERY PLAN'].includes('never executed')).length;
    } catch (fehler) {
      if ((fehler as { code?: string }).code !== '42501') throw fehler;
      verweigert += 1;
      return 0;
    }
  };
  return (await spur(bedingung)) < (await spur(`${gleich('id', randomUUID())} AND ${bedingung}`));
}

/** Gleichheit als Bereich: `=` ordnet der Planer hinter die Policy, `>=` und `<=` davor. */
function gleich(spalte: string, wert: string): string {
  return `${spalte} >= '${wert}' AND ${spalte} <= '${wert}'`;
}

const alsUuid = (zahl: bigint) =>
  zahl
    .toString(16)
    .padStart(32, '0')
    .replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, '$1-$2-$3-$4-$5');

/** Kleinster Wert der uuid-Spalte über `ab` durch Halbieren; `null`, wenn es keinen gibt. */
async function naechste(tabelle: string, spalte: string, ab: string, zusatz = 'true') {
  if (!(await gibtEs(tabelle, `${spalte} > '${ab}' AND ${zusatz}`))) return null;
  let unten = BigInt(`0x${ab.replaceAll('-', '')}`);
  let oben = (1n << 128n) - 1n;
  while (oben - unten > 1n) {
    const mitte = (unten + oben) / 2n;
    const treffer = await gibtEs(
      tabelle,
      `${spalte} > '${ab}' AND ${spalte} <= '${alsUuid(mitte)}' AND ${zusatz}`,
    );
    if (treffer) oben = mitte;
    else unten = mitte;
  }
  return alsUuid(oben);
}

const ZEICHEN = [...' -./0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz'];

/** Text einer Zeile Zeichen für Zeichen; `~>=~` vergleicht nach Bytes und ist leckfrei. */
async function lies(tabelle: string, spalte: string, id: string, laenge: number) {
  let text = '';
  while (text.length < laenge) {
    let [unten, oben] = [0, ZEICHEN.length - 1];
    while (unten < oben) {
      const mitte = Math.ceil((unten + oben) / 2);
      const ab = text + ZEICHEN[mitte];
      if (await gibtEs(tabelle, `${gleich('id', id)} AND ${spalte} ~>=~ '${ab}'`)) unten = mitte;
      else oben = mitte - 1;
    }
    text += ZEICHEN[unten];
  }
  return text;
}

/** Bytes einer Zeile; `bytea` vergleicht leckfrei. */
async function liesBytes(tabelle: string, spalte: string, id: string, laenge: number) {
  let hex = '';
  while (hex.length < 2 * laenge) {
    let [unten, oben] = [0, 255];
    while (unten < oben) {
      const mitte = Math.ceil((unten + oben) / 2);
      const ab = `\\x${hex}${mitte.toString(16).padStart(2, '0')}`;
      if (await gibtEs(tabelle, `${gleich('id', id)} AND ${spalte} >= '${ab}'`)) unten = mitte;
      else oben = mitte - 1;
    }
    hex += unten.toString(16).padStart(2, '0');
  }
  return hex;
}

// JIT wie im Betrieb aus (docker-compose.yml): Eine Schätzung, die das ANALYZE einer anderen
// Suite hinterließ, ließe sonst jede der Hunderte Proben erst übersetzen.
const PLANVORGABEN =
  'SET enable_indexscan = off; SET enable_indexonlyscan = off; SET enable_bitmapscan = off; SET jit = off';

beforeAll(async () => {
  welt = await portalwelt();
  db = welt.portal;
  await db.query(PLANVORGABEN);
});
afterAll(() => welt.schliessen());

describe('Portalprozess ohne jede Kennung', () => {
  it('findet keinen Kontakt und handelt nicht in seinem Namen', async () => {
    await welt.als('', '', '');
    const gefunden: string[] = [];
    let id: string | null = NULLKENNUNG;
    for (let runde = 0; runde < 2; runde++) {
      id = await naechste('public.client_contact', 'id', id);
      if (id === null) break;
      const kanzlei = await naechste(
        'public.client_contact',
        'tenant_id',
        NULLKENNUNG,
        gleich('id', id),
      );
      await welt.als(kanzlei!, id);
      const { rows } = await welt.portal.query<{ full_name: string }>(
        'SELECT full_name FROM client_contact WHERE id = $1',
        [id],
      );
      gefunden.push(...rows.map((zeile) => zeile.full_name));
      await welt.als('', '', '');
    }
    expect(gefunden).toEqual([]);
  });
});

describe('Portalprozess im Kontext eines Kontakts', () => {
  const betreff = 'Streit um Erbe';
  const titel = 'Interner Vermerk';
  const sha256 = randomBytes(32).toString('hex');
  const [rechnung, dokument, version] = [randomUUID(), randomUUID(), randomUUID()];

  beforeAll(async () => {
    await welt.anmelden(welt.eigenes);
    await welt.admin.query(
      `INSERT INTO invoice (id, tenant_id, client_id, number, issue_date, due_date, subject, status,
                            net_amount, vat_amount, total_amount, created_by_staff, updated_at)
       VALUES ($1, $2, $3, $4, now(), now(), $5, 'DRAFT', 1, 0, 1, $6, now())`,
      [rechnung, welt.kanzlei, welt.fremdes.client, `P-${rechnung}`, betreff, welt.person],
    );
    await welt.admin.query(
      `INSERT INTO document (id, tenant_id, title, classification, mime_type, updated_at)
       VALUES ($1, $2, $3, 'GENERAL', 'application/pdf', now())`,
      [dokument, welt.kanzlei, titel],
    );
    await welt.admin.query(
      `INSERT INTO document_version (id, document_id, version_no, storage_bucket, storage_key, sha256,
                                     size_bytes, mime_type, created_by_id)
       VALUES ($1, $2, 1, 'general', $3, decode($5, 'hex'), 1, 'application/pdf', $4)`,
      [version, dokument, `tenants/${welt.kanzlei}/none/x`, welt.person, sha256],
    );
  });

  it.each(['public', 'portal'])(
    'erfährt den Betreff einer Rechnung im Entwurf eines anderen Mandats nicht (%s)',
    async (schema) => {
      expect(await lies(`${schema}.invoice`, 'subject', rechnung, betreff.length)).not.toBe(
        betreff,
      );
    },
  );

  it.each(['public', 'portal'])(
    'erfährt Titel, Speicherschlüssel und SHA-256 eines internen Dokuments nicht (%s)',
    async (schema) => {
      // Der Anfang genügt: Gelänge das Ablesen, stimmte schon er.
      const schluessel = `tenants/${welt.kanzlei}/none/x`;
      expect(await lies(`${schema}.document`, 'title', dokument, 10)).not.toBe(titel.slice(0, 10));
      expect(await lies(`${schema}.document_version`, 'storage_key', version, 10)).not.toBe(
        schluessel.slice(0, 10),
      );
      expect(await liesBytes(`${schema}.document_version`, 'sha256', version, 8)).not.toBe(
        sha256.slice(0, 16),
      );
    },
  );

  it('läse den Betreff, sobald die Rolle ein Leserecht an der Tabelle hätte', async () => {
    db = welt.admin;
    try {
      await db.query('BEGIN');
      await db.query('GRANT SELECT (id, subject) ON public.invoice TO taxtronik_portal');
      await db.query(PLANVORGABEN.replaceAll('SET ', 'SET LOCAL '));
      await db.query('SET LOCAL SESSION AUTHORIZATION taxtronik_portal');
      const vorher = verweigert;
      expect(await lies('public.invoice', 'subject', rechnung, betreff.length)).toBe(betreff);
      expect(verweigert).toBe(vorher);
    } finally {
      await db.query('ROLLBACK');
      db = welt.portal;
    }
  });
});
