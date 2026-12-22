-- Fachkatalog: ohne Regelbezug (n8n-Anbindung, Rückkanal-Zugang)
--
-- Seit wann das Rückkanal-Token gilt, ohne dass TaxTronik es in das Credential
-- der n8n-Instanz schreiben konnte. NULL heißt: in n8n hinterlegt oder kein
-- Token. Der Vorlagenimport ordnet das Credential am Namen zu; ohne diese Angabe
-- bemerkte er nicht, dass es nach einer Rotation noch das alte Token enthält.
--
-- Bestand: Bisher zog TaxTronik das Credential nie nach. Deshalb gilt der
-- Zeitpunkt der letzten protokollierten Erneuerung, abzüglich einer Minute: Beim
-- Import entstand das Credential unmittelbar nach dem Token, und die Uhr von n8n
-- darf leicht nachgehen. Gewarnt wird nur, wenn das Credential älter ist.
--
-- Aufwand beim Deploy: je Verbindung ein Zugriff über den Index
-- audit_log (tenant_id, action, id); das Protokoll wird nur gelesen.
BEGIN;

SET LOCAL row_security = off;

ALTER TABLE public.n8n_connection
  ADD COLUMN callback_unsynced_since TIMESTAMPTZ(6);

COMMENT ON COLUMN public.n8n_connection.callback_unsynced_since IS
  'Seit wann das Rückkanal-Token gilt, ohne im Credential der n8n-Instanz hinterlegt zu sein; NULL = hinterlegt oder kein Token.';

UPDATE public.n8n_connection verbindung
   SET callback_unsynced_since = erneuert.occurred_at - INTERVAL '1 minute'
  FROM public.n8n_connection ziel
 CROSS JOIN LATERAL (
    SELECT protokoll.occurred_at
      FROM public.audit_log protokoll
     WHERE protokoll.tenant_id = ziel.tenant_id
       AND protokoll.action = 'tenant.settings.n8n.callback_token.rotate'
       AND protokoll.resource_id = ziel.id::text
     ORDER BY protokoll.id DESC
     LIMIT 1
  ) erneuert
 WHERE verbindung.id = ziel.id
   AND verbindung.callback_token_hash IS NOT NULL;

COMMIT;
