CREATE OR REPLACE FUNCTION app.clear_guard_markers()
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
BEGIN
  PERFORM set_config(merker, '', TRUE)
     FROM unnest(ARRAY[
       'app.gwg_destroy_check_id', 'app.gwg_destroy_document_id', 'app.gwg_discard_document_id',
       'app.gwg_invite_revision_cutover_id',
       'app.portal_inbox_reject_document_id', 'app.tax_deadline_notification_purge',
       'app.tax_notice_deadline_reassessment_id']) merker;
END;
$function$;
