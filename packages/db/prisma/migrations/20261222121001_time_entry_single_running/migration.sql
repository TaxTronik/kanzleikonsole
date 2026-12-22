-- Fachkatalog: ohne Regelbezug (Zeiterfassung, technische Eindeutigkeit)
--
-- Je Person läuft höchstens ein Zeiteintrag. Die Anwendung stoppte einen
-- laufenden Eintrag und legte den neuen an; zwei gleichzeitige Starts sahen
-- beide keinen laufenden Eintrag und legten zwei an. „Stoppen“ beendete danach
-- nur einen davon, der andere lief unbegrenzt weiter.
--
-- Bestand: Laufen je Person mehrere Einträge, endet jeder ältere mit dem Beginn
-- des nächsten, wie beim regulären Timerwechsel; der jüngste läuft weiter.
-- staff_id ist mandantenübergreifend eindeutig (staff_user.id).
BEGIN;

WITH laufend AS (
  SELECT id,
         lead(started_at) OVER (PARTITION BY staff_id ORDER BY started_at, id) AS naechster_beginn
    FROM public.time_entry
   WHERE ended_at IS NULL
)
UPDATE public.time_entry eintrag
   SET ended_at = laufend.naechster_beginn,
       updated_at = CURRENT_TIMESTAMP
  FROM laufend
 WHERE eintrag.id = laufend.id
   AND laufend.naechster_beginn IS NOT NULL;

CREATE UNIQUE INDEX time_entry_one_running_per_staff
  ON public.time_entry (staff_id)
  WHERE ended_at IS NULL;

COMMIT;
