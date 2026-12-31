-- AUDIT-HASH-CHAIN-001: Nur die Datenbank hängt an die Prüfkette an.
--
-- Bisher sperrte die Anwendung die Kette, las den Vorgänger, bildete den Hash und legte die Zeile
-- selbst an. Wer im Portalprozess Code ausführt, konnte damit eine gebrochene Kette, einen falschen
-- Zeitpunkt oder eine gehaltene Sperre hinterlassen. Jetzt nennt der Aufrufer nur das Ereignis;
-- Zeit, Vorgänger und Hash bestimmt app.audit_append. Das Format prüft packages/evidence
-- (canonical-json.ts, chain.ts) unabhängig davon nach.
BEGIN;

-- Sortierfolge eines Schlüssels nach UTF-16-Einheiten, wie JavaScript sie vergleicht.
CREATE FUNCTION app.audit_key_order(p_key text) RETURNS text
LANGUAGE sql
IMMUTABLE
SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
  SELECT COALESCE(string_agg(
           CASE WHEN ascii(zeichen) < 65536 THEN lpad(to_hex(ascii(zeichen)), 4, '0')
                ELSE to_hex(55296 + ((ascii(zeichen) - 65536) >> 10))
                  || to_hex(56320 + ((ascii(zeichen) - 65536) & 1023)) END,
           '' ORDER BY nummer), '')
    FROM string_to_table(p_key, NULL) WITH ORDINALITY AS t(zeichen, nummer)
$function$;

-- Zahl wie String(number) in JavaScript.
CREATE FUNCTION app.audit_number(p_value double precision) RETURNS text
LANGUAGE plpgsql
IMMUTABLE
SET search_path TO 'pg_catalog', 'pg_temp'
SET extra_float_digits TO 1
AS $function$
DECLARE
  v_wert numeric := abs(p_value::text::numeric);
  v_kurz numeric := v_wert;
  v_naechste numeric;
  v_ziffern text;
BEGIN
  IF abs(p_value) < 9007199254740992 THEN
    IF p_value <> 0 AND abs(p_value) < 1e-6 THEN
      RETURN regexp_replace(p_value::text, 'e-0', 'e-');
    END IF;
    RETURN trim_scale(p_value::text::numeric)::text;
  END IF;
  -- Ab 2^53 kann die kürzeste Schreibweise genau zwischen zwei Werten liegen (1e23). PostgreSQL
  -- schreibt dann eine Ziffer mehr, JavaScript nimmt sie.
  FOR stelle IN 1..38 LOOP
    CONTINUE WHEN v_kurz % ('1e' || stelle)::numeric = 0;
    SELECT kandidat INTO v_naechste
      FROM (VALUES (trunc(v_wert, -stelle)),
                   (trunc(v_wert, -stelle) + ('1e' || stelle)::numeric)) w(kandidat)
     WHERE kandidat::double precision = abs(p_value)
     ORDER BY abs(kandidat - v_wert)
     LIMIT 1;
    EXIT WHEN NOT FOUND;
    v_kurz := v_naechste;
  END LOOP;
  v_ziffern := v_kurz::text;
  IF abs(p_value) >= 1e21 THEN
    v_ziffern := regexp_replace(
      left(v_ziffern, 1) || '.' || rtrim(substr(v_ziffern, 2), '0') || 'e+' || length(v_ziffern) - 1,
      '\.e', 'e');
  END IF;
  RETURN CASE WHEN p_value < 0 THEN '-' ELSE '' END || v_ziffern;
END;
$function$;

-- Kanonisches JSON der Prüfkette, Zeichen für Zeichen wie canonical-json.ts: ganzzahlige Schlüssel
-- nach Wert, danach die übrigen nach UTF-16-Einheiten, Zahlen wie String(number) in JavaScript.
CREATE FUNCTION app.audit_canonical_json(p_value jsonb) RETURNS text
LANGUAGE plpgsql
IMMUTABLE
SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  v_utf16 boolean;
BEGIN
  CASE jsonb_typeof(p_value)
    WHEN 'object' THEN
      -- Nur Zeichen ab U+E000 sortieren in UTF-16 anders als nach Codepunkt.
      v_utf16 := EXISTS (SELECT 1 FROM jsonb_object_keys(p_value) schluessel
                          WHERE schluessel ~ '[\uE000-\U0010FFFF]');
      RETURN '{' || COALESCE((
        SELECT string_agg(
                 to_json(feld.key)::text || ':' ||
                 CASE WHEN jsonb_typeof(feld.value) IN ('object', 'array', 'number')
                      THEN app.audit_canonical_json(feld.value) ELSE feld.value::text END,
                 ',' ORDER BY CASE WHEN index.wert < 4294967295 THEN index.wert END NULLS LAST,
                              CASE WHEN v_utf16 THEN app.audit_key_order(feld.key) ELSE feld.key END
                                COLLATE pg_catalog."C")
          FROM jsonb_each(p_value) feld
         CROSS JOIN LATERAL (
           SELECT CASE WHEN feld.key ~ '^(0|[1-9][0-9]{0,9})$' THEN feld.key::bigint END AS wert
         ) index), '') || '}';
    WHEN 'array' THEN
      RETURN '[' || COALESCE((
        SELECT string_agg(
                 CASE WHEN jsonb_typeof(eintrag.value) IN ('object', 'array', 'number')
                      THEN app.audit_canonical_json(eintrag.value) ELSE eintrag.value::text END,
                 ',' ORDER BY eintrag.ordinality)
          FROM jsonb_array_elements(p_value) WITH ORDINALITY eintrag), '') || ']';
    WHEN 'number' THEN
      RETURN app.audit_number(p_value::double precision);
    ELSE
      RETURN COALESCE(p_value, 'null'::jsonb)::text;
  END CASE;
