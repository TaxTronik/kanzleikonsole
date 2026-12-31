-- Fachkatalog: DOC-UPLOAD-JOURNAL-001, ACCESS-NOTIFICATION-RECIPIENT-001
--
-- Hinweis an die Kanzlei, wenn der Worker eine Datei aus dem Portal abweist. Der Mandant hat sie da
-- schon abgesendet; ohne Hinweis gälte etwa eine Anforderung als beantwortet, obwohl die Datei fehlt.
-- Allein in dieser Migration: PostgreSQL darf einen neuen Enum-Wert erst nach dem Commit verwenden.
BEGIN;

ALTER TYPE public.notification_kind ADD VALUE IF NOT EXISTS 'UPLOAD_REJECTED';

COMMIT;
