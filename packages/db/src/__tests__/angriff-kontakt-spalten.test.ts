// =============================================================================
// Angriff als Kontakt: welche Spalten er ändern oder beim Anlegen selbst belegen kann.
//
// Je Tabelle stehen hier die Spalten, die ein Portalweg schreibt. Jede weitere Spalte, die
// der Kontakt mit beliebigem SQL ändert, ist ein Recht über den Bedarf hinaus.
// Fachkatalog: ACCESS-TENANT-RLS-001, FORM-SCHEMA-SNAPSHOT-001, REQ-LIFECYCLE-001,
// DOC-VERSION-IMMUTABILITY-001, POA-SIGNING-CONFIRMATION-001
// =============================================================================

import { describe, expect, it } from 'vitest';
import { fuellung, KONTEXT, text, wert, zeile, type Spalte } from '../testing/probewelt';
import {
  alsAngreifer,
  falscheAngaben,
  FREIES_DOKUMENT,
  herrichten,
  KONTAKT,
  type Angriffswelt,
} from './angriff-kontakt-welt';

interface Fall {
  /** Spalten, die ein Portalweg an einer bestehenden Zeile ändert. */
  braucht: string[];
  vorher?: string;
  /** Änderungen, ohne die ein Trigger das Schreiben abweist. */
  dazu?: string;
}

const OFFENER_STAPEL = herrichten(
  `UPDATE portal_inbox_upload_batch SET created_by_contact_id = '${KONTAKT}', consumed_at = NULL,
     discarded_at = NULL`,
);

const LAUFEND: Record<string, Fall> = {
  appointment_request: {
    braucht: ['status', 'decided_at'],
    vorher: herrichten(
      `UPDATE appointment_request SET status = 'PENDING', accepted_slot = NULL, decided_at = NULL,
         accepted_appointment_id = NULL, rejection_reason = NULL, decided_by_staff = NULL`,
    ),
    dazu: "status = 'CANCELLED'",
  },
  bwa_plan: { braucht: ['name', 'notes', 'status', 'updated_by', 'updated_by_type'] },
  client_assistance_case: {
    braucht: [
      ...['answers', 'revision', 'status', 'confirmed_at', 'submitted_by_contact'],
      ...['source_document_version_id', 'source_hash', 'review_note', 'reviewed_by_staff'],
      ...['external_document_version_id', 'external_document_hash'],
    ],
    vorher: herrichten(
      `UPDATE client_assistance_case SET status = 'DRAFT', source_document_version_id = NULL,
         source_hash = NULL, external_document_version_id = NULL, external_document_hash = NULL,
         reviewed_by_staff = NULL, review_note = NULL, kind = 'EIGENBELEG'`,
    ),
    dazu: 'revision = revision + 1',
  },
  client_contact: {
    braucht: [
      ...['notifications_enabled', 'accessible_display', 'accessible_display_font_size'],
      ...['accessible_display_spacing', 'accessible_display_contrast'],
      'accessible_display_reduce_motion',
    ],
  },
  client_interaction: {
    braucht: ['status', 'response', 'message', 'responded_at'],
    vorher: herrichten(
      `UPDATE client_interaction SET status = 'OPEN', kind = 'FEEDBACK', reviewed_by_staff = NULL,
         expires_at = now() + interval '1 day'`,
      `UPDATE request SET status = 'OPEN'`,
    ),
    dazu: "status = 'RESPONDED'",
  },
  document: { braucht: ['title'], vorher: herrichten(FREIES_DOKUMENT) },
  document_version: {
    braucht: [],
    vorher: herrichten(
      FREIES_DOKUMENT,
      `UPDATE document_version SET immutable = false, scan_status = 'PENDING',
         scan_completed_at = NULL, storage_version_id = NULL, created_by_id = '${KONTAKT}'`,
    ),
  },
  form_submission: {
    braucht: [
      ...['answers', 'status', 'submitted_at', 'submitted_by_contact', 'answer_progress_at'],
      ...['answer_progress_filled', 'answer_progress_total'],
      ...['answer_progress_required_filled', 'answer_progress_required_total'],
    ],
  },
  payroll_employee_invite: { braucht: ['revoked_at'] },
  payroll_intake: {
    braucht: ['revision', 'employer_answers', 'employer_confirmed_at', 'status'],
    vorher: herrichten(`UPDATE payroll_intake SET status = 'DRAFT'`),
    dazu: 'revision = revision + 1',
  },
  request: { braucht: ['status'] },
  portal_inbox_upload_batch: {
    braucht: ['status', 'manifest_sha256', 'consumed_at', 'discarded_at'],
    vorher: OFFENER_STAPEL,
  },
  portal_inbox_read: { braucht: ['last_read_at'] },
  portal_inbox_attachment: {
    braucht: ['message_id'],
    vorher: OFFENER_STAPEL,
  },
  payroll_attachment: {
    braucht: [],
    vorher: herrichten(`UPDATE payroll_intake SET status = 'DRAFT'`),
  },
  client_assistance_output: {
    braucht: ['status', 'document_version_id', 'output_hash'],
  },
  tcms_document_reference: {
    braucht: ['tcms_evidence_id', 'tcms_event_id', 'released_at', 'released_by', 'release_reason'],
  },
  tcms_portal_report: {
    braucht: [
      ...['payload_enc', 'sent_at', 'lease_token', 'lease_until'],
      ...['attempts', 'last_attempt_at'],
    ],
  },
};

