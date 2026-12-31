// =============================================================================
// Misst, was jeder Zugang an jeder Tabelle sieht, ohne jeden einzeln zu fragen.
// Fachkatalog: ACCESS-TENANT-RLS-001
//
// Was eine Policy zeigt, hängt außer von den Zeilen nur ab von
//   1. den Werten der Funktionen, die nach der Person fragen (app.client_scope(),
//      app.contact_open_client_id(), app.current_actor_id() …), und
//   2. der Sicht auf andere Tabellen, die sie abfragt.
// Stimmt beides bei zwei Zugängen überein, sehen sie dasselbe: Einer wird gemessen, für
// den anderen gilt das Ergebnis. Beides steht im Katalog der Datenbank, der Vergleich
// gilt deshalb auch für fremde und fehlerhafte Policies. Ruft eine Policy je Zeile eine
// Funktion mit deren Werten auf, lässt sich das nicht zeigen; dann wird jeder gemessen.
//
// Mitarbeitende, Prüferkonten und der Systemprozess werden immer vollständig geprüft.
// Reicht die Zeit nicht für alle Kontakte, bleibt es an den teuersten Tabellen bei einer
// Stichprobe; `umfang` nennt sie.
// =============================================================================

import type { Client } from 'pg';
import type { Zugang } from './client-access-rules';
import { schluessel, type Bestand, type Katalog } from './client-access-tables';

interface Plan {
  tabelle: string;
  /** Aufrufe, deren Wert nur von der Person abhängt. */
  werte: string[];
  /** Tabellen, deren Sicht mitentscheidet. */
  eltern: string[];
  /** Funktionen mit Werten der Zeile: Die Sicht zweier Personen ist nicht vergleichbar. */
  jeZeile: string[];
  abfrage: string;
  kennungen: string;
}

const POLICIES = `
  SELECT c.relname AS tabelle, pg_get_expr(p.polqual, p.polrelid) AS bedingung,
         ARRAY(SELECT DISTINCT z.relname::text FROM pg_depend d JOIN pg_class z ON z.oid = d.refobjid
                WHERE d.classid = 'pg_policy'::regclass AND d.objid = p.oid
                  AND d.refclassid = 'pg_class'::regclass AND z.oid <> c.oid
                  AND z.relnamespace = 'public'::regnamespace) AS eltern,
         ARRAY(SELECT DISTINCT f.proname::text FROM pg_depend d JOIN pg_proc f ON f.oid = d.refobjid
                WHERE d.classid = 'pg_policy'::regclass AND d.objid = p.oid
                  AND d.refclassid = 'pg_proc'::regclass
                  AND f.pronamespace <> 'app'::regnamespace) AS fremd
    FROM pg_policy p JOIN pg_class c ON c.oid = p.polrelid
   WHERE p.polcmd IN ('r', '*') AND p.polqual IS NOT NULL AND c.relnamespace = 'public'::regnamespace
     AND c.relrowsecurity`;

/** Ende der Klammer, die an `auf` beginnt; Zeichenketten zählen nicht. */
function klammerzu(text: string, auf: number): number {
  let tiefe = 0;
  for (let i = auf; i < text.length; i++) {
    if (text[i] === "'") i = text.indexOf("'", i + 1);
    else if (text[i] === '(') tiefe += 1;
    else if (text[i] === ')' && --tiefe === 0) return i;
    if (i < 0) break;
  }
  throw new Error(`Klammer nicht geschlossen: ${text}`);
}

/**
 * Trennt die Aufrufe einer Policy in solche, deren Wert für die ganze Abfrage feststeht,
 * und solche, die Werte der Zeile bekommen.
 */
