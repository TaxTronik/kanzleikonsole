CREATE OR REPLACE FUNCTION app.staff_step_up_grant_consume_once()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
BEGIN
  IF OLD."consumed_at" IS NOT NULL THEN
    RAISE EXCEPTION 'step-up grant already consumed' USING ERRCODE = '55000';
  END IF;
  IF NEW."consumed_at" IS NULL
     OR NEW."id" IS DISTINCT FROM OLD."id"
     OR NEW."tenant_id" IS DISTINCT FROM OLD."tenant_id"
     OR NEW."staff_user_id" IS DISTINCT FROM OLD."staff_user_id"
     OR NEW."action" IS DISTINCT FROM OLD."action"
     OR NEW."session_ref" IS DISTINCT FROM OLD."session_ref"
     OR NEW."method" IS DISTINCT FROM OLD."method"
     OR NEW."confirmed_at" IS DISTINCT FROM OLD."confirmed_at"
     OR NEW."expires_at" IS DISTINCT FROM OLD."expires_at" THEN
    RAISE EXCEPTION 'step-up grant may only be consumed' USING ERRCODE = '55000';
  END IF;
  IF OLD."expires_at" <= clock_timestamp() THEN
    RAISE EXCEPTION 'step-up grant expired' USING ERRCODE = '55000';
  END IF;
  NEW."consumed_at" := clock_timestamp();
  RETURN NEW;
END;
$function$;
