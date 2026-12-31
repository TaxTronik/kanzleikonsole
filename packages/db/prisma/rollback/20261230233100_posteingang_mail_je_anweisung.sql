-- Rücknahme zu 20261230233100_posteingang_mail_je_anweisung: Prüfung wieder je Nachricht.
-- Wer welche Nachricht sieht, ändert sich weder durch die Migration noch durch die Rücknahme.
BEGIN;

DROP INDEX public.inbound_message_received_at_id_idx;

CREATE FUNCTION app.inbound_message_staff_visible(tid uuid, sid uuid, mid uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
 SELECT app.expansion_staff_permission(tid,sid,'INBOUND_MAIL_MANAGE')
 AND EXISTS(SELECT 1 FROM public.inbound_message m JOIN public.inbound_mailbox b ON b.id=m.mailbox_id WHERE m.id=mid AND b.tenant_id=tid)
 AND NOT EXISTS(SELECT 1 FROM public.inbound_attachment a WHERE a.message_id=mid AND a.client_id IS NOT NULL AND NOT app.notification_staff_can_access_client(tid,sid,a.client_id))
$function$;
REVOKE ALL ON FUNCTION app.inbound_message_staff_visible(uuid, uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.inbound_message_staff_visible(uuid, uuid, uuid)
  TO taxtronik_app, taxtronik_owner;

ALTER POLICY inbound_message_access ON public.inbound_message
  USING (
    EXISTS (SELECT 1 FROM public.inbound_mailbox b WHERE b.id = inbound_message.mailbox_id)
    AND CASE (SELECT app.current_actor_type())
      WHEN 'SYSTEM' THEN TRUE
      ELSE (SELECT app.staff_has_permission('INBOUND_MAIL_MANAGE'))
        AND app.inbound_message_staff_visible(
          (SELECT app.current_tenant_id()), (SELECT app.current_actor_id()), id
        )
    END
  );

DROP FUNCTION app.visible_inbound_message_ids();

COMMIT;
