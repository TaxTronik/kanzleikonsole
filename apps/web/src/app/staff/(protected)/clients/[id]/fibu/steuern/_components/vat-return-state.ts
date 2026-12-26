// =============================================================================
// Zustand der Aktionen an einem Voranmeldungs-Entwurf (rein, ohne React)
// Fachkatalog: FIBU-USTVA-001, FIBU-ELSTER-USTVA-001, ELSTER-PRIVACY-NOTICE-001
// (ungeprüfte Entwürfe)
//
// Die Oberfläche sperrt Knöpfe mit denselben Gründen, die fibu bzw. die
// Konsole prüfen; maßgeblich bleiben Dienst und Server (Prüfvermerk und
// Vorgang in fibu, Datenschutzhinweis und Bridge in der Konsole). Hier nur die
// Anzeige der Gründe. Quellstand: feat/fibu-modul @ 76ca3380.
//
// Die lokale Prüfung ist wie im Quellstand auch zum Arbeitsstand möglich:
// fibu nimmt das Ergebnis seit fibu#13 auch dann an
// (`ElsterErgebnisAntwortSchema.snapshotStatus` DRAFT; vorher brach die
// Rückmeldung mit einem internen Fehler ab, Befund F6).
// =============================================================================

import { ELSTER_STATUS, zustand } from '@taxtronik/fibu-contract/anzeige';
import type { ElsterPrivacyNoticeView } from '@/components/elster-privacy-dialog';

export interface ElsterState {
  /** eric-bridge konfiguriert (ELSTER_BRIDGE_URL/TOKEN). */
  readonly configured: boolean;
  readonly notice: ElsterPrivacyNoticeView | null;
  /** Grund, warum ELSTER ohne Hinweis gesperrt ist. */
  readonly problem: string | null;
  readonly acknowledgedAt: string | null;
}

export interface VatReturnPanelSnapshot {
  readonly id: string;
  readonly returnType: 'VAT_ADVANCE' | 'VAT_SPECIAL_PREPAYMENT';
  readonly period: string;
  readonly status: string;
  readonly latestRevision: boolean;
  readonly transmittable: boolean;
  /** Überholt (`istUeberholt`); fibu nimmt die Fassung nicht mehr an. */
  readonly outdated: boolean;
  readonly periodEnded: boolean;
}

/** Was sich seit der Berechnung einer Fassung geändert hat (`VoranmeldungSnapshotSchema`). */
export interface SeitDerBerechnung {
  readonly returnType: string;
  readonly entriesSinceCutoff?: number | undefined;
  readonly entriesMovedSinceCutoff?: number | undefined;
  readonly cashVatEndedSinceCutoff?: true | undefined;
}

/**
 * Überholt, sobald sich Buchungen des Zeitraums geändert haben oder die Gestattung der
 * Ist-Versteuerung endete. Bei der Sondervorauszahlung zählt fibu Buchungen des Vorjahres;
 * sie bleibt übermittelbar (`vorjahrGeaendert`).
 */
export function istUeberholt(fassung: SeitDerBerechnung): boolean {
  if (fassung.returnType === 'VAT_SPECIAL_PREPAYMENT') return false;
  return (fassung.entriesSinceCutoff ?? 0) > 0 || fassung.cashVatEndedSinceCutoff === true;
}

/** Buchungen des Vorjahres, die seit der Berechnung der Sondervorauszahlung dazukamen. */
export function vorjahrGeaendert(fassung: SeitDerBerechnung): number {
  return fassung.returnType === 'VAT_SPECIAL_PREPAYMENT' ? (fassung.entriesSinceCutoff ?? 0) : 0;
}

export interface VatReturnPanelPermissions {
  /** Buchen (FIBU_BOOK): neue Revision anfordern. */
  readonly book: boolean;
  /** Festschreiben (FIBU_POST): Prüfvermerk und ELSTER. */
  readonly post: boolean;
}

export interface VatReturnBlockers {
  readonly review: string | null;
  readonly validate: string | null;
  readonly correction: string | null;
}

function gemeinsam(snapshot: VatReturnPanelSnapshot): string | null {
  if (!snapshot.latestRevision) return 'Nur die jüngste Revision des Zeitraums.';
  // Vor den Abweichungen: Überholt ist auch „nicht übermittelbar“, hilft aber nur neu zu rechnen.
  if (snapshot.outdated) {
    return 'Der Entwurf ist überholt: Seit der Berechnung haben sich die Buchungen dieses Zeitraums oder die Gestattung der Ist-Versteuerung geändert. Bitte fordern Sie eine neue Revision an.';
  }
  if (!snapshot.transmittable) return 'Der Entwurf hat sperrende Abweichungen.';
  if (!snapshot.periodEnded) {
    return 'Der Zeitraum ist am Berliner Kalendertag noch nicht abgelaufen.';
  }
  return null;
}

