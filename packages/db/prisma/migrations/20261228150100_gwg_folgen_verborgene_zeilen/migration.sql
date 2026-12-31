-- GWG-ACTIVATION-GATE-001, GWG-IDENTIFICATION-EVIDENCE-001, GWG-PERSON-LINKS-001,
-- GWG-SELF-ONBOARDING-001, ACCESS-TENANT-RLS-001
-- Diese Trigger ziehen nach einer Änderung andere Zeilen nach: Mandant ohne gültige Prüfung
-- sperren, Identitätsbestätigung zurücknehmen, Personenanker und Verknüpfungen pflegen, den
-- Zwischenstand einer beendeten Einladung löschen. Mit den Rechten des Aufrufers blieb die Folge
-- ohne Meldung aus, wenn ihm die Zeile verborgen ist; eine Personenverknüpfung verbindet immer
-- zwei Mandanten.
--
-- Sie laufen jetzt mit Eigentümerrecht und bleiben an Kanzlei und Mandant der auslösenden Zeile
-- gebunden. Eine Bestätigung nehmen sie nur in der eigenen Prüfung zurück: Mit Eigentümerrecht
-- ließe sonst eine gesetzte Vernichtungskennung auch den Satz einer verifizierten Prüfung zu.
--
-- Aufwand beim Deploy: ersetzt Funktionen, liest keine Zeilen. Der bisherige Stand der
-- Anwendung läuft unverändert weiter.
BEGIN;

CREATE OR REPLACE FUNCTION app.gwg_deactivate_client_without_valid_check()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET row_security TO 'off'
AS $function$
DECLARE
  affected_client UUID;
BEGIN
  affected_client := CASE WHEN TG_OP = 'DELETE' THEN OLD.client_id ELSE NEW.client_id END;

  UPDATE public."client" c
     SET "allow_active" = FALSE,
         "updated_at" = CURRENT_TIMESTAMP
   WHERE c."id" = affected_client
     AND c."tenant_id" = COALESCE(NEW.tenant_id, OLD.tenant_id)
     AND c."allow_active" = TRUE
     AND NOT EXISTS (
       SELECT 1
         FROM public."gwg_check" gc
        WHERE gc."client_id" = affected_client
          AND gc."tenant_id" = c."tenant_id"
          AND gc."status" = 'VERIFIED'
          AND gc."destroyed_at" IS NULL
          AND (gc."valid_until" IS NULL OR gc."valid_until" > NOW())
          AND (
            c."kind" = 'NATPERS'
            OR (
              c."kind" IN ('JURPERS', 'PERSGES')
              AND NULLIF(BTRIM(gc."legal_form"), '') IS NOT NULL
              AND COALESCE(cardinality(gc."representative_names"), 0) > 0
              AND NULLIF(BTRIM(gc."ownership_structure_notes"), '') IS NOT NULL
              AND (
                gc."no_register_entry" = TRUE
                OR (
                  NULLIF(BTRIM(gc."register_number"), '') IS NOT NULL
                  AND NULLIF(BTRIM(gc."register_authority"), '') IS NOT NULL
                )
              )
            )
          )
     );

  -- Defense in Depth für einen theoretischen client_id-Wechsel.
  IF TG_OP = 'UPDATE' AND OLD.client_id IS DISTINCT FROM NEW.client_id THEN
    UPDATE public."client" c
       SET "allow_active" = FALSE,
           "updated_at" = CURRENT_TIMESTAMP
     WHERE c."id" = OLD.client_id
       AND c."tenant_id" = OLD.tenant_id
       AND c."allow_active" = TRUE
       AND NOT EXISTS (
         SELECT 1 FROM public."gwg_check" gc
         WHERE gc."client_id" = OLD.client_id
            AND gc."tenant_id" = c."tenant_id"
            AND gc."status" = 'VERIFIED'
            AND gc."destroyed_at" IS NULL
            AND (gc."valid_until" IS NULL OR gc."valid_until" > NOW())
            AND (
              c."kind" = 'NATPERS'
              OR (
                c."kind" IN ('JURPERS', 'PERSGES')
                AND NULLIF(BTRIM(gc."legal_form"), '') IS NOT NULL
                AND COALESCE(cardinality(gc."representative_names"), 0) > 0
                AND NULLIF(BTRIM(gc."ownership_structure_notes"), '') IS NOT NULL
                AND (
                  gc."no_register_entry" = TRUE
                  OR (
                    NULLIF(BTRIM(gc."register_number"), '') IS NOT NULL
                    AND NULLIF(BTRIM(gc."register_authority"), '') IS NOT NULL
                  )
                )
              )
            )
       );
  END IF;

  RETURN COALESCE(NEW, OLD);
