-- APPT-CLIENT-VISIBILITY-001 / ACCESS-TENANT-RLS-001.
--
-- Bisher galt für public.appointment nur die Tenant-Policy: Im Kontext eines
-- Mandantenkontakts waren alle Termine der Kanzlei lesbar und änderbar, auch
-- „Intern“ und „Privat“ und die Termine anderer Mandanten. Der Schutz hing
-- allein am Filter der einzelnen Abfrage.
--
-- 1. appointment_isolation gilt weiter für Kanzlei und Systemjobs, nicht mehr
--    für CLIENT_CONTACT.
-- 2. appointment_contact_select: Ein aktiver Kontakt liest ausschließlich
--    Mandantentermine (CLIENT_MEETING) seines eigenen Mandanten. Positivliste:
--    Eine neue Terminart bleibt für Mandanten unsichtbar, bis sie hier steht.
--    Schreibrechte auf Termine hat ein Kontakt nicht; Terminwünsche laufen über
--    appointment_request.
--
-- Das Notizfeld kann eine Zeilen-Policy nicht ausblenden; Portal und iCal lesen
-- es nicht (Tests an beiden Einstiegen).
BEGIN;

DROP POLICY IF EXISTS appointment_isolation ON public.appointment;
CREATE POLICY appointment_isolation ON public.appointment
  FOR ALL
  USING (
    tenant_id = app.current_tenant_id()
    AND app.current_actor_type() IS DISTINCT FROM 'CLIENT_CONTACT'
  )
  WITH CHECK (
    tenant_id = app.current_tenant_id()
    AND app.current_actor_type() IS DISTINCT FROM 'CLIENT_CONTACT'
  );

DROP POLICY IF EXISTS appointment_contact_select ON public.appointment;
CREATE POLICY appointment_contact_select ON public.appointment
  FOR SELECT
  USING (
    tenant_id = app.current_tenant_id()
    AND app.current_actor_type() = 'CLIENT_CONTACT'
    AND kind = 'CLIENT_MEETING'
    AND EXISTS (
      SELECT 1
        FROM public.client_contact contact
       WHERE contact.id = app.current_actor_id()
         AND contact.tenant_id = appointment.tenant_id
         AND contact.client_id = appointment.client_id
         AND contact.active
    )
  );

COMMIT;
