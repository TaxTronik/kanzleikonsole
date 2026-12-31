// =============================================================================
// Was SECURITY-DEFINER-Funktionen einer Person ohne Mandantenzugriff geben
// Fachkatalog: ACCESS-CLIENT-MODE-001, ACCESS-TENANT-RLS-001,
// GWG-RETENTION-DESTRUCTION-001, ACCESS-NOTIFICATION-RECIPIENT-001,
// ACCESS-SEARCH-SCOPE-001
//
// Die App-Rolle darf diese Funktionen mit beliebigen Argumenten aufrufen. Zu einem
// gesperrten Mandanten müssen sie antworten wie zu einem, den es nicht gibt.
// =============================================================================

import { describe, expect, it } from 'vitest';
import { angriff, OHNE_ZUGRIFF, RESTRICTED, type Antwort } from '../testing/angriff';
import { KONTEXT, text, uuid, type Person } from '../testing/probewelt';

const id = (tabelle: string) => text(uuid('vertraulich', tabelle));
const unbekannt = text(uuid('unbekannt', 'zeile'));
const KANZLEI = text(KONTEXT.leitung[0]);

type Frage = (person: Person) => Promise<unknown>;
/** Ergebnis je Person ohne Zugriff. */
const jePerson = async (frage: Frage) =>
  Object.fromEntries(
    await OHNE_ZUGRIFF.reduce<Promise<Array<[Person, unknown]>>>(
      async (bisher, person) => [...(await bisher), [person, await frage(person)]],
      Promise.resolve([]),
    ),
  ) as Record<Person, unknown>;
const alle = (wert: unknown) => Object.fromEntries(OHNE_ZUGRIFF.map((person) => [person, wert]));
/** Meldung ohne Kennungen, damit sich zwei Antworten vergleichen lassen. */
const kern = ({ fehler: sqlstate, meldung, werte }: Antwort) =>
  sqlstate ? `${sqlstate} ${meldung}`.replaceAll(/[0-9a-f-]{36}/g, '…') : werte;

/** Mandat vor über fünf Jahren beendet: Die GwG-Unterlagen sind zur Vernichtung fällig. */
const FAELLIG = [
  `UPDATE client SET mandate_ended_at = '2015-06-01', allow_active = false`,
  'DELETE FROM gwg_structure_binding',
];
const PRUEFUNG_FAELLIG = [
  ...FAELLIG,
  'UPDATE gwg_check SET destroyed_at = NULL',
  `UPDATE document SET classification = 'GENERAL', gwg_onboarding_invite_id = NULL`,
  'UPDATE gwg_id_document SET document_id = NULL',
];
const BELEG_FAELLIG = [
  ...FAELLIG,
  `UPDATE document SET classification = 'GWG_EVIDENCE', retention_until = '2021-01-01',
     created_at = '2014-01-01', gwg_destruction_requested_at = now(),
     gwg_destruction_requested_by = ${text(KONTEXT.leitung[1])}, gwg_destroyed_at = NULL,
     deleted_at = NULL, has_mandate_artifact = false`,
  'UPDATE tcms_document_reference SET released_at = now()',
  'UPDATE invoice SET xrechnung_document_id = NULL, document_id = NULL',
  ...[
    'fibu_abholung',
    'fibu_document_reference',
    'mandate_artifact',
    'mandate_artifact_source',
    'mandate_offboarding_document',
    'vdb_record',
    'form_submission_revision_file',
    'client_assistance_output',
    'client_assistance_revision',
    'client_assistance_case',
  ].map((tabelle) => `DELETE FROM ${tabelle}`),
];

describe('GWG-RETENTION-DESTRUCTION-001: Vernichtung', () => {
  it.each([
    ['OPEN', []],
    ['RESTRICTED', [RESTRICTED]],
  ])('niemand ohne Mandantenzugriff vernichtet eine fällige GwG-Prüfung (%s)', (_, modus) =>
    angriff([...PRUEFUNG_FAELLIG, ...modus], async ({ versuche }) => {
      const vernichten = async (person: Person) =>
        (
          await versuche(
            person,
            `SELECT app.destroy_gwg_check(${id('gwg_check')})`,
            `SELECT destroyed_at IS NOT NULL FROM gwg_check WHERE id = ${id('gwg_check')}`,
          )
        ).danach === true;
      expect(await vernichten('leitung')).toBe(true);
      expect(await jePerson(vernichten)).toEqual(alle(false));
    }),
  );

  it('niemand ohne Mandantenzugriff vernichtet vorgemerkte GwG-Belege, auch kein gesperrtes Konto', () =>
    angriff(BELEG_FAELLIG, async ({ versuche }) => {
      const vernichten = async (person: Person) =>
        (
          await versuche(
            person,
            `SELECT app.destroy_gwg_document_versions(${id('document')})`,
            `SELECT count(*)::int FROM document_version WHERE document_id = ${id('document')}`,
          )
        ).danach === 0;
      expect(await vernichten('leitung')).toBe(true);
      expect(await jePerson(vernichten)).toEqual(alle(false));
    }));

  it('die Ablehnung verrät keinen Stand der GwG-Akte', () =>
    angriff([], async ({ versuche }) => {
      const fragen = (gesucht: (tabelle: string) => string) =>
        jePerson(async (person) => [
          kern(await versuche(person, `SELECT app.destroy_gwg_check(${gesucht('gwg_check')})`)),
          kern(
            await versuche(
              person,
              `SELECT app.assert_gwg_document_destruction_due(${gesucht('document')})`,
            ),
          ),
        ]);
      expect(await fragen(id)).toEqual(await fragen(() => unbekannt));
    }));
});

