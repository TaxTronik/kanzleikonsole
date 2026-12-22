CREATE OR REPLACE FUNCTION app.payroll_employee_part_started(pid uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
BEGIN
 IF NOT app.payroll_staff_intake(pid) AND NOT app.payroll_employer_access(pid) THEN RAISE EXCEPTION 'Payroll access denied'; END IF;
 RETURN EXISTS(SELECT 1 FROM public.payroll_employee_data d WHERE d.intake_id=pid AND d.answers<>'{}'::jsonb)
  OR EXISTS(SELECT 1 FROM public.payroll_attachment a WHERE a.intake_id=pid AND a.audience='EMPLOYEE');
END $function$;
