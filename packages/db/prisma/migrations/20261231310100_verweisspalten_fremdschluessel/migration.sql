-- ACCESS-TENANT-RLS-001.
--
-- Diese Spalten nennen genau eine Zeile einer bekannten Tabelle, hatten aber keinen
-- Fremdschlüssel und nahmen deshalb jede Kennung an. Ob die handelnde Person das Ziel sehen
-- darf, prüft der Trigger _verweis_sichtbar.
--
-- Ohne Fremdschlüssel bleiben drei Spalten, deren Ziel planmäßig verschwindet:
--   - form_submission.request_id: Löscht die Aufbewahrung die Anforderung, hält die Kennung ein
--     nicht abgegebenes Formular gesperrt (dsgvo-retention).
--   - tax_notice.deadline_id, workflow_n8n_dispatch.outbox_id: Die Umplanung löscht Fristen, die
--     Aufbewahrung Versandereignisse. ON DELETE SET NULL änderte dabei die verweisende Zeile, und
--     ein Bescheid aus der Zeit vor den heutigen Nachweispflichten ließe das nicht zu. Niemand
--     liest den toten Verweis.
--
-- Löschen: Das Ziel bleibt, solange ein Nachweis darauf zeigt (NO ACTION). Personal und Kontakte
-- werden deaktiviert oder anonymisiert, nie einzeln gelöscht. Nur mit der ganzen Kanzlei
-- verschwinden sie; Mitgliedschaft und Zuständigkeit im Ablauf folgen dabei dem Konto, weil sie
-- nicht selbst an der Kanzlei hängen.
--
-- Zeigt ein Verweis heute schon ins Leere, bleibt er stehen: Die Angabe ist Teil eines
-- Nachweises, und nur die Kanzlei kann sie klären. Der Fremdschlüssel gilt dann für neue und
-- geänderte Werte (NOT VALID); `./taxtronik doctor` nennt Spalte und Anzahl.
BEGIN;

LOCK TABLE public.client_contact, public.document, public.dsgvo_export,
  public.dsgvo_request, public.inbound_attachment, public.phone_note,
  public.power_of_attorney, public.risk_marking, public.staff_user,
  public.workflow_instance_member, public.workflow_item
  IN SHARE ROW EXCLUSIVE MODE;

CREATE INDEX dsgvo_request_result_document_idx ON public.dsgvo_request (result_document_id);
CREATE INDEX inbound_attachment_document_idx ON public.inbound_attachment (document_id);
CREATE INDEX power_of_attorney_document_idx ON public.power_of_attorney (document_id);

ALTER TABLE public.dsgvo_export
  ADD CONSTRAINT dsgvo_export_contact_fkey
    FOREIGN KEY (contact_id) REFERENCES public.client_contact (id) NOT VALID;
ALTER TABLE public.dsgvo_request
  ADD CONSTRAINT dsgvo_request_result_document_fkey
    FOREIGN KEY (result_document_id) REFERENCES public.document (id) NOT VALID;
ALTER TABLE public.inbound_attachment
  ADD CONSTRAINT inbound_attachment_document_fkey
    FOREIGN KEY (document_id) REFERENCES public.document (id) NOT VALID;
ALTER TABLE public.phone_note
  ADD CONSTRAINT phone_note_forward_to_staff_fkey
    FOREIGN KEY (forward_to_staff) REFERENCES public.staff_user (id) NOT VALID;
ALTER TABLE public.power_of_attorney
  ADD CONSTRAINT power_of_attorney_document_fkey
    FOREIGN KEY (document_id) REFERENCES public.document (id) NOT VALID,
  ADD CONSTRAINT power_of_attorney_signer_contact_fkey
    FOREIGN KEY (signer_contact_id) REFERENCES public.client_contact (id) NOT VALID;
ALTER TABLE public.risk_marking
  ADD CONSTRAINT risk_marking_verantwortlich_fkey
    FOREIGN KEY (verantwortlich_id) REFERENCES public.staff_user (id) NOT VALID;
ALTER TABLE public.workflow_instance_member
  ADD CONSTRAINT wf_instance_member_staff_fk
    FOREIGN KEY (staff_id) REFERENCES public.staff_user (id) ON DELETE CASCADE NOT VALID;
ALTER TABLE public.workflow_item
  ADD CONSTRAINT workflow_item_assignee_staff_fkey
    FOREIGN KEY (assignee_staff_id) REFERENCES public.staff_user (id) ON DELETE SET NULL NOT VALID;

DO $$
DECLARE
  verweis record;
BEGIN
  FOR verweis IN
    SELECT conrelid::regclass AS tabelle, conname
      FROM pg_constraint WHERE contype = 'f' AND NOT convalidated
  LOOP
    BEGIN
      EXECUTE format('ALTER TABLE %s VALIDATE CONSTRAINT %I', verweis.tabelle, verweis.conname);
    EXCEPTION WHEN foreign_key_violation THEN
      NULL; -- Bleibt NOT VALID.
    END;
  END LOOP;
END
$$;

COMMIT;