describe('ACCESS-TENANT-RLS-001: Hilfsfunktionen nur für Trigger', () => {
  // Die App-Rolle darf temporäre Tabellen anlegen. Ein eigener Trigger darauf erfüllt
  // pg_trigger_depth() > 0, und die Hilfsfunktion antwortet.
  const FRAGEN = {
    gwg_check_sperre: `(SELECT t::text FROM app.gwg_check_sperre(ZIEL.gwg_check, NULL) t)`,
    gwg_beleg_sperre: `(SELECT t::text FROM app.gwg_beleg_sperre(ZIEL.document, NULL) t)`,
    gwg_beleg_zuordnung: `(SELECT t::text FROM app.gwg_beleg_zuordnung(ZIEL.document, ${KANZLEI}, NULL) t)`,
    gwg_beleg_vorgemerkt: `app.gwg_beleg_vorgemerkt(ZIEL.document, NULL)::text`,
    gwg_einladung_vorgemerkt: `app.gwg_einladung_vorgemerkt(ZIEL.gwg_onboarding_invite)::text`,
    gwg_check_ueberholt: `app.gwg_check_ueberholt(ZIEL.gwg_check)::text`,
    gwg_ausweisseiten: `app.gwg_ausweisseiten(ZIEL.gwg_check, NULL)::text`,
    uebergabe_abgeschlossen: `app.uebergabe_abgeschlossen(ZIEL.mandate_offboarding)::text`,
  };
  const ausTrigger = (frage: string) => `
    CREATE TEMP TABLE probe_frage (antwort text);
    CREATE FUNCTION pg_temp.fragen() RETURNS trigger LANGUAGE plpgsql AS $f$
      BEGIN NEW.antwort := ${frage}; RETURN NEW; END $f$;
    CREATE TRIGGER fragen BEFORE INSERT ON probe_frage FOR EACH ROW EXECUTE FUNCTION pg_temp.fragen();
    INSERT INTO probe_frage VALUES (NULL)`;

  it('antworten auch in einem selbst angelegten Trigger nicht zu gesperrten Mandanten', () =>
    angriff(
      [
        `UPDATE gwg_check SET status = 'VERIFIED', verified_at = now(), created_at = '2020-01-01' WHERE id = ${id('gwg_check')}`,
        `INSERT INTO gwg_check SELECT (jsonb_populate_record(g, ${text(
          JSON.stringify({ id: uuid('neuer', 'gwg_check'), created_at: '2024-01-01' }),
        )}::jsonb)).* FROM gwg_check g WHERE id = ${id('gwg_check')}`,
        `UPDATE document SET gwg_destruction_requested_at = now(), gwg_destroyed_at = NULL WHERE id = ${id('document')}`,
        `UPDATE mandate_offboarding SET completed_at = now() WHERE id = ${id('mandate_offboarding')}`,
      ],
      async ({ versuche }) => {
        const verraten: Record<string, Person[]> = {};
        for (const [name, frage] of Object.entries(FRAGEN)) {
          const stellen = async (person: Person, ziel: (tabelle: string) => string) => {
            const sql = frage.replaceAll(/ZIEL\.(\w+)/g, (_, tabelle: string) => ziel(tabelle));
            const a = await versuche(person, ausTrigger(sql), 'SELECT antwort FROM probe_frage');
            return a.fehler ?? a.danach;
          };
          for (const person of OHNE_ZUGRIFF) {
            if ((await stellen(person, id)) !== (await stellen(person, () => unbekannt))) {
              (verraten[name] ??= []).push(person);
            }
          }
        }
        expect(verraten).toEqual({});
      },
    ));

  it('eine temporäre Tabelle verdeckt der nächsten Person keine echte', () =>
    angriff([], async ({ versuche, begehe }) => {
      // Die Verbindung wechselt zwischen den Personen; pg_temp steht im Suchpfad vorn.
      const mandanten = async () =>
        (await versuche('leitung', 'SELECT count(*)::int AS anzahl FROM client')).werte;
      const vorher = await mandanten();
      await begehe('fremd', 'CREATE TEMP TABLE client (name text)');
      expect(await mandanten()).toEqual(vorher);
    }));
});

