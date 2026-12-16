CREATE OR REPLACE FUNCTION app.guard_elster_uebermittlung_ereignis()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'public', 'app', 'pg_temp'
AS $function$
DECLARE
  betriebsart TEXT;
BEGIN
  -- FIBU-ELSTER-USTVA-001 (fibu-Anbindung F5): Ergebnisse einer Übermittlung
  -- sind nur anfügbar. Beim Anlegen: handelnde Person ist die erfassende
  -- (STAFF oder SYSTEM mit eigener Akteurs-ID), die Rückmeldung an fibu folgt
  -- dem Ergebnis, der Status passt zur Betriebsart der Momentaufnahme.
  -- Zeitpunkt aus der Uhr der Datenbank. Ändern und Löschen sind für jede
  -- Rolle gesperrt (außer in der Kaskade des Tenants).
  IF TG_OP = 'INSERT' THEN
    IF app.current_tenant_id() IS DISTINCT FROM NEW.tenant_id
       OR app.current_actor_type() IS NULL
       OR app.current_actor_type() NOT IN ('STAFF', 'SYSTEM')
       OR app.current_actor_id() IS DISTINCT FROM NEW.erfasst_von THEN
      RAISE EXCEPTION 'elster_uebermittlung_ereignis: nur die erfassende Person bzw. der Systemakteur im eigenen Tenant'
        USING ERRCODE = 'insufficient_privilege';
    END IF;
    -- Ohne Sperre: Die Momentaufnahme ist unveränderlich und wird nie
    -- gelöscht (die App-Rolle hat auch kein UPDATE, das FOR SHARE bräuchte);
    -- parallele Ereignisse derselben Art scheitern am eindeutigen Index. Unter
    -- RLS sieht der Guard nur Übermittlungen mit Mandantenzugriff.
    SELECT u.mode
      INTO betriebsart
      FROM public.elster_uebermittlung u
     WHERE u.id = NEW.uebermittlung_id
       AND u.tenant_id = NEW.tenant_id
       AND u.client_id = NEW.client_id;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'elster_uebermittlung_ereignis: Übermittlung dieses Mandanten nicht gefunden'
        USING ERRCODE = 'check_violation';
    END IF;
    IF NEW.art = 'ERGEBNIS'
       AND ((NEW.status = 'VALIDATED' AND betriebsart <> 'VALIDATE')
            OR (NEW.status IN ('TRANSMITTED', 'REJECTED') AND betriebsart = 'VALIDATE')) THEN
      RAISE EXCEPTION 'elster_uebermittlung_ereignis: Status passt nicht zur Betriebsart'
        USING ERRCODE = 'check_violation';
    END IF;
    IF NEW.art = 'FIBU_GEMELDET' AND NOT EXISTS (
      SELECT 1
        FROM public.elster_uebermittlung_ereignis e
       WHERE e.uebermittlung_id = NEW.uebermittlung_id
         AND e.art = 'ERGEBNIS'
    ) THEN
      RAISE EXCEPTION 'elster_uebermittlung_ereignis: Rückmeldung an fibu erst nach dem Ergebnis'
        USING ERRCODE = 'check_violation';
    END IF;
    NEW.erfasst_am := clock_timestamp();
    RETURN NEW;
  END IF;
  IF TG_OP = 'DELETE' THEN
    IF NOT EXISTS (SELECT 1 FROM public.tenant t WHERE t.id = OLD.tenant_id) THEN
      RETURN OLD;
    END IF;
    RAISE EXCEPTION 'elster_uebermittlung_ereignis: Ereignisse werden nie gelöscht'
      USING ERRCODE = 'restrict_violation';
  END IF;
  RAISE EXCEPTION 'elster_uebermittlung_ereignis: Ereignisse sind unveränderlich'
    USING ERRCODE = 'restrict_violation';
END
$function$;
