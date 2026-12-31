-- ACCESS-TENANT-RLS-001: Anmeldeseite, Lizenzbindung, Rückrufe von n8n und Sicherung ohne
-- die Verbindung des Eigentümers.
BEGIN;

-- Was die Anmeldeseiten von Kanzlei und Portal ohnehin öffentlich zeigen: Name, Branding
-- und die Links zu Impressum und Datenschutz. Die Schlüssel stehen fest im Rumpf; andere
-- Einstellungen enthalten Zugangsdaten.
CREATE FUNCTION app.login_page_settings(p_slug text)
 RETURNS TABLE(tenant_name text, branding jsonb, legal jsonb)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET row_security TO 'off'
AS $function$
DECLARE
  -- Prüft auch den leeren Kontext.
  v_tenant_id uuid := app.tenant_id_for_slug(p_slug);
BEGIN
  RETURN QUERY
    SELECT kanzlei.name,
           (SELECT einstellung.value FROM public.tenant_setting einstellung
             WHERE einstellung.tenant_id = kanzlei.id AND einstellung.key = 'branding'),
           (SELECT einstellung.value FROM public.tenant_setting einstellung
             WHERE einstellung.tenant_id = kanzlei.id AND einstellung.key = 'legal')
      FROM public.tenant kanzlei
     WHERE kanzlei.id = v_tenant_id;
END;
$function$;
REVOKE ALL ON FUNCTION app.login_page_settings(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.login_page_settings(text) TO taxtronik_app, taxtronik_owner;

-- Name der ältesten Kanzlei: An sie ist die Lizenz der Installation gebunden.
CREATE FUNCTION app.installation_tenant_slug()
 RETURNS text
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET row_security TO 'off'
AS $function$
BEGIN
  PERFORM app.assert_empty_context();
  RETURN (
    SELECT kanzlei.slug FROM public.tenant kanzlei
     ORDER BY kanzlei.created_at, kanzlei.id
     LIMIT 1);
END;
$function$;
REVOKE ALL ON FUNCTION app.installation_tenant_slug() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.installation_tenant_slug() TO taxtronik_app, taxtronik_owner;

-- Verbindung zu einer Schlüsselkennung. Der Hash des Tokens geht mit, weil die Anwendung
-- ihn zeitkonstant vergleicht; aus ihm lässt sich das zufällige Token nicht ableiten.
CREATE FUNCTION app.n8n_callback_connection(p_key_id uuid)
 RETURNS TABLE(
  id uuid, tenant_id uuid, enabled boolean, callback_token_hash text, callback_scopes text[])
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET row_security TO 'off'
AS $function$
BEGIN
  PERFORM app.assert_empty_context();
  RETURN QUERY
    SELECT verbindung.id, verbindung.tenant_id, verbindung.enabled,
           verbindung.callback_token_hash, verbindung.callback_scopes
      FROM public.n8n_connection verbindung
     WHERE verbindung.callback_key_id = p_key_id;
END;
$function$;
REVOKE ALL ON FUNCTION app.n8n_callback_connection(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.n8n_callback_connection(uuid) TO taxtronik_app, taxtronik_owner;

-- Ob die Kanzlei des Kontexts die einzige der Installation ist. Nur dann darf ihre Leitung
-- eine Sicherung der ganzen Datenbank anstoßen; alle anderen erhalten false.
CREATE FUNCTION app.is_only_tenant()
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET row_security TO 'off'
AS $function$
  SELECT app.client_scope() IS NOT DISTINCT FROM 'ALL'
     AND EXISTS (SELECT 1 FROM public.tenant kanzlei WHERE kanzlei.id = app.current_tenant_id())
     AND NOT EXISTS (SELECT 1 FROM public.tenant kanzlei WHERE kanzlei.id <> app.current_tenant_id())
$function$;
REVOKE ALL ON FUNCTION app.is_only_tenant() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.is_only_tenant() TO taxtronik_app, taxtronik_owner;

COMMIT;
