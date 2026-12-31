-- ACCESS-TENANT-RLS-001, AUDIT-HASH-CHAIN-001
--
-- Das Portal schreibt diese JSON-Spalten selbst, die Kanzlei liest sie. Die Datenbank verlangt
-- deshalb die Form, die die Anwendung seit jeher schreibt: Textangaben je Feld, Wunschtermine mit
-- Ortszeit, Stammdatenanträge nur mit bekannten Feldern. Wo die Vorlage der Kanzlei die Form
-- bestimmt, gilt: ein Objekt mit höchstens fünf Ebenen (JSON.stringify bricht ab etwa 4.000 ab).
-- `payroll_employee_data.answers` prüft app.payroll_guest_save.
BEGIN;

-- strict: Ohne den Zusatz packt jsonpath Listen aus und nähme ["Text"] als Text an.
ALTER TABLE public.payroll_intake ADD CONSTRAINT payroll_intake_employer_answers_form CHECK (
  CASE jsonb_typeof(employer_answers) WHEN 'object'
    THEN NOT jsonb_path_exists(employer_answers, 'strict $.* ? (@.type() != "string")')
    ELSE false END);
ALTER TABLE public.client_assistance_case ADD CONSTRAINT client_assistance_case_answers_form CHECK (
  CASE jsonb_typeof(answers) WHEN 'object'
    THEN NOT jsonb_path_exists(answers, 'strict $.* ? (@.type() != "string")')
    ELSE false END);
ALTER TABLE public.client_assistance_revision
  ADD CONSTRAINT client_assistance_revision_answers_form CHECK (
  CASE jsonb_typeof(answers) WHEN 'object'
    THEN NOT jsonb_path_exists(answers, 'strict $.* ? (@.type() != "string")')
    ELSE false END);

-- Gezählt werden die passenden Einträge: Fehlt eine Angabe, ist das Ergebnis der Prüfung in
-- jsonpath „unbekannt“, eine Suche nach unpassenden fände sie nicht.
ALTER TABLE public.appointment_request
  ADD CONSTRAINT appointment_request_proposed_slots_form CHECK (
  CASE jsonb_typeof(proposed_slots) WHEN 'array'
    THEN jsonb_array_length(proposed_slots) <= 3
     AND jsonb_array_length(proposed_slots) = jsonb_array_length(jsonb_path_query_array(
           proposed_slots,
           'strict $[*] ? (@.startsAt like_regex "^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}$"
                        && @.endsAt like_regex "^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}$")'))
    ELSE false END);

ALTER TABLE public.client_master_change_request
  ADD CONSTRAINT client_master_change_request_fields_form CHECK (
  CASE jsonb_typeof(fields) WHEN 'object'
    THEN CASE jsonb_typeof(fields -> 'taxData') WHEN 'object'
      THEN fields - 'taxData' = '{}'
       AND NOT jsonb_path_exists(fields, 'strict $.**{6}')
      ELSE fields - '{name,street,postalCode,city,countryIso,vatId,invoiceEmail}'::text[] = '{}'
       AND NOT jsonb_path_exists(fields, 'strict $.* ? (@.type() != "string")') END
    ELSE false END);

ALTER TABLE public.form_submission ADD CONSTRAINT form_submission_answers_form CHECK (
  jsonb_typeof(answers) = 'object' AND NOT jsonb_path_exists(answers, 'strict $.**{6}'));
ALTER TABLE public.client_consent ADD CONSTRAINT client_consent_consents_form CHECK (
  jsonb_typeof(consents) = 'object' AND NOT jsonb_path_exists(consents, 'strict $.**{6}'));
ALTER TABLE public.client_assistance_case
  ADD CONSTRAINT client_assistance_case_schema_snapshot_form CHECK (
  jsonb_typeof(schema_snapshot) = 'object'
  AND NOT jsonb_path_exists(schema_snapshot, 'strict $.**{6}'));
ALTER TABLE public.client_assistance_revision
  ADD CONSTRAINT client_assistance_revision_snapshot_form CHECK (
  jsonb_typeof(snapshot) = 'object' AND NOT jsonb_path_exists(snapshot, 'strict $.**{6}'));
ALTER TABLE public.client_assistance_output
  ADD CONSTRAINT client_assistance_output_manifest_form CHECK (
  jsonb_typeof(manifest) = 'object' AND NOT jsonb_path_exists(manifest, 'strict $.**{6}'));

-- Das Protokoll hat keine feste Form. Prüfkette und Detailseite gehen `before` und `after` aber
-- Ebene für Ebene durch: Ein einziger Eintrag mit 6.000 Ebenen ließ die Prüfung der ganzen
-- Kanzlei abbrechen, und löschen lässt er sich nicht. Die Anwendung schreibt höchstens zehn.
ALTER TABLE public.audit_log
  ADD CONSTRAINT audit_log_before_form CHECK (NOT jsonb_path_exists(before, 'strict $.**{101}')),
  ADD CONSTRAINT audit_log_after_form CHECK (NOT jsonb_path_exists(after, 'strict $.**{101}'));

COMMIT;
