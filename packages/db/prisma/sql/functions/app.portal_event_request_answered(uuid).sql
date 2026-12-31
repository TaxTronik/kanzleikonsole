CREATE OR REPLACE FUNCTION app.portal_event_request_answered(p_request_id uuid)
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
