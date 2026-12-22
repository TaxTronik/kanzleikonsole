# Reichweite der Prüfung

Offen gebliebene Teile je Bereich zur
[Vollprüfung vom 21. Dezember 2026](../2026-12-21-vollpruefung.md), Stand `743580e6`, nach Angabe
der Prüfer. Die zweite Runde hat einen Teil der Lücken der ersten geschlossen; beide Listen stehen
deshalb getrennt.

## Erste Runde

### Anmeldung und Sitzungen

- apps/web/src/app/staff/(protected)/admin/users/create-form.tsx.
- apps/web/src/lib/staff-permissions.ts und staff-password-policy.ts.
- apps/web/src/app/api/staff/mailbox/oauth/route.ts (State-/PKCE-Prüfung).
- Token-Einstiege /poa/sign, /gwg-onboarding und iCal-Feed im Detail (nur Header und Limits).
- Rumpf der Einzelroutendateien unter app/api: Authentisierung und Origin-Prüfung nur per Suche
  erfasst.
- docs/operations/fido-mds.md und secret-rotation.md.
- Verhalten im Browser, echter Reverse-Proxy und echte Sicherheitsschlüssel wurden nicht geprüft.
- gegenseitige gleichzeitige Deaktivierung zweier ADMIN-Konten nur gelesen, nicht nachgestellt.
- vorhandene Testsuiten des Bereichs nicht ausgeführt.

### Datenbank und RLS

- packages/db/prisma/schema.prisma nur in Ausschnitten; Constraints und Indizes stattdessen für
  einzelne Tabellen in der Datenbank angesehen.
- packages/db/scripts (migrate-deploy, migration-ledger, sql-sources, verify-\*, rewrap-secret-box).
- packages/db/invariants/gwg.
- packages/db/seeds/expansion-e2e.ts, fibu-e2e.ts und Rest von dev.ts.
- packages/db/src/privacy-notice.ts und letzter Teil von restore-security.ts.
- Laufzeit und Sperrverhalten der neuen Migrationen auf großen Beständen: nur anhand des SQL
  beurteilt, nicht gemessen.
- Verdacht ohne Nachstellung: document_version\_\*\_reference_guard greift nur bei INSERT; Änderung
  von document_id bei nicht festgeschriebenen Versionen nicht geprüft.
- Verdacht ohne Nachstellung: gwg_deactivate_client_without_valid_check prüft die bestätigte
  Identität nicht wie enforce_client_allow_active_requires_gwg.
- workflows/actions.ts übernimmt skillId und defaultSkillId ohne sichtbare Tenant-Prüfung; nicht
  weiter verfolgt.

### Tax-CMS

- Kanzlei-Seiten risiken, kalender, laender, profil, einrichtung, feststellungen, kontakte, Cockpit
  sowie katalog: nur auf Zahl und Schleifen der Dienstaufrufe durchsucht, nicht ganz gelesen.
- arbeitskorb/ansicht.tsx, die teile.tsx der Bereiche und triage.tsx (nur einzelne Stellen).
- Große Teile von components/tcms: risiken/\*, feststellungen/formulare.tsx, programm/\*
  (Profilformular, Katalog, Einrichtung), kontrollen/\*, laender/ansicht.tsx,
  portal/{aufgabe-teile,freigabe,freigabe-formulare,offene-meldungen}.
- Weitere TCMS-Migrationen und Trigger außer den drei genannten.
- Die meisten vorhandenen TCMS-Tests nur per Suche, keine vorhandene Suite ausgeführt.
- TCMS-Dienst selbst (fremdes Repo): Verhalten bei 5xx, Zeitbudget der Kettenprüfung und
  Rechteprüfung im Dienst nicht belegt; alle Nachstellungen liefen mit Dienst-Attrappen.
- Keine Browserprobe, kein Lauf gegen einen echten TCMS-Dienst, keine Laufzeitmessung.
- packages/tcms-contract und packages/tcms-domain nur soweit für die Aufrufe nötig (vendort).

### Worker und Audit

- apps/web/src/server/privacy/notice.ts, service.ts und der größte Teil von consent.ts.
- apps/web/src/server/audit/labels.ts.
- packages/evidence: ports/rfc3161-verify, providers/tsa-providers, resolve-roots.
- packages/tax/src/screening und packages/rss (nur über die aufrufenden Jobs betrachtet).
- apps/worker/src: log-context, logger, date-util, n8n-emit, http/ssrf-guard.
- Jobübersicht der Administration (Seite selbst).
- Ältere Berichte 2026-11-20-vollpruefung, 2026-09-07-\* und 2026-12-18-\* für diesen Bereich nicht
  ausgewertet; Doppelmeldungen dagegen sind nicht ausgeschlossen.