END;
$function$;
REVOKE ALL ON FUNCTION app.gwg_deactivate_client_without_valid_check() FROM PUBLIC;

CREATE OR REPLACE FUNCTION app.gwg_onboarding_draft_drop_on_invite_closed()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET row_security TO 'off'
AS $function$
BEGIN
  -- Widerruf, Ablösung oder Vernichtung: Der Link ist entwertet, der
  -- Zwischenstand lässt sich nie mehr öffnen und enthält Personendaten.
  DELETE FROM public."gwg_onboarding_draft"
   WHERE "invite_id" = NEW."id"
     AND "tenant_id" = NEW."tenant_id";
  RETURN NEW;
END;
$function$;
REVOKE ALL ON FUNCTION app.gwg_onboarding_draft_drop_on_invite_closed() FROM PUBLIC;

CREATE OR REPLACE FUNCTION app.invalidate_gwg_beneficial_owner_identity_assignment()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET row_security TO 'off'
AS $function$
BEGIN
  IF ROW(
       NEW."full_name",
       NEW."birth_date",
       NEW."birth_place",
       NEW."residence",
       NEW."nationality"
     ) IS NOT DISTINCT FROM ROW(
       OLD."full_name",
       OLD."birth_date",
       OLD."birth_place",
       OLD."residence",
       OLD."nationality"
     )
  THEN
    RETURN NEW;
  END IF;

  WITH affected_sets AS MATERIALIZED (
    SELECT DISTINCT gid."document_set_id"
      FROM public."gwg_id_document" gid
     WHERE gid."beneficial_owner_subject_id" = NEW."id"
        OR gid."representative_subject_id" IN (
          SELECT rep."id"
            FROM public."gwg_representative" rep
           WHERE rep."linked_beneficial_owner_id" = NEW."id"
        )
  )
  UPDATE public."gwg_id_document" member
     SET "identity_assignment_confirmed_at" = NULL,
         "identity_assignment_confirmed_by" = NULL,
         "verified_at" = NULL
    FROM affected_sets affected
   WHERE member."document_set_id" = affected."document_set_id"
     AND member."gwg_check_id" = NEW."gwg_check_id"
     AND (
       member."identity_assignment_confirmed_at" IS NOT NULL
       OR member."identity_assignment_confirmed_by" IS NOT NULL
       OR member."verified_at" IS NOT NULL
     );

  RETURN NEW;
END;
$function$;
REVOKE ALL ON FUNCTION app.invalidate_gwg_beneficial_owner_identity_assignment() FROM PUBLIC;

CREATE OR REPLACE FUNCTION app.invalidate_gwg_representative_identity_assignment()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET row_security TO 'off'
AS $function$
BEGIN
  IF ROW(
       NEW."full_name",
       NEW."birth_date",
       NEW."birth_place",
       NEW."residence",
       NEW."nationality",
       NEW."linked_beneficial_owner_id"
     ) IS NOT DISTINCT FROM ROW(
       OLD."full_name",
       OLD."birth_date",
       OLD."birth_place",
       OLD."residence",
       OLD."nationality",
       OLD."linked_beneficial_owner_id"
     )
  THEN
    RETURN NEW;
  END IF;

  WITH affected_sets AS MATERIALIZED (
    SELECT DISTINCT gid."document_set_id"
      FROM public."gwg_id_document" gid
     WHERE gid."representative_subject_id" = NEW."id"
  )
  UPDATE public."gwg_id_document" member
     SET "identity_assignment_confirmed_at" = NULL,
         "identity_assignment_confirmed_by" = NULL,
         "verified_at" = NULL
    FROM affected_sets affected
   WHERE member."document_set_id" = affected."document_set_id"
     AND member."gwg_check_id" = NEW."gwg_check_id"
     AND (
       member."identity_assignment_confirmed_at" IS NOT NULL
       OR member."identity_assignment_confirmed_by" IS NOT NULL
       OR member."verified_at" IS NOT NULL
     );

  RETURN NEW;
END;
$function$;
REVOKE ALL ON FUNCTION app.invalidate_gwg_representative_identity_assignment() FROM PUBLIC;

CREATE OR REPLACE FUNCTION app.ensure_gwg_natural_person_anchor()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET row_security TO 'off'
AS $function$
DECLARE
  target_client UUID;
