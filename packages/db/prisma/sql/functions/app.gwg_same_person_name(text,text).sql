CREATE OR REPLACE FUNCTION app.gwg_same_person_name(p_left text, p_right text)
 RETURNS boolean
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
  SELECT lower(app.gwg_person_name(p_left) COLLATE pg_catalog."de-DE-x-icu")
       = lower(app.gwg_person_name(p_right) COLLATE pg_catalog."de-DE-x-icu")
$function$;