export function aufrufe(bedingung: string): { werte: string[]; jeZeile: string[] } {
  const werte: string[] = [];
  const jeZeile: string[] = [];
  const muster = /\b(?:app\.\w+|current_setting)\(/g;
  for (let m = muster.exec(bedingung); m; m = muster.exec(bedingung)) {
    const ende = klammerzu(bedingung, m.index + m[0].length - 1);
    const angaben = bedingung.slice(m.index + m[0].length, ende);
    const innen = aufrufe(angaben);
    const rest = innen.werte
      .reduce((text, aufruf) => text.replaceAll(aufruf, ''), angaben)
      // Unterabfragen ohne FROM: ( SELECT app.current_tenant_id() AS current_tenant_id)
      .replaceAll(/\(\s*SELECT\s+AS\s+\w+\s*\)/g, '')
      .replaceAll(/'(?:[^']|'')*'|::\w+(?:\[\])?|\b(?:true|false|NULL|\d+)\b|[\s,()]/g, '');
    if (innen.jeZeile.length === 0 && rest === '') {
      werte.push(bedingung.slice(m.index, ende + 1));
    } else {
      jeZeile.push(m[0].slice(0, -1), ...innen.jeZeile);
      werte.push(...innen.werte);
    }
    muster.lastIndex = ende;
  }
  return { werte: [...new Set(werte)], jeZeile: [...new Set(jeZeile)] };
}

async function plaeneLesen(
  db: Client,
  katalog: Katalog,
  tabellen: readonly string[],
): Promise<Plan[][]> {
  const { rows } = await db.query<{
    tabelle: string;
    bedingung: string;
    eltern: string[];
    /** Funktionen außerhalb von `app`; was sie fragen, ist nicht bekannt. */
    fremd: string[];
  }>(POLICIES);
  const plaene = new Map<string, Plan>();
  const offen = [...tabellen];
  for (let tabelle = offen.pop(); tabelle; tabelle = offen.pop()) {
    if (plaene.has(tabelle)) continue;
    const policies = rows.filter((p) => p.tabelle === tabelle);
    const gelesen = policies.map((p) => aufrufe(p.bedingung));
    const { kennung, streuwert } = schluessel(katalog, tabelle);
    const eltern = [...new Set(policies.flatMap((p) => p.eltern))];
    plaene.set(tabelle, {
      tabelle,
      eltern,
      werte: [...new Set(gelesen.flatMap((g) => g.werte))].sort(),
      jeZeile: [
        ...new Set([...gelesen.flatMap((g) => g.jeZeile), ...policies.flatMap((p) => p.fremd)]),
      ],
      abfrage: `SELECT count(*)::int AS anzahl, coalesce(bit_xor(${streuwert}), 0)::text AS pruefsumme
                  FROM public."${tabelle}" t`,
      kennungen: `SELECT ${kennung} AS k FROM public."${tabelle}" t`,
    });
    offen.push(...eltern);
  }
  // Stufen: Eltern zuerst, damit ihre Sicht feststeht.
  const stufen: Plan[][] = [];
  const fertig = new Set<string>();
  while (fertig.size < plaene.size) {
    const stufe = [...plaene.values()].filter(
      (p) => !fertig.has(p.tabelle) && p.eltern.every((e) => fertig.has(e)),
    );
    if (stufe.length === 0) throw new Error('Policies verweisen im Kreis aufeinander.');
    for (const p of stufe) fertig.add(p.tabelle);
    stufen.push(stufe);
  }
  return stufen;
}

export interface Messvorgabe {
  /** So viele Kontakte werden an jeder Tabelle mindestens geprüft. */
  stichprobe: number;
  /** Verbleibende Zeit für weitere Kontakte in Millisekunden, wird verbraucht. */
  zeit: { rest: number };
  fortschritt: (text: string) => void;
}

export interface Umfang {
  tabelle: string;
  /** Kontakte, deren Sicht feststeht. */
  geprueft: number;
  von: number;
}

/** Je Tabelle die Zugänge, die daran zu prüfen sind. */
type Umfangsplan = ReadonlyArray<readonly [Plan, readonly Zugang[]]>;

interface Auftrag {
  plan: Plan;
  klasse: string;
}

/** Meldet höchstens alle fünf Sekunden, mit geschätzter Restdauer. */
export function imTakt(fortschritt: Messvorgabe['fortschritt'], gesamt: number) {
  const beginn = Date.now();
  let gemeldet = beginn;
  return (erledigt: number, text: string) => {
    if (Date.now() - gemeldet < 5_000) return;
    gemeldet = Date.now();
    const rest = Math.ceil((((gemeldet - beginn) / erledigt) * (gesamt - erledigt)) / 1000);
    fortschritt(`${text}: ${erledigt} von ${gesamt}, noch etwa ${rest} s in diesem Schritt`);
  };
}

