-- ACCESS-TENANT-RLS-001: Was das Portal in Listen der Kanzlei legt, bleibt klein.
--
-- 1 MiB je Zeile (20261231370000) reichte für eine einzelne, nicht für viele: 400 Terminwünsche
-- dieser Größe beendeten den Kanzleiprozess bei jedem Aufruf von Kalender oder Akte. Die Grenze
-- steht jetzt je Tabelle am Trigger, abgeleitet aus der größten Eingabe der Oberfläche. Gezählt
-- sind drei Byte je Zeichen; ein Anführungszeichen zählt im Text der Zeile zwei, in JSON vier.
--
--   32 KiB   Tabellen mit einzelnen Texten. Der längste ist eine Nachricht im Postfach
--            (10.000 Zeichen), dann der BWA-Plan (5.120), die Antwort auf eine Anforderung (5.000)
--            und der Terminwunsch (2.200 und drei Termine).
--   128 KiB  Stammdatenanträge: 50 Steuerverbindungen mit je 330 Zeichen Text, rund 80 KB.
--   1 MiB    alle übrigen, wie bisher. Ein Vorgang des Assistenten hat bis zu 15 Antworten zu
--            12.000 Zeichen, ein Formular 400.000 Byte und seinen Vorlagenstand, eine
--            Einwilligung den Hinweistext und bis zu 150 Optionen.
--
-- Eine Planung hat sieben Achsen, je eine Zeile. Ohne die Liste legte ein Kontakt beliebig viele an.
--
-- Rücknahme: Funktion aus 20261231370000 und Policy aus dem vorigen Stand wiederherstellen; das
-- Argument der Trigger bleibt dann ohne Wirkung.
--
-- Kanonische Quellen (docs/development/kanonische-sql-quellen.md):
--   geändert: functions/app.guard_portalzeile_groesse().sql
--   geändert: policies/bwa_plan_line.bwa_plan_line_contact_insert.sql
--   geändert: triggers/<Tabelle>._portalzeile_groesse.sql der unten genannten Tabellen
BEGIN;

CREATE OR REPLACE FUNCTION app.guard_portalzeile_groesse()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
BEGIN
  IF octet_length(NEW::text) > COALESCE(TG_ARGV[0]::integer, 1048576) THEN
    RAISE EXCEPTION 'Die Angaben sind zu umfangreich (%)', TG_TABLE_NAME
      USING ERRCODE = 'program_limit_exceeded';
  END IF;
  RETURN NEW;
END;
$function$;

DO $$
DECLARE
  tabelle text;
BEGIN
  FOREACH tabelle IN ARRAY ARRAY[
    'appointment_request', 'bwa_plan', 'bwa_plan_line', 'client_master_change_request', 'document',
    'document_version', 'fibu_document_reference', 'notification', 'payroll_attachment',
    'portal_inbox_attachment', 'portal_inbox_message', 'portal_inbox_thread', 'request_response',
    'tcms_document_reference']
  LOOP
    EXECUTE format(
      'CREATE OR REPLACE TRIGGER _portalzeile_groesse BEFORE INSERT OR UPDATE ON public.%I '
      || 'FOR EACH ROW WHEN (SESSION_USER = ''taxtronik_portal'') '
      || 'EXECUTE FUNCTION app.guard_portalzeile_groesse(%s)',
      tabelle, CASE tabelle WHEN 'client_master_change_request' THEN 131072 ELSE 32768 END);
  END LOOP;
END $$;

ALTER POLICY bwa_plan_line_contact_insert ON public.bwa_plan_line
  WITH CHECK (
    (SELECT app.current_actor_type()) = 'CLIENT_CONTACT'
    AND axis IN ('REVENUE', 'OTHER_INCOME', 'PERSONNEL', 'MATERIAL', 'DEPRECIATION',
                 'OTHER_COSTS', 'TAXES')
    AND EXISTS (SELECT 1 FROM public.bwa_plan parent
                 WHERE parent.id = bwa_plan_line.plan_id
                   AND parent.created_by_type = 'CLIENT_CONTACT')
  );

COMMIT;
