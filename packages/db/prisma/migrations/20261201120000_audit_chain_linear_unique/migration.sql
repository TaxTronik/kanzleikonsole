-- =============================================================================
-- AUDIT-HASH-CHAIN-001: genau ein Nachfolger je Kettenglied.
--
-- EvidenceService.record() serialisiert Schreiber je Tenant per Advisory-Lock
-- und liest danach den Vorgänger-Hash. Unter READ COMMITTED sieht dieses
-- Statement den Commit des vorigen Schreibers. Unter REPEATABLE READ und
-- SERIALIZABLE steht der Snapshot seit dem ersten Statement der Transaktion
-- fest: Ein Schreiber las dort die alte Spitze und hängte ein zweites Glied an
-- denselben Vorgänger (Code-Sweep vom 01.12.2026). Die Kettenprüfung meldete
-- danach dauerhaft einen Bruch.
--
-- Der eindeutige Index macht die lineare Vorgängerfolge zur Datenbank-
-- Invariante. Der Schreiber mit veraltetem Snapshot scheitert mit SQLSTATE
-- 23505 bzw. 40001; withTenantContext wiederholt solche Transaktionen.
--
-- Eine bereits verzweigte Kette lässt sich nicht stillschweigend heilen. Die
-- Migration bricht dann mit den betroffenen Tenants ab, bevor sich etwas
-- ändert. Vorgehen: docs/operations/audit-kette-verzweigt.md.
--
-- Aufwand beim Deploy: CREATE UNIQUE INDEX sperrt Schreibzugriffe auf
-- audit_log während des Aufbaus (Schreiber sind beim Deploy gestoppt). Je
-- Ereignis kommt ein B-Tree-Eintrag über (uuid, 32 Byte) hinzu.
-- =============================================================================
BEGIN;

DO $$
DECLARE
  betroffene text;
BEGIN
  SELECT string_agg(tenant_id::text || ' (' || anzahl || ')', ', ' ORDER BY tenant_id)
    INTO betroffene
    FROM (
      SELECT tenant_id, count(*) AS anzahl
        FROM (
          SELECT tenant_id, prev_hash
            FROM audit_log
           GROUP BY tenant_id, prev_hash
          HAVING count(*) > 1
        ) doppelt
       GROUP BY tenant_id
    ) je_tenant;

  IF betroffene IS NOT NULL THEN
    RAISE EXCEPTION
      'Audit-Kette verzweigt (AUDIT-HASH-CHAIN-001): mehrere Einträge mit demselben prev_hash bei Tenant (Anzahl Vorgänger): %',
      betroffene
      USING HINT = 'Kette vor dem Upgrade prüfen: docs/operations/audit-kette-verzweigt.md';
  END IF;
END
$$;

CREATE UNIQUE INDEX "audit_log_tenant_id_prev_hash_key"
  ON "audit_log" ("tenant_id", "prev_hash");

COMMIT;
