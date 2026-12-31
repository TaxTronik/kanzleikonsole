-- ACCESS-TENANT-RLS-001 / ACCESS-CLIENT-MODE-001 / ACCESS-STAFF-PERMISSION-001:
-- Konten, Rollen, Einzelrechte und Einstellungen.
--
-- Alle Zugriffsregeln stützen sich auf diese vier Tabellen. Bisher konnte sie jeder mit
-- dem Kontext der Kanzlei ändern: sich per SQL eine Rolle oder ein Recht geben, ein
-- gesperrtes Konto öffnen oder den Zugriffsmodus umstellen. Jetzt gelten in der Datenbank
-- dieselben Regeln wie in der Benutzerverwaltung (admin/users/actions.ts).
--
-- Rücknahme: packages/db/prisma/rollback/20261229200000_personal_und_kanzlei.sql.
BEGIN;

-- Ob die handelnde Person ADMIN ist. app.client_scope() unterscheidet ADMIN und PARTNER
-- nicht; eine Policy auf staff_role kann die Rolle nicht selbst nachschlagen.
CREATE FUNCTION app.staff_is_admin()
 RETURNS boolean
 LANGUAGE sql
 STABLE PARALLEL SAFE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET row_security TO 'off'
AS $function$
  SELECT EXISTS (
    SELECT 1
      FROM public.staff_user staff
      JOIN public.staff_role role ON role.staff_user_id = staff.id AND role.role = 'ADMIN'
     WHERE app.current_actor_type() = 'STAFF'
       AND staff.id = app.current_actor_id()
       AND staff.tenant_id = app.current_tenant_id()
       AND staff.active
       AND staff.account_kind = 'STAFF'
  )
$function$;
REVOKE ALL ON FUNCTION app.staff_is_admin() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.staff_is_admin() TO taxtronik_app, taxtronik_owner;

-- Rollen und Einzelrechte vergibt die Leitung, nie sich selbst; ADMIN vergibt nur ein ADMIN.
-- Den Entzug von ADMIN und PARTNER begrenzt app.enforce_staff_recovery_role_floor().
DROP POLICY staff_role_isolation ON public.staff_role;
CREATE POLICY staff_role_select ON public.staff_role FOR SELECT
  USING ((SELECT app.client_scope()) IS NOT NULL
    AND EXISTS (SELECT 1 FROM public.staff_user su
      WHERE su.id = staff_role.staff_user_id AND su.tenant_id = (SELECT app.current_tenant_id())));
CREATE POLICY staff_role_insert ON public.staff_role FOR INSERT
  WITH CHECK ((SELECT app.client_scope()) = 'ALL'
    AND (SELECT app.current_actor_type()) = 'STAFF'
    AND staff_user_id <> (SELECT app.current_actor_id())
    AND (role <> 'ADMIN' OR (SELECT app.staff_is_admin()))
    AND EXISTS (SELECT 1 FROM public.staff_user su
      WHERE su.id = staff_role.staff_user_id AND su.tenant_id = (SELECT app.current_tenant_id())));
CREATE POLICY staff_role_update ON public.staff_role FOR UPDATE
  USING ((SELECT app.client_scope()) IS NOT NULL
    AND EXISTS (SELECT 1 FROM public.staff_user su
      WHERE su.id = staff_role.staff_user_id AND su.tenant_id = (SELECT app.current_tenant_id())))
  WITH CHECK ((SELECT app.client_scope()) = 'ALL'
    AND (SELECT app.current_actor_type()) = 'STAFF'
    AND staff_user_id <> (SELECT app.current_actor_id())
    AND (role <> 'ADMIN' OR (SELECT app.staff_is_admin()))
    AND EXISTS (SELECT 1 FROM public.staff_user su
      WHERE su.id = staff_role.staff_user_id AND su.tenant_id = (SELECT app.current_tenant_id())));
CREATE POLICY staff_role_delete ON public.staff_role FOR DELETE
  USING ((SELECT app.client_scope()) = 'ALL'
    AND (SELECT app.current_actor_type()) = 'STAFF'
    AND staff_user_id <> (SELECT app.current_actor_id())
    AND EXISTS (SELECT 1 FROM public.staff_user su
      WHERE su.id = staff_role.staff_user_id AND su.tenant_id = (SELECT app.current_tenant_id())));