- Bestehende Tests überwiegend nur nach Titeln; ganz oder teilweise gelesen: audit-rotate,
  evidence-seal, verify-checkpoint-db, scheduler.
- Nicht ausgeführt: echter Restore-Drill, echter pg_dump-Lauf, SIGTERM am laufenden Worker,
  verlorene BullMQ-Sperre während eines Jobs (nur gelesen).
- Offen gelassen: Der Vollprüflauf in audit-verify-check.ts hat keinen Abbruch bei Worker-Ende
  (isWorkerClosing kommt dort nicht vor). Checkpoints machen ihn wiederaufnehmbar, eine Auswirkung
  wurde nicht gemessen.
- Offen gelassen: Die Mandanten-Anonymisierung ändert u. a. client_consent, client_interaction und
  mandate_offboarding nicht. Die Regel weist selbst auf eine unvollständige Feldliste hin; ob diese
  Tabellen gemeint sind, ist eine fachliche Frage.

### Mandantenportal

- portal/(protected)/tcms: Seiten (page.tsx, aufgaben, ereignis, freigaben);
  server/tcms/portal/meldevorgang.ts und meldung.ts.
- server/client-assistance/report.ts und definitions.ts; Rest von assistance-page.tsx.
- server/inbox/search.ts, accept-attachment.ts, staff-mutations.ts, retention-settings.ts,
  work-extension.ts; Rest von client-notification.ts und der Nachrichtenseiten ab Zeile 80.
- server/payroll/export.ts, pdf.ts, action-result.ts; app/payroll/employee/entry.tsx.
- server/privacy/consent\*.ts, stammdaten/form.tsx, profile-switcher.tsx, login/page.tsx.
- gwg-onboarding/wizard-steps.tsx, große Teile von person-steps.tsx,
  server/gwg-onboarding/migrate-invite-v2-audit.ts.
- Worker-Aufräumjobs für Nachrichten-Uploads und Speicher; Worker nur in Ausschnitten.
- die meisten vorhandenen Tests des Bereichs.
- keine Bedienprobe im Browser und keine echten Uploads: Nachstellungen liefen über Vitest mit
  echter Datenbank, aber gemockter Sitzung, Mail und Ratenbegrenzung.

### Workflows und n8n

- apps/web/src/server/workflows: dashboard-policy.ts, year-end-overview.ts, year-end-return.ts (nur
  Treffer einer Suche).
- workflows/templates/page.tsx, create-form.tsx, row-forms.tsx, \[id\]/page.tsx,
  quick-start-button.tsx.
- clients/\[id\]/workflows: add-step-form, comments, handover-button, team-editor,
  pause-restore-buttons, start-form, cancel-button, delete-button.
- n8n-Einstellungsoberfläche (Formulare, delivery-operations-section.tsx) bis auf Suchtreffer.
- apps/web/src/server/risk: Empfang der Rechercheergebnisse (receiveTenantResearchResult), nur die
  Aufrufstelle gelesen.
- apps/web/src/server/mandate-expansion (Abhängigkeitsverwaltung): nur DB-Trigger und Regel geprüft,
  nicht der Service.
- Parallele Schrittabschlüsse und die Zustellung an ein echtes n8n mit Weiterleitungen/DNS-Rebinding
  wurden am Code gelesen, nicht nachgestellt.
- Feiertagslogik: im geprüften Teil der Workflow-Engine gibt es keine, Fristen sind reine
  Kalendertage.

### Betrieb und Deployment

- Frühere Prüfberichte nur per Stichwortsuche und in einzelnen Abschnitten (2026-11-20-vollpruefung
  Betrieb), nicht vollständig; 2026-09-07-sicherheitspruefung-3 und 2026-12-18-n8n-3-7-4 nicht im
  Zusammenhang.
- scripts/backup/manifest.mjs: nur Erzeugung und Inventar, nicht der Prüfteil.
- scripts/ci/migration-cutoff.sh (Schlussteil), clamav-advisories.mjs, clamav-libraries.mjs.
- scripts/check-docker-bases-pinned.mjs nur zum Teil.
- packages/config/src/{index,retention-calendar}.ts und profiles/; job-queues.ts und
  update-manifest.ts nicht bis zum Ende.
- Kein echter Deploy-, Update- oder Rollback-Lauf mit echten Containern; Abläufe mit Stubs oder
  Einzelcontainern geprüft.
