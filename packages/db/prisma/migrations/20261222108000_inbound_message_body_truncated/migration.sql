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
--
-- Aufwand: Die Dienste laufen während der Migration weiter. Die Bestandstexte
-- werden deshalb vor dem ALTER TABLE geprüft, das den Eingangskorb bis zum
-- COMMIT sperrt. octet_length liest die Länge ohne den Text zu entpacken:
-- 20.000 UTF-16-Einheiten belegen in UTF-8 zwischen 20.000 und 60.000 Byte.
BEGIN;

CREATE TEMP TABLE "inbound_message_cut" ON COMMIT DROP AS
SELECT "id"
  FROM "inbound_message"
 WHERE octet_length("body_text") BETWEEN 20000 AND 60000
   AND char_length("body_text") <= 20000
   AND char_length("body_text")
       + regexp_count("body_text", '[\U00010000-\U0010FFFF]') = 20000;

ALTER TABLE "inbound_message"
  ADD COLUMN "body_truncated" BOOLEAN NOT NULL DEFAULT false;

UPDATE "inbound_message" message
   SET "body_truncated" = true
  FROM "inbound_message_cut" cut
 WHERE message."id" = cut."id";

COMMIT;
