// Fachkatalog: ACCESS-CLIENT-MODE-001, ACCESS-TENANT-RLS-001, DSGVO-CONTACT-EXPORT-001
//
// Die DSGVO-Auskunft nennt genau die Dokumente, die der Kontakt selbst lesen darf,
// über alle Verbindungen der Merkmale, nach denen die Policies entscheiden.
import { expect, it } from 'vitest';
import { buildDsgvoContactExport } from '../dsgvo-contact-export';
import { KONTEXT, LEITUNG, text, uuid } from '../testing/probewelt';
import { alsAngreifer, KANZLEI, KONTAKT, type Kontext } from './angriff-kontakt-welt';

const DOKUMENT = uuid('vertraulich', 'document');
const ANTRAG = uuid('vertraulich', 'dsgvo_request');
const MERKMALE = ['frei', 'formular', 'hilfe', 'lohn', 'uebergabe', 'analyse'] as const;

it('nennt in jeder Verbindung der Merkmale dasselbe wie die Policy', async () => {
  const abweichungen: string[] = [];
  let sichtbarGesamt = 0;
  await alsAngreifer(async ({ sql, tx }) => {
    const wechseln = async ([kanzlei, akteur, art]: Kontext) => {
      await sql(`SELECT set_config('app.current_tenant_id', ${text(kanzlei)}, true),
        set_config('app.current_actor_id', ${text(akteur)}, true),
        set_config('app.current_actor_type', ${text(art)}, true)`);
      await sql('SET LOCAL ROLE taxtronik_app');
    };
    await sql('SET LOCAL session_replication_role = replica');
    await sql('DELETE FROM audit_log');
    await sql(`UPDATE dsgvo_request SET subject_type = 'CLIENT_CONTACT', type = 'ACCESS',
      status = 'RECEIVED', subject_ref_id = '${KONTAKT}' WHERE id = '${ANTRAG}'`);
    // Die Ressource eines Eintrags wählt das Portal frei; „1“ ist keine Kennung.
    await sql(`INSERT INTO audit_log
        (tenant_id, actor_type, actor_id, action, resource_type, resource_id, prev_hash, this_hash)
      SELECT '${KANZLEI}', 'CLIENT_CONTACT', '${KONTAKT}', 'probe', 'document', ressource,
        sha256(('vor ' || ressource)::bytea), sha256(ressource::bytea)
        FROM unnest(ARRAY['${DOKUMENT}', '1']) ressource`);
    for (let bits = 0; bits < 2 ** MERKMALE.length; bits += 1) {
      const hat = (m: (typeof MERKMALE)[number]) => Boolean(bits & (1 << MERKMALE.indexOf(m)));
      await sql('RESET ROLE');
      await sql('SET LOCAL session_replication_role = replica');
      await sql(`UPDATE document SET vertraulich = false,
        shared_with_client_at = ${hat('frei') ? 'now()' : 'NULL'},
        form_submission_id = ${hat('formular') ? `'${uuid('vertraulich', 'form_submission')}'` : 'NULL'},
        origin = '${hat('hilfe') ? 'PORTAL_ASSISTANCE' : 'STAFF_UPLOAD'}',
        requires_payroll_access = ${hat('lohn')}, has_mandate_artifact = ${hat('uebergabe')},
        analysis_id = ${hat('analyse') ? `'${uuid('vertraulich', 'risk_analysis')}'` : 'NULL'}
        WHERE id = '${DOKUMENT}'`);
      await sql('SET LOCAL session_replication_role = origin');
      await wechseln(KONTEXT.kontakt);
      const sichtbar = await tx.$queryRawUnsafe<unknown[]>(
        `SELECT 1 FROM document WHERE id = '${DOKUMENT}'`,
      );
      await wechseln([KANZLEI, '', 'SYSTEM']);
      const { exportData } = await buildDsgvoContactExport(tx, {
        tenantId: KANZLEI,
        requestId: ANTRAG,
        contactId: KONTAKT,
        exportedBy: LEITUNG,
        generatedAt: new Date(),
      });
      const { documentsActedOnByContact: liste } = exportData['interactions'] as {
        documentsActedOnByContact: Array<{ id: string }>;
      };
      const genannt = liste.filter((d) => d.id === DOKUMENT).length;
      sichtbarGesamt += sichtbar.length;
      if (genannt !== sichtbar.length)
        abweichungen.push(
          `${MERKMALE.filter(hat).join('+') || 'nichts'}: ${sichtbar.length}/${genannt}`,
        );
    }
  });
  expect(abweichungen).toEqual([]);
  expect(sichtbarGesamt).toBeGreaterThan(0);
}, 120_000);
