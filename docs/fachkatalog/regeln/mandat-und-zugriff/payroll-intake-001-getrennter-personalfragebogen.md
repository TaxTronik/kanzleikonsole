---
id: PAYROLL-INTAKE-001
title: Personalfragebogen mit getrennten Angaben und gesperrtem DATEV-Importgate
domain: mandat-und-zugriff
rule_type: product_rule
jurisdiction: DE
validity:
  valid_from: null
  valid_until: null
professional_owner_role: Berufsträger Lohn und Kanzleiorganisation
professional_review:
  status: unreviewed
  reviewer: null
  reviewed_at: null
  reviewed_content_hash: null
implementation:
  status: partial
  summary: >-
    Getrennte Erfassung, private Revisionen, Lohnanlagen und Prüfexporte sind implementiert.
    DATEV-Import ist mangels installierter Feldspezifikation und realer Importprobe gesperrt.
    Fachliche Freigabe und produktionsnahe Bedienabnahme stehen aus.
sources:
  - kind: product_documentation
    citation: Personalfragebogen mit getrennten Zugängen und Abnahmegrenzen
    path: docs/development/module/payroll-intake.md
    checked_at: '2026-08-31'
    primary: true
code_refs:
  - apps/web/src/app/payroll/employee/entry.tsx
  - apps/web/src/app/payroll/employee/page.tsx
  - apps/web/src/components/payroll-action-form.tsx
  - apps/web/src/server/payroll/definition.ts
  - apps/web/src/server/payroll/capability.ts
  - apps/web/src/server/payroll/service.ts
  - apps/web/src/server/payroll/staff-service.ts
  - apps/web/src/lib/fmt.ts
  - apps/web/src/server/payroll/storage.ts
  - apps/web/src/server/payroll/upload-form.ts
  - apps/web/src/server/payroll/export.ts
  - apps/web/src/server/payroll/pdf.ts
  - apps/web/src/server/documents/pdf-fonts.ts
  - apps/web/src/server/payroll/download.ts
  - apps/web/src/app/staff/(protected)/payroll/actions.ts
  - apps/web/src/app/staff/(protected)/payroll/page.tsx
  - apps/web/src/components/payroll-fields.tsx
  - apps/web/src/app/portal/(protected)/payroll/actions.ts
  - apps/web/src/app/payroll/employee/actions.ts
  - apps/web/src/app/portal/(protected)/payroll/page.tsx
  - apps/web/src/components/payroll-upload-resume.tsx
  - packages/db/prisma/migrations/20260831160000_payroll_intake/migration.sql
  - packages/db/prisma/migrations/20260831210000_payroll_intake_guards/migration.sql
  - packages/db/prisma/migrations/20260831220000_payroll_external_evidence/migration.sql
  - packages/db/prisma/migrations/20260831230000_payroll_submission_guards/migration.sql
  - packages/db/prisma/migrations/20260831240000_payroll_pending_sources/migration.sql
  - packages/db/prisma/migrations/20261222115000_payroll_employee_link_replacement/migration.sql
  - packages/db/prisma/migrations/20261222115001_payroll_staff_upload_review_gate/migration.sql
  - packages/db/prisma/migrations/20261222115002_payroll_unversioned_uploads/migration.sql
  - packages/db/prisma/migrations/20261228130000_festschreibung_abweichungen/migration.sql
  - packages/db/prisma/migrations/20261228130400_lohnangaben_festschreibung/migration.sql
  - packages/db/prisma/migrations/20261230234800_protokoll_ziehungen_speicherjournal/migration.sql
