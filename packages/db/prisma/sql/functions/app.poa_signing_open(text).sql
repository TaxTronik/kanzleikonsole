CREATE OR REPLACE FUNCTION app.poa_signing_open(p_token_hash text)
 RETURNS TABLE(subject text, scope text, signer_name text, signer_email text, valid_from date, valid_until date, has_document boolean, tenant_name text, branding jsonb)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET row_security TO 'off'
AS $function$
  SELECT inhalt.stand ->> 'subject',
         inhalt.stand ->> 'scope',
         inhalt.stand ->> 'signerName',
         inhalt.stand ->> 'signerEmail',
         vollmacht.valid_from,
         vollmacht.valid_until,
         vollmacht.document_id IS NOT NULL,
         kanzlei.name,
         -- Woraus der angezeigte Name entsteht, entscheidet packages/db/src/instanz-name.ts.
         (SELECT jsonb_build_object('displayName', einstellung.value -> 'displayName')
            FROM public.tenant_setting einstellung
           WHERE einstellung.tenant_id = kanzlei.id AND einstellung.key = 'branding')
    FROM app.poa_signing_current(p_token_hash) vollmacht
   CROSS JOIN LATERAL (SELECT vollmacht.signing_content_snapshot::jsonb AS stand) inhalt
    JOIN public.tenant kanzlei ON kanzlei.id = vollmacht.tenant_id
$function$;
