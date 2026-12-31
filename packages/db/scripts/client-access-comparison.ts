// =============================================================================
// Was sieht jeder Zugang einer Installation, und was sollte er sehen?
// Fachkatalog: ACCESS-CLIENT-MODE-001, ACCESS-TENANT-RLS-001
//
// Verglichen werden an jeder Tabelle mit Mandantenbezug drei Mengen von Zeilen:
//   neu   was die Datenbank jetzt zeigt (client-access-views.ts),
//   alt   was eine Kopie von vor der Änderung zeigt,
//   Soll  was die Zugriffsregeln vorsehen (client-access-rules.ts).
// Ein Fehler ist nur eine Abweichung zwischen neu und Soll. Der Vergleich mit alt nennt,
// was sich geändert hat, und zu jeder verschwundenen Zeile die Regel, die sie verbirgt.
// Nichts schreibt; ausgegeben werden Zahlen und Kennungen.
//
// Befehl und Ausgabe: verify-client-access.ts, client-access-report.ts.
// =============================================================================

import type { Client } from 'pg';
import { filterStaffAccessClientsTx, readAccessPolicyTx } from '../src/staff-client-access';
import type { TxClient } from '../src/tenant-context';
import { geschlossen, verborgenDurch, type Konto, type Zugang } from './client-access-rules';
import {
  gleich,
  gruppenLesen,
  katalogLesen,
  LEERER_BESTAND,
  tabellenMitMandant,
  vereint,
  zuordnungLesen,
  type Bestand,
  type Gruppe,
  type Tabelle,
} from './client-access-tables';
import { imTakt, Sichten, type Umfang } from './client-access-views';

export { type Konto } from './client-access-rules';

/**
 * `zu weit`: sichtbar, obwohl eine Regel die Zeile verbirgt. `zu eng`: verborgen, obwohl
 * keine Regel das vorsieht.
 */
export interface Befund {
  art: 'zu weit' | 'zu eng';
  person: string;
  konto: Konto;
  tabelle: string;
  anzahl: number;
  /** Höchstens zehn. */
  kennungen: string[];
  /** Bei `zu weit`: die verletzten Regeln mit der Zahl der Zeilen. */
  regeln: Record<string, number>;
  /** Bei `zu eng` mit alter Sicht: ob die genannten Zeilen vorher sichtbar waren. */
  vorher?: 'sichtbar' | 'verborgen' | 'teilweise sichtbar';
}

/** Gewollt verschwunden: vorher sichtbar, jetzt nach einer Regel verborgen. */
export interface Verlust {
  regel: string;
  konto: Konto;
  personen: number;
  /** Je Tabelle die Zeilen, über alle Personen zusammengezählt. */
  zeilen: Record<string, number>;
}

/** Eine Zeile, die der Person zugewiesen ist und deren Mandanten sie nicht sieht. */
export interface Zuweisung {
  person: string;
  was: string;
  /** Tabelle und Spalte, an Mandanten die Art der Zuständigkeit. */
  bezug: string;
  kennung: string;
  mandanten: string[];
}

export interface Personenwerte {
  person: string;
  konto: Konto;
  /** Sichtbare Zeilen je Tabelle, ohne leere; fehlende Tabellen nennt `nichtGeprueft`. */
  neu: Record<string, number>;
  soll: number;
  neuGesamt: number;
  altGesamt?: number;
  fristenNeu: number;
  fristenAlt?: number;
}

export interface OhneZeilen {
  was: 'Abweichung' | 'Änderung';
  konto: Konto;
  tabelle: string;
  personen: number;
}

export interface Vergleich {
  kanzlei: string;
  modus: string;
  /** Mitarbeitende und Prüferkonten. */
  konten: number;
  kontakte: number;
  tabellen: number;
  /** Zeilen der Kanzlei in diesen Tabellen. */
  zeilen: number;
  befunde: Befund[];
  /**
   * Zugänge, deren Abweichung vom Soll oder Änderung gegenüber vorher feststeht, die aber
   * keiner Zeile zugeordnet wurde, weil es zu viele verschiedene waren.
   */
  nichtAufgeschluesselt: OhneZeilen[];
  verluste: Verlust[];
  /** Vorher verborgen, jetzt nach den Regeln sichtbar. */
  hinzugekommen: Array<{ konto: Konto; tabelle: string; personen: number; zeilen: number }>;
  zugewiesen: Zuweisung[];
  /** Tabellen, an denen nur ein Teil der Kontakte geprüft wurde. */
  nichtGeprueft: { neu: Umfang[]; alt: Umfang[] };
  /** Tabellen, die es in der alten Kopie nicht gibt. */
  vorherUnbekannt: string[];
  personen: Personenwerte[];
}

