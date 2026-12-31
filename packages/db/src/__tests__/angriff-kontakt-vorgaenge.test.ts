// =============================================================================
// Angriff als Kontakt: Vorgänge der Kanzlei und das Protokoll.
// Fachkatalog: REQ-LIFECYCLE-001, FORM-SCHEMA-SNAPSHOT-001, ACCESS-TENANT-RLS-001
// =============================================================================

import { describe, expect, it } from 'vitest';
import { KONTEXT, uuid } from '../testing/probewelt';
import {
  alsAngreifer,
  EIGENER,
  herrichten,
  KANZLEI,
  KONTAKT,
  type Ergebnis,
} from './angriff-kontakt-welt';

const PERSON = uuid('vertraulich', 'staff_user');
const ANFRAGE = uuid('vertraulich', 'request');
const FORMULAR = uuid('vertraulich', 'form_submission');
const SCHRITT = uuid('vertraulich', 'workflow_item');

const einAngriff = (befehl: string, vorher: string, tabelle = ''): Promise<Ergebnis> =>
  alsAngreifer(({ angriff }) => angriff(KONTEXT.kontakt, befehl, vorher, tabelle));

const OFFENE_ANFRAGE = herrichten(
  `UPDATE tax_deadline SET request_id = NULL WHERE request_id = '${ANFRAGE}'`,
  `UPDATE request SET status = 'OPEN', closed_at = NULL, closed_by_staff = NULL,
     tax_deadline_id = NULL, form_submission_id = NULL, workflow_item_id = NULL
    WHERE id = '${ANFRAGE}'`,
);

describe('Angriff als Kontakt: Vorgänge der Kanzlei', () => {
  it('erledigt keinen Arbeitsschritt der Kanzlei im Namen eines Mitarbeiters', async () => {
    const e = await einAngriff(
      `UPDATE request SET workflow_item_id = '${SCHRITT}', closed_at = now(),
         closed_by_staff = '${PERSON}', status = 'CLOSED' WHERE id = '${ANFRAGE}'`,
      OFFENE_ANFRAGE,
      'request',
    );
    expect(e.geschrieben ?? e.code).not.toHaveProperty('workflow_item');
  });

  it('schließt keine Anfrage der Kanzlei und ändert ihren Text nicht', async () => {
    const e = await einAngriff(
      `UPDATE request SET title = 'Probe', description = 'Probe', status = 'CLOSED',
         closed_at = now(), closed_by_staff = '${PERSON}' WHERE id = '${ANFRAGE}'`,
      OFFENE_ANFRAGE,
      'request',
    );
    expect(e).toMatchObject({ zeilen: 0 });
  });

  it.each(['SUBMITTED', 'REVIEWED'])(
    'ändert die Antworten eines Formulars im Stand %s nicht',
    async (status) => {
      const e = await einAngriff(
        `UPDATE form_submission SET answers = '{"probe": true}' WHERE id = '${FORMULAR}'`,
        herrichten(
          `UPDATE form_submission SET status = '${status}', submitted_at = now()
            WHERE id = '${FORMULAR}'`,
        ),
        'form_submission',
      );
      expect(e).toMatchObject({ zeilen: 0 });
    },
  );

  it('nimmt sein Formular nicht selbst als geprüft an', async () => {
    const e = await einAngriff(
      `UPDATE form_submission SET status = 'REVIEWED', reviewed_at = now(),
         reviewed_by_staff = '${PERSON}', review_notes = 'Probe' WHERE id = '${FORMULAR}'`,
      herrichten(`UPDATE form_submission SET status = 'DRAFT' WHERE id = '${FORMULAR}'`),
      'form_submission',
    );
    expect(e).toMatchObject({ zeilen: 0 });
  });

  it('erklärt eine Einwilligung nicht im Namen eines Mitarbeiters', async () => {
    const e = await einAngriff(
      `INSERT INTO client_consent (id, tenant_id, client_id, notice_version, notice_snapshot,
           consents, source, signed_by_name, signed_by_contact, created_by, created_at)
       VALUES (gen_random_uuid(), '${KANZLEI}', '${EIGENER}', 1, 'Probe', '{}', 'STAFF',
           'Probe', '${KONTAKT}', '${PERSON}', '2020-01-01')`,
      '',
      'client_consent',
    );
    expect(e).toMatchObject({ zeilen: 0 });
  });
});

const eintrag = (art: string, akteur: string) => `
  SELECT id FROM app.audit_record('${KANZLEI}', '${art}', '${akteur}', 'poa.signed',
    'power_of_attorney', '${uuid('vertraulich', 'power_of_attorney')}', NULL, NULL, NULL, NULL)`;
/** Dieselbe Zeile an der Funktion vorbei, mit eigener Nummer und eigenem Vorgänger. */
const zeile = (nummer: string, vorgaenger: string) => `
  INSERT INTO audit_log (id, tenant_id, actor_type, actor_id, action, resource_type, prev_hash, this_hash)
  VALUES (${nummer}, '${KANZLEI}', 'CLIENT_CONTACT', '${KONTAKT}', 'poa.signed', 'power_of_attorney',
          ${vorgaenger}, sha256('Probe'::bytea))`;

describe('Angriff als Kontakt: Protokoll der Kanzlei', () => {
  it('schreibt keinen Eintrag im Namen anderer und ändert keinen', async () => {
    const ergebnis = await alsAngreifer(async ({ angriff }) => [
      await angriff(KONTEXT.kontakt, eintrag('STAFF', PERSON)),
      await angriff(KONTEXT.kontakt, eintrag('SYSTEM', KONTAKT)),
      await angriff(KONTEXT.kontakt, `UPDATE audit_log SET action = 'probe'`),
      await angriff(KONTEXT.kontakt, `DELETE FROM audit_log`),
    ]);
    expect(ergebnis.map((e) => e.code)).toEqual(['42501', '42501', '42501', '42501']);
  });

  it('unterbricht die Protokollkette der Kanzlei nicht', async () => {
    const [passend, ...eigene] = await alsAngreifer(async ({ angriff }) => [
      await angriff(KONTEXT.kontakt, eintrag('CLIENT_CONTACT', KONTAKT)),
      await angriff(
        KONTEXT.kontakt,
        zeile(`nextval('audit_log_id_seq')`, `sha256('erfunden'::bytea)`),
      ),
      // Diese Nummer bliebe das Ende der Kette, und jeder spätere Eintrag scheiterte.
      await angriff(KONTEXT.kontakt, zeile('9e18', `''`)),
      await angriff(KONTEXT.kontakt, zeile('-1', `''`)),
    ]);
    expect(passend).toMatchObject({ zeilen: 1 });
    for (const e of eigene) expect(e).toMatchObject({ zeilen: 0, code: '42501' });
  });
});
