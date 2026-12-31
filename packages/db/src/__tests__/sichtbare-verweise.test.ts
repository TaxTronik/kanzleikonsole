// =============================================================================
// Jeder Fremdschlüssel, den die Anwendung schreibt, wird mit ihren eigenen Rechten geprüft.
// Fachkatalog: ACCESS-CLIENT-MODE-001, ACCESS-TENANT-RLS-001
//
// Fremdschlüssel prüfen ohne RLS. Den Verweis einer Kindtabelle auf ihre Elternzeile prüft
// die Policy, alle übrigen der Trigger _verweis_sichtbar. Was er abweist, zeigen
// angriff-personal-verweise, angriff-personal-meldungen und angriff-kontakt-verweise.
// =============================================================================

import { beforeAll, describe, expect, it } from 'vitest';
import { mitAdminVerbindung } from '../testing/admin-verbindung';

interface Verweis {
  tabelle: string;
  spalte: string;
  ziel: string;
  inPolicy: boolean;
  hatMandant: boolean;
}

let verweise: Verweis[];
let trigger: Array<{ tabelle: string; argumente: string[]; spalten: string[] }>;
let ungebunden: string[];

/** Wer gehandelt hat. An der Angabe hängt kein Zugriff; der Name dazu wird mit RLS gelesen. */
const URHEBER =
  /_by(_staff|_id|_contact)?$|\.(author_id|author_staff_id|actor_id|actor_staff_id|erfasst_von|erledigt_von|von_id|owner_staff_id)$|^client_reminder_note\.staff_id$/;

/** Kennungen ohne Fremdschlüssel. Der Grund steht über jeder Gruppe. */
const OHNE_SCHLUESSEL = [
  // Die Zieltabelle steht je Zeile in einer zweiten Spalte (resource_type, source_type, subject_type).
  'client_interaction.source_id',
  'dsgvo_request.subject_ref_id',
  'mail_outbox.resource_id',
  'n8n_callback_receipt.result_id',
  'notification.resource_id',
  'staff_bookmark.resource_id',
  // Listen von Kennungen: PostgreSQL kennt dafür keinen Fremdschlüssel. Gelesen wird mit RLS.
  'request.wiki_article_ids',
  'request_template.wiki_article_ids',
  'workflow_item.wiki_article_ids',
  'workflow_step.wiki_article_ids',
  // Kennungen anderer Systeme: taxone, Tax-CMS, n8n, Microsoft Entra, Objektspeicher, WebAuthn.
  'document_version.storage_version_id',
  'dsgvo_export.storage_version_id',
  'elster_uebermittlung.fibu_abgabe_id',
  'elster_uebermittlung.fibu_snapshot_id',
  'elster_uebermittlung.fibu_vorgang_id',
  'fibu_document_reference.fibu_abholung_id',
  'fibu_document_reference.fibu_bezug_id',
  'inbound_mailbox.entra_client_id',
  'inbound_mailbox.entra_tenant_id',
  'n8n_webhook_endpoint.workflow_id',
  'n8n_webhook_endpoint.workflow_node_id',
  'payroll_attachment.storage_version_id',
  'portal_inbox_attachment.storage_version_id',
  'staff_webauthn_credential.aaguid',
  'staff_webauthn_credential.credential_id',
  'staff_webauthn_credential.webauthn_user_id',
  'storage_orphan.storage_version_id',
  'tcms_document_reference.tcms_event_id',
  'tcms_document_reference.tcms_evidence_id',
  'tcms_document_reference.tcms_execution_id',
  'tcms_document_reference.tcms_report_key',
  // Selbst erzeugte Schlüssel, Klammern und Belegstände, die ihr Vorbild überdauern sollen.
  'gwg_id_document.document_set_id',
  'gwg_id_document.superseded_by_document_set_id',
  'kb_attachment.draft_token',
  'n8n_connection.callback_key_id',
  'n8n_delivery.connection_id_snapshot',
  'n8n_delivery.lease_token',
  'portal_inbox_message.client_mutation_id',
  'risk_los_ziehung.attempt_id',
  'risk_los_ziehung.job_id',
  'risk_marking.begriff_id',
  'tcms_portal_report.idempotency_key',
  'tcms_portal_report.lease_token',
  // Verlangt inbound_attachment_access. Für ein Paar mit der Kanzlei fehlt der Tabelle tenant_id.
  'inbound_attachment.client_id',
  // Die unterzeichnete Fassung prüft app.poa_protect_integrity samt Hash. Die Angabe ist Teil des
  // Nachweises und bleibt auch stehen, wenn die Fassung nach Fristablauf vernichtet wird.
  'power_of_attorney.signed_document_version_id',
  'power_of_attorney.signing_document_version_id',
  // Sperre: Löscht die Aufbewahrung die Anforderung, bleibt ein nicht abgegebenes Formular daran
  // für den Mandanten geschlossen (dsgvo-retention). Neue Werte prüft der Trigger.
  'form_submission.request_id',
  // Das Ziel verschwindet planmäßig: Die Umplanung löscht Fristen, die Aufbewahrung
  // Versandereignisse. Die Kennung bleibt stehen, neue Werte prüft der Trigger.
  'tax_notice.deadline_id',
  'workflow_n8n_dispatch.outbox_id',
  // Protokollnummern: Dass eine fehlt, ist ein Befund der Kettenprüfung und kein Löschhindernis.
  'audit_anchor.from_audit_id',
  'audit_anchor.top_audit_id',
  'audit_archive.from_audit_id',
  'audit_archive.to_audit_id',
  'audit_seal.top_audit_id',
  'risk_los_ziehung.audit_log_id',
  // Eine Umsatzsteuer-Kennung.
  'client.vat_id',
];