export interface Verbindungen {
  /** Als taxtronik_app an der Datenbank mit den neuen Policies, mit gleichem Schnappschuss. */
  neu: readonly Client[];
  /** Als taxtronik_app an der Kopie von vor der Änderung. */
  alt?: readonly Client[];
  /** Als taxtronik_owner an derselben Datenbank wie `neu`. */
  owner: Client;
  /** Derselbe Bestand über Prisma, für die Regel der Anwendung. */
  ownerTx: TxClient;
}

export interface Vorgabe {
  /** So viele Kontakte werden an jeder Tabelle mindestens geprüft. */
  stichprobe: number;
  /** Zeit in Millisekunden, die weitere Kontakte dieser Kanzlei etwa kosten dürfen. */
  zeit: number;
  fortschritt: (text: string) => void;
  aufschluesseln?: typeof AUFSCHLUESSELN;
}

/** Fristen und Aufgaben: Verschwindet hier eine Zeile, bleibt sie womöglich liegen. */
export const FRISTEN_UND_AUFGABEN: readonly string[] = [
  'appointment',
  'client_reminder',
  'request',
  'tax_deadline',
  'tax_notice',
  'workflow_item',
];

/** Spalten, die eine Person für die Zeile verantwortlich machen, nicht bloß Verfasserin. */
export const ZUGEWIESEN: ReadonlyArray<readonly [tabelle: string, spalte: string, was: string]> = [
  ['appointment', 'owner_staff_id', 'Termine'],
  ['appointment_request', 'preferred_staff_id', 'Terminanfragen'],
  ['client_reminder_assignee', 'staff_id', 'Aufgaben'],
  ['document', 'owner_staff_id', 'Dokumente'],
  ['phone_note', 'forward_to_staff', 'Telefonnotizen'],
  ['portal_inbox_thread', 'assigned_staff_id', 'Portalpost'],
  ['workflow_instance_member', 'staff_id', 'Vorgänge'],
  ['workflow_item', 'assignee_staff_id', 'Arbeitsschritte'],
];

/** Grenzen je Tabelle für den Vergleich Zeile für Zeile; die Zeilen stehen im Speicher. */
const AUFSCHLUESSELN = { sichten: 200, zeilen: 3_000_000 };
/** So viele Zugänge je Tabelle, Kontoart und Art des Fehlers bekommen Kennungen. */
const MIT_KENNUNGEN = 20;