function reviewBlocker(
  snapshot: VatReturnPanelSnapshot,
  permissions: VatReturnPanelPermissions,
): string | null {
  if (!permissions.post)
    return 'Prüfen braucht das Recht „Festschreiben“ in der Finanzbuchführung.';
  if (snapshot.status !== 'DRAFT') return 'Der Entwurf ist bereits geprüft oder abgegeben.';
  return gemeinsam(snapshot);
}

function validateBlocker(
  snapshot: VatReturnPanelSnapshot,
  permissions: VatReturnPanelPermissions,
  elster: ElsterState,
): string | null {
  if (!permissions.post) {
    return 'ELSTER-Vorgänge brauchen das Recht „Festschreiben“ in der Finanzbuchführung.';
  }
  if (!elster.configured) return 'Die ELSTER-Bridge ist nicht konfiguriert.';
  if (elster.notice === null) return elster.problem;
  if (snapshot.status === 'SUPERSEDED') return 'Der Entwurf ist abgelöst.';
  return gemeinsam(snapshot);
}

/** Warum ein Schritt gerade nicht geht; `null`, wenn er möglich ist. */
export function vatReturnBlockers(
  snapshot: VatReturnPanelSnapshot,
  permissions: VatReturnPanelPermissions,
  elster: ElsterState,
): VatReturnBlockers {
  return {
    review: reviewBlocker(snapshot, permissions),
    validate: validateBlocker(snapshot, permissions, elster),
    correction: !permissions.book
      ? 'Eine neue Revision braucht das Recht „Buchen“ in der Finanzbuchführung.'
      : !snapshot.latestRevision
        ? 'Nur von der jüngsten Revision aus.'
        : null,
  };
}

// ---------------------------------------------------------------------------
// Rückmeldungen der ELSTER-Aktionen (feste Texte; Status aus der Anzeige des Vertrags)
// ---------------------------------------------------------------------------

export type ElsterRueckmeldungStand = 'ANGENOMMEN' | 'ABGELEHNT' | 'AUSSTEHEND';

export const RUECKMELDUNG_TEXT: Readonly<Record<ElsterRueckmeldungStand, string>> = {
  ANGENOMMEN: 'Die Finanzbuchführung hat das Ergebnis übernommen.',
  ABGELEHNT:
    'Die Finanzbuchführung hat das Ergebnis nicht übernommen, weil der Vorgang dort bereits abgeschlossen war.',
  AUSSTEHEND:
    'Die Rückmeldung an die Finanzbuchführung steht noch aus; Sie können sie im Übermittlungsprotokoll nachholen.',
};

export interface ElsterAktionsErgebnis {
  readonly mode: 'VALIDATE' | 'TEST';
  readonly status: string;
  readonly returnCode: number | null;
  readonly rueckmeldung: ElsterRueckmeldungStand;
  readonly unternehmerAusgelassen: boolean;
}

/** Rückmeldung nach einer lokalen Prüfung bzw. einem Testversand. */
export function elsterMeldung(ergebnis: ElsterAktionsErgebnis): string {
  const art = ergebnis.mode === 'VALIDATE' ? 'Lokale Prüfung' : 'Testversand';
  const code = ergebnis.returnCode === null ? '' : ` (Rückgabecode ${ergebnis.returnCode})`;
  const teile = [
    `${art} abgeschlossen: ${zustand(ELSTER_STATUS, ergebnis.status).text}${code}.`,
    ergebnis.mode === 'VALIDATE'
      ? 'Nichts wurde an das Finanzamt übermittelt.'
      : 'Testversand mit Testmerker; keine Abgabe an das Finanzamt.',
  ];
  if (ergebnis.unternehmerAusgelassen) {
    teile.push(
      'Unternehmerangaben ausgelassen (Anschrift des Mandanten unvollständig oder zu lang).',
    );
  }
  if (ergebnis.rueckmeldung !== 'ANGENOMMEN') teile.push(RUECKMELDUNG_TEXT[ergebnis.rueckmeldung]);
  return teile.join(' ');
}