beforeAll(async () => {
  [verweise, trigger, ungebunden] = await mitAdminVerbindung(async (admin) => [
    await admin.$queryRaw<Verweis[]>`
      SELECT DISTINCT t.relname AS tabelle, a.attname AS spalte, z.relname AS ziel,
             EXISTS (SELECT 1 FROM pg_policy p WHERE p.polrelid = t.oid
                       AND concat(pg_get_expr(p.polqual, t.oid), pg_get_expr(p.polwithcheck, t.oid))
                           ~ ('\\m' || a.attname || '\\M')) AS "inPolicy",
             EXISTS (SELECT 1 FROM pg_attribute m WHERE m.attrelid = t.oid
                       AND m.attname = 'client_id' AND NOT m.attisdropped) AS "hatMandant"
        FROM pg_constraint c
        JOIN pg_class t ON t.oid = c.conrelid AND t.relrowsecurity
        JOIN pg_class z ON z.oid = c.confrelid AND z.relrowsecurity
        JOIN pg_attribute a ON a.attrelid = t.oid AND a.attnum = ANY (c.conkey)
       WHERE c.contype = 'f' AND a.attname NOT IN ('tenant_id', 'client_id')
         AND (has_column_privilege('taxtronik_app', t.oid, a.attnum, 'INSERT')
              OR has_column_privilege('taxtronik_app', t.oid, a.attnum, 'UPDATE'))
       ORDER BY 1, 2`,
    await admin.$queryRaw<typeof trigger>`
      SELECT r.relname AS tabelle,
             string_to_array(rtrim(encode(g.tgargs, 'escape'), '\\000'), '\\000') AS argumente,
             ARRAY(SELECT a.attname::text FROM pg_attribute a
                    WHERE a.attrelid = r.oid AND a.attnum = ANY (g.tgattr)) AS spalten
        FROM pg_trigger g JOIN pg_class r ON r.oid = g.tgrelid
       WHERE g.tgname = '_verweis_sichtbar' AND g.tgenabled = 'O'`,
    (
      await admin.$queryRaw<Array<{ spalte: string }>>`
        SELECT concat(t.relname, '.', a.attname) AS spalte
          FROM pg_attribute a
          JOIN pg_class t ON t.oid = a.attrelid AND t.relkind = 'r'
                         AND t.relnamespace = 'public'::regnamespace
         WHERE a.attnum > 0 AND NOT a.attisdropped AND a.attname NOT IN ('id', 'tenant_id')
           AND (a.atttypid IN ('uuid'::regtype, 'uuid[]'::regtype) OR a.attname ~ '_id$')
           AND (has_column_privilege('taxtronik_app', t.oid, a.attnum, 'INSERT')
                OR has_column_privilege('taxtronik_app', t.oid, a.attnum, 'UPDATE'))
           AND NOT EXISTS (SELECT 1 FROM pg_constraint c
                            WHERE c.contype = 'f' AND c.conrelid = t.oid
                              AND a.attnum = ANY (c.conkey))
         ORDER BY 1`
    ).map(({ spalte }) => spalte),
  ]);
});

/** Spalte und Ziel aus den Triggerargumenten. */
const geprueft = () =>
  new Set(
    trigger.flatMap(({ tabelle, argumente }) =>
      argumente.flatMap((spalte, i) =>
        i % 2 === 0 ? [`${tabelle}.${spalte} > ${argumente[i + 1]}`] : [],
      ),
    ),
  );

describe('ACCESS-TENANT-RLS-001: Verweise der Anwendung', () => {
  it('jeder läuft durch den Trigger oder die Policy der Elternzeile', () => {
    const durchTrigger = geprueft();
    const offen = verweise
      .filter((v) => v.hatMandant || !v.inPolicy)
      .map((v) => `${v.tabelle}.${v.spalte} > ${v.ziel}`)
      .filter((v) => !durchTrigger.has(v));
    expect(offen).toEqual([
      // Je Anweisung geprüft: check_mandate_artifact_source_insert, check_offboarding_document_insert.
      'mandate_artifact_source.document_version_id > document_version',
      'mandate_offboarding_document.document_version_id > document_version',
      // Prüft app.notification_derive_client_scope gegen die Kanzlei.
      'notification.staff_id > staff_user',
    ]);
    expect(durchTrigger.size).toBeGreaterThan(100);
  });

  it('eine Kennung ohne Fremdschlüssel nennt den Urheber oder ist mit Grund ausgenommen', () => {
    expect(ungebunden.filter((spalte) => !URHEBER.test(spalte)).sort()).toEqual(
      [...OHNE_SCHLUESSEL].sort(),
    );
  });

  it('der Trigger nennt nur vorhandene Verweise und feuert bei jedem von ihnen', () => {
    const vorhanden = new Set(verweise.map((v) => `${v.tabelle}.${v.spalte} > ${v.ziel}`));
    const unbekannt = [...geprueft()].filter(
      (v) => !vorhanden.has(v) && !v.endsWith('.client_id > client'),
    );
    // Haben bewusst keinen Fremdschlüssel (OHNE_SCHLUESSEL).
    expect(unbekannt.sort()).toEqual([
      'form_submission.request_id > request',
      'tax_notice.deadline_id > tax_deadline',
      'workflow_n8n_dispatch.outbox_id > n8n_outbox',
    ]);
    for (const { tabelle, argumente, spalten } of trigger) {
      expect([...spalten].sort(), tabelle).toEqual(argumente.filter((_, i) => i % 2 === 0).sort());
    }
  });
});
