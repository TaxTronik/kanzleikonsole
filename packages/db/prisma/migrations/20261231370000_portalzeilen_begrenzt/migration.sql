-- ACCESS-TENANT-RLS-001: Aus dem Portal wächst keine Zeile über 1 MiB.
--
-- Längen prüft sonst nur der Portalprozess. Ein übernommener konnte Titel, Nachrichten oder
-- Angaben mit Hunderten Megabyte ablegen; daran bricht jede Seite der Kanzlei ab, die sie liest,
-- auch eine Liste. Die größten echten Zeilen bleiben weit darunter. Gemessen wird am Text, weil
-- er gepackt klein sein kann. Protokolleinträge begrenzt app.audit_append enger.
--
-- Rücknahme: Trigger _portalzeile_groesse und Funktion app.guard_portalzeile_groesse() löschen.
BEGIN;

CREATE FUNCTION app.guard_portalzeile_groesse()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
BEGIN
  IF octet_length(NEW::text) > 1048576 THEN
    RAISE EXCEPTION 'Die Angaben sind zu umfangreich (%)', TG_TABLE_NAME
      USING ERRCODE = 'program_limit_exceeded';
  END IF;
  RETURN NEW;
END;
$function$;
REVOKE ALL ON FUNCTION app.guard_portalzeile_groesse() FROM PUBLIC;

-- Tabellen, an denen die Rolle selbst schreibt, und die, in die ihre Funktionen schreiben.
DO $$
DECLARE
  tabelle regclass;
BEGIN
  FOR tabelle IN
    SELECT k.oid
      FROM pg_class k
     WHERE k.relnamespace = 'public'::regnamespace AND k.relkind = 'r'
       AND (has_any_column_privilege('taxtronik_portal', k.oid, 'INSERT, UPDATE')
         OR k.relname IN (
           'client', 'document_folder', 'gwg_beneficial_owner', 'gwg_check', 'gwg_id_document',
           'gwg_onboarding_draft', 'gwg_onboarding_invite', 'gwg_representative',
           'login_link_request', 'magic_link', 'mail_outbox', 'n8n_outbox', 'notification',
           'payroll_employee_data', 'payroll_guest_session', 'payroll_revision',
           'poa_signing_code', 'portal_session', 'power_of_attorney', 'storage_orphan',
           'vdb_record'))
  LOOP
    EXECUTE format(
      'CREATE TRIGGER _portalzeile_groesse BEFORE INSERT OR UPDATE ON %s FOR EACH ROW '
      || 'WHEN (SESSION_USER = ''taxtronik_portal'') EXECUTE FUNCTION app.guard_portalzeile_groesse()',
      tabelle);
  END LOOP;
END $$;

COMMIT;
