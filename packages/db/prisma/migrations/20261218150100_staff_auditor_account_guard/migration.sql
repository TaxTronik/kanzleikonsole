-- Fachkatalog: FIBU-AKTEUR-001 (Entwurf).
--
-- Prüferkonten (staff_user.account_kind = FIBU_AUDITOR) anlegen, ändern und
-- löschen nur mit dem Einzelrecht FIBU_AUDITOR_MANAGE (E18, K-R17; Migration
-- 20261218150000). Die Anwendung prüft das Recht in jeder Aktion selbst; der
-- Trigger ist die zweite Schranke, falls ein Weg die Prüfung auslässt.
--
-- - Staff-Akteur: nur mit dem Recht, ADMIN und PARTNER implizit
--   (app.expansion_staff_permission: aktiver Akteur, Tenant des Kontexts).
--   Ein Prüferkonto hat weder Rollen noch Rechte und ändert deshalb kein
--   anderes Prüferkonto.
-- - Die eigene Zeile darf ein Konto ohne das Recht ändern (Anmeldung,
--   Backup-Codes, Einrichtung des zweiten Faktors), aber nicht Status, Name,
--   Adresse oder Tenant.
-- - Ohne Akteurskontext (Owner-Verbindung: Anmeldung, Sperrzähler, CLI,
--   Seeds) und für den Systemakteur gelten nur die übrigen Schranken, wie bei
--   staff_role_recovery_floor.
-- - Jeder andere Akteur (etwa ein Portal-Kontakt) wird abgewiesen.
-- - Konten der Kanzlei (STAFF) berührt der Trigger nicht.
--
-- SECURITY DEFINER: app.expansion_staff_permission ist nur für taxtronik_app
-- freigegeben; der Owner-Client mit Staff-Kontext muss dieselbe Prüfung
-- erreichen. Regelname in DETAIL (adapter-pg liefert CONSTRAINT nicht).

BEGIN;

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

REVOKE ALL ON FUNCTION app.staff_guard_auditor_account() FROM PUBLIC;

CREATE TRIGGER staff_user_auditor_account_guard
  BEFORE INSERT OR UPDATE OR DELETE ON public.staff_user
  FOR EACH ROW EXECUTE FUNCTION app.staff_guard_auditor_account();

COMMIT;
