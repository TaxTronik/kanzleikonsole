-- GWG-ACTIVATION-GATE-001.
--
-- Die Schranke für Dokumente, Rechnungen und Anforderungen liest nur allow_active. Dass ein
-- anonymisierter Mandant nicht zugelassen ist, stellte allein die Anonymisierung der Anwendung
-- her; eine neue GwG-Prüfung hätte ihn wieder geöffnet. Jetzt hält es die Datenbank fest.
--
-- Ein bereits anonymisierter Mandant, der noch zugelassen ist, verliert die Zulassung. Der
-- Vernichtungsvermerk bleibt.
BEGIN;

UPDATE public.client SET allow_active = FALSE
 WHERE anonymized_at IS NOT NULL AND allow_active;

ALTER TABLE public.client ADD CONSTRAINT client_anonymized_not_active
  CHECK (anonymized_at IS NULL OR NOT allow_active);

COMMIT;
