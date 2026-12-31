CREATE OR REPLACE FUNCTION app.guard_client_contact_self_update()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  gesperrt text[];
BEGIN
  -- Funktionen mit Eigentümerrecht (Profilwechsel) prüfen selbst und ändern last_login_at.
  IF app.current_actor_type() IS DISTINCT FROM 'CLIENT_CONTACT'
     OR NOT row_security_active('public.client_contact'::regclass) THEN
    RETURN NEW;
  END IF;
  gesperrt := app.festschreibung_abweichungen(to_jsonb(OLD), to_jsonb(NEW), ARRAY[
    'notifications_enabled', 'accessible_display', 'accessible_display_font_size',
    'accessible_display_spacing', 'accessible_display_contrast',
    'accessible_display_reduce_motion', 'updated_at'
  ]);
  IF cardinality(gesperrt) > 0 THEN
    RAISE EXCEPTION 'Kontakte ändern im eigenen Profil nur Benachrichtigungen und Darstellung (gesperrt: %)',
      array_to_string(gesperrt, ', ')
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END;
$function$;
