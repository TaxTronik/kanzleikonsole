// Fachkatalog: CLIENT-OFFBOARDING-001 — Grenzen und Texte der Mandatsübergabe,
// gemeinsam für Server, Seite, PDF und die Auswahl im Browser.

/** Gilt für die Auswahl eines Pakets, nicht für den Bestand des Mandats. */
export const HANDOVER_MAX_DOCUMENTS = 200;
export const HANDOVER_MAX_TOTAL_MIB = 100;

/** Bescheid im Übergabestand: laufendes Verfahren oder offene Frist. */
export interface HandoverNotice {
  kind: string;
  period: string;
  status: string;
  /** Offene Fristen laut Fristenkontrollbuch; ohne `datum` ist die Fristlage ungeklärt. */
  fristen?: Array<{ art: string; datum: string | null }>;
  /** Nur Prüfstände von vor Dezember 2026; sie kennen ausschließlich diese Frist. */
  appealDeadline?: string | null;
}

export function handoverNoticeText(notice: HandoverNotice): string {
  const fristen = notice.fristen
    ? notice.fristen
        .map(({ art, datum }) => (datum ? `${art} ${datum}` : `${art}, bitte prüfen`))
        .join(', ') || 'laufendes Verfahren, keine offene Frist'
    : (notice.appealDeadline?.slice(0, 10) ?? 'Frist noch zu prüfen');
  return `${notice.kind} ${notice.period}: ${fristen} (${notice.status})`;
}
