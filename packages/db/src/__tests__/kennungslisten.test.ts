// Fachkatalog: ACCESS-CLIENT-MODE-001, RISK-CONFIDENTIAL-ANALYSIS-001, MAIL-INBOX-001,
// PORTAL-INBOX-SUBMISSION-001
//
// Funktionen ohne Parameter mit fremden Rechten. Policies rufen sie mit den Rechten der
// anfragenden Person auf, also kann diese sie auch selbst aufrufen. Niemand darf über sie eine
// Kennung erfahren, deren Zeile ihm die Policy verbirgt.
import { expect, it } from 'vitest';
import { mitAdminVerbindung } from '../testing/admin-verbindung';
import { angriff, RESTRICTED } from '../testing/angriff';
import { PERSONEN, uuid } from '../testing/probewelt';

/** Funktion oder `funktion.spalte` mit der Tabelle, deren Kennungen sie nennt. */
const LISTEN: Record<string, string> = {
  client_scope_list: 'client',
  contact_client_id: 'client',
  contact_inbox_client_id: 'client',
  contact_open_batch_ids: 'portal_inbox_upload_batch',
  contact_open_client_id: 'client',
  contact_payroll_intake_ids: 'payroll_intake',
  contact_submitted_attachment_ids: 'portal_inbox_attachment',
  own_client_id_set: 'client',
  own_client_ids: 'client',
  own_internal_reminder_ids: 'client_reminder',
  'portal_profiles.client_id': 'client',
  'portal_profiles.contact_id': 'client_contact',
  'portal_responsible_staff.staff_id': 'staff_user',
  'portal_staff_options.staff_id': 'staff_user',
  'time_entry_running_own.entry_id': 'time_entry',
  'time_entry_stop_own.entry_id': 'time_entry',
  visible_inbound_message_ids: 'inbound_message',
  visible_risk_analysis_ids: 'risk_analysis',
  'workflow_dependency_list.dependency_id': 'workflow_dependency',
  'workflow_dependency_list.predecessor_item_id': 'workflow_item',
  'workflow_dependency_list.successor_item_id': 'workflow_item',
};
/** Nennt nur, was die Sitzung selbst angegeben hat. */
const SITZUNG = ['current_actor_id', 'current_tenant_id'];

/** Funktionen, die mehr nennen, als die Person in der Tabelle liest, und warum. */
const GEWOLLT = {
  // Grenze in ACCESS-CLIENT-MODE-001: Mit der Liste schließen die Policies vertrauliche Mandanten
  // aus. Im Modus RESTRICTED nennt sie die eigenen.
  OPEN: ['client_scope_list'],
  // Profile derselben Adresse zum Umschalten; Zuständige, die das Portal mit Namen zeigt.
  Portal: ['portal_profiles', 'portal_responsible_staff', 'portal_staff_options'],
};

it('jede Funktion, die Kennungen nennt, steht in der Liste', async () => {
  const funktionen = await mitAdminVerbindung(
    (admin) => admin.$queryRaw<Array<{ name: string }>>`
      SELECT concat_ws('.', p.proname, a.name) AS name
        FROM pg_proc p
        LEFT JOIN LATERAL unnest(p.proargnames, p.proallargtypes, p.proargmodes) a(name, typ, art)
          ON a.art = 't'
       WHERE p.pronamespace = 'app'::regnamespace AND p.pronargs = 0
         AND coalesce(a.typ, p.prorettype) IN ('uuid'::regtype, 'uuid[]'::regtype)
         AND has_function_privilege('taxtronik_app', p.oid, 'EXECUTE')`,
  );
  expect(funktionen.map(({ name }) => name).sort()).toEqual(
    [...Object.keys(LISTEN), ...SITZUNG].sort(),
  );
});

it.each([
  ['OPEN', []],
  ['RESTRICTED', [RESTRICTED]],
] as const)('%s: keine nennt eine verborgene Kennung', (modus, vorher) =>
  angriff(
    [
      ...vorher,
      `UPDATE risk_analysis SET vertraulich = true
        WHERE id = '${uuid('vertraulich', 'risk_analysis')}'`,
      // Ohne Mandant sieht sie nur, wer alle sieht. `zustaendig` ist im Modus OPEN kein Mandant
      // verborgen: Ein Vergleich mit der leeren Liste gilt auch für NULL.
      `UPDATE risk_analysis SET client_id = NULL
        WHERE id = '${uuid('offen', 'risk_analysis')}'`,
      // Eingereicht von einem anderen Kontakt desselben Mandanten.
      `UPDATE portal_inbox_upload_batch SET status = 'CONSUMED',
              created_by_contact_id = '${uuid('offen', 'kontaktZweitprofil')}'
        WHERE id = '${uuid('offen', 'portal_inbox_upload_batch')}'`,
      `UPDATE portal_inbox_attachment SET scan_status = 'CLEAN', decision = 'PENDING_REVIEW'`,
      `UPDATE client_reminder SET client_id = NULL
        WHERE id = '${uuid('offen', 'client_reminder')}'`,
    ],
    async ({ versuche }) => {
      const verborgen = new Set<string>();
      const genannt = new Set<string>();
      for (const person of PERSONEN) {
        const kennungen = async (befehl: string): Promise<unknown[]> => {
          const { fehler, werte } = await versuche(person, befehl);
          // Wer die Funktion nicht aufrufen darf, erfährt nichts.
          expect([null, '42501'], befehl).toContain(fehler);
          return (werte ?? []).map(({ id }) => id);
        };
        for (const [quelle, tabelle] of Object.entries(LISTEN)) {
          const [funktion, spalte = 'f'] = quelle.split('.');
          const liste = await kennungen(
            `SELECT z.id FROM app.${funktion}() f,
               LATERAL regexp_split_to_table(trim(${spalte}::text, '{}'), ',') AS z(id)
              WHERE z.id <> ''`,
          );
          const sichtbar = new Set(await kennungen(`SELECT id::text FROM ${tabelle}`));
          if (liste.length > 0) genannt.add(quelle);
          if (liste.some((id) => !sichtbar.has(id))) verborgen.add(funktion!);
        }
      }
      expect([...verborgen].sort()).toEqual([
        ...(modus === 'OPEN' ? GEWOLLT.OPEN : []),
        ...GEWOLLT.Portal,
      ]);
      expect(Object.keys(LISTEN).filter((quelle) => !genannt.has(quelle))).toEqual([]);
    },
  ),
);
