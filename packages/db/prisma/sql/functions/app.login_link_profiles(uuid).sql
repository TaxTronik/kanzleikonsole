CREATE OR REPLACE FUNCTION app.login_link_profiles(p_link_id uuid)
 RETURNS TABLE(contact_id uuid, client_id uuid, contact_name text, client_name text, email text)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET row_security TO 'off'
AS $function$
  SELECT profil.id, profil.client_id, profil.full_name, mandant.name, profil.email::text
    FROM public.magic_link link
    -- citext vergleicht nur mit seinem eigenen Operator ohne Groß- und Kleinschreibung.
    JOIN public.client_contact profil
      ON profil.tenant_id = link.tenant_id AND profil.email OPERATOR(public.=) link.email
    JOIN public.client mandant
      ON mandant.id = profil.client_id AND mandant.tenant_id = profil.tenant_id
   WHERE link.id = p_link_id
     AND (link.contact_id IS NULL OR link.contact_id = profil.id)
     AND profil.active
     AND mandant.allow_active
     AND mandant.anonymized_at IS NULL
     AND mandant.mandate_ended_at IS NULL
   ORDER BY mandant.name, profil.created_at
$function$;
