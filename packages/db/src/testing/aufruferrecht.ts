// =============================================================================
// Triggerfunktionen mit Aufruferrecht, die eine Tabelle mit Mandanten-, Personen- oder
// Leitungsklasse (schutzklassen.ts) lesen oder schreiben, und warum das richtig bleibt,
// wenn eine Policy dem Aufrufer Zeilen verbirgt.
//
// Ein solcher Trigger hält eine verborgene Zeile für nicht vorhanden. Gefährlich ist er,
// wenn er dann zulässt, was er sonst ablehnt, oder eine Folge ohne Meldung ausbleibt.
// Wer hier einträgt, belegt das Gegenteil; sonst gehört das Lesen in eine Funktion mit
// Eigentümerrecht. Ein ganzer Trigger bekommt es nur ohne CURRENT_USER-Prüfung: Sie wäre
// immer erfüllt, und die Sitzungsvariable dazu kann die Anwendung selbst setzen.
// =============================================================================

export const AUFRUFERRECHT: ReadonlyArray<{
  grund: string;
  /** Funktion und die geschützten Tabellen, die sie anspricht, auch über Hilfsfunktionen. */
  funktionen: Record<string, string>;
}> = [
  {
    grund: 'Lehnt ab, wenn die gelesene Zeile fehlt; eine verborgene lässt nichts zu.',
    funktionen: {
      'app.check_mandate_artifact_source_insert': 'document, document_version, mandate_artifact',
      'app.check_offboarding_document_insert': 'document, document_version, mandate_offboarding',
      'app.check_wiki_context': 'workflow_instance',
      'app.check_workflow_expansion_scope':
        'client_contact, document, document_version, form_submission, request, tax_notice, workflow_instance',
      'app.check_workflow_feedback_contact': 'client_contact',
      'app.enforce_client_active_for_document': 'client, gwg_check, gwg_onboarding_invite',
      'app.enforce_client_active_for_invoice': 'client',
      'app.enforce_client_active_for_request': 'client',
      'app.guard_assistance_case': 'client, document, document_version',
      'app.guard_assistance_external_version': 'document, document_version',
      'app.guard_assistance_output':
        'client_assistance_case, client_assistance_revision, document, document_version',
      'app.guard_assistance_revision_snapshot': 'client_assistance_case',
      'app.guard_dsgvo_export': 'dsgvo_request',
      'app.guard_elster_uebermittlung': 'client_tax_registration',
      'app.guard_elster_uebermittlung_ereignis':
        'elster_uebermittlung, elster_uebermittlung_ereignis',
      'app.guard_fibu_document_reference': 'document, document_version',
      'app.guard_form_submission_revision':
        'client, document, document_version, form_submission, form_submission_revision',
      'app.guard_gwg_check_lineage': 'gwg_check',
      'app.guard_gwg_cross_role_person_identity': 'gwg_beneficial_owner',
      'app.guard_inbound_attachment': 'document, inbound_message',
      'app.guard_mandate_artifact':
        'client, document, document_version, mandate_offboarding, mandate_structure_version',
      'app.guard_mandate_artifact_source': 'document, document_version, mandate_artifact',
      'app.guard_structure_version_children': 'mandate_structure_version',
      'app.guard_tcms_document_reference': 'document, document_version',
      'app.guard_tcms_portal_report': 'client_contact',
      'app.mandate_expansion_scope':
        'client, document, document_version, mandate_offboarding, mandate_structure_node, mandate_structure_version, power_of_attorney',
      'app.guard_sichtbare_verweise':
        'appointment, appointment_request, bwa_period, client, client_contact, client_reminder, client_tax_registration, document, document_folder, document_version, dsgvo_request, elster_uebermittlung, form_submission, gwg_beneficial_owner, gwg_check, gwg_id_document, gwg_onboarding_invite, gwg_person_anchor, gwg_representative, inbound_message, invoice, mandate_offboarding, mandate_structure_version, n8n_connection, n8n_outbox, n8n_webhook_endpoint, payroll_attachment, phone_note, portal_inbox_message, portal_inbox_thread, portal_inbox_upload_batch, power_of_attorney, request, risk_analysis, risk_marking, screening_run, tax_deadline, tax_filing, tax_schedule_config, workflow_item',
      'app.payroll_guard_scope': 'client, client_contact, payroll_attachment, payroll_intake',
      'app.poa_protect_integrity': 'client, document_version',
      'app.protect_dsgvo_terminal_evidence': 'document',
      'app.stbvv_export_same_client': 'invoice, stbvv_quote',
      'app.validate_gwg_person_anchor': 'client',
    },
  },
  {
    grund: 'Die gelesene Zeile öffnet nur eine Ausnahme; ohne sie bleibt es beim Verbot.',
    funktionen: {
      'app.assistance_history_append_only': 'document_version',
      'app.guard_mandate_immutable_history': 'document_version',
      'app.guard_risk_analysis_archive': 'client',
      'app.protect_immutable_document_version':
        'document, gwg_id_document, gwg_onboarding_invite, portal_inbox_attachment',
    },
  },
  {
    grund:
      'Verborgene Zeilen zählen über Funktionen mit Eigentümerrecht mit; die Ausnahme für die Vernichtung hängt an CURRENT_USER.',
    funktionen: {
      'app.block_version_during_gwg_destruction': 'document, gwg_check, gwg_id_document',
      'app.guard_gwg_document_invite_and_claim':
        'gwg_check, gwg_id_document, gwg_onboarding_invite',
      'app.guard_gwg_id_document_scope_and_claim': 'document, gwg_check',
      'app.guard_gwg_id_document_subject_and_set':
        'client, gwg_beneficial_owner, gwg_check, gwg_representative',
      'app.guard_gwg_invite_check_scope_and_claim': 'document, gwg_check',
      'app.protect_verified_gwg_beneficial_owner': 'gwg_check',
      'app.protect_verified_gwg_representative': 'client, gwg_check',
    },
  },
  {
    grund:
      'Verborgene Ausweisseiten, neuere Prüfungen und abgeschlossene Übergaben zählen über Funktionen mit Eigentümerrecht mit; alles Übrige muss die handelnde Person selbst sehen.',
    funktionen: {
      'app.enforce_client_allow_active_requires_gwg':
        'client, document, document_version, gwg_check, gwg_id_document, gwg_representative',
      'app.enforce_gwg_identity_assignment_on_verification':
        'client, document, document_version, gwg_check, gwg_id_document, gwg_representative',
      'app.guard_gwg_structure_binding':
        'gwg_check, gwg_structure_binding, mandate_structure_version',
      'app.guard_mandate_release': 'document, document_version, mandate_offboarding',
    },
  },
  {
    grund:
      'Verbindet zwei Mandanten, und die Regel verlangt Zugriff auf beide; ohne ihn lehnt der Trigger ab.',
    funktionen: {
      'app.validate_gwg_person_link': 'gwg_person_anchor',
      'app.workflow_dependency_period_guard': 'workflow_instance, workflow_item',
      'app.workflow_dependency_scope': 'workflow_instance, workflow_item',
    },
  },
  {
    grund: 'Schreibt nur; die Zeile einer Person außerhalb der Leitung lehnt die Policy ab.',
    funktionen: { 'app.project_risk_los_ziehung': 'risk_los_ziehung' },
  },
  {
    grund: 'Läuft nur in der kontrollierten Vernichtung mit Eigentümerrecht, sonst Abbruch.',
    funktionen: { 'app.purge_gwg_representatives_after_destruction': 'gwg_representative' },
  },
  {
    grund:
      'payroll_guard_scope feuert vorher und lehnt eine verborgene Einsendung ab; Anlage und Export hängen an derselben Einsendung.',
    funktionen: {
      'app.payroll_guard_attachment_discard': 'payroll_export',
      'app.payroll_guard_submission': 'payroll_export, payroll_intake',
    },
  },
];