test_refs:
  - apps/e2e/tests/17-expansion.spec.ts
  - apps/web/src/server/payroll/__tests__/definition.test.ts
  - apps/web/src/lib/__tests__/fmt.test.ts
  - apps/web/src/server/payroll/__tests__/pdf.test.ts
  - apps/web/src/server/payroll/__tests__/storage.test.ts
  - apps/web/src/server/payroll/__tests__/upload-form.test.ts
  - apps/web/src/components/__tests__/payroll-action-form.test.tsx
  - apps/web/src/server/payroll/__tests__/export.test.ts
  - apps/web/src/server/payroll/__tests__/capability.test.ts
  - apps/web/src/server/documents/__tests__/pdf-fonts.test.ts
  - packages/db/src/__tests__/payroll-intake.test.ts
  - packages/db/src/__tests__/payroll-part-guards.test.ts
  - apps/web/src/server/payroll/__tests__/payroll-flow-db.test.tsx
  - apps/web/src/server/payroll/__tests__/action-surfaces.test.ts
  - apps/web/src/app/staff/(protected)/payroll/__tests__/page-switch.test.tsx
  - apps/web/src/app/portal/(protected)/payroll/__tests__/page-forms.test.tsx
  - apps/web/src/app/payroll/employee/__tests__/page-switch.test.tsx
  - packages/db/src/__tests__/festschreibung-regeln.test.ts
  - packages/db/src/__tests__/angriff-personal-protokoll.test.ts
feature_refs:
  - docs/development/module/payroll-intake.md
related_rules:
  - DOC-UPLOAD-JOURNAL-001
  - DOC-VERSION-IMMUTABILITY-001
  - DOC-PORTAL-SHARING-001
  - DOC-RETENTION-CLASS-001
  - FORM-PRESUBMIT-UPLOAD-001
tags:
  - lohn
  - mandantenportal
  - datenschutz
  - ungeprueft
---

# PAYROLL-INTAKE-001 — Personalfragebogen mit getrennten Angaben und gesperrtem DATEV-Importgate

## Kurzfassung

Ein standardmäßig deaktiviertes Modul bereitet einzelne Mitarbeiterneuanlagen für DATEV Lohn und Gehalt vor. Arbeitgeber und Arbeitnehmer geben getrennte Daten ab; nur berechtigte Lohnbearbeiter sehen den vollständigen Prüfstand. Das DATEV-Importgate bleibt mangels konkreter Formatspezifikation und realer Importprobe gesperrt.

## Wann gilt die Regel?

Für neu angelegte Personalvorgänge bei aktiviertem `payrollIntake`, aktivem Mandat und aktuellem Akteurszugriff. Der Arbeitnehmerlink gilt ausschließlich für den einen Vorgang, niemals für das Mandantenportal allgemein.

## Benötigte Angaben

Mandat, ausdrücklich berechtigter Arbeitgeberkontakt, Beschäftigtenbezeichnung, Zugriffsende und eingefrorener Formularstand. Der Arbeitgeber bestätigt Beschäftigung und Vergütung, der Arbeitnehmer seine eigenen Stammdaten. Berater-, Mandanten- und Personalnummer verlangen einen dokumentierten Abgleich mit dem Zielbestand. Nicht vergebene persönliche Nummern sind ausdrücklich auswählbar.

## Entscheidungslogik

`DRAFT` und `RETURNED` erlauben Änderungen am jeweils eigenen Bereich. Hat die beschäftigte Person ihren Teil abgegeben, sind ihre Angaben fest, auch wenn der Arbeitgeber noch nicht bestätigt hat; erst eine Rückgabe öffnet sie wieder. Abgaben und Änderungen verlangen die aktuelle Revision. `SUBMITTED` verlangt beide Bestätigungen; `REVIEWED` zusätzlich die Kanzleiprüfung. Eine Rückgabe verlangt beide Bestätigungen erneut. Änderungen bestätigter DATEV-Zuordnungen oder externer Nachweise erzeugen eine neue private Revision und heben eine bestehende Kanzleiprüfung auf.

Arbeitgeberrechte sind durch aktive vorgangsbezogene Kontaktfreigaben beschränkt. Arbeitnehmer erhalten einen einmaligen, gehashten Zugangsschlüssel und eine separate kurze Session. Jede Operation prüft Session, Einladung, Ablauf, Widerruf, Mandat und Modul neu. Neue Einladungen sperren alte Einladungen und deren Sessions. Den Arbeitnehmerlink stellen Kanzlei und Arbeitgeberkontakt aus, solange die arbeitnehmende Person nichts gespeichert hat. Ab der ersten gespeicherten Angabe oder begonnenen Anlage stellt nur noch die Kanzlei einen Ersatzlink aus, auch nach einer Rückgabe: Der Link öffnet den gespeicherten Stand und würde ihn dem Arbeitgeberkontakt offenlegen. Gastzugriffe verwenden ausschließlich eng begrenzte Datenbankfunktionen in leerem Kontext; sie erhalten keine allgemeinen Tenant- oder Mandantenrechte.

