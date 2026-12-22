-- Rechnungstypen verweisen auf ihre E-Mail-Vorlage über deren ID.
--
-- Der bisherige Verweis über den Slug erreichte nur System-Vorlagen: Selbst
-- angelegte Vorlagen haben keinen Slug und ließen sich keinem Rechnungstyp
-- zuordnen. Bestehende Zuordnungen werden übernommen. Wird die Vorlage gelöscht,
-- gilt wieder die Standardvorlage „invoice-sent“.
--
-- Expand: "email_template_slug" bleibt für den Rollback auf das vorige Image
-- stehen und wird nicht mehr gelesen.
BEGIN;

ALTER TABLE "email_template"
  ADD CONSTRAINT "email_template_tenant_id_id_key" UNIQUE ("tenant_id", "id");

ALTER TABLE "invoice_category" ADD COLUMN "email_template_id" UUID;

UPDATE "invoice_category" category
   SET "email_template_id" = template."id"
  FROM "email_template" template
 WHERE template."tenant_id" = category."tenant_id"
   AND template."slug" = category."email_template_slug";

ALTER TABLE "invoice_category"
  ADD CONSTRAINT "invoice_category_email_template_fk"
  FOREIGN KEY ("tenant_id", "email_template_id")
  REFERENCES "email_template" ("tenant_id", "id")
  ON DELETE SET NULL ("email_template_id") ON UPDATE NO ACTION;

CREATE INDEX "invoice_category_email_template_idx"
  ON "invoice_category" ("tenant_id", "email_template_id");

COMMIT;
