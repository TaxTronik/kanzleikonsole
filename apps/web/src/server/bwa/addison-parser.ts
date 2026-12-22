// =============================================================================
// Parser für Addison-BWA-CSV (Format wie DEMODATEN/Addison/BWA/a*.csv)
//
// Aufbau:
//   Zeile 1: Spaltenüberschriften — "Nummer;Bezeichnung;Geschäftsjahr;Ant. 1;
//            Vorjahr;Ant. 1;Abw.;Abw.;Quartal;Ant. 1;Quartal;Ant. 1;Abw.;Abw.;"
//   Zeile 2: Periodenangaben — ";;01.25-12.25;in %;01.24-12.24;in %;in Tsd;in %;
//            10.25-12.25;in %;10.24-12.24;in %;in Tsd;in %;"
//   Zeile 3+: Datenzeilen — "1000;Umsatzerlöse;174869,59;99,70;…"
//
// Decimal: Komma. Header-Spaltentitel werden zur Periodenidentifikation genutzt.
// =============================================================================

import { importbetraege, leseImportbetrag } from './import-betrag';

export interface ParsedBwaPeriod {
  type: 'YEAR' | 'QUARTER' | 'MONTH';
  periodKey: string; // sortierbar: "2025", "2025-Q4", "2025-12"
  fromDate: Date;
  toDate: Date;
  label: string; // Anzeige: "Geschäftsjahr 2025"
  positions: ParsedBwaPosition[];
}

export interface ParsedBwaPosition {
  number: number;
  label: string;
  amount: number;
  sharePct: number | null;
}

export interface ParsedBwa {
  periods: ParsedBwaPeriod[];
  warnings: string[];
}

/**
 * Anteil in Prozent; nur zur Information, deshalb ohne Meldung verzichtbar. Ab
 * 1.000 % passt er nicht in die Spalte (Decimal 5,2) und hielte den Import auf.
 */
function parseShare(s: string): number | null {
  const anteil = leseImportbetrag(s);
  return typeof anteil === 'number' && Math.abs(anteil) < 999.995 ? anteil : null;
}

/**
 * Parst Headerzelle wie "01.25-12.25" oder "10.25-12.25".
 * Liefert Periodentyp, sortierbaren Schlüssel und Datumsbereich.
 */
function parsePeriodHeader(s: string): {
  type: 'YEAR' | 'QUARTER' | 'MONTH';
  periodKey: string;
  fromDate: Date;
  toDate: Date;
  label: string;
} | null {
  const m = s.match(/^(\d{2})\.(\d{2})-(\d{2})\.(\d{2})$/);
  if (!m) return null;
  const fromMonth = Number(m[1]);
  const fromYy = Number(m[2]);
  const toMonth = Number(m[3]);
  const toYy = Number(m[4]);
  // 2-stellige Jahre: < 70 → 20XX, sonst 19XX
  const fromYear = fromYy < 70 ? 2000 + fromYy : 1900 + fromYy;
  const toYear = toYy < 70 ? 2000 + toYy : 1900 + toYy;

  // Date.UTC normalisiert 00/13 still in ein anderes Jahr. Ein Import darf
  // dadurch weder einen anderen Zeitraum erfinden noch einen rueckwaerts
  // laufenden Bereich an die Hochrechnung weitergeben.
  if (fromMonth < 1 || fromMonth > 12 || toMonth < 1 || toMonth > 12) return null;
  if (fromYear * 12 + fromMonth > toYear * 12 + toMonth) return null;

  const fromDate = new Date(Date.UTC(fromYear, fromMonth - 1, 1));
  const lastDay = new Date(Date.UTC(toYear, toMonth, 0)).getUTCDate();
  const toDate = new Date(Date.UTC(toYear, toMonth - 1, lastDay));

  if (fromMonth === 1 && toMonth === 12 && fromYear === toYear) {
    return {
      type: 'YEAR',
      periodKey: String(fromYear),
      fromDate,
      toDate,
      label: `Geschäftsjahr ${fromYear}`,
    };
  }
  // Nur Kalenderquartale bekommen einen Q-Schluessel. Ein Bereich Februar
  // bis April ist kein Q2 und darf nicht mit April bis Juni kollidieren.
  if ((fromMonth - 1) % 3 === 0 && toMonth - fromMonth === 2 && fromYear === toYear) {
    const q = Math.ceil(toMonth / 3);
    return {
      type: 'QUARTER',
      periodKey: `${fromYear}-Q${q}`,
      fromDate,
      toDate,
      label: `Q${q} ${fromYear}`,
    };
  }
  if (fromMonth === toMonth && fromYear === toYear) {
    return {
      type: 'MONTH',
      periodKey: `${fromYear}-${String(fromMonth).padStart(2, '0')}`,
      fromDate,
      toDate,
      label: `${String(fromMonth).padStart(2, '0')}/${fromYear}`,
    };
  }
  return {
    type: 'YEAR',
    periodKey: `${fromYear}-${String(fromMonth).padStart(2, '0')}-${toYear}-${String(toMonth).padStart(2, '0')}`,
    fromDate,
    toDate,
    label: `${String(fromMonth).padStart(2, '0')}/${fromYear} – ${String(toMonth).padStart(2, '0')}/${toYear}`,
  };
}

