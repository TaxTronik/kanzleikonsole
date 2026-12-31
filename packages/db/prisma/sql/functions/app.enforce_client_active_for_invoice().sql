CREATE OR REPLACE FUNCTION app.enforce_client_active_for_invoice()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
BEGIN
    PERFORM app.lock_referenced_client(NEW.tenant_id, NEW.client_id, TG_TABLE_NAME);

    IF NOT EXISTS (
        SELECT 1 FROM public.client c
        WHERE c.id = NEW.client_id AND c.allow_active = TRUE
    ) THEN
        RAISE EXCEPTION 'Mandant % ist nicht aktiv (GwG-Schranke). Rechnungsanlage abgewiesen.',
            NEW.client_id
            USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
END;
$function$;
