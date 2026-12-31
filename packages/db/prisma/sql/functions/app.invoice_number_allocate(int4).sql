CREATE OR REPLACE FUNCTION app.invoice_number_allocate(p_year integer)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET row_security TO 'off'
AS $function$
DECLARE
  v_tenant_id UUID := app.current_tenant_id();
  v_muster TEXT := '^' || p_year || '-(\d+)$';
  v_nummer INTEGER;
BEGIN
  IF app.expansion_staff_permission(v_tenant_id, app.current_actor_id(), 'INVOICE_MANAGE') IS NOT TRUE THEN
    RAISE EXCEPTION 'INVOICE_NUMBER_FORBIDDEN: Rechnungsnummern vergibt nur, wer Rechnungen anlegen darf.'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  -- Gleichzeitige Anlagen desselben Jahres nacheinander; löst sich mit der Transaktion.
  PERFORM pg_advisory_xact_lock(hashtextextended('invoice-no:' || v_tenant_id || ':' || p_year, 0));
  INSERT INTO public.invoice_number_seq (tenant_id, year, last_no)
  VALUES (v_tenant_id, p_year, COALESCE((
    SELECT max(substring(invoice.number FROM v_muster)::integer)
      FROM public.invoice invoice
     WHERE invoice.tenant_id = v_tenant_id AND invoice.number ~ v_muster
  ), 0))
  ON CONFLICT (tenant_id, year) DO NOTHING;
  UPDATE public.invoice_number_seq seq
     SET last_no = seq.last_no + 1
   WHERE seq.tenant_id = v_tenant_id AND seq.year = p_year
  RETURNING seq.last_no INTO STRICT v_nummer;
  RETURN v_nummer;
END;
$function$;