- Kein echter cron-Lauf; der Cron-PATH in Befund 3 ist angenommen.
- Offen gebliebener Verdacht: n8n-Datenbank ist nur in backup-full enthalten, nicht im Pflichtbackup
  von update; für Major-Updates dokumentiert, Verhalten beim Rollback nach kleineren n8n-Updates
  nicht geprüft.
- Offen gebliebener Verdacht: ein nach dem Fast-forward wiederholtes update fährt das Pflichtbackup
  mit neuem Prisma-Client gegen das alte Schema; nur gelesen.
- CI-Läufe selbst (Forgejo) nicht eingesehen.

### Dokumente und E-Mail

- packages/mail/src: Rest von outbox-relevance.ts (ab etwa Zeile 420), request-opened.ts,
  n8n-emitter.ts, pdf-page-count.ts, pdf-page-count-node.ts, tcms-vorlagen.ts, dispatch-settings.ts,
  Rest von smtp-settings.ts.
- packages/storage/src/deploy-readiness.ts und index.ts.
- apps/web/src/server/documents/pdf-fonts.ts.
- apps/web/src/server/mail/outbox.ts, dispatch.ts und weitere kleine Dateien dieses Ordners.
- apps/web/src/server/inbox: constants.ts, read-state.ts, types.ts.
- apps/web/src/components/document-explorer: embedded-view.tsx, browser-view.tsx,
  browser-entry-list.tsx, browser-toolbar.tsx, browser-context-menu.tsx, browser-navigation.ts,
  browser-dialogs.ts, index.tsx, types.ts.
- components/office-viewer.tsx und document-preview.tsx nur im ersten Teil.
- API-Routen poa/sign/document und staff/mandate-expansion/export.
- Speicheraufrufer außerhalb des Kerns nur in Ausschnitten: gwg-onboarding/actions.ts,
  portal/forms/\[id\]/actions.ts, server/payroll/storage.ts und download.ts,
  server/client-assistance/download.ts.
- Nicht praktisch geprüft: echter SeaweedFS mit Object-Lock, ClamAV, Microsoft-365-OAuth und
  Verhalten im Browser. Speicher und Sitzung waren in den Routentests gemockt.
- Offen gebliebene, nicht gemeldete Verdachtsfälle: Excel-Dateien mit Datumsbasis 1904 (workbookPr
  date1904) wertet read-xlsx.ts nicht aus; ungültige Zeichen in einem vom Client gelieferten
  mimeType könnten als content-type einen 500 auslösen.

### Zugriffsrechte

- Admin-Actions inhaltlich: nur die Guards aller Actions und Seiten per Skript geprüft (requireAdmin
  bzw. admin: true), admin/users nur im Bereich Rollen, Rechte und Aktivierung.
- TCMS-Staff-Actions und -Seiten inhaltlich: je Action-Datei nur gezählt, ob der zentrale Helfer
  verwendet wird, plus Einstieg und Datei-Routen.
- clients/\[id\]/elster/actions.ts ab Z. 217 und server/elster/privacy-actions.
- server/mail/resend-actions.
- server/mandate-expansion/artifacts.ts ab Z. 456; Seiten mandate-expansion/vdb und /offboarding.
- knowledge/categories, new, edit und article-editor (nur Trefferzeilen).
- Liste der Workflow-Vorlagen und zugehörige Vorlagen-Actions.
- server/risk/research.ts und research-lifecycle.ts vollständig; Aufbau des Berichtsmodells für den
  Subsumtions-Export.
- service-providers/page.tsx, StBVV-Service zur Rechnungserzeugung.
- Verknüpfte Mandatsstruktur nach Anonymisierung eines verlinkten Mandanten (Name als label in alten
  Strukturversionen): Verdacht nicht geprüft.
- Abruf des Inhalts abgelegter Rechercheergebnisse vertraulicher Analysen über die allgemeine
  Dokumentansicht: nicht nachgestellt.
- Verhalten im Browser: Alle Nachstellungen liefen über Actions und Server-Komponenten im Testlauf,
  nicht über eine laufende Anwendung.

### Verwaltung

- packages/config: env-schema ab Zeile 400 (Produktionsprüfungen, TCMS/fibu/ELSTER-Teile),
  job-queues, profile, retention-calendar, update-manifest ab Zeile 330 (Signaturprüfung).
- server/n8n-settings/deliveries.ts, workflows.ts, shared.ts und Rest von endpoints.ts.
- Formulare branding-form, client-layout-form, tsa-form, seller-form, letterhead-form, legal-form,
  portal-features-form sowie die n8n-Formularteile.
