CREATE OR REPLACE FUNCTION app.staff_guard_auditor_account()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  konto public.staff_user%ROWTYPE;
  akteur_typ TEXT := NULLIF(app.current_actor_type(), '');
  akteur UUID := app.current_actor_id();
BEGIN
  IF TG_OP = 'INSERT' THEN
    konto := NEW;
  ELSE
    konto := OLD;
  END IF;

  IF konto.account_kind IS DISTINCT FROM 'FIBU_AUDITOR' OR akteur_typ IS NULL
     OR akteur_typ = 'SYSTEM' THEN
    IF TG_OP = 'DELETE' THEN
      RETURN OLD;
    END IF;
    RETURN NEW;
  END IF;

  IF TG_OP = 'UPDATE' AND akteur_typ = 'STAFF' AND akteur = OLD.id
     AND NEW.active IS NOT DISTINCT FROM OLD.active
     AND NEW.email IS NOT DISTINCT FROM OLD.email
     AND NEW.full_name IS NOT DISTINCT FROM OLD.full_name
     AND NEW.tenant_id IS NOT DISTINCT FROM OLD.tenant_id THEN
    RETURN NEW;
  END IF;

  IF akteur_typ = 'STAFF' AND akteur IS NOT NULL
     AND app.expansion_staff_permission(konto.tenant_id, akteur, 'FIBU_AUDITOR_MANAGE') THEN
    IF TG_OP = 'DELETE' THEN
      RETURN OLD;
    END IF;
    RETURN NEW;
  END IF;

  RAISE EXCEPTION 'auditor accounts require FIBU_AUDITOR_MANAGE'
    USING ERRCODE = '42501', DETAIL = 'staff_user_auditor_account_guard';
END;
$function$;
