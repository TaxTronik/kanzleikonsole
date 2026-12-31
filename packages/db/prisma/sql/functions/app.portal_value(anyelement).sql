CREATE OR REPLACE FUNCTION app.portal_value(p_value anyelement)
 RETURNS anyelement
 LANGUAGE plpgsql
 IMMUTABLE PARALLEL SAFE STRICT COST 1
AS $function$ BEGIN RETURN p_value; END $function$;