- Editoren document-types und invoice-categories, skills/create-form, Rest des
  consent-options-editor, privacy/page und config-form.
- admin/audit/\[id\]/page und die Audit-Teilkomponenten, backup-run-button.
- profile/hardware-key-settings.tsx (nur Textsuche), server/auth/webauthn.
- admin/users/actions.ts bis auf Rollen und Aktivierung; dsgvo, dsgvo-retention, gwg-retention und
  screening im Admin-Bereich.
- clients/\[id\]/edit: stammdaten-forms und tax-actions; server/actions/form-data.ts,
  accessible-display.ts; server/export/csv.ts.
- navigation-registry ab Zeile 200, brand-palette ab Zeile 260.
- Wirkung des Abschaltens nur für Rechnungen, Vollmachten und die Worker-Jobs betrachtet, nicht für
  jedes Modul.
- Kein Lauf im echten Browser oder gegen eine laufende App; keine Laufzeitmessung zur Suche.

### Rechnungen, BWA und Lohn

- apps/web/src/components/bwa/\* (Dashboard, Plan-Wizard, Plan-Editor, Plan-Vergleich).
- Kanzleiseiten clients/\[id\]/bwa/plans (nur actions.ts gelesen).
- apps/web/src/app/staff/(protected)/payroll/page.tsx ab Z. 140 und employer-fields.tsx.
- invoices/\[id\]/mark-sent-form.tsx, invoicing/cli/generate-sample.ts,
  elster/privacy-acknowledgement.tsx.
- Regeln INV-TIME-ENTRY-CLAIM-001, INV-DUE-OVERDUE-001, INV-PORTAL-SHARING-001, TAX-MASTER-DATA-001,
  ELSTER-PRIVACY-NOTICE-001 im Volltext.
- Vendorter CII-Generator packages/taxone-core (fremdes Repo) und die eric-bridge.
- Keine Validierung erzeugter Belege mit KoSIT oder veraPDF; keine Bedienprobe im Browser;
  Archivablage in Object-Lock-S3 nicht ausgeführt.
- Keine Messungen zur Performance. Gesehen, aber ohne konkreten Auslöser und daher nicht als Befund
  gemeldet: invoice-overdue-check lädt überfällige Rechnungen ohne Limit und bricht bei einem
  unerwarteten Fehler einer Rechnung den Lauf auch für die folgenden Kanzleien ab (throw err im
  inneren catch).

### Formulare und Oberfläche

- clients/\[id\]/gwg/identity-document-review.tsx, new-gwg-person-form, decision-forms,
  risk-assessment-form sowie der größere Rest von add-id-doc-form: nur über Skripte erfasst.
- app/gwg-onboarding/wizard.tsx und app/poa/sign/sign-flow.tsx: nur als Treffer der Skripte.
- clients/\[id\]/subsumtion: subsumtion-document, norm-ref-editor, research-\*, new-marking-panel,
  editor-toolbar, use-subsumtion-llm.
- document-explorer: browser-view, embedded-view, browser-entry-list, browser-toolbar,
  browser-context-menu, index nur teilweise.
- admin/settings/\* (n8n, SMTP, TSA, Layout, Integrationen), admin/quantenlos,
  admin/email-templates, admin/document-types, admin/invoice-categories: nur Ausschnitte oder
  Skripttreffer.
- knowledge/rich-markdown-editor, components/gwg/\*, bwa-dashboard und plan-vs-projection,
  payroll-Seiten außer employer-fields.
- Navigation und Kopfzeile (sidebar-nav, mobile-sidebar-toggle, user-menu, ui-mode-toggle,
  overflow-menu, work-basket-item), theme-sync und lib/theme.
- workflows: add-step-form, start-form, pause-restore-buttons, workflow-upload-button;
  handover-button nur teilweise.
- Keine Prüfung in einer laufenden Next-Anwendung mit Datenbank. Die Nachstellungen liefen mit
  echten Komponenten und ersetzten Actions in jsdom, vier Befunde zusätzlich in Chromium und
  Firefox.
- Barrierefreiheit nur für den gemeinsamen Dialog, Auswahlfelder und die globale Suche geprüft,
  keine Screenreader-Probe.

### Recherche, Subsumtion und Wissen

- Subsumtions-Oberfläche: Workspace, Compose, Markierungspanel, Research-View und -Composer,
  norm-ref-editor (nur per Suche).
- packages/risk-layer: Schema- und Konfigurationsteil; packages/rss.
- admin/quantenlos: Aktionen ab Zeile 80 und Oberfläche.
- client-assistance/page.tsx und form-data.ts, Vollmacht-Neuanlage (Formular und Seite).
- handovers-block, Listen- und Sammelleisten der Anforderungen, Formular-Editor, zweite Hälfte der
  Interaktionsseite.
