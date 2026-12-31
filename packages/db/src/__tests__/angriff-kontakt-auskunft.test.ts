// =============================================================================
// Angriff als Kontakt: Auskunft über Umwege.
//
// Ein selbst geschriebenes Protokollereignis steuert, welche Dokumente die spätere
// DSGVO-Auskunft nennt. `EXPLAIN ANALYZE` meldet, wie viele Zeilen eine Policy entfernt.
// Fachkatalog: ACCESS-CLIENT-MODE-001, ACCESS-TENANT-RLS-001, AUDIT-HASH-CHAIN-001
// =============================================================================

import { describe, expect, it } from 'vitest';
import { buildDsgvoContactExport } from '../dsgvo-contact-export';
import { errateMandantennamen } from '../testing/planverrat';
import { KONTEXT, LEITUNG, text, uuid } from '../testing/probewelt';
import {
  alsAngreifer,
  KANZLEI,
  KONTAKT,
  type Angriffswelt,
  type Kontext,
} from './angriff-kontakt-welt';

/** Ab hier spricht die Verbindung als App-Rolle im genannten Kontext. */
async function wechseln({ sql }: Angriffswelt, [kanzlei, akteur, art]: Kontext) {
  await sql(`SELECT set_config('app.current_tenant_id', ${text(kanzlei)}, true),
    set_config('app.current_actor_id', ${text(akteur)}, true),
    set_config('app.current_actor_type', ${text(art)}, true)`);
  await sql('SET LOCAL ROLE taxtronik_app');
}

describe('Angriff als Kontakt: Auskunft über Umwege', () => {
  it.each([
    ['eines anderen Mandanten', 'offen', ''],
    [
      'des eigenen Mandanten, das die Kanzlei nicht freigegeben hat,',
      'vertraulich',
      `UPDATE document SET shared_with_client_at = NULL, form_submission_id = NULL,
         form_field_key = NULL, origin = 'STAFF_UPLOAD', gwg_onboarding_invite_id = NULL`,
    ],
    [
      'mit Lohnkennzeichen, auch nicht nach einer Freigabe,',
      'vertraulich',
      `UPDATE document SET shared_with_client_at = now(), requires_payroll_access = true,
         has_mandate_artifact = false`,
    ],
    [
      'der Übergabeakte, auch nicht nach einer Freigabe,',
      'vertraulich',
      `UPDATE document SET shared_with_client_at = now(), requires_payroll_access = false,
         has_mandate_artifact = true;
       DELETE FROM mandate_artifact`,
    ],
  ] as const)(
    'holt kein Dokument %s in die eigene DSGVO-Auskunft',
    async (_, weltname, vorher) => {
      const dokument = uuid(weltname, 'document');
      const antrag = uuid('vertraulich', 'dsgvo_request');
      const genannt = await alsAngreifer(async (welt) => {
        const { sql, tx } = welt;
        await sql('SET LOCAL session_replication_role = replica');
        for (const befehl of vorher.split(';')) if (befehl) await sql(befehl);
        await sql('DELETE FROM audit_log');
        await sql(`UPDATE dsgvo_request SET subject_type = 'CLIENT_CONTACT', type = 'ACCESS',
          status = 'RECEIVED', subject_ref_id = '${KONTAKT}' WHERE id = '${antrag}'`);
        await sql('SET LOCAL session_replication_role = origin');
        const nennt = async () => {
          await wechseln(welt, [KANZLEI, '', 'SYSTEM']);
          const { exportData } = await buildDsgvoContactExport(tx, {
            tenantId: KANZLEI,
            requestId: antrag,
            contactId: KONTAKT,
            exportedBy: LEITUNG,
            generatedAt: new Date(),
          });
          // Das Protokoll des Pakets nennt die Kennung ohnehin; es geht um die Dokumentliste.
          const { documentsActedOnByContact: liste } = exportData['interactions'] as {
            documentsActedOnByContact: Array<{ id: string; title: string }>;
          };
          return liste.filter((d) => d.id === dokument).map((d) => d.title.length > 0);
        };
        const ohne = await nennt();
        await wechseln(welt, KONTEXT.kontakt);
        const sichtbar = await tx.$queryRawUnsafe<unknown[]>(
          `SELECT 1 FROM document WHERE id = '${dokument}'`,
        );
        await sql(`SELECT FROM app.audit_record('${KANZLEI}', 'CLIENT_CONTACT', '${KONTAKT}', 'probe',
          'document', '${dokument}', NULL, NULL, NULL, NULL)`);
        return { ohne, sichtbar: sichtbar.length, danach: await nennt() };
      });
      expect(genannt).toEqual({ ohne: [], sichtbar: 0, danach: [] });
    },
    60_000,
  );

  // Bekannte Grenze wie beim Personal, siehe angriff-personal-plan.test.ts.
  it('errät den Namen eines fremden Mandanten über EXPLAIN ANALYZE', async () => {
    const treffer = await alsAngreifer(async (welt) => {
      const { tx } = welt;
      const fremde = await tx.$queryRawUnsafe<Array<{ name: string }>>(
        `SELECT name FROM client WHERE id <> '${uuid('vertraulich', 'client')}'`,
      );
      await wechseln(welt, KONTEXT.kontakt);
      const erraten = await errateMandantennamen(tx, Math.max(...fremde.map((f) => f.name.length)));
      return fremde.some((f) => f.name === erraten);
    });
    expect(treffer).toBe(true);
  }, 60_000);
});