async function zugaenge(v: Verbindungen, kanzlei: string): Promise<Zugang[]> {
  const { rows: mandanten } = await v.owner.query<{ id: string; offen: boolean }>(
    `SELECT id, allow_active AND mandate_ended_at IS NULL AND anonymized_at IS NULL AS offen
       FROM client WHERE tenant_id = $1 ORDER BY id`,
    [kanzlei],
  );
  const { rows: konten } = await v.owner.query<{
    id: string;
    konto: 'STAFF' | 'FIBU_AUDITOR';
    leitung: boolean;
    rechte: string[];
  }>(
    `SELECT s.id, s.account_kind::text AS konto,
            EXISTS (SELECT 1 FROM staff_role r WHERE r.staff_user_id = s.id
                     AND r.role::text IN ('ADMIN', 'PARTNER')) AS leitung,
            ARRAY(SELECT p.permission::text FROM staff_permission p WHERE p.staff_user_id = s.id) AS rechte
       FROM staff_user s WHERE s.tenant_id = $1 AND s.active ORDER BY s.id`,
    [kanzlei],
  );
  // Die Prüfung antwortet nur im Kontext der Kanzlei, die sie nennt.
  await v.ownerTx.$queryRaw`SELECT set_config('app.current_tenant_id', ${kanzlei}, true),
    set_config('app.current_actor_id', '', true), set_config('app.current_actor_type', 'SYSTEM', true)`;
  const berechtigt = await filterStaffAccessClientsTx(
    v.ownerTx,
    kanzlei,
    new Map(mandanten.map((m) => [m.id, konten.map((k) => k.id)])),
  );
  const { rows: kontakte } = await v.owner.query<{ id: string; client_id: string }>(
    'SELECT id, client_id FROM client_contact WHERE tenant_id = $1 AND active ORDER BY id',
    [kanzlei],
  );
  const offen = new Set(mandanten.filter((m) => m.offen).map((m) => m.id));
  const ohne = { leitung: false, rechte: new Set<string>(), portalOffen: false };
  return [
    ...konten.map((k) => ({
      ...k,
      rechte: new Set(k.rechte),
      portalOffen: false,
      erlaubt: new Set(mandanten.map((m) => m.id).filter((m) => berechtigt.get(m)!.has(k.id))),
    })),
    ...kontakte.map(({ id, client_id }) => ({
      ...ohne,
      id,
      konto: 'CLIENT_CONTACT' as const,
      erlaubt: new Set([client_id]),
      portalOffen: offen.has(client_id),
    })),
    { ...ohne, id: '', konto: 'SYSTEM', erlaubt: null },
  ];
}

/** Sichtbare Kennungen je Gruppe. */
type Verteilung = ReadonlyMap<string, readonly string[]>;

/** Zeilen dieser Kanzlei, alle oder die der genannten Gruppen. */
function anzahlDer(v: Verteilung, gruppen?: Iterable<Gruppe>): number {
  const schluessel = gruppen
    ? [...gruppen].map((g) => g.schluessel)
    : [...v.keys()].filter(Boolean);
  return schluessel.reduce((n, g) => n + (v.get(g)?.length ?? 0), 0);
}

const klasseIn = (sichten: Sichten, tabelle: string, zugang: Zugang) =>
  `${sichten.name}\u0000${sichten.klasseVon(tabelle, zugang)}`;

/** Eine Tabelle mit dem Soll und allem, was der Vergleich daran braucht. */
class Tabellenvergleich {
  readonly gesamt: Bestand;
  private readonly jeMandant = new Map<string, Gruppe[]>();
  private zuordnung: Map<string, string> | undefined;
  private readonly verteilungen = new Map<string, Verteilung>();
  private gelesen = 0;

  constructor(
    readonly tabelle: Tabelle,
    readonly gruppen: ReadonlyMap<string, Gruppe>,
    private readonly owner: Client,
    private readonly kanzlei: string,
    private readonly grenze: typeof AUFSCHLUESSELN,
  ) {
    this.gesamt = [...gruppen.values()].reduce<Bestand>(vereint, LEERER_BESTAND);
    for (const g of gruppen.values()) {
      for (const m of new Set([...g.eine, ...g.alle])) {
        this.jeMandant.set(m, [...(this.jeMandant.get(m) ?? []), g]);
      }
    }
  }

  /** Gruppen, die der Zugang überhaupt sehen könnte: ein Kontakt nur solche seines Mandanten. */
  moegliche(zugang: Zugang): Iterable<Gruppe> {
    if (zugang.konto !== 'CLIENT_CONTACT') return this.gruppen.values();
    return [...zugang.erlaubt!].flatMap((m) => this.jeMandant.get(m) ?? []);
  }

  verborgen(zugang: Zugang, gruppe: Gruppe): string | null {
    return verborgenDurch(zugang, this.tabelle.name, gruppe);
  }

  soll(zugang: Zugang): Bestand {
    if (geschlossen(zugang.konto, this.tabelle.name)) return LEERER_BESTAND;
    let summe = LEERER_BESTAND;
    for (const gruppe of this.moegliche(zugang)) {
      if (!this.verborgen(zugang, gruppe)) summe = vereint(summe, gruppe);
    }
    return summe;
  }

  async zuordnungen(): Promise<Map<string, string>> {
    this.zuordnung ??= await zuordnungLesen(this.owner, this.tabelle, this.kanzlei);
    return this.zuordnung;
  }