/** Sicht aller Zugänge einer Kanzlei auf eine Datenbank. */
export class Sichten {
  private readonly bestaende = new Map<string, Map<string, Bestand>>();
  /** Je Tabelle und Klasse ein Zugang, der stellvertretend gemessen wurde. */
  private readonly vertreter = new Map<string, Map<string, Zugang>>();
  private readonly werte = new Map<Zugang, Map<string, string>>();
  private readonly lage = new Map<Zugang, string>();
  private stufen: Plan[][] = [];
  private plaene = new Map<string, Plan>();
  messungen = 0;

  constructor(
    readonly name: string,
    private readonly verbindungen: readonly Client[],
    private readonly katalog: Katalog,
    private readonly kanzlei: string,
    private readonly zugaenge: readonly Zugang[],
  ) {}

  async messen(tabellen: readonly string[], vorgabe: Messvorgabe): Promise<void> {
    this.stufen = await plaeneLesen(this.verbindungen[0]!, this.katalog, tabellen);
    this.plaene = new Map(this.stufen.flat().map((p) => [p.tabelle, p]));
    await this.werteLesen(vorgabe);
    const kontakte = this.reihenfolge();
    const erste = [
      ...this.zugaenge.filter((z) => z.konto !== 'CLIENT_CONTACT'),
      ...kontakte.slice(0, vorgabe.stichprobe),
    ];
    const weitere = kontakte.slice(vorgabe.stichprobe);
    for (const [i, stufe] of this.stufen.entries()) {
      const wo = `${this.name}, Schritt ${i + 1} von ${this.stufen.length}`;
      const zuerst = this.auftraege(stufe.map((plan) => [plan, erste]));
      const kosten = await this.abarbeiten(zuerst, wo, vorgabe);
      if (weitere.length === 0) continue;
      const anteil = vorgabe.zeit.rest / (this.stufen.length - i);
      const plaene = this.bezahlbar(stufe, weitere, kosten, anteil);
      const vorher = Date.now();
      const rest = this.auftraege(plaene);
      await this.abarbeiten(rest, `${wo}, übrige Kontakte`, vorgabe);
      vorgabe.zeit.rest = Math.max(0, vorgabe.zeit.rest - (Date.now() - vorher));
    }
  }

  /** undefined: nicht geprüft, siehe `umfang`. */
  bestand(tabelle: string, zugang: Zugang): Bestand | undefined {
    const plan = this.plaene.get(tabelle);
    return plan && this.bestaende.get(tabelle)?.get(this.klasse(plan, zugang));
  }

  klasseVon(tabelle: string, zugang: Zugang): string {
    return this.klasse(this.plaene.get(tabelle)!, zugang);
  }

  /** Welche dieser Zeilen der Zugang sieht. */
  async sichtbare(tabelle: string, zugang: Zugang, kennungen: readonly string[]) {
    const db = this.verbindungen[0]!;
    await this.als(db, zugang);
    const { rows } = await db.query<{ k: string }>(
      `SELECT k FROM (${this.plaene.get(tabelle)!.kennungen}) z WHERE k = ANY ($1::text[])`,
      [kennungen],
    );
    return rows.map((zeile) => zeile.k);
  }

  /** Kennungen aller Zeilen, die jeder der Zugänge sieht. */
  async kennungen(
    tabelle: string,
    zugaenge: readonly Zugang[],
    gelesen: (zugang: Zugang, kennungen: string[]) => void,
  ): Promise<void> {
    await this.verteilen(zugaenge, async (db, zugang) => {
      await this.als(db, zugang);
      const { rows } = await db.query<{ k: string }>(this.plaene.get(tabelle)!.kennungen);
      gelesen(
        zugang,
        rows.map((zeile) => zeile.k),
      );
    });
  }

