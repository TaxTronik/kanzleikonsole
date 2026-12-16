CREATE OR REPLACE FUNCTION app.guard_fibu_systemakteur()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
BEGIN
  -- FIBU-NACHWEIS-001 (fibu-Anbindung F5): Der Systemakteur eines Tenants
  -- wird einmal erzeugt und nie geändert. fibu führt seine Prüfkette unter
  -- dieser ID; eine geänderte ID wäre ein anderer Akteur. Nur der Lease des
  -- Abhollaufs (lauf_halter, lauf_bis) darf sich ändern.
  IF (NEW.tenant_id, NEW.akteur_id, NEW.erstellt_am)
     IS DISTINCT FROM (OLD.tenant_id, OLD.akteur_id, OLD.erstellt_am) THEN
    RAISE EXCEPTION 'FIBU_SYSTEMAKTEUR_UNVERAENDERLICH: Der Systemakteur eines Tenants ist unveränderlich.'
      USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END;
$function$;
