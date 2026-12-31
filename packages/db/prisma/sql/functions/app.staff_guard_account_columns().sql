CREATE OR REPLACE FUNCTION app.staff_guard_account_columns()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET row_security TO 'off'
AS $function$
DECLARE
  zugangsdaten CONSTANT text[] := ARRAY[
    'password_hash', 'totp_secret_enc', 'totp_enrolled_at', 'totp_setup_started_at',
    'totp_backup_codes', 'hardware_only_enabled_at'];
  eigene CONSTANT text[] := zugangsdaten || ARRAY[
    'failed_login_count', 'locked_until', 'last_login_at', 'auth_revision', 'updated_at',
    'dashboard_layout', 'tax_news_notify', 'reminder_notify_mode', 'accessible_display',
    'accessible_display_font_size', 'accessible_display_spacing',
    'accessible_display_contrast', 'accessible_display_reduce_motion'];
  geaendert text[];
  leitung boolean;
  rollen text[];
BEGIN
  IF app.current_actor_type() IS DISTINCT FROM 'STAFF' THEN
    RETURN NEW;
  END IF;

  leitung := COALESCE(app.client_scope() = 'ALL', false);
  IF OLD.id = app.current_actor_id() THEN
    geaendert := app.festschreibung_abweichungen(to_jsonb(OLD), to_jsonb(NEW), eigene);
    IF leitung OR geaendert = '{}' THEN
      RETURN NEW;
    END IF;
    RAISE EXCEPTION 'Am eigenen Konto nicht änderbar: %', array_to_string(geaendert, ', ')
      USING ERRCODE = '42501', DETAIL = 'staff_user_column_guard';
  END IF;

  IF OLD.account_kind = 'FIBU_AUDITOR' THEN
    RETURN NEW;
  END IF;
  IF NOT leitung THEN
    RAISE EXCEPTION 'Fremde Konten ändert nur die Leitung.'
      USING ERRCODE = '42501', DETAIL = 'staff_user_column_guard';
  END IF;

  SELECT COALESCE(array_agg(role.role::text), '{}') INTO rollen
    FROM public.staff_role role WHERE role.staff_user_id = OLD.id;
  IF 'ADMIN' = ANY (rollen) AND NOT app.staff_is_admin() THEN
    RAISE EXCEPTION 'ADMIN-Konten ändert nur ein ADMIN.'
      USING ERRCODE = '42501', DETAIL = 'staff_user_column_guard';
  END IF;
  IF rollen && ARRAY['ADMIN', 'PARTNER']
     AND ('ADMIN' = ANY (rollen) OR NOT app.staff_is_admin())
     AND app.festschreibung_abweichungen(to_jsonb(OLD), to_jsonb(NEW), '{}') && zugangsdaten THEN
    RAISE EXCEPTION 'Zugangsdaten der Leitung setzt nur ein ADMIN zurück, die eines ADMIN nur die Administrations-CLI.'
      USING ERRCODE = '42501', DETAIL = 'staff_user_column_guard';
  END IF;
  RETURN NEW;
END;
$function$;
