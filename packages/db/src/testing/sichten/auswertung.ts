// =============================================================================
// Wertet die Meldungen des Beobachters aus: Welche Unterschiede sind Fehler, welche
// gewollt, und wo lief eine Anweisung nie mit verborgenen Zeilen?
// =============================================================================

import type { Meldung } from './lauf';

type Gemeldet = Extract<Meldung, { art: 'unterschied' }>;

/** Ein gewollter Unterschied. Die Liste darf nur kürzer werden. */
export interface Ausnahme {
  fingerabdruck: string;
  /** Pfad der Suite; ohne Angabe gilt der Eintrag für alle. */
  suite?: string;
  /** `wortlaut`: Die Anwendung weist danach selbst ab, nur die Meldung ändert sich. */
  art: 'gewollt' | 'wortlaut';
  grund: string;
}

export interface Gruppe {
  /** Warum rot; sonst die Art der Ausnahme. */
  urteil: 'system' | 'leitung' | 'zusätzlich' | 'ungeklärt' | Ausnahme['art'];
  rot: boolean;
  fingerabdruck: string;
  richtung: Gemeldet['richtung'];
  akteursart: string;
  tabellen: string[];
  anzahl: number;
  /** Davon in Transaktionen, die danach zurückgerollt wurden: Hinweis auf „wortlaut“. */
  verworfen: number;
  codes: string[];
  tests: string[];
}

export interface Auswertung {
  gruppen: Gruppe[];
  ueberfluessigeAusnahmen: Ausnahme[];
  verglichen: number;
  unbestaendig: number;
  ohneKontext: number;
  suiten: number;
  /** Tabellen mit geänderten Policies, an denen nie eine Zeile zu verbergen war, je Akteursart. */
  nieVerborgen: { tabellen: string[]; anweisungen: Array<{ tabelle: string; anzahl: number }> };
  texte: Record<string, string>;
}

const LEITUNG = ['ADMIN', 'PARTNER'];

function urteil(u: Gemeldet, ausnahme: Ausnahme | undefined): Gruppe['urteil'] {
  if (u.akteursart === 'SYSTEM') return 'system';
  if (u.rollen.some((rolle) => LEITUNG.includes(rolle))) return 'leitung';
  if (u.richtung === 'zusätzlich') return 'zusätzlich';
  return ausnahme?.art ?? 'ungeklärt';
}

const einmalig = (werte: Iterable<string>) => [...new Set(werte)].sort();

function gruppieren(unterschiede: Gemeldet[], ausnahmen: readonly Ausnahme[]) {
  const benutzt = new Set<Ausnahme>();
  const gruppen = new Map<string, Gruppe>();
  for (const u of unterschiede) {
    const ausnahme = ausnahmen.find(
      (a) => a.fingerabdruck === u.fingerabdruck && (a.suite ?? u.suite) === u.suite,
    );
    const ergebnis = urteil(u, ausnahme);
    if (ausnahme && ergebnis === ausnahme.art) benutzt.add(ausnahme);
    const merkmal = [ergebnis, u.fingerabdruck, u.richtung, u.akteursart].join('|');
    const gruppe = gruppen.get(merkmal) ?? {
      urteil: ergebnis,
      rot: !['gewollt', 'wortlaut'].includes(ergebnis),
      fingerabdruck: u.fingerabdruck,
      richtung: u.richtung,
      akteursart: u.akteursart,
      tabellen: u.tabellen,
      anzahl: 0,
      verworfen: 0,
      codes: [],
      tests: [],
    };
    gruppen.set(merkmal, {
      ...gruppe,
      anzahl: gruppe.anzahl + 1,
      verworfen: gruppe.verworfen + Number(u.ende === 'rollback'),
      codes: einmalig([
        ...gruppe.codes,
        ...(u.richtung === 'fehler' ? [`${u.alt} → ${u.neu}`] : []),
      ]),
      tests: einmalig([...gruppe.tests, `${u.suite} › ${u.test}`]),
    });
  }
  return { gruppen: [...gruppen.values()], benutzt };
}

function luecken(meldungen: readonly Meldung[], tabellen: readonly string[]) {
  const mitVerborgenen = new Map<string, number>();
  for (const m of meldungen) {
    if (m.art !== 'abdeckung') continue;
    const merkmal = `${m.tabelle}|${m.fingerabdruck}`;
    mitVerborgenen.set(merkmal, (mitVerborgenen.get(merkmal) ?? 0) + m.verborgen);
  }
  const je = (tabelle: string) =>
    [...mitVerborgenen].filter(([merkmal]) => merkmal.startsWith(`${tabelle}|`));
  return {
    tabellen: tabellen.filter((t) => je(t).every(([, anzahl]) => anzahl === 0)),
    anweisungen: tabellen
      .map((tabelle) => ({ tabelle, anzahl: je(tabelle).filter(([, n]) => n === 0).length }))
      .filter(({ anzahl }) => anzahl > 0),
  };
}

export function auswerten(
  meldungen: readonly Meldung[],
  tabellen: readonly string[],
  ausnahmen: readonly Ausnahme[] = [],
): Auswertung {
  const suiten = meldungen.filter((m) => m.art === 'suite');
  const { gruppen, benutzt } = gruppieren(
    meldungen.filter((m) => m.art === 'unterschied'),
    ausnahmen,
  );
  const summe = (feld: 'verglichen' | 'unbestaendig' | 'ohneKontext') =>
    suiten.reduce((bisher, s) => bisher + s[feld], 0);
  return {
    gruppen: gruppen.sort((a, b) => Number(b.rot) - Number(a.rot) || b.anzahl - a.anzahl),
    ueberfluessigeAusnahmen: ausnahmen.filter((a) => !benutzt.has(a)),
    verglichen: summe('verglichen'),
    unbestaendig: summe('unbestaendig'),
    ohneKontext: summe('ohneKontext'),
    suiten: suiten.length,
    nieVerborgen: luecken(meldungen, tabellen),
    texte: Object.fromEntries(
      meldungen.filter((m) => m.art === 'anweisung').map((m) => [m.fingerabdruck, m.text]),
    ),
  };
}