export interface Funktionstext {
  name: string;
  trigger: boolean;
  eigentuemerrecht: boolean;
  text: string;
}

/**
 * SQL, das ein Trigger zusammensetzt, nur weil das Portal über die Sichten im Schema `portal`
 * liest: `EXECUTE format('… %I.tabelle …', app.read_schema())`.
 */
const SICHTWEG =
  /\bEXECUTE\s+format\(\s*(?:\$q\$([\s\S]*?)\$q\$|'((?:[^']|'')*)')\s*,\s*app\.read_schema\(\)\s*\)/g;

/**
 * Quelltext ohne Kommentare, Zeichenketten und Anführungszeichen um Namen; was über die Sichten
 * liest, steht da wie ein Lesen aus `public`.
 */
export const nurBefehle = (text: string): string =>
  text
    .replace(/--[^\n]*|\/\*[\s\S]*?\*\//g, ' ')
    .replace(SICHTWEG, (_, lang?: string, kurz?: string) =>
      (lang ?? kurz!).replace(/%(?:1\$)?I\./g, 'public.'),
    )
    .replace(/'(?:[^']|'')*'/g, "''")
    .replaceAll('"', '');

/**
 * Triggerfunktionen mit Aufruferrecht und die Tabellen aus `geschuetzt`, die sie nennen,
 * auch in aufgerufenen Funktionen mit Aufruferrecht. Mehr zu melden als gelesen wird ist
 * erlaubt: Als Tabelle gilt jeder Name, vor dem kein Punkt steht (oder nur `public.`).
 */
export function aufruferrecht(
  funktionen: readonly Funktionstext[],
  geschuetzt: ReadonlySet<string>,
): Record<string, string> {
  const jeName = new Map<string, Funktionstext[]>();
  for (const f of funktionen) jeName.set(f.name, [...(jeName.get(f.name) ?? []), f]);
  const kurz = new Map([...jeName.keys()].map((name) => [name.split('.')[1]!, name]));

  const tabellen = (name: string, gesehen: Set<string>): string[] => {
    if (gesehen.has(name)) return [];
    gesehen.add(name);
    return jeName.get(name)!.flatMap((f) => {
      if (f.eigentuemerrecht) return [];
      const text = nurBefehle(f.text);
      const namen = [...text.matchAll(/(?<![\w.])(?:public\.)?(\w+)(?![\w.(])/g)]
        .map((treffer) => treffer[1]!)
        .filter((wort) => geschuetzt.has(wort));
      const aufrufe = [...text.matchAll(/(\w+)\s*\(/g)]
        .map((treffer) => kurz.get(treffer[1]!))
        .filter((ziel) => ziel !== undefined);
      return [...namen, ...aufrufe.flatMap((ziel) => tabellen(ziel, gesehen))];
    });
  };

  return Object.fromEntries(
    [...jeName]
      .filter(([, fassungen]) => fassungen.some((f) => f.trigger && !f.eigentuemerrecht))
      .map(([name]) => [name, [...new Set(tabellen(name, new Set()))].sort().join(', ')] as const)
      .filter(([, namen]) => namen !== ''),
  );
}