- scripts/provision-signal-llm.py.
- Das Verhalten der externen Risiko-Engine und von n8n wurde nicht geprüft (nur Stub bzw. Code).
- Die übrigen Aufrufer der Mitarbeiterbenachrichtigung (Kalender, GwG-Freigabe,
  Wiedervorlagen-Rückfragen, Urlaubsentscheidung) wurden gelesen, aber nicht einzeln ausgeführt.
- Verdacht ohne Nachweis, daher nicht als Befund gemeldet: Rechercheversand schreibt SENT vor dem
  Einreihen des n8n-Ereignisses; Markdown-Links in Rechercheantworten können rückübersetzte Werte im
  Ziel tragen (Klick nötig).

### Fristen und Kalender

- Kalenderdialoge (new-/edit-appointment-dialog, request-decision).
- reminders/\[id\]-Unterkomponenten, reminders-block.tsx ab Z. 260, phone-notes/new-form.tsx.
- server/workflows/year-end-\* und year-end/page.tsx ab Z. 140.
- dashboard/widgets: my-work-basket und tax-news.
- tax-deadline-notification.ts ab Z. 330 (nur einzelne Zeilen).
- REQ-LIFECYCLE-001 und ACCESS-NOTIFICATION-RECIPIENT-001.
- Kontrollbuch-Führung von Datenabruf-Bescheiden: wegen des Speicherfehlers nicht nachstellbar.
- gwg-expiry-check.ts und expansion.ts nur auf Fehlerabfang angesehen, nicht zu Ende geprüft.
- Performance: keine Messungen mit großem Datenbestand, Abfragen nur gelesen.

### Redundanz

- vendorte Pakete taxone-core, taxone-ui, tcms-contract, tcms-domain.
- eslint-complexity-baseline.json nur am Anfang angesehen; die komplexen Funktionen nicht auf Fehler
  untersucht.
- CI-Workflows und Doku auf doppelte Schritte und Widersprüche nicht systematisch geprüft.
- Spalten, die nur geschrieben und nie gelesen werden: vom Skript nicht erkannt; Treffer über
  gleichnamige Bezeichner können tote Spalten verdecken.
- Feature-Schalter auf Wirkung nicht einzeln geprüft.
- SQL-Trigger und CHECK-Regeln gegen TypeScript nur beim Mandantenzugriff verglichen.
- runPgRestore (Wiederherstellung gegen Übungslauf), totp.ts gegen packages/crypto, Retry-Logik in
  http-utils, n8n-v1-Routen request-inbound gegen research-result: nur gefunden, nicht im Einzelnen
  verglichen.
- zweite Hälfte der beiden Update-Manifest-Prüfer.
- Oberflächenkomponenten mit doppelten Strukturen (Editoren für Formulare und Workflows, BWA-Seiten,
  Posteingang Staff und Portal) nur über die Klonliste.

### GwG und Datenschutz

- Wizard-Oberfläche unter apps/web/src/app/gwg-onboarding (person-steps.tsx nur punktuell).
- clients/\[id\]/gwg: identity-document-review.tsx, add-id-doc-form.tsx, gwg-page-data.ts,
  use-identity-review-state.ts und weitere Formularkomponenten (höchstens Suchtreffer).
- apps/web/src/components/gwg (identity-capture, saved-identity-views).
- apps/web/src/lib/gwg: identity-ocr.ts, identity-ocr-worker.ts, identity-image.ts; keine Erkennung
  an echten Bildern ausgeführt.
- Seiten unter admin/dsgvo, admin/dsgvo-retention, admin/gwg-retention und admin/privacy;
  clients/\[id\]/privacy/page.tsx nur teilweise, consent-editor.tsx gar nicht.
- Seiten unter clients/onboarding (außer den Actions).
- apps/web/src/server/compliance/verfahrensdoku.ts ab Zeile 120 (Dokumenttext nicht mit dem
  Ist-Zustand abgeglichen).
- apps/web/src/server/privacy/consent.ts, consent-display.ts, notice.ts; consent-catalog.ts nur in
  Auszügen.
- apps/web/src/server/dsgvo/export-download.ts und migrate-invite-v2-audit.ts (nur Anfang).
- Bedienung im Browser sowie Object-Lock-Vernichtung gegen echten Speicher: nicht ausgeführt.

### Performance

- Portal: nur die Anforderungsliste gemessen, und zwar als SQL. Alle übrigen Portalseiten weder
  gemessen noch gelesen.
