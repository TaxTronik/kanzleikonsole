// =============================================================================
// Ausgabe von pnpm verify:client-access für jemanden, der nur das Update einspielt:
// was geprüft wurde, was sich gewollt geändert hat, was abweicht und was zu tun ist.
// Nur Zahlen und Kennungen, keine Namen und Inhalte.
// =============================================================================

import type { Befund, Konto, Vergleich } from './client-access-comparison';
import { beschreibung } from './client-access-rules';

/** Mehr Einträge je Abschnitt stehen nur in der Datei. */
const HOECHSTENS = 20;

const zahl = (n: number) => n.toLocaleString('de-DE');
const summe = (werte: readonly number[]) => werte.reduce((a, b) => a + b, 0);

const KONTO: Record<Konto, readonly [einer: string, mehrere: string]> = {
  STAFF: ['Mitarbeitende Person', 'Mitarbeitende'],
  FIBU_AUDITOR: ['Prüferkonto', 'Prüferkonten'],
  CLIENT_CONTACT: ['Kontakt', 'Kontakte'],
  SYSTEM: ['Hintergrundprozesse', 'Hintergrundprozesse'],
};

const anzahlVon = (konto: Konto, n: number) =>
  konto === 'SYSTEM' ? KONTO.SYSTEM[0] : `${zahl(n)} ${KONTO[konto][n === 1 ? 0 : 1]}`;
const einer = (konto: Konto, person: string) => `${KONTO[konto][0]} ${person}`.trim();

function gekuerzt(zeilen: readonly string[], einzug: string): string[] {
  if (zeilen.length <= HOECHSTENS) return [...zeilen];
  const rest = zahl(zeilen.length - HOECHSTENS);
  return [
    ...zeilen.slice(0, HOECHSTENS),
    `${einzug}… und ${rest} weitere, vollständig mit --json <Datei>`,
  ];
}

function nachSchluessel<T>(liste: readonly T[], schluessel: (t: T) => string): T[][] {
  const gruppen = new Map<string, T[]>();
  for (const t of liste) gruppen.set(schluessel(t), [...(gruppen.get(schluessel(t)) ?? []), t]);
  return [...gruppen.values()];
}

function umfang(v: Vergleich): string[] {
  const teil = (was: string, tabellen: Vergleich['nichtGeprueft']['neu']) =>
    tabellen.length === 0
      ? []
      : [
          `  ${was} nur bei einem Teil der Kontakte geprüft (alle: --vollstaendig, dauert länger):`,
          ...tabellen.map((t) => `    ${t.tabelle}: ${zahl(t.geprueft)} von ${zahl(t.von)}`),
        ];
  return [
    `  Geprüft: ${zahl(v.konten)} Konten der Kanzlei, ${zahl(v.kontakte)} Kontakte und die Hintergrundprozesse`,
    `  an ${v.tabellen} Tabellen mit ${zahl(v.zeilen)} Zeilen.`,
    ...teil('Jetzige Sicht', v.nichtGeprueft.neu),
    ...teil('Vorherige Sicht', v.nichtGeprueft.alt),
    ...(v.vorherUnbekannt.length > 0
      ? [`  In der alten Kopie noch nicht vorhanden: ${v.vorherUnbekannt.join(', ')}`]
      : []),
  ];
}

const verloreneFristen = (p: Vergleich['personen'][number]) => (p.fristenAlt ?? 0) - p.fristenNeu;

function sichtbareZeilen(v: Vergleich): string[] {
  const zeile = (p: Vergleich['personen'][number]) => {
    const vorher = p.altGesamt === undefined ? '' : `vorher ${zahl(p.altGesamt)}, `;
    const fristen =
      p.fristenAlt === undefined
        ? ''
        : `; davon Fristen und Aufgaben vorher ${zahl(p.fristenAlt)}, jetzt ${zahl(p.fristenNeu)}`;
    return `    ${einer(p.konto, p.person)}: ${vorher}jetzt ${zahl(p.neuGesamt)}, vorgesehen ${zahl(p.soll)}${fristen}`;
  };
  const kontakte = v.personen.filter((p) => p.konto === 'CLIENT_CONTACT');
  const einzeln = v.personen
    .filter((p) => p.konto !== 'CLIENT_CONTACT')
    .sort((a, b) => verloreneFristen(b) - verloreneFristen(a));
  const jetzt = zahl(summe(kontakte.map((p) => p.neuGesamt)));
  const soll = zahl(summe(kontakte.map((p) => p.soll)));
  return [
    '  Sichtbare Zeilen:',
    ...gekuerzt(einzeln.map(zeile), '    '),
    ...(kontakte.length > 0
      ? [
          `    ${anzahlVon('CLIENT_CONTACT', kontakte.length)} zusammen: jetzt ${jetzt}, vorgesehen ${soll}`,
        ]
      : []),
  ];
}

