-- Fachkatalog: FIBU-AKTEUR-001 (Entwurf); fibu: FIBU-AUDITOR-ACCESS-001.
--
-- Kontoart in staff_user (F5, ADR 0016 Nr. 2): Person der Kanzlei (STAFF) oder
-- Prüferkonto (FIBU_AUDITOR). Die Konsole hält Anmeldung und Prüferkonten, fibu
-- die Prüferfreigaben; deshalb übernimmt diese Migration aus 76ca3380
-- (20261218100000_fibu_auditor_access) nur den allgemeinen Teil: Typ, Spalte und
-- die Schranken an staff_user, staff_role und staff_permission. Die Tabellen
-- fibu_auditor_* und der Prüferkontext der Datenbank entfallen.
--
-- - Die Kontoart ist unveränderlich: Ein Konto der Kanzlei wird nie
--   Prüferkonto und umgekehrt (auch nicht für den Owner).
-- - Ein Prüferkonto erhält nie Rollen oder Einzelrechte. Damit bleibt es
--   ohne Rolle, die staffAuth() oder eine Policy als Kanzleiperson werten
--   könnte; die Anwendung weist Prüferkonten zusätzlich in staffAuth() ab.

CREATE TYPE public."staff_account_kind" AS ENUM ('STAFF', 'FIBU_AUDITOR');

ALTER TABLE public."staff_user"
  ADD COLUMN "account_kind" public."staff_account_kind" NOT NULL DEFAULT 'STAFF';

CREATE OR REPLACE FUNCTION app.staff_account_kind_immutable()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'public'
AS $function$
BEGIN
  IF NEW.account_kind IS DISTINCT FROM OLD.account_kind THEN
    RAISE EXCEPTION 'staff account kind is immutable' USING ERRCODE = '55000';
  END IF;
  RETURN NEW;
END;
$function$;

-- SECURITY DEFINER ohne RLS: Die Prüfung muss das Konto auch dann sehen, wenn
-- die schreibende Rolle es unter RLS nicht sähe (fail closed).
CREATE OR REPLACE FUNCTION app.staff_reject_auditor_rights()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
 SET row_security TO 'off'
AS $function$
BEGIN
  PERFORM 1 FROM public.staff_user s
   WHERE s.id = NEW.staff_user_id AND s.account_kind = 'FIBU_AUDITOR';
  IF FOUND THEN
    RAISE EXCEPTION 'auditor accounts hold no roles or permissions' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$function$;

REVOKE ALL ON FUNCTION app.staff_account_kind_immutable() FROM PUBLIC;
REVOKE ALL ON FUNCTION app.staff_reject_auditor_rights() FROM PUBLIC;

CREATE TRIGGER staff_user_account_kind_immutable
  BEFORE UPDATE OF account_kind ON public.staff_user
  FOR EACH ROW EXECUTE FUNCTION app.staff_account_kind_immutable();

CREATE TRIGGER staff_role_no_fibu_auditor
  BEFORE INSERT OR UPDATE OF staff_user_id ON public.staff_role
  FOR EACH ROW EXECUTE FUNCTION app.staff_reject_auditor_rights();

CREATE TRIGGER staff_permission_no_fibu_auditor
  BEFORE INSERT OR UPDATE OF staff_user_id ON public.staff_permission
  FOR EACH ROW EXECUTE FUNCTION app.staff_reject_auditor_rights();
