-- Fachkatalog: TENANT-DISPLAY-NAME-001, MAIL-OUTBOX-001
--
-- E21 (Entscheidung vom 18.12.2026): Mails an Mandantinnen nennen die
-- betreuende Stelle mit dem Namen der Instanz statt mit „Ihre Kanzlei“ bzw.
-- „Ihre Steuerkanzlei“. Der Versand setzt dafür in jeder Vorlage den
-- Platzhalter {{tenant.name}} (packages/mail/src/dispatch.ts, Workflow-Mails in
-- apps/web/src/server/workflows/execute-step.ts; Bereinigung, Länge und
-- Rückfall „Kanzlei“ in packages/db/src/instanz-name.ts).
--
-- Umgestellt werden nur System-Vorlagen, deren Betreff bzw. Text noch genau
-- dem geseedeten Standard entspricht (Migrationen iter40, iter40a, iter40b,
-- 20261012110100 und 20261019150200). Betreff und Text werden getrennt
-- verglichen: Eine von der Kanzlei geänderte Fassung bleibt unverändert, auch
-- wenn sie „Kanzlei“ enthält. Idempotent: Ein zweiter Lauf findet den alten
-- Standard nicht mehr. Namen der Vorlagen (z. B. „Termin geändert (Kanzlei)“)
-- sind Bezeichnungen in der Verwaltung und bleiben.
BEGIN;

-- magic-link (20260621000000_iter40_mail_dispatch)
UPDATE "email_template"
   SET "body_md" = E'Hallo {{contact.fullName}},\n\nüber den folgenden Link können Sie sich in das Mandantenportal einloggen:\n\n{{link}}\n\nDer Link ist 30 Minuten gültig und kann nur einmal verwendet werden.\n\nMit freundlichen Grüßen\n{{tenant.name}}',
       "updated_at" = now()
 WHERE "slug" = 'magic-link'
   AND "body_md" = E'Hallo {{contact.fullName}},\n\nüber den folgenden Link können Sie sich in das Mandantenportal einloggen:\n\n{{link}}\n\nDer Link ist 30 Minuten gültig und kann nur einmal verwendet werden.\n\nMit freundlichen Grüßen\nIhre Steuerkanzlei';

-- poa-sign (20260621000000_iter40_mail_dispatch)
UPDATE "email_template"
   SET "body_md" = E'Sehr geehrte/r {{contact.fullName}},\n\nbitte signieren Sie die anliegende Vollmacht über folgenden Link:\n\n{{link}}\n\nSie benötigen den per separater Mail/SMS zugesandten Bestätigungscode.\n\nMit freundlichen Grüßen\n{{tenant.name}}',
       "updated_at" = now()
 WHERE "slug" = 'poa-sign'
   AND "body_md" = E'Sehr geehrte/r {{contact.fullName}},\n\nbitte signieren Sie die anliegende Vollmacht über folgenden Link:\n\n{{link}}\n\nSie benötigen den per separater Mail/SMS zugesandten Bestätigungscode.\n\nMit freundlichen Grüßen\nIhre Steuerkanzlei';

-- gwg-onboarding (20260621000000_iter40_mail_dispatch)
UPDATE "email_template"
   SET "body_md" = E'Sehr geehrte/r {{inviteName}},\n\num Sie als Mandant aufzunehmen, sind wir gesetzlich verpflichtet, Ihre Identität nach dem Geldwäschegesetz zu prüfen.\n\nBitte füllen Sie das kurze Online-Formular über folgenden Link aus:\n\n{{link}}\n\nDer Link ist 14 Tage gültig.\n\nMit freundlichen Grüßen\n{{tenant.name}}',
       "updated_at" = now()
 WHERE "slug" = 'gwg-onboarding'
   AND "body_md" = E'Sehr geehrte/r {{inviteName}},\n\num Sie als Mandant aufzunehmen, sind wir gesetzlich verpflichtet, Ihre Identität nach dem Geldwäschegesetz zu prüfen.\n\nBitte füllen Sie das kurze Online-Formular über folgenden Link aus:\n\n{{link}}\n\nDer Link ist 14 Tage gültig.\n\nMit freundlichen Grüßen\nIhre Steuerkanzlei';

