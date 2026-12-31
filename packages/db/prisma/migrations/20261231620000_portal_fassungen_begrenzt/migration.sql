-- ACCESS-TENANT-RLS-001: Ein Dokument aus dem Portal hat höchstens 100 Fassungen.
--
-- Zum Beleg eines offenen Formulars durfte ein Kontakt beliebig viele Fassungen anlegen. Wo die
-- Anwendung zu mehreren Dokumenten nur die neueste Fassung braucht, lädt Prisma alle und wirft den
-- Rest im Prozess weg: 50.000 Fassungen mit langem Dateityp beendeten die Kanzlei bei jedem Aufruf der
-- Akte und das Portal bei jedem Aufruf der Dokumente. (document_id, version_no) ist eindeutig, mit dem
-- Bereich der Nummern steht deshalb auch die Anzahl fest. Regulär entsteht eine weitere Fassung nur,
-- wenn ein zurückgegebenes Formular eine neue Datei bekommt.
--
-- Eine Fassung besteht aus Kennungen, Ablageort und Dateityp; dafür reichen 4 KiB statt 32.
-- Vorhandene Zeilen bleiben, wie sie sind.
--
-- Rücknahme: Policy aus 20261230234900 und Trigger aus 20261231600000 wiederherstellen.
--
-- Kanonische Quellen (docs/development/kanonische-sql-quellen.md):
--   geändert: policies/document_version.document_version_contact_insert.sql
--   geändert: triggers/document_version._portalzeile_groesse.sql
BEGIN;

ALTER POLICY document_version_contact_insert ON public.document_version
  WITH CHECK (
    (SELECT app.current_actor_type()) = 'CLIENT_CONTACT'
    AND created_by_id = (SELECT app.current_actor_id())
    AND scan_status = 'PENDING'
    AND num_nonnulls(scan_completed_at, storage_version_id) = 0
    AND NOT immutable
    AND version_no BETWEEN 1 AND 100
    AND app.kontakt_speicherort_frei(storage_bucket, storage_key)
    AND EXISTS (
      SELECT 1 FROM public.document parent
       WHERE parent.id = document_version.document_id
         AND document_version.storage_bucket
           = CASE WHEN parent.classification = 'GENERAL' THEN 'general' ELSE 'gobd' END
         AND ((document_version.version_no = 1
             AND parent.origin IN ('PORTAL_UPLOAD', 'PORTAL_ASSISTANCE'))
           OR EXISTS (SELECT 1 FROM public.form_submission formular
                       WHERE formular.id = parent.form_submission_id
                         AND formular.status IN ('PENDING', 'DRAFT'))))
  );

CREATE OR REPLACE TRIGGER _portalzeile_groesse BEFORE INSERT OR UPDATE ON public.document_version
  FOR EACH ROW WHEN (SESSION_USER = 'taxtronik_portal')
  EXECUTE FUNCTION app.guard_portalzeile_groesse(4096);

COMMIT;
