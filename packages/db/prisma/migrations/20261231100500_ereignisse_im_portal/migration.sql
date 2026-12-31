-- ACCESS-TENANT-RLS-001: Ereignisse für n8n aus dem Portal.
--
-- Das Portal schrieb seine Ereignisse als SYSTEM und las dafür Verbindung, Routen und
-- hinterlegte Geheimnisse der Kanzlei. Jetzt legt es nur das Ereignis an; welche Endpunkte es
-- erhalten, plant der Worker. Nur aus dem eigenen Vorgang: Die Datenbank liest ihn selbst und
-- baut die Nutzdaten. Der Schlüssel erlaubt je Antwort und Abgabe genau ein Ereignis. NULL
-- heißt: kein passender Vorgang oder schon gemeldet. Einen Upload meldet der Worker, sobald die
-- Datei geprüft ist.
BEGIN;

CREATE FUNCTION app.portal_event_request_answered(p_request_id uuid)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'pg_temp'
SET row_security TO 'off'
AS $function$
DECLARE
  v_client_id UUID := app.portal_eigener_mandant();
  v_id UUID;
BEGIN
  INSERT INTO public.n8n_outbox (tenant_id, event, payload, dedupe_key, updated_at)
  SELECT anforderung.tenant_id,
         'request.responded',
         jsonb_build_object(
           'tenantId', anforderung.tenant_id,
           'requestId', anforderung.id,
           'by', 'CLIENT_CONTACT'),
         'request.responded:' || antwort.id::text,
         CURRENT_TIMESTAMP
    FROM public.request anforderung
   CROSS JOIN LATERAL (
     SELECT letzte.id
       FROM public.request_response letzte
      WHERE letzte.request_id = anforderung.id
        AND letzte.author_type = 'CLIENT_CONTACT'
        AND letzte.author_id = app.current_actor_id()
      ORDER BY letzte.created_at DESC, letzte.id
      LIMIT 1) antwort
   WHERE anforderung.id = p_request_id
     AND anforderung.tenant_id = app.current_tenant_id()
     AND anforderung.client_id = v_client_id
  ON CONFLICT (tenant_id, dedupe_key) DO NOTHING
  RETURNING id INTO v_id;
  RETURN v_id;
END;
$function$;

-- Eine Abgabe meldet jede verknüpfte Anforderung einzeln, ohne Anforderung einmal ohne Nummer.
CREATE FUNCTION app.portal_event_form_submitted(p_submission_id uuid, p_request_id uuid)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'pg_temp'
SET row_security TO 'off'
AS $function$
DECLARE
  v_client_id UUID := app.portal_eigener_mandant();
  v_id UUID;
BEGIN
  INSERT INTO public.n8n_outbox (tenant_id, event, payload, dedupe_key, updated_at)
  SELECT abgabe.tenant_id,
         'request.responded',
         jsonb_build_object(
           'tenantId', abgabe.tenant_id,
           'formSubmissionId', abgabe.id,
           'clientId', abgabe.client_id,
           'requestId', p_request_id),
         'request.responded:' || abgabe.id::text || ':' || COALESCE(p_request_id::text, '-')
           || ':' || floor(extract(epoch FROM abgabe.submitted_at) * 1000)::text,
         CURRENT_TIMESTAMP
    FROM public.form_submission abgabe
   WHERE abgabe.id = p_submission_id
     AND abgabe.tenant_id = app.current_tenant_id()
     AND abgabe.client_id = v_client_id
     AND abgabe.submitted_at IS NOT NULL
     AND abgabe.submitted_by_contact = app.current_actor_id()
     AND (p_request_id IS NULL OR EXISTS (
       SELECT 1 FROM public.request anforderung
        WHERE anforderung.id = p_request_id
          AND anforderung.tenant_id = abgabe.tenant_id
          AND anforderung.client_id = abgabe.client_id
          AND (anforderung.id = abgabe.request_id OR anforderung.form_submission_id = abgabe.id)))
  ON CONFLICT (tenant_id, dedupe_key) DO NOTHING
  RETURNING id INTO v_id;
  RETURN v_id;
END;
$function$;

REVOKE ALL ON FUNCTION
  app.portal_event_request_answered(uuid),
  app.portal_event_form_submitted(uuid, uuid)
FROM PUBLIC;
GRANT EXECUTE ON FUNCTION
  app.portal_event_request_answered(uuid),
  app.portal_event_form_submitted(uuid, uuid)
TO taxtronik_app, taxtronik_owner, taxtronik_portal;

COMMIT;