export function parseAddisonBwaCsv(csv: string): ParsedBwa {
  const lines = csv.split(/\r?\n/);
  const warnings: string[] = [];

  if (lines.length < 3) {
    return { periods: [], warnings: ['Zu wenige Zeilen — keine BWA-Daten erkannt.'] };
  }

  const periodCols = (lines[1] ?? '').split(';');

  // Spalten-Indices der Periodenwerte: jede „Periode" ist eine Datenspalte (€)
  // gefolgt von einer Anteils-Spalte (% — meist „in %"). Wir suchen Spalten,
  // deren periodCols-Eintrag zu parsePeriodHeader passt.
  const periodSpec: Array<{
    valueCol: number;
    shareCol: number | null;
    meta: ReturnType<typeof parsePeriodHeader>;
  }> = [];
  for (let i = 0; i < periodCols.length; i++) {
    const m = parsePeriodHeader(periodCols[i] ?? '');
    if (m) {
      const shareCol = (periodCols[i + 1] ?? '').trim().toLowerCase().includes('%') ? i + 1 : null;
      periodSpec.push({ valueCol: i, shareCol, meta: m });
    }
  }

  if (periodSpec.length === 0) {
    return { periods: [], warnings: ['Keine Perioden-Spalten erkannt (z.B. „01.25-12.25").'] };
  }

  // Sammeln: pro Period einen Container
  const periods: ParsedBwaPeriod[] = periodSpec
    .filter((p) => p.meta)
    .map((p) => ({
      type: p.meta!.type,
      periodKey: p.meta!.periodKey,
      fromDate: p.meta!.fromDate,
      toDate: p.meta!.toDate,
      label: p.meta!.label,
      positions: [],
    }));

  const betraege = importbetraege();
  // Datenzeilen ab Zeile 3
  for (let li = 2; li < lines.length; li++) {
    const line = lines[li] ?? '';
    if (!line.trim()) continue;
    const cols = line.split(';');
    const numStr = (cols[0] ?? '').trim();
    if (!numStr || !/^\d+$/.test(numStr)) continue;
    const number = Number(numStr);
    const label = (cols[1] ?? '').trim();
    if (!label) continue;

    periodSpec.forEach((spec, pi) => {
      const period = periods[pi]!;
      const amount = betraege.lies(cols[spec.valueCol] ?? '', number, period.label);
      if (amount === null) return;
      const sharePct = spec.shareCol !== null ? parseShare(cols[spec.shareCol] ?? '') : null;
      period.positions.push({ number, label, amount, sharePct });
    });
  }

  // Perioden ohne Positionen aussortieren
  const filtered = periods.filter((p) => p.positions.length > 0);
  if (filtered.length === 0) {
    warnings.push('Datenzeilen erkannt, aber keine numerischen Werte extrahiert.');
  }
  warnings.push(...betraege.warnungen());

  return { periods: filtered, warnings };
}

/**
 * Liefert KPIs aus den Standardpositionen einer BWA.
 * Versteht sowohl Addison- (1990, 3030, 3150, 3250) als auch DATEV-Nummern
 * (1020 Umsatzerlöse, 1051 Gesamtleistung, 1100 Personalkosten, 1300 Betriebsergebnis,
 *  1380 Vorläufiges Ergebnis).
 */
export interface BwaKpis {
  revenue: number | null;
  costs: number | null;
  result: number | null;
  /** Ergebnis vor Ertragsteuern (DATEV 1345). Betriebsergebnis oder
   * vorläufiges DATEV-Ergebnis ersetzen eine fehlende Position nicht. */
  resultBeforeTax: number | null;
  resultMargin: number | null;
  personnelCost: number | null;
  personnelRatio: number | null;
}

const ADDISON_REVENUE = 1990;
const ADDISON_COSTS = 3150;
const ADDISON_RESULT = 3250;
const ADDISON_PERSONNEL = 3030;