BEGIN
  IF TG_TABLE_NAME = 'client' THEN
    target_client := NEW.id;
  ELSE
    target_client := NEW.client_id;
  END IF;
  INSERT INTO public.gwg_person_anchor (tenant_id, client_id, natural_client_id)
  SELECT c.tenant_id, c.id, c.id
    FROM public.client c
   WHERE c.id = target_client
     AND c.tenant_id = NEW.tenant_id
     AND c.kind = 'NATPERS'
     AND c.anonymized_at IS NULL
     AND EXISTS (
       SELECT 1 FROM public.gwg_check g WHERE g.client_id = c.id AND g.destroyed_at IS NULL
     )
  ON CONFLICT (natural_client_id) DO NOTHING;
  RETURN NEW;
END;
$function$;
REVOKE ALL ON FUNCTION app.ensure_gwg_natural_person_anchor() FROM PUBLIC;

CREATE OR REPLACE FUNCTION app.assign_gwg_person_anchor()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET row_security TO 'off'
AS $function$
DECLARE scope_tenant UUID; scope_client UUID; linked_anchor UUID;
BEGIN
 SELECT tenant_id,client_id INTO scope_tenant,scope_client FROM public.gwg_check
  WHERE id=NEW.gwg_check_id AND tenant_id=COALESCE(app.current_tenant_id(),tenant_id);
 IF TG_OP='UPDATE' THEN
  IF NEW.person_anchor_id IS NULL AND OLD.person_anchor_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM public.gwg_person_anchor WHERE id=OLD.person_anchor_id) THEN
   RETURN NEW;
  END IF;
 END IF;
 IF TG_TABLE_NAME='gwg_representative' THEN
  IF NEW.linked_beneficial_owner_id IS NOT NULL THEN
    SELECT person_anchor_id INTO linked_anchor FROM public.gwg_beneficial_owner
    WHERE id=NEW.linked_beneficial_owner_id AND gwg_check_id=NEW.gwg_check_id;
    NEW.person_anchor_id:=linked_anchor;
  END IF;
 END IF;
 IF NEW.person_anchor_id IS NULL THEN
   INSERT INTO public.gwg_person_anchor(tenant_id,client_id) VALUES(scope_tenant,scope_client) RETURNING id INTO NEW.person_anchor_id;
 ELSIF NOT EXISTS(SELECT 1 FROM public.gwg_person_anchor WHERE id=NEW.person_anchor_id AND tenant_id=scope_tenant AND client_id=scope_client) THEN
   RAISE EXCEPTION 'Invalid person anchor scope';
 END IF;
 RETURN NEW;
END $function$;
REVOKE ALL ON FUNCTION app.assign_gwg_person_anchor() FROM PUBLIC;

CREATE OR REPLACE FUNCTION app.purge_gwg_person_anchors()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET row_security TO 'off'
AS $function$
DECLARE target_client UUID;
BEGIN
 IF TG_TABLE_NAME='client' THEN target_client:=NEW.id; ELSE target_client:=NEW.client_id; END IF;
 DELETE FROM public.gwg_person_link l WHERE EXISTS (
 SELECT 1 FROM public.gwg_person_anchor a WHERE a.client_id=target_client AND a.id IN(l.from_anchor_id,l.to_anchor_id) AND (
  (TG_TABLE_NAME='client') OR (
   NOT EXISTS(SELECT 1 FROM public.gwg_beneficial_owner o JOIN public.gwg_check g ON g.id=o.gwg_check_id WHERE o.person_anchor_id=a.id AND g.destroyed_at IS NULL)
   AND NOT EXISTS(SELECT 1 FROM public.gwg_representative r JOIN public.gwg_check g ON g.id=r.gwg_check_id WHERE r.person_anchor_id=a.id AND g.destroyed_at IS NULL)
   AND (a.natural_client_id IS NULL OR NOT EXISTS(SELECT 1 FROM public.gwg_check g WHERE g.client_id=target_client AND g.destroyed_at IS NULL))
  )));
 DELETE FROM public.gwg_person_anchor a WHERE a.client_id=target_client
 AND NOT EXISTS(SELECT 1 FROM public.gwg_beneficial_owner o WHERE o.person_anchor_id=a.id)
 AND NOT EXISTS(SELECT 1 FROM public.gwg_representative r WHERE r.person_anchor_id=a.id)
 AND (a.natural_client_id IS NULL OR TG_TABLE_NAME='client' OR NOT EXISTS(SELECT 1 FROM public.gwg_check g WHERE g.client_id=target_client AND g.destroyed_at IS NULL));
 RETURN NEW;
END $function$;
REVOKE ALL ON FUNCTION app.purge_gwg_person_anchors() FROM PUBLIC;

COMMIT;