  /** Tabellen, an denen nicht alle Kontakte geprüft sind. */
  umfang(tabellen: readonly string[]): Umfang[] {
    const kontakte = this.zugaenge.filter((z) => z.konto === 'CLIENT_CONTACT');
    return tabellen
      .map((tabelle) => ({
        tabelle,
        geprueft: kontakte.filter((k) => this.bestand(tabelle, k)).length,
        von: kontakte.length,
      }))
      .filter((u) => u.geprueft < u.von);
  }

  private async als(db: Client, zugang: Zugang): Promise<void> {
    await db.query({
      name: 'als',
      text: `SELECT set_config('app.current_tenant_id', $1, true),
                    set_config('app.current_actor_type', $2, true),
                    set_config('app.current_actor_id', $3, true)`,
      values: [this.kanzlei, zugang.konto === 'FIBU_AUDITOR' ? 'STAFF' : zugang.konto, zugang.id],
    });
  }

  /** Lässt alle Verbindungen zugleich arbeiten, bis nichts mehr offen ist. */
  private async verteilen<T>(
    offen: readonly T[],
    tun: (db: Client, stueck: T) => Promise<void>,
  ): Promise<void> {
    let naechstes = 0;
    await Promise.all(
      this.verbindungen.map(async (db) => {
        while (naechstes < offen.length) await tun(db, offen[naechstes++]!);
      }),
    );
  }

  /** Werte der Personenfunktionen, als Prüfsumme und mit dem Vermerk, ob etwas darin steht. */
  private async werteLesen({ fortschritt }: Messvorgabe): Promise<void> {
    const alle = [...new Set([...this.plaene.values()].flatMap((p) => p.werte))];
    if (alle.length === 0) alle.push('app.current_tenant_id()');
    fortschritt(`${this.name}: ${this.zugaenge.length} Zugänge einordnen`);
    // Als Liste, denn manche Funktion liefert eine Menge. Leer und { NULL } bleiben verschieden:
    // An `NOT IN` ergeben sie Gegenteiliges.
    const text = `SELECT ${alle
      .map((a) => `(SELECT array_agg(w::text ORDER BY w::text) FROM (SELECT ${a}) AS x(w))::text`)
      .join(', ')}`;
    await this.verteilen(this.zugaenge, async (db, zugang) => {
      await this.als(db, zugang);
      const { rows } = await db.query<(string | null)[]>({
        name: 'werte',
        text,
        rowMode: 'array',
      });
      this.werte.set(zugang, new Map(alle.map((a, i) => [a, rows[0]![i] ?? ''])));
      this.lage.set(
        zugang,
        rows[0]!.map((w) => (w === null || NICHTS.has(w) ? '-' : '+')).join(''),
      );
    });
  }

  /**
   * Kontakte in fester, vom Bestand unabhängiger Reihenfolge; vorn steht aus jeder Lage
   * (Portal offen oder nicht, Lohnfreigabe, offener Upload …) reihum einer.
   */
  private reihenfolge(): Zugang[] {
    const jeLage = new Map<string, Zugang[]>();
    const kontakte = this.zugaenge.filter((z) => z.konto === 'CLIENT_CONTACT');
    for (const kontakt of kontakte.sort((a, b) => (umgekehrt(a.id) < umgekehrt(b.id) ? -1 : 1))) {
      const lage = this.lage.get(kontakt)!;
      jeLage.set(lage, [...(jeLage.get(lage) ?? []), kontakt]);
    }
    const reihen = [...jeLage.values()];
    const laengste = Math.max(0, ...reihen.map((r) => r.length));
    return Array.from({ length: laengste }, (_, i) => reihen.flatMap((r) => r[i] ?? [])).flat();
  }

  private klasse(plan: Plan, zugang: Zugang): string {
    if (plan.jeZeile.length > 0) return zugang.id || zugang.konto;
    const werte = this.werte.get(zugang)!;
    const eltern = plan.eltern.map((e) => {
      const b = this.bestand(e, zugang);
      return b ? `${b.anzahl}/${b.pruefsumme}` : `ungeprüft ${zugang.id}`;
    });
    return [...plan.werte.map((a) => werte.get(a)!), ...eltern].join('\u0000');
  }