const DATEV_REVENUE = 1020; // Umsatzerlöse
const DATEV_TOTAL_OUTPUT = 1051; // Gesamtleistung einschließlich Bestandsänderungen/Eigenleistungen
const DATEV_MATERIAL = 1060;
const DATEV_OTHER_OPERATING_INCOME = 1090;
const DATEV_TOTAL_COSTS = 1280; // Kostenarten ohne Material-/Wareneinkauf
const DATEV_RESULT = 1380; // Vorläufiges Ergebnis
const DATEV_RESULT_BEFORE_TAX = 1345; // Ergebnis vor Steuern
const DATEV_PERSONNEL = 1100;
const DATEV_OPERATING_RESULT = 1300; // Betriebsergebnis vor neutralen Aufwendungen/Erträgen

function datevOperatingCosts(positions: ReadonlyMap<number, number>): number | null {
  const material = positions.get(DATEV_MATERIAL);
  const costs = positions.get(DATEV_TOTAL_COSTS);
  if (material !== undefined && costs !== undefined) return material + costs;

  const output = positions.get(DATEV_TOTAL_OUTPUT);
  const otherIncome = positions.get(DATEV_OTHER_OPERATING_INCOME);
  const operatingResult = positions.get(DATEV_OPERATING_RESULT);
  if (output === undefined || otherIncome === undefined || operatingResult === undefined) {
    return null;
  }
  return output + otherIncome - operatingResult;
}

/** Standardspalten der Kompaktform mit den Merkmalen ihrer normalisierten Überschrift. */
const KOMPAKTSPALTEN = [
  { number: ADDISON_REVENUE, label: 'Summe Erlöse', merkmale: ['summeerl'] },
  { number: 2995, label: 'Betriebseinnahmen', merkmale: ['betriebseinnahmen'] },
  { number: ADDISON_PERSONNEL, label: 'Personalkosten', merkmale: ['summepersonalkosten'] },
  { number: ADDISON_COSTS, label: 'Summe der Kosten', merkmale: ['summederkosten'] },
  {
    number: ADDISON_RESULT,
    label: 'Vorläufiges Ergebnis',
    merkmale: ['vorlaeufigesergebnis', 'vorlergebnis'],
  },
] as const;

function compactColumnMapping(
  headerCols: string[],
): Array<{ col: number; number: number; label: string }> {
  // Spalten-Mapping per Bezeichnung → BWA-Nummer (analog Lang-CSV)
  return headerCols.flatMap((raw, col) => {
    const norm = raw
      .toLowerCase()
      .replace(/ä/g, 'ae')
      .replace(/ö/g, 'oe')
      .replace(/ü/g, 'ue')
      .replace(/ß/g, 'ss')
      .replace(/[^a-z]/g, '');
    const spalte = KOMPAKTSPALTEN.find(({ merkmale }) => merkmale.some((m) => norm.includes(m)));
    return spalte ? [{ col, number: spalte.number, label: spalte.label }] : [];
  });
}

/** Ein fehlender Wert ändert Kennzahlen und Planbasis; er darf nicht still fehlen. */
function fehlendeSpaltenWarnung(erkannt: ReadonlyArray<{ number: number }>): string[] {
  const fehlend = KOMPAKTSPALTEN.filter(
    ({ number }) => !erkannt.some((spalte) => spalte.number === number),
  ).map(({ label }) => `„${label}“`);
  const letzte = fehlend.pop();
  if (letzte === undefined) return [];
  if (fehlend.length === 0) {
    return [`Die Spalte ${letzte} wurde nicht erkannt; dieser Wert fehlt im Import.`];
  }
  return [
    `Die Spalten ${fehlend.join(', ')} und ${letzte} wurden nicht erkannt; diese Werte fehlen im Import.`,
  ];
}

/**
 * Parst die Addison-Kompakt-CSV (`s*.csv`). Beispiel:
 *
 *   10218 - Kurzfristige Erfolgsrechnung Quartalswerte mit VJ-Vergleich
 *   per Dezember 2025
 *
 *   ;Summe Erlöse;Betriebseinnahmen;Summe Personalkosten;Summe der Kosten;Vorläufiges Ergebnis
 *   Geschäftsjahr 01.25-12.25;175369,59;188115,80;28230,27;105755,96;69004,42
 *   Vorjahr 01.24-12.24;180642,05;187555,84;19842,94;107849,78;66624,91
 *
 * Liefert die gleichen ParsedBwaPeriod-Records wie die Langform — nur mit
 * höchstens 5 Standardpositionen pro Periode (1990, 2995, 3030, 3150, 3250).
 * Eine nicht erkannte Standardspalte steht in den Warnungen.
 */
