-- FIBU-AKTEUR-001 / FIBU-NACHWEIS-001 / ACCESS-CLIENT-MODE-001.
--
-- Ein Prüferkonto hat nie Zugriff auf Mandanten. Was es sehen darf, entscheidet fibu
-- anhand der Freigabe; die Konsole ergänzt nur Mandantennamen, Titel und Dateien der
-- Belege. Dafür braucht es genau diese drei Funktionen und sonst keine Mandantendaten.
--
-- Die Freigabe selbst kennt die Datenbank der Konsole nicht; sie prüft der Server vor
-- jedem Aufruf bei fibu. Die Funktionen sind die zweite Schranke: Kanzleipersonen,
-- Portal und Systemprozesse erhalten nichts, ein Prüferkonto nur Dokumente mit offener
-- Bindung an fibu beim angefragten Mandanten.
BEGIN;

-- Baustein, für die Anwendung nicht ausführbar: Kanzlei des handelnden aktiven
-- Prüferkontos, sonst NULL.
CREATE FUNCTION app.fibu_auditor_tenant()
 RETURNS uuid
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET row_security TO 'off'
AS $function$
  SELECT staff.tenant_id
    FROM public.staff_user staff
   WHERE app.current_actor_type() = 'STAFF'
     AND staff.id = app.current_actor_id()
     AND staff.tenant_id = app.current_tenant_id()
     AND staff.active
     AND staff.account_kind = 'FIBU_AUDITOR'
$function$;
REVOKE ALL ON FUNCTION app.fibu_auditor_tenant() FROM PUBLIC;

-- Namen der angefragten Mandanten; anonymisierte fehlen.
CREATE FUNCTION app.fibu_auditor_clients(p_client_ids uuid[])
 RETURNS TABLE(client_id uuid, client_name text)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET row_security TO 'off'
AS $function$
  SELECT client.id, client.name::text
    FROM public.client client
   WHERE client.tenant_id = app.fibu_auditor_tenant()
     AND client.id = ANY (p_client_ids)
     AND client.anonymized_at IS NULL
$function$;
REVOKE ALL ON FUNCTION app.fibu_auditor_clients(uuid[]) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.fibu_auditor_clients(uuid[]) TO taxtronik_app, taxtronik_owner;

-- Offene Bindungen des Mandanten zu Dokumenten der Konsole oder zu Abholungen, die fibu
-- unter eigener Dokument-ID führt (Ausgangsrechnungen, Exportarchive). Gelöschte
-- Dokumente und Lohnunterlagen fehlen.
CREATE FUNCTION app.fibu_auditor_documents(
  p_client_id uuid, p_document_ids uuid[], p_abholung_ids uuid[])
 RETURNS TABLE(document_id uuid, document_version_id uuid, abholung_id uuid, title text)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET row_security TO 'off'
AS $function$
  SELECT document.id, reference.document_version_id, reference.fibu_abholung_id,
         document.title::text
    FROM public.fibu_document_reference reference
    JOIN public.document document
      ON document.id = reference.document_id
     AND document.tenant_id = reference.tenant_id
     AND document.client_id = reference.client_id
    JOIN public.client client ON client.id = reference.client_id
   WHERE reference.tenant_id = app.fibu_auditor_tenant()
     AND reference.client_id = p_client_id
     AND reference.released_at IS NULL
     AND (reference.document_id = ANY (p_document_ids)
          OR reference.fibu_abholung_id = ANY (p_abholung_ids))
     AND document.deleted_at IS NULL
     AND NOT document.requires_payroll_access
     AND client.anonymized_at IS NULL
$function$;
REVOKE ALL ON FUNCTION app.fibu_auditor_documents(uuid, uuid[], uuid[]) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.fibu_auditor_documents(uuid, uuid[], uuid[])
  TO taxtronik_app, taxtronik_owner;

-- Angaben zum Ausliefern genau der gebundenen Fassung. Ist sie nicht mehr die neueste
-- oder nicht offen gebunden, gibt es keine Zeile.
CREATE FUNCTION app.fibu_auditor_document_version(
  p_client_id uuid, p_document_id uuid, p_version_id uuid)
 RETURNS TABLE(
  document_id uuid, title text, document_mime_type text, classification text,
  storage_bucket text, storage_key text, storage_version_id text, version_mime_type text,
  sha256 bytea, size_bytes bigint, scan_status text, scan_completed_at timestamp)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET row_security TO 'off'
AS $function$
  SELECT document.id, document.title::text, document.mime_type::text,
         document.classification::text, version.storage_bucket, version.storage_key,
         version.storage_version_id, version.mime_type, version.sha256, version.size_bytes,
         version.scan_status, version.scan_completed_at
    FROM app.fibu_auditor_documents(p_client_id, ARRAY[p_document_id], '{}') bound
    JOIN public.document document ON document.id = bound.document_id
    JOIN public.document_version version
      ON version.id = bound.document_version_id AND version.document_id = document.id
   WHERE version.id = p_version_id
     AND NOT EXISTS (
       SELECT 1 FROM public.document_version newer
        WHERE newer.document_id = document.id AND newer.version_no > version.version_no
     )
   LIMIT 1
$function$;
REVOKE ALL ON FUNCTION app.fibu_auditor_document_version(uuid, uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.fibu_auditor_document_version(uuid, uuid, uuid)
  TO taxtronik_app, taxtronik_owner;

COMMIT;
