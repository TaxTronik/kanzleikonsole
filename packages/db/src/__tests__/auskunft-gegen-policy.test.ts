// Fachkatalog: ACCESS-NOTIFICATION-RECIPIENT-001, ACCESS-CLIENT-MODE-001
//
// notification_resource_scope gegen die Lesepolicy der Tabelle, je Art, Person
// und Lage in beide Richtungen: nichts verraten, Berechtigten nichts nehmen.
import { describe, expect, it } from 'vitest';
import { angriff, RESTRICTED } from '../testing/angriff';
import { KONTEXT, LEITUNG, PERSONEN, text, uuid, type Person } from '../testing/probewelt';

const ARTEN = [
  ...['tax_notice', 'client_reminder', 'pending_binder', 'tax_deadline', 'request'],
  ...['form_submission', 'invoice', 'gwg_check', 'power_of_attorney', 'phone_note', 'client'],
  ...['document', 'appointment', 'appointment_request', 'client_master_change_request'],
  ...['client_contact', 'client_consent', 'client_reminder_note', 'gwg_onboarding_invite'],
  ...['gwg_id_document', 'risk_marking', 'risk_research_result', 'portal_inbox_thread'],
  ...['vacation_request', 'absence'],
];
const OFFEN = 'UPDATE client SET vertraulich = false';
const FREMD = text(KONTEXT.fremd[1]);
const intern = (urheber: string, zugewiesen: string | null) => [
  `UPDATE client_reminder SET client_id = NULL, created_by_staff = ${urheber}`,
  'DELETE FROM client_reminder_assignee',
  ...(zugewiesen
    ? [
        `INSERT INTO client_reminder_assignee (reminder_id, staff_id)
           SELECT id, ${zugewiesen} FROM client_reminder WHERE id = ${text(uuid('vertraulich', 'client_reminder'))}`,
      ]
    : []),
];
const LAGEN: Record<string, string[]> = {
  vertraulich: [],
  'vertraulich, nur Zuständige': [RESTRICTED],
  offen: [OFFEN],
  'offen, nur Zuständige': [OFFEN, RESTRICTED],
  'interne Erinnerung der Leitung': intern(text(LEITUNG), null),
  'interne Erinnerung, zugewiesen': intern(text(LEITUNG), FREMD),
  'interne Erinnerung, eigene': [...intern(FREMD, null), RESTRICTED],
  'eigene Abwesenheit': [
    `UPDATE absence SET staff_id = ${FREMD}`,
    `UPDATE vacation_request SET staff_id = ${FREMD}`,
    'DELETE FROM staff_permission',
  ],
  'ohne Einzelrechte': [OFFEN, 'DELETE FROM staff_permission'],
  'Analyse vertraulich': [
    OFFEN,
    'UPDATE risk_analysis SET vertraulich = true',
    `UPDATE document SET analysis_id = NULL, requires_payroll_access = true`,
  ],
  'Kanzleiweite Analyse': [
    OFFEN,
    'UPDATE risk_analysis SET client_id = NULL, vertraulich = false',
    'UPDATE document SET client_id = NULL, analysis_id = NULL, vertraulich = false, requires_payroll_access = false, has_mandate_artifact = false',
  ],
  'Dokument der Kanzlei, vertraulich': [
    'UPDATE document SET client_id = NULL, analysis_id = NULL, vertraulich = true, requires_payroll_access = false, has_mandate_artifact = false',
  ],
  'Mandat beendet': [OFFEN, 'UPDATE client SET allow_active = false'],
};

describe('Auskunft zu Vorgängen gleich Sichtbarkeit', () => {
  it.each(Object.entries(LAGEN))(
    '%s',
    async (_, vorher) => {
      const abweichend = await angriff(vorher, async ({ versuche }) => {
        const funde: string[] = [];
        for (const person of PERSONEN as readonly Person[]) {
          const kanzlei = text(KONTEXT[person][0] || KONTEXT.leitung[0]);
          for (const art of ARTEN) {
            const id = text(uuid('vertraulich', art));
            const sicht = await versuche(person, `SELECT id FROM public.${art} WHERE id = ${id}`);
            const auskunft = await versuche(
              person,
              `SELECT * FROM app.notification_resource_scope(${kanzlei}::uuid, ${text(art)}, ${id})`,
            );
            const sieht = (sicht.werte?.length ?? 0) > 0;
            const antwort = auskunft.werte?.[0];
            const findet = antwort?.resource_was_found === true;
            if (findet === sieht && (findet || !antwort?.resolved_client_id)) continue;
            if (person === 'system' && findet) continue;
            // Kontakte melden der Kanzlei nur vier Arten; SYSTEM fragt für alle.
            if (KONTEXT[person][2] === 'CLIENT_CONTACT' && sieht && !findet) continue;
            funde.push(
              `${person} ${art}: sieht=${sieht} findet=${findet} ${sicht.fehler ?? ''}${auskunft.fehler ?? ''}`,
            );
          }
        }
        return funde;
      });
      expect(abweichend).toEqual([]);
    },
    120_000,
  );
});
