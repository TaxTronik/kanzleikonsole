-- ACCESS-TENANT-RLS-001: Der Portalprozess kann nie Personal oder System sein.
--
-- Alle Policies, Trigger und Funktionen fragen die Akteurart über diese eine Funktion ab.
-- Für eine Anmeldung als taxtronik_portal gilt CLIENT_CONTACT nur mit gültiger Sitzung
-- (20261231100050); sonst ist es PORTAL_GAST, gleich was der Prozess nennt. session_user kann
-- die Verbindung nur als Superuser ändern.
--
-- PORTAL_GAST steht für jemanden ohne Sitzung (Anmeldung, Einladungslink, Abo-Adresse). Keine
-- Policy lässt ihn zu; er erreicht nur Funktionen, die ihren Zugang selbst prüfen.
--
-- Für taxtronik, taxtronik_owner und taxtronik_app ändert sich nichts.
BEGIN;

CREATE OR REPLACE FUNCTION app.current_actor_type()
RETURNS text
LANGUAGE plpgsql
STABLE PARALLEL SAFE SECURITY DEFINER
SET search_path TO 'pg_catalog'
AS $$
BEGIN
    IF session_user = 'taxtronik_portal' THEN
        RETURN CASE WHEN EXISTS (SELECT 1 FROM app.portal_session_current())
            THEN 'CLIENT_CONTACT'
            ELSE 'PORTAL_GAST'
        END;
    END IF;
    RETURN current_setting('app.current_actor_type', TRUE);
END;
$$;

-- Galt nur für taxtronik_app. Eine Sperr-Policy gilt für jede Rolle, sonst fehlt sie der nächsten.
ALTER POLICY notification_portal_inbox_permission ON public.notification TO PUBLIC;

-- Prüfte nur die Kanzlei. Wer ohne Sitzung kommt, hat noch keine; welche Kanzlei zu einem Link
-- gehört, entscheidet die jeweilige Funktion.
ALTER POLICY tenant_self_read ON public.tenant
  USING (id = (SELECT app.current_tenant_id())
         AND (SELECT app.current_actor_type()) IS DISTINCT FROM 'PORTAL_GAST');

COMMIT;
