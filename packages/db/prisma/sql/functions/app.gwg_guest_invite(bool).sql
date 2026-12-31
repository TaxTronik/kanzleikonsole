CREATE OR REPLACE FUNCTION app.gwg_guest_invite(p_check_binding boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET row_security TO 'off'
AS $function$
DECLARE
  v_einladung public.gwg_onboarding_invite;
BEGIN
  IF COALESCE(p_check_binding, TRUE) THEN
    v_einladung := app.gwg_guest_locked_invite();
  ELSE
    v_einladung := app.gwg_guest_open_invite();
  END IF;
  IF v_einladung.id IS NULL THEN RETURN NULL; END IF;
  RETURN jsonb_build_object(
    'inviteId', v_einladung.id,
    'tenantId', v_einladung.tenant_id,
    'clientId', v_einladung.client_id,
    'clientKind', (SELECT mandant.kind FROM public.client mandant
                    WHERE mandant.id = v_einladung.client_id),
    'documentIds', (SELECT COALESCE(jsonb_agg(DISTINCT datei.document_id), '[]'::jsonb)
                      FROM app.gwg_guest_document_ids(v_einladung) datei WHERE datei.geprueft),
    'pendingDocumentIds', (SELECT COALESCE(jsonb_agg(datei.document_id), '[]'::jsonb)
                      FROM app.gwg_guest_document_ids(v_einladung) datei
                     WHERE NOT datei.geprueft));
END;
$function$;
