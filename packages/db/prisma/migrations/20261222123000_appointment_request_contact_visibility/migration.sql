-- ACCESS-TENANT-RLS-001 / APPT-CLIENT-VISIBILITY-001.
--
-- Für public.appointment_request galt nur die Tenant-Policy: Im Kontext eines
-- Mandantenkontakts waren die Terminanfragen aller Mandanten der Kanzlei lesbar
-- und änderbar (Anliegen, Notiz, Wunschtermine). Der Schutz hing allein am
-- Filter der einzelnen Abfrage. Wie bei appointment (20261222114000):
--
-- 1. appointment_request_isolation gilt weiter für Kanzlei und Systemjobs, nicht
--    mehr für CLIENT_CONTACT.
-- 2. Ein aktiver Kontakt liest die Anfragen seines eigenen Mandanten, auch die
--    anderer Ansprechpartner (Portalseite „Termine“).
-- 3. Er stellt neue, offene Anfragen im eigenen Namen.
-- 4. Er nimmt offene Anfragen zurück (CANCELLED). Annehmen, Ablehnen und jede
--    andere Änderung bleiben der Kanzlei vorbehalten; Löschrechte hat er nicht.
BEGIN;

DROP POLICY IF EXISTS appointment_request_isolation ON public.appointment_request;
CREATE POLICY appointment_request_isolation ON public.appointment_request
  FOR ALL
  USING (
    tenant_id = app.current_tenant_id()
    AND app.current_actor_type() IS DISTINCT FROM 'CLIENT_CONTACT'
  )
  WITH CHECK (
    tenant_id = app.current_tenant_id()
    AND app.current_actor_type() IS DISTINCT FROM 'CLIENT_CONTACT'
  );

DROP POLICY IF EXISTS appointment_request_contact_select ON public.appointment_request;
CREATE POLICY appointment_request_contact_select ON public.appointment_request
  FOR SELECT
  USING (
    tenant_id = app.current_tenant_id()
    AND app.current_actor_type() = 'CLIENT_CONTACT'
    AND EXISTS (
      SELECT 1
        FROM public.client_contact contact
       WHERE contact.id = app.current_actor_id()
         AND contact.tenant_id = appointment_request.tenant_id
         AND contact.client_id = appointment_request.client_id
         AND contact.active
    )
  );

DROP POLICY IF EXISTS appointment_request_contact_insert ON public.appointment_request;
CREATE POLICY appointment_request_contact_insert ON public.appointment_request
  FOR INSERT
  WITH CHECK (
    tenant_id = app.current_tenant_id()
    AND app.current_actor_type() = 'CLIENT_CONTACT'
    AND created_by_contact = app.current_actor_id()
    AND status = 'PENDING'
    AND accepted_slot IS NULL
    AND accepted_appointment_id IS NULL
    AND rejection_reason IS NULL
    AND decided_by_staff IS NULL
    AND EXISTS (
      SELECT 1
        FROM public.client_contact contact
       WHERE contact.id = app.current_actor_id()
         AND contact.tenant_id = appointment_request.tenant_id
         AND contact.client_id = appointment_request.client_id
         AND contact.active
    )
  );

DROP POLICY IF EXISTS appointment_request_contact_cancel ON public.appointment_request;
CREATE POLICY appointment_request_contact_cancel ON public.appointment_request
  FOR UPDATE
  USING (
    tenant_id = app.current_tenant_id()
    AND app.current_actor_type() = 'CLIENT_CONTACT'
    AND status = 'PENDING'
    AND EXISTS (
      SELECT 1
        FROM public.client_contact contact
       WHERE contact.id = app.current_actor_id()
         AND contact.tenant_id = appointment_request.tenant_id
         AND contact.client_id = appointment_request.client_id
         AND contact.active
    )
  )
  WITH CHECK (
    tenant_id = app.current_tenant_id()
    AND app.current_actor_type() = 'CLIENT_CONTACT'
    AND status = 'CANCELLED'
    AND accepted_slot IS NULL
    AND accepted_appointment_id IS NULL
    AND rejection_reason IS NULL
    AND decided_by_staff IS NULL
    AND EXISTS (
      SELECT 1
        FROM public.client_contact contact
       WHERE contact.id = app.current_actor_id()
         AND contact.tenant_id = appointment_request.tenant_id
         AND contact.client_id = appointment_request.client_id
         AND contact.active
    )
  );

COMMIT;
