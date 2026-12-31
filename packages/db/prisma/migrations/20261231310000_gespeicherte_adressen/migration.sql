-- ACCESS-NOTIFICATION-RECIPIENT-001
--
-- Adressen in Hinweisen, Lesezeichen und Versandaufträgen erscheinen als Link. Sie führen in die
-- Kanzleioberfläche (app.interne_adresse), Lesezeichen auch zu einer Quelle im Netz.
--
-- Vorhandene Zeilen mit anderer Adresse behalten ihren Text und verlieren den Link; die
-- Anwendung zeigt ihn bei Hinweisen schon bisher nicht. Versandaufträge entstehen nur mit
-- Kennungen in festen Pfaden, deshalb gilt die Bedingung dort nur für neue und geänderte.
BEGIN;

UPDATE public.notification SET href = NULL WHERE NOT app.interne_adresse('staff', href);
ALTER TABLE public.notification
  ADD CONSTRAINT notification_href_check CHECK (app.interne_adresse('staff', href));

UPDATE public.staff_bookmark SET href = NULL
 WHERE NOT (app.interne_adresse('staff', href) OR href ~* '^https?://[^\\\x01-\x20\x7f]+$');
ALTER TABLE public.staff_bookmark
  ADD CONSTRAINT staff_bookmark_href_check
  CHECK (app.interne_adresse('staff', href) OR href ~* '^https?://[^\\\x01-\x20\x7f]+$');

ALTER TABLE public.mail_outbox
  DROP CONSTRAINT mail_outbox_staff_href_check,
  ADD CONSTRAINT mail_outbox_staff_href_check
  CHECK (app.interne_adresse('staff', staff_href)) NOT VALID;

COMMIT;