export function parseAddisonBwaCompactCsv(csv: string): ParsedBwa {
  // Umlaute kommen lesbar an: lib/csv-text.ts liest auch Windows-1252-Dateien.
  const lines = csv.split(/\r?\n/);

  // Header-Zeile mit Spaltennamen suchen (beginnt mit Semikolon)
  let headerIdx = -1;
  for (let i = 0; i < lines.length; i++) {
    if (lines[i]?.startsWith(';')) {
      headerIdx = i;
      break;
    }
  }
  if (headerIdx === -1) {
    return { periods: [], warnings: ['Keine Spaltenüberschriften gefunden.'] };
  }

  const headerCols = (lines[headerIdx] ?? '').split(';');
  const colToNumber = compactColumnMapping(headerCols);
  if (colToNumber.length === 0) {
    return {
      periods: [],
      warnings: ['Keine bekannten Spalten erkannt (Summe Erlöse, Personalkosten, …).'],
    };
  }
  const warnings = fehlendeSpaltenWarnung(colToNumber);

  // Periodenzeilen ab headerIdx+1: erste Spalte enthält Label + Periode
  // (z. B. "Geschäftsjahr 01.25-12.25").
  const periods: ParsedBwaPeriod[] = [];
  const betraege = importbetraege();
  const PERIOD_RE = /(\d{2}\.\d{2}-\d{2}\.\d{2})/;
  for (let li = headerIdx + 1; li < lines.length; li++) {
    const line = lines[li] ?? '';
    if (!line.trim()) continue;
    const cols = line.split(';');
    const head = (cols[0] ?? '').trim();
    const m = head.match(PERIOD_RE);
    if (!m) continue;
    const meta = parsePeriodHeader(m[1]!);
    if (!meta) continue;
    const positions: ParsedBwaPosition[] = [];
    for (const mapping of colToNumber) {
      const v = betraege.lies(cols[mapping.col] ?? '', mapping.number, meta.label);
      if (v === null) continue;
      positions.push({ number: mapping.number, label: mapping.label, amount: v, sharePct: null });
    }
    if (positions.length > 0) {
      periods.push({
        type: meta.type,
        periodKey: meta.periodKey,
        fromDate: meta.fromDate,
        toDate: meta.toDate,
        label: meta.label,
        positions,
      });
    }
  }

  if (periods.length === 0) {
    warnings.push('Spalten erkannt, aber keine Periodenzeilen extrahiert.');
  }
  warnings.push(...betraege.warnungen());

  return { periods, warnings };
}

export function computeBwaKpis(
  positions: Array<{ number: number; amount: number | { toString(): string } }>,
): BwaKpis {
  const map = new Map<number, number>();
  for (const p of positions) {
    map.set(p.number, typeof p.amount === 'number' ? p.amount : Number(p.amount.toString()));
  }

  const revenue = map.get(ADDISON_REVENUE) ?? map.get(DATEV_REVENUE) ?? null;
  const personnelCost = map.get(ADDISON_PERSONNEL) ?? map.get(DATEV_PERSONNEL) ?? null;
  const result = map.get(ADDISON_RESULT) ?? map.get(DATEV_RESULT) ?? null;
  // Vor-Steuer-Ergebnis: ausschließlich DATEV 1345. 1300 enthält die neutralen
  // Aufwendungen/Erträge noch nicht. Die Addison-Kompaktform ("Kurzfristige Erfolgsrechnung")
  // hat KEINE Ertragsteuerzeile — dort ist das "Vorläufige Ergebnis" (3250)
  // bereits ein Vor-Steuer-Wert und dient als Fallback. Wichtig: DATEV 1380
  // (map(DATEV_RESULT)) ist dagegen NACH Steuern und darf hier NICHT einfließen,
  // sonst würde die Steuerschätzung doppelt abziehen. Nur so vermeidet die
  // Steuerschätzung den Zirkelbezug.
  const resultBeforeTax = map.get(DATEV_RESULT_BEFORE_TAX) ?? map.get(ADDISON_RESULT) ?? null;

  // DATEV: betriebliche Aufwendungen einschließlich Material. Ein fehlender
  // Bestandteil ist unbekannt; nur ein ausdrücklich vorhandener Wert zählt als 0.
  const costs = map.get(ADDISON_COSTS) ?? datevOperatingCosts(map);

  return {
    revenue,
    costs,
    result,
    resultBeforeTax,
    resultMargin: revenue && result !== null ? result / revenue : null,
    personnelCost,
    personnelRatio: revenue && personnelCost !== null ? personnelCost / revenue : null,
  };
}
