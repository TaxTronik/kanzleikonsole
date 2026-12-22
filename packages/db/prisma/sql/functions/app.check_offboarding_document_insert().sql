CREATE OR REPLACE FUNCTION app.check_offboarding_document_insert()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'public', 'app', 'pg_temp'
AS $function$
DECLARE
 actor UUID:=app.current_actor_id();
 v_ids UUID[]; v_documents UUID[]; v_clean BOOLEAN[];
 d_ids UUID[]; d_tenants UUID[]; d_clients UUID[]; d_available BOOLEAN[]; d_sensitive BOOLEAN[]; d_payroll BOOLEAN[];
 bad RECORD;
BEGIN
 -- Der Abschluss derselben Übergabe wartet; die Fremdschlüsselprüfung hält hier schon KEY SHARE.
 PERFORM 1 FROM mandate_offboarding WHERE id IN (SELECT offboarding_id FROM inserted) ORDER BY id FOR NO KEY UPDATE;
 SELECT array_agg(v.id),array_agg(v.document_id),array_agg(v.scan_status='CLEAN' AND v.scan_completed_at IS NOT NULL)
  INTO v_ids,v_documents,v_clean
  FROM document_version v WHERE v.id=ANY(ARRAY(SELECT document_version_id FROM inserted));
 SELECT array_agg(d.id),array_agg(d.tenant_id),array_agg(d.client_id),
   array_agg(d.deleted_at IS NULL AND d.gwg_destroyed_at IS NULL AND d.gwg_destruction_requested_at IS NULL),
   array_agg(d.classification IN('GWG_EVIDENCE','PERSONNEL','STAFF_PRIVATE') OR d.requires_payroll_access),
   array_agg(d.classification='PERSONNEL' OR d.requires_payroll_access)
  INTO d_ids,d_tenants,d_clients,d_available,d_sensitive,d_payroll
  FROM document d WHERE d.id=ANY(v_documents);
 SELECT bool_or(run.tenant_id IS DISTINCT FROM i.tenant_id OR d.tenant_id IS DISTINCT FROM i.tenant_id OR d.client_id IS DISTINCT FROM run.client_id) AS evidence,
   bool_or(run.completed_at IS NOT NULL) AS completed,
   bool_or(i.approved_by IS DISTINCT FROM actor OR i.approved_at IS NULL OR length(run.recipient)<10) AS release,
   bool_or((v.clean AND d.available) IS NOT TRUE) AS unavailable,
   bool_or(d.sensitive AND NOT i.sensitive_approved) AS sensitive,
   array_agg(DISTINCT i.tenant_id) AS tenants,
   array_agg(DISTINCT i.tenant_id) FILTER (WHERE d.payroll) AS payroll_tenants
  INTO bad
  FROM inserted i
  LEFT JOIN mandate_offboarding run ON run.id=i.offboarding_id
  LEFT JOIN unnest(v_ids,v_documents,v_clean) AS v(id,document_id,clean) ON v.id=i.document_version_id
  LEFT JOIN unnest(d_ids,d_tenants,d_clients,d_available,d_sensitive,d_payroll) AS d(id,tenant_id,client_id,available,sensitive,payroll) ON d.id=v.document_id;
 IF bad.evidence THEN RAISE EXCEPTION 'Invalid handover evidence'; END IF;
 IF bad.completed THEN RAISE EXCEPTION 'completed handover is immutable'; END IF;
 IF bad.release OR EXISTS(SELECT 1 FROM unnest(bad.tenants) AS t(id) WHERE NOT EXISTS(SELECT 1 FROM staff_user s JOIN staff_role r ON r.staff_user_id=s.id WHERE s.id=actor AND s.tenant_id=t.id AND s.active AND r.role IN('ADMIN','PARTNER'))) THEN RAISE EXCEPTION 'explicit staff release required'; END IF;
 IF bad.unavailable THEN RAISE EXCEPTION 'release document unavailable'; END IF;
 IF bad.sensitive THEN RAISE EXCEPTION 'additional sensitive release required'; END IF;
 IF EXISTS(SELECT 1 FROM unnest(bad.payroll_tenants) AS t(id) WHERE NOT app.expansion_staff_permission(t.id,actor,'PAYROLL_MANAGE')) THEN RAISE EXCEPTION 'payroll access required'; END IF;
 RETURN NULL;
END $function$;