Anlagen haben eigene Lohnrechte und ein persistentes Uploadjournal. Quellen sind nach Abschluss unveränderlich. PDF und ZIP binden den geprüften Revisionsstand und die exakten Anlagenstände; erfolgreiche DATEV-Importe können nicht vorgespiegelt werden. Sofortmeldung bleibt eine getrennte externe Aufgabe mit revisionsgebundener Dokumentation, ohne automatische Übermittlung oder Fristerledigung.

## Ausnahmen und Grenzfälle

Ein abgelaufener, widerrufener, deaktivierter oder beendeter Vorgang sperrt Gastoperationen unmittelbar. Ein abgefangener Link stellt bis zum Widerruf ein Risiko dar; er ist kein Identitätsnachweis. Die Kanzlei verantwortet sichere Zustellung. Der gemeinsame Rückgabevermerk darf keine vertraulichen Arbeitnehmerdetails enthalten. Veraltete Revisionen, unbekannte Felder und widersprüchliche Nummernangaben werden abgewiesen. Offene Uploads der Beteiligten halten deren eigene Abgabe auf; die Meldung nennt den Grund. Offene Uploads der Kanzlei sind für die Beteiligten nicht sichtbar und halten nur die Kanzleiprüfung auf; die Kanzlei schließt sie auch im eingereichten Vorgang ab. Einen begonnenen Upload, zu dem die Originaldatei fehlt, verwirft die Kanzlei, auch den eines Beteiligten. Abgeschlossene Anlagen und Prüfexporte lassen sich nicht verwerfen. Neue Anlagen nimmt ein eingereichter Vorgang nicht an.

## Beispiele

Ein ausgewählter Arbeitgeberkontakt bestätigt Arbeitsbeginn und Vergütung. Ein zweiter Kontakt desselben Mandanten sieht den Vorgang nicht. Die beschäftigte Person trägt über ihren Link IBAN und Versicherungsnummer ein; diese Antworten und Anlagen bleiben dem Arbeitgeber verborgen. Nach beiderseitiger Abgabe erzeugt die Kanzlei einen geprüften PDF-Stand. Trotz bestätigter DATEV-Nummern bleibt der DATEV-Import ohne reale Formatabnahme gesperrt.

## Umsetzung in TaxTronik

Der Arbeitnehmerlink beginnt immer mit der Adresse des Mandantenportals, auch wenn die
Kanzlei ihn ausstellt. Ihre eigene Domain kann auf das Kanzleinetz begrenzt sein. Bis zur
Behebung vom 23.12.2026 zeigten Links der Kanzlei dorthin.

Die Sperre für Ersatzlinks liegt in der Datenbank
(`payroll_employee_invite_guard`) und zusätzlich in der Fachfunktion; das Portal
nennt statt des Knopfs die Lohnbearbeitung. Jede Ausstellung schreibt
`payroll.invite_issued` mit Person und Revision ins Audit. Die Migration hat
offene, nicht eingelöste Links zu Vorgängen mit gespeicherten Angaben einmalig
widerrufen, weil ihr Aussteller nicht gespeichert war.

Die Angaben der beschäftigten Person schreibt allein ihr Gastzugang. Die
Datenbankrolle der Anwendung legt die leere Zeile an und liest sie, hat aber kein
Recht zum Ändern oder Löschen; ein Trigger sperrt die Angaben nach der Abgabe
zusätzlich für jede Rolle. Der Gastzugang läuft ohne Kanzlei und Person im Kontext und ruft
nur die Funktionen `app.payroll_guest_*` auf, die Geheimnis und Sitzung selbst prüfen. Angemeldet
als `taxtronik_portal` gilt er der Datenbank als `PORTAL_GAST` und erreicht keine Tabelle
(`ACCESS-TENANT-RLS-001`, Nachtrag 29. Dezember 2026, ungeprüfter Entwurf).

Formulare gehören zum geöffneten Vorgang: Beim Wechsel der Person verfallen
Entwürfe, Bestätigungen, Nachweistexte und angezeigte Links. Die Bestätigung
„Mit dem Zielbestand abgeglichen“ gilt nur für den damit gespeicherten Stand.
Der Gastzugang nimmt nur Formulare des Vorgangs an, zu dem die Sitzung gehört.

