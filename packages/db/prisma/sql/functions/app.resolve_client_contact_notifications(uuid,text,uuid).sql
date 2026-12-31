CREATE OR REPLACE FUNCTION app.resolve_client_contact_notifications(p_tenant_id uuid, p_resource_type text, p_resource_id uuid)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  contact_client_id UUID;
  resolved_count INTEGER;
BEGIN
  IF app.current_actor_type() IS DISTINCT FROM 'CLIENT_CONTACT'
     OR app.current_tenant_id() IS DISTINCT FROM p_tenant_id THEN
    RAISE EXCEPTION 'Nur ein tenantgebundener Portal-Kontakt darf diese Notification-Auflösung ausführen'
      USING ERRCODE = 'insufficient_privilege';
  END IF;

  -- Ein Kontakt erledigt nur den Hinweis zu einer zurückgezogenen Terminanfrage seines
  -- Mandanten. Offene Anfragen, Fristen-, Bescheid- und Rechnungswarnungen gehören der Kanzlei.
  IF p_resource_type IS DISTINCT FROM 'appointment_request' THEN
    RAISE EXCEPTION 'Nicht freigegebene Notification-Auflösung (%)', p_resource_type
      USING ERRCODE = 'insufficient_privilege';
  END IF;

  SELECT contact."client_id" INTO contact_client_id
    FROM public."client_contact" contact
   WHERE contact."id" = app.current_actor_id()
     AND contact."tenant_id" = p_tenant_id
     AND contact."active" = TRUE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Aktiver Portal-Kontakt nicht gefunden'
      USING ERRCODE = 'insufficient_privilege';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public."appointment_request" request
     WHERE request."id" = p_resource_id
       AND request."tenant_id" = p_tenant_id
       AND request."client_id" = contact_client_id
       AND request."status" = 'CANCELLED'
  ) THEN
    RAISE EXCEPTION 'Keine zurückgezogene Terminanfrage des Portal-Mandanten'
      USING ERRCODE = 'insufficient_privilege';
  END IF;

  UPDATE public."notification"
     SET "read_at" = now()
   WHERE "tenant_id" = p_tenant_id
     AND "client_id" = contact_client_id
     AND "resource_type" = p_resource_type
     AND "resource_id" = p_resource_id::text
     AND "read_at" IS NULL;
  GET DIAGNOSTICS resolved_count = ROW_COUNT;
  RETURN resolved_count;
END;
$function$;
