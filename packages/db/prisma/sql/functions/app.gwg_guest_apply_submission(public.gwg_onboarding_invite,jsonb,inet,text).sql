CREATE OR REPLACE FUNCTION app.gwg_guest_apply_submission(p_invite public.gwg_onboarding_invite, p_submission jsonb, p_ip inet, p_user_agent text)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET row_security TO 'off'
AS $function$
DECLARE
  v_jetzt TIMESTAMP(3) := clock_timestamp() AT TIME ZONE 'UTC';
  v_mandant public.client;
  v_ersetzte_einladungen INTEGER;
  v_entwurf INTEGER;
  v_pruefung UUID := p_invite.gwg_check_id;
  v_beendet INTEGER := 0;
  v_deaktiviert BOOLEAN := FALSE;
  v_vorher JSONB;
  v_nachher JSONB := p_submission -> 'master';
  v_geaendert TEXT[];
  v_berechtigte public.gwg_beneficial_owner[];
  v_vertretungen public.gwg_representative[];
  v_nachweise public.gwg_id_document[];
  v_personen JSONB;
  v_abgeloest INTEGER;
  v_hinweisfehler TEXT;
BEGIN
  -- Einmaligkeit zuerst: Von zwei gleichzeitigen Einreichungen findet die zweite die Einladung
  -- nicht mehr offen vor.
  UPDATE public.gwg_onboarding_invite einladung
     SET status = 'SUBMITTED', submitted_at = v_jetzt, submitted_ip = p_ip,
         submitted_ua = p_user_agent, updated_at = v_jetzt
   WHERE einladung.id = p_invite.id;
  UPDATE public.gwg_onboarding_invite einladung
     SET status = 'CANCELLED', cancelled_at = v_jetzt, cancelled_by_staff = NULL, token_hash = '',
         updated_at = v_jetzt
   WHERE einladung.tenant_id = p_invite.tenant_id
     AND einladung.client_id = p_invite.client_id
     AND einladung.id <> p_invite.id
     AND einladung.status IN ('PENDING', 'STARTED');
  GET DIAGNOSTICS v_ersetzte_einladungen = ROW_COUNT;

  -- Ein neuerer Zwischenstand eines anderen Geräts geht vor. Einen, den die Anwendung nicht mehr
  -- lesen kann, hat niemand geladen; er zählt als keiner.
  SELECT entwurf.revision INTO v_entwurf
    FROM public.gwg_onboarding_draft entwurf WHERE entwurf.invite_id = p_invite.id;
  IF v_entwurf = (p_submission ->> 'ignoredDraftRevision')::integer THEN v_entwurf := 0; END IF;
  IF COALESCE(v_entwurf, 0) IS DISTINCT FROM (p_submission ->> 'draftRevision')::integer THEN
    PERFORM app.gwg_guest_conflict('DRAFT');
  END IF;

  SELECT * INTO STRICT v_mandant FROM public.client mandant
   WHERE mandant.id = p_invite.client_id AND mandant.tenant_id = p_invite.tenant_id;
  PERFORM app.gwg_guest_check_references(p_invite, v_mandant.kind, p_submission);

  IF v_pruefung IS NULL THEN
    SELECT neu.check_id, neu.invalidated_checks, neu.client_deactivated
      INTO v_pruefung, v_beendet, v_deaktiviert
      FROM app.gwg_guest_start_review(p_invite) neu;
  END IF;
  UPDATE public.gwg_check pruefung
     SET risk_level = NULL, risk_score = NULL, risk_answers = NULL, risk_breakdown = NULL,
         no_register_entry = CASE WHEN v_mandant.kind = 'NATPERS' THEN pruefung.no_register_entry
                                  ELSE (p_submission -> 'noRegisterEntry')::boolean END,
         updated_at = v_jetzt
   WHERE pruefung.id = v_pruefung;

  v_vorher := jsonb_build_object(
    'name', v_mandant.name, 'street', v_mandant.street, 'postalCode', v_mandant.postal_code,
    'city', v_mandant.city, 'countryIso', v_mandant.country_iso);
  v_geaendert := app.gwg_changed_master_data(v_vorher, v_nachher);
  IF cardinality(v_geaendert) > 0 THEN
    UPDATE public.client mandant
       SET name = v_nachher ->> 'name',
           street = v_nachher ->> 'street',
           postal_code = v_nachher ->> 'postalCode',
           city = v_nachher ->> 'city',
           country_iso = v_nachher ->> 'countryIso',
           updated_at = v_jetzt
     WHERE mandant.id = p_invite.client_id;
  END IF;

  -- Der Bestand der gebundenen Prüfung, bevor die Personen ersetzt werden.
  SELECT COALESCE(array_agg(person), '{}') INTO v_berechtigte
    FROM public.gwg_beneficial_owner person WHERE person.gwg_check_id = p_invite.gwg_check_id;
  SELECT COALESCE(array_agg(vertretung), '{}') INTO v_vertretungen
    FROM public.gwg_representative vertretung WHERE vertretung.gwg_check_id = p_invite.gwg_check_id;
  SELECT array_agg(nachweis) INTO v_nachweise
    FROM public.gwg_id_document nachweis WHERE nachweis.gwg_check_id = p_invite.gwg_check_id;
  v_personen := app.gwg_guest_replace_people(
    v_pruefung, v_berechtigte, v_vertretungen, p_submission);
  PERFORM app.gwg_guest_file_documents(p_invite, v_personen, p_submission -> 'extraDocuments');
  v_abgeloest := app.gwg_guest_save_evidence(
    p_invite, v_pruefung, v_nachweise, v_berechtigte, v_vertretungen, v_personen,
    v_mandant.name, p_submission);

  -- Der Zwischenstand ist mit der Einreichung in die Prüfung übergegangen.
  UPDATE public.gwg_onboarding_invite einladung
     SET gwg_check_id = v_pruefung, updated_at = v_jetzt
   WHERE einladung.id = p_invite.id;
  DELETE FROM public.gwg_onboarding_draft entwurf WHERE entwurf.invite_id = p_invite.id;

  PERFORM app.audit_append_guest(
    'gwg.onboarding.submit', 'gwg_onboarding_invite', p_invite.id::text, v_vorher,
    v_nachher || jsonb_build_object(
      'changedFields', to_jsonb(v_geaendert),
      'ownerCount', jsonb_array_length(p_submission -> 'owners'),
      'representativeCount', jsonb_array_length(p_submission -> 'representatives'),
      'linkedRoleCount', (SELECT count(rolle ->> 'linkedOwnerLocalId')
                            FROM jsonb_array_elements(p_submission -> 'representatives') rolle),
      'reusedBoundDraft', p_invite.gwg_check_id IS NOT NULL,
      'replacedOwnerCount', cardinality(v_berechtigte),
      'replacedRepresentativeCount', cardinality(v_vertretungen),
      'supersededIdentityCount', v_abgeloest,
      'pepCount', (SELECT count(*) FROM jsonb_array_elements(p_submission -> 'owners') person
                    WHERE person -> 'isPep' = 'true'),
      'noRegisterEntry', p_submission -> 'noRegisterEntry',
      'gwgCheckId', v_pruefung,
      'supersededInviteCount', v_ersetzte_einladungen,
      'invalidatedChecks', v_beendet,
      'clientDeactivated', v_deaktiviert),
    p_ip, p_user_agent);
  IF cardinality(v_geaendert) > 0 THEN
    PERFORM app.audit_append_guest(
      'client.update.gwg_relevant', 'client', p_invite.client_id::text, v_vorher,
      v_nachher || jsonb_build_object('_changedFields', to_jsonb(v_geaendert),
                                      '_via', 'gwg_onboarding'),
      p_ip, p_user_agent);
  END IF;

  -- Scheitert nur der Hinweis, bleibt die Einreichung bestehen.
  BEGIN
    PERFORM app.gwg_guest_notify_submission(p_invite, v_nachher ->> 'name');
  EXCEPTION WHEN OTHERS THEN
    v_hinweisfehler := SQLSTATE || ': ' || SQLERRM;
  END;
  PERFORM app.gwg_guest_save_consent(p_invite, p_submission -> 'consent');
  RETURN v_hinweisfehler;
END;
$function$;
