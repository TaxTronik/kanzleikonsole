-- ACCESS-TENANT-RLS-001, APPT-CLIENT-VISIBILITY-001: Kalenderabo mit der Portalrolle.
--
-- Das Abo hat keine Sitzung. Bisher prüfte der Portalprozess die Signatur der Adresse und
-- handelte danach als der genannte Kontakt; wer den Schlüssel des Prozesses kennt, konnte das
-- für jeden. Jetzt merkt sich die Datenbank, welche Adresse sie dem Kontakt in seiner Sitzung
-- gezeigt hat, und nennt zu dieser nur Termine und Fristen seines Mandanten.
BEGIN;

ALTER TABLE public.client_contact ADD COLUMN ical_token_hash bytea;

-- Die Version geht in den Hash ein: Zählt die Kanzlei sie hoch, passt keine Adresse mehr.
CREATE FUNCTION app.portal_calendar_hash(p_token text, p_version integer)
 RETURNS bytea
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
  SELECT sha256(convert_to(p_version::text || ':' || p_token, 'UTF8'))
$function$;

-- Merkt die Adresse vor, die der Kontakt gerade angezeigt bekommt.
CREATE FUNCTION app.portal_calendar_register(p_token text)
 RETURNS void
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET row_security TO 'off'
AS $function$
  UPDATE public.client_contact kontakt
     SET ical_token_hash = app.portal_calendar_hash(p_token, kontakt.ical_token_version)
   WHERE kontakt.id = app.current_actor_id()
     AND kontakt.client_id = app.contact_open_client_id()
     AND kontakt.ical_token_hash
           IS DISTINCT FROM app.portal_calendar_hash(p_token, kontakt.ical_token_version)
$function$;

-- Inhalt des Abos: Steuertermine ohne Notizen, Beträge und Bearbeitungsstand, dazu die Termine
-- des Mandanten. Keine Zeile ohne offenen Zugang, bei anderer Adresse oder wenn die Kanzlei
-- beides nicht nutzt; die Antwort unterscheidet diese Fälle nicht.
CREATE FUNCTION app.portal_calendar(p_contact_id uuid, p_token text, p_since date)
 RETURNS TABLE(client_name text, tenant_name text, branding jsonb, deadlines jsonb, appointments jsonb)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET row_security TO 'off'
AS $function$
  SELECT mandant.name, kanzlei.name,
         (SELECT einstellung.value FROM public.tenant_setting einstellung
           WHERE einstellung.tenant_id = kanzlei.id AND einstellung.key = 'branding'),
         COALESCE((
           SELECT jsonb_agg(jsonb_build_object(
                    'id', termin.id, 'kind', termin.kind, 'period', termin.period,
                    'dueDate', termin.due_date) ORDER BY termin.due_date, termin.id)
             FROM public.tax_deadline termin
            WHERE module.fristen
              AND termin.tenant_id = kanzlei.id
              AND termin.client_id = mandant.id
              AND termin.status NOT IN ('DONE', 'SKIPPED')
              AND termin.due_date >= p_since), '[]'),
         COALESCE((
           SELECT jsonb_agg(jsonb_build_object(
                    'id', termin.id, 'title', termin.title, 'location', termin.location,
                    'startsAt', termin.starts_at, 'endsAt', termin.ends_at)
                  ORDER BY termin.starts_at, termin.id)
             FROM public.appointment termin
            WHERE module.termine
              AND termin.tenant_id = kanzlei.id
              AND termin.client_id = mandant.id
              AND termin.kind = 'CLIENT_MEETING'
              AND termin.status <> 'CANCELLED'
              AND termin.starts_at >= p_since), '[]')
    FROM public.client_contact kontakt
    JOIN public.client mandant
      ON mandant.id = kontakt.client_id AND mandant.tenant_id = kontakt.tenant_id
    JOIN public.tenant kanzlei ON kanzlei.id = kontakt.tenant_id
    LEFT JOIN public.tenant_setting einstellung
      ON einstellung.tenant_id = kanzlei.id AND einstellung.key = 'modules'
   CROSS JOIN LATERAL (
     SELECT einstellung.value -> 'taxNotices' IS DISTINCT FROM 'false'::jsonb AS fristen,
            einstellung.value -> 'appointments' IS DISTINCT FROM 'false'::jsonb AS termine
   ) module
   WHERE kontakt.id = p_contact_id
     AND kontakt.ical_token_hash = app.portal_calendar_hash(p_token, kontakt.ical_token_version)
     AND kontakt.active
     AND mandant.allow_active
     AND mandant.anonymized_at IS NULL
     AND mandant.mandate_ended_at IS NULL
     AND (module.fristen OR module.termine)
$function$;

REVOKE ALL ON FUNCTION
  app.portal_calendar_hash(text, integer),
  app.portal_calendar_register(text),
  app.portal_calendar(uuid, text, date)
FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.portal_calendar_register(text), app.portal_calendar(uuid, text, date)
  TO taxtronik_app, taxtronik_owner, taxtronik_portal;

COMMIT;