  /**
   * Liest die sichtbaren Zeilen dieser Zugänge und verteilt sie auf die Gruppen, bei
   * gleicher Sicht einmal und höchstens bis zur Grenze.
   */
  async verteilen(sichten: Sichten, zugaenge: readonly Zugang[]): Promise<void> {
    const name = this.tabelle.name;
    const offen = new Map<string, Zugang>();
    for (const zugang of zugaenge) {
      const klasse = klasseIn(sichten, name, zugang);
      const { anzahl } = sichten.bestand(name, zugang)!;
      if (this.verteilungen.has(klasse) || offen.has(klasse)) continue;
      if (this.verteilungen.size + offen.size >= this.grenze.sichten) break;
      if (this.gelesen + anzahl > this.grenze.zeilen) continue;
      this.gelesen += anzahl;
      offen.set(klasse, zugang);
    }
    if (offen.size === 0) return;
    const zuordnung = await this.zuordnungen();
    await sichten.kennungen(name, [...offen.values()], (zugang, kennungen) => {
      const verteilt = new Map<string, string[]>();
      for (const k of kennungen) {
        const gruppe = zuordnung.get(k) ?? '';
        const liste = verteilt.get(gruppe);
        if (liste) liste.push(k);
        else verteilt.set(gruppe, [k]);
      }
      this.verteilungen.set(klasseIn(sichten, name, zugang), verteilt);
    });
  }

  /** Unter '' stehen Zeilen, die es in dieser Kanzlei nicht gibt. undefined: nicht gelesen. */
  verteilung(sichten: Sichten, zugang: Zugang): Verteilung | undefined {
    return this.verteilungen.get(klasseIn(sichten, this.tabelle.name, zugang));
  }

  /** Bis zu zehn Zeilen der Gruppen, die der Zugang nicht sieht. */
  async fehlende(gruppen: ReadonlySet<string>, sichtbar: Verteilung): Promise<string[]> {
    const gefunden: string[] = [];
    const jeGruppe = new Map([...gruppen].map((g) => [g, new Set(sichtbar.get(g))]));
    for (const [k, g] of await this.zuordnungen()) {
      if (jeGruppe.get(g)?.has(k) === false && gefunden.push(k) === 10) break;
    }
    return gefunden.sort();
  }
}

/** Zählt je Regel und Kontoart Personen und Zeilen. */
class Verlustliste {
  private readonly eintraege = new Map<
    string,
    { regel: string; konto: Konto; personen: Set<string>; zeilen: Record<string, number> }
  >();

  dazu(regel: string, zugang: Zugang, tabelle: string, anzahl: number): void {
    if (anzahl <= 0) return;
    const k = `${regel}|${zugang.konto}`;
    const eintrag = this.eintraege.get(k) ?? {
      regel,
      konto: zugang.konto,
      personen: new Set<string>(),
      zeilen: {},
    };
    eintrag.personen.add(zugang.id);
    eintrag.zeilen[tabelle] = (eintrag.zeilen[tabelle] ?? 0) + anzahl;
    this.eintraege.set(k, eintrag);
  }

  liste(): Verlust[] {
    return [...this.eintraege.values()].map((e) => ({ ...e, personen: e.personen.size }));
  }
}

interface Stand {
  zugang: Zugang;
  neu: Bestand;
  alt: Bestand | undefined;
  soll: Bestand;
}

class Lauf {
  private readonly verluste = new Verlustliste();
  private readonly hinzu = new Map<string, Vergleich['hinzugekommen'][number]>();
  private readonly ohneZeilen = new Map<string, OhneZeilen>();
  private readonly mitKennungen = new Map<string, number>();
  readonly befunde: Befund[] = [];
  readonly personen: Personenwerte[];

  constructor(
    private readonly alle: readonly Zugang[],
    private readonly neu: Sichten,
    private readonly alt: Sichten | undefined,
  ) {
    this.personen = alle.map((z) => ({
      person: z.id,
      konto: z.konto,
      neu: {},
      soll: 0,
      neuGesamt: 0,
      fristenNeu: 0,
      ...(alt ? { altGesamt: 0, fristenAlt: 0 } : {}),
    }));
  }

