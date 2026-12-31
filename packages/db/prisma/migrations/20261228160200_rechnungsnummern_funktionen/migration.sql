-- INV-NUMBER-ALLOCATION-001 / ACCESS-CLIENT-MODE-001.
--
-- Der Nummernkreis gehört der Kanzlei, nicht dem Mandanten. Der Startwert eines Jahres
-- und die Prüfung „schon vergeben“ müssen deshalb auch Rechnungen von Mandanten zählen,
-- die die handelnde Person nicht öffnen darf. Sonst begänne die Folge zu niedrig und
-- jede weitere Anlage scheiterte an invoice_tenant_id_number_key. Heraus kommt nur die
-- nächste Nummer oder ein Ja/Nein.
BEGIN;

-- Vergibt die nächste Nummer des Rechnungsjahres. Gehört in die Transaktion der
-- Rechnungsanlage: Scheitert sie, rollt auch der Zähler zurück.
CREATE FUNCTION app.invoice_number_allocate(p_year integer)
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
REVOKE ALL ON FUNCTION app.invoice_number_allocate(integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.invoice_number_allocate(integer) TO taxtronik_app, taxtronik_owner;

-- Nur für den Upload einer Fremdrechnung; deren Recht ist INVOICE_SEND.
CREATE FUNCTION app.invoice_number_taken(p_number text)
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
REVOKE ALL ON FUNCTION app.invoice_number_taken(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.invoice_number_taken(text) TO taxtronik_app, taxtronik_owner;

COMMIT;
