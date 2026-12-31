-- Rücknahme zu 20261230233400_zustaendigkeit_anlage_als_menge: eigene Mandanten wieder als Liste.
-- Wer welche Zeile sieht, ändert sich weder durch die Migration noch durch die Rücknahme.
BEGIN;

ALTER POLICY client_responsibility_staff_system_select ON public.client_responsibility
  USING (((tenant_id = (SELECT app.current_tenant_id())) AND
CASE (SELECT app.client_scope())
    WHEN 'ALL'::text THEN true
    WHEN 'EXCEPT'::text THEN (client_id <> ALL ((SELECT app.client_scope_list())::uuid[]))
    WHEN 'ONLY'::text THEN (client_id = ANY ((SELECT app.client_scope_list())::uuid[]))
    ELSE false
END));

ALTER POLICY portal_inbox_attachment_staff_select ON public.portal_inbox_attachment
  USING (((tenant_id = (SELECT app.current_tenant_id())) AND (SELECT app.staff_has_permission('PORTAL_INBOX_MANAGE'::text)) AND
CASE (SELECT app.client_scope())
    WHEN 'ALL'::text THEN true
    WHEN 'EXCEPT'::text THEN (client_id <> ALL ((SELECT app.client_scope_list())::uuid[]))
    WHEN 'ONLY'::text THEN (client_id = ANY ((SELECT app.client_scope_list())::uuid[]))
    ELSE false
END));

COMMIT;
