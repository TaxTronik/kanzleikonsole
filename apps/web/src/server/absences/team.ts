import type { TxClient } from '@taxtronik/db';

export interface TeamAbsence {
  staffId: string;
  fullName: string;
  startDate: Date;
  /** `null`: Die Abwesenheit läuft noch. */
  endDate: Date | null;
  /** Genehmigter Urlaub; sonst eine gemeldete Abwesenheit, deren Art vertraulich ist. */
  vacation: boolean;
}

const tag = (utcMitternacht: Date) => utcMitternacht.toISOString().slice(0, 10);

/**
 * ABSENCE-CALENDAR-001: wer im Zeitraum fehlt, Urlaub zuerst. Für alle Mitarbeitenden
 * gleich und deshalb ohne Art und Grund; die Meldungen selbst liest nur, wen sie
 * betreffen oder wer Abwesenheiten entscheidet. Tage sind UTC-Mitternachten.
 */
export async function loadTeamAbsencesTx(
  tx: TxClient,
  from: Date,
  until: Date,
): Promise<TeamAbsence[]> {
  return tx.$queryRaw<TeamAbsence[]>`
    SELECT staff_id::text AS "staffId", full_name AS "fullName", start_date AS "startDate",
           end_date AS "endDate", vacation
      FROM app.team_absences(${tag(from)}::date, ${tag(until)}::date)`;
}
