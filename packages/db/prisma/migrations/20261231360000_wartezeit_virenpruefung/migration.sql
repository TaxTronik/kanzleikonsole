-- MAIL-OUTBOX-001: Wartezeit auf die Virenprüfung eines Anhangs
--
-- Die 24 Stunden zählten ab dem Einreihen. Stand der Server länger, scheiterte ein wartender
-- Auftrag beim ersten Versuch danach, obwohl die Prüfung noch gar nicht laufen konnte. Der
-- Auftrag zählt jetzt die Wartezeit, die der Worker für ihn eingeplant hat. Aufträge, die beim
-- Einspielen warten, beginnen bei null.
--
-- Rücknahme: ALTER TABLE public.mail_outbox DROP COLUMN scan_wait_minutes;
ALTER TABLE public.mail_outbox
  ADD COLUMN scan_wait_minutes INTEGER NOT NULL DEFAULT 0,
  ADD CONSTRAINT mail_outbox_scan_wait_minutes_check CHECK (scan_wait_minutes >= 0);