DROP POLICY staff_permission_isolation ON public.staff_permission;
CREATE POLICY staff_permission_select ON public.staff_permission FOR SELECT
  USING ((SELECT app.client_scope()) IS NOT NULL
    AND EXISTS (SELECT 1 FROM public.staff_user su
      WHERE su.id = staff_permission.staff_user_id
        AND su.tenant_id = (SELECT app.current_tenant_id())));
CREATE POLICY staff_permission_insert ON public.staff_permission FOR INSERT
  WITH CHECK ((SELECT app.client_scope()) = 'ALL'
    AND (SELECT app.current_actor_type()) = 'STAFF'
    AND staff_user_id <> (SELECT app.current_actor_id())
    AND EXISTS (SELECT 1 FROM public.staff_user su
      WHERE su.id = staff_permission.staff_user_id
        AND su.tenant_id = (SELECT app.current_tenant_id())));
CREATE POLICY staff_permission_update ON public.staff_permission FOR UPDATE
  USING ((SELECT app.client_scope()) IS NOT NULL
    AND EXISTS (SELECT 1 FROM public.staff_user su
      WHERE su.id = staff_permission.staff_user_id
        AND su.tenant_id = (SELECT app.current_tenant_id())))
  WITH CHECK ((SELECT app.client_scope()) = 'ALL'
    AND (SELECT app.current_actor_type()) = 'STAFF'
    AND staff_user_id <> (SELECT app.current_actor_id())
    AND EXISTS (SELECT 1 FROM public.staff_user su
      WHERE su.id = staff_permission.staff_user_id
        AND su.tenant_id = (SELECT app.current_tenant_id())));
CREATE POLICY staff_permission_delete ON public.staff_permission FOR DELETE
  USING ((SELECT app.client_scope()) = 'ALL'
    AND (SELECT app.current_actor_type()) = 'STAFF'
    AND staff_user_id <> (SELECT app.current_actor_id())
    AND EXISTS (SELECT 1 FROM public.staff_user su
      WHERE su.id = staff_permission.staff_user_id
        AND su.tenant_id = (SELECT app.current_tenant_id())));

-- Das Personal sieht alle Konten der Kanzlei, ein Prüferkonto nur sich selbst. Schreiben:
-- die eigene aktive Zeile, die Leitung alle, FIBU_AUDITOR_MANAGE die Prüferkonten. Welche
-- Spalten dabei offen sind, entscheidet app.staff_guard_account_columns(). Gelöscht wird nie.
DROP POLICY staff_user_isolation ON public.staff_user;
CREATE POLICY staff_user_select ON public.staff_user FOR SELECT
  USING (((SELECT app.client_scope()) IS NOT NULL
      OR ((SELECT app.current_actor_type()) = 'STAFF'
        AND id = (SELECT app.current_actor_id()) AND active))
    AND tenant_id = (SELECT app.current_tenant_id()));
CREATE POLICY staff_user_insert ON public.staff_user FOR INSERT
  WITH CHECK ((SELECT app.current_actor_type()) = 'STAFF'
    AND ((SELECT app.client_scope()) = 'ALL'
      OR (account_kind = 'FIBU_AUDITOR'
        AND (SELECT app.staff_has_permission('FIBU_AUDITOR_MANAGE'))))
    AND tenant_id = (SELECT app.current_tenant_id()));
CREATE POLICY staff_user_update ON public.staff_user FOR UPDATE
  USING (((SELECT app.client_scope()) IS NOT NULL
      OR ((SELECT app.current_actor_type()) = 'STAFF'
        AND id = (SELECT app.current_actor_id()) AND active))
    AND tenant_id = (SELECT app.current_tenant_id()))
  WITH CHECK ((SELECT app.current_actor_type()) = 'STAFF'
    AND ((SELECT app.client_scope()) = 'ALL'
      OR (id = (SELECT app.current_actor_id()) AND active)
      OR (account_kind = 'FIBU_AUDITOR'
        AND (SELECT app.staff_has_permission('FIBU_AUDITOR_MANAGE'))))
    AND tenant_id = (SELECT app.current_tenant_id()));

