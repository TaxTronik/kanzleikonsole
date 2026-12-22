-- Fachkatalog: MAIL-INBOX-001
--
-- Kürzung des angezeigten Mailtexts kennzeichnen. Der Postfachabruf speichert
-- höchstens 20.000 Zeichen (packages/mail/src/imap.ts, BODY_TEXT_MAX); längere
-- Texte wurden bisher ohne Hinweis abgeschnitten. body_truncated hält fest,
-- dass im Postfach mehr steht als im Eingangskorb.
--
-- Bestand: Der Abruf hat genau bei 20.000 UTF-16-Einheiten abgeschnitten.
-- Zeichen außerhalb der BMP zählen dort doppelt, in char_length einfach. Ein
-- Text mit zufällig genau dieser Länge wird mitgekennzeichnet; der Hinweis
-- verweist dann auf ein Original mit demselben Inhalt.
BEGIN;

ALTER TABLE "inbound_message"
  ADD COLUMN "body_truncated" BOOLEAN NOT NULL DEFAULT false;

UPDATE "inbound_message"
   SET "body_truncated" = true
 WHERE char_length("body_text") BETWEEN 10000 AND 20000
   AND char_length("body_text")
       + char_length(regexp_replace("body_text", '[^\U00010000-\U0010FFFF]', '', 'g')) = 20000;

COMMIT;
