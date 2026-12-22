-- ACCESS-NOTIFICATION-RECIPIENT-001: Lesewege der Hinweise.
--
-- Glocke, Dashboard-Kachel und Übersicht zeigen die neuesten Hinweise. PostgreSQL
-- las und sortierte dafür den Bestand des ganzen Aufbewahrungsjahres und rief die
-- Zugriffsprüfungen der Policies für jede Zeile auf.
--
--   * Index (tenant_id, staff_id, created_at DESC): Eigene und kanzleiweite Hinweise
--     werden getrennt gelesen; das Lesen endet jeweils nach den angezeigten Zeilen.
--     Bisher gab es keinen Index in Zeitreihenfolge über alle Lesestände.
--   * notification_select und notification_update unterscheiden die Akteursart mit
--     CASE. Den Vergleich einer Funktion mit einer Konstanten schätzt der Planer auf
--     ein halbes Prozent der Zeilen; er rechnete deshalb mit weniger Treffern als
--     angezeigten Einträgen und las trotz Index alles.
--   * Akteursart und Aktivstatus hängen nicht von der Zeile ab und werden als
--     (SELECT ...) einmal je Anweisung geprüft.
--
-- Bedingungen und sichtbare Zeilen bleiben unverändert: SYSTEM alle Hinweise des
-- Tenants, STAFF eigene und kanzleiweite mit aktuellem Zugriff, alle anderen keine.
BEGIN;

CREATE INDEX "notification_tenant_id_staff_id_created_at_idx"
  ON public."notification" ("tenant_id", "staff_id", "created_at" DESC);

DROP POLICY "notification_select" ON public."notification";

CREATE POLICY "notification_select"
  ON public."notification"
  FOR SELECT
  USING (
    "tenant_id" = app.current_tenant_id()
    AND CASE (SELECT app.current_actor_type())
      WHEN 'SYSTEM' THEN TRUE
      WHEN 'STAFF' THEN
        (SELECT app.notification_staff_actor_is_active(
          app.current_tenant_id(),
          app.current_actor_id()
        ))
        AND ("staff_id" IS NULL OR "staff_id" = app.current_actor_id())
        AND (
          (
            "client_id" IS NULL
            AND app.notification_neutral_scope_is_valid(
              "tenant_id",
              "resource_type",
              "resource_id"
            )
          )
          OR (
            app.notification_resource_matches_client(
              "tenant_id",
              "resource_type",
              "resource_id",
              "client_id"
            )
            AND app.notification_staff_can_access_client(
              "tenant_id",
              app.current_actor_id(),
              "client_id"
            )
          )
        )
      ELSE FALSE
    END
  );

DROP POLICY "notification_update" ON public."notification";

CREATE POLICY "notification_update"
  ON public."notification"
  FOR UPDATE
  USING (
    "tenant_id" = app.current_tenant_id()
    AND CASE (SELECT app.current_actor_type())
      WHEN 'SYSTEM' THEN TRUE
      WHEN 'STAFF' THEN
        (SELECT app.notification_staff_actor_is_active(
          app.current_tenant_id(),
          app.current_actor_id()
        ))
        AND ("staff_id" IS NULL OR "staff_id" = app.current_actor_id())
        AND (
          (
            "client_id" IS NULL
            AND app.notification_neutral_scope_is_valid(
              "tenant_id",
              "resource_type",
              "resource_id"
            )
          )
          OR (
            app.notification_resource_matches_client(
              "tenant_id",
              "resource_type",
              "resource_id",
              "client_id"
            )
            AND app.notification_staff_can_access_client(
              "tenant_id",
              app.current_actor_id(),
              "client_id"
            )
          )
        )
      ELSE FALSE
    END
  )
  WITH CHECK (
    "tenant_id" = app.current_tenant_id()
    AND CASE (SELECT app.current_actor_type())
      WHEN 'SYSTEM' THEN TRUE
      WHEN 'STAFF' THEN
        (SELECT app.notification_staff_actor_is_active(
          app.current_tenant_id(),
          app.current_actor_id()
        ))
        AND ("staff_id" IS NULL OR "staff_id" = app.current_actor_id())
        AND (
          (
            "client_id" IS NULL
            AND app.notification_neutral_scope_is_valid(
              "tenant_id",
              "resource_type",
              "resource_id"
            )
          )
          OR (
            app.notification_resource_matches_client(
              "tenant_id",
              "resource_type",
              "resource_id",
              "client_id"
            )
            AND app.notification_staff_can_access_client(
              "tenant_id",
              app.current_actor_id(),
              "client_id"
            )
          )
        )
      ELSE FALSE
    END
  );

COMMIT;
