CREATE OR REPLACE FUNCTION app.check_mandate_artifact_source_insert()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'public', 'app', 'pg_temp'
AS $function$
DECLARE
 v_ids UUID[]; v_documents UUID[]; v_hashes TEXT[];
 d_ids UUID[]; d_tenants UUID[]; d_clients UUID[];
BEGIN
 SELECT array_agg(v.id),array_agg(v.document_id),array_agg(encode(v.sha256,'hex')) INTO v_ids,v_documents,v_hashes
  FROM document_version v WHERE v.id=ANY(ARRAY(SELECT document_version_id FROM inserted));
 SELECT array_agg(d.id),array_agg(d.tenant_id),array_agg(d.client_id) INTO d_ids,d_tenants,d_clients
  FROM document d WHERE d.id=ANY(v_documents);
 IF EXISTS(SELECT 1 FROM inserted i
   LEFT JOIN mandate_artifact a ON a.id=i.artifact_id
   LEFT JOIN unnest(v_ids,v_documents,v_hashes) AS v(id,document_id,hash) ON v.id=i.document_version_id
   LEFT JOIN unnest(d_ids,d_tenants,d_clients) AS d(id,tenant_id,client_id) ON d.id=v.document_id
  WHERE (a.tenant_id=d.tenant_id AND a.client_id=d.client_id AND v.hash=i.source_hash) IS NOT TRUE) THEN RAISE EXCEPTION 'invalid artifact source'; END IF;
 IF EXISTS(SELECT 1 FROM mandate_artifact a WHERE a.id IN(SELECT artifact_id FROM inserted) AND (a.status<>'RESERVED' OR a.document_id IS NOT NULL OR a.document_version_id IS NOT NULL)) THEN RAISE EXCEPTION 'artifact sources must be bound before upload'; END IF;
 RETURN NULL;
END $function$;
