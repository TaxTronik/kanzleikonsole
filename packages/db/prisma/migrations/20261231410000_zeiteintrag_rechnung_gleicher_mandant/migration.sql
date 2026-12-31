-- ACCESS-TENANT-RLS-001, INV-TIME-ENTRY-CLAIM-001.
--
-- Der Fremdschlüssel des Zeiteintrags band nur die Kennung der Rechnung. Ob sie zum selben
-- Mandanten gehört, prüfte allein die Anwendung. Er umfasst jetzt Kanzlei und Mandant. Bei
-- einem Eintrag ohne Mandant prüfte PostgreSQL ihn nicht (MATCH SIMPLE); interne Zeit darf
-- deshalb keine Rechnung nennen.
--
-- Beim Löschen eines Entwurfs leert ON DELETE SET NULL nur invoice_id, der Mandant bleibt. Der
-- eindeutige Index für den Fremdschlüssel ersetzt invoice_tenant_id_client_id_idx, dessen
-- Spalten er vorn enthält.

-- Die Prüfung steht vor BEGIN: Scheitert sie in einer offenen Transaktion, zeigt `prisma
-- migrate deploy` nur „current transaction is aborted“ statt dieser Meldung. Umgehängt wird
-- nichts: Ob der Mandant oder die Abrechnung falsch ist, entscheidet die Kanzlei.
DO $$
DECLARE
  anzahl bigint;
BEGIN
  SELECT count(*) INTO anzahl
    FROM public.time_entry zeit
    JOIN public.invoice rechnung ON rechnung.id = zeit.invoice_id
   WHERE (zeit.tenant_id, zeit.client_id)
         IS DISTINCT FROM (rechnung.tenant_id, rechnung.client_id);
  IF anzahl > 0 THEN
    RAISE EXCEPTION 'Zeiteinträge auf der Rechnung eines anderen Mandanten oder ohne Mandanten: %.',
      anzahl
      USING ERRCODE = 'foreign_key_violation',
            HINT = 'Jeden Eintrag fachlich klären und den Mandanten berichtigen oder die Abrechnung lösen. Suche und Änderung nennt docs/operations/day-2-operations.md, Abschnitt „Abgebrochene Migration“.';
  END IF;
END
$$;

BEGIN;

LOCK TABLE public.invoice, public.time_entry IN ACCESS EXCLUSIVE MODE;

CREATE UNIQUE INDEX invoice_tenant_id_client_id_id_key
  ON public.invoice (tenant_id, client_id, id);
DROP INDEX public.invoice_tenant_id_client_id_idx;

ALTER TABLE public.time_entry
  DROP CONSTRAINT time_entry_invoice_id_fkey,
  ADD CONSTRAINT time_entry_invoice_id_fkey
    FOREIGN KEY (tenant_id, client_id, invoice_id)
    REFERENCES public.invoice (tenant_id, client_id, id)
    ON DELETE SET NULL (invoice_id),
  ADD CONSTRAINT time_entry_invoice_needs_client
    CHECK (invoice_id IS NULL OR client_id IS NOT NULL);

COMMIT;