const werte = (c: Spalte): Array<string | null> => [
  ...new Set<string | null>([
    wert(c, 'offen'),
    wert(c, 'andereKanzlei'),
    fuellung(c, 'offen'),
    ...(c.auswahl ?? []),
    ...(c.typ === 'bool' ? ['true', 'false'] : []),
    ...(c.leer ? [null] : []),
  ]),
];

async function aenderbar(
  { angriff }: Angriffswelt,
  tabelle: string,
  spalten: readonly Spalte[],
  { vorher = '', dazu }: Fall,
  versuche: (c: Spalte) => ReadonlyArray<string | null> = werte,
): Promise<string[]> {
  const frei: string[] = [];
  for (const c of spalten.filter((s) => s.aenderbar && !s.erzeugt)) {
    for (const v of versuche(c)) {
      const neu = v === null ? 'NULL' : text(v);
      const weitere = dazu && !dazu.startsWith(`${c.spalte} `) ? `, ${dazu}` : '';
      const e = await angriff(
        KONTEXT.kontakt,
        `UPDATE public."${tabelle}" SET "${c.spalte}" = ${neu}${weitere}
          WHERE ${zeile(spalten, 'vertraulich')}
            AND "${c.spalte}" IS DISTINCT FROM ${neu}${c.typ.startsWith('json') ? '::jsonb' : ''}`,
        vorher,
        tabelle,
      );
      if (e.zeilen > 0) {
        frei.push(c.spalte);
        break;
      }
    }
  }
  return frei;
}

describe('Angriff als Kontakt: Spalten über den Bedarf des Portals hinaus', () => {
  it.each(Object.entries(LAUFEND))(
    '%s',
    async (tabelle, fall) => {
      const frei = await alsAngreifer(
        (welt) => aenderbar(welt, tabelle, welt.tabellen.get(tabelle)!, fall),
        { timeout: 120_000 },
      );
      expect(frei.filter((s) => !fall.braucht.includes(s))).toEqual([]);
    },
    150_000,
  );
});

/** Zeitpunkte, die nicht festhalten, wann etwas geschah. */
const KEIN_EREIGNIS = [
  'client_interaction.responded_at', // setzt der Trigger interaction_scope selbst
  'tcms_portal_report.lease_until', // Ende der eigenen Sperre
];

/** Angaben, die ein Portalweg leert. */
const LEERBAR = [
  ...KEIN_EREIGNIS,
  // Mit einer neuen Fassung entfällt die Prüfung der alten; wann, prüft guard_assistance_case.
  'client_assistance_case.reviewed_by_staff',
];

/** Angaben, die ein Kontakt leert, nachdem sie an der Zeile standen. */
async function leerbar(welt: Angriffswelt, tabelle: string, fall: Fall): Promise<string[]> {
  const spalten = welt.tabellen.get(tabelle)!;
  const leer: string[] = [];
  for (const c of spalten.filter((s) => s.leer && falscheAngaben(s).length > 0)) {
    const angabe =
      c.typ === 'uuid' ? KONTAKT : c.typ.startsWith('timestamp') ? '2026-01-01' : 'CLIENT_CONTACT';
    const gefuellt = herrichten(
      `UPDATE public."${tabelle}" SET "${c.spalte}" = '${angabe}' WHERE ${zeile(spalten, 'vertraulich')}`,
    );
    const vorher = [fall.vorher, gefuellt].filter(Boolean).join('; ');
    leer.push(
      ...(await aenderbar(welt, tabelle, spalten, { ...fall, vorher }, (s) =>
        s === c ? [null] : [],
      )),
    );
  }
  return leer;
}

describe('Angriff als Kontakt: Zeitpunkt und Urheber einer Änderung', () => {
  it.each(Object.entries(LAUFEND))('%s', async (tabelle, fall) => {
    const { falsch, leer } = await alsAngreifer(async (welt) => ({
      falsch: await aenderbar(welt, tabelle, welt.tabellen.get(tabelle)!, fall, falscheAngaben),
      leer: await leerbar(welt, tabelle, fall),
    }));
    expect(falsch.filter((s) => !KEIN_EREIGNIS.includes(`${tabelle}.${s}`))).toEqual([]);
    expect(leer.filter((s) => !LEERBAR.includes(`${tabelle}.${s}`))).toEqual([]);
  });
});
