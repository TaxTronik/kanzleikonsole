-- ACCESS-TENANT-RLS-001.
--
-- Wer eine festgeschriebene Zeile löschen und neu anlegen darf, umgeht den Schutz vor
-- Änderungen. Diese Tabellen haben keinen Lösch-Trigger, und weder Web noch Worker noch
-- eine Datenbankfunktion löscht dort. Kaskaden beim Löschen eines Mandanten oder einer
-- Kanzlei führt PostgreSQL mit den Rechten des Tabelleneigentümers aus; sie bleiben.
REVOKE DELETE ON
  public.client_interaction,
  public.dsgvo_request,
  public.form_submission,
  public.payroll_intake,
  public.power_of_attorney,
  public.tax_notice
FROM taxtronik_app;