  async tabelle(t: Tabellenvergleich): Promise<void> {
    const name = t.tabelle.name;
    const stand = this.alle.flatMap((zugang, i): Stand[] => {
      const neu = this.neu.bestand(name, zugang);
      if (!neu) return [];
      const [alt, soll] = [this.alt?.bestand(name, zugang), t.soll(zugang)];
      this.zaehlen(this.personen[i]!, name, { neu, alt, soll });
      return [{ zugang, neu, alt, soll }];
    });
    const falsch = stand.filter((s) => !gleich(s.neu, s.soll));
    const anders = stand.filter((s) => s.alt && !gleich(s.alt, s.neu));
    const nurZugang = (s: Stand) => s.zugang;
    // Fehler zuerst: Für sie reicht die Grenze eher als für Erklärungen.
    await t.verteilen(this.neu, falsch.map(nurZugang));
    if (this.alt) {
      const teilweise = anders.filter((s) => !gleich(s.alt!, t.gesamt));
      await t.verteilen(this.alt, teilweise.map(nurZugang));
    }
    for (const { zugang } of falsch) await this.abweichung(t, zugang);
    for (const s of anders) this.aenderung(t, s);
  }

  ergebnis() {
    return {
      befunde: this.befunde,
      verluste: this.verluste.liste(),
      hinzugekommen: [...this.hinzu.values()],
      nichtAufgeschluesselt: [...this.ohneZeilen.values()],
      personen: this.personen,
    };
  }

  private zaehlen(
    werte: Personenwerte,
    tabelle: string,
    { neu, alt, soll }: Omit<Stand, 'zugang'>,
  ): void {
    const frist = FRISTEN_UND_AUFGABEN.includes(tabelle);
    if (neu.anzahl > 0) werte.neu[tabelle] = neu.anzahl;
    werte.neuGesamt += neu.anzahl;
    werte.soll += soll.anzahl;
    if (frist) werte.fristenNeu += neu.anzahl;
    if (!alt) return;
    werte.altGesamt! += alt.anzahl;
    if (frist) werte.fristenAlt! += alt.anzahl;
  }

  /** Vergleicht Zeile für Zeile, was der Zugang zu viel oder zu wenig sieht. */
  private async abweichung(t: Tabellenvergleich, zugang: Zugang): Promise<void> {
    const sichtbar = t.verteilung(this.neu, zugang);
    if (!sichtbar) return this.nurGezaehlt('Abweichung', zugang, t.tabelle.name);
    const regeln: Record<string, number> = {};
    const zuViel: string[] = [];
    for (const [g, kennungen] of sichtbar) {
      const grund = g ? t.verborgen(zugang, t.gruppen.get(g)!) : 'andere-kanzlei';
      if (!grund) continue;
      regeln[grund] = (regeln[grund] ?? 0) + kennungen.length;
      if (zuViel.length < 10) zuViel.push(...kennungen.slice(0, 10 - zuViel.length));
    }
    const zuWeit = Object.values(regeln).reduce((a, b) => a + b, 0);
    if (zuWeit > 0) {
      await this.melden(
        { art: 'zu weit', tabelle: t.tabelle.name, anzahl: zuWeit, regeln },
        zugang,
        () => Promise.resolve(zuViel.sort()),
      );
    }
    const luecken = new Set<string>();
    let zuEng = 0;
    for (const gruppe of t.moegliche(zugang)) {
      const fehlt = gruppe.anzahl - (sichtbar.get(gruppe.schluessel)?.length ?? 0);
      if (fehlt <= 0 || t.verborgen(zugang, gruppe)) continue;
      zuEng += fehlt;
      luecken.add(gruppe.schluessel);
    }
    if (zuEng > 0) {
      await this.melden(
        { art: 'zu eng', tabelle: t.tabelle.name, anzahl: zuEng, regeln: {} },
        zugang,
        () => t.fehlende(luecken, sichtbar),
      );
    }
  }