-- handover-ready (20260621000000_iter40_mail_dispatch)
UPDATE "email_template"
   SET "body_md" = E'Sehr geehrte/r {{contact.fullName}},\n\nIhre bei uns hinterlegten Unterlagen ({{label}}) sind fertig bearbeitet und können in unseren Geschäftsräumen abgeholt werden.\n\nMit freundlichen Grüßen\n{{tenant.name}}',
       "updated_at" = now()
 WHERE "slug" = 'handover-ready'
   AND "body_md" = E'Sehr geehrte/r {{contact.fullName}},\n\nIhre bei uns hinterlegten Unterlagen ({{label}}) sind fertig bearbeitet und können in unseren Geschäftsräumen abgeholt werden.\n\nMit freundlichen Grüßen\nIhre Steuerkanzlei';

-- request-opened (20260621000000_iter40_mail_dispatch)
UPDATE "email_template"
   SET "subject" = 'Neue Anforderung von {{tenant.name}}: {{request.title}}', "updated_at" = now()
 WHERE "slug" = 'request-opened'
   AND "subject" = 'Neue Anforderung von Ihrer Kanzlei: {{request.title}}';
UPDATE "email_template"
   SET "body_md" = E'Sehr geehrte/r {{contact.fullName}},\n\nin Ihrem Mandantenportal liegt eine neue Anforderung für Sie bereit:\n\n**{{request.title}}**\n\n{{request.description}}\n\nBitte öffnen Sie das Portal:\n{{portalUrl}}\n\nMit freundlichen Grüßen\n{{tenant.name}}',
       "updated_at" = now()
 WHERE "slug" = 'request-opened'
   AND "body_md" = E'Sehr geehrte/r {{contact.fullName}},\n\nin Ihrem Mandantenportal liegt eine neue Anforderung für Sie bereit:\n\n**{{request.title}}**\n\n{{request.description}}\n\nBitte öffnen Sie das Portal:\n{{portalUrl}}\n\nMit freundlichen Grüßen\nIhre Steuerkanzlei';

-- appointment-confirmed (20260621000000_iter40_mail_dispatch)
UPDATE "email_template"
   SET "body_md" = E'Sehr geehrte/r {{contact.fullName}},\n\nwir bestätigen Ihren Termin:\n\n**{{appointment.title}}**\n{{appointment.startsAt}}\n{{appointment.location}}\n\nMit freundlichen Grüßen\n{{tenant.name}}',
       "updated_at" = now()
 WHERE "slug" = 'appointment-confirmed'
   AND "body_md" = E'Sehr geehrte/r {{contact.fullName}},\n\nwir bestätigen Ihren Termin:\n\n**{{appointment.title}}**\n{{appointment.startsAt}}\n{{appointment.location}}\n\nMit freundlichen Grüßen\nIhre Steuerkanzlei';

-- appointment-rejected (20260621000000_iter40_mail_dispatch)
UPDATE "email_template"
   SET "body_md" = E'Sehr geehrte/r {{contact.fullName}},\n\nleider können wir Ihre Termin-Anfrage „{{request.subject}}" nicht annehmen.\n\n{{rejectionReason}}\n\nBitte schlagen Sie über das Portal alternative Zeiten vor.\n\nMit freundlichen Grüßen\n{{tenant.name}}',
       "updated_at" = now()
 WHERE "slug" = 'appointment-rejected'
   AND "body_md" = E'Sehr geehrte/r {{contact.fullName}},\n\nleider können wir Ihre Termin-Anfrage „{{request.subject}}" nicht annehmen.\n\n{{rejectionReason}}\n\nBitte schlagen Sie über das Portal alternative Zeiten vor.\n\nMit freundlichen Grüßen\nIhre Steuerkanzlei';

-- workflow-step-email (20260621100000_iter40a_extra_templates)
UPDATE "email_template"
   SET "body_md" = E'Sehr geehrte/r {{contact.fullName}},\n\n{{step.body}}\n\nMit freundlichen Grüßen\n{{tenant.name}}',
       "updated_at" = now()
 WHERE "slug" = 'workflow-step-email'
   AND "body_md" = E'Sehr geehrte/r {{contact.fullName}},\n\n{{step.body}}\n\nMit freundlichen Grüßen\nIhre Steuerkanzlei';

