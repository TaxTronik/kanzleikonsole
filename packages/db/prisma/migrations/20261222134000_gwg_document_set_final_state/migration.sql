-- GWG-IDENTIFICATION-EVIDENCE-001 / GWG-RETENTION-DESTRUCTION-001
-- Der Satzwächter läuft am Ende der Transaktion, verglich aber je Änderung den damaligen
-- Zwischenstand einer Datei mit dem Endstand der anderen. Änderte eine Transaktion einen
-- Ausweis aus Vorder- und Rückseite in zwei Schritten, wurde sie abgewiesen, obwohl der Satz
-- am Ende einheitlich war. Schon das Löschen einer Person ist ein solcher Schritt (ON DELETE
-- SET NULL). Betroffen waren die Vernichtung fälliger Prüfungen und jede weitere
-- Selbstauskunft mit den vorbelegten Ausweisdateien.
-- Geprüft wird jetzt der Endstand des ganzen Satzes. Ein am Ende uneinheitlicher Satz wird
-- weiter abgewiesen.
--
-- Aufwand beim Deploy: ersetzt eine Funktion, liest keine Zeilen.
BEGIN;

CREATE OR REPLACE FUNCTION app.enforce_gwg_document_set_consistency()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'public', 'app', 'pg_temp'
AS $function$
BEGIN
  -- Deferred Trigger müssen den finalen Zeilenzustand erneut lesen: NEW ist der Stand des
  -- auslösenden UPDATE, dieselbe Transaktion kann die Zeile danach noch geändert haben.
  IF (
    SELECT COUNT(*)
      FROM (
        SELECT DISTINCT
               entry."gwg_check_id",
               entry."type",
               entry."owner_name",
               entry."natural_client_subject_id",
               entry."beneficial_owner_subject_id",
               entry."representative_subject_id",
               entry."number",
               entry."issued_by",
               entry."issue_date",
               entry."expiry_date",
               entry."verified_at",
               entry."identity_assignment_confirmed_at",
               entry."identity_assignment_confirmed_by"
          FROM public."gwg_id_document" entry
         WHERE entry."document_set_id" = NEW."document_set_id"
      ) AS variants
  ) > 1 THEN
    RAISE EXCEPTION 'Ein GwG-Dokumentset muss Check, Typ, Person und alle Ausweisdaten einheitlich abbilden.'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NULL;
END;
$function$;

COMMIT;
