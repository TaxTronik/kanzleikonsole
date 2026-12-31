CREATE POLICY document_version_contact_insert ON public.document_version
  AS PERMISSIVE
  FOR INSERT
  TO PUBLIC
  WITH CHECK (((( SELECT app.current_actor_type() AS current_actor_type) = 'CLIENT_CONTACT'::text) AND (created_by_id = ( SELECT app.current_actor_id() AS current_actor_id)) AND (scan_status = 'PENDING'::text) AND (num_nonnulls(scan_completed_at, storage_version_id) = 0) AND (NOT immutable) AND ((version_no >= 1) AND (version_no <= 100)) AND app.kontakt_speicherort_frei(storage_bucket, storage_key) AND (EXISTS ( SELECT 1
   FROM public.document parent
  WHERE ((parent.id = document_version.document_id) AND (document_version.storage_bucket =
        CASE
            WHEN (parent.classification = 'GENERAL'::public.document_classification) THEN 'general'::text
            ELSE 'gobd'::text
        END) AND (((document_version.version_no = 1) AND (parent.origin = ANY (ARRAY['PORTAL_UPLOAD'::public."DocumentOrigin", 'PORTAL_ASSISTANCE'::public."DocumentOrigin"]))) OR (EXISTS ( SELECT 1
           FROM public.form_submission formular
          WHERE ((formular.id = parent.form_submission_id) AND (formular.status = ANY (ARRAY['PENDING'::public.form_submission_status, 'DRAFT'::public.form_submission_status])))))))))));
