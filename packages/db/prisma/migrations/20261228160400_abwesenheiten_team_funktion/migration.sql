-- ABSENCE-CALENDAR-001.
--
-- Beide Kalender und die Vertretung zeigen allen Mitarbeitenden, wer wann fehlt. Dafür
-- genügen Person, Zeitraum und die Angabe „Urlaub“ oder „abwesend“. Art, Grund und offene
-- oder abgelehnte Anträge gehen nur die Person selbst und wer Abwesenheiten entscheidet an;
-- diese Funktion liefert sie deshalb nicht.
BEGIN;

-- Genehmigter Urlaub und gemeldete Abwesenheiten aktiver Personen, die den Zeitraum
-- berühren. Ohne Ende (NULL) läuft die Abwesenheit noch. Prüferkonten, Portal und
-- Systemprozesse erhalten nichts.
CREATE FUNCTION app.team_absences(p_from date, p_until date)
 RETURNS TABLE(staff_id uuid, full_name text, start_date date, end_date date, vacation boolean)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET row_security TO 'off'
AS $function$
  SELECT staff.id, staff.full_name::text, period.start_date, period.end_date, period.vacation
    FROM (
      SELECT request.id, request.staff_id, request.start_date, request.end_date, true AS vacation
        FROM public.vacation_request request
       WHERE request.tenant_id = app.current_tenant_id()
         AND request.status = 'APPROVED'
      UNION ALL
      SELECT absence.id, absence.staff_id, absence.start_date, absence.end_date, false
        FROM public.absence absence
       WHERE absence.tenant_id = app.current_tenant_id()
    ) period
    JOIN public.staff_user staff
      ON staff.id = period.staff_id AND staff.tenant_id = app.current_tenant_id() AND staff.active
   WHERE app.current_actor_type() = 'STAFF'
     AND app.notification_recipient_has_access(
           app.current_tenant_id(), app.current_actor_id(), NULL)
     AND period.start_date <= p_until
     AND (period.end_date IS NULL OR period.end_date >= p_from)
   ORDER BY period.vacation DESC, period.start_date, staff.full_name, period.id
$function$;
REVOKE ALL ON FUNCTION app.team_absences(date, date) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.team_absences(date, date) TO taxtronik_app, taxtronik_owner;

COMMIT;