- Kein laufender Next-Server: Seiten wurden als Funktionen ausgeführt. HTML-Rendering, Netz,
  Bundlegrößen und Ladezeiten im Browser sind nicht gemessen.
- Posteingang, Mail-Outbox und Fristenmappen: die Tabellen portal_inbox_thread, mail_outbox und
  pending_binder blieben im Testbestand leer, Aussagen dazu fehlen.
- API-Routen (Exporte, Mandantenauswahl, Suche) nur gelesen, nicht gemessen.
- Worker-Jobs nicht im Lauf gemessen. Ungelesen bis auf Stichwortsuche: audit-rotate,
  audit-verify-check, backup-\*, dsgvo-export, health-alert, mail-outbox, n8n-deliver,
  n8n-retention, pdf-page-count-backfill, portal-inbox-cleanup, sanctions-refresh,
  storage-orphan-cleanup, tax-deadline-notification, tax-news-fetch, tcms-nachrichten.
- Schreibende Server-Aktionen und Sperrkonflikte unter gleichzeitiger Last.
- Verhalten bei kaltem Cache oder langsamer Platte: die Test-Datenbank lag vollständig im
  Arbeitsspeicher.
- Kalenderseite (0,45 bis 1,1 s) nicht weiter verfolgt, weil die Termindichte im Testbestand
  unrealistisch hoch war.
- Berichtsseite (rund 0,5 s, vor allem die mittlere Erstantwortzeit) nicht auf Abhilfe untersucht.
- fibu, taxone, Prüferkonten und vendorte Pakete, wie vorgegeben.

## Zweite Runde

### Tax-CMS (zweite Runde)

- apps/web/src/app/staff/(protected)/clients/\[id\]/tcms/ereignisse/actions.ts ab Zeile 560.
- Ende von clients/\[id\]/tcms/kalender/page.tsx (Tabelle Prüflast) und von
  tcms/arbeitskorb/ansicht.tsx (letzte Gruppen: ungeklärte Anlagen, Beschreibungen).
- apps/web/src/components/tcms: kontrollen/{badges,labels,liste}, feststellungen/teile,
  programm/{beschreibung,einrichtung,profil-anzeige}, bereich-b/leer, durchfuehrung/{karten,werte},
  ereignisse/{liste,texte,anlage-texte}, kalender/{zeitfenster,symbol}, admin/teile.
- apps/web/src/components/tcms: empfaenger, feststellung, heatmap, kopf, navigation, bereiche,
  zustellung, zustand, visual, format, text, ton, badges, icon, leer, disclaimer.
- Migrationen 20261019150200_tcms_mail_templates, 20261021150000_tcms_gwg_evidence_tax_retention,
  20261021171000_tcms_gwg_evidence_retention_lock (nur die aktuellen Fassungen ihrer Funktionen
  gelesen).
- Kein Lauf gegen den echten TCMS-Dienst und keine Bedienprobe im Browser: alle Nachstellungen mit
  jsdom bzw. Dienst-Attrappe.
- Verschachtelte Formulare außerhalb des TCMS-Bereichs (Muster des ersten Befunds) nicht geprüft.

### Verwaltung (zweite Runde)

- admin/settings/integrations/signal-embedding-\*.ts(x).
- server/settings: instanz-name.ts, portal-instanz-name.ts, accessible-display.ts, layout-data.ts.
- webauthn-metadata.ts nach etwa Z. 520 und audit-chain-status.tsx ab RecoveryCheckpointForm.
- mailbox/actions.ts ab Z. 200.
- Nicht abschließend geklärt: öffentliche Vollmacht-Signatur (/poa/sign) bei poaMode OFF, dort ist
  keine Modulprüfung sichtbar, möglicherweise bewusst wegen des Tokens.
- Nicht im Browser bedient: Alle Nachstellungen liefen auf Service-Ebene, nicht über die Formulare.

### GwG und Datenschutz (zweite Runde)

- clients/onboarding/stepper.tsx, steps.ts und Tests.
- clients/\[id\]/gwg/gwg-page-activation-mail.tsx und die meisten Dateien in
  clients/\[id\]/gwg/\__tests_\_.
- apps/web/src/server/gwg: persons, beneficial-owners, legal-entity, check-decisions,
  identity-source, retention, identity-document-validation, reverification (nur Auszug),
  identity-document-sets ab Z. 400.
- apps/web/src/server/dsgvo: anonymize-Module und client-retention.
- Regeln nicht oder nur angelesen: gwg-representative-authority-001, gwg-beneficial-owners-001,
  gwg-activation-gate-001, gwg-screening-001, gwg-person-links-001, gwg-control-export-001,
  elster-privacy-notice-001.
