CREATE OR REPLACE FUNCTION app.portal_lock_notice(p_interaction_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET row_security TO 'off'
AS $function$
DECLARE
  v_document_id UUID;
BEGIN
  SELECT bescheid.document_id INTO v_document_id
    FROM public.client_interaction anfrage
    JOIN public.tax_notice bescheid
      ON bescheid.id = anfrage.source_id
     AND bescheid.tenant_id = anfrage.tenant_id
     AND bescheid.client_id = anfrage.client_id
   WHERE anfrage.id = p_interaction_id
     AND anfrage.kind = 'NOTICE'
     AND anfrage.contact_id = app.current_actor_id()
     AND anfrage.client_id = app.portal_eigener_mandant()
     FOR SHARE OF bescheid;
  PERFORM 1 FROM public.document dokument WHERE dokument.id = v_document_id FOR SHARE;
END;
$function$;