  private async melden(
    befund: Pick<Befund, 'art' | 'tabelle' | 'anzahl' | 'regeln'>,
    zugang: Zugang,
    kennungen: () => Promise<string[]>,
  ): Promise<void> {
    const k = `${befund.art}|${befund.tabelle}|${zugang.konto}`;
    const bisher = this.mitKennungen.get(k) ?? 0;
    this.mitKennungen.set(k, bisher + 1);
    const genannt = bisher < MIT_KENNUNGEN ? await kennungen() : [];
    const eintrag: Befund = {
      ...befund,
      person: zugang.id,
      konto: zugang.konto,
      kennungen: genannt,
    };
    this.befunde.push(eintrag);
    if (befund.art !== 'zu eng' || !this.alt || genannt.length === 0) return;
    const vorher = (await this.alt.sichtbare(befund.tabelle, zugang, genannt)).length;
    eintrag.vorher =
      vorher === 0 ? 'verborgen' : vorher === genannt.length ? 'sichtbar' : 'teilweise sichtbar';
  }

  /** Ordnet jede Zeile, die der Zugang nicht mehr sieht, der Regel zu, die sie verbirgt. */
  private aenderung(t: Tabellenvergleich, { zugang, neu, alt, soll }: Stand): void {
    const name = t.tabelle.name;
    const alles = gleich(alt!, t.gesamt);
    const vorher = alles ? undefined : t.verteilung(this.alt!, zugang);
    const wieSoll = gleich(neu, soll);
    const nachher = wieSoll ? undefined : t.verteilung(this.neu, zugang);
    if ((!alles && !vorher) || (!wieSoll && !nachher)) {
      return this.nurGezaehlt('Änderung', zugang, name);
    }
    const jetzt = (g: Gruppe) =>
      nachher ? (nachher.get(g.schluessel)?.length ?? 0) : t.verborgen(zugang, g) ? 0 : g.anzahl;
    let mehr = 0;
    let eigene = 0;
    for (const g of t.moegliche(zugang)) {
      const bisher = alles ? g.anzahl : (vorher!.get(g.schluessel)?.length ?? 0);
      eigene += bisher;
      const grund = t.verborgen(zugang, g);
      if (grund) this.verluste.dazu(grund, zugang, name, bisher - jetzt(g));
      else mehr += Math.max(0, jetzt(g) - bisher);
    }
    if (zugang.konto === 'CLIENT_CONTACT') {
      // Was ein Kontakt vorher von anderen Mandanten sah, zählt nur als Summe.
      const gesamt = alles ? t.gesamt.anzahl : anzahlDer(vorher!);
      const uebrigJetzt = nachher
        ? anzahlDer(nachher) - anzahlDer(nachher, t.moegliche(zugang))
        : 0;
      const grund = geschlossen(zugang.konto, name) ?? 'fremder-mandant';
      this.verluste.dazu(grund, zugang, name, gesamt - eigene - uebrigJetzt);
    }
    if (mehr > 0) {
      const k = `${name}|${zugang.konto}`;
      const bisher = this.hinzu.get(k) ?? {
        konto: zugang.konto,
        tabelle: name,
        personen: 0,
        zeilen: 0,
      };
      this.hinzu.set(k, { ...bisher, personen: bisher.personen + 1, zeilen: bisher.zeilen + mehr });
    }
  }

  private nurGezaehlt(was: OhneZeilen['was'], { konto }: Zugang, tabelle: string): void {
    const k = `${was}|${tabelle}|${konto}`;
    const personen = (this.ohneZeilen.get(k)?.personen ?? 0) + 1;
    this.ohneZeilen.set(k, { was, konto, tabelle, personen });
  }
}

async function zuweisungen(
  v: Verbindungen,
  tabellen: readonly Tabelle[],
  zugang: Zugang,
): Promise<Zuweisung[]> {
  const gefunden: Zuweisung[] = [];
  const lesen = async (was: string, bezug: string, sql: string) => {
    const { rows } = await v.owner.query<{ kennung: string; mandanten: string[] }>(sql, [
      zugang.id,
      [...zugang.erlaubt!],
    ]);
    gefunden.push(...rows.map((zeile) => ({ person: zugang.id, was, bezug, ...zeile })));
  };
  // Vertretung und fachliche Zuordnung geben nach ACCESS-CLIENT-MODE-001 keinen Zugriff.
  await lesen(
    'Vertretungen und fachliche Zuordnungen',
    'client_responsibility.role',
    `SELECT role || ' ' || client_id AS kennung, ARRAY[client_id] AS mandanten
       FROM client_responsibility WHERE staff_id = $1 AND client_id <> ALL ($2::uuid[]) ORDER BY 1`,
  );
  for (const [name, spalte, was] of ZUGEWIESEN) {
    const t = tabellen.find((tabelle) => tabelle.name === name)!;
    await lesen(
      was,
      `${name}.${spalte}`,
      `SELECT kennung, eine || alle AS mandanten
         FROM (SELECT ${t.kennung} AS kennung, ${t.eine} AS eine, ${t.alle} AS alle
                 FROM ${t.von} WHERE t."${spalte}" = $1) zeile
        WHERE (cardinality(eine) > 0 AND NOT eine && $2::uuid[]) OR NOT alle <@ $2::uuid[]
        ORDER BY 1`,
    );
  }
  return gefunden;
}

