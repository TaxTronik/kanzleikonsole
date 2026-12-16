-- Fachkatalog: FIBU-DIENST-001 (Entwurf). fibu-Rechte der Konsole (F5, ADR 0016):
-- erfassen (FIBU_BOOK), festschreiben (FIBU_POST), verwalten (FIBU_ADMIN). Die
-- Konsole bestätigt sie fibu als `rechte` (RECHT_AUS_BERECHTIGUNG im Vertrag);
-- ADMIN und PARTNER haben sie wie jedes Einzelrecht implizit.
-- Enum-Erweiterungen stehen bewusst in einer eigenen Migration: PostgreSQL darf
-- neue Enum-Werte erst nach dem Commit sicher in Funktionen verwenden.
-- Quelle: 76ca3380, Migration 20261216120000_fibu_permissions.
ALTER TYPE public.staff_permission_name
  ADD VALUE IF NOT EXISTS 'FIBU_BOOK';

ALTER TYPE public.staff_permission_name
  ADD VALUE IF NOT EXISTS 'FIBU_POST';

ALTER TYPE public.staff_permission_name
  ADD VALUE IF NOT EXISTS 'FIBU_ADMIN';
