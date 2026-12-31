CREATE OR REPLACE FUNCTION app.interne_adresse(p_bereich text, p_adresse text)
 RETURNS boolean
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
  SELECT p_adresse ~ ('^/' || p_bereich
    || '(/(?!\.{1,2}([/?#]|$))(?![^?#]*%([01][0-9A-Fa-f]|2[5EFef]|5[Cc]|7[Ff]))[^/?#\\\x01-\x20\x7f]+)*'
    || '/?([?#][^\\\x01-\x20\x7f]*)?$');
$function$;
