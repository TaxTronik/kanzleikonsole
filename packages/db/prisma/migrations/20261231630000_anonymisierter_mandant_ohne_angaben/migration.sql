-- WORKFLOW-DEPENDENCY-001: Zu einem Schritt eines anonymisierten Mandanten nennt die Kanzlei nichts
-- außer der Anonymisierung.
--
-- Die Übersicht der Leitung ließ Vorgang, Schritt und Ansprechpartner weg, für Personen ohne Zugriff
-- auf den Mandanten bildete aber diese Funktion den Text. Sie sahen die Ansprechpartner weiter. Jetzt
-- entscheidet die Funktion für alle Stellen: Bereitschaftsanzeige, Meldung bei einem Kreis und Hinweis
-- zu einer wieder geöffneten Vorleistung.
--
-- Rücknahme: Funktion aus 20261228160300 wiederherstellen.
--
-- Kanonische Quellen (docs/development/kanonische-sql-quellen.md):
--   geändert: functions/app.workflow_step_label_text(uuid).sql
BEGIN;

CREATE OR REPLACE FUNCTION app.workflow_step_label_text(p_item_id uuid)
 RETURNS text
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET row_security TO 'off'
AS $function$
  SELECT CASE WHEN client.anonymized_at IS NOT NULL THEN 'Anonymisierter Mandant'
              ELSE concat_ws(' · ', client.name, instance.name, item.title)
                   || COALESCE(' (Ansprechpartner: ' || kontakt.namen || ')', '')
         END
    FROM public.workflow_item item
    JOIN public.workflow_instance instance ON instance.id = item.instance_id
    JOIN public.client client ON client.id = instance.client_id
   CROSS JOIN LATERAL (
     -- Wer den Schritt bearbeitet, dann die Zuständigen des Mandanten; nur wer aktiv
     -- ist und die Akte öffnen darf. Bleibt niemand, ADMIN und PARTNER.
     SELECT string_agg(staff.full_name, ', ' ORDER BY person.rang, person.seit, staff.id) AS namen
       FROM (
         SELECT kandidat.staff_id, min(kandidat.rang) AS rang, min(kandidat.seit) AS seit,
                min(min(kandidat.rang)) OVER () AS erster_rang
           FROM (
             SELECT item.assignee_staff_id AS staff_id, 0 AS rang, NULL::timestamp AS seit
             UNION ALL
             SELECT responsibility.staff_id, 1, responsibility.created_at
               FROM public.client_responsibility responsibility
              WHERE responsibility.tenant_id = instance.tenant_id
                AND responsibility.client_id = client.id
             UNION ALL
             -- role.staff_user_id statt leitung.id: So prüft PostgreSQL den Zugriff erst nach der Rolle.
             SELECT role.staff_user_id, 2, NULL
               FROM public.staff_user leitung
               JOIN public.staff_role role ON role.staff_user_id = leitung.id
              WHERE leitung.tenant_id = instance.tenant_id
                AND role.role IN ('ADMIN', 'PARTNER')
           ) kandidat
          WHERE app.notification_recipient_has_access(
                  instance.tenant_id, kandidat.staff_id, client.id)
          GROUP BY kandidat.staff_id
       ) person
       JOIN public.staff_user staff ON staff.id = person.staff_id
      WHERE person.rang < 2 OR person.erster_rang = 2
   ) kontakt
   WHERE item.id = p_item_id
     AND instance.tenant_id = app.current_tenant_id()
$function$;

COMMIT;
