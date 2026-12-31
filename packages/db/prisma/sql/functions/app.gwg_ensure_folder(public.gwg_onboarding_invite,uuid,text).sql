CREATE OR REPLACE FUNCTION app.gwg_ensure_folder(p_invite public.gwg_onboarding_invite, p_parent_id uuid, p_name text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET row_security TO 'off'
AS $function$
DECLARE
  v_name TEXT := btrim(left(btrim(regexp_replace(p_name,
    '[\u0001-\u0020\u007f-\u00a0/\\\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000\ufeff]+',
    ' ', 'g')), 180));
  v_ordner UUID;
BEGIN
  IF v_name = '' THEN v_name := 'Unbenannte Person'; END IF;
  INSERT INTO public.document_folder (tenant_id, client_id, parent_id, name, created_by_staff)
  VALUES (p_invite.tenant_id, p_invite.client_id, p_parent_id, v_name, p_invite.created_by_staff)
  ON CONFLICT DO NOTHING;
  SELECT ordner.id INTO v_ordner
    FROM public.document_folder ordner
   WHERE ordner.tenant_id = p_invite.tenant_id
     AND ordner.client_id = p_invite.client_id
     AND ordner.parent_id IS NOT DISTINCT FROM p_parent_id
     AND lower(ordner.name) = lower(v_name);
  IF v_ordner IS NULL THEN RAISE EXCEPTION 'GWG_DOCUMENT_FOLDER_CREATE_FAILED'; END IF;
  RETURN v_ordner;
END;
$function$;