  /** Was noch zu messen ist, nach Person geordnet. */
  private auftraege(plaene: Umfangsplan): Array<[Zugang, Auftrag[]]> {
    const jePerson = new Map<Zugang, Auftrag[]>();
    for (const [plan, zugaenge] of plaene) {
      const bestaende = this.bestaende.get(plan.tabelle) ?? new Map<string, Bestand>();
      const vertreter = this.vertreter.get(plan.tabelle) ?? new Map<string, Zugang>();
      this.bestaende.set(plan.tabelle, bestaende);
      this.vertreter.set(plan.tabelle, vertreter);
      for (const zugang of zugaenge) {
        const klasse = this.klasse(plan, zugang);
        if (vertreter.has(klasse)) continue;
        vertreter.set(klasse, zugang);
        jePerson.set(zugang, [...(jePerson.get(zugang) ?? []), { plan, klasse }]);
      }
    }
    return [...jePerson];
  }

  /** Führt Messungen aus und liefert die mittlere Dauer je Tabelle bei Kontakten. */
  private async abarbeiten(
    auftraege: Array<[Zugang, Auftrag[]]>,
    wo: string,
    { fortschritt }: Messvorgabe,
  ): Promise<Map<string, number>> {
    const gesamt = auftraege.reduce((n, [, liste]) => n + liste.length, 0);
    const dauer = new Map<string, { ms: number; n: number }>();
    const melden = imTakt(fortschritt, gesamt);
    let erledigt = 0;
    await this.verteilen(auftraege, async (db, [zugang, liste]) => {
      await this.als(db, zugang);
      for (const { plan, klasse } of liste) {
        const vorher = performance.now();
        const { rows } = await db.query<Bestand>({
          name: `sicht ${plan.tabelle}`,
          text: plan.abfrage,
        });
        this.bestaende.get(plan.tabelle)!.set(klasse, rows[0]!);
        if (zugang.konto === 'CLIENT_CONTACT') {
          const d = dauer.get(plan.tabelle) ?? { ms: 0, n: 0 };
          dauer.set(plan.tabelle, { ms: d.ms + performance.now() - vorher, n: d.n + 1 });
        }
        erledigt += 1;
        this.messungen += 1;
        melden(erledigt, `${wo}, Messungen`);
      }
    });
    return new Map([...dauer].map(([tabelle, { ms, n }]) => [tabelle, ms / n]));
  }

  /**
   * Verteilt die Zeit auf die Tabellen, die schnellsten zuerst. Reicht sie an einer Tabelle
   * nicht für alle Kontakte, wächst dort nur die Stichprobe.
   */
  private bezahlbar(
    stufe: readonly Plan[],
    weitere: readonly Zugang[],
    kosten: ReadonlyMap<string, number>,
    zeit: number,
  ): Umfangsplan {
    let rest = zeit;
    const geschaetzt = stufe
      .map((plan) => {
        const bekannt = this.vertreter.get(plan.tabelle)!;
        const klassen = weitere.map((k) => this.klasse(plan, k));
        const offen = new Set(klassen.filter((k) => !bekannt.has(k))).size;
        const je = (kosten.get(plan.tabelle) ?? 0) / this.verbindungen.length;
        return { plan, ms: offen * je };
      })
      .sort((a, b) => a.ms - b.ms);
    return geschaetzt.map(({ plan, ms }, i) => {
      const anteil = Math.min(ms, ms > rest ? rest / (geschaetzt.length - i) : ms);
      rest -= anteil;
      const kontakte = anteil < ms ? Math.floor((weitere.length * anteil) / ms) : weitere.length;
      return [plan, weitere.slice(0, kontakte)];
    });
  }
}

/** NULL, leere Liste und false als Text einer Liste mit einem Eintrag. */
const NICHTS = new Set(['{NULL}', '{"{}"}', '{false}']);

/** Kennungen beginnen je nach Herkunft gleich; von hinten gelesen streuen sie. */
const umgekehrt = (id: string) => [...id].reverse().join('');
