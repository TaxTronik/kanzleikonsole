-- ACCESS-TENANT-RLS-001: Was der Webprozess vor dem Kanzleikontext braucht.
--
-- Anmeldeseite, Anmeldung und Rückrufe kennen zuerst nur einen Namen, eine Adresse oder
-- einen Schlüssel. Bisher suchte der Webprozess die Kanzlei dazu über die Verbindung des
-- Eigentümers, für die keine Policy gilt. An ihre Stelle treten Funktionen, die zu genau
-- einem Schlüssel höchstens eine Zeile liefern: kein Muster, keine Liste.
--
-- Die App-Rolle setzt ihren Kontext selbst. Die Prüfung auf den leeren Kontext verhindert
-- deshalb nur Versehen; sicher sein müssen die Funktionen auch ohne sie.
BEGIN;

-- Baustein, für die Anwendung nicht ausführbar. Leer heißt: Null-UUID als Kanzlei, keine
-- Person. Ein nicht gesetzter Kontext zählt nicht dazu; er entsteht, wenn jemand den
-- Kontext vergisst.
CREATE FUNCTION app.assert_empty_context()
 RETURNS void
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
BEGIN
  IF app.current_tenant_id() IS DISTINCT FROM '00000000-0000-0000-0000-000000000000'::uuid
     OR app.current_actor_id() IS NOT NULL THEN
    RAISE EXCEPTION 'Nur ohne Kanzlei und Person im Kontext aufrufbar.'
      USING ERRCODE = '42501', DETAIL = 'empty_context_required';
  END IF;
END;
$function$;
REVOKE ALL ON FUNCTION app.assert_empty_context() FROM PUBLIC;

CREATE FUNCTION app.tenant_id_for_slug(p_slug text)
 RETURNS uuid
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET row_security TO 'off'
AS $function$
BEGIN
  PERFORM app.assert_empty_context();
  RETURN (SELECT kanzlei.id FROM public.tenant kanzlei WHERE kanzlei.slug = p_slug);
END;
$function$;
REVOKE ALL ON FUNCTION app.tenant_id_for_slug(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.tenant_id_for_slug(text) TO taxtronik_app, taxtronik_owner;

COMMIT;