function tabellenliste(zeilen: Record<string, number>): string {
  const sortiert = Object.entries(zeilen).sort((a, b) => b[1] - a[1]);
  const erste = sortiert.slice(0, 5).map(([tabelle, n]) => `${tabelle} ${zahl(n)}`);
  const rest = sortiert.length - erste.length;
  if (rest === 0) return erste.join(', ');
  return `${erste.join(', ')} und ${rest === 1 ? 'eine weitere Tabelle' : `${rest} weitere Tabellen`}`;
}

function gewollt(v: Vergleich): string[] {
  const einzeln = [...v.verluste]
    .sort((a, b) => a.konto.localeCompare(b.konto) || a.regel.localeCompare(b.regel))
    .flatMap((e) => {
      const { zeilen, quelle } = beschreibung(e.regel);
      return [
        `    ${anzahlVon(e.konto, e.personen)} nicht mehr: ${zeilen}`,
        `      ${tabellenliste(e.zeilen)}`,
        `      Regel ${e.regel} (${quelle})`,
      ];
    });
  const dazu = v.hinzugekommen.map(
    (h) => `    ${anzahlVon(h.konto, h.personen)} neu: ${h.tabelle} ${zahl(h.zeilen)}`,
  );
  // Die jetzige Sicht ist auch dort mit dem Soll verglichen.
  const summarisch = v.nichtAufgeschluesselt
    .filter((o) => o.was === 'Änderung')
    .map(
      (o) => `    ${anzahlVon(o.konto, o.personen)}: ${o.tabelle} geändert, Zeilen nicht gezählt`,
    );
  if (einzeln.length + dazu.length + summarisch.length === 0) {
    return ['  Gegenüber vorher hat sich nichts geändert.'];
  }
  const geprueft = v.nichtGeprueft.alt.length > 0 ? ', nur geprüfte Kontakte' : '';
  return [
    `  Gewollt anders als vorher, nichts zu tun (Zeilen über alle Personen summiert${geprueft}):`,
    ...einzeln,
    ...dazu,
    ...summarisch,
  ];
}

function zuweisungen(v: Vergleich): string[] {
  if (v.zugewiesen.length === 0) return [];
  const zeilen = nachSchluessel(v.zugewiesen, (z) => z.person)
    .sort((a, b) => b.length - a.length)
    .map((person) => {
      const arten = nachSchluessel(person, (z) => z.was);
      return `    ${person[0]!.person}: ${arten.map((a) => `${a[0]!.was} ${zahl(a.length)}`).join(', ')}`;
    });
  return [
    `  Hinweis für die Kanzlei, kein Fehler: ${anzahlVon('STAFF', zeilen.length)} mit Zuweisungen an Mandanten,`,
    '  auf die sie keinen Zugriff haben. Zuständigkeit oder Zuweisung ändern, sonst bleibt',
    '  womöglich etwas liegen; die Kennungen stehen in der Datei aus --json <Datei>:',
    ...gekuerzt(zeilen, '    '),
  ];
}

/** Bei einer Stichprobe mit ihrer Größe: Betroffen sind dann vermutlich mehr. */
function betroffen(v: Vergleich, konto: Konto, tabelle: string, n: number): string {
  const teil = v.nichtGeprueft.neu.find((t) => t.tabelle === tabelle);
  if (konto !== 'CLIENT_CONTACT' || !teil) return anzahlVon(konto, n);
  return `${zahl(n)} von ${zahl(teil.geprueft)} geprüften Kontakten`;
}

