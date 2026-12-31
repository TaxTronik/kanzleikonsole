CREATE OR REPLACE FUNCTION app.invoice_number_taken(p_number text)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET row_security TO 'off'
AS $function$
DECLARE
  v_tenant_id UUID := app.current_tenant_id();
BEGIN
  IF app.expansion_staff_permission(v_tenant_id, app.current_actor_id(), 'INVOICE_SEND') IS NOT TRUE THEN
    RAISE EXCEPTION 'INVOICE_NUMBER_FORBIDDEN: Fremde Rechnungsnummern prüft nur, wer Rechnungen versenden darf.'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN EXISTS (
    SELECT 1 FROM public.invoice invoice
     WHERE invoice.tenant_id = v_tenant_id AND invoice.number = p_number
  );
END;
$function$;
