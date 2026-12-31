CREATE OR REPLACE FUNCTION app.ensure_gwg_natural_person_anchor()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET row_security TO 'off'
AS $function$
DECLARE
  target_client UUID;
BEGIN
  IF TG_TABLE_NAME = 'client' THEN
    target_client := NEW.id;
  ELSE
    target_client := NEW.client_id;
  END IF;
  INSERT INTO public.gwg_person_anchor (tenant_id, client_id, natural_client_id)
  SELECT c.tenant_id, c.id, c.id
    FROM public.client c
   WHERE c.id = target_client
     AND c.tenant_id = NEW.tenant_id
     AND c.kind = 'NATPERS'
     AND c.anonymized_at IS NULL
     AND EXISTS (
       SELECT 1 FROM public.gwg_check g WHERE g.client_id = c.id AND g.destroyed_at IS NULL
     )
  ON CONFLICT (natural_client_id) DO NOTHING;
  RETURN NEW;
END;
$function$;
