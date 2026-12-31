-- SP-07: Die App-Rolle hatte über GRANT ... ON ALL TABLES und die Standardrechte
-- alle Rechte am Migrationsprotokoll von Prisma. Sie braucht keines davon; mit
-- ihnen ließe sich eine Migration als bereits ausgeführt eintragen. Geschrieben wird
-- das Protokoll nur von der Migrationsrolle; taxtronik_owner liest es weiter, weil
-- pg_dump das für die Sicherung braucht (20261006160000).
--
-- In der Schattendatenbank von `prisma migrate diff` fehlt die Tabelle.
DO $$
BEGIN
  IF to_regclass('public._prisma_migrations') IS NOT NULL THEN
    REVOKE ALL ON public._prisma_migrations FROM taxtronik_app;
  END IF;
END
$$;
