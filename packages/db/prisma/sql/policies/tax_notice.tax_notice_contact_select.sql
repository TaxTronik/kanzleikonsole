CREATE POLICY tax_notice_contact_select ON public.tax_notice
  AS PERMISSIVE
  FOR SELECT
  TO PUBLIC
  USING (((tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id)) AND (client_id = ( SELECT app.contact_open_client_id() AS contact_open_client_id)) AND ((EXISTS ( SELECT 1
   FROM public.tax_filing erklaerung
  WHERE ((erklaerung.id = tax_notice.filing_id) AND erklaerung.shared_with_client))) OR (EXISTS ( SELECT 1
   FROM public.client_interaction rueckfrage
  WHERE ((rueckfrage.kind = 'NOTICE'::text) AND (rueckfrage.source_id = tax_notice.id)))))));