-- request-staff-replied (20260621200000_iter40b_more_templates)
UPDATE "email_template"
   SET "subject" = 'Antwort von {{tenant.name}}: {{request.title}}', "updated_at" = now()
 WHERE "slug" = 'request-staff-replied'
   AND "subject" = 'Antwort von Ihrer Kanzlei: {{request.title}}';
UPDATE "email_template"
   SET "body_md" = E'Sehr geehrte/r {{contact.fullName}},\n\n{{tenant.name}} hat auf Ihre Anforderung „{{request.title}}" geantwortet.\n\nDie Antwort können Sie im Mandantenportal einsehen:\n{{portalUrl}}\n\nMit freundlichen Grüßen\n{{tenant.name}}',
       "updated_at" = now()
 WHERE "slug" = 'request-staff-replied'
   AND "body_md" = E'Sehr geehrte/r {{contact.fullName}},\n\nIhre Kanzlei hat auf Ihre Anforderung „{{request.title}}" geantwortet.\n\nDie Antwort können Sie im Mandantenportal einsehen:\n{{portalUrl}}\n\nMit freundlichen Grüßen\nIhre Steuerkanzlei';

-- gwg-activated (20260621200000_iter40b_more_templates)
UPDATE "email_template"
   SET "body_md" = E'Sehr geehrte/r {{contact.fullName}},\n\nvielen Dank für die Mitwirkung an der Identifizierung nach dem Geldwäschegesetz.\n\nIhre Mandantschaft ist jetzt vollständig eingerichtet — wir können Anforderungen, Rechnungen und Dokumente austauschen. Loggen Sie sich gerne in Ihr Mandantenportal ein:\n\n{{portalUrl}}\n\nMit freundlichen Grüßen\n{{tenant.name}}',
       "updated_at" = now()
 WHERE "slug" = 'gwg-activated'
   AND "body_md" = E'Sehr geehrte/r {{contact.fullName}},\n\nvielen Dank für die Mitwirkung an der Identifizierung nach dem Geldwäschegesetz.\n\nIhre Mandantschaft ist jetzt vollständig eingerichtet — wir können Anforderungen, Rechnungen und Dokumente austauschen. Loggen Sie sich gerne in Ihr Mandantenportal ein:\n\n{{portalUrl}}\n\nMit freundlichen Grüßen\nIhre Steuerkanzlei';

-- appointment-changed (20261012110100_appointment_change_mail_templates)
UPDATE "email_template"
   SET "body_md" = E'Sehr geehrte/r {{contact.fullName}},\n\nIhr Termin wurde geändert. Es gilt jetzt:\n\n**{{appointment.title}}**\n{{appointment.startsAt}} bis {{appointment.endsAt}}\n{{appointment.location}}\n\nMit freundlichen Grüßen\n{{tenant.name}}',
       "updated_at" = now()
 WHERE "slug" = 'appointment-changed'
   AND "body_md" = E'Sehr geehrte/r {{contact.fullName}},\n\nIhr Termin wurde geändert. Es gilt jetzt:\n\n**{{appointment.title}}**\n{{appointment.startsAt}} bis {{appointment.endsAt}}\n{{appointment.location}}\n\nMit freundlichen Grüßen\nIhre Steuerkanzlei';

-- appointment-cancelled (20261012110100_appointment_change_mail_templates)
UPDATE "email_template"
   SET "body_md" = E'Sehr geehrte/r {{contact.fullName}},\n\nleider müssen wir den folgenden Termin absagen:\n\n**{{appointment.title}}**\n{{appointment.startsAt}}\n\nFür einen neuen Termin melden Sie sich bitte bei uns oder nutzen Sie das Mandantenportal.\n\nMit freundlichen Grüßen\n{{tenant.name}}',
       "updated_at" = now()
 WHERE "slug" = 'appointment-cancelled'
   AND "body_md" = E'Sehr geehrte/r {{contact.fullName}},\n\nleider müssen wir den folgenden Termin absagen:\n\n**{{appointment.title}}**\n{{appointment.startsAt}}\n\nFür einen neuen Termin melden Sie sich bitte bei uns oder nutzen Sie das Mandantenportal.\n\nMit freundlichen Grüßen\nIhre Steuerkanzlei';