- Offen geblieben und nicht als Befund gemeldet: Selbstauskunft bietet nur Personalausweis an
  (Absicht nicht geklärt); sehr lange Eingaben im Assistenten können die Grenzen des Zwischenstands
  überschreiten (nur gelesen).
- Verfahrensdoku: Rollenmodell, Löschkonzept-Wortlaut und 6/8/10-Jahres-Angaben nicht einzeln gegen
  den Code geprüft; keine Bedienprobe im Browser, keine Prüfung mit laufendem Object Store oder
  Virenscanner.

### BWA, Lohn und Portal (zweite Runde)

- apps/web/src/server/inbox/{staging-upload,attachment-delivery}.ts.
- apps/web/src/server/mandate-expansion/{service,dependencies,gwg-structure}.ts, pdf.ts nur
  teilweise, artifacts.ts vor Z. 340.
- Portal-Seiten settings, tcms, taxone und forms/\[id\] im Detail.
- clients/\[id\]/elster: page.tsx, kontoabfrage-form.tsx, privacy-acknowledgement.tsx und actions.ts
  vor Z. 200.
- packages/mail/src/dispatch.ts und der Zustell-Worker.
- Eingabe negativer Beträge in den Zahlenfeldern der BWA-Planung wurde nicht im echten Browser
  geprüft.
- Die Befunde zum Vorgangswechsel wurden mit echten Komponenten in jsdom und am Next-Quelltext
  belegt, nicht in einer laufenden Next-Anwendung.

### Transaktionen und Wettläufe (zweite Runde)

- apps/worker/src/jobs/audit-rotate.ts, backup-run.ts, fido-mds-refresh.ts.
- apps/worker/src/jobs/audit-verify-check.ts, backup-drill.ts, health-alert.ts außerhalb der
  Schleifen.
- apps/worker/src/jobs/tcms-nachrichten.ts außerhalb 330-640.
- apps/web/src/server/tcms/\*\* bis auf portal/anlagen.ts (Teil).
- apps/web/src/server/risk/reanalyze.ts, delegate.ts, run-analysis.ts, research-lifecycle.ts (nur
  Suchtreffer).
- apps/web/src/server/auth/magic-link.ts (nur Suchtreffer).
- apps/web/src/server/inbox/accept-attachment.ts:337 hält eine 15-s-Transaktion über den
  S3-Schreibvorgang (commitWithinGuardTransaction); Verhalten bei langsamem Object Store nicht
  nachgestellt.
- apps/web/src/server/settings/smtp.ts und mail-dispatch.ts.
- Einzeltreffer des Lesen-dann-Schreiben-Scans ohne Einzelbeurteilung: server/bwa/plans.ts:141,
  server/n8n-settings/deliveries.ts:144 und :274, endpoints.ts:175,
  workflows/actions.ts:302/338/680, binders, contacts, custom-fields, filings.
- Von den 105 Lösch-/updateMany-Treffern nur form_template, document_type, client_handover,
  document_folder und tax_schedule am Code beurteilt; die übrigen nur anhand von Trefferzeile und
  Fremdschlüsselverhalten.

### Editoren, Vorschau und Kalender (zweite Runde)

- subsumtion/disclaimer-banner.tsx, subsumtion/herkunft-legende.tsx.
- server/risk/export/\* (nur nach „farbe“ durchsucht).
- components/document-dialogs, document-browser-utils, document-upload-button, folder-tree-picker,
  document-type-tree; document-actions nur als Suchtreffer.
- Serverseite des Dokumentenexplorers (Dokument- und Ordneraktionen).
- lib/xlsx/xml.ts; server/bwa/datev-parser.ts nur in Ausschnitten.
- calendar/appointment-pills, appointment-mails, decided-requests.
- lib/navigation-registry.ts Zeilen 141-639 (Eintragsliste).
- reminders/page.tsx, clients/\[id\]/reminders/reminders-block.tsx ab Zeile 131.
- handovers/actions.ts, forms/actions.ts ab Zeile 300, Workflow-Statistikseite.
- Keine Bedienprobe im laufenden Browser: Nachstellungen liefen über Vitest/jsdom, echte Aktionen
  gegen eine eigene Datenbank und kleine Skripte; ProseMirror-Verhalten mit echter Maus und
  Zwischenablage ist ungeprüft.
- REMINDER-TICKET-001 und die Berichte unter docs/reviews nur per Suche, nicht vollständig gelesen.

