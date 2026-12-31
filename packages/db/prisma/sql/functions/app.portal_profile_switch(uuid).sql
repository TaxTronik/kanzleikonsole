CREATE OR REPLACE FUNCTION app.portal_profile_switch(p_contact_id uuid)
 RETURNS TABLE(contact_id uuid, client_id uuid, contact_name text, client_name text)
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET row_security TO 'off'
AS $function$
  UPDATE public.client_contact ziel
     SET last_login_at = (statement_timestamp() AT TIME ZONE 'UTC'),
         updated_at = (statement_timestamp() AT TIME ZONE 'UTC')
    FROM app.portal_profiles() profil
   WHERE ziel.id = p_contact_id
     AND profil.contact_id = ziel.id
  RETURNING profil.contact_id, profil.client_id, profil.contact_name, profil.client_name
$function$;