-- Eine Policy sieht beim Ändern nur die neue Zeile. Was jemand an welchem Konto ändern
-- darf, hängt von der alten ab:
--   eigenes Konto ohne Leitung      Kennwort, zweiter Faktor, Anzeige und Hinweise
--   fremdes Konto                   nur die Leitung, Prüferkonten siehe staff_guard_auditor_account
--   Konto eines ADMIN               nur ein ADMIN, dessen Zugangsdaten niemand
--   Zugangsdaten eines PARTNER      nur ein ADMIN
-- Ohne Akteur (Anmeldung, Administrations-CLI, Worker) schreibt der Eigentümer.
CREATE FUNCTION app.staff_guard_account_columns()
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
REVOKE ALL ON FUNCTION app.staff_guard_account_columns() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.staff_guard_account_columns() TO taxtronik_app, taxtronik_owner;

CREATE TRIGGER staff_user_column_guard
  BEFORE UPDATE ON public.staff_user
  FOR EACH ROW EXECUTE FUNCTION app.staff_guard_account_columns();

-- Einstellungen liest das Personal, ein Prüferkonto nur, welche Module laufen. Schreiben
-- darf die Leitung und der Systemprozess, jede Person dazu den eigenen Abrufzeitpunkt der
-- Steuernachrichten. Das Portal liest über app.portal_settings().
DROP POLICY tenant_setting_isolation ON public.tenant_setting;
CREATE POLICY tenant_setting_select ON public.tenant_setting FOR SELECT
  USING (((SELECT app.client_scope()) IS NOT NULL
      OR (key = 'modules' AND (SELECT app.current_actor_type()) = 'STAFF'
        AND EXISTS (SELECT 1 FROM public.staff_user su
          WHERE su.id = (SELECT app.current_actor_id()) AND su.active)))
    AND tenant_id = (SELECT app.current_tenant_id()));
CREATE POLICY tenant_setting_insert ON public.tenant_setting FOR INSERT
  WITH CHECK (((SELECT app.client_scope()) = 'ALL'
      OR ((SELECT app.client_scope()) IS NOT NULL
        AND key = 'tax-news.last-fetch-at.' || (SELECT app.current_actor_id())))
    AND tenant_id = (SELECT app.current_tenant_id()));
CREATE POLICY tenant_setting_update ON public.tenant_setting FOR UPDATE
  USING ((SELECT app.client_scope()) IS NOT NULL
    AND tenant_id = (SELECT app.current_tenant_id()))
  WITH CHECK (((SELECT app.client_scope()) = 'ALL'
      OR ((SELECT app.client_scope()) IS NOT NULL
        AND key = 'tax-news.last-fetch-at.' || (SELECT app.current_actor_id())))
    AND tenant_id = (SELECT app.current_tenant_id()));
CREATE POLICY tenant_setting_delete ON public.tenant_setting FOR DELETE
  USING ((SELECT app.client_scope()) = 'ALL'
    AND tenant_id = (SELECT app.current_tenant_id()));

-- Ohne dies machte eine Person aus der Einstellung „access“ ihren eigenen Abrufzeitpunkt
-- und höbe damit den Zugriffsmodus auf: WITH CHECK sieht nur die neue Zeile.
CREATE FUNCTION app.guard_tenant_setting_key()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
BEGIN
  RAISE EXCEPTION 'Eine Einstellung behält Kanzlei und Schlüssel.'
    USING ERRCODE = '42501', DETAIL = 'tenant_setting_key_guard';
END;
$function$;
REVOKE ALL ON FUNCTION app.guard_tenant_setting_key() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.guard_tenant_setting_key() TO taxtronik_app, taxtronik_owner;

CREATE TRIGGER tenant_setting_key_guard
  BEFORE UPDATE ON public.tenant_setting
  FOR EACH ROW
  WHEN (OLD.key IS DISTINCT FROM NEW.key OR OLD.tenant_id IS DISTINCT FROM NEW.tenant_id)
  EXECUTE FUNCTION app.guard_tenant_setting_key();

COMMIT;