Fragebogen, DATEV-Nummern und Nachweis zur Sofortmeldung senden die Revision mit,
aus der ihre Eingaben stammen. Hat inzwischen jemand anderes dieselben Angaben
geändert, weist der Server das Speichern ab, auch wenn die Seite zwischendurch neu
geladen wurde. Andere Änderungen am Vorgang halten eine offene Eingabe nicht auf.

Vorgänge beendeter oder gesperrter Mandate bleiben in der Kanzleiliste. Ihr
Detail zeigt neben der Liste den Hinweis „Mandat nicht aktiv.“. Die Listen
blättern und führen damit zu jedem Vorgang.

Lohnanlagen und Prüfexporte liegen im Bucket `general`, der erst seit dem 30. Dezember 2026
versioniert ist. Hat eine ältere Anlage keine Objektversion, binden Schlüssel, Größe und SHA-256
den Stand; jeder Abruf prüft Größe und SHA-256. Beim Verwerfen eines begonnenen Uploads merkt
die Anwendung das Objekt zur Bereinigung vor (`storage_orphan`) und schreibt
`payroll.upload_discarded` mit dessen Herkunft ins Audit. Lohnberechtigte können in der
Datenbank nur den Speicherort eines noch offenen Uploads vormerken, den sie sehen; lesen kann das
Journal nur der Systemprozess (ungeprüfter Entwurf, 29. Dezember 2026).

Anlagen von Arbeitgeber und beschäftigter Person legt das Portal ungeprüft an; abgeschlossen sind
sie erst, wenn der Worker sie erneut geprüft hat (`DOC-UPLOAD-JOURNAL-001`, ungeprüfter Entwurf, 30. Dezember 2026). Bis dahin zeigt die Liste „Virenprüfung läuft“, und der Teil lässt sich nicht
abgeben, damit die Kanzlei einen vollständigen Stand erhält. Eine abgewiesene Anlage ist zu
entfernen.

Hintergrundprozesse lesen nur diese Anlagen. Was die Kanzlei hochlädt oder als Prüfexport
erzeugt, bleibt ihnen verborgen; `verify:client-access` prüft das je Zeile (ungeprüfter Entwurf, 30. Dezember 2026).

Oberfläche, PDF-Kopf und Exporte zeigen Bezeichnungen statt interner Werte,
Datumsangaben deutsch und Zeitpunkte in Kanzleizeit.

Nach erfolgreicher Einlösung öffnet der Browser den Fragebogen mit der
erteilten Einzelsitzung unter der Adresse `/payroll/employee`. Die
Einladungskennung im URL-Fragment und der Öffnen-Knopf entfallen.
Der Browsertest prüft die Ansicht und das Speichern nach diesem Übergang.

Bruttovergütung und Wochenstunden liest der Fragebogen in deutscher
Schreibweise („3.500,00“, „38,5“). Mehrdeutige Angaben wie „3,500.00“ werden mit
dem Feldnamen abgewiesen; gespeichert bleibt der eingegebene Text.

Bei der Anlage wird die Ablaufzeit auf 23:59:59,999 Uhr des ausgewählten
Berliner Kalendertags gesetzt. Die frühere Offsetberechnung addierte die
Millisekunden zweimal und ließ den Vorgang bis in den Folgetag reichen.
Die Zeitgrenzentests prüfen die Tage beider Uhrenwechsel.

Beim Speichern und Abgeben vergleicht der Arbeitnehmerfragebogen das
Geburtsdatum mit dem aktuellen Berliner Kalendertag. Dieser Tag ist als
Geburtsdatum zulässig. Ein Datum danach liefert die Meldung „Geburtsdatum
liegt in der Zukunft.“

Die Kanzleiansicht begrenzt die Formularspalten auf schmalen Bildschirmen und
bricht lange Feldbezeichnungen um. Externe Prüfung, Nachweis, Dateiauswahl,
Prüfentscheidung und Exportformat besitzen zugeordnete sichtbare Beschriftungen.
Diese technische Layout- und Bedienkorrektur verändert keine Feldnamen,
Auswahlwerte, Pflichtangaben, Zugriffsprüfung oder fachlichen Statusübergänge.

