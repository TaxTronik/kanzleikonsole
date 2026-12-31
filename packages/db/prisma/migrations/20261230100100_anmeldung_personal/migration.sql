-- ACCESS-TENANT-RLS-001 / AUDIT-HASH-CHAIN-001: Anmeldung des Personals ohne Eigentümer.
--
-- Nur die Suche nach dem Konto läuft über diese Funktionen. Fehlversuch, Sperre, zweiter
-- Faktor, Erfolg und jede Sitzungsprüfung laufen danach im Kontext des gefundenen Kontos
-- unter den Policies der Kanzlei.
BEGIN;

-- Das Konto zu genau dieser Kanzlei und Adresse mit den Feldern, die Passwortschritt und
-- Anmeldeticket brauchen. Ein Aufruf statt zweier: Eine Abfrage mehr für eine bekannte
-- Kanzlei wäre an der Antwortzeit zu erkennen (S-09). Ob sich das Konto anmelden darf,
-- entscheidet die Anwendung, damit jede Ablehnung denselben Weg nimmt.
CREATE FUNCTION app.staff_login_account(p_slug text, p_email text)
 RETURNS TABLE(
  id uuid, tenant_id uuid, email text, password_hash text, active boolean,
  locked_until timestamp, hardware_only_enabled_at timestamp, auth_revision integer)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET row_security TO 'off'
AS $function$
DECLARE
  -- Prüft auch den leeren Kontext.
  v_tenant_id uuid := app.tenant_id_for_slug(p_slug);
BEGIN
  RETURN QUERY
    SELECT konto.id, konto.tenant_id, konto.email::text, konto.password_hash, konto.active,
           konto.locked_until, konto.hardware_only_enabled_at, konto.auth_revision
      FROM public.staff_user konto
     WHERE konto.tenant_id = v_tenant_id
       AND konto.email OPERATOR(public.=) p_email::public.citext;
