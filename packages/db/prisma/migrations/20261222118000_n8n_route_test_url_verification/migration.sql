-- Fachkatalog: ohne Regelbezug (n8n-Anbindung, technischer Prüfstatus)
--
-- Ein Test über die Test-URL speicherte sein Ergebnis bisher als Prüfstatus der
-- Produktionsroute. Danach galt eine nie erreichte Produktions-URL als
-- verifiziert, oder ein Test ohne wartendes n8n meldete eine laufende Route als
-- gestört. Seitdem zählt nur noch der Test der Produktions-URL.
--
-- Bestand: Welche URL ein gespeichertes Ergebnis betrifft, ist nicht vermerkt.
-- Es entfällt deshalb, wenn es von der Test-URL stammen kann (Test-URL
-- hinterlegt) oder an der Produktions-URL nicht zu gewinnen war (kein Abonnement
-- von taxtronik.ping). Die Route zeigt dann „nicht getestet“. Aktivierung, Ziele
-- und Abonnements bleiben; aktive Ping-Routen außerhalb der n8n-Cloud prüft
-- n8n-connection-probe innerhalb von 15 Minuten neu.
--
-- row_security = off lässt die Migration scheitern, statt Zeilen zu übersehen,
-- falls die Rolle RLS nicht umgeht.
BEGIN;

SET LOCAL row_security = off;

UPDATE public.n8n_webhook_endpoint route
   SET verified_at = NULL,
       verification_ok = NULL,
       verification_error = NULL,
       updated_at = CURRENT_TIMESTAMP
 WHERE route.verification_ok IS NOT NULL
   AND (
     route.test_url IS NOT NULL
     OR NOT EXISTS (
       SELECT 1
         FROM public.n8n_event_subscription abo
        WHERE abo.endpoint_id = route.id
          AND abo.event = 'taxtronik.ping'
          AND abo.enabled
     )
   );

COMMIT;
