CREATE OR REPLACE FUNCTION app.portal_profiles()
 RETURNS TABLE(contact_id uuid, client_id uuid, contact_name text, client_name text)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET row_security TO 'off'
AS $function$
  SELECT profil.id, profil.client_id, profil.full_name, mandant.name
    FROM public.client_contact ich
    -- citext vergleicht nur mit seinem eigenen Operator ohne Groß- und Kleinschreibung.
    JOIN public.client_contact profil
      ON profil.tenant_id = ich.tenant_id AND profil.email OPERATOR(public.=) ich.email
    JOIN public.client mandant
      ON mandant.id = profil.client_id AND mandant.tenant_id = profil.tenant_id
   WHERE ich.id = app.current_actor_id()
     AND ich.client_id = app.portal_eigener_mandant()
     AND profil.active
     AND mandant.allow_active
     AND mandant.anonymized_at IS NULL
     AND mandant.mandate_ended_at IS NULL
   ORDER BY mandant.name, profil.created_at
$function$;
