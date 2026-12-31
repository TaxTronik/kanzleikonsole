// =============================================================================
// Prüferkonten haben in der Datenbank keinen Zugriff als Mitarbeitende (SP-01)
// Fachkatalog: ACCESS-CLIENT-MODE-001, ACCESS-NOTIFICATION-RECIPIENT-001
//
// Jede Funktion beurteilt dieselbe Person zweimal: als Mitarbeitende und als
// Prüferkonto mit denselben Rollen, Rechten und Zuständigkeiten. Solche Rechte weist
// staff_reject_auditor_rights ab; die Funktionen sollen auch ohne diese Sperre halten.
// =============================================================================

import { describe, expect, it } from 'vitest';
import { inProbewelt, KONTEXT, uuid, type Person, type Probewelt } from '../testing/probewelt';

const [KANZLEI, PERSON] = KONTEXT.zustaendig;
const MANDANT = uuid('vertraulich', 'client');
const SCHRITT = uuid('vertraulich', 'workflow_item');

/** Anzahl der Treffer, die die Funktion der Person zurechnet. `intern`: nicht für die App-Rolle. */
const FUNKTIONEN: Record<
  string,
  { person?: Person; intern?: boolean; frage: string; vorher?: string[] }
> = {
  notification_staff_can_access_client: {
    frage: `SELECT app.notification_staff_can_access_client('${KANZLEI}', '${PERSON}', '${MANDANT}')::int`,
  },
  notification_staff_actor_is_active: {
    frage: `SELECT app.notification_staff_actor_is_active('${KANZLEI}', '${PERSON}')::int`,
  },
  expansion_staff_permission: {
    frage: `SELECT app.expansion_staff_permission('${KANZLEI}', '${PERSON}', 'PORTAL_INBOX_MANAGE')::int`,
  },
  portal_inbox_staff_recipient_access: {
    intern: true,
    frage: `SELECT app.portal_inbox_staff_recipient_access('${KANZLEI}', '${PERSON}', '${MANDANT}')::int`,
  },
  interaction_notification_recipients: {
    person: 'kontakt',
    frage: `SELECT count(*)::int FROM app.interaction_notification_recipients('${uuid('vertraulich', 'client_interaction')}')
             WHERE staff_id = '${PERSON}'`,
  },
  workflow_prerequisite_reopened: {
    // Den Schritt öffnet jemand anderes wieder; gemessen wird der Hinweis an die Person.
    person: 'leitung',
    vorher: [
      `UPDATE tenant_setting SET key = 'modules', value = '{"workflowDependencies":true}'
        WHERE key = 'portal.features'`,
      `UPDATE workflow_item SET done_at = now() WHERE id = '${SCHRITT}'`,
      `DELETE FROM notification`,
      `DELETE FROM workflow_dependency`,
      `INSERT INTO workflow_dependency (tenant_id, predecessor_item_id, successor_item_id, created_by)
       SELECT '${KANZLEI}', '${SCHRITT}', '${SCHRITT}', '${PERSON}'`,
      `UPDATE workflow_item SET assignee_staff_id = '${PERSON}'`,
    ],
    frage: `WITH offen AS (UPDATE workflow_item SET done_at = NULL WHERE id = '${SCHRITT}' RETURNING id)
            SELECT count(*)::int FROM offen`,
  },
};

describe('Prüferkonten', () => {
  it('erhalten von keiner Zugriffsfunktion, was Mitarbeitende erhalten', async () => {
    const ergebnis = await inProbewelt(async ({ tx, sql, als, mitTriggern }: Probewelt) => {
      await mitTriggern('workflow_item', 'workflow_prerequisite_reopened');
      const urteile: Record<string, Record<string, number>> = {};
      for (const [
        funktion,
        { person = 'zustaendig', intern, frage, vorher = [] },
      ] of Object.entries(FUNKTIONEN)) {
        urteile[funktion] = {};
        for (const konto of ['STAFF', 'FIBU_AUDITOR']) {
          await sql('SAVEPOINT fall');
          await sql(`UPDATE staff_user SET account_kind = '${konto}' WHERE id = '${PERSON}'`);
          for (const befehl of vorher) await sql(befehl);
          let [wert] = await als(person, async () => {
            if (intern) await sql('SET LOCAL ROLE NONE');
            return tx.$queryRawUnsafe<Array<Record<string, number>>>(frage);
          });
          if (funktion === 'workflow_prerequisite_reopened') {
            expect(Object.values(wert!)).toEqual([1]);
            [wert] = await tx.$queryRawUnsafe<Array<Record<string, number>>>(
              `SELECT count(*)::int FROM notification WHERE staff_id = '${PERSON}'`,
            );
          }
          urteile[funktion][konto] = Object.values(wert!)[0]!;
          await sql('ROLLBACK TO SAVEPOINT fall');
        }
      }
      return urteile;
    });
    expect(ergebnis).toEqual(
      Object.fromEntries(
        Object.keys(FUNKTIONEN).map((funktion) => [funktion, { STAFF: 1, FIBU_AUDITOR: 0 }]),
      ),
    );
  });
});