describe('ACCESS-CLIENT-MODE-001: Auskunft über gesperrte Mandanten', () => {
  it('staff_client_access_pairs nennt nicht, wer einen gesperrten Mandanten betreut', () =>
    angriff([], async ({ versuche }) => {
      const paare = async (person: Person) =>
        (
          await versuche(
            person,
            `SELECT z.staff_id FROM (SELECT array_agg(id) AS alle FROM staff_user) s,
               LATERAL app.staff_client_access_pairs(
                 array_fill(${id('client')}::uuid, ARRAY[cardinality(s.alle)]), s.alle) z`,
          )
        ).werte?.length ?? 0;
      expect(await paare('zustaendig')).toBeGreaterThan(1);
      expect(await jePerson(paare)).toEqual(alle(0));
    }));

  // Grenze: Die Policies rufen die Liste mit den Rechten der anfragenden Person auf. Sie nennt
  // ihr deshalb die Kennungen der Mandanten, die sie nicht öffnen darf, sonst nichts.
  it('client_scope_list nennt Personal die Kennungen der gesperrten Mandanten, Konten ohne Zugriff nichts', () =>
    angriff([], async ({ versuche }) => {
      const kennungen = async (person: Person) =>
        (await versuche(person, 'SELECT unnest(app.client_scope_list()) AS mandant')).werte;
      const gesperrte = [{ mandant: uuid('vertraulich', 'client') }];
      expect(await jePerson(kennungen)).toEqual({
        fremd: gesperrte,
        fachlich: gesperrte,
        pruefer: [],
        gesperrt: [],
      });
    }));

  it.each([
    ['mandate_artifact_sources_valid', 'mandate_artifact'],
    ['portal_profile_switch', 'client_contact'],
  ])('%s unterscheidet verborgene und unbekannte Kennungen nicht', (funktion, tabelle) =>
    angriff([], async ({ versuche }) => {
      const fragen = (ziel: string) =>
        jePerson(async (person) =>
          kern(await versuche(person, `SELECT app.${funktion}(${ziel})::text AS antwort`)),
        );
      expect(await fragen(id(tabelle))).toEqual(await fragen(unbekannt));
    }),
  );

  const VORGAENGE = ['document', 'invoice', 'gwg_check', 'client_reminder', 'request'];
  it.each([
    [
      'notification_resource_scope',
      (art: string, ziel: string) =>
        `app.notification_resource_scope(${KANZLEI}, '${art}', ${ziel})`,
    ],
    [
      'notification_resource_matches_client',
      (art: string, ziel: string) =>
        `app.notification_resource_matches_client(${KANZLEI}, '${art}', ${ziel}, ${id('client')})`,
    ],
    [
      'upsert_staff_notification',
      (art: string, ziel: string) =>
        `app.upsert_staff_notification(${KANZLEI}, NULL, NULL, 'SYSTEM_MAIL_FAILED', 'Probe', NULL, NULL, '${art}', ${ziel})`,
    ],
  ])('ACCESS-NOTIFICATION-RECIPIENT-001: %s verrät keinen Vorgang', (_, aufruf) =>
    angriff([], async ({ versuche }) => {
      const verraten: Record<string, string[]> = {};
      for (const art of VORGAENGE) {
        for (const person of OHNE_ZUGRIFF) {
          const [verborgen, fehlt] = [
            kern(await versuche(person, `SELECT ${aufruf(art, id(art))}`)),
            kern(await versuche(person, `SELECT ${aufruf(art, unbekannt)}`)),
          ];
          if (JSON.stringify(verborgen) !== JSON.stringify(fehlt)) {
            (verraten[art] ??= []).push(person);
          }
        }
      }
      expect(verraten).toEqual({});
    }),
  );
});

describe('ACCESS-SEARCH-SCOPE-001: Titelsuche', () => {
  const lohnunterlage = `UPDATE document SET requires_payroll_access = true, title = 'Lohnprobe',
    client_id = CASE WHEN id = ${id('document')} THEN client_id END, deleted_at = NULL,
    vertraulich = false, analysis_id = NULL, has_mandate_artifact = false, folder_id = NULL`;

  it('staff_search_candidates findet Lohnunterlagen nur mit PAYROLL_MANAGE', () =>
    angriff([lohnunterlage], async ({ versuche }) => {
      const treffer = async (person: Person) =>
        (
          await versuche(
            person,
            `SELECT * FROM app.staff_search_candidates('document', 'Lohnprobe', 50, 0)`,
          )
        ).werte?.length;
      expect(await treffer('zustaendig')).toBeGreaterThan(0);
      // Sieht den Mandanten, aber keine Lohnunterlagen.
      expect(await treffer('ohneEinzelrecht')).toBe(0);
    }));

  it('ein Prüferkonto findet keine Kanzleidokumente', () =>
    angriff(
      [lohnunterlage, 'UPDATE document SET requires_payroll_access = false, client_id = NULL'],
      async ({ versuche }) => {
        const treffer = async (person: Person) =>
          (
            await versuche(
              person,
              `SELECT * FROM app.document_title_search_candidates(NULL, NULL, false, 'Lohnprobe', 50)`,
            )
          ).werte?.length;
        expect(await treffer('zustaendig')).toBeGreaterThan(0);
        expect(await treffer('pruefer')).toBe(0);
      },
    ));
});