### Betrieb, Zeitstempel und Speicher (zweite Runde)

- packages/evidence/src/verify-checkpoint.ts.
- packages/storage/src/service.ts außerhalb der genannten Funktionen.
- packages/config/src/job-queues.ts ab Z. 420.
- scripts/ops-lib.sh vollständig; Rest von scripts/ops/backup.sh und restore.sh (überwiegend
  Tax-CMS).
- scripts/release/\* bis auf den Kopf des Smoke-Skripts.
- Offen, n8n-Rollback nach kleinerem n8n-Update: rollback.sh prüft nur die App-Migrationen, und die
  n8n-Datenbank wird ausschließlich von backup-full gesichert (backup.sh:890), nicht von
  update/deploy. Die Doku verlangt backup-full nur vor dem Major-Update. Ob ein älteres n8n 3.x auf
  einer von neuerem 3.x migrierten Datenbank scheitert, war ohne Image-Start nicht belegbar; deshalb
  nicht als Befund gemeldet.
- Offen, release.yml: Zeitlimit 45 Minuten für Bau, Scan, Smoke und Push beider Images nacheinander.
  Ein Abbruch zwischen den beiden Pushes hinterließe einen nicht überschreibbaren Tag, der von Hand
  zu klären ist. Ohne CI-Laufzeiten nicht belegbar.
- Offen, release.yml: migrations-required vergleicht nur mit dem unmittelbar vorigen Tag. Im
  gesehenen Code wird das Feld nur weitergereicht und angezeigt; eine Wirkung beim Überspringen
  einer Version ist nicht belegt.
- Nichts gegen echte Container, Registries, TSA-Dienste oder CI ausgeführt; keine Vitest-Läufe.

### Formulare gegen Aktionen (zweite Runde)

- Nur im Katalog gesehen, Formular und Action nicht Zeile für Zeile verglichen:
  gwg/person-roles-panel, add-id-doc-form, risk-assessment-form; mandate-expansion/dependencies,
  structure/editor, vdb.
- dashboard/rss-reader-manage, service-providers, reminders, admin/users/create-form, profile,
  login, components/client-contacts-panel.
- clients/new, clients/onboarding/new und \[id\] (nur Formularaufbau), document-upload-button,
  new-version-form, Kalender-Dialoge.
- portal: appointments, tax-master-data-form, inbox, settings; payroll/employee.
- admin: quantenlos, audit-chain, n8n, smtp, seller, signal-embedding, email-templates,
  invoice-categories, request-templates, document-types.
- tax-deadlines, inbox/attachment-review.
- TCMS: einrichtung/schritte (nur Betragsfeld), durchfuehrung/formulare und editor,
  portal/aufgabe-editor, freigabe-formulare, meldung-formular, risiken/detail (nur Dialogaufbau).
- Spaltenlängen der Datenbank wurden nicht systematisch gegen die Schemas abgeglichen, nur Formular
  gegen Zod-Schema.
- Kein Lauf gegen die vollständige Anwendung mit Datenbank; Nachstellungen mit echten Komponenten im
  Browser, echten Actions mit Attrappen und einer minimalen Next-App.

### Datenbankregeln gegen Code (zweite Runde)

- GwG-Trigger guard_gwg_cross_role_person_identity, guard_gwg_document_invite_and_claim,
  guard_gwg_id_document_scope_and_claim, guard_gwg_id_document_subject_and_set,
  guard_gwg_invite_check_scope_and_claim, guard_gwg_structure_binding: nicht gegen den Code
  abgeglichen.
- guard_tcms_referenced_document_retention, \_scope, \_version und guard_tcms_systemakteur: nicht
  gegen den Code abgeglichen.
- Übrige CHECKs an tax_notice (Bekanntgabe, Datenabruf, Regionen) und
  tax_notice_apply_calculated_reassessment: nur in der Liste gesehen, nicht gegen die Anlage eines
  Bescheids durchgespielt.
- year-end: Rückgabe und Verteilung (rollout) sowie das Schreiben von form_submission_revision nur
  über Policies und Löschkaskaden betrachtet.
- risk_los_ziehung, screening_review, inbound\_\*: Wertelisten nur per Suchtreffer gegen TypeScript
  abgeglichen.
- Aufrufstellen von settle_storage_intent in invoicing/archive.ts und risk/archive.ts nur als
  Treffer gesehen, nicht vollständig gelesen.
- Der Aufrufer von tcms-nachrichten.ts, der die Datenbankverbindung übergibt, wurde nicht geprüft.
- Keine Browserprobe: Die Texte in der Oberfläche sind aus dem Code abgeleitet.
