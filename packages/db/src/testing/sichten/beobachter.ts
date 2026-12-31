// =============================================================================
// Beobachtungsmodus: führt jede Anweisung der App-Rolle erst mit den neuen, dann mit
// den alten Policies aus und meldet Unterschiede (docs/development/testkonzept.md,
// „Alte und neue Policies vergleichen“).
//
//   SAVEPOINT, neue Sicht, Anweisung → Ergebnis merken
//   ROLLBACK TO SAVEPOINT            → Daten, Sperren und Sicht wie zuvor
//   Anweisung in der alten Sicht     → dieses Ergebnis erhält der Aufrufer
//
// Schreibbefehle laufen dafür dreimal: Ihr gültiger Lauf steht außerhalb des SAVEPOINT.
// Trigger wie app.guard_structure_version_children erkennen sonst die eigene Transaktion nicht wieder,
// weil Zeilen aus einem SAVEPOINT eine andere Transaktionsnummer (xmin) tragen.
//
// Der Test läuft damit wie ohne die neuen Policies, und ein Lauf zeigt alle Folgen
// statt nur die erste. Eingehängt wird am Treiber, damit auch Suiten mit eigenem
// PrismaClient erfasst sind und der Produktcode keinen Schalter braucht.
//
// Voraussetzung ist eine Datenbank im Zustand `vergleich` (./stand.ts).
// =============================================================================

import { createHash } from 'node:crypto';
import { Client, type QueryResult } from 'pg';

export type Richtung = 'verborgen' | 'zusätzlich' | 'verändert' | 'fehler';

export interface Unterschied {
  richtung: Richtung;
  akteursart: string;
  person: string;
  /** Rollen laut Datenbank, nicht laut Sitzung. */
  rollen: string[];
  fingerabdruck: string;
  tabellen: string[];
  /** Zeilen je Sicht oder der Fehlercode. */
  alt: number | string;
  neu: number | string;
  /** `id` der Zeilen, die nur eine Sicht liefert; höchstens zehn. */
  kennungen?: string[];
}

export type Ende = 'commit' | 'rollback' | 'offen';

export interface Melder {
  unterschied: (u: Unterschied, ende: Ende) => void;
  /** Erste Ausführung einer Anweisung mit diesem Fingerabdruck. */
  anweisung: (fingerabdruck: string, text: string) => void;
}

/** Je `tabelle|akteursart|fingerabdruck`: verglichen, davon mit verborgenen Zeilen. */
export type Abdeckung = Map<string, [verglichen: number, verborgen: number]>;

export interface Zaehler {
  verglichen: number;
  /** Lieferte in derselben Sicht zweimal etwas anderes (Zufall, Uhr). */
  unbestaendig: number;
  /** Anweisungen der App-Rolle ohne Kanzlei im Kontext oder außerhalb einer Transaktion. */
  ohneKontext: number;
}

interface Kontext {
  app: boolean;
  kanzlei: string;
  art: string;
  person: string;
}

type Lauf = { ergebnis: QueryResult | QueryResult[] } | { fehler: { code?: string } };

interface Verbindung {
  /** Eine Abfrage nach der anderen: Beide Sichten einer Anweisung gehören zusammen. */
  kette: Promise<unknown>;
  /** null: nach dem nächsten Schritt neu lesen. */
  kontext: Kontext | null;
  /** Rolle außerhalb von Transaktionen ist die App-Rolle. */
  grundrolleApp: boolean;
  unterschiede: Unterschied[];
  verdoppelt: number;
  /** Schon gezählte Tabellen dieser Transaktion. */
  gezaehlt: Set<string>;
}

const APP_ROLLE = 'taxtronik_app';

