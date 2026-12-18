-- Fachkatalog: FIBU-AKTEUR-001, ACCESS-STAFF-PERMISSION-001 (Entwürfe).
--
-- Einzelrecht „Prüferkonten verwalten“ (E18, Prüfbericht
-- docs/reviews/2026-12-17-fibu-abschluss.md, K-R17; Entscheidung Rey vom
-- 18.12.2026): Prüferkonten legt nur die Leitung an; sie kann das als Recht
-- Mitgliedern der Konsole zuweisen. ADMIN und PARTNER haben es wie jedes
-- Einzelrecht implizit (hasStaffPermission, app.expansion_staff_permission).
-- Das fibu-Recht „verwalten“ (FIBU_ADMIN) genügt für ein neues Prüferkonto
-- nicht mehr.
--
-- Übergang: Diese Migration vergibt das Recht niemandem. ADMIN und PARTNER
-- behalten alles; Personen nur mit FIBU_ADMIN legen kein neues Prüferkonto
-- mehr an (das ist der Zweck von E18), Freigaben für vorhandene Prüferkonten
-- erteilen sie weiter. Die Leitung weist das Recht in der Benutzerverwaltung zu.
--
-- Eigene Migration für den Enum-Wert: PostgreSQL darf neue Enum-Werte erst
-- nach dem Commit sicher verwenden (Muster 20261216180000_fibu_permissions).
ALTER TYPE public.staff_permission_name
  ADD VALUE IF NOT EXISTS 'FIBU_AUDITOR_MANAGE';
