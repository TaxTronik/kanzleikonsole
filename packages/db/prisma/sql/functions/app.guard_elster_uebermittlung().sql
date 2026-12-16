CREATE OR REPLACE FUNCTION app.guard_elster_uebermittlung()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'public', 'app', 'pg_temp'
AS $function$
BEGIN
  -- FIBU-ELSTER-USTVA-001 (fibu-Anbindung F5, Entscheidung mit F3b): Die
  -- Momentaufnahme einer Übermittlung entsteht genau einmal und bleibt
  -- unverändert. Beim Anlegen: handelnde Person ist die anfordernde (STAFF),
  -- die Steuerverbindung gehört zum Mandanten, ist nicht archiviert und trägt
  -- genau diese Steuernummer (geteilt gesperrt bis zum Commit). Zeitpunkt aus
  -- der Uhr der Datenbank. Ändern und Löschen sind für jede Rolle gesperrt;
  -- nur die Kaskade beim Löschen des Tenants (Tenant nicht mehr sichtbar)
  -- entfernt Zeilen.
  IF TG_OP = 'INSERT' THEN
    IF app.current_tenant_id() IS DISTINCT FROM NEW.tenant_id
       OR app.current_actor_type() IS DISTINCT FROM 'STAFF'
       OR app.current_actor_id() IS DISTINCT FROM NEW.requested_by THEN
      RAISE EXCEPTION 'elster_uebermittlung: nur die anfordernde Person im eigenen Tenant'
        USING ERRCODE = 'insufficient_privilege';
    END IF;
    PERFORM 1
       FROM public.client_tax_registration r
      WHERE r.id = NEW.tax_registration_id
        AND r.tenant_id = NEW.tenant_id
        AND r.client_id = NEW.client_id
        AND r.archived_at IS NULL
        AND r.number_elster = NEW.tax_number_snapshot
        FOR SHARE OF r;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'elster_uebermittlung: Steuerverbindung nicht aktiv oder Steuernummer abweichend'
        USING ERRCODE = 'check_violation';
    END IF;
    NEW.created_at := clock_timestamp();
    RETURN NEW;
  END IF;
  IF TG_OP = 'DELETE' THEN
    IF NOT EXISTS (SELECT 1 FROM public.tenant t WHERE t.id = OLD.tenant_id) THEN
      RETURN OLD;
    END IF;
    RAISE EXCEPTION 'elster_uebermittlung: das Übermittlungsprotokoll wird nie gelöscht'
      USING ERRCODE = 'restrict_violation';
  END IF;
  RAISE EXCEPTION 'elster_uebermittlung: die Momentaufnahme ist unveränderlich'
    USING ERRCODE = 'restrict_violation';
END
$function$;
