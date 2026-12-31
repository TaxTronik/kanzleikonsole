CREATE OR REPLACE FUNCTION app.portal_calendar(p_contact_id uuid, p_token text, p_since date)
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