END;
$function$;

-- Hängt einen Eintrag an die Kette der genannten Kanzlei. Baustein: Wer in wessen Namen schreibt,
-- hat die aufrufende Funktion geprüft. p_occurred_at nennt nur, wer denselben Zeitpunkt auch in
-- seine Zeilen schreibt.
CREATE FUNCTION app.audit_append(
  p_tenant_id uuid,
  p_actor_type public.audit_actor_type,
  p_actor_id uuid,
  p_action text,
  p_resource_type text,
  p_resource_id text,
  p_before jsonb DEFAULT NULL,
  p_after jsonb DEFAULT NULL,
  p_ip inet DEFAULT NULL,
  p_user_agent text DEFAULT NULL,
  p_occurred_at timestamptz DEFAULT NULL
) RETURNS TABLE(id bigint, occurred_at timestamptz, prev_hash bytea, this_hash bytea)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'pg_temp'
SET row_security TO 'off'
AS $function$
DECLARE
  v_vorher bytea;
  v_zeit timestamptz;
BEGIN
  IF p_tenant_id IS NULL OR p_actor_type IS NULL OR p_action IS NULL OR p_resource_type IS NULL THEN
    RAISE EXCEPTION 'Prüfkette: Kanzlei, Akteurart, Ereignis oder Gegenstand fehlt'
      USING ERRCODE = 'invalid_parameter_value';
  END IF;
  -- Jede Prüfung liest jeden Eintrag, und zu entfernen ist keiner. Der größte echte trägt 50.000
  -- Kennungen einer Stichprobe (rund 2 MB), einer aus dem Portal wenige Kilobyte. Ereignis und
  -- Gegenstand liest der CSV-Export für 10.000 Einträge auf einmal.
  IF greatest(length(p_action), length(p_resource_type), length(p_resource_id)) > 500
     OR octet_length(concat(p_action, p_resource_type, p_resource_id, p_user_agent, p_before, p_after))
     > (CASE session_user WHEN 'taxtronik_portal' THEN 65536 ELSE 8388608 END) THEN
    RAISE EXCEPTION 'Prüfkette: Der Eintrag ist zu groß'
      USING ERRCODE = 'program_limit_exceeded';
  END IF;
  -- Aus dem Portal steht höchstens eine Transaktion vor der Kette, die übrigen warten hier. Wer
  -- in der Kanzlei wartet, kommt nach ihr dran, auch wenn viele Portaltransaktionen anstehen.
  IF session_user = 'taxtronik_portal' THEN
    PERFORM pg_advisory_xact_lock(hashtextextended('audit-chain-portal:' || p_tenant_id::text, 0));
  END IF;
  -- Reiht die Schreiber einer Kanzlei auf. Das Ende der Kette liest erst die nächste Anweisung,
  -- mit eigenem Snapshot.
  PERFORM pg_advisory_xact_lock(('x' || encode(substr(sha256(convert_to(
    'audit-chain:' || p_tenant_id::text, 'UTF8')), 1, 8), 'hex'))::bit(64)::bigint);
  SELECT ereignis.this_hash INTO v_vorher
    FROM public.audit_log ereignis
   WHERE ereignis.tenant_id = p_tenant_id
   ORDER BY ereignis.id DESC
   LIMIT 1;
  IF NOT FOUND THEN
    v_vorher := sha256(convert_to('taxtronik-genesis:' || p_tenant_id::text, 'UTF8'));
  END IF;
  v_zeit := date_trunc('milliseconds', COALESCE(p_occurred_at, clock_timestamp()));

  RETURN QUERY
    INSERT INTO public.audit_log AS neu (
      tenant_id, occurred_at, actor_type, actor_id, action, resource_type, resource_id,
      "before", "after", ip, user_agent, prev_hash, this_hash
    ) VALUES (
      p_tenant_id, v_zeit, p_actor_type, p_actor_id, p_action, p_resource_type, p_resource_id,
      p_before, p_after, p_ip, left(p_user_agent, 500), v_vorher,
      sha256(v_vorher || convert_to(app.audit_canonical_json(jsonb_build_object(
        'tenantId', p_tenant_id,
        'occurredAt', app.snapshot_instant(v_zeit),
        'actorType', p_actor_type,
        'actorId', p_actor_id,
        'action', p_action,
        'resourceType', p_resource_type,
        'resourceId', p_resource_id,
        'before', p_before,
        'after', p_after)), 'UTF8'))
    )
    RETURNING neu.id, neu.occurred_at, neu.prev_hash, neu.this_hash;