Die Oberflächen liegen unter `/staff/payroll`, `/portal/payroll` und `/payroll/employee`. Was auch der Arbeitgeberkontakt kann, steht in `server/payroll/service.ts` und erhält den Zugang der Oberfläche als Argument (`staffAccess` oder `portalAccess`); Schritte nur für die Kanzlei stehen in `staff-service.ts`. Kanzleizugriff verlangt `PAYROLL_MANAGE`. Fachlich relevante Antworten, Bestätigungen, externe Nachweise und Quellen werden privat revisionsgebunden; technische Audit-Evidenz enthält keine Antworttexte oder persönlichen Nummern. Lohnanlagen sind keine allgemein sichtbaren Dokumente. Private Vorgangsbestände gehören zum bestehenden Löschkonzept, ohne erfundene gesetzliche Frist oder zusätzlichen Massenlöschlauf.

## Bekannte Abweichungen und Grenzen

Der DATEV-Import ist bewusst nicht implementiert. Die Anwendung ersetzt keine Lohnabrechnung, rechtliche Beschäftigungsbeurteilung, Sofortmeldung oder weitere elektronische Meldungen. Steuer-ID erhält nur eine ausgewiesene Formatprüfung; IBAN- und Versicherungsnummer-Prüfziffern beweisen keine Vergabe oder Kontoinhaberschaft. Die IBAN-Prüfung ist keine vollständige länderspezifische Registerprüfung. Fachliche Freigabe, Datenschutz-/Aufbewahrungsorganisation und produktionsnahe Bedienabnahme bleiben offen.

Bis zum 28. Dezember 2026 ließen sich die Angaben der beschäftigten Person (`payroll_employee_data.answers`) in der Datenbank mit der Lohn-Rolle noch nach der Kanzleiprüfung ändern (Befund SP-09). Die Anwendung bot das nicht an.

## Fachliche Prüffragen

Welche Felder und Nachweise sind für den konkreten Beschäftigungsfall erforderlich und zulässig? Wer bestätigt Arbeitgeberangaben und prüft externe Meldungen? Wie werden Links sicher zugestellt und falsche Adressierungen korrigiert? Welche Aufbewahrungs- und Löschgründe gelten für den gesamten privaten Vorgang? Welche installierte DATEV-Version und reale Importprobe erlauben später eine Formatabnahme?

## Technische Nachweise

Der Eingabetest prüft die Sommergrenze zum 2. Juli 2026 und die Wintergrenze
zum 20. November 2026. Ab Berliner Mitternacht werden der jeweils neue Tag
akzeptiert und der Folgetag als zukünftig abgewiesen. Am Abend des 1. Juli
ist der 2. Juli bis zum Tageswechsel noch eine zukünftige Eingabe.

Die referenzierten Tests prüfen Plausibilitätsgrenzen, Revisionsbindung, Arbeitgebertrennung, Gastisolation, einmalige Einlösung, Widerruf und das gesperrte DATEV-Gate. `payroll-part-guards.test.ts` belegt, dass die Kanzlei die Angaben der beschäftigten Person nicht ändern oder löschen kann und dass sie ab der Abgabe bis zur Rückgabe feststehen. `payroll-part-guards.test.ts` und `payroll-flow-db.test.tsx` belegen, die Kanzlei als App-Rolle und das Portal als Portalrolle, die Ersatzlinksperre, die Portaladresse im Link der Kanzlei, offene, abgeschlossene und verworfene Uploads, Anlagen ohne Objektversion auf allen drei Wegen, die Übersicht bei beendetem Mandat und das Blättern. Die Seitentests `page-switch.test.tsx` und `page-forms.test.tsx` belegen die mitgesendete Revision bei offenen Eingaben. Datenbanktests benötigen getrennte Owner-/App-Verbindungen einer isolierten Testdatenbank; ein übersprungener Test ist kein erfolgreicher Nachweis. Storage- und Bedienabnahme sowie fachliche Freigabe sind davon getrennt zu dokumentieren.

`festschreibung-spalten.test.ts` belegt die festen Angaben eines geprüften Vorgangs und eines
eingelösten Links, `festschreibung-regeln.test.ts` das fehlende Lösch- und Änderungsrecht.
