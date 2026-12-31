// =============================================================================
// Rechnet aus schutzklassen.ts aus, was die Schutzprobe je Person messen soll: das
// Ziel und, mit den bekannten Abweichungen, den heutigen Stand.
// =============================================================================

import { PERSONEN, type Person } from './probewelt';
import {
  ABWEICHUNGEN,
  NUR_MIT_EINZELRECHT,
  SCHUTZKLASSEN,
  type Sonderzeile,
} from './schutzklassen';
import type { AM_OFFENEN, Schutzbild } from './schutzprobe';

type Angaben = Partial<Schutzbild>;

/** Zuordnung ohne Zugriff: dasselbe Ziel wie eine Person ganz ohne Zuordnung. */
const ZIEL_WIE = { vertretung: 'fremd', fachlich: 'fremd' } as const;
/** Policies, die nur die Kanzlei prüfen, unterscheiden auch diese Konten nicht. */
const HEUTE_WIE = {
  ...ZIEL_WIE,
  pruefer: 'fremd',
  gesperrt: 'fremd',
  ohneEinzelrecht: 'fremd',
  kontaktZweitprofil: 'kontaktFremd',
  kontaktGesperrt: 'kontaktFremd',
} as const;

const ohne = (rechte: string, weg = '') => [...rechte].filter((r) => !weg.includes(r)).join('');
const vereint = (...rechte: string[]) =>
  [...'rawd'].filter((recht) => rechte.some((menge) => menge.includes(recht))).join('');

/** Ergänzt Personen, die nicht genannt sind, um die Angabe ihrer Bezugsperson. */
function ergaenzt(angaben: Angaben, wie: Partial<Record<Person, Person>>): Schutzbild {
  return Object.fromEntries(
    PERSONEN.map((p) => [p, angaben[p] ?? (wie[p] && angaben[wie[p]]) ?? '']),
  ) as Schutzbild;
}

const plus = (ziel: Schutzbild, mehr: Schutzbild): Schutzbild =>
  Object.fromEntries(PERSONEN.map((p) => [p, vereint(ziel[p], mehr[p])])) as Schutzbild;

export const mandantentabellen = (): string[] =>
  Object.keys(SCHUTZKLASSEN).filter((tabelle) => SCHUTZKLASSEN[tabelle]![0] === 'MANDANT');

/**
 * Konten, für die das Ziel an Tabellen der ganzen Kanzlei nichts festlegt: Ob die
 * Datenbank dort auch Prüferkonten und inaktive Konten ausschließt, ist offen. Sie
 * dürfen nur nicht mehr als `fremd` und `kontaktFremd`.
 */
const offenGelassen = (tabelle: string): boolean =>
  ['KANZLEI', 'GLOBAL'].includes(SCHUTZKLASSEN[tabelle]![0]);

/** Trennt vom gemessenen Bild ab, was das Ziel offen lässt, und nennt dort zu weite Rechte. */
export function gemessen(tabelle: string, bild: Schutzbild): [Schutzbild, string[]] {
  if (!offenGelassen(tabelle)) return [bild, []];
  const offen = { pruefer: 'fremd', gesperrt: 'fremd', kontaktGesperrt: 'kontaktFremd' } as const;
  const zuweit = Object.entries(offen).filter(
    ([person, bezug]) => ohne(bild[person as Person], bild[bezug]) !== '',
  );
  return [{ ...bild, pruefer: '', gesperrt: '', kontaktGesperrt: '' }, zuweit.map(([p]) => p)];
}

/** Ziel an der Zeile des vertraulichen Mandanten. */
export function ziel(tabelle: string): Schutzbild {
  const [klasse, kanzlei, portal = '', einzeln = {}] = SCHUTZKLASSEN[tabelle]!;
  const [leitung, zustaendig = leitung, system = leitung] = kanzlei.split('/') as [string];
  const alle = klasse === 'KANZLEI' || klasse === 'GLOBAL';
  const global = klasse === 'GLOBAL' ? 'r' : '';
  const fremd = einzeln.fremd ?? (alle ? zustaendig : '');
  // Diese Person hat Zugriff, die Zeile stammt aber nicht von ihr: wie die Leitung.
  const zugeordnet = klasse === 'MANDANT' ? leitung : alle ? fremd : '';
  return ergaenzt(
    {
      leitung,
      zustaendig,
      system,
      fremd,
      ohneEinzelrecht: ohne(zugeordnet, NUR_MIT_EINZELRECHT[tabelle]),
      kontakt: portal,
      kontaktFremd: alle ? portal : '',
      kontaktZweitprofil: alle ? portal : '',
      andereKanzlei: global,
      ohneKontext: global,
      ...einzeln,
    },
    ZIEL_WIE,
  );
}

const mehr = (tabelle: string): Schutzbild => ergaenzt(ABWEICHUNGEN[tabelle] ?? {}, HEUTE_WIE);

const ohneOffene = (tabelle: string, bild: Schutzbild): Schutzbild => gemessen(tabelle, bild)[0];

export function heute(tabelle: string): Schutzbild {
  return ohneOffene(tabelle, plus(ziel(tabelle), mehr(tabelle)));
}

/**
 * ACCESS-CLIENT-MODE-001: Mit OPEN arbeiten alle Mitarbeitenden daran, mit RESTRICTED nur
 * Zuständige und Leitung. Eigene Vorgänge kann dort niemand außer `fremd` haben, deshalb
 * gelten sonst die Rechte der Leitung.
 */
export function heuteAmOffenen(
  tabelle: string,
  modus: 'OPEN' | 'RESTRICTED',
): Record<(typeof AM_OFFENEN)[number], string> {
  const soll = ziel(tabelle);
  const zuviel = mehr(tabelle);
  const offen = modus === 'OPEN';
  const ohneZuordnung = vereint(offen ? soll.leitung : '', zuviel.fremd);
  return {
    leitung: vereint(soll.leitung, zuviel.leitung),
    zustaendig: ohneZuordnung,
    fremd: vereint(soll.zustaendig, zuviel.zustaendig),
    system: vereint(soll.system, zuviel.system),
    vertretung: ohneZuordnung,
    pruefer: zuviel.pruefer,
    gesperrt: zuviel.gesperrt,
  };
}

export const heuteAnSonderzeile = ({ tabelle, ziel: soll, mehr: zuviel = {} }: Sonderzeile) =>
  ohneOffene(tabelle, plus(ergaenzt(soll, ZIEL_WIE), ergaenzt(zuviel, HEUTE_WIE)));

/** Abweichungen, die das Ziel ohnehin erlaubt, als `tabelle.person`. */
export function ueberfluessigeAbweichungen(sonderzeilen: readonly Sonderzeile[]): string[] {
  const doppelt = (name: string, soll: Schutzbild, zuviel: Angaben) =>
    Object.entries(zuviel)
      .filter(([person, rechte]) => [...rechte].some((r) => soll[person as Person].includes(r)))
      .map(([person]) => `${name}.${person}`);
  return [
    ...Object.entries(ABWEICHUNGEN).flatMap(([t, zuviel]) => doppelt(t, ziel(t), zuviel)),
    ...sonderzeilen.flatMap(({ fall, ziel: soll, mehr: zuviel = {} }) =>
      doppelt(fall, ergaenzt(soll, ZIEL_WIE), zuviel),
    ),
  ];
}