/** Vergleicht eine Kanzlei. Alle Verbindungen stehen in einer lesenden Transaktion. */
export async function vergleiche(
  v: Verbindungen,
  kanzlei: string,
  vorgabe: Vorgabe,
): Promise<Vergleich> {
  const katalog = await katalogLesen(v.owner);
  const tabellen = await tabellenMitMandant(v.owner, katalog);
  const namen = tabellen.map((t) => t.name);
  const alle = await zugaenge(v, kanzlei);
  const kontakte = alle.filter((z) => z.konto === 'CLIENT_CONTACT').length;
  const konten = alle.length - kontakte - 1;
  vorgabe.fortschritt(
    `Kanzlei ${kanzlei}: ${konten} Konten, ${kontakte} Kontakte, ${namen.length} Tabellen`,
  );

  // Die Quellenprüfung eines Dossiers antwortet nur im Kontext der Kanzlei.
  await v.owner.query(
    `SELECT set_config('app.current_tenant_id', $1, true),
            set_config('app.current_actor_type', 'SYSTEM', true)`,
    [kanzlei],
  );
  const vergleiche: Tabellenvergleich[] = [];
  const grenze = vorgabe.aufschluesseln ?? AUFSCHLUESSELN;
  for (const t of tabellen) {
    const gruppen = await gruppenLesen(v.owner, t, kanzlei);
    vergleiche.push(new Tabellenvergleich(t, gruppen, v.owner, kanzlei, grenze));
  }

  // Die alte Sicht erklärt nur; ihr bleibt ein Drittel und was die neue nicht braucht.
  const vorgaben = { ...vorgabe, zeit: { rest: v.alt ? (vorgabe.zeit * 2) / 3 : vorgabe.zeit } };
  const neu = new Sichten('neue Sicht', v.neu, katalog, kanzlei, alle);
  await neu.messen(namen, vorgaben);
  let alt: Sichten | undefined;
  let damals: string[] = [];
  if (v.alt) {
    vorgaben.zeit.rest += vorgabe.zeit / 3;
    const alterKatalog = await katalogLesen(v.alt[0]!);
    damals = namen.filter((name) => alterKatalog.has(name));
    alt = new Sichten('alte Sicht', v.alt, alterKatalog, kanzlei, alle);
    await alt.messen(damals, vorgaben);
  }

  vorgabe.fortschritt('Sichten auswerten');
  const lauf = new Lauf(alle, neu, alt);
  const melden = imTakt(vorgabe.fortschritt, vergleiche.length);
  for (const [i, t] of vergleiche.entries()) {
    await lauf.tabelle(t);
    melden(i + 1, 'Sichten auswerten, Tabellen');
  }
  const zugewiesen: Zuweisung[] = [];
  for (const zugang of alle.filter((z) => z.konto === 'STAFF')) {
    zugewiesen.push(...(await zuweisungen(v, tabellen, zugang)));
  }
  return {
    kanzlei,
    modus: (await readAccessPolicyTx(v.ownerTx, kanzlei)).clientAccessMode,
    konten,
    kontakte,
    tabellen: namen.length,
    zeilen: vergleiche.reduce((n, t) => n + t.gesamt.anzahl, 0),
    ...lauf.ergebnis(),
    zugewiesen,
    nichtGeprueft: { neu: neu.umfang(namen), alt: alt?.umfang(damals) ?? [] },
    vorherUnbekannt: alt ? namen.filter((name) => !damals.includes(name)) : [],
  };
}
