-- Fachkatalog: ACCESS-CLIENT-MODE-001, ACCESS-NOTIFICATION-RECIPIENT-001
--
-- Wer einen Mandanten sehen darf (Zuweisung, Vertretung, Empfänger von Hinweisen), las
-- die Anwendung aus client und client_responsibility mit der Sicht des Aufrufers. Sieht
-- er den Mandanten nicht, käme still niemand heraus. Die Funktion beurteilt genau die
-- angefragten Paare und nennt nur die mit Zugriff; ein Ansprechpartner erhält nur
-- Auskunft zu seinem eigenen Mandanten.
BEGIN;

CREATE OR REPLACE FUNCTION app.staff_client_access_pairs(p_client_ids uuid[], p_staff_ids uuid[])
 RETURNS TABLE(client_id uuid, staff_id uuid)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET row_security TO 'off'
AS $function$
  -- p_client_ids[i] gehört zu p_staff_ids[i].
  SELECT DISTINCT pair.client_id, pair.staff_id
    FROM unnest(p_client_ids, p_staff_ids) AS pair(client_id, staff_id)
   -- Ohne Mandant hieße „hat Zugriff“ in der Prüfung unten nur „gehört zur Kanzlei“.
   WHERE pair.client_id IS NOT NULL
     -- Auch ein Kontakt ohne Portalzugang: Eine offene Vollmacht darf er noch
     -- unterschreiben, und die Kanzlei erhält den Hinweis (POA-SIGNING-CONFIRMATION-001).
     AND (
       (SELECT app.current_actor_type() = 'SYSTEM'
            OR (app.current_actor_type() = 'STAFF'
                AND app.notification_recipient_has_access(
                  app.current_tenant_id(), app.current_actor_id(), NULL)))
       OR pair.client_id = (
         SELECT contact.client_id
           FROM public.client_contact contact
          WHERE app.current_actor_type() = 'CLIENT_CONTACT'
            AND contact.id = app.current_actor_id()
            AND contact.tenant_id = app.current_tenant_id())
     )
     AND app.notification_recipient_has_access(
       app.current_tenant_id(), pair.staff_id, pair.client_id)
$function$;
REVOKE ALL ON FUNCTION app.staff_client_access_pairs(uuid[], uuid[]) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.staff_client_access_pairs(uuid[], uuid[]) TO taxtronik_app, taxtronik_owner;

COMMIT;
