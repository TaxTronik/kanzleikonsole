-- ACCESS-TENANT-RLS-001.
--
-- Fortsetzung von 20261228130700_nachweise_ohne_loeschrecht: Auch an diesen Tabellen hält
-- ein Trigger Angaben beim Ändern fest, das Löschen verhinderte er nicht. Weder Web noch
-- Worker löscht dort. Vernichtung und Aufräumen laufen über Funktionen mit Eigentümerrecht
-- (app.destroy_gwg_document_versions, app.purge_gwg_person_anchors), Kaskaden mit den Rechten
-- des Tabelleneigentümers; beides bleibt.
REVOKE DELETE ON
  public.client,
  public.client_assistance_case,
  public.client_assistance_output,
  public.gwg_person_anchor,
  public.payroll_export,
  public.portal_inbox_message,
  public.portal_inbox_thread,
  public.portal_inbox_upload_batch,
  public.year_end_campaign,
  public.year_end_campaign_entry
FROM taxtronik_app;