END;
$function$;

-- Zugang der Anwendung: nur für die eigene Kanzlei und in eigenem Namen. Verbindungen mit
-- BYPASSRLS (Anmeldung, Wartung, Worker) schreiben auch ohne Kontext. Wer aufruft, sagen SET
-- ROLE und die Anmeldung; current_user ist hier der Eigentümer der Funktion.
CREATE FUNCTION app.audit_record(
  p_tenant_id uuid,
  p_actor_type public.audit_actor_type,
  p_actor_id uuid,
  p_action text,
  p_resource_type text,
  p_resource_id text,
  p_before jsonb,
  p_after jsonb,
  p_ip inet,
  p_user_agent text
) RETURNS TABLE(id bigint, occurred_at timestamptz, prev_hash bytea, this_hash bytea)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'pg_temp'
SET row_security TO 'off'
AS $function$
BEGIN
  IF (p_tenant_id = app.current_tenant_id()
      AND (app.current_actor_type() = 'SYSTEM'
           OR (p_actor_type::text = app.current_actor_type()
               AND p_actor_id = app.current_actor_id()))) IS NOT TRUE
     AND NOT EXISTS (
       SELECT 1 FROM pg_roles rolle
        WHERE rolle.rolname = COALESCE(nullif(current_setting('role'), 'none'), session_user)
          AND (rolle.rolsuper OR rolle.rolbypassrls)) THEN
    RAISE EXCEPTION 'Prüfkette: Der Eintrag gehört nicht zu Kanzlei und Person des Kontexts'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN QUERY SELECT * FROM app.audit_append(
    p_tenant_id, p_actor_type, p_actor_id, p_action, p_resource_type, p_resource_id,
    p_before, p_after, p_ip, p_user_agent);
END;
$function$;

-- Eintrag eines Gastes ohne Personenkennung in der Kanzlei seiner Einladung.
CREATE FUNCTION app.audit_append_guest(
  p_action text,
  p_resource_type text,
  p_resource_id text,
  p_before jsonb,
  p_after jsonb,
  p_ip inet DEFAULT NULL,
  p_user_agent text DEFAULT NULL
) RETURNS void
LANGUAGE sql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'pg_temp'
SET row_security TO 'off'
AS $function$
  SELECT FROM app.audit_append(app.current_tenant_id(), 'CLIENT_CONTACT', NULL, p_action,
    p_resource_type, p_resource_id, p_before, p_after, p_ip, p_user_agent)
$function$;

REVOKE ALL ON FUNCTION
  app.audit_key_order(text),
  app.audit_number(double precision),
  app.audit_canonical_json(jsonb),
  app.audit_append(uuid, public.audit_actor_type, uuid, text, text, text, jsonb, jsonb, inet, text,
                   timestamptz),
  app.audit_record(uuid, public.audit_actor_type, uuid, text, text, text, jsonb, jsonb, inet, text),
  app.audit_append_guest(text, text, text, jsonb, jsonb, inet, text)
FROM PUBLIC;
GRANT EXECUTE ON FUNCTION
  app.audit_record(uuid, public.audit_actor_type, uuid, text, text, text, jsonb, jsonb, inet, text)
TO taxtronik_app, taxtronik_owner, taxtronik_portal;

-- TCMS-SAMPLE-PROOF-001: Das Portal schreibt Einträge mit freier Aktion; eine Stichprobe zieht es
-- nicht. Bisher scheiterte es daran, dass ihm das Recht an der Zieltabelle fehlt.
DROP TRIGGER risk_los_ziehung_projection ON public.audit_log;
CREATE TRIGGER risk_los_ziehung_projection AFTER INSERT ON public.audit_log FOR EACH ROW
  WHEN (NEW.action = 'risk.los.gezogen' AND NEW.actor_type <> 'CLIENT_CONTACT')
  EXECUTE FUNCTION app.project_risk_los_ziehung();

REVOKE INSERT ON public.audit_log FROM taxtronik_app;
REVOKE ALL ON SEQUENCE public.audit_log_id_seq FROM taxtronik_app;

COMMIT;