-- tcms-freigabe-angefordert (20261019150200_tcms_mail_templates)
UPDATE "email_template"
   SET "body_md" = E'Sehr geehrte/r {{contact.fullName}},\n\nfür {{client.name}} wartet im Mandantenportal eine Freigabe auf Sie:\n\n**{{freigabe.titel}}** ({{freigabe.art}})\n\nBitte melden Sie sich im Mandantenportal an und prüfen Sie die Freigabe:\n{{link}}\n\n{{freigabe.hinweis}}\n\nMit freundlichen Grüßen\n{{tenant.name}}',
       "updated_at" = now()
 WHERE "slug" = 'tcms-freigabe-angefordert'
   AND "body_md" = E'Sehr geehrte/r {{contact.fullName}},\n\nfür {{client.name}} wartet im Mandantenportal eine Freigabe auf Sie:\n\n**{{freigabe.titel}}** ({{freigabe.art}})\n\nBitte melden Sie sich im Mandantenportal an und prüfen Sie die Freigabe:\n{{link}}\n\n{{freigabe.hinweis}}\n\nMit freundlichen Grüßen\nIhre Steuerkanzlei';

-- tcms-freigabe-code (20261019150200_tcms_mail_templates)
UPDATE "email_template"
   SET "body_md" = E'Sehr geehrte/r {{contact.fullName}},\n\nIhr Bestätigungscode für die Freigabe **{{freigabe.titel}}** ({{client.name}}) lautet:\n\n**{{code}}**\n\nDer Code gilt bis {{freigabe.gueltigBis}} und nur für diese Freigabe. Geben Sie ihn im Mandantenportal ein:\n{{link}}\n\n{{freigabe.pruefsumme}}\n\nHaben Sie keinen Code angefordert, geben Sie ihn nicht weiter und informieren Sie bitte {{tenant.name}}.\n\nMit freundlichen Grüßen\n{{tenant.name}}',
       "updated_at" = now()
 WHERE "slug" = 'tcms-freigabe-code'
   AND "body_md" = E'Sehr geehrte/r {{contact.fullName}},\n\nIhr Bestätigungscode für die Freigabe **{{freigabe.titel}}** ({{client.name}}) lautet:\n\n**{{code}}**\n\nDer Code gilt bis {{freigabe.gueltigBis}} und nur für diese Freigabe. Geben Sie ihn im Mandantenportal ein:\n{{link}}\n\n{{freigabe.pruefsumme}}\n\nHaben Sie keinen Code angefordert, geben Sie ihn nicht weiter und informieren Sie bitte Ihre Kanzlei.\n\nMit freundlichen Grüßen\nIhre Steuerkanzlei';

-- tcms-freigabe-neu-adressiert (20261019150200_tcms_mail_templates)
UPDATE "email_template"
   SET "body_md" = E'Sehr geehrte/r {{contact.fullName}},\n\n{{tenant.name}} hat die Freigabe **{{freigabe.titel}}** ({{freigabe.art}}) für {{client.name}} an Sie adressiert. Sie wartet im Mandantenportal auf Sie:\n{{link}}\n\n{{freigabe.hinweis}}\n\nMit freundlichen Grüßen\n{{tenant.name}}',
       "updated_at" = now()
 WHERE "slug" = 'tcms-freigabe-neu-adressiert'
   AND "body_md" = E'Sehr geehrte/r {{contact.fullName}},\n\ndie Kanzlei hat die Freigabe **{{freigabe.titel}}** ({{freigabe.art}}) für {{client.name}} an Sie adressiert. Sie wartet im Mandantenportal auf Sie:\n{{link}}\n\n{{freigabe.hinweis}}\n\nMit freundlichen Grüßen\nIhre Steuerkanzlei';
COMMIT;
