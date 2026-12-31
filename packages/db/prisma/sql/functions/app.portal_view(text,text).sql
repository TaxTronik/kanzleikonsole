CREATE OR REPLACE FUNCTION app.portal_view(p_table text, p_columns text)
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  v_columns text;
  v_missing text;
BEGIN
  SELECT string_agg(
           CASE WHEN a.atttypid = 'uuid'::regtype THEN format('%I', a.attname)
                ELSE format('app.portal_value(%1$I) AS %1$I', a.attname) END, ', ' ORDER BY s.nr),
         string_agg(s.name, ', ') FILTER (WHERE a.attname IS NULL)
    INTO STRICT v_columns, v_missing
    FROM regexp_split_to_table(btrim(p_columns, E' \n'), '\s+') WITH ORDINALITY AS s(name, nr)
    LEFT JOIN pg_attribute a
      ON a.attrelid = format('public.%I', p_table)::regclass
     AND a.attname = s.name AND a.attnum > 0 AND NOT a.attisdropped;
  IF v_missing IS NOT NULL THEN
    RAISE EXCEPTION 'Tabelle % hat keine Spalte %.', p_table, v_missing;
  END IF;
  EXECUTE format(
    $view$
      CREATE OR REPLACE VIEW portal.%1$I AS SELECT %2$s FROM public.%1$I
       WHERE has_table_privilege('taxtronik_app', 'portal.%1$I', 'SELECT WITH GRANT OPTION')
    $view$, p_table, v_columns);
  EXECUTE format('ALTER VIEW portal.%I OWNER TO taxtronik_app', p_table);
  EXECUTE format('GRANT SELECT ON portal.%I TO taxtronik_portal', p_table);
END;
$function$;
