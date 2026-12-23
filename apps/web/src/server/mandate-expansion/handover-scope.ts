// Fachkatalog: CLIENT-OFFBOARDING-001 — Grenzen und Texte der Mandatsübergabe,
// gemeinsam für Server, Seite, PDF und die Auswahl im Browser.

import { SCHEDULE_LABELS } from '@taxtronik/tax';
import {
  DOCUMENT_CLASSIFICATION_LABELS,
  domainLabel,
  NOTICE_KIND_LABELS,
  NOTICE_STATUS_LABELS,
  TAX_DEADLINE_STATUS_LABELS,
} from '@/lib/domain-labels';
import { fmtIsoDate } from '@/lib/fmt';

/** Gilt für die Auswahl eines Pakets, nicht für den Bestand des Mandats. */
export const HANDOVER_MAX_DOCUMENTS = 200;
export const HANDOVER_MAX_TOTAL_MIB = 100;

/** Bescheid im Übergabestand: laufendes Verfahren oder offene Frist. */
export interface HandoverNotice {
  kind: string;
  period: string;
  status: string;
  kindLabel?: string;
  statusLabel?: string;
  /** Offene Fristen laut Fristenkontrollbuch; ohne `datum` ist die Fristlage ungeklärt. */
  fristen?: Array<{ art: string; datum: string | null }>;
  /** Nur Prüfstände von vor Dezember 2026; sie kennen ausschließlich diese Frist. */
  appealDeadline?: string | null;
}

export interface HandoverDeadline {
  kind: string;
  period: string;
  dueDate: string;
  status: string;
  kindLabel?: string;
  statusLabel?: string;
}

/** Bezeichnung eines Übergabeteils: `PROTOCOL` oder `<Schutzklasse>[-payroll]:<Teil>`. */
export function handoverGroupLabel(groupKey: string): string {
  if (groupKey === 'PROTOCOL') return 'Prüfprotokoll';
  const [klasse = '', teil] = groupKey.split(':');
  const personal = klasse.endsWith('-payroll') && !klasse.startsWith('PERSONNEL');
  const name = domainLabel(DOCUMENT_CLASSIFICATION_LABELS, klasse.replace(/-payroll$/, ''));
  return `${name}${personal ? ' (Personalzugriff)' : ''}${teil ? `, Teil ${teil}` : ''}`;
}

type Codes = { kind: string; status: string };

/** Bezeichnungen zu den Codes; ab Fassung 3 stehen sie im Stand der Ablage. */
export const withNoticeLabels = <T extends Codes>(notice: T) => ({
  ...notice,
  kindLabel: domainLabel(NOTICE_KIND_LABELS, notice.kind),
  statusLabel: domainLabel(NOTICE_STATUS_LABELS, notice.status),
});
export const withDeadlineLabels = <T extends Codes>(deadline: T) => ({
  ...deadline,
  kindLabel: domainLabel(SCHEDULE_LABELS, deadline.kind),
  statusLabel: domainLabel(TAX_DEADLINE_STATUS_LABELS, deadline.status),
});

/**
 * Ein Stand ohne Bezeichnungen stammt aus einer Ablage bis Fassung 2. Sein Text
 * bleibt, wie er war: Eine begonnene Ablage lässt sich nur mit denselben Bytes
 * fortsetzen.
 */
const datumText = (stand: { kindLabel?: string }, iso: string): string =>
  stand.kindLabel === undefined ? iso.slice(0, 10) : fmtIsoDate(iso);

export function handoverNoticeText(notice: HandoverNotice): string {
  const fristen = notice.fristen
    ? notice.fristen
        .map(({ art, datum }) =>
          datum ? `${art} ${datumText(notice, datum)}` : `${art}, bitte prüfen`,
        )
        .join(', ') || 'laufendes Verfahren, keine offene Frist'
    : notice.appealDeadline
      ? datumText(notice, notice.appealDeadline)
      : 'Frist noch zu prüfen';
  return `${notice.kindLabel ?? notice.kind} ${notice.period}: ${fristen} (${notice.statusLabel ?? notice.status})`;
}

export function handoverDeadlineText(d: HandoverDeadline): string {
  return `${d.kindLabel ?? d.kind} ${d.period}: ${datumText(d, d.dueDate)} (${d.statusLabel ?? d.status})`;
}