/** Gleichartige Befunde zusammen: Betrifft ein Fehler tausend Kontakte, ist es doch einer. */
function befunde(v: Vergleich): string[] {
  const abschnitte = nachSchluessel(v.befunde, (b) => `${b.art}|${b.tabelle}|${b.konto}`).map(
    (gruppe) => {
      const erster: Befund = gruppe[0]!;
      const zeilen = zahl(summe(gruppe.map((b) => b.anzahl)));
      const regeln = [...new Set(gruppe.flatMap((b) => Object.keys(b.regeln)))].map((regel) => {
        const { zeilen: was, quelle } = beschreibung(regel);
        return `    Verborgen sein müssten: ${was}; Regel ${regel} (${quelle})`;
      });
      const was =
        erster.art === 'zu weit'
          ? `${zeilen} Zeilen sichtbar, die verborgen sein müssten`
          : `${zeilen} Zeilen verborgen, die sichtbar sein müssten`;
      return [
        `  FEHLER ${erster.art}: ${betroffen(v, erster.konto, erster.tabelle, gruppe.length)}, Tabelle ${erster.tabelle}: ${was}`,
        ...regeln,
        ...(erster.vorher ? [`    Diese Zeilen waren vorher ${erster.vorher}.`] : []),
        `    Beispiel ${einer(erster.konto, erster.person)}: ${erster.kennungen.slice(0, 3).join(' ')}`,
      ].join('\n');
    },
  );
  const ohneZeilen = v.nichtAufgeschluesselt
    .filter((o) => o.was === 'Abweichung')
    .map(
      (o) =>
        `  FEHLER: ${betroffen(v, o.konto, o.tabelle, o.personen)}, Tabelle ${o.tabelle}: weicht ab, Zeilen nicht einzeln bestimmt`,
    );
  return [...gekuerzt(abschnitte, '  '), ...ohneZeilen];
}

export const hatAbweichung = (v: Vergleich): boolean =>
  v.befunde.length > 0 || v.nichtAufgeschluesselt.some((o) => o.was === 'Abweichung');

export function kanzleiZeigen(v: Vergleich, mitAlt: boolean): string[] {
  return [
    '',
    `Kanzlei ${v.kanzlei}, Zugriffsmodus ${v.modus}`,
    ...umfang(v),
    ...sichtbareZeilen(v),
    ...(mitAlt ? gewollt(v) : []),
    ...zuweisungen(v),
    ...befunde(v),
  ];
}

export function ergebnisZeigen(alle: readonly Vergleich[], json: string | undefined): string[] {
  if (!alle.some(hatAbweichung)) {
    const teilweise = alle.some((v) => v.nichtGeprueft.neu.length > 0);
    return [
      '',
      'ERGEBNIS: BESTANDEN',
      'Jeder geprüfte Zugang sieht genau die vorgesehenen Zeilen. Es ist nichts zu tun.',
      ...(teilweise
        ? ['An den oben genannten Tabellen gilt das für eine Stichprobe der Kontakte.']
        : []),
    ];
  }
  const arten = new Set(alle.flatMap((v) => v.befunde.map((b) => b.art)));
  return [
    '',
    'ERGEBNIS: ABWEICHUNGEN, siehe FEHLER oben',
    'Was zu tun ist:',
    '- App und Worker angehalten lassen oder anhalten, bis der Anlass geklärt ist.',
    ...(arten.has('zu weit')
      ? [
          '- zu weit: Die Datenbank zeigt jemandem Angaben, die er nicht sehen darf; davor schützt',
          '  nur noch die Anwendung. Die Zugriffsregeln nicht zurücknehmen, das zeigt noch mehr.',
        ]
      : []),
    ...(arten.has('zu eng')
      ? [
          '- zu eng: Jemandem fehlen Angaben, womöglich Fristen. Muss die Kanzlei weiterarbeiten,',
          '  bevor der Fehler behoben ist: docs/operations/disaster-recovery.md, Abschnitt 9.3.',
        ]
      : []),
    `- Den Fehler melden, mit ${json ? `der Datei ${json}` : 'der Datei aus --json <Datei>'}. Sie enthält nur Zahlen und`,
    '  Kennungen. Was die Ausgabe bedeutet: docs/operations/day-2-operations.md,',
    '  „Zugriff je Person prüfen“.',
  ];
}
