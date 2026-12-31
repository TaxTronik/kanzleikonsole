-- MAIL-INBOX-001 / ACCESS-CLIENT-MODE-001: Posteingang per E-Mail mit einer Prüfung je Anweisung.
--
-- Eine Nachricht bleibt verborgen, sobald einer ihrer Anhänge einem Mandanten zugeordnet ist,
-- den die Person nicht sehen darf. Das fragte die Policy je Nachricht: 5 bis 7 Sekunden für den
-- Posteingang mit 20.000 Nachrichten. Jetzt bestimmt app.visible_inbound_message_ids() die
-- sichtbaren Nachrichten einmal je Anweisung. Wer welche Nachricht sieht, bleibt gleich.
--
-- Die Menge braucht eine Funktion mit den Rechten des Eigentümers: Die Policy der Anhänge
-- verweist auf die Nachricht zurück und zeigt der Person die fremden Anhänge nicht. Sie nennt die
-- sichtbaren und nicht die verborgenen, denn aufrufen darf sie jede Person auch selbst.
--
-- Rücknahme: packages/db/prisma/rollback/20261230233100_posteingang_mail_je_anweisung.sql.
BEGIN;

CREATE FUNCTION app.visible_inbound_message_ids()
 RETURNS SETOF uuid
 LANGUAGE plpgsql
 STABLE PARALLEL SAFE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET row_security TO 'off'
AS $function$
DECLARE
  kanzlei uuid := app.current_tenant_id();
  umfang text := app.client_scope();
  liste uuid[];
BEGIN
  IF umfang IS NULL OR NOT app.staff_has_permission('INBOUND_MAIL_MANAGE') THEN
    RETURN;
  END IF;
  liste := app.client_scope_list();
  RETURN QUERY
    SELECT message.id
      FROM public.inbound_message message
      JOIN public.inbound_mailbox mailbox ON mailbox.id = message.mailbox_id
     WHERE mailbox.tenant_id = kanzlei
       AND NOT EXISTS (
         SELECT 1
           FROM public.inbound_attachment attachment
          WHERE attachment.message_id = message.id
            AND attachment.client_id IS NOT NULL
            -- Auch ein Mandant, den es nicht mehr oder nur in einer anderen Kanzlei gibt, verbirgt.
            AND attachment.client_id NOT IN (
              SELECT client.id
                FROM public.client client
               WHERE client.tenant_id = kanzlei
                 AND CASE umfang
                   WHEN 'ALL' THEN TRUE
                   WHEN 'EXCEPT' THEN client.id <> ALL (liste)
                   WHEN 'ONLY' THEN client.id = ANY (liste)
                   ELSE FALSE
                 END
            )
       );
END;
$function$;
REVOKE ALL ON FUNCTION app.visible_inbound_message_ids() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.visible_inbound_message_ids() TO taxtronik_app, taxtronik_owner;

ALTER POLICY inbound_message_access ON public.inbound_message
  USING (
    EXISTS (
      SELECT 1 FROM public.inbound_mailbox mailbox WHERE mailbox.id = inbound_message.mailbox_id
    )
    AND CASE (SELECT app.current_actor_type())
      WHEN 'SYSTEM' THEN TRUE
      ELSE id IN (SELECT app.visible_inbound_message_ids())
    END
  );

DROP FUNCTION app.inbound_message_staff_visible(uuid, uuid, uuid);

-- Die Seite zeigt die neuesten 50 Nachrichten.
CREATE INDEX inbound_message_received_at_id_idx
  ON public.inbound_message (received_at DESC, id);

COMMIT;