END;
$function$;
REVOKE ALL ON FUNCTION app.staff_login_account(text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.staff_login_account(text, text) TO taxtronik_app, taxtronik_owner;

-- Ob sich noch irgendein Konto der Instanz mit einem bcrypt-Hash anmelden kann. Die Antwort
-- gilt für jeden Versuch gleich und nennt weder Kanzlei noch Konto.
CREATE FUNCTION app.staff_bcrypt_in_use()
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET row_security TO 'off'
AS $function$
BEGIN
  PERFORM app.assert_empty_context();
  RETURN EXISTS (
    SELECT 1 FROM public.staff_user konto
     WHERE konto.active
       AND konto.hardware_only_enabled_at IS NULL
       AND starts_with(konto.password_hash, '$2'));
END;
$function$;
REVOKE ALL ON FUNCTION app.staff_bcrypt_in_use() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.staff_bcrypt_in_use() TO taxtronik_app, taxtronik_owner;

-- Kanzlei und Konto zu einer Schlüsselkennung, auch bei gesperrtem Schlüssel oder Konto:
-- Die Abweisung gehört in das Prüfprotokoll. Schlüsseldaten liest erst der Kontext des
-- Kontos.
CREATE FUNCTION app.staff_webauthn_login_lookup(p_credential_id text)
 RETURNS TABLE(tenant_id uuid, staff_user_id uuid)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET row_security TO 'off'
AS $function$
BEGIN
  PERFORM app.assert_empty_context();
  RETURN QUERY
    SELECT schluessel.tenant_id, schluessel.staff_user_id
      FROM public.staff_webauthn_credential schluessel
     WHERE schluessel.credential_id = p_credential_id;
END;
$function$;
REVOKE ALL ON FUNCTION app.staff_webauthn_login_lookup(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.staff_webauthn_login_lookup(text) TO taxtronik_app, taxtronik_owner;

-- ---------------------------------------------------------------------------
-- FIDO-Metadaten
-- ---------------------------------------------------------------------------
-- fido_mds_trust_state bleibt der App-Rolle entzogen. Die Tabelle enthält öffentliche
-- Herstellerangaben und keine Daten einer Kanzlei; die Funktionen gelten deshalb in jedem
-- Kontext.

-- Bindet die Schlüsselrichtlinie dieses Prozesses, sofern sie neuer ist als die gebundene
-- oder ihr gleicht. Serie, Prüfzeitpunkt und Einträge schreibt nur der Worker.
CREATE FUNCTION app.fido_mds_claim_policy(p_revision bigint, p_hash text)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
BEGIN
  -- Revision 0 steht für „noch von keiner Anwendung gebunden“. Nach oben gilt die größte
  -- Zahl, die die Konfiguration darstellen kann; eine höhere ließe sich nie ablösen.
  IF p_revision IS NULL OR p_revision NOT BETWEEN 1 AND 9007199254740991 THEN
    RAISE EXCEPTION 'Die Revision der Schlüsselrichtlinie ist ungültig.'
      USING ERRCODE = '22023';
  END IF;
  INSERT INTO public.fido_mds_trust_state AS stand (
    singleton, blob_serial, next_update, verified_at, policy_revision, policy_hash)
  VALUES (
    TRUE, 0, DATE '1970-01-01', TIMESTAMPTZ '1970-01-01 00:00:00+00', p_revision, p_hash)
  ON CONFLICT (singleton) DO UPDATE
    SET policy_revision = EXCLUDED.policy_revision, policy_hash = EXCLUDED.policy_hash
    WHERE stand.policy_revision < EXCLUDED.policy_revision
       OR (stand.policy_revision = EXCLUDED.policy_revision
           AND stand.policy_hash = EXCLUDED.policy_hash);
  RETURN FOUND;
END;
$function$;
REVOKE ALL ON FUNCTION app.fido_mds_claim_policy(bigint, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.fido_mds_claim_policy(bigint, text) TO taxtronik_app, taxtronik_owner;

-- Vertrauensstand ohne die Einträge. Die Prüfsumme fehlt, solange zur verankerten Serie
-- kein Snapshot vorliegt.
CREATE FUNCTION app.fido_mds_state()
 RETURNS TABLE(
  blob_serial bigint, next_update text, verified_at timestamptz,
  policy_revision bigint, policy_hash text, snapshot_sha256 text)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
  SELECT stand.blob_serial, to_char(stand.next_update, 'YYYY-MM-DD'), stand.verified_at,
         stand.policy_revision, stand.policy_hash::text,
         CASE WHEN stand.snapshot_serial = stand.blob_serial THEN stand.snapshot_sha256::text END
    FROM public.fido_mds_trust_state stand
   WHERE stand.singleton
$function$;
REVOKE ALL ON FUNCTION app.fido_mds_state() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.fido_mds_state() TO taxtronik_app, taxtronik_owner;

-- Einträge der angefragten Modelle aus dem Snapshot dieser Serie. Ohne Treffer kommt eine
-- Zeile ohne Eintrag, ohne Snapshot keine. 128 ist auch die Grenze der Konfiguration
-- (WEBAUTHN_HARDWARE_AAGUID_ALLOWLIST).
CREATE FUNCTION app.fido_mds_entries(p_serial bigint, p_aaguids text[])
 RETURNS TABLE(blob_sha256 text, entry jsonb)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
BEGIN
  IF cardinality(p_aaguids) > 128 THEN
    RAISE EXCEPTION 'Höchstens 128 Schlüsselmodelle je Abfrage.' USING ERRCODE = '22023';
  END IF;
  RETURN QUERY
    SELECT stand.snapshot_sha256::text, eintrag.wert
      FROM public.fido_mds_trust_state stand
      LEFT JOIN LATERAL jsonb_array_elements(stand.snapshot_entries)
             WITH ORDINALITY AS eintrag(wert, stelle)
        ON lower(eintrag.wert ->> 'aaguid') = ANY (p_aaguids)
     WHERE stand.singleton AND stand.snapshot_serial = p_serial
     ORDER BY eintrag.stelle;
END;
$function$;
REVOKE ALL ON FUNCTION app.fido_mds_entries(bigint, text[]) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.fido_mds_entries(bigint, text[]) TO taxtronik_app, taxtronik_owner;

COMMIT;