/** Steuert Transaktion oder Sitzung; läuft einmal. */
const STEUERUNG =
  /^\s*(begin|start|commit|end|rollback|abort|savepoint|release|set|reset|show|listen|unlisten|discard|prepare|deallocate)\b|\bset_config\s*\(/iu;
/** Wirkt über das Zurückrollen hinaus: Sitzungssperren zählen jede Anforderung. */
const NUR_EINMAL = /\bpg_(try_)?advisory_(un)?lock(_all|_shared)?\s*\(|^\s*copy\b/iu;
/** Reine Abfrage; Funktionen der Anwendung können schreiben. */
const NUR_LESEN = /^\s*(select|with|explain)\b(?![^]*\b(insert|update|delete|merge|app\s*\.)\b)/iu;
const KONTEXTWECHSEL = /\bset_config\s*\(|^\s*(set|reset|rollback)\b/iu;

const KONTEXT_LESEN = `SELECT current_user = '${APP_ROLLE}' AS app,
  coalesce(current_setting('app.current_tenant_id', true), '') AS kanzlei,
  coalesce(current_setting('app.current_actor_type', true), '') AS art,
  coalesce(current_setting('app.current_actor_id', true), '') AS person`;

/** Rollen gesperrter Konten und Prüferkonten gelten nicht (ACCESS-CLIENT-MODE-001). */
const ROLLEN_LESEN = `SELECT r.role::text AS rolle FROM public.staff_role r
  JOIN public.staff_user s ON s.id = r.staff_user_id AND s.active AND s.account_kind::text = 'STAFF'
  WHERE s.id::text = current_setting('app.current_actor_id', true) ORDER BY 1`;

const schluessel = (zeile: unknown) =>
  JSON.stringify(zeile, (_, wert: unknown) => (typeof wert === 'bigint' ? `${wert}n` : wert));

/** Ohne Inhalte: Zahlen und Zeichenketten im Text werden zu „?“, Listen zu einem Platz. */
export function normalisiert(text: string): string {
  return text
    .replace(/'(?:[^']|'')*'/gu, '?')
    .replace(/\$\d+|\b\d+\b/gu, '?')
    .replace(/\?(?:\s*,\s*\?)+/gu, '?')
    .replace(/\s+/gu, ' ')
    .trim();
}

const kurz = (text: string) => createHash('sha256').update(text).digest('hex').slice(0, 12);

function tabellenIn(text: string): string[] {
  const treffer = text.matchAll(/\b(?:from|join|into|update|only)\s+(?:"?public"?\.)?"?(\w+)"?/giu);
  return [...new Set([...treffer].map(([, name]) => name!.toLowerCase()))].sort();
}

const zeilen = (l: Lauf): number | string => {
  if ('fehler' in l) return l.fehler.code ?? 'unbekannt';
  const teile = [l.ergebnis].flat();
  return teile.reduce((summe, teil) => summe + (teil.rowCount ?? 0), 0);
};

/** Was nur `a` enthält, jede Zeile so oft, wie sie dort zusätzlich vorkommt. */
function nurIn(a: readonly unknown[], b: readonly unknown[]): unknown[] {
  const uebrig = new Map<string, number>();
  for (const zeile of b) uebrig.set(schluessel(zeile), (uebrig.get(schluessel(zeile)) ?? 0) + 1);
  return a.filter((zeile) => {
    const anzahl = uebrig.get(schluessel(zeile)) ?? 0;
    uebrig.set(schluessel(zeile), anzahl - 1);
    return anzahl <= 0;
  });
}

function kennungenAus(ergebnis: QueryResult, treffer: readonly unknown[]): string[] {
  const spalte = ergebnis.fields.findIndex((feld) => feld.name === 'id');
  if (spalte < 0) return [];
  const id = (zeile: unknown) =>
    Array.isArray(zeile) ? zeile[spalte] : (zeile as Record<string, unknown>)['id'];
  return treffer.slice(0, 10).map((zeile) => String(id(zeile)));
}

type Befund = Pick<Unterschied, 'richtung' | 'alt' | 'neu' | 'kennungen'>;

/** Abfragen vergleichen ihre Zeilen als Menge, Schreibbefehle die Zahl oder den Fehlercode. */
export function vergleiche(alt: Lauf, neu: Lauf): Befund | null {
  const anzahl = { alt: zeilen(alt), neu: zeilen(neu) };
  if ('fehler' in alt || 'fehler' in neu) {
    if (anzahl.alt === anzahl.neu) return null;
    const richtung = 'fehler' in neu ? 'fehler' : 'zusätzlich';
    return { richtung, ...anzahl };
  }
  const [a, n] = [alt.ergebnis, neu.ergebnis];
  if (Array.isArray(a) || Array.isArray(n) || a.command !== 'SELECT') {
    if (anzahl.alt === anzahl.neu) return null;
    return { richtung: anzahl.neu < anzahl.alt ? 'verborgen' : 'zusätzlich', ...anzahl };
  }
  const nurAlt = nurIn(a.rows, n.rows);
  const nurNeu = nurIn(n.rows, a.rows);
  if (nurAlt.length + nurNeu.length === 0) return null;
  const kennungen = [...kennungenAus(a, nurAlt), ...kennungenAus(n, nurNeu)];
  return {
    // Zeilen auf beiden Seiten: derselbe Datensatz mit anderem Inhalt, etwa eine Zählung.
    richtung: nurNeu.length === 0 ? 'verborgen' : nurAlt.length === 0 ? 'zusätzlich' : 'verändert',
    ...anzahl,
    ...(kennungen.length > 0 ? { kennungen } : {}),
  };
}

type Abfragen = (this: Client, ...args: unknown[]) => Promise<QueryResult | QueryResult[]>;

/**
 * Hängt sich an den Treiber. `tabellen` sind die mit unterschiedlichen Policies; nur für
 * sie zählt die Abdeckung, ob überhaupt etwas zu verbergen war. Rückgabe: Stand der
 * Zählung und der Weg zurück.
 */
export function beobachten(tabellen: readonly string[], melder: Melder) {
  const original = Client.prototype.query as unknown as Abfragen;
  const verbindungen = new Map<Client, Verbindung>();
  const abdeckung: Abdeckung = new Map();
  const zaehler: Zaehler = { verglichen: 0, unbestaendig: 0, ohneKontext: 0 };
  const bekannt = new Set<string>();
  /** Je Akteur und Tabelle: Es gab schon verborgene Zeilen, oder sie ist nicht lesbar. */
  const verborgen = new Map<string, boolean>();

  const zustand = (client: Client): Verbindung => {
    const vorhanden = verbindungen.get(client);
    if (vorhanden) return vorhanden;
    const neu: Verbindung = {
      kette: Promise.resolve(),
      kontext: null,
      grundrolleApp: client.user === APP_ROLLE,
      unterschiede: [],
      verdoppelt: 0,
      gezaehlt: new Set(),
    };
    verbindungen.set(client, neu);
    client.once('end', () => {
      abschliessen(neu, 'offen');
      verbindungen.delete(client);
    });
    return neu;
  };

  function abschliessen(v: Verbindung, ende: Ende) {
    for (const u of v.unterschiede) melder.unterschied(u, ende);
    v.unterschiede = [];
    v.verdoppelt = 0;
    v.gezaehlt = new Set();
    v.kontext = null;
  }

  const lauf = async (client: Client, args: unknown[]): Promise<Lauf> => {
    try {
      return { ergebnis: await original.apply(client, args) };
    } catch (fehler) {
      return { fehler: fehler as { code?: string } };
    }
  };

  const neueSicht = async (client: Client, args: unknown[], beginn: string): Promise<Lauf> => {
    await original.call(client, `${beginn}; SET LOCAL test.sicht = 'neu'`);
    const ergebnis = await lauf(client, args);
    await original.call(client, 'ROLLBACK TO SAVEPOINT sicht');
    return ergebnis;
  };

  const kontextLesen = async (client: Client): Promise<Kontext> => {
    const { rows } = (await original.call(client, KONTEXT_LESEN)) as QueryResult<Kontext>;
    return rows[0]!;
  };

  /** Liegen in der Tabelle Zeilen, die die alte Sicht zeigt und die neue nicht? */
  const verborgeneZeilen = async (
    client: Client,
    v: Verbindung,
    kontext: Kontext,
    tabelle: string,
  ): Promise<boolean> => {
    const merkmal = [kontext.kanzlei, kontext.art, kontext.person, tabelle].join('|');
    const frueher = verborgen.get(merkmal);
    if (frueher !== undefined || v.gezaehlt.has(merkmal)) return frueher ?? false;
    v.gezaehlt.add(merkmal);
    const zaehlen = `SELECT count(*)::int AS n FROM public."${tabelle}"`;
    const gezaehlt = await lauf(client, [
      `SAVEPOINT sicht; ${zaehlen}; SET LOCAL test.sicht = 'neu'; ${zaehlen}`,
    ]);
    await original.call(client, 'ROLLBACK TO SAVEPOINT sicht; RELEASE SAVEPOINT sicht');
    if ('fehler' in gezaehlt) {
      verborgen.set(merkmal, false);
      return false;
    }
    const [alt, neu] = [gezaehlt.ergebnis]
      .flat()
      .filter((teil) => teil.command === 'SELECT')
      .map((teil) => (teil.rows as Array<{ n: number }>)[0]!.n);
    if (alt! > neu!) verborgen.set(merkmal, true);
    return alt! > neu!;
  };

  const abdeckungZaehlen = async (
    client: Client,
    v: Verbindung,
    kontext: Kontext,
    fingerabdruck: string,
    betroffen: readonly string[],
  ) => {
    for (const tabelle of betroffen.filter((t) => tabellen.includes(t))) {
      const merkmal = `${tabelle}|${kontext.art}|${fingerabdruck}`;
      const [verglichen, mitVerborgenen] = abdeckung.get(merkmal) ?? [0, 0];
      const zuVerbergen = await verborgeneZeilen(client, v, kontext, tabelle);
      abdeckung.set(merkmal, [verglichen + 1, mitVerborgenen + Number(zuVerbergen)]);
    }
  };

  const rollen = async (client: Client, art: string): Promise<string[]> => {
    if (art !== 'STAFF') return [];
    const gelesen = await lauf(client, [`SAVEPOINT rollen; ${ROLLEN_LESEN}`]);
    await original.call(client, 'ROLLBACK TO SAVEPOINT rollen; RELEASE SAVEPOINT rollen');
    if ('fehler' in gelesen) return [];
    return [gelesen.ergebnis].flat().flatMap((teil) => teil.rows.map((z) => String(z.rolle)));
  };

  const doppelt = async (
    client: Client,
    v: Verbindung,
    kontext: Kontext,
    text: string,
    args: unknown[],
  ): Promise<Lauf> => {
    const normal = normalisiert(text);
    const fingerabdruck = kurz(normal);
    if (!bekannt.has(fingerabdruck)) {
      bekannt.add(fingerabdruck);
      melder.anweisung(fingerabdruck, normal.slice(0, 1_500));
    }
    const betroffen = tabellenIn(text);
    await abdeckungZaehlen(client, v, kontext, fingerabdruck, betroffen);
    zaehler.verglichen += 1;
    v.verdoppelt += 1;

    const neu = await neueSicht(client, args, 'SAVEPOINT sicht');
    const alt = await lauf(client, args);
    const befund = vergleiche(alt, neu);
    if (!befund && NUR_LESEN.test(text) && 'ergebnis' in alt) {
      await original.call(client, 'RELEASE SAVEPOINT sicht');
      return alt;
    }
    if (!befund) {
      await original.call(client, 'ROLLBACK TO SAVEPOINT sicht; RELEASE SAVEPOINT sicht');
      return lauf(client, args);
    }
    // Nur ein Unterschied, der sich in beiden Sichten wiederholt, zählt; sonst schrieb eine
    // andere Verbindung dazwischen, oder die Anweisung enthält Zufall.
    const nochmal = await neueSicht(client, args, 'ROLLBACK TO SAVEPOINT sicht');
    const rollenDerPerson = await rollen(client, kontext.art);
    await original.call(client, 'RELEASE SAVEPOINT sicht');
    const gueltig = await lauf(client, args);
    if (vergleiche(neu, nochmal) || vergleiche(alt, gueltig)) {
      zaehler.unbestaendig += 1;
    } else {
      v.unterschiede.push({
        ...befund,
        akteursart: kontext.art || 'OHNE',
        person: kontext.person,
        rollen: rollenDerPerson,
        fingerabdruck,
        tabellen: betroffen,
      });
    }
    return gueltig;
  };

  /** Verzögerte Trigger laufen erst beim COMMIT: vorher einmal in jeder Sicht auslösen. */
  const vorCommit = async (client: Client, v: Verbindung) => {
    const kontext = (v.kontext ??= await kontextLesen(client));
    const ausloesen = ['SET CONSTRAINTS ALL IMMEDIATE'];
    const neu = await neueSicht(client, ausloesen, 'SAVEPOINT sicht');
    if ('fehler' in neu) {
      const alt = await lauf(client, ausloesen);
      await original.call(client, 'ROLLBACK TO SAVEPOINT sicht');
      if (zeilen(alt) !== zeilen(neu)) {
        v.unterschiede.push({
          richtung: 'fehler',
          akteursart: kontext.art || 'OHNE',
          person: kontext.person,
          rollen: await rollen(client, kontext.art),
          fingerabdruck: 'COMMIT',
          tabellen: [],
          alt: zeilen(alt),
          neu: zeilen(neu),
        });
      }
    }
    await original.call(client, 'RELEASE SAVEPOINT sicht');
  };

  const steuern = async (
    client: Client,
    v: Verbindung,
    text: string,
    args: unknown[],
  ): Promise<Lauf> => {
    if (
      v.verdoppelt > 0 &&
      client.getTransactionStatus() === 'T' &&
      /^\s*(commit|end)\b/iu.test(text)
    ) {
      await vorCommit(client, v);
    }
    const ergebnis = await lauf(client, args);
    const danach = client.getTransactionStatus();
    if (KONTEXTWECHSEL.test(text)) v.kontext = null;
    if (danach === 'I') {
      const festgeschrieben =
        'ergebnis' in ergebnis && [ergebnis.ergebnis].flat().at(-1)?.command === 'COMMIT';
      abschliessen(v, festgeschrieben ? 'commit' : 'rollback');
      if (/\brole\b/iu.test(text)) v.grundrolleApp = (await kontextLesen(client)).app;
    }
    return ergebnis;
  };

  const ausfuehren = async (client: Client, v: Verbindung, text: string, args: unknown[]) => {
    if (STEUERUNG.test(text)) return steuern(client, v, text, args);
    const inTransaktion = client.getTransactionStatus() === 'T';
    // Andere Rollen nehmen die App-Rolle nur über SET an; bis dahin genügt ein Blick je Wechsel.
    if (!inTransaktion || NUR_EINMAL.test(text)) {
      if (v.grundrolleApp) zaehler.ohneKontext += 1;
      return lauf(client, args);
    }
    const kontext = (v.kontext ??= await kontextLesen(client));
    if (!kontext.app || kontext.kanzlei === '') {
      if (kontext.app) zaehler.ohneKontext += 1;
      return lauf(client, args);
    }
    return doppelt(client, v, kontext, text, args);
  };

  function query(this: Client, ...args: unknown[]): unknown {
    const [erstes] = args;
    // Cursor und Streams liest pg selbst; der Prisma-Adapter nutzt sie nicht.
    if (typeof (erstes as { submit?: unknown } | null)?.submit === 'function') {
      return original.apply(this, args);
    }
    const text = typeof erstes === 'string' ? erstes : (erstes as { text: string }).text;
    const rueckruf =
      typeof args.at(-1) === 'function'
        ? (args.pop() as (fehler: unknown, ergebnis?: unknown) => void)
        : undefined;
    const v = zustand(this);
    const fertig = v.kette.then(() => ausfuehren(this, v, text, args));
    v.kette = fertig.catch(() => undefined);
    if (rueckruf) {
      fertig.then(
        (l) =>
          process.nextTick(() => ('fehler' in l ? rueckruf(l.fehler) : rueckruf(null, l.ergebnis))),
        (fehler: unknown) => process.nextTick(() => rueckruf(fehler)),
      );
      return undefined;
    }
    return fertig.then((l) => {
      if ('fehler' in l) throw l.fehler;
      return l.ergebnis;
    });
  }

  Client.prototype.query = query as unknown as typeof Client.prototype.query;
  return {
    abdeckung,
    zaehler,
    beenden: () => {
      Client.prototype.query = original as unknown as typeof Client.prototype.query;
      for (const v of verbindungen.values()) abschliessen(v, 'offen');
    },
  };
}
