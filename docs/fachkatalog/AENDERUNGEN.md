---
exceptions:
  - id: FK-EXC-20261228-142
    date: '2026-12-28'
    paths:
      - 'apps/web/src/app/staff/(protected)/clients/[id]/gwg/__tests__/mandantenart-db.test.tsx'
      - apps/web/src/server/gwg/__tests__/vernichtete-pruefung-db.test.ts
    rule_ids:
      - GWG-REPRESENTATIVE-AUTHORITY-001
      - GWG-RETENTION-DESTRUCTION-001
    reason: >-
      Nur die Testdaten sind geändert: Legt ein Test die Zuständigkeit zusammen
      mit dem Mandanten an, übernimmt Prisma die Kanzlei jetzt vom Mandanten und
      nimmt sie nicht mehr einzeln an. Angelegt wird dieselbe Zeile; Prüfungen und
      Sollwerte sind unverändert. Keine fachliche Freigabe.
    tests:
      - 'apps/web/src/app/staff/(protected)/clients/[id]/gwg/__tests__/mandantenart-db.test.tsx'
      - apps/web/src/server/gwg/__tests__/vernichtete-pruefung-db.test.ts
    reviewer: Claude (automatisierter technischer Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20261228-141
    date: '2026-12-28'
    paths:
      - 'apps/web/src/app/staff/(protected)/reports/data.ts'
      - apps/worker/src/jobs/fibu-abholung-holen.ts
      - packages/db/prisma/migrations/20261228140200_fremdschluessel_indizes/migration.sql
    rule_ids:
      - ACCESS-CLIENT-MODE-001
      - ACCESS-TENANT-RLS-001
      - FIBU-NACHWEIS-001
    reason: >-
      In den beiden Programmdateien ist nur der Kommentar geändert: Zeiteinträge
      haben jetzt eine Beziehung zum Mandanten, und das Mandantenpaar prüft ein
      Fremdschlüssel statt eines Triggers. Abfragen und Ablauf sind unverändert.
      Die Migration legt fünf Indizes an; sie ändern keine Zeile, kein Recht und
      kein Ergebnis. Keine fachliche Freigabe.
    tests:
      - 'apps/web/src/app/staff/(protected)/reports/__tests__/top-clients-db.test.ts'
      - packages/db/src/__tests__/fk-index-gate.test.ts
  - id: FK-EXC-20261228-180
    date: '2026-12-28'
    paths:
      - packages/db/prisma/sql/policies/elster_privacy_acknowledgement.elster_privacy_acknowledgement_self.sql
      - packages/db/prisma/sql/policies/elster_uebermittlung.elster_uebermittlung_access.sql
      - packages/db/prisma/sql/policies/elster_uebermittlung_ereignis.elster_uebermittlung_ereignis_access.sql
      - packages/db/prisma/sql/policies/gwg_onboarding_draft.gwg_onboarding_draft_isolation.sql
    rule_ids:
      - ELSTER-PRIVACY-NOTICE-001
      - FIBU-ELSTER-USTVA-001
      - GWG-SELF-ONBOARDING-001
    reason: >-
      Die Policies bestimmen Kanzlei, Akteur und Umfang der Mandanten einmal je
      Anweisung statt je Zeile (ACCESS-CLIENT-MODE-001, ACCESS-TENANT-RLS-001).
      Wer welche Zeile liest, anlegt, ändert oder löscht, ist gleich geblieben;
      der Vergleich aller Tabellen mit dem Stand davor zeigte keine Abweichung.
      Keine fachliche Freigabe.
    tests:
      - packages/db/src/__tests__/policies-je-anweisung.test.ts
      - packages/db/src/__tests__/schutzklassen.test.ts
    reviewer: Claude (automatisierter technischer Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20261228-007
    date: '2026-12-28'
    paths:
      - 'apps/web/src/app/staff/(protected)/clients/[id]/change-requests/__tests__/notiz.test.tsx'
      - 'apps/web/src/app/staff/(protected)/clients/[id]/change-requests/row.tsx'
    rule_ids:
      - ACCESS-CLIENT-MODE-001
    reason: >-
      Nur die Beschriftung des Notizfelds ist geändert. Sie sagt jetzt, dass der
      Mandant die Notiz im Portal liest; das war schon vorher so. Entscheidung,
      Speicherung, Anzeige im Portal und Zugriff sind unverändert. Keine
      fachliche Freigabe.
    tests:
      - 'apps/web/src/app/staff/(protected)/clients/[id]/change-requests/__tests__/notiz.test.tsx'
    reviewer: Claude (automatisierter technischer Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20261228-006
    date: '2026-12-28'
    paths:
      - 'apps/web/src/app/staff/(protected)/documents/__tests__/page-labels.test.tsx'
    rule_ids:
      - ACCESS-INTERNAL-DOCUMENT-001
    reason: >-
      Der Test ersetzt das Modul mit der Rollenprüfung und braucht deshalb die
      Funktion, die die Dokumentenseite jetzt zusätzlich aufruft. Geprüft wird
      weiter nur die Beschriftung der Ablagepfade. Keine fachliche Freigabe.
    tests:
      - 'apps/web/src/app/staff/(protected)/documents/__tests__/page-labels.test.tsx'
    reviewer: Claude (automatisierter technischer Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20261228-005
    date: '2026-12-28'
    paths:
      - scripts/fibu/vertragstest.sh
    rule_ids:
      - FIBU-DIENST-001
    reason: >-
      Nur der Standardport des Vertragstests ist geändert. Er lag in dem Bereich,
      aus dem Linux ausgehenden Verbindungen Ports gibt, und war dadurch
      gelegentlich belegt. Vertrag, Prüfung und Produkt sind unverändert. Keine
      fachliche Freigabe.
    tests:
      - scripts/tests/ci-laeufe.test.mjs
    reviewer: Claude (automatisierter technischer Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20261228-004
    date: '2026-12-28'
    paths:
      - 'apps/web/src/app/portal/(protected)/forms/__tests__/entwurf-veraltet-db.test.tsx'
      - 'apps/web/src/app/portal/(protected)/requests/[id]/__tests__/antwort-dokument-db.test.tsx'
      - 'apps/web/src/app/staff/(protected)/admin/dsgvo-retention/__tests__/anonymisierung-db.test.ts'
      - 'apps/web/src/app/staff/(protected)/admin/gwg-retention/__tests__/actions-db.test.ts'
      - 'apps/web/src/app/staff/(protected)/admin/privacy/__tests__/consent-options-db.test.tsx'
      - 'apps/web/src/app/staff/(protected)/clients/[id]/notices/filings/__tests__/freigabe-db.test.ts'
      - 'apps/web/src/app/staff/(protected)/clients/[id]/privacy/__tests__/consent-db.test.ts'
      - 'apps/web/src/app/staff/(protected)/documents/__tests__/bulk-actions-ci.test.ts'
      - 'apps/web/src/app/staff/(protected)/documents/__tests__/bulk-actions-db.test.ts'
      - 'apps/web/src/app/staff/(protected)/documents/__tests__/folder-concurrency-db.test.ts'
      - 'apps/web/src/app/staff/(protected)/invoices/__tests__/liste-db.test.tsx'
      - apps/web/src/server/compliance/__tests__/verfahrensdoku-db.test.ts
      - apps/web/src/server/documents/__tests__/retag-db-ci.test.ts
      - apps/web/src/server/dsgvo/__tests__/client-data-register-db.test.ts
      - apps/web/src/server/fibu/__tests__/elster-db.test.ts
      - apps/web/src/server/fibu/__tests__/elster.test.ts
      - apps/web/src/server/fibu/__tests__/uebergabe-db.test.ts
      - apps/web/src/server/fibu/taxone/__tests__/eingang.test.ts
      - apps/web/src/server/fibu/taxone/__tests__/fragen-ohne-verlauf.test.tsx
      - apps/web/src/server/fibu/taxone/__tests__/rueckfragen.test.ts
      - apps/web/src/server/gwg/__tests__/control-list-db.test.ts
      - apps/web/src/server/gwg/__tests__/services-db-ci.test.ts
      - apps/web/src/server/poa/__tests__/poa-services-db-ci.test.ts
      - apps/web/src/server/poa/__tests__/signatur-mail-db.test.ts
      - apps/web/src/server/risk/__tests__/markierung-verantwortlich-db.test.ts
      - apps/web/src/server/risk/__tests__/reformat-db.test.ts
      - apps/web/src/server/risk/__tests__/research-stammdaten-db.test.ts
      - apps/web/src/server/storage/__tests__/storage-failure-downloads.test.ts
    rule_ids:
      - ACCESS-CLIENT-MODE-001
      - DOC-PORTAL-SHARING-001
      - DSGVO-CONSENT-SNAPSHOT-001
      - DSGVO-MANDATE-ANONYMIZATION-001
      - ELSTER-PRIVACY-NOTICE-001
      - FIBU-DIENST-001
      - FIBU-ELSTER-USTVA-001
      - FIBU-NACHWEIS-001
      - FORM-SCHEMA-SNAPSHOT-001
      - GOBD-VERFAHRENSDOKU-001
      - GWG-CONTROL-EXPORT-001
      - GWG-RETENTION-DESTRUCTION-001
      - INV-STORNO-REFERENCE-001
      - PORTAL-INBOX-SUBMISSION-001
      - REMINDER-TICKET-001
      - RISK-AI-SUGGESTION-001
      - RISK-ARCHIVE-SNAPSHOT-001
      - RISK-EXTERNAL-ANONYMIZATION-001
      - TCMS-NACHWEIS-001
    reason: >-
      Nur Testdateien. Die DB-Suiten starten über den gemeinsamen Aufbau dbSuite
      und laufen je Prozess auf einer eigenen Kopie der Datenbank. Die einzelnen
      Verdrahtungstests ersetzt scripts/tests/db-suites-ci.test.mjs. Doppel und
      Fixtures folgen dem ausdrücklichen mandantId null in den Akteuren von fibu
      und Tax-CMS. Geprüfte Sollwerte bleiben gleich. Keine fachliche Freigabe.
    tests:
      - scripts/tests/db-suites-ci.test.mjs
      - packages/db/src/__tests__/prozess-datenbank.test.ts
    reviewer: Claude (automatisierter technischer Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20261228-003
    date: '2026-12-28'
    paths:
      - apps/web/src/server/fristen/__tests__/kontrollbuch-zaehlung-db.test.ts
      - packages/evidence/src/__tests__/fixtures/pruefkette-format.json
    rule_ids:
      - AUDIT-ARCHIVE-001
      - AUDIT-HASH-CHAIN-001
      - TAX-CONTROL-STATUS-001
    reason: >-
      Nur Testdateien. Der Zähltest des Kontrollbuchs folgt der vereinfachten
      Typangabe des Datenbank-Clients; geprüfte Sollwerte und Abfragen bleiben
      gleich. Neu sind feste Vektoren für das Format der Prüfkette, die Code und
      ein unabhängiges Python-Skript gleich berechnen müssen. Hashes und
      Produktverhalten sind unverändert. Keine fachliche Freigabe.
    tests:
      - apps/web/src/server/fristen/__tests__/kontrollbuch-zaehlung-db.test.ts
      - packages/evidence/src/__tests__/pruefkette-format.test.ts
    reviewer: Claude (automatisierter technischer Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20261228-002
    date: '2026-12-28'
    paths:
      - apps/web/next.config.mjs
      - apps/web/scripts/verify-standalone-trace.mjs
      - apps/web/src/app/staff/(protected)/dashboard/page.tsx
    rule_ids:
      - INV-DUE-OVERDUE-001
      - INV-STORNO-REFERENCE-001
      - MAIL-INBOX-001
      - PORTAL-INBOX-SUBMISSION-001
    reason: >-
      Technische Änderungen ohne Regelwirkung. Next bietet /_next/image nicht
      mehr an, und sharp fehlt im Standalone-Paket; die App nutzt next/image
      nicht. Die Prüfung des Pakets startet zusätzlich den Thread des
      BWA-Imports. Das Dashboard liest zuerst, ob die Checkliste zur
      Inbetriebnahme ausgeblendet ist, und lässt dann ihre übrigen Abfragen weg;
      sichtbar ist dasselbe. Rechnungsanzeige, Portal-Eingang und Mail-Eingang
      sind nicht berührt. Keine fachliche Freigabe.
    tests:
      - apps/web/src/server/setup/__tests__/status-transaction.test.ts
      - apps/web/src/app/staff/(protected)/dashboard/__tests__/page-work-basket.test.tsx
    reviewer: Claude (automatisierter technischer Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20261228-001
    date: '2026-12-28'
    paths:
      - .forgejo/workflows/ci.yml
      - scripts/release/check-release-gates.mjs
    rule_ids:
      - ASSURANCE-RELEASE-EVIDENCE-001
    reason: >-
      Neuer Pflichtjob tcms-vertrag: Er baut den TCMS-Dienst aus dem Commit des
      vendorten Vertrags und führt den vorhandenen Vertragstest des Clients
      dagegen aus, aufgebaut wie fibu-vertrag. Das Release-Gate verlangt ihn.
      shellcheck prüft zusätzlich die Skripte unter scripts/tcms. Übrige Jobs,
      Zeitgrenzen und Nachweise sind unverändert. Keine fachliche Freigabe.
    tests:
      - packages/tcms-client/src/__tests__/vertrag.contract.test.ts
      - scripts/tests/ci-laeufe.test.mjs
      - scripts/release/tests/check-release-gates.test.mjs
    reviewer: Claude (automatisierter technischer Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20261227-002
    date: '2026-12-27'
    paths:
      - .forgejo/workflows/ci.yml
      - .forgejo/workflows/release.yml
      - scripts/release/check-release-gates.mjs
      - scripts/release/tests/check-release-gates.test.mjs
    rule_ids:
      - ASSURANCE-RELEASE-EVIDENCE-001
    reason: >-
      Quality und Release Images teilen sich die Gruppe ci-dienste und laufen
      nacheinander, weil ihre Jobs feste Ports auf dem Runner belegen. Läufe
      warten, statt gleichzeitig zu starten oder ältere abzubrechen. Das
      Release-Gate verlangt diese Einstellung jetzt in beiden Workflows. Der
      Vertragstest mit fibu entfernt vorher Reste eines abgebrochenen Laufs.
      Neu ist ein Prüfschritt im Job quality. Pflichtjobs, übrige Schritte,
      Zeitgrenzen und Nachweise sind unverändert. Keine fachliche Freigabe.
    tests:
      - scripts/tests/ci-laeufe.test.mjs
      - scripts/release/tests/check-release-gates.test.mjs
    reviewer: Claude (automatisierter technischer Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20261227-001
    date: '2026-12-27'
    paths:
      - .forgejo/workflows/ci.yml
    rule_ids:
      - ASSURANCE-RELEASE-EVIDENCE-001
    reason: >-
      Der Job db betreibt seinen Wegwerf-Server ohne fsync, wie es der fibu-Test
      im Job restore schon tut. Mit fsync warten die Commits der Tests auf die
      Platte des Runners und können bei hoher Last an der Zeitgrenze scheitern.
      Kein Test des Jobs prüft, ob Daten einen Absturz des Servers überstehen.
      Suiten, Zeitgrenzen, übrige Schritte und Pflichtjobs sind unverändert.
      Keine fachliche Freigabe.
    tests:
      - scripts/tests/db-suites-ci.test.mjs
    reviewer: Claude (automatisierter technischer Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20261226-007
    date: '2026-12-26'
    paths:
      - apps/web/src/app/staff/(protected)/clients/[id]/privacy/__tests__/consent-db.test.ts
      - apps/web/src/app/staff/(protected)/documents/__tests__/bulk-actions-db.test.ts
      - apps/web/src/app/staff/(protected)/documents/__tests__/folder-concurrency-db.test.ts
      - apps/web/src/server/invoicing/__tests__/invoice-concurrency-db.test.ts
      - packages/storage/src/__tests__/s3-timeouts.test.ts
    rule_ids:
      - ACCESS-TENANT-RLS-001
      - DOC-OBJECT-LOCK-001
      - DOC-PORTAL-SHARING-001
      - DSGVO-CONSENT-SNAPSHOT-001
      - INV-LIFECYCLE-FREEZE-001
    reason: >-
      Nur Tests ändern sich. Vier Sperrtests fragen PostgreSQL über einen
      gemeinsamen Helfer, ob ein Vorgang auf genau die haltende Sitzung
      wartet, statt mit eigenen Schleifen. Der Test der Zeitlimits zum
      Object Store setzt das kurze Limit erst nach der Antwort. Die
      geprüften Regeln und das Produktverhalten sind unverändert. Keine
      fachliche Freigabe.
    tests:
      - apps/web/src/app/staff/(protected)/clients/[id]/privacy/__tests__/consent-db.test.ts
      - apps/web/src/app/staff/(protected)/documents/__tests__/bulk-actions-db.test.ts
      - apps/web/src/app/staff/(protected)/documents/__tests__/folder-concurrency-db.test.ts
      - apps/web/src/server/invoicing/__tests__/invoice-concurrency-db.test.ts
      - packages/storage/src/__tests__/s3-timeouts.test.ts
    reviewer: Claude (automatisierter technischer Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20261226-006
    date: '2026-12-26'
    paths:
      - .forgejo/workflows/ci.yml
    rule_ids:
      - ASSURANCE-RELEASE-EVIDENCE-001
    reason: >-
      Der Job e2e-paranoid startet SeaweedFS mit -volume.max=500 wie die
      Produktion statt mit 0. Mit 0 hängt die Zahl der Volumes vom freien
      Plattenplatz des Runners ab, und Uploads können mit HTTP 500 scheitern.
      Lokal mit 20 GB Platz nachgestellt; der E2E-Lauf in der CI steht aus.
      Buckets, Object-Lock, übrige Schritte, Zeitlimits und Pflichtjobs sind
      unverändert. Keine fachliche Freigabe.
    tests:
      - apps/e2e/tests/08-differential.spec.ts
    reviewer: Claude (automatisierter technischer Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20261226-005
    date: '2026-12-26'
    paths:
      - apps/web/src/app/staff/(protected)/clients/[id]/gwg/__tests__/mandantenart-db.test.tsx
      - apps/web/src/app/staff/(protected)/clients/[id]/gwg/__tests__/rollenbereich-db.test.tsx
    rule_ids:
      - GWG-BENEFICIAL-OWNERS-001
      - GWG-IDENTIFICATION-EVIDENCE-001
      - GWG-REPRESENTATIVE-AUTHORITY-001
      - GWG-RISK-REVIEW-001
    reason: >-
      Nur zwei Tests ändern sich. Sie warten bis zu 10 s statt 1 s auf das
      Ende der Server-Aktion und ihre Wirkung (Neuladen, Meldung,
      gespeicherter Wert). Ein Fall wartet auf das Neuladen der Seite statt
      auf eine Bedingung, die schon vorher erfüllt war. Geprüfte Sollwerte,
      GwG-Formulare und Regeln sind unverändert. Keine fachliche Freigabe.
    tests:
      - apps/web/src/app/staff/(protected)/clients/[id]/gwg/__tests__/mandantenart-db.test.tsx
      - apps/web/src/app/staff/(protected)/clients/[id]/gwg/__tests__/rollenbereich-db.test.tsx
    reviewer: Claude (automatisierter technischer Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20261226-004
    date: '2026-12-26'
    paths:
      - packages/evidence/src/__tests__/anchor-schedule-db.test.ts
    rule_ids:
      - AUDIT-RFC3161-ANCHOR-001
    reason: >-
      Nur ein Test ändert sich. Der abgelaufene Lease entsteht jetzt durch
      einen gesetzten Ablauf statt durch 300 ms Lease-Dauer, die auf
      langsamen Rechnern schon vor der TSA-Anfrage um waren. Die
      gespeicherte Lease-Dauer prüft der Test zusätzlich. Verankerung,
      Lease und Regel sind unverändert. Keine fachliche Freigabe.
    tests:
      - packages/evidence/src/__tests__/anchor-schedule-db.test.ts
    reviewer: Claude (automatisierter technischer Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20261226-003
    date: '2026-12-26'
    paths:
      - .forgejo/workflows/ci.yml
    rule_ids:
      - ASSURANCE-RELEASE-EVIDENCE-001
    reason: >-
      Der Job e2e-paranoid spielt zusätzlich einen Queue-Bestand aus BullMQ 5
      in eine eigene Redis-Datenbank ein und prüft seine Übernahme. Der Job
      ops installiert seit 4f5f78b5 nginx-core statt nginx-light, weil
      Ubuntu 22.04 nginx-light ohne limit_req baut; der Eintrag dazu fehlte.
      Übrige Schritte, Dienste, Zeitlimits und Pflichtjobs sind unverändert.
      Keine fachliche Freigabe.
    tests:
      - apps/worker/src/__tests__/queue-bestand.redis.test.ts
      - scripts/tests/testaufrufe-ci.test.mjs
      - scripts/tests/nginx-template.test.mjs
    reviewer: Claude (automatisierter technischer Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20261226-002
    date: '2026-12-26'
    paths:
      - scripts/ci/scan-service-images.mjs
    rule_ids:
      - ASSURANCE-RELEASE-EVIDENCE-001
    reason: >-
      Der Hinweis zum Anfragelimit einer abgelehnten Herstellerabfrage
      kommt jetzt aus den gespeicherten Antwortköpfen, weil curl 7.81 auf
      dem Runner die bisherige Ausgabeform nicht kennt. Abgefragte
      Quellen, Bewertung und Sperrwirkung des Scans sind unverändert.
      Keine fachliche Freigabe.
    tests:
      - scripts/tests/service-image-security.test.mjs
    reviewer: Claude (automatisierter technischer Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20261226-001
    date: '2026-12-26'
    paths:
      - apps/web/src/app/staff/(protected)/knowledge/actions.ts
    rule_ids:
      - ACCESS-TENANT-RLS-001
    reason: >-
      Beim Bearbeiten eines Wissensartikels prüft die Action die Kategorie
      jetzt wie beim Anlegen gegen den eigenen Tenant. Die Regel zur
      Tenant-Trennung ist unverändert, der Code hält sie an dieser Stelle
      nun ein. Keine fachliche Freigabe.
    tests:
      - apps/web/src/app/staff/(protected)/knowledge/__tests__/articles-db.test.tsx
    reviewer: Claude (automatisierter technischer Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20261222-501
    date: '2026-12-22'
    paths:
      - apps/web/src/app/portal/(protected)/forms/page.tsx
      - apps/web/src/app/portal/(protected)/inbox/page.tsx
    rule_ids:
      - ACCESS-TENANT-RLS-001
    reason: >-
      Nur das Rücksprungziel der Umleitung zur Anmeldung ist ergänzt;
      Abfragen, Sichtbarkeit und Anzeige der Seiten sind durch dieses
      Paket unverändert. Keine fachliche Freigabe.
    tests:
      - apps/web/src/app/portal/(protected)/__tests__/login-return-to.test.ts
      - apps/web/src/lib/__tests__/return-to.test.ts
    reviewer: Claude (automatisierter technischer Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20261222-502
    date: '2026-12-22'
    paths:
      - apps/web/src/app/portal/(protected)/forms/page.tsx
      - apps/web/src/app/portal/(protected)/forms/[id]/page.tsx
      - apps/web/src/app/portal/(protected)/requests/page.tsx
      - apps/web/src/app/portal/(protected)/requests/[id]/page.tsx
      - apps/web/src/app/portal/(protected)/invoices/page.tsx
      - apps/web/src/app/portal/(protected)/steuer/page.tsx
      - apps/web/src/app/portal/(protected)/forms/__tests__/page.test.tsx
      - apps/web/src/app/portal/(protected)/requests/[id]/__tests__/page.test.tsx
      - apps/web/src/app/portal/(protected)/requests/[id]/__tests__/internal-comment-visibility.test.ts
      - apps/web/src/app/staff/(protected)/clients/[id]/notices/filings/__tests__/freigabe-db.test.ts
    rule_ids:
      - ACCESS-TENANT-RLS-001
    reason: >-
      Die Portalseiten nennen über die gemeinsame Hülle portalPage Mandant
      und Kontakt, für die sie gerendert sind. Abfragen, Sichtbarkeit,
      Beträge und Status der Seiten sind unverändert; die Render-Tests
      setzen die Seite unter das Layout desselben Mandanten. Keine
      fachliche Freigabe.
    tests:
      - apps/web/src/app/portal/(protected)/__tests__/shown-client-page.test.tsx
      - apps/e2e/tests/30-portal-profilwechsel.spec.ts
    reviewer: Claude (automatisierter technischer Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20261222-503
    date: '2026-12-22'
    paths:
      - apps/web/src/app/portal/(protected)/appointments/request-form.tsx
    rule_ids:
      - APPT-BERLIN-WALLCLOCK-001
    reason: >-
      Das Entfernen eines Terminwunschs trifft jetzt den gewählten
      Eintrag, die Bestätigung steht außerhalb des Formulars, und das
      Formular sendet den angezeigten Mandanten mit. Vorbelegung und
      Berliner Ortszeit sind unverändert. Keine fachliche Freigabe.
    tests:
      - apps/web/src/app/portal/(protected)/appointments/__tests__/request-form.test.tsx
      - apps/web/src/components/__tests__/berlin-form-defaults.test.tsx
    reviewer: Claude (automatisierter technischer Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20261222-504
    date: '2026-12-22'
    paths:
      - apps/web/src/app/portal/(protected)/forms/page.tsx
      - apps/web/src/app/portal/(protected)/forms/__tests__/page.test.tsx
    rule_ids:
      - FORM-SCHEMA-SNAPSHOT-001
    reason: >-
      Die Formularliste lädt nur die angezeigten Spalten und blättert
      erledigte Formulare. Status, Sichtbarkeit und Bearbeitbarkeit der
      Formulare sind unverändert. Keine fachliche Freigabe.
    tests:
      - apps/web/src/app/portal/(protected)/forms/__tests__/page.test.tsx
    reviewer: Claude (automatisierter technischer Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20261222-505
    date: '2026-12-22'
    paths:
      - apps/web/src/app/portal/(protected)/requests/[id]/response-form.tsx
      - apps/web/src/app/portal/(protected)/requests/[id]/__tests__/response-form.test.tsx
    rule_ids:
      - REQ-LIFECYCLE-001
    reason: >-
      Das Antwortformular verwendet eine bereits hochgeladene Anlage beim
      nächsten Versuch wieder und sendet den angezeigten Mandanten mit.
      Wann geantwortet werden darf und welcher Status folgt, entscheidet
      weiter die Aktion. Keine fachliche Freigabe.
    tests:
      - apps/web/src/app/portal/(protected)/requests/[id]/__tests__/response-form.test.tsx
    reviewer: Claude (automatisierter technischer Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20261222-506
    date: '2026-12-22'
    paths:
      - apps/web/src/components/tcms/portal/meldung-formular.tsx
    rule_ids:
      - TCMS-NACHWEIS-001
      - ACCESS-TENANT-RLS-001
    reason: >-
      Das Meldeformular sendet zusätzlich den angezeigten Mandanten zum
      Abgleich mit der Sitzung. Idempotenzschlüssel, Anlagen und
      Dokumentbindung sind unverändert. Keine fachliche Freigabe.
    tests:
      - apps/web/src/components/tcms/__tests__/meldung-schluessel.test.tsx
      - apps/web/src/app/portal/(protected)/__tests__/profile-switch.test.ts
    reviewer: Claude (automatisierter technischer Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20261222-507
    date: '2026-12-22'
    paths:
      - apps/web/src/app/portal/(protected)/requests/[id]/__tests__/internal-comment-visibility.test.ts
    rule_ids:
      - REQ-INTERNAL-COMMENT-001
    reason: >-
      Der Test stellt nur die Moduleinstellungen bereit, die die
      Anforderungsseite jetzt liest. Die geprüfte Sichtbarkeit interner
      Kommentare ist unverändert. Keine fachliche Freigabe.
    tests:
      - apps/web/src/app/portal/(protected)/requests/[id]/__tests__/internal-comment-visibility.test.ts
    reviewer: Claude (automatisierter technischer Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20261222-508
    date: '2026-12-22'
    paths:
      - apps/web/src/app/staff/(protected)/clients/[id]/subsumtion/__tests__/eingabegrenzen.test.tsx
      - apps/web/src/app/staff/(protected)/clients/[id]/subsumtion/actions.ts
      - apps/web/src/app/staff/(protected)/clients/[id]/subsumtion/editable-title.tsx
      - apps/web/src/app/staff/(protected)/clients/[id]/subsumtion/marking-panel.tsx
      - apps/web/src/app/staff/(protected)/clients/[id]/subsumtion/marking-text-field.tsx
      - apps/web/src/app/staff/(protected)/clients/[id]/subsumtion/new-marking-panel.tsx
      - apps/web/src/app/staff/(protected)/clients/[id]/subsumtion/norm-actions.ts
      - apps/web/src/app/staff/(protected)/clients/[id]/subsumtion/norm-ref-editor.tsx
      - apps/web/src/app/staff/(protected)/clients/[id]/subsumtion/research-actions.ts
      - apps/web/src/app/staff/(protected)/clients/[id]/subsumtion/research-composer.tsx
      - apps/web/src/app/staff/(protected)/clients/[id]/subsumtion/subsumtion-compose.tsx
    rule_ids:
      - RISK-ARCHIVE-SNAPSHOT-001
      - RISK-AI-SUGGESTION-001
    reason: >-
      Formulare und Server der Subsumtion lesen dieselben, unveränderten
      Höchstlängen aus einer Quelle; Felder begrenzen die Eingabe,
      Vorbelegungen werden gekürzt und Ablehnungen am Feld gezeigt.
      Recherche-, Übernahme- und Archivregeln laufen unverändert. Keine
      fachliche Freigabe.
    tests:
      - apps/web/src/app/staff/(protected)/clients/[id]/subsumtion/__tests__/eingabegrenzen.test.tsx
    reviewer: Claude (automatisierter technischer Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20261222-509
    date: '2026-12-22'
    paths:
      - apps/web/src/app/staff/(protected)/invoices/actions.ts
      - apps/web/src/app/staff/(protected)/invoices/new/form.tsx
    rule_ids:
      - INV-VAT-TOTALS-001
    reason: >-
      Beschreibung und Einheit einer Rechnungsposition sind im Formular
      auf die unveränderte Höchstlänge des Servers begrenzt. Beträge,
      Steuersummen und Nummernvergabe sind durch diese Änderung nicht
      berührt. Keine fachliche Freigabe.
    tests:
      - apps/web/src/app/staff/(protected)/__tests__/eingabegrenzen.test.tsx
    reviewer: Claude (automatisierter technischer Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20261222-510
    date: '2026-12-22'
    paths:
      - apps/web/src/app/staff/(protected)/clients/[id]/notices/actions.ts
      - apps/web/src/app/staff/(protected)/clients/[id]/notices/new/page.tsx
    rule_ids:
      - TAX-NOTICE-APPEAL-001
    reason: >-
      Die Notizen eines Bescheids sind im Formular auf die unveränderte
      Höchstlänge des Servers begrenzt. Bekanntgabe und Fristberechnung
      sind durch diese Änderung nicht berührt. Keine fachliche Freigabe.
    tests:
      - apps/web/src/app/staff/(protected)/__tests__/eingabegrenzen.test.tsx
    reviewer: Claude (automatisierter technischer Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20261222-511
    date: '2026-12-22'
    paths:
      - apps/web/src/app/portal/(protected)/stammdaten/actions.ts
    rule_ids:
      - ACCESS-NOTIFICATION-RECIPIENT-001
    reason: >-
      Das Stammdatenformular im Portal nennt bei einer Ablehnung Feld und
      Grund und liest die Höchstlängen aus der gemeinsamen Quelle.
      Empfängerkreis und Änderungsantrag sind unverändert. Keine fachliche
      Freigabe.
    tests:
      - apps/web/src/app/portal/(protected)/stammdaten/__tests__/eingabegrenzen.test.tsx
    reviewer: Claude (automatisierter technischer Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20261222-512
    date: '2026-12-22'
    paths:
      - apps/web/src/app/staff/(protected)/clients/[id]/notices/actions.ts
      - apps/web/src/app/staff/(protected)/clients/[id]/notices/filings/actions.ts
      - apps/web/src/app/staff/(protected)/clients/[id]/notices/filings/filings-section.tsx
      - apps/web/src/app/staff/(protected)/clients/[id]/notices/new/page.tsx
    rule_ids:
      - TAX-CONTROL-STATUS-001
    reason: >-
      Die Liste der Bescheidarten kommt aus domain-labels.ts statt aus
      vier Kopien. Zulässige Arten, Reihenfolge und Bezeichnungen der
      Formulare bleiben gleich. Keine fachliche Freigabe.
    tests:
      - apps/web/src/lib/__tests__/domain-labels.test.ts
      - apps/web/src/server/timeline/__tests__/timeline-bezeichnungen.test.ts
    reviewer: Claude (automatisierter technischer Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20261222-513
    date: '2026-12-22'
    paths:
      - apps/web/src/app/portal/(auth)/login/actions.ts
      - apps/web/src/app/portal/(protected)/layout.tsx
      - apps/web/src/app/staff/(auth)/login/actions.ts
      - apps/web/src/app/staff/(auth)/login/page.tsx
      - apps/web/src/app/staff/(auth)/login/password/route.ts
      - apps/web/src/app/staff/(protected)/layout.tsx
    rule_ids:
      - ACCESS-TENANT-RLS-001
      - TCMS-DIENST-001
      - TENANT-DISPLAY-NAME-001
    reason: >-
      Die Anmeldung behält die aufgerufene Seite samt Query als
      Rücksprungziel. Mandantentrennung, Instanzname und Menüpunkte der
      Layouts bleiben gleich; zulässig sind weiterhin nur Ziele der
      eigenen Oberfläche. Keine fachliche Freigabe.
    tests:
      - apps/web/src/__tests__/proxy-session-cookie.test.ts
      - apps/web/src/__tests__/redirect-location.test.ts
      - apps/web/src/app/__tests__/protected-layouts.test.tsx
      - apps/web/src/app/api/staff/force-logout/route.test.ts
    reviewer: Claude (automatisierter technischer Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20261222-514
    date: '2026-12-22'
    paths:
      - apps/web/src/lib/domain-labels.ts
    rule_ids:
      - GWG-SELF-ONBOARDING-001
    reason: >-
      Nur die Bezeichnung der Benachrichtigungsart lautet jetzt
      „Bescheidfrist-Erinnerung“, weil sie auch Klagefristen und
      ungeklärte Fristlagen umfasst. Die GwG-Bezeichnungen und das
      Self-Onboarding sind unverändert. Keine fachliche Freigabe.
    tests:
      - apps/worker/src/jobs/__tests__/reminders-daily-app-role-db.test.ts
    reviewer: Claude (automatisierter technischer Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20261222-515
    date: '2026-12-22'
    paths:
      - apps/web/src/app/api/staff/documents/__tests__/bulk-download-filenames.test.ts
    rule_ids:
      - DOC-VERSION-IMMUTABILITY-001
    reason: >-
      Der Test prüft zusätzlich, dass lange Titel im ZIP ihre Dateiendung
      behalten. Auswahl, Fassung und Unveränderbarkeit der Dokumente sind
      unverändert. Keine fachliche Freigabe.
    tests:
      - apps/web/src/app/api/staff/documents/__tests__/bulk-download-filenames.test.ts
      - apps/web/src/server/export/__tests__/zip.test.ts
    reviewer: Claude (automatisierter technischer Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20261222-516
    date: '2026-12-22'
    paths:
      - apps/web/src/server/poa/send-for-signature.ts
      - apps/web/src/server/poa/signatur-vorlage.ts
      - apps/web/src/server/poa/__tests__/signatur-mail-db.test.ts
    rule_ids:
      - POA-LIFECYCLE-001
      - POA-SIGNING-CONFIRMATION-001
      - POA-SIGNING-SNAPSHOT-001
    reason: >-
      Nur der Standardtext der Signaturmail ist in eine eigene Datei
      ausgelagert, damit die Vorlagenverwaltung ihn mit seinen
      Platzhaltern anzeigen kann. Wortlaut, Empfänger, Code, Fristen,
      Signaturstand und Statuswechsel bleiben unverändert. Keine fachliche
      Freigabe.
    tests:
      - apps/web/src/server/poa/__tests__/signatur-mail-db.test.ts
    reviewer: Claude (automatisierter technischer Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20261222-517
    date: '2026-12-22'
    paths:
      - apps/web/src/server/settings/modules.ts
      - apps/web/src/app/staff/(protected)/admin/settings/modules-actions.ts
    rule_ids:
      - ACCESS-CLIENT-MODE-001
      - AUDIT-HASH-CHAIN-001
      - FIBU-DIENST-001
    reason: >-
      Nur die beiden nie gelesenen Begleittexte zu Vollmachten und
      Rechnungen sind aus den Moduleinstellungen entfernt. Modi,
      Zugriffsregeln, Protokollierung der Änderung und die Einstellungen
      der Finanzbuchhaltung bleiben unverändert. Keine fachliche Freigabe.
    tests:
      - apps/web/src/app/staff/(protected)/admin/settings/__tests__/settings-form-parsing.test.ts
      - apps/web/src/app/staff/(protected)/admin/settings/__tests__/modules-form.test.tsx
      - apps/web/src/lib/__tests__/navigation-registry.test.ts
    reviewer: Claude (automatisierter technischer Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20261222-518
    date: '2026-12-22'
    paths:
      - apps/web/src/app/api/staff/requests/export/route.ts
    rule_ids:
      - ACCESS-CLIENT-MODE-001
    reason: >-
      Nur die Ausgabe von Kalendertagen im Anforderungsexport ist
      geändert: Fälligkeit ohne Uhrzeit, Dateiname nach Berliner
      Kalendertag. Auswahl der Datensätze, Mandantenzugriff, Zeilengrenze
      und Protokollierung bleiben unverändert. Keine fachliche Freigabe.
    tests:
      - apps/web/src/app/api/staff/invoices/export/__tests__/datumsspalten.test.ts
    reviewer: Claude (automatisierter technischer Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20261222-519
    date: '2026-12-22'
    paths:
      - apps/web/src/server/invoicing/list-cursor.ts
    rule_ids:
      - INV-DUE-OVERDUE-001
    reason: >-
      Nur Sortierung und Blättern der Rechnungsliste sind geändert
      (Rechnungsdatum und ID absteigend, geprüfter Cursor). Status,
      Überfälligkeitsanzeige und Zugriffsfilter bleiben unverändert. Keine
      fachliche Freigabe.
    tests:
      - apps/web/src/app/staff/(protected)/invoices/__tests__/liste-db.test.tsx
    reviewer: Claude (automatisierter technischer Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20261222-520
    date: '2026-12-22'
    paths:
      - apps/web/src/server/invoicing/__tests__/create-draft.test.ts
    rule_ids:
      - INV-NUMBER-ALLOCATION-001
    reason: >-
      Nur das Bestandsabbild der StBVV-Übernahme erwartet jetzt leere
      Hinweise und den Positionstext nach STBVV-CALCULATION-001.
      Nummernvergabe, Rechnungsjahr und Fälligkeitsprüfung bleiben
      unverändert. Keine fachliche Freigabe.
    tests:
      - apps/web/src/server/invoicing/__tests__/create-draft.test.ts
    reviewer: Claude (automatisierter technischer Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20261222-521
    date: '2026-12-22'
    paths:
      - packages/db/prisma/schema.prisma
    rule_ids:
      - INV-TIME-ENTRY-CLAIM-001
    reason: >-
      Im Schema ändert sich an TimeEntry.hourlyRate nur der Kommentar: Die
      Spalte bleibt für den Rollback stehen und wird nicht mehr gelesen.
      Verhalten und Grenzen stehen in der geänderten Regel. Keine
      fachliche Freigabe.
    tests:
      - apps/web/src/app/staff/(protected)/clients/[id]/billing/__tests__/page-db.test.tsx
    reviewer: Claude (automatisierter technischer Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20261222-522
    date: '2026-12-22'
    paths:
      - apps/web/src/app/staff/(protected)/clients/[id]/bwa/[periodId]/page.tsx
    rule_ids:
      - BWA-TAX-ESTIMATE-001
    reason: >-
      Auf der Periodenseite ändert sich nur die Schreibweise von Marge,
      Personalquote und Anteil (Dezimalkomma). Steuerschätzung, Beträge
      und Rechenwege bleiben unverändert. Keine fachliche Freigabe.
    tests:
      - apps/web/src/app/staff/(protected)/clients/[id]/bwa/__tests__/import-db.test.tsx
    reviewer: Claude (automatisierter technischer Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20261222-523
    date: '2026-12-22'
    paths:
      - apps/web/src/app/staff/(protected)/clients/[id]/notices/actions.ts
      - apps/web/src/app/staff/(protected)/clients/[id]/notices/new/page.tsx
      - apps/web/src/app/staff/(protected)/clients/[id]/notices/new/__tests__/betraege.test.tsx
      - apps/web/src/app/staff/(protected)/clients/[id]/notices/__tests__/create-notice-action.test.ts
      - apps/web/src/app/staff/(protected)/clients/[id]/notices/filings/actions.ts
      - apps/web/src/app/staff/(protected)/clients/[id]/notices/filings/filings-section.tsx
      - apps/web/src/app/staff/(protected)/clients/[id]/notices/filings/__tests__/filings-section.test.tsx
      - apps/web/src/app/staff/(protected)/clients/[id]/notices/filings/__tests__/actions-journal.test.ts
    rule_ids:
      - TAX-NOTICE-APPEAL-001
    reason: >-
      Nur die Betragsfelder der Bescheid- und Erklärungserfassung sind
      jetzt Textfelder mit dem gemeinsamen Parser (lib/betrag.ts); der
      Server liest denselben Text und weist mehrdeutige Schreibweisen mit
      dem Feldnamen ab. Zugang, Bekanntgabe, Einspruchsfrist,
      Übermittlungsweg, Statuswechsel und Freigaben bleiben unverändert.
      Keine fachliche Freigabe.
    tests:
      - apps/web/src/app/staff/(protected)/clients/[id]/notices/new/__tests__/betraege.test.tsx
      - apps/web/src/app/staff/(protected)/clients/[id]/notices/__tests__/create-notice-action.test.ts
      - apps/web/src/app/staff/(protected)/clients/[id]/notices/filings/__tests__/filings-section.test.tsx
      - apps/web/src/app/staff/(protected)/clients/[id]/notices/filings/__tests__/actions-journal.test.ts
    reviewer: Claude (automatisierter technischer Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20261222-524
    date: '2026-12-22'
    paths:
      - apps/web/src/app/staff/(protected)/documents/folder-actions.ts
      - apps/web/src/server/documents/folder-lock.ts
      - apps/web/src/app/staff/(protected)/documents/__tests__/folder-actions-access.test.ts
      - apps/web/src/app/staff/(protected)/documents/__tests__/folder-concurrency-db.test.ts
      - apps/web/src/app/api/staff/documents/commit/route.ts
      - apps/web/src/app/api/staff/documents/commit/__tests__/route-toctou.test.ts
    rule_ids:
      - ACCESS-CLIENT-MODE-001
      - DOC-UPLOAD-JOURNAL-001
    reason: >-
      Ordneraktionen laufen je Kanzlei nacheinander, der Upload hält
      seinen Zielordner fest. Zugriffsprüfung, Dokumentinhalt,
      Schutzstufe, Frist und Freigabe bleiben unverändert. Keine fachliche
      Freigabe.
    tests:
      - apps/web/src/app/staff/(protected)/documents/__tests__/folder-concurrency-db.test.ts
      - apps/web/src/app/staff/(protected)/documents/__tests__/folder-actions-access.test.ts
    reviewer: Claude (automatisierter technischer Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20261222-525
    date: '2026-12-22'
    paths:
      - packages/db/prisma/migrations/20261222121001_time_entry_single_running/migration.sql
    rule_ids:
      - INV-TIME-ENTRY-CLAIM-001
    reason: >-
      Technische Eindeutigkeit laufender Zeiteinträge. Abrechnung, Sätze
      und Einmalzuordnung beendeter Einträge bleiben unverändert. Keine
      fachliche Freigabe.
    tests:
      - apps/web/src/app/staff/(protected)/time/__tests__/laufender-timer-db.test.tsx
    reviewer: Claude (automatisierter technischer Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20261222-526
    date: '2026-12-22'
    paths:
      - apps/web/src/app/staff/(protected)/documents/[id]/page.tsx
      - apps/web/src/app/staff/(protected)/documents/[id]/new-version-form.tsx
      - apps/web/src/app/staff/(protected)/documents/[id]/__tests__/tier-badge.test.tsx
      - apps/web/src/app/staff/(protected)/documents/[id]/__tests__/new-version-form.test.tsx
      - apps/web/src/server/documents/managed-docs.ts
    rule_ids:
      - DOC-VERSION-IMMUTABILITY-001
      - DOC-PORTAL-SHARING-001
    reason: >-
      Anzeige: Dateityp der neuesten Fassung, Vorschau-Auge nur bei
      darstellbaren Dateien, deutsche Uploadmeldungen. Versionierung,
      Schutz und Zugriff bleiben unverändert. Keine fachliche Freigabe.
    tests:
      - apps/web/src/app/staff/(protected)/documents/[id]/__tests__/tier-badge.test.tsx
      - apps/web/src/app/staff/(protected)/documents/[id]/__tests__/new-version-form.test.tsx
    reviewer: Claude (automatisierter technischer Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20261222-527
    date: '2026-12-22'
    paths:
      - apps/web/src/server/risk/queries.ts
      - apps/web/src/server/gwg/identity-source.ts
      - apps/web/src/app/poa/sign/document/route.ts
      - apps/web/src/app/staff/(protected)/clients/[id]/subsumtion/actions.ts
      - apps/web/src/app/staff/(protected)/invoices/[id]/page.tsx
    rule_ids:
      - DOC-VERSION-IMMUTABILITY-001
      - GWG-IDENTIFICATION-EVIDENCE-001
      - POA-SIGNING-SNAPSHOT-001
      - RISK-ARCHIVE-SNAPSHOT-001
    reason: >-
      Diese Leser verwenden den Dateityp der gebundenen Fassung statt des
      Dokumenttyps. Auswahl, Hashprüfung, Bindung und Freigaben bleiben
      unverändert. Keine fachliche Freigabe.
    tests:
      - apps/web/src/server/documents/__tests__/version-mime-db.test.ts
    reviewer: Claude (automatisierter technischer Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20261222-528
    date: '2026-12-22'
    paths:
      - apps/web/src/server/settings/access-policy.ts
      - apps/web/src/app/staff/(protected)/documents/__tests__/restore-gwg.test.ts
    rule_ids:
      - ACCESS-CLIENT-MODE-001
    reason: >-
      Ungenutzte Schreibvariante und veraltete Attrappe entfernt; der
      verwendete Schreibweg bleibt unverändert. Keine fachliche Freigabe.
    tests:
      - apps/web/src/server/settings/__tests__/settings-atomicity-db.test.ts
      - apps/web/src/app/staff/(protected)/documents/__tests__/restore-gwg.test.ts
    reviewer: Claude (automatisierter technischer Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20261222-529
    date: '2026-12-22'
    paths:
      - apps/web/src/app/portal/(protected)/requests/[id]/response-form.tsx
      - apps/web/src/app/portal/(protected)/requests/[id]/__tests__/response-form.test.tsx
      - apps/web/src/app/staff/(protected)/invoices/[id]/invoice-format-download.tsx
      - apps/web/src/app/staff/(protected)/invoices/[id]/__tests__/invoice-format-download.test.tsx
    rule_ids:
      - TENANT-DISPLAY-NAME-001
      - INV-ARCHIVE-EINVOICE-001
    reason: >-
      Meldungstexte bei abgelehntem Upload oder Download. Antworten,
      Rechnungsarchiv und Auslieferung bleiben unverändert. Keine
      fachliche Freigabe.
    tests:
      - apps/web/src/app/portal/(protected)/requests/[id]/__tests__/response-form.test.tsx
      - apps/web/src/app/staff/(protected)/invoices/[id]/__tests__/invoice-format-download.test.tsx
    reviewer: Claude (automatisierter technischer Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20261222-530
    date: '2026-12-22'
    paths:
      - apps/web/src/server/documents/__tests__/memory-object-store.ts
      - apps/web/src/server/documents/__tests__/managed-docs.test.ts
    rule_ids:
      - DOC-VERSION-IMMUTABILITY-001
    reason: >-
      Testhilfen: Objektspeicher im Arbeitsspeicher und angepasste
      Attrappe für den Dateityp je Version. Kein Produktivcode. Keine
      fachliche Freigabe.
    tests:
      - apps/web/src/server/documents/__tests__/version-mime-db.test.ts
      - apps/web/src/server/documents/__tests__/managed-docs.test.ts
    reviewer: Claude (automatisierter technischer Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20261222-531
    date: '2026-12-22'
    paths:
      - apps/web/src/app/staff/(protected)/clients/[id]/subsumtion/_ui.ts
      - apps/web/src/app/staff/(protected)/clients/[id]/subsumtion/export-panel.tsx
      - apps/web/src/app/staff/(protected)/clients/[id]/subsumtion/herkunft-legende.tsx
      - apps/web/src/app/staff/(protected)/clients/[id]/subsumtion/marking-list.tsx
      - apps/web/src/app/staff/(protected)/clients/[id]/subsumtion/marking-style.ts
      - apps/web/src/app/staff/(protected)/clients/[id]/subsumtion/new-marking-panel.tsx
      - apps/web/src/app/staff/(protected)/clients/[id]/subsumtion/norm-ref-editor.tsx
      - apps/web/src/app/staff/(protected)/clients/[id]/subsumtion/subsumtion-document.tsx
      - apps/web/src/app/staff/(protected)/clients/[id]/subsumtion/workspace-types.ts
      - apps/web/src/app/staff/(protected)/clients/[id]/subsumtion/marking-drafts.tsx
      - apps/web/src/app/staff/(protected)/clients/[id]/subsumtion/marking-form.ts
      - apps/web/src/app/staff/(protected)/clients/[id]/subsumtion/__tests__/document-surface.test.tsx
      - apps/web/src/app/staff/(protected)/clients/[id]/subsumtion/__tests__/marking-style.test.ts
      - apps/web/src/app/staff/(protected)/clients/[id]/subsumtion/__tests__/bewertungsentwurf.test.tsx
      - apps/web/src/app/staff/(protected)/clients/[id]/subsumtion/__tests__/export-panel.test.tsx
    rule_ids:
      - RISK-ARCHIVE-SNAPSHOT-001
      - RISK-AI-SUGGESTION-001
    reason: >-
      Oberfläche der Subsumtion: Entwürfe einer Bewertung bleiben bei
      Textauswahl erhalten, eigene Farben wirken, eine Teilauswahl wird
      nicht mehr in der Adresse übertragen, und bloßes Öffnen speichert
      nichts. Bewertung, Archivstand und Rechte entscheidet unverändert
      der Server. Keine fachliche Freigabe.
    tests:
      - apps/web/src/app/staff/(protected)/clients/[id]/subsumtion/__tests__/bewertungsentwurf.test.tsx
      - apps/web/src/app/staff/(protected)/clients/[id]/subsumtion/__tests__/marking-style.test.ts
      - apps/web/src/app/staff/(protected)/clients/[id]/subsumtion/__tests__/export-panel.test.tsx
      - apps/web/src/app/staff/(protected)/clients/[id]/subsumtion/__tests__/document-surface.test.tsx
      - apps/web/src/app/staff/(protected)/clients/[id]/subsumtion/__tests__/workspace-views.test.tsx
    reviewer: Claude (automatisierter technischer Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20261222-532
    date: '2026-12-22'
    paths:
      - apps/web/src/server/risk/export/report-model.ts
      - apps/web/src/server/risk/export/report-types.ts
      - apps/web/src/server/risk/export/to-docx.ts
      - apps/web/src/server/risk/export/to-pdf.ts
      - apps/web/src/server/risk/export/__tests__/to-pdf.test.ts
      - apps/web/src/server/risk/export/__tests__/report-model.test.ts
    rule_ids:
      - RISK-ARCHIVE-SNAPSHOT-001
    reason: >-
      Der Bericht färbt eigene Markierungen in der gewählten Farbe.
      Sachverhalt, Markierungen, Hash und Zählungen des Berichts bleiben
      gleich. Keine fachliche Freigabe.
    tests:
      - apps/web/src/server/risk/export/__tests__/report-model.test.ts
      - apps/web/src/server/risk/export/__tests__/to-pdf.test.ts
    reviewer: Claude (automatisierter technischer Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20261222-533
    date: '2026-12-22'
    paths:
      - apps/web/src/server/risk/marking-data.ts
      - apps/web/src/server/risk/__tests__/risk-db-fixture.ts
    rule_ids:
      - RISK-AI-SUGGESTION-001
    reason: >-
      Die Feldabbildung der Markierungen liegt jetzt unverändert in
      packages/risk-layer und wird von Web und Worker genutzt; dazu eine
      gemeinsame Testvorlage. Kein geändertes Verhalten. Keine fachliche
      Freigabe.
    tests:
      - packages/risk-layer/src/__tests__/marking-data.test.ts
      - apps/web/src/server/risk/__tests__/reanalyze.test.ts
      - apps/worker/src/jobs/__tests__/risk-analyse-llm.test.ts
    reviewer: Claude (automatisierter technischer Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20261222-534
    date: '2026-12-22'
    paths:
      - apps/web/src/app/staff/(protected)/poa/sign-actions.ts
      - apps/web/src/app/poa/sign/document/route.ts
    rule_ids:
      - POA-SIGNING-CONFIRMATION-001
    reason: >-
      Zwei leere Importe entfallen, und die Token-Prüfsumme kommt aus der
      gemeinsamen Funktion mit demselben Verfahren (SHA-256, hexadezimal).
      Signaturablauf und Prüfungen bleiben gleich. Betrifft nur den Anteil
      des Pakets recherche an diesen Dateien. Keine fachliche Freigabe.
    tests:
      - apps/web/src/app/staff/(protected)/poa/__tests__/otp-concurrency.test.ts
      - apps/web/src/app/staff/(protected)/poa/__tests__/actions.test.ts
    reviewer: Claude (automatisierter technischer Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20261222-535
    date: '2026-12-22'
    paths:
      - apps/web/src/app/api/staff/admin/verfahrensdoku/route.ts
      - apps/web/src/server/dsgvo/export-download.ts
    rule_ids:
      - GOBD-VERFAHRENSDOKU-001
      - DSGVO-CONTACT-EXPORT-001
    reason: >-
      Der Dateiname des Exports nennt den Berliner statt des
      UTC-Kalendertags. Inhalt, Zugriff und Protokollierung der Exporte
      bleiben gleich. Keine fachliche Freigabe.
    tests:
      - apps/web/src/app/api/staff/__tests__/export-dateinamen.test.ts
      - apps/web/src/server/dsgvo/__tests__/export-download.test.ts
    reviewer: Claude (automatisierter technischer Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20261222-536
    date: '2026-12-22'
    paths:
      - apps/web/src/app/staff/(protected)/clients/[id]/subsumtion/__tests__/compose-editor-structure.test.tsx
    rule_ids:
      - RISK-AI-SUGGESTION-001
    reason: >-
      Der Strukturtest übergibt dem Modulformular dessen neue
      Pflichtangabe revision. Oberfläche und Verhalten der Subsumtion
      bleiben gleich. Keine fachliche Freigabe.
    tests:
      - apps/web/src/app/staff/(protected)/clients/[id]/subsumtion/__tests__/compose-editor-structure.test.tsx
    reviewer: Claude (automatisierter technischer Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20261222-537
    date: '2026-12-22'
    paths:
      - apps/web/src/app/staff/(protected)/clients/[id]/subsumtion/new/page.tsx
    rule_ids:
      - RISK-CONFIDENTIAL-ANALYSIS-001
      - DOC-VERSION-IMMUTABILITY-001
    reason: >-
      Die Auswahl der Quelldokumente liest den Namen des Dokumenttyps aus
      der umgestellten Abfrage in queries.ts. Zugriff und Anzeige bleiben
      gleich. Keine fachliche Freigabe.
    tests:
      - apps/web/src/app/staff/(protected)/clients/[id]/subsumtion/__tests__/vertrauliche-analyse-db.test.tsx
    reviewer: Claude (automatisierter technischer Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20261222-538
    date: '2026-12-22'
    paths:
      - packages/db/prisma/migrations/20261222118000_n8n_route_test_url_verification/migration.sql
    rule_ids:
      - AUDIT-HASH-CHAIN-001
    reason: >-
      Technischer Prüfstatus von n8n-Routen: verwirft Ergebnisse, die von
      einer Test-URL stammen können. Keine Mandanten-, Steuer- oder
      Nachweisdaten betroffen. Keine fachliche Freigabe.
    tests:
      - packages/db/src/__tests__/n8n-bestand-migration.test.ts
      - apps/web/src/app/staff/(protected)/admin/settings/__tests__/n8n-routen-db.test.ts
    reviewer: Claude (automatisierter technischer Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20261222-539
    date: '2026-12-22'
    paths:
      - packages/db/prisma/migrations/20261222118001_n8n_callback_unsynced_since/migration.sql
      - packages/db/prisma/schema.prisma
    rule_ids:
      - AUDIT-HASH-CHAIN-001
    reason: >-
      Neue Spalte n8n_connection.callback_unsynced_since: Zeitpunkt einer
      Token-Rotation, die in n8n noch nicht nachgezogen ist. Liest beim
      Einspielen das Audit-Protokoll, ändert es nicht; Rechte und RLS der
      Tabelle bleiben gleich. Keine fachliche Freigabe.
    tests:
      - packages/db/src/__tests__/n8n-bestand-migration.test.ts
      - apps/web/src/server/n8n-settings/__tests__/rueckkanal-db.test.ts
    reviewer: Claude (automatisierter technischer Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20261222-540
    date: '2026-12-22'
    paths:
      - apps/web/src/app/staff/(protected)/admin/privacy/actions.ts
      - apps/web/src/app/staff/(protected)/admin/privacy/config-form.tsx
      - apps/web/src/app/staff/(protected)/admin/privacy/page.tsx
    rule_ids:
      - AUDIT-HASH-CHAIN-001
    reason: >-
      Datenschutzangaben werden nur auf dem geladenen Stand gespeichert.
      Inhalt, Einwilligungskatalog, Versionierung und Nachweise bleiben
      gleich. Keine fachliche Freigabe.
    tests:
      - apps/web/src/app/staff/(protected)/admin/settings/__tests__/stammdaten-veraltet-db.test.tsx
      - apps/web/src/app/staff/(protected)/admin/privacy/__tests__/actions.test.ts
    reviewer: Claude (automatisierter technischer Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20261222-541
    date: '2026-12-22'
    paths:
      - apps/web/src/app/portal/(protected)/forms/[id]/page.tsx
      - apps/web/src/app/staff/(protected)/admin/audit/[id]/page.tsx
      - apps/web/src/app/staff/(protected)/admin/dsgvo/[id]/page.tsx
      - apps/web/src/app/staff/(protected)/clients/[id]/subsumtion/[analysisId]/page.tsx
      - apps/web/src/app/staff/(protected)/clients/[id]/subsumtion/_guard.ts
      - apps/web/src/app/staff/(protected)/documents/[id]/page.tsx
      - apps/web/src/app/staff/(protected)/invoices/[id]/page.tsx
      - apps/web/src/app/staff/(protected)/poa/[id]/page.tsx
      - apps/web/src/app/api/staff/documents/[id]/new-version/commit/route.ts
    rule_ids:
      - ACCESS-CLIENT-MODE-001
    reason: >-
      Eine ungültige Kennung in der Adresse ergibt „nicht gefunden“ statt
      eines Datenbankfehlers. Zugriffsprüfung und Fachlogik bleiben
      unverändert. Keine fachliche Freigabe.
    tests:
      - apps/web/src/__tests__/seiten-kennungen.test.ts
      - apps/web/src/app/api/staff/documents/[id]/new-version/commit/__tests__/route-poa-lock.test.ts
    reviewer: Claude (automatisierter technischer Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20261222-542
    date: '2026-12-22'
    paths:
      - apps/web/src/app/portal/(protected)/forms/page.tsx
      - apps/web/src/app/portal/(protected)/invoices/page.tsx
      - apps/web/src/app/portal/(protected)/requests/page.tsx
      - apps/web/src/app/staff/(protected)/admin/audit/audit-filters.tsx
      - apps/web/src/app/staff/(protected)/invoices/page.tsx
      - apps/web/src/app/staff/(protected)/tax-deadlines/page.tsx
      - apps/web/src/app/staff/(protected)/tax-deadlines/group/page.tsx
      - apps/web/src/server/dsgvo/client-retention.ts
      - apps/web/src/server/risk/queries.ts
      - apps/web/src/app/staff/(protected)/documents/page.tsx
      - apps/web/src/server/documents/title-search.ts
    rule_ids:
      - ACCESS-CLIENT-MODE-001
      - ACCESS-SEARCH-SCOPE-001
    reason: >-
      Filterformulare folgen dem aktiven Filter, Suchbegriffe gelten
      wörtlich und Zähler entstehen nur für die geladene Seite.
      Trefferumfang und Fachregeln der Listen bleiben gleich. Keine
      fachliche Freigabe.
    tests:
      - apps/web/src/components/__tests__/filter-form.test.tsx
      - apps/web/src/server/db/__tests__/suchbegriffe-db.test.tsx
      - apps/web/src/server/db/__tests__/listenzaehler-db.test.tsx
    reviewer: Claude (automatisierter technischer Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20261222-543
    date: '2026-12-22'
    paths:
      - apps/web/src/app/staff/(protected)/clients/[id]/notices/filings/filings-section.tsx
    rule_ids:
      - TAX-CONTROL-STATUS-001
    reason: >-
      Nur die Vorbelegung des Zeitraums nutzt am Jahreswechsel den
      Berliner Kalendertag; Fristen und Status bleiben unverändert. Keine
      fachliche Freigabe.
    tests:
      - apps/web/src/app/staff/(protected)/clients/[id]/notices/filings/__tests__/filings-section.test.tsx
    reviewer: Claude (automatisierter technischer Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20261222-544
    date: '2026-12-22'
    paths:
      - apps/web/src/app/staff/(protected)/admin/dsgvo-retention/anonymize-button.tsx
      - apps/web/src/app/staff/(protected)/admin/dsgvo/[id]/export-button.tsx
      - apps/web/src/app/staff/(protected)/admin/dsgvo/[id]/page.tsx
      - apps/web/src/app/staff/(protected)/admin/gwg-retention/delete-button.tsx
      - apps/web/src/app/staff/(protected)/admin/privacy/config-form.tsx
      - apps/web/src/app/staff/(protected)/admin/privacy/consent-options-editor.tsx
      - apps/web/src/app/staff/(protected)/clients/[id]/gwg/add-beneficial-owner-role-form.tsx
      - apps/web/src/app/staff/(protected)/clients/[id]/gwg/beneficial-owner-form.tsx
      - apps/web/src/app/staff/(protected)/clients/[id]/gwg/invite-section.tsx
      - apps/web/src/app/staff/(protected)/clients/[id]/gwg/legal-entity-details-form.tsx
      - apps/web/src/app/staff/(protected)/clients/[id]/gwg/risk-assessment-form.tsx
      - apps/web/src/app/staff/(protected)/clients/[id]/gwg/start-check-cycle-form.tsx
      - apps/web/src/app/staff/(protected)/clients/[id]/privacy/consent-editor.tsx
      - apps/web/src/components/mandate-expansion/gwg-structure-panel.tsx
    rule_ids:
      - DSGVO-CONSENT-SNAPSHOT-001
      - DSGVO-CONTACT-EXPORT-001
      - GWG-BENEFICIAL-OWNERS-001
      - GWG-REPRESENTATIVE-AUTHORITY-001
      - GWG-RISK-REVIEW-001
      - GWG-SELF-ONBOARDING-001
      - MANDATE-STRUCTURE-001
    reason: >-
      GwG- und Datenschutzformulare senden über die gemeinsame
      Formularhülle: Eingaben bleiben nach Ablehnung oder
      Verbindungsabbruch stehen und Ablehnungen erscheinen als Meldung.
      Server-Actions, Berechtigungen, Prüfungen und gespeicherte Inhalte
      sind unverändert. Keine fachliche Freigabe.
    tests:
      - apps/web/src/app/staff/(protected)/clients/[id]/gwg/__tests__/form-input-retention.test.tsx
      - apps/web/src/app/staff/(protected)/__tests__/eingaben-nach-ablehnung.test.tsx
      - apps/web/src/app/staff/(protected)/__tests__/abgelehnte-aktionen.test.tsx
      - apps/web/src/__tests__/action-form-contract.test.ts
      - apps/web/src/app/staff/(protected)/admin/dsgvo/__tests__/status-speichern.test.tsx
    reviewer: Claude (automatisierter technischer Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20261222-545
    date: '2026-12-22'
    paths:
      - apps/web/src/app/staff/(protected)/clients/[id]/subsumtion/editable-title.tsx
      - apps/web/src/app/staff/(protected)/clients/[id]/subsumtion/marking-panel.tsx
      - apps/web/src/app/staff/(protected)/clients/[id]/subsumtion/new-marking-panel.tsx
      - apps/web/src/app/staff/(protected)/clients/[id]/subsumtion/norm-ref-editor.tsx
      - apps/web/src/app/staff/(protected)/clients/[id]/subsumtion/research-composer.tsx
      - apps/web/src/app/staff/(protected)/clients/[id]/subsumtion/research-results-block.tsx
      - apps/web/src/app/staff/(protected)/clients/[id]/subsumtion/research-review.tsx
      - apps/web/src/app/staff/(protected)/clients/[id]/subsumtion/research-view.tsx
      - apps/web/src/app/staff/(protected)/clients/[id]/subsumtion/subsumtion-compose.tsx
      - apps/web/src/app/staff/(protected)/clients/[id]/subsumtion/subsumtion-workspace.tsx
      - apps/web/src/app/staff/(protected)/clients/[id]/subsumtion/use-subsumtion-llm.ts
    rule_ids:
      - RISK-ARCHIVE-SNAPSHOT-001
    reason: >-
      Aufrufe im Subsumtions- und Recherchebereich fangen
      Verbindungsfehler ab und zeigen abgelehnte Aktionen an. Recherche-,
      Übernahme- und Archivregeln laufen unverändert auf dem Server. Keine
      fachliche Freigabe.
    tests:
      - apps/web/src/app/staff/(protected)/__tests__/abgelehnte-aktionen.test.tsx
      - apps/web/src/__tests__/verbindungsabbruch.test.tsx
      - apps/web/src/__tests__/action-form-contract.test.ts
    reviewer: Claude (automatisierter technischer Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20261222-546
    date: '2026-12-22'
    paths:
      - apps/web/src/app/poa/sign/sign-flow.tsx
      - apps/web/src/app/portal/(protected)/appointments/request-form.tsx
      - apps/web/src/app/portal/(protected)/forms/[id]/filler.tsx
      - apps/web/src/app/portal/(protected)/inbox/composer.tsx
      - apps/web/src/app/portal/(protected)/inbox/mark-read.tsx
      - apps/web/src/app/staff/(auth)/login/page.tsx
      - apps/web/src/app/staff/(protected)/admin/audit/audit-notification-acknowledger.tsx
      - apps/web/src/app/staff/(protected)/admin/email-templates/editor.tsx
      - apps/web/src/app/staff/(protected)/admin/quantenlos/quantenlos-hooks.ts
      - apps/web/src/app/staff/(protected)/admin/settings/tsa-form.tsx
      - apps/web/src/app/staff/(protected)/calendar/edit-appointment-dialog.tsx
      - apps/web/src/app/staff/(protected)/calendar/new-appointment-dialog.tsx
      - apps/web/src/app/staff/(protected)/clients/[id]/billing/billing-form.tsx
      - apps/web/src/app/staff/(protected)/clients/[id]/binders/binders-block.tsx
      - apps/web/src/app/staff/(protected)/clients/[id]/change-requests/row.tsx
      - apps/web/src/app/staff/(protected)/clients/[id]/notices/filings/filings-section.tsx
      - apps/web/src/app/staff/(protected)/clients/[id]/notices/status-select.tsx
      - apps/web/src/app/staff/(protected)/clients/[id]/phone-notes-list.tsx
      - apps/web/src/app/staff/(protected)/clients/[id]/reminders/reminders-block.tsx
      - apps/web/src/app/staff/(protected)/clients/[id]/tax-schedule/tax-schedule-form.tsx
      - apps/web/src/app/staff/(protected)/clients/[id]/workflows/pause-restore-buttons.tsx
      - apps/web/src/app/staff/(protected)/clients/onboarding/[id]/actions.ts
      - apps/web/src/app/staff/(protected)/documents/__tests__/acknowledge-button.test.tsx
      - apps/web/src/app/staff/(protected)/documents/acknowledge-button.tsx
      - apps/web/src/app/staff/(protected)/forms/[id]/editor.tsx
      - apps/web/src/app/staff/(protected)/inbox/attachment-review.tsx
      - apps/web/src/app/staff/(protected)/interactions/page.tsx
      - apps/web/src/app/staff/(protected)/invoices/[id]/mark-sent-form.tsx
      - apps/web/src/app/staff/(protected)/invoices/new/external-form.tsx
      - apps/web/src/app/staff/(protected)/invoices/new/form.tsx
      - apps/web/src/app/staff/(protected)/mailbox/page.tsx
      - apps/web/src/app/staff/(protected)/mandate-expansion/dependencies/page.tsx
      - apps/web/src/app/staff/(protected)/mandate-expansion/vdb/page.tsx
      - apps/web/src/app/staff/(protected)/poa/[id]/revoke-poa-form.tsx
      - apps/web/src/app/staff/(protected)/poa/__tests__/client-context.test.tsx
      - apps/web/src/app/staff/(protected)/poa/new/form.tsx
      - apps/web/src/app/staff/(protected)/reminders/new-reminder-form.tsx
      - apps/web/src/app/staff/(protected)/stbvv/calculator-form.tsx
      - apps/web/src/app/staff/(protected)/year-end/page.tsx
      - apps/web/src/components/bwa/plan-editor.tsx
      - apps/web/src/components/bwa/plan-wizard.tsx
      - apps/web/src/components/knowledge-context.tsx
      - apps/web/src/components/requests/new-request-form.tsx
      - apps/web/src/components/step-up-dialog.tsx
    rule_ids:
      - ACCESS-TENANT-RLS-001
      - APPT-BERLIN-WALLCLOCK-001
      - AUDIT-RFC3161-ANCHOR-001
      - AUDIT-VERIFY-ALERT-001
      - BWA-IMPORT-MAPPING-001
      - BWA-PROJECTION-001
      - CLIENT-FEEDBACK-001
      - DOC-UPLOAD-JOURNAL-001
      - FIBU-AKTEUR-001
      - FORM-PRESUBMIT-UPLOAD-001
      - FORM-SCHEMA-SNAPSHOT-001
      - INV-NUMBER-ALLOCATION-001
      - INV-VAT-TOTALS-001
      - KNOWLEDGE-CONTEXT-001
      - MAIL-INBOX-001
      - MAIL-OUTBOX-001
      - POA-LIFECYCLE-001
      - POA-SIGNING-CONFIRMATION-001
      - PORTAL-INBOX-SUBMISSION-001
      - REMINDER-TICKET-001
      - REQ-LIFECYCLE-001
      - RISK-ARCHIVE-SNAPSHOT-001
      - STBVV-CALCULATION-001
      - TAX-CONTROL-STATUS-001
      - TAX-DEADLINE-ANNUAL-001
      - TAX-NOTICE-APPEAL-001
      - TCMS-SAMPLE-PROOF-001
      - TENANT-DISPLAY-NAME-001
      - VDB-PREPARATION-001
      - WORKFLOW-DEPENDENCY-001
      - WORKFLOW-LIFECYCLE-001
      - YEAR-END-CAMPAIGN-001
    reason: >-
      Umstellung auf die gemeinsame Formularhülle beziehungsweise
      callAction: Eingaben bleiben nach Fehlern stehen, fehlende Antworten
      und Ablehnungen erscheinen als Meldung. Übergaben an die
      Server-Actions, Berechnungen, Fristen und Berechtigungen sind
      unverändert. Keine fachliche Freigabe.
    tests:
      - apps/web/src/components/__tests__/form-input-retention.test.tsx
      - apps/web/src/app/staff/(protected)/__tests__/eingaben-nach-ablehnung.test.tsx
      - apps/web/src/app/staff/(protected)/__tests__/abgelehnte-aktionen.test.tsx
      - apps/web/src/__tests__/verbindungsabbruch.test.tsx
      - apps/web/src/app/staff/(protected)/calendar/__tests__/appointment-edit-save.test.tsx
      - apps/web/src/__tests__/action-form-contract.test.ts
      - apps/web/src/app/staff/(protected)/__tests__/formulare-zweiter-versuch.test.tsx
      - apps/web/src/app/staff/(protected)/documents/__tests__/acknowledge-button.test.tsx
    reviewer: Claude (automatisierter technischer Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20261222-547
    date: '2026-12-22'
    paths:
      - apps/web/src/app/staff/(protected)/admin/gwg-retention/__tests__/actions.test.ts
      - apps/web/src/app/staff/(protected)/clients/[id]/gwg/__tests__/actions.test.ts
      - apps/web/src/server/gwg/__tests__/reverification.test.ts
      - apps/web/src/server/risk/__tests__/research-lifecycle.test.ts
      - apps/web/src/server/risk/__tests__/research-verwerfen.test.ts
    rule_ids:
      - ACCESS-NOTIFICATION-RECIPIENT-001
    reason: >-
      Nur Testattrappen angepasst: Das Schließen von Hinweisen läuft für
      Personen der Kanzlei über die Datenbankfunktion
      app.resolve_staff_notifications statt über updateMany. Die geprüften
      GwG- und Recherche-Abläufe sind fachlich unverändert. Keine
      fachliche Freigabe.
    tests:
      - apps/web/src/app/staff/(protected)/admin/gwg-retention/__tests__/actions.test.ts
      - apps/web/src/app/staff/(protected)/clients/[id]/gwg/__tests__/actions.test.ts
      - apps/web/src/server/gwg/__tests__/reverification.test.ts
      - apps/web/src/server/risk/__tests__/research-lifecycle.test.ts
      - apps/web/src/server/risk/__tests__/research-verwerfen.test.ts
      - packages/db/src/__tests__/notification-staff-write-path.test.ts
    reviewer: Claude (automatisierter technischer Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20261222-548
    date: '2026-12-22'
    paths:
      - apps/worker/src/jobs/workflow-auto-resume.ts
      - apps/worker/src/jobs/workflow-feedback.ts
    rule_ids:
      - WORKFLOW-LIFECYCLE-001
      - CLIENT-FEEDBACK-001
    reason: >-
      Nur die Fehlerbehandlung des Laufs: Fehler je Instanz werden
      gesammelt, der Lauf endet danach als Fehler. Statusübergänge,
      Pausentermin, Einladung und verzögerter Wiederholungsversuch bleiben
      gleich. Keine fachliche Freigabe.
    tests:
      - apps/worker/src/jobs/__tests__/workflow-auto-resume.test.ts
      - apps/worker/src/jobs/__tests__/workflow-auto-resume-db.test.ts
      - apps/worker/src/jobs/__tests__/workflow-feedback.test.ts
    reviewer: Claude (automatisierter technischer Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20261222-549
    date: '2026-12-22'
    paths:
      - apps/worker/src/jobs/dsgvo-retention.ts
      - apps/worker/src/jobs/reminders-daily.ts
      - apps/worker/src/jobs/sanctions-refresh.ts
      - apps/worker/src/jobs/mail-outbox-retention.ts
      - apps/worker/src/jobs/storage-orphan-cleanup.ts
      - apps/worker/src/jobs/gwg-object-lock-extend.ts
    rule_ids:
      - DSGVO-OPERATIONAL-RETENTION-001
      - REMINDER-TICKET-001
      - GWG-SCREENING-001
      - MAIL-OUTBOX-001
      - DOC-UPLOAD-JOURNAL-001
      - GWG-RETENTION-DESTRUCTION-001
    reason: >-
      Gemeinsame Fehlersammlung über alle Kanzleien; Auswahl, Fristen,
      Löschung, Verlängerung und Empfänger bleiben gleich. Keine fachliche
      Freigabe.
    tests:
      - apps/worker/src/jobs/__tests__/dsgvo-retention.test.ts
      - apps/worker/src/jobs/__tests__/reminders-daily.test.ts
      - apps/worker/src/jobs/__tests__/sanctions-refresh.test.ts
      - apps/worker/src/jobs/__tests__/mail-outbox-retention.test.ts
      - apps/worker/src/jobs/__tests__/storage-orphan-cleanup.test.ts
      - apps/worker/src/jobs/__tests__/gwg-object-lock-extend.test.ts
    reviewer: Claude (automatisierter technischer Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20261222-550
    date: '2026-12-22'
    paths:
      - packages/tax/src/materialize.ts
    rule_ids:
      - TAX-DEADLINE-ANNUAL-001
      - TAX-DEADLINE-WORKDAY-001
    reason: >-
      Fehler je Termin werden gemeldet statt den Lauf abzubrechen
      (dokumentiert in TAX-DEADLINE-AUTOREQUEST-001); Terminberechnung und
      Werktagsverschiebung sind unverändert. Keine fachliche Freigabe.
    tests:
      - packages/tax/src/__tests__/materialize.test.ts
    reviewer: Claude (automatisierter technischer Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20261222-551
    date: '2026-12-22'
    paths:
      - apps/web/next.config.mjs
    rule_ids:
      - MAIL-INBOX-001
    reason: >-
      Nur ein Antwortheader für /audit-verify, damit nginx Zwischenstände
      der Prüfseite nicht puffert; der Mail-Eingang ist nicht berührt.
      Keine fachliche Freigabe.
    tests:
      - apps/web/src/__tests__/token-route-referrer-policy.test.ts
    reviewer: Claude (automatisierter technischer Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20261222-552
    date: '2026-12-22'
    paths:
      - apps/web/src/server/health/checks.ts
      - apps/web/src/app/api/health/detail/route.ts
    rule_ids:
      - FIBU-DIENST-001
    reason: >-
      TSA-Auswahl der Statusprüfung auf die gemeinsame Funktion umgestellt
      und Kommentar zum Wartungsrückstand ergänzt; checkFibu und
      services.fibu sind unverändert. Keine fachliche Freigabe.
    tests:
      - apps/web/src/server/health/__tests__/checks.test.ts
      - apps/web/src/app/api/health/detail/__tests__/route.test.ts
    reviewer: Claude (automatisierter technischer Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20261222-553
    date: '2026-12-22'
    paths:
      - packages/storage/src/deploy-readiness.ts
      - packages/storage/src/__tests__/deploy-readiness.test.ts
    rule_ids:
      - DOC-OBJECT-LOCK-001
      - DOC-VERSION-IMMUTABILITY-001
    reason: >-
      Nur die Bereitschaftsprüfung vor dem Deploy: Ein abgelehntes Löschen
      des Testobjekts gilt als Fehler. Speicherpfade, Object Lock und
      Aufbewahrung von Dokumenten bleiben unverändert. Keine fachliche
      Freigabe.
    tests:
      - packages/storage/src/__tests__/deploy-readiness.test.ts
    reviewer: Claude (automatisierter technischer Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20261222-554
    date: '2026-12-22'
    paths:
      - scripts/check-pnpm-supply-chain.sh
    rule_ids:
      - ACCESS-TENANT-RLS-001
    reason: >-
      Nur die Prüfung der Vertrauensausnahmen für Pakete: Soll-Liste ohne
      semver@6.3.1 und Abgleich mit dem Lockfile. Mandantentrennung und
      RLS sind nicht berührt. Keine fachliche Freigabe.
    tests:
      - scripts/tests/check-pnpm-supply-chain.test.mjs
    reviewer: Claude (automatisierter technischer Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20261222-555
    date: '2026-12-22'
    paths:
      - .forgejo/workflows/ci.yml
    rule_ids:
      - ASSURANCE-RELEASE-EVIDENCE-001
      - AUDIT-RFC3161-ANCHOR-001
      - AUDIT-VERIFY-ALERT-001
      - BACKUP-DRILL-INTEGRITY-001
      - ELSTER-PRIVACY-NOTICE-001
      - FIBU-DIENST-001
      - INV-ARCHIVE-EINVOICE-001
      - TCMS-SAMPLE-PROOF-001
    reason: >-
      Zusätzlicher Schritt für die Gegenproben der Guards, python3 im
      Ops-Job, mehr Skripte in shellcheck und zwei entfallene
      Portvariablen. Die Schritte zu den genannten Regeln bleiben
      unverändert. Keine fachliche Freigabe.
    tests:
      - scripts/tests/testaufrufe-ci.test.mjs
      - scripts/tests/check-ci-pins.test.mjs
    reviewer: Claude (automatisierter technischer Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20261222-556
    date: '2026-12-22'
    paths:
      - apps/web/src/app/portal/(protected)/requests/[id]/response-form.tsx
      - apps/web/src/app/portal/(protected)/requests/[id]/__tests__/response-form.test.tsx
      - apps/web/src/app/staff/(protected)/documents/[id]/new-version-form.tsx
      - apps/web/src/app/staff/(protected)/documents/[id]/__tests__/new-version-form.test.tsx
    rule_ids:
      - TENANT-DISPLAY-NAME-001
      - DOC-UPLOAD-JOURNAL-001
      - DOC-VERSION-IMMUTABILITY-001
    reason: >-
      Nur die Meldung im Formular, wenn der Server einen Upload wegen
      Überlastung ablehnt. Uploadroute, Journal, Versionierung und
      angezeigter Kanzleiname bleiben unverändert. Keine fachliche
      Freigabe.
    tests:
      - apps/web/src/app/portal/(protected)/requests/[id]/__tests__/response-form.test.tsx
      - apps/web/src/app/staff/(protected)/documents/[id]/__tests__/new-version-form.test.tsx
    reviewer: Claude (automatisierter technischer Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20261222-557
    date: '2026-12-22'
    paths:
      - apps/web/src/server/fristen/__tests__/kontrollbuch-seite.test.ts
    rule_ids:
      - TAX-CONTROL-STATUS-001
    reason: >-
      Nur das Zeitlimit eines rechenintensiven Testfalls; Prüfungen und
      Verhalten unverändert. Keine fachliche Freigabe.
    tests:
      - apps/web/src/server/fristen/__tests__/kontrollbuch-seite.test.ts
    reviewer: Claude (automatisierter technischer Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20261222-558
    date: '2026-12-22'
    paths:
      - apps/web/src/server/requests/opened-mail.ts
      - apps/web/src/server/workflows/execute-step.ts
      - apps/web/src/app/staff/(protected)/clients/[id]/requests/actions.ts
    rule_ids:
      - MAIL-OUTBOX-001
    reason: >-
      Gemeinsamer Baustein für die vorhandene Mail; Workflow und Akte
      versenden unverändert. Keine fachliche Freigabe.
    tests:
      - apps/web/src/app/staff/(protected)/interactions/__tests__/bescheid-rueckfrage-db.test.ts
    reviewer: Claude (automatisierter technischer Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20261222-559
    date: '2026-12-22'
    paths:
      - apps/web/src/server/storage/storage-failure.ts
      - apps/web/src/server/storage/__tests__/storage-failure-downloads.test.ts
    rule_ids:
      - DOC-VERSION-IMMUTABILITY-001
    reason: >-
      Nur die Antwort bei nicht erreichbarem Objektspeicher ändert sich
      (503 mit Hinweis statt 500). Welche Fassung ausgeliefert wird,
      Integritätsprüfung, Zugriffsschutz und Protokoll bleiben
      unverändert. Keine fachliche Freigabe.
    tests:
      - apps/web/src/server/storage/__tests__/storage-failure-downloads.test.ts
    reviewer: Claude (automatisierter technischer Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20261222-560
    date: '2026-12-22'
    paths:
      - apps/web/src/app/gwg-onboarding/__tests__/einladung-db.test.ts
      - apps/web/src/app/staff/(protected)/clients/[id]/_data.ts
      - apps/web/src/app/staff/(protected)/clients/[id]/tcms/cockpit.tsx
      - apps/web/src/app/staff/(protected)/documents/__tests__/retag-race.test.ts
      - apps/web/src/app/staff/(protected)/tax-deadlines/__tests__/list-data.test.ts
      - apps/web/src/lib/staff-permissions.ts
      - apps/web/src/lib/step-up-catalog.ts
      - apps/web/src/server/actions/portal-action.ts
      - apps/web/src/server/actions/staff-action.ts
      - apps/web/src/server/auth/rbac.ts
      - apps/web/src/server/documents/__tests__/retag-db.test.ts
      - apps/web/src/server/documents/__tests__/retag-einzeln.ts
      - apps/web/src/server/documents/retag.ts
      - apps/web/src/server/gwg-onboarding/__tests__/invite-draft-revision.test.ts
      - apps/web/src/server/gwg-onboarding/__tests__/invite-lifecycle.test.ts
      - apps/web/src/server/gwg-onboarding/__tests__/wizard-validation.test.ts
      - apps/web/src/server/gwg-onboarding/wizard-validation.ts
      - apps/web/src/server/gwg/__tests__/editable-check.test.ts
      - apps/web/src/server/gwg/__tests__/reverification.test.ts
      - apps/web/src/server/gwg/__tests__/review-snapshot.test.ts
      - apps/web/src/server/gwg/__tests__/revisions.test.ts
      - apps/web/src/server/gwg/check-mutation.ts
      - apps/web/src/server/gwg/reverification.ts
      - apps/web/src/server/health/checks.ts
      - apps/web/src/server/poa/__tests__/poa-pdf-lesen.test.ts
      - apps/web/src/server/privacy/notice.ts
      - apps/web/src/server/privacy/service.ts
      - apps/web/src/server/risk/anonymize.ts
      - apps/web/src/server/settings/portal-features.ts
      - apps/web/src/server/settings/smtp.ts
      - apps/web/src/server/settings/tax-region.ts
      - apps/web/src/server/tcms/akteur.ts
      - apps/web/src/server/tcms/durchfuehrung/verweis.ts
      - apps/web/src/server/update/manifest.ts
      - apps/web/src/server/work/basket.ts
      - apps/worker/src/tcms/dienst.ts
      - packages/crypto/src/secret-slots.ts
      - packages/crypto/src/session-revocation.ts
      - packages/db/src/elster-uebermittlung.ts
      - packages/db/src/portal-zugang.ts
      - packages/db/src/tenant-context.ts
      - packages/evidence/src/__tests__/anchor-schedule-db.test.ts
      - packages/evidence/src/__tests__/service-anchor.test.ts
      - packages/evidence/src/index.ts
      - packages/evidence/src/ports/timestamp.ts
      - packages/mail/src/index.ts
      - packages/mail/src/request-opened.ts
      - packages/mail/src/smtp-settings.ts
      - packages/tax/src/__tests__/engine.test.ts
      - packages/tax/src/stbvv/calculator.test.ts
      - packages/tax/src/stbvv/calculator.ts
    rule_ids:
      - GWG-SELF-ONBOARDING-001
      - GWG-REVERIFICATION-VALIDITY-001
      - TCMS-NACHWEIS-001
      - DSGVO-CONSENT-SNAPSHOT-001
      - AUDIT-RFC3161-ANCHOR-001
      - ACCESS-TENANT-RLS-001
      - STBVV-CALCULATION-001
    reason: >-
      Nicht aufgerufene Exporte und ihre Tests entfernt oder die Tests an
      die laufenden Einstiege verlegt. Entscheidungen, Sperren,
      Berechnungen und Freigaben der laufenden Wege bleiben unverändert.
      Keine fachliche Freigabe.
    tests:
      - apps/web/src/server/gwg-onboarding/__tests__/invite-lifecycle.test.ts
      - apps/web/src/app/gwg-onboarding/__tests__/einladung-db.test.ts
      - apps/web/src/server/documents/__tests__/retag-db.test.ts
      - packages/evidence/src/__tests__/anchor-schedule-db.test.ts
      - packages/tax/src/stbvv/calculator.test.ts
    reviewer: Claude (automatisierter technischer Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20261222-561
    date: '2026-12-22'
    paths:
      - apps/web/src/app/gwg-onboarding/actions.ts
      - apps/web/src/app/payroll/employee/actions.ts
      - apps/web/src/app/payroll/employee/page.tsx
      - apps/web/src/app/portal/(protected)/payroll/actions.ts
      - apps/web/src/app/staff/(auth)/login/page.tsx
      - apps/web/src/app/staff/(protected)/admin/dsgvo/[id]/export-button.tsx
      - apps/web/src/app/staff/(protected)/admin/dsgvo/actions.ts
      - apps/web/src/app/staff/(protected)/clients/[id]/gwg/add-id-doc-form.tsx
      - apps/web/src/app/staff/(protected)/clients/[id]/gwg/gwg-page-evidence.tsx
      - apps/web/src/app/staff/(protected)/clients/[id]/gwg/identity-subjects-context.tsx
      - apps/web/src/app/staff/(protected)/clients/[id]/notices/actions.ts
      - apps/web/src/app/staff/(protected)/clients/[id]/stbvv/page.tsx
      - apps/web/src/app/staff/(protected)/clients/[id]/subsumtion/actions.ts
      - apps/web/src/app/staff/(protected)/gwg/page.tsx
      - apps/web/src/app/staff/(protected)/interactions/actions.ts
      - apps/web/src/app/staff/(protected)/invoices/new/external-form.tsx
      - apps/web/src/app/staff/(protected)/invoices/new/form.tsx
      - apps/web/src/app/staff/(protected)/mailbox/page.tsx
      - apps/web/src/app/staff/(protected)/mandate-expansion/vdb/page.tsx
      - apps/web/src/app/staff/(protected)/payroll/actions.ts
      - apps/web/src/app/staff/(protected)/poa/_signing-shared.ts
      - apps/web/src/app/staff/(protected)/year-end/actions.ts
      - apps/web/src/app/staff/(protected)/year-end/page.tsx
      - apps/web/src/components/form-revision-history.tsx
      - apps/web/src/components/gwg-submission-summary.tsx
      - apps/web/src/lib/domain-labels.ts
      - apps/web/src/lib/fmt.ts
      - apps/web/src/lib/gwg/identity-ocr.ts
      - apps/web/src/server/auth/token-hash.ts
      - apps/web/src/server/client-assistance/definitions.ts
      - apps/web/src/server/compliance/__tests__/verfahrensdoku-db.test.ts
      - apps/web/src/server/compliance/__tests__/verfahrensdoku.test.ts
      - apps/web/src/server/compliance/verfahrensdoku.ts
      - apps/web/src/server/forms/validate-answers.ts
      - apps/web/src/server/forms/zahlen-und-grenzen.ts
      - apps/web/src/server/fristen/kontrollbuch.ts
      - apps/web/src/server/gwg-onboarding/draft.ts
      - apps/web/src/server/gwg-onboarding/invite-draft-revision.ts
      - apps/web/src/server/gwg/__tests__/identity-subject.test.ts
      - apps/web/src/server/gwg/control-list.ts
      - apps/web/src/server/gwg/identity-subject.ts
      - apps/web/src/server/gwg/review-snapshot.ts
      - apps/web/src/server/gwg/snapshot-normalize.ts
      - apps/web/src/server/gwg/verification.ts
      - apps/web/src/server/inbox/attachment-delivery.ts
      - apps/web/src/server/payroll/definition.ts
      - apps/web/src/server/payroll/service.ts
      - apps/web/src/server/payroll/upload-form.ts
      - apps/web/src/server/poa/create-poa.ts
      - apps/web/src/server/reminders/service.ts
      - apps/web/src/server/risk/research.ts
      - apps/web/src/server/workflows/interaction-policy.ts
      - apps/web/src/server/workflows/year-end-overview.ts
      - apps/worker/src/jobs/audit-anchor.ts
      - apps/worker/src/jobs/audit-verify-check.ts
      - apps/worker/src/jobs/evidence-seal.ts
      - apps/worker/src/jobs/gwg-expiry-check.ts
      - apps/worker/src/jobs/poa-expiry-check.ts
      - packages/db/src/staff-step-up.ts
      - packages/evidence/src/__tests__/tsa-policy.test.ts
      - packages/evidence/src/anchor-schedule.ts
      - packages/evidence/src/cli/verify.ts
      - packages/evidence/src/tsa-policy.ts
      - packages/gwg/package.json
      - packages/gwg/src/id-document-labels.ts
      - packages/gwg/src/index.ts
      - packages/tax/src/engine.ts
      - packages/tax/src/index.ts
      - packages/tax/src/kalender.ts
      - packages/tax/src/materialize.ts
    rule_ids:
      - GWG-RISK-REVIEW-001
      - GWG-SELF-ONBOARDING-001
      - GWG-REVERIFICATION-VALIDITY-001
      - GWG-IDENTIFICATION-EVIDENCE-001
      - POA-SIGNING-CONFIRMATION-001
      - PAYROLL-INTAKE-001
      - YEAR-END-CAMPAIGN-001
      - TAX-DEADLINE-AUTOREQUEST-001
      - DSGVO-REQUEST-EVIDENCE-001
      - AUDIT-RFC3161-ANCHOR-001
      - GOBD-VERFAHRENSDOKU-001
      - TAX-CONTROL-STATUS-001
      - INV-VAT-TOTALS-001
      - RISK-EXTERNAL-ANONYMIZATION-001
      - RISK-ARCHIVE-SNAPSHOT-001
      - TAX-NOTICE-APPEAL-001
    reason: >-
      Gleiche Hilfsfunktionen, Wertelisten, Beschriftungen und
      Datumsausgaben zusammengeführt. Vergleichswerte und Prüfhashes sind
      durch Festwerte aus dem alten Code belegt; Zeitpunkte erscheinen in
      Berliner Zeit statt in Serverzeit, Dateigrößen in deutscher
      Schreibweise. Fristen, Schwellen, Beträge und Freigaben bleiben
      unverändert. Keine fachliche Freigabe.
    tests:
      - apps/web/src/server/gwg/__tests__/revisions.test.ts
      - apps/web/src/server/gwg/__tests__/review-snapshot.test.ts
      - apps/web/src/server/gwg-onboarding/__tests__/invite-draft-revision.test.ts
      - apps/web/src/__tests__/beschriftungstabellen.test.ts
      - apps/web/src/__tests__/datumsausgabe-kanzleizeit.test.ts
      - apps/web/src/server/payroll/__tests__/upload-form.test.ts
      - packages/tax/src/__tests__/engine.test.ts
      - packages/evidence/src/__tests__/tsa-policy.test.ts
      - apps/web/src/server/compliance/__tests__/verfahrensdoku.test.ts
      - apps/web/src/lib/__tests__/list-page.test.ts
      - apps/web/src/lib/__tests__/fmt.test.ts
      - apps/worker/src/jobs/__tests__/evidence-seal.test.ts
    reviewer: Claude (automatisierter technischer Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20261222-562
    date: '2026-12-22'
    paths:
      - packages/db/prisma/schema.prisma
    rule_ids:
      - TAX-DEADLINE-ANNUAL-001
      - TAX-NOTICE-APPEAL-001
      - ACCESS-CLIENT-MODE-001
    reason: >-
      Nur Kommentare: Zwei ungenutzte Spalten und ein nicht vergebener
      Rollenwert sind gekennzeichnet. Datenbankschema und Verhalten
      bleiben unverändert. Keine fachliche Freigabe.
    tests:
      - packages/db/src/__tests__/owner-role-privileges.test.ts
    reviewer: Claude (automatisierter technischer Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20261222-563
    date: '2026-12-22'
    paths:
      - apps/web/src/lib/fmt.ts
    rule_ids:
      - INV-VAT-TOTALS-001
    reason: >-
      round2 nutzt die gemeinsame Rundungsfunktion aus packages/tax.
      Formel und Ergebnis bleiben gleich. Keine fachliche Freigabe.
    tests:
      - packages/tax/src/stbvv/calculator.test.ts
    reviewer: Claude (automatisierter technischer Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20261222-564
    date: '2026-12-22'
    paths:
      - apps/web/src/app/staff/(protected)/invoices/actions.ts
    rule_ids:
      - INV-LIFECYCLE-FREEZE-001
      - INV-STORNO-REFERENCE-001
    reason: >-
      Nur der Wortlaut der Ablehnung: Statusbezeichnungen statt Codes.
      Zulässige Wechsel und Sperren bleiben gleich. Keine fachliche
      Freigabe.
    tests:
      - apps/web/src/server/invoicing/__tests__/invoice-actions.test.ts
    reviewer: Claude (automatisierter technischer Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20261222-565
    date: '2026-12-22'
    paths:
      - apps/web/src/server/dsgvo/workflow.ts
    rule_ids:
      - DSGVO-REQUEST-EVIDENCE-001
    reason: >-
      Nur der Wortlaut der Ablehnung eines unzulässigen Statuswechsels.
      Nachweispflichten und zulässige Wechsel bleiben gleich. Keine
      fachliche Freigabe.
    tests:
      - apps/web/src/server/dsgvo/__tests__/workflow.test.ts
    reviewer: Claude (automatisierter technischer Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20261222-566
    date: '2026-12-22'
    paths:
      - apps/web/src/app/staff/(protected)/clients/[id]/notices/notice-transition.ts
      - apps/web/src/app/staff/(protected)/clients/[id]/notices/notice-row-vm.ts
    rule_ids:
      - TAX-NOTICE-APPEAL-001
      - TAX-CONTROL-STATUS-001
      - TAX-NOTICE-DATARETRIEVAL-001
    reason: >-
      Bezeichnungen statt Codes in Bescheidzeile und Ablehnung.
      Fristberechnung, Status und zulässige Wechsel bleiben gleich. Keine
      fachliche Freigabe.
    tests:
      - apps/web/src/app/staff/(protected)/clients/[id]/notices/__tests__/notice-row-vm.test.ts
      - apps/web/src/app/staff/(protected)/clients/[id]/notices/__tests__/notice-transition.test.ts
    reviewer: Claude (automatisierter technischer Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20261222-567
    date: '2026-12-22'
    paths:
      - apps/web/src/app/api/staff/search/route.ts
    rule_ids:
      - ACCESS-SEARCH-SCOPE-001
    reason: >-
      Untertitel der Treffer mit Bezeichnungen statt Codes. Suchumfang und
      Zugriffsfilter bleiben gleich. Keine fachliche Freigabe.
    tests:
      - apps/web/src/app/api/staff/search/__tests__/route.test.ts
    reviewer: Claude (automatisierter technischer Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20261222-568
    date: '2026-12-22'
    paths:
      - apps/web/src/server/client-assistance/definitions.ts
      - apps/web/src/server/payroll/definition.ts
    rule_ids:
      - CLIENT-ASSISTANCE-001
      - PAYROLL-INTAKE-001
    reason: >-
      Beträge und Zahlen in der Ausgabe in deutscher Schreibweise.
      Gespeicherte Antworten, Prüfung und Freigabe bleiben gleich. Keine
      fachliche Freigabe.
    tests:
      - apps/web/src/server/client-assistance/__tests__/snapshot.test.ts
      - apps/web/src/server/payroll/__tests__/pdf.test.ts
    reviewer: Claude (automatisierter technischer Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20261222-569
    date: '2026-12-22'
    paths:
      - apps/web/src/components/gwg-submission-summary.tsx
    rule_ids:
      - GWG-REVERIFICATION-VALIDITY-001
    reason: >-
      Anteil mit Dezimalkomma. Inhalt und Prüfablauf der Einreichung
      bleiben gleich. Keine fachliche Freigabe.
    tests:
      - apps/web/src/components/__tests__/gwg-submission-summary.test.tsx
    reviewer: Claude (automatisierter technischer Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20261222-570
    date: '2026-12-22'
    paths:
      - apps/web/src/app/staff/(protected)/admin/dsgvo-retention/page.tsx
      - apps/web/src/app/staff/(protected)/admin/dsgvo-retention/actions.ts
      - apps/web/src/app/staff/(protected)/admin/dsgvo-retention/__tests__/page.test.tsx
    rule_ids:
      - DSGVO-MANDATE-ANONYMIZATION-001
      - POA-SIGNER-RETENTION-001
    reason: >-
      Bezeichnung der Mandantenart in Liste, Hinweis und Ablehnung statt
      Codes. Voraussetzungen, Fristen und Umfang der Anonymisierung
      bleiben gleich. Keine fachliche Freigabe.
    tests:
      - apps/web/src/app/staff/(protected)/admin/dsgvo-retention/__tests__/page.test.tsx
      - apps/web/src/app/staff/(protected)/admin/dsgvo-retention/__tests__/poa-signer-actions.test.ts
      - apps/web/src/app/staff/(protected)/admin/dsgvo-retention/__tests__/tax-data-actions.test.ts
    reviewer: Claude (automatisierter technischer Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20261222-571
    date: '2026-12-22'
    paths:
      - apps/web/src/app/staff/(protected)/mandate-expansion/vdb/page.tsx
    rule_ids:
      - VDB-PREPARATION-001
    reason: >-
      Status der Vollmacht mit Bezeichnung statt Code. Vorbereitung,
      Nachweise und zulässige Schritte bleiben gleich. Keine fachliche
      Freigabe.
    tests:
      - apps/web/src/app/staff/(protected)/mandate-expansion/__tests__/calendar-dates.test.tsx
    reviewer: Claude (automatisierter technischer Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20261222-572
    date: '2026-12-22'
    paths:
      - apps/web/src/app/staff/(protected)/stbvv/actions.ts
    rule_ids:
      - STBVV-CALCULATION-001
      - INV-NUMBER-ALLOCATION-001
    reason: >-
      Nur der Wortlaut der Ablehnung außerhalb des Rechnungsmodus
      „In-App“. Berechnung, Übernahme und Nummernvergabe bleiben gleich.
      Keine fachliche Freigabe.
    tests:
      - apps/web/src/app/staff/(protected)/stbvv/__tests__/actions.test.ts
    reviewer: Claude (automatisierter technischer Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20261222-573
    date: '2026-12-22'
    paths:
      - apps/web/src/app/staff/(protected)/absences/actions.ts
    rule_ids:
      - ABSENCE-CALENDAR-001
    reason: >-
      Datum im Hinweis in deutscher Schreibweise, Einzahl bei einem
      Werktag. Zählung der Werktage, Empfänger und Freigabe bleiben
      gleich. Keine fachliche Freigabe.
    tests:
      - apps/web/src/app/staff/(protected)/absences/__tests__/abwesenheiten-db.test.tsx
    reviewer: Claude (automatisierter technischer Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20261222-574
    date: '2026-12-22'
    paths:
      - apps/web/src/app/staff/(protected)/admin/privacy/consent-options-editor.tsx
    rule_ids:
      - DSGVO-CONSENT-SNAPSHOT-001
    reason: >-
      Vertragszeitraum des Dienstleisters in deutscher Schreibweise.
      Optionen, Pflichtangaben und gespeicherter Nachweis bleiben gleich.
      Keine fachliche Freigabe.
    tests:
      - apps/web/src/server/privacy/__tests__/consent-policy-ui.test.ts
    reviewer: Claude (automatisierter technischer Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20261222-575
    date: '2026-12-22'
    paths:
      - apps/web/src/app/staff/(protected)/admin/quantenlos/quantenlos-ziehungen.tsx
    rule_ids:
      - TCMS-SAMPLE-PROOF-001
    reason: >-
      Zeitraum einer Ziehung in deutscher Schreibweise. Rahmen, Ziehung
      und Nachweisprüfung bleiben gleich. Keine fachliche Freigabe.
    tests:
      - apps/web/src/app/staff/(protected)/admin/quantenlos/__tests__/quantenlos-ziehungen.test.tsx
    reviewer: Claude (automatisierter technischer Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20261222-576
    date: '2026-12-22'
    paths:
      - apps/web/src/app/staff/(protected)/admin/settings/infra-actions.ts
    rule_ids:
      - AUDIT-HASH-CHAIN-001
    reason: >-
      Die Erfolgsmeldung des TSA-Tests nennt den Zeitpunkt in Kanzleizeit.
      Prüfung von Imprint und Vertrauenskette bleibt gleich. Keine
      fachliche Freigabe.
    tests:
      - apps/web/src/app/staff/(protected)/admin/settings/__tests__/infra-actions-tsa.test.ts
    reviewer: Claude (automatisierter technischer Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20261222-577
    date: '2026-12-22'
    paths:
      - apps/worker/src/jobs/reminders-daily.ts
    rule_ids:
      - TAX-NOTICE-APPEAL-001
      - REMINDER-TICKET-001
    reason: >-
      Datum im Hinweis in deutscher Schreibweise; frühere Hinweise mit
      ISO-Datum werden weiter erkannt. Stufen, Empfänger und Fristen
      bleiben gleich. Keine fachliche Freigabe.
    tests:
      - apps/worker/src/jobs/__tests__/reminders-daily.test.ts
      - apps/worker/src/jobs/__tests__/reminders-daily-app-role-db.test.ts
    reviewer: Claude (automatisierter technischer Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20261222-578
    date: '2026-12-22'
    paths:
      - apps/worker/src/jobs/audit-verify-check.ts
    rule_ids:
      - AUDIT-VERIFY-ALERT-001
    reason: >-
      Die Meldung nennt den Zeitpunkt des Bruchs in Kanzleizeit. Prüfung,
      Alarmierung und Zusammenfassung je Bruchstelle bleiben gleich. Keine
      fachliche Freigabe.
    tests:
      - apps/worker/src/jobs/__tests__/audit-verify-check.test.ts
    reviewer: Claude (automatisierter technischer Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20261222-579
    date: '2026-12-22'
    paths:
      - apps/web/src/server/workflows/execute-step.ts
    rule_ids:
      - WORKFLOW-LIFECYCLE-001
    reason: >-
      Nur der Rückfalltext bei gescheiterter n8n-Übergabe ohne
      Fehlerangabe. Freigabe und Wiederholung des Schritts bleiben gleich.
      Keine fachliche Freigabe.
    tests:
      - apps/web/src/server/workflows/__tests__/schritt-ausfuehrung-db.test.ts
    reviewer: Claude (automatisierter technischer Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20261222-580
    date: '2026-12-22'
    paths:
      - apps/web/src/app/staff/(protected)/clients/[id]/gwg/legal-entity-details-form.tsx
      - apps/web/src/components/tcms/formular.ts
      - apps/web/src/app/staff/(protected)/clients/[id]/tcms/einrichtung/page.tsx
      - apps/web/src/app/staff/(protected)/clients/[id]/tcms/einrichtung/schritte.tsx
      - apps/web/src/app/staff/(protected)/mandate-expansion/structure/editor.tsx
      - apps/web/src/app/staff/(protected)/mandate-expansion/vdb/page.tsx
      - apps/web/src/components/mandate-expansion/gwg-structure-panel.tsx
      - apps/web/src/app/staff/(protected)/clients/[id]/tcms/durchfuehrungen/[did]/ansicht.tsx
      - apps/web/src/components/tcms/durchfuehrung/editor.tsx
    rule_ids:
      - GWG-REPRESENTATIVE-AUTHORITY-001
      - TCMS-DIENST-001
      - TCMS-AKTEUR-001
      - MANDATE-STRUCTURE-001
      - VDB-PREPARATION-001
      - GWG-BENEFICIAL-OWNERS-001
      - TCMS-NACHWEIS-001
    reason: >-
      Nur die Anzeige ändert sich: Die Erfolgsmeldung bleibt nach dem
      Neuaufbau des Formulars stehen und erhält den Tastaturfokus, das
      Dateifeld behält nach einem Teilerfolg seine Auswahl, und das
      Speichern eines Kontrollentwurfs baut das Nachweisformular nicht
      mehr neu auf. Eingaben, Prüfungen, Revisionen und gespeicherte Daten
      sind unverändert. Keine fachliche Freigabe.
    tests:
      - apps/web/src/components/__tests__/saved-message.test.tsx
      - apps/web/src/components/__tests__/speichermeldung-db.test.tsx
      - apps/web/src/app/staff/(protected)/clients/[id]/tcms/einrichtung/__tests__/seite.test.tsx
      - apps/web/src/app/staff/(protected)/mandate-expansion/__tests__/erfolgsmeldung-db.test.tsx
      - apps/web/src/app/staff/(protected)/clients/[id]/tcms/durchfuehrungen/__tests__/seiten.test.tsx
      - apps/web/src/components/tcms/portal/__tests__/anlagen-upload.test.tsx
    reviewer: Claude (automatisierter technischer Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20261222-581
    date: '2026-12-22'
    paths:
      - apps/web/src/app/staff/(protected)/admin/dsgvo/page.tsx
      - apps/web/src/app/staff/(protected)/clients/[id]/change-requests/page.tsx
      - apps/web/src/app/staff/(protected)/clients/[id]/change-requests/__tests__/selected-request.test.tsx
      - apps/web/src/app/staff/(protected)/clients/[id]/privacy/page.tsx
      - apps/web/src/app/staff/(protected)/poa/page.tsx
    rule_ids:
      - DSGVO-REQUEST-DEADLINE-001
      - TAX-MASTER-DATA-001
      - DSGVO-CONSENT-SNAPSHOT-001
      - POA-LIFECYCLE-001
    reason: >-
      Nur der Umfang der Anzeige ändert sich: Die Listen blättern durch
      den ganzen Bestand und nennen die Gesamtzahl, offene
      Stammdaten-Anträge stehen zuerst. Fristen, Statuswechsel, Prüfungen
      und gespeicherte Daten sind unverändert. Keine fachliche Freigabe.
    tests:
      - apps/web/src/app/staff/(protected)/__tests__/listen-umfang-db.test.tsx
    reviewer: Claude (automatisierter technischer Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20261222-582
    date: '2026-12-22'
    paths:
      - apps/web/src/app/staff/(protected)/clients/[id]/gwg/gwg-page-data.ts
    rule_ids:
      - GWG-SELF-ONBOARDING-001
      - GWG-RISK-REVIEW-001
    reason: >-
      Die GwG-Seite lädt alle Einladungen und Prüfungen des Mandanten
      statt der zehn neuesten. Zustände, Freigaben und Ablauf der
      Einladungen sind unverändert. Keine fachliche Freigabe.
    tests:
      - apps/web/src/app/staff/(protected)/clients/[id]/__tests__/cockpit-umfang-db.test.tsx
    reviewer: Claude (automatisierter technischer Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20261222-583
    date: '2026-12-22'
    paths:
      - apps/web/src/server/risk/queries.ts
      - apps/web/src/app/staff/(protected)/clients/[id]/subsumtion/[analysisId]/page.tsx
      - apps/web/src/app/staff/(protected)/clients/[id]/subsumtion/__tests__/vertrauliche-analyse-db.test.tsx
    rule_ids:
      - RISK-CONFIDENTIAL-ANALYSIS-001
      - ACCESS-CLIENT-MODE-001
    reason: >-
      Feste Anzeigegrenzen für Subsumtionen, Quelldokumente, Aufträge und
      Ergebnisse entfallen, das Workflow-Archiv blättert und bleibt dabei
      aufgeklappt. Wer welche Analyse sieht, entscheiden dieselben
      Bedingungen und Zeilenregeln wie zuvor. Keine fachliche Freigabe.
    tests:
      - apps/web/src/app/staff/(protected)/clients/[id]/__tests__/cockpit-umfang-db.test.tsx
      - apps/web/src/app/staff/(protected)/clients/[id]/subsumtion/__tests__/vertrauliche-analyse-db.test.tsx
    reviewer: Claude (automatisierter technischer Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20261222-584
    date: '2026-12-22'
    paths:
      - packages/db/prisma/migrations/20261222108000_inbound_message_body_truncated/migration.sql
    rule_ids:
      - MAIL-INBOX-001
    reason: >-
      Nur Reihenfolge und Laufzeit der Bestandsprüfung. Gekennzeichnet
      werden dieselben Nachrichten. Keine fachliche Freigabe.
    tests:
      - packages/mail/src/__tests__/imap-abruf-db.test.ts
    reviewer: Claude (automatisierter technischer Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20261222-585
    date: '2026-12-22'
    paths:
      - apps/web/src/app/staff/(protected)/poa/page.tsx
      - apps/web/src/app/staff/(protected)/tax-deadlines/_list-data.ts
      - packages/db/src/elster-privacy.ts
      - packages/storage/src/client.ts
      - packages/storage/src/__tests__/lazy-config.test.ts
    rule_ids:
      - POA-LIFECYCLE-001
      - TAX-DEADLINE-WORKDAY-001
      - ELSTER-PRIVACY-NOTICE-001
      - DOC-OBJECT-LOCK-001
    reason: >-
      Statusbezeichnungen der Vollmacht, Seitenzahlen und die Prüfung von
      Kennungen kommen aus gemeinsamen Hilfsfunktionen statt aus eigenen
      Kopien. Eine nicht mehr aufgerufene Zuordnung von Dokumentklasse zu
      Bucket ist samt Testzeilen entfernt; die Ablage wählt den Bucket
      unverändert über die Schutzstufe. Texte, Fristen, Bindung der
      Kenntnisnahme und Object Lock bleiben gleich. Keine fachliche
      Freigabe.
    tests:
      - apps/web/src/lib/__tests__/domain-labels.test.ts
      - apps/web/src/lib/__tests__/list-page.test.ts
      - packages/db/src/__tests__/elster-privacy-acknowledgement.test.ts
      - packages/storage/src/__tests__/lazy-config.test.ts
    reviewer: Claude (automatisierter technischer Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20261222-586
    date: '2026-12-22'
    paths:
      - apps/web/src/server/gwg-onboarding/document-folders.ts
      - apps/web/src/server/documents/__tests__/title-search.test.ts
    rule_ids:
      - GWG-SELF-ONBOARDING-001
      - ACCESS-SEARCH-SCOPE-001
    reason: >-
      Prozentzeichen, Unterstrich und Rückstrich gelten bei der Suche nach
      einem gleichnamigen Ordner und im Titelfilter wörtlich statt als
      Platzhalter. Welche Ordner das Onboarding anlegt, wer Dokumente
      sieht und welche Nachweise nötig sind, bleibt unverändert. Keine
      fachliche Freigabe.
    tests:
      - apps/web/src/server/gwg-onboarding/__tests__/document-folders.test.ts
      - apps/web/src/server/documents/__tests__/title-search.test.ts
      - packages/db/src/__tests__/like-pattern.test.ts
    reviewer: Claude (automatisierter technischer Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20261222-587
    date: '2026-12-22'
    paths:
      - apps/web/src/server/settings/layout-settings.ts
    rule_ids:
      - TENANT-DISPLAY-NAME-001
    reason: >-
      Beim Speichern des Brandings liest die Aktion den gespeicherten
      Stand immer aus der Datenbank statt aus dem Zwischenspeicher.
      Rangfolge und Verwendung des Namens der Instanz bleiben unverändert.
      Keine fachliche Freigabe.
    tests:
      - apps/web/src/app/staff/(protected)/admin/settings/__tests__/stammdaten-veraltet-db.test.tsx
    reviewer: Claude (automatisierter technischer Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20261222-588
    date: '2026-12-22'
    paths:
      - scripts/ci/scan-service-images.mjs
    rule_ids:
      - ASSURANCE-RELEASE-EVIDENCE-001
    reason: >-
      Scheitert der Abruf einer Quelle, nennt die Fehlermeldung zusätzlich
      den Stand des Anfragelimits. Welche Images geprüft werden, welche
      Funde sperren und wann der Lauf scheitert, bleibt unverändert. Keine
      fachliche Freigabe.
    tests:
      - scripts/tests/service-image-security.test.mjs
    reviewer: Claude (automatisierter technischer Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20261222-589
    date: '2026-12-22'
    paths:
      - packages/storage/src/s3-timeouts.ts
      - packages/storage/src/__tests__/s3-timeouts.test.ts
    rule_ids:
      - DOC-OBJECT-LOCK-001
      - DOC-VERSION-IMMUTABILITY-001
    reason: >-
      Verbindungen zum Object Store enden nach festen Zeitlimits ohne
      Übertragung, statt unbegrenzt zu warten. Pausiert der Empfänger
      eines Downloads, zählt das bis zu zehn Minuten nicht als Stille.
      Ablageort, Objektversion, Prüfsumme, Größe und Aufbewahrungssperre
      bleiben unverändert und werden weiter bei jedem Lesen geprüft. Keine
      fachliche Freigabe.
    tests:
      - packages/storage/src/__tests__/s3-timeouts.test.ts
      - packages/storage/src/__tests__/verified-read.test.ts
    reviewer: Claude (automatisierter technischer Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20261222-590
    date: '2026-12-22'
    paths:
      - apps/web/src/app/staff/(protected)/clients/[id]/gwg/identity-invalidation.ts
      - apps/web/src/app/staff/(protected)/clients/[id]/gwg/__tests__/identity-invalidation.test.ts
    rule_ids:
      - GWG-IDENTIFICATION-EVIDENCE-001
    reason: >-
      Der Baustein ist entfallen. Welche eigenen Änderungen an Ausweisen
      die Seite schon kennt, führt jetzt own-identity-sets.ts nach dem
      Zeitpunkt des Ladens und Speicherns; die Regel beschreibt das
      Verhalten. Keine fachliche Freigabe.
    tests:
      - apps/web/src/app/staff/(protected)/clients/[id]/gwg/__tests__/own-identity-sets.test.ts
      - apps/web/src/app/staff/(protected)/clients/[id]/gwg/__tests__/rollenbereich-db.test.tsx
    reviewer: Claude (automatisierter technischer Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20261222-591
    date: '2026-12-22'
    paths:
      - apps/web/src/app/staff/(protected)/clients/[id]/gwg/__tests__/gwg-seite.tsx
      - apps/web/src/app/staff/(protected)/clients/[id]/gwg/__tests__/shown-check.test.tsx
    rule_ids:
      - GWG-REPRESENTATIVE-AUTHORITY-001
    reason: >-
      Testaufbau: Rahmen mit der gezeigten Mandantenart für Formulartests,
      Prüfung der gemeinsamen Pflichtfelder und längere Wartezeit der
      DOM-Tests. Fachliches Verhalten entsteht hier nicht. Keine fachliche
      Freigabe.
    tests:
      - apps/web/src/app/staff/(protected)/clients/[id]/gwg/__tests__/shown-check.test.tsx
    reviewer: Claude (automatisierter technischer Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20261222-592
    date: '2026-12-22'
    paths:
      - apps/web/src/app/staff/(protected)/admin/audit/audit-anchor-auto-refresh.tsx
      - apps/web/src/app/staff/(protected)/admin/quantenlos/quantenlos-hooks.ts
    rule_ids:
      - GWG-RISK-REVIEW-001
    reason: >-
      Seiten laden nur nach, wenn der Server geantwortet hat; ohne Antwort
      bleiben Meldung und offene Eingaben stehen. Was gespeichert, geprüft
      oder entschieden wird, bleibt unverändert. Keine fachliche Freigabe.
    tests:
      - apps/web/src/lib/__tests__/call-action.test.ts
      - apps/web/src/lib/__tests__/reachable-refresh.test.ts
      - apps/web/src/__tests__/nachladen-ohne-antwort.test.tsx
    reviewer: Claude (automatisierter technischer Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20261222-593
    date: '2026-12-22'
    paths:
      - apps/web/src/app/staff/(protected)/clients/[id]/gwg/uncover.ts
    rule_ids:
      - GWG-IDENTIFICATION-EVIDENCE-001
    reason: >-
      Gemeinsamer Baustein, der einen zugeklappten Bereich öffnet, in dem
      ein Hinweis erscheint. Wann ein Hinweis erscheint, beschreiben die
      Regeln; der Baustein entscheidet darüber nicht. Keine fachliche
      Freigabe.
    tests:
      - apps/web/src/app/staff/(protected)/clients/[id]/gwg/__tests__/rollenbereich-db.test.tsx
      - apps/web/src/app/staff/(protected)/clients/[id]/gwg/__tests__/details-toggle.test.tsx
    reviewer: Claude (automatisierter technischer Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20261219-753
    date: '2026-12-19'
    paths:
      - .forgejo/workflows/ci.yml
    rule_ids:
      - ASSURANCE-RELEASE-EVIDENCE-001
    reason: >-
      Nur die Zeitlimits zweier Jobs steigen: Upgrade-Pfad von 20 auf 35
      Minuten (grün am 19.12.2026 schon 18,9 bis 20,0 Minuten in den Läufen
      2336, 2339 und 2342) und Unit Tests (ohne DB) von 15 auf 25 Minuten
      (grün 14,9 und 13,2 Minuten in 2336 und 2339; Lauf 2342 brach mitten in
      der Web-Suite am Limit ab). Schritte, Testauswahl, Dienste, Ports,
      Pflichtjobs und die übrigen Jobs bleiben unverändert; ein hängender Job
      scheitert weiterhin, nach dem neuen Limit. Keine fachliche Freigabe.
    tests:
      - scripts/release/tests/check-release-gates.test.mjs
    reviewer: Claude (automatisierter technischer Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20261219-742
    date: '2026-12-19'
    paths:
      - scripts/release/tests/check-release-gates.test.mjs
    rule_ids:
      - ASSURANCE-RELEASE-EVIDENCE-001
      - DOC-OBJECT-LOCK-001
    reason: >-
      Nur der Anker eines Negativfalls im Strukturtest der Release-Gates folgt
      dem Zeitlimit des E2E-Jobs (60 statt 45 Minuten seit 2264b761). Bisher
      lief die Ersetzung ins Leere, und der Test scheiterte im Release-Workflow
      mit „Missing expected exception“. Geprüft wird unverändert, dass ein
      CI-Job mit needs abgewiesen wird; check-release-gates.mjs, Pflichtjobs,
      Ports, Object-Lock-Prüfungen und Workflows bleiben unverändert. Keine
      fachliche Freigabe.
    tests:
      - scripts/release/tests/check-release-gates.test.mjs
    reviewer: Claude (automatisierter technischer Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20261219-731
    date: '2026-12-19'
    paths:
      - apps/web/src/app/api/staff/documents/__tests__/bulk-download-stream.test.ts
    rule_ids:
      - DOC-UPLOAD-JOURNAL-001
      - DOC-VERSION-IMMUTABILITY-001
    reason: >-
      Nur der Test „Client-Disconnect (req.signal)“ des Sammel-Downloads hält
      seine Anfrage bis nach dem Abbruch und prüft, dass deren Signal den
      Abbruch übernimmt. Bisher entstand die Anfrage nur im Aufruf; Node
      (undici) hält den Controller hinter req.signal schwach, sodass nach einer
      Speicherbereinigung der Abbruch nie ankam und der Test zufällig rot war
      (unter Windows oft, mit erzwungener GC immer). Route, ZIP-Stream,
      Slot-Verwaltung, Audit und alle übrigen Fälle bleiben unverändert.
      Keine fachliche Freigabe.
    tests:
      - apps/web/src/app/api/staff/documents/__tests__/bulk-download-stream.test.ts
    reviewer: Claude (automatisierter technischer Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20261218-521
    date: '2026-12-18'
    paths:
      - apps/web/src/app/gwg-onboarding/actions.ts
      - apps/web/src/app/gwg-onboarding/__tests__/bound-draft-submit.test.ts
      - apps/web/src/app/payroll/employee/page.tsx
      - apps/web/src/app/staff/(protected)/admin/gwg-retention/page.tsx
      - apps/web/src/app/staff/(protected)/admin/privacy/config-form.tsx
      - apps/web/src/app/staff/(protected)/admin/quantenlos/actions.ts
      - apps/web/src/app/staff/(protected)/calendar/page.tsx
      - apps/web/src/app/staff/(protected)/clients/[id]/bwa/plans/page.tsx
      - apps/web/src/app/staff/(protected)/clients/[id]/elster/actions.ts
      - apps/web/src/app/staff/(protected)/clients/[id]/gwg/start-check-cycle-form.tsx
      - apps/web/src/app/staff/(protected)/clients/[id]/subsumtion/_guards.ts
      - apps/web/src/app/staff/(protected)/clients/[id]/subsumtion/actions.ts
      - apps/web/src/app/staff/(protected)/clients/[id]/tcms/ereignisse/triage.tsx
      - apps/web/src/app/staff/(protected)/mailbox/page.tsx
      - apps/web/src/app/staff/(protected)/tax-deadlines/page.tsx
      - apps/web/src/components/tcms/durchfuehrung/nachweis-liste.tsx
      - apps/web/src/components/tcms/ereignisse/anlage-texte.ts
      - apps/web/src/server/bwa/__tests__/liquidity.test.ts
      - apps/web/src/server/bwa/liquidity.ts
      - apps/web/src/server/fibu/__tests__/dienst.test.ts
      - apps/web/src/server/fibu/dienst.ts
      - apps/web/src/server/fibu/elster.ts
      - apps/web/src/server/fibu/zustand.ts
      - apps/web/src/server/gwg-onboarding/submission-transaction.ts
      - apps/web/src/server/invoicing/__tests__/archive-failure.test.ts
      - apps/web/src/server/invoicing/__tests__/create-draft.test.ts
      - apps/web/src/server/invoicing/archive-failure.ts
      - apps/web/src/server/payroll/capability.ts
      - apps/web/src/server/tcms/durchfuehrung/nachweis-download.ts
      - apps/web/src/server/tcms/zustand.ts
      - apps/worker/src/jobs/mail-outbox.ts
      - apps/worker/src/jobs/tax-deadline-notification.ts
      - apps/worker/src/jobs/tcms-nachrichten.ts
      - apps/worker/src/maintenance-backlog.ts
    rule_ids:
      - ABSENCE-CALENDAR-001
      - ACCESS-CLIENT-MODE-001
      - ACCESS-SEARCH-SCOPE-001
      - AUDIT-ARCHIVE-001
      - AUDIT-HASH-CHAIN-001
      - BWA-IMPORT-MAPPING-001
      - BWA-PROJECTION-001
      - DOC-UPLOAD-JOURNAL-001
      - DOC-VERSION-IMMUTABILITY-001
      - DSGVO-CONSENT-SNAPSHOT-001
      - DSGVO-OPERATIONAL-RETENTION-001
      - ELSTER-PRIVACY-NOTICE-001
      - FIBU-DIENST-001
      - FIBU-ELSTER-USTVA-001
      - GWG-OCR-ASSIST-001
      - GWG-PERSON-LINKS-001
      - GWG-RETENTION-DESTRUCTION-001
      - GWG-SELF-ONBOARDING-001
      - INV-NUMBER-ALLOCATION-001
      - MAIL-INBOX-001
      - MAIL-OUTBOX-001
      - PAYROLL-INTAKE-001
      - REMINDER-TICKET-001
      - RISK-AI-SUGGESTION-001
      - RISK-ARCHIVE-SNAPSHOT-001
      - TAX-DEADLINE-AUTOREQUEST-001
      - TAX-MASTER-DATA-001
      - TCMS-AKTEUR-001
      - TCMS-DIENST-001
      - TCMS-NACHWEIS-001
      - TCMS-SAMPLE-PROOF-001
      - TENANT-DISPLAY-NAME-001
    reason: >-
      E21 (TENANT-DISPLAY-NAME-001, zweiter Schritt): In diesen Dateien entfällt
      nur das Gattungswort „Kanzlei“ in Texten, die allein die eigene Instanz
      eingrenzen („ist für diese Kanzlei nicht aktiv“ → „ist nicht aktiv“), die
      Mitarbeitende ansprechen („Ihre Kanzleiadministration“ → „Ihre
      Administration“) oder die gespeichert und protokolliert werden
      (SMTP-Hinweise, Wartungsrückstand, Zustellgrund); der Arbeitnehmer-
      Fragebogen nennt „die Lohnbearbeitung“. Kein Name wird eingesetzt, keine
      Bedingung, Prüfung, Berechtigung, Frist, Speicherung oder Zuordnung ändert
      sich; feste, wörtlich zugeordnete Texte (Konflikt- und Verwerfungsgründe)
      bleiben unverändert. Die Tests prüfen die neuen Texte. Keine fachliche
      Freigabe.
    tests:
      - apps/web/src/server/tcms/__tests__/zustand.test.ts
      - apps/web/src/server/tcms/__tests__/dienst.test.ts
      - apps/web/src/server/fibu/__tests__/dienst.test.ts
      - apps/web/src/server/bwa/__tests__/liquidity.test.ts
      - apps/web/src/server/invoicing/__tests__/archive-failure.test.ts
      - apps/web/src/server/invoicing/__tests__/create-draft.test.ts
      - apps/web/src/server/payroll/__tests__/action-result.test.ts
      - apps/web/src/app/gwg-onboarding/__tests__/bound-draft-submit.test.ts
      - apps/worker/src/jobs/__tests__/mail-outbox.test.ts
      - apps/worker/src/jobs/__tests__/tax-deadline-notification.test.ts
      - apps/worker/src/__tests__/maintenance-backlog.test.ts
    reviewer: Claude (automatisierter technischer Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20261217-610
    date: '2026-12-17'
    paths:
      - .forgejo/workflows/ci.yml
      - apps/web/next.config.mjs
      - scripts/fibu/vertragstest.sh
    rule_ids:
      - FIBU-DIENST-001
      - FIBU-ELSTER-USTVA-001
      - ELSTER-PRIVACY-NOTICE-001
      - MAIL-INBOX-001
    reason: >-
      Build und Prüfumgebung der fibu-Oberflächen (F6, ADR 0016) ohne
      fachliche Aussage: Der Job e2e-paranoid holt die fibu-Quelle des
      vendorten Commits (scripts/fibu/quelle-holen.sh, wie der Job
      fibu-vertrag), startet fibu-db, Migrationsläufer, fibu-api und
      fibu-worker daraus mit Wegwerf-Geheimnissen, startet unter der
      Bridge-Adresse eine synthetische eric-bridge (nur lokale Prüfung, kein
      ERiC, nichts geht an ELSTER), verlängert das Zeitlimit und sammelt bei
      Fehlern Protokolle; der Job fibu-vertrag nutzt dasselbe Skript statt
      des eingebetteten Klonens. scripts/fibu/vertragstest.sh lagert Bauen,
      Geheimnisse und Aufräumen unverändert in scripts/fibu/dienst-lib.sh
      aus, die auch der E2E-Lauf nutzt. next.config.mjs nimmt das vendorte
      Paket @taxone/ui in transpilePackages auf. Was die Konsole ausliefert,
      wann sie fibu oder die Bridge ruft und welche Texte sie zeigt, ändert
      sich dadurch nicht; das beschreiben FIBU-DIENST-001,
      FIBU-ELSTER-USTVA-001 und ELSTER-PRIVACY-NOTICE-001 (dort auch die
      neuen E2E-Specs). vertragstest.sh führt unverändert
      vertrag-dienst.test.ts gegen den echten Dienst aus (9/9 laut Prüfbericht
      F6). Keine fachliche Freigabe.
    tests:
      - apps/web/src/__tests__/next-workspace-transpilation.test.ts
      - scripts/tests/check-paranoid-e2e.test.mjs
      - scripts/tests/check-fibu-contract-vendor.test.mjs
      - packages/fibu-client/src/__tests__/vertrag-dienst.test.ts
    reviewer: Claude (automatisierter technischer Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20261217-130
    date: '2026-12-17'
    paths:
      - scripts/release/tests/verify-fibu-pins.test.sh
      - scripts/release/verify-fibu-pins.sh
    rule_ids:
      - FIBU-DIENST-001
    reason: >-
      Betrieb der fibu-Anbindung (F5, ADR 0016) ohne fachliche Aussage: Das
      Release-Gate fuer die fibu-Images aendert nur Kommentar und Meldungstext
      (kein fibu-Release ohne fibu-api-Pin, weil noch kein fibu-Tag existiert,
      statt des frueheren Verweises auf F3b); Pruefreihenfolge, Ergebnis und
      Registry-Zugriffe bleiben gleich. Der Test prueft die neue Meldung und
      zusaetzlich, dass die ausgelieferte, leere infra/compose/fibu-release.env
      einen Release der Konsole ohne Registry-Zugriff bestehen laesst. Wann die
      kanzleikonsole den Dienst ruft, regelt FIBU-DIENST-001 ueber
      Modulschalter und FIBU_DEPLOYMENT; daran aendert sich nichts. Die
      Shell-Tests (scripts/release/tests/verify-fibu-pins.test.sh,
      scripts/tests/ops-fibu.test.sh) sind hier nicht als tests eintragbar,
      das Feld nimmt nur JS/TS-Tests. Keine fachliche Freigabe.
    tests:
      - scripts/tests/fibu-compose.test.mjs
    reviewer: Claude (automatisierter technischer Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20261216-120
    date: '2026-12-16'
    paths:
      - .forgejo/workflows/release.yml
      - apps/web/next.config.mjs
      - scripts/ci/scan-service-images.mjs
      - scripts/release/tests/verify-fibu-pins.test.sh
      - scripts/release/verify-fibu-pins.sh
    rule_ids:
      - FIBU-DIENST-001
    reason: >-
      Betrieb und Build der fibu-Anbindung (F5, ADR 0016) ohne fachliche
      Aussage: Der Release prüft die Pins des Dienstes fibu aus
      infra/compose/fibu-release.env gegen die Registry (alle Pins oder
      keiner; ohne Image der API bricht er ab), der Image-Scan kennt die
      fibu-Images, und Next.js transpiliert die beiden neuen Workspace-Pakete
      @taxtronik/fibu-client und @taxtronik/fibu-contract. Wann die
      kanzleikonsole den Dienst ruft, regelt FIBU-DIENST-001 über
      Modulschalter und FIBU_DEPLOYMENT; daran ändert sich hier nichts.
      Keine fachliche Freigabe.
    tests:
      - scripts/tests/fibu-compose.test.mjs
      - scripts/tests/service-image-security.test.mjs
    reviewer: Claude (automatisierter technischer Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20261216-111
    date: '2026-12-16'
    paths:
      - apps/web/src/app/staff/(protected)/clients/[id]/gwg/__tests__/actions.test.ts
      - apps/web/src/app/staff/(protected)/tax-deadlines/__tests__/page-render.test.tsx
      - apps/web/src/lib/gwg/identity-suggestions.ts
      - apps/web/src/server/documents/__tests__/pdf-fonts.test.ts
      - apps/web/src/server/dsgvo/__tests__/export-package.test.ts
      - apps/web/src/server/risk/__tests__/extract-text.test.ts
      - apps/web/src/server/risk/anonymize.ts
      - apps/web/src/server/risk/export/__tests__/to-pdf.test.ts
      - apps/web/src/server/settings/branding.ts
      - apps/web/src/server/settings/legal.ts
      - apps/worker/src/jobs/gwg-expiry-check.ts
      - packages/mail/src/dispatch.ts
      - packages/storage/src/__tests__/filename-header.test.ts
      - packages/storage/src/__tests__/s3-xml-compat.test.ts
      - packages/tax/src/screening/prepared.test.ts
      - packages/tax/src/screening/screening.test.ts
    rule_ids:
      - CLIENT-ASSISTANCE-001
      - MANDATE-STRUCTURE-001
      - RISK-EXTERNAL-ANONYMIZATION-001
      - AUDIT-HASH-CHAIN-001
      - GWG-IDENTIFICATION-EVIDENCE-001
      - GWG-OCR-ASSIST-001
      - GWG-SCREENING-001
      - ACCESS-SEARCH-SCOPE-001
      - DSGVO-CONTACT-EXPORT-001
      - MAIL-OUTBOX-001
      - DOC-OBJECT-LOCK-001
    reason: >-
      Demodaten nur mit Platzhalternamen (AGENTS.md): Realistische Namen in
      Testdaten und Kommentarbeispielen sind durch erkennbare Platzhalter
      ersetzt, auch blanke Nachnamen und Umschriften („Mueller GmbH“). Die
      Tests prüfen dieselben Zeichenklassen wie bisher: Schrift- und
      PDF-Tests Umlaut und ß, türkisches İ, Ş und ı, polnisches Ł,
      vietnamesisches ễ und CJK über Noto Sans SC („Jörg Mustermaß“,
      „Örnek Yapı GmbH“, „张三“); Suche, Dateinamen und S3-Schlüssel das ü
      („Musterbürger“); das Sanktionslisten-Screening die Faltung von é und
      ü („José Mustermühle“ gegen „Jose Mustermuhle“) und der
      Äquivalenztest dieselben Zeichenklassen in seinen Namenslisten. In
      identity-suggestions.ts, anonymize.ts, legal.ts, branding.ts,
      gwg-expiry-check.ts und dispatch.ts ändert sich nur ein
      Kommentarbeispiel. Kein Produktverhalten, keine Regelaussage und keine
      Prüfung entfällt. Keine fachliche Freigabe.
    tests:
      - apps/web/src/server/documents/__tests__/pdf-fonts.test.ts
      - apps/web/src/server/risk/export/__tests__/to-pdf.test.ts
      - apps/web/src/server/risk/__tests__/anonymize.test.ts
      - apps/web/src/server/risk/__tests__/extract-text.test.ts
      - apps/web/src/app/staff/(protected)/clients/[id]/gwg/__tests__/actions.test.ts
      - apps/web/src/app/staff/(protected)/tax-deadlines/__tests__/page-render.test.tsx
      - apps/web/src/server/dsgvo/__tests__/export-package.test.ts
      - packages/storage/src/__tests__/filename-header.test.ts
      - packages/storage/src/__tests__/s3-xml-compat.test.ts
      - packages/tax/src/screening/prepared.test.ts
      - packages/tax/src/screening/screening.test.ts
      - scripts/tests/check-demo-namen.test.mjs
    reviewer: Claude (automatisierter technischer Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20261216-110
    date: '2026-12-16'
    paths:
      - apps/web/next.config.mjs
    rule_ids:
      - MAIL-INBOX-001
      - INV-ARCHIVE-EINVOICE-001
    reason: >-
      transpilePackages nennt zusätzlich @taxone/core, die vendorte Kopie
      des taxone-Fachkerns, aus der XRechnung und ZUGFeRD der
      In-App-Rechnungen seit diesem Stand kommen (INV-ARCHIVE-EINVOICE-001).
      Der Produktionsbuild transpiliert das Workspace-Paket wie die übrigen.
      Für MAIL-INBOX-001 ändern sich weder serverExternalPackages noch
      Header oder Mail-Abhängigkeiten. Keine fachliche Freigabe.
    tests:
      - apps/web/src/server/invoicing/__tests__/xrechnung.test.ts
      - apps/web/src/server/invoicing/__tests__/zugferd.test.ts
      - scripts/tests/check-taxone-vendor.test.mjs
    reviewer: Claude (automatisierter technischer Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20261209-003
    date: '2026-12-09'
    paths:
      - scripts/check-pnpm-supply-chain.sh
    rule_ids:
      - ACCESS-TENANT-RLS-001
    reason: >-
      Die Soll-Liste der Release-Age-Ausnahmen ist leer: Fünf Ausnahmen
      betrafen keine Version im Lockfile mehr, cross-spawn 7.1.2 hat die
      Mindestreife erreicht. Der Guard weist zusätzlich Flow-Listen in
      minimumReleaseAgeExclude und trustPolicyExclude zurück, weil seine
      Soll-Listen nur Blocklisten lesen. Die Regel nennt keine Ausnahmen;
      Versionspin, Prüfung der Trust-Ausnahmen, RLS-Bezüge und
      Dossier-Angaben bleiben unverändert. Keine fachliche Freigabe.
    tests:
      - scripts/release/tests/check-release-gates.test.mjs
    reviewer: Claude (automatisierter technischer Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20261209-002
    date: '2026-12-09'
    paths:
      - scripts/ci/setup-trivy.sh
    rule_ids:
      - ASSURANCE-RELEASE-EVIDENCE-001
    reason: >-
      Übernahme des Scanner-Teils von Renovate-PR 12: Der Image-Scanner wechselt
      von Trivy 0.76.2 auf den Versions-Tag 0.77.0 mit Digest. Die
      Cosign-Signatur des Digests stammt aus dem Release-Workflow des Tags
      v0.77.0. Die Zählwerte je Image entsprechen dem CI-Lauf mit 0.76.2 bis
      auf einen HIGH-Befund im n8n-Runner, der aus dem neueren Datenbankstand
      stammt: Auf derselben Datenbank melden beide Versionen für den Runner
      dieselben Befunde. Bereitstellung, Scan-Aufrufe,
      Gate-Semantik (CRITICAL mit Fix sperrt), Einzelbewertungen und
      Dossier-Angaben bleiben unverändert. Keine fachliche Freigabe.
    tests:
      - scripts/release/tests/check-release-gates.test.mjs
      - scripts/tests/service-image-security.test.mjs
      - scripts/tests/postgres-gosu-assessment.test.mjs
    reviewer: Claude (automatisierter technischer Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20261209-001
    date: '2026-12-09'
    paths:
      - packages/mail/src/imap.ts
    rule_ids:
      - MAIL-INBOX-001
    reason: >-
      Update von imapflow 1.7.8 auf 2.12.2. Die Typen von imapflow 2 weisen
      aus, dass download() ohne Inhalt zurückkehrt, wenn die Nachricht fehlt
      oder kein Postfach gewählt ist. boundedMessage wirft dann ausdrücklich
      denselben Fehler wie bei leerem Inhalt; der Abruf bleibt ein
      wiederholbarer Transportfehler und hält den UID-Cursor, wie es
      MAIL-INBOX-001 verlangt und wie es unter 1.x über einen TypeError
      bereits geschah. Größenlimit, Sperrlogik, Deduplizierung und Ablage
      bleiben unverändert. Keine fachliche Freigabe.
    tests:
      - packages/mail/src/__tests__/imap.test.ts
    reviewer: Claude (automatisierter technischer Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20261202-016
    date: '2026-12-02'
    paths:
      - .forgejo/workflows/ci.yml
      - .forgejo/workflows/release.yml
      - .forgejo/workflows/security.yml
    rule_ids:
      - ASSURANCE-RELEASE-EVIDENCE-001
      - AUDIT-RFC3161-ANCHOR-001
      - AUDIT-VERIFY-ALERT-001
      - BACKUP-DRILL-INTEGRITY-001
      - TCMS-SAMPLE-PROOF-001
    reason: >-
      Übernahme der Renovate-PRs 10 und 14: Die Workflows pinnen
      actions/checkout 4.4.0, pnpm/action-setup 4.4.0 und
      actions/upload-artifact 3.2.2 per Commit-SHA (geprüft gegen die
      Upstream-Tags), der ClamAV-Dienst im E2E-Job den Hersteller-Rebuild
      clamav/clamav:1.5.5@sha256:cc5dfc09…. Jobs, Schritte, Bedingungen,
      Testaufrufe, Artefaktnamen und Gate-Semantik bleiben unverändert. Keine
      fachliche Freigabe.
    tests:
      - scripts/release/tests/check-release-gates.test.mjs
      - scripts/tests/service-image-security.test.mjs
      - scripts/tests/check-paranoid-e2e.test.mjs
      - scripts/tests/ci-caches.test.mjs
    reviewer: Claude (automatisierter technischer Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20261202-015
    date: '2026-12-02'
    paths:
      - .forgejo/workflows/security.yml
      - scripts/release/check-release-gates.mjs
      - scripts/release/tests/check-release-gates.test.mjs
      - scripts/check-pnpm-supply-chain.sh
    rule_ids:
      - ASSURANCE-RELEASE-EVIDENCE-001
      - DOC-OBJECT-LOCK-001
      - ACCESS-TENANT-RLS-001
    reason: >-
      Der Dependency-Audit im Security-Workflow sperrt jetzt
      Produktionsabhängigkeiten ab moderate und den gesamten Graphen ab high
      statt nur Produktion ab high; der Vollbericht aller Schweregrade bleibt.
      Die Release-Gate-Prüfung verlangt beide sperrenden Aufrufe, der
      Supply-Chain-Guard weist Audit-Ausnahmen (auditConfig) ohne Soll-Liste
      zurück. Die Regeln legen keine Audit-Schwelle fest; Object-Lock-Prüfung,
      RLS-Bezüge und Dossier-Angaben bleiben unverändert. Keine fachliche
      Freigabe.
    tests:
      - scripts/release/tests/check-release-gates.test.mjs
    reviewer: Claude (automatisierter technischer Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20261202-014
    date: '2026-12-02'
    paths:
      - packages/tax/package.json
    rule_ids:
      - GWG-SCREENING-001
    reason: >-
      Sicherheitsupdate der Laufzeitabhängigkeit fast-xml-parser von 5.12.0 auf
      5.12.1 (GHSA-7cfw-w2rf-f3jc: quadratische Laufzeit im Attribut-Scanner
      von XMLValidator). source.ts validiert die EU-Sanktionsliste damit vor
      dem Parsen. Parser-Optionen, Ablehnungsregeln, Abgleichslogik und
      Hinweise bleiben unverändert; die Paket-Tests laufen unverändert. Keine
      fachliche Freigabe.
    tests:
      - packages/tax/src/screening/screening.test.ts
    reviewer: Claude (automatisierter technischer Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20261202-013
    date: '2026-12-02'
    paths:
      - scripts/ci/setup-trivy.sh
    rule_ids:
      - ASSURANCE-RELEASE-EVIDENCE-001
    reason: >-
      Der Image-Scanner wechselt von Trivy 0.71.0 (Tag latest mit Digest) auf
      den Versions-Tag 0.76.2 mit Digest. Die Cosign-Signatur des Digests
      stammt aus dem Release-Workflow des Tags v0.76.2. Bereitstellung,
      Scan-Aufrufe, Gate-Semantik (CRITICAL mit Fix sperrt), Einzelbewertungen
      und Dossier-Angaben bleiben unverändert. Keine fachliche Freigabe.
    tests:
      - scripts/release/tests/check-release-gates.test.mjs
      - scripts/tests/service-image-security.test.mjs
    reviewer: Claude (automatisierter technischer Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20261202-012
    date: '2026-12-02'
    paths:
      - apps/web/src/server/audit/labels.ts
      - packages/config/src/job-queues.ts
    rule_ids:
      - DSGVO-CONTACT-EXPORT-001
      - RISK-AI-SUGGESTION-001
      - TCMS-NACHWEIS-001
      - TCMS-SAMPLE-PROOF-001
      - GWG-RETENTION-DESTRUCTION-001
      - MAIL-OUTBOX-001
    reason: >-
      Die n8n-Anbindung erhält einen regelmäßigen Verbindungstest (neue Queue
      n8n-connection-probe, alle 15 Minuten) und ein Audit-Label für den
      Abgleich des n8n-Signatur-Credentials. Queues, Zeitpläne, Wiederholungen
      und Audit-Beschriftungen der genannten Regeln bleiben unverändert. Keine
      fachliche Freigabe.
    tests:
      - packages/config/src/__tests__/job-queues.test.ts
      - apps/worker/src/__tests__/scheduler.test.ts
      - apps/worker/src/__tests__/worker-registry.test.ts
      - apps/web/src/server/n8n-settings/__tests__/connection-signing-sync.test.ts
    reviewer: Claude (automatisierter technischer Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20261202-011
    date: '2026-12-02'
    paths:
      - scripts/release/smoke-release-images.sh
    rule_ids:
      - ASSURANCE-RELEASE-EVIDENCE-001
    reason: >-
      n8n führt Code-Nodes jetzt im getrennten Dienst n8n-runner aus. Der
      Release-Image-Smoke setzt dafür einen synthetischen Wert für
      N8N_RUNNERS_AUTH_TOKEN und lädt das digest-gepinnte Runner-Image vor dem
      Start mit `--pull never`. Prüfumfang, Freigabekriterien, Scan-Bewertung
      und Dossier-Angaben bleiben unverändert. Keine fachliche Freigabe.
    tests:
      - scripts/release/tests/check-release-gates.test.mjs
      - scripts/tests/n8n-runner-compose.test.mjs
    reviewer: Claude (automatisierter technischer Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20261201-002
    date: '2026-12-01'
    paths:
      - packages/storage/src/service.ts
      - packages/storage/src/__tests__/filename-header.test.ts
      - apps/web/src/server/documents/__tests__/delivery-header-chars.test.ts
    rule_ids:
      - DOC-VERSION-IMMUTABILITY-001
    reason: >-
      Der Dateinamen-Sanitizer für Content-Disposition entfernt zusätzlich das
      DEL-Zeichen (U+007F). Node lehnte den Header sonst ab, Download und
      Vorschau des Dokuments scheiterten. Gespeicherte Objekte, Versionen,
      Titel, Schutzklassen und Aufbewahrung bleiben unverändert. Keine
      fachliche Freigabe.
    tests:
      - packages/storage/src/__tests__/filename-header.test.ts
      - apps/web/src/server/documents/__tests__/delivery-header-chars.test.ts
    reviewer: Claude (automatisierter technischer Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20261201-001
    date: '2026-12-01'
    paths:
      - scripts/check-pnpm-supply-chain.sh
    rule_ids:
      - ACCESS-TENANT-RLS-001
    reason: >-
      Die Soll-Liste der Release-Age-Ausnahmen im Supply-Chain-Guard erhält den
      versionsgebundenen Eintrag cross-spawn@7.1.2 (Sicherheitsstand für
      GHSA-ghv9-86vm-4v8m, jünger als die siebentägige Mindestwartezeit). Die
      WebAuthn-, Ketten- und CRL-Prüfungen des Guards sowie Zugriffsschutz und RLS
      bleiben unverändert. Keine fachliche Freigabe.
    tests:
      - packages/crypto/src/__tests__/certificate-path.test.ts
    reviewer: Claude (automatisierter technischer Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20261121-002
    date: '2026-11-21'
    paths:
      - apps/web/next.config.mjs
    rule_ids:
      - MAIL-INBOX-001
    reason: >-
      Die gemeinsame Next-Konfiguration begrenzt die Parallelität der
      Seitengenerierung beim Build. Die externe Einbindung der
      Anhangsparser, das Standalone-Paket und die Prüfung eingehender
      Anhänge verwenden weiter ihre bestehenden Einstellungen.
    tests:
      - apps/web/src/__tests__/next-build-typecheck.test.ts
      - apps/web/src/__tests__/next-workspace-transpilation.test.ts
      - packages/mail/src/__tests__/attachments.test.ts
    reviewer: Codex (technischer Konfigurationsabgleich)
  - id: FK-EXC-20261121-001
    date: '2026-11-21'
    paths:
      - apps/web/src/app/portal/(protected)/inbox/[id]/page.tsx
      - apps/web/src/app/portal/(protected)/inbox/page.tsx
      - apps/web/src/app/staff/(protected)/admin/audit/[id]/page.tsx
      - apps/web/src/app/staff/(protected)/clients/[id]/notices/page.tsx
      - apps/web/src/app/staff/(protected)/clients/[id]/notices/filings/filings-section.tsx
      - apps/web/src/app/staff/(protected)/clients/[id]/subsumtion/page.tsx
      - apps/web/src/app/staff/(protected)/clients/[id]/subsumtion/subsumtion-workspace.tsx
      - apps/web/src/app/staff/(protected)/dashboard/page.tsx
      - apps/web/src/app/staff/(protected)/inbox/page.tsx
      - apps/web/src/app/staff/(protected)/mandate-expansion/dependencies/page.tsx
      - apps/web/src/app/staff/(protected)/poa/[id]/page.tsx
      - apps/web/src/app/staff/(protected)/poa/[id]/revoke-poa-form.tsx
    rule_ids:
      - ACCESS-CLIENT-MODE-001
      - AUDIT-HASH-CHAIN-001
      - PORTAL-INBOX-SUBMISSION-001
      - RISK-ARCHIVE-SNAPSHOT-001
      - WORKFLOW-DEPENDENCY-001
    reason: >-
      Das äußere Layout bezeichnet den Hauptinhalt der Post und der Abhängigkeitsansicht.
      Die inneren Container gruppieren die Seiteninhalte. Kopfaktionen und Hashwerte
      umbrechen auf schmalen Bildschirmen. Am Dashboard wurde der Seitenabstand angepasst.
      In den Steuerunterlagen, bei Workflow-Schritten und beim Vollmachtswiderruf
      passen sich Formulare, Tabellen und Aktionsgruppen an die verfügbare Breite an.
      Diese Änderungen betreffen ausschließlich Markup und CSS. Die Seiten benutzen
      dieselben Datenabfragen, Zugriffsprüfungen, Aktionen und Hashberechnungen.
    tests:
      - apps/e2e/tests/13-accessible-display.spec.ts
      - apps/web/src/app/staff/(protected)/admin/audit/__tests__/entry-actor.test.tsx
      - apps/web/src/app/__tests__/protected-layouts.test.tsx
      - apps/web/src/app/staff/(protected)/clients/[id]/subsumtion/__tests__/workspace-views.test.tsx
      - apps/web/src/app/staff/(protected)/clients/[id]/workflows/__tests__/workflow-section.test.tsx
      - apps/web/src/app/staff/(protected)/__tests__/destructive-action-confirmations.test.tsx
    reviewer: Codex (technische UI-Prüfung ohne fachliche Freigabe)
  - id: FK-EXC-20261120-007
    date: '2026-11-20'
    paths:
      - packages/tax/src/screening/prepared.test.ts
    rule_ids:
      - GWG-SCREENING-001
    reason: >-
      Nur das Zeitlimit des Äquivalenztests der vorbereiteten EU-Liste steigt
      von 30 auf 120 s. In CI-Lauf 1276 lief derselbe unveränderte Test
      parallel zu Image-Builds, E2E- und DB-Jobs auf demselben Runner 33 s
      statt isoliert rund 3 s und riss das Limit. Fixture, Referenzabgleich,
      Prüfaussagen und der Screening-Code bleiben unverändert. Keine fachliche
      Freigabe.
    tests:
      - packages/tax/src/screening/prepared.test.ts
      - packages/tax/src/screening/screening.test.ts
    reviewer: Claude (automatisierter technischer Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20261120-006
    date: '2026-11-20'
    paths:
      - packages/gwg/package.json
    rule_ids:
      - GWG-RETENTION-DESTRUCTION-001
      - DSGVO-MANDATE-ANONYMIZATION-001
    reason: >-
      Das GwG-Paket verwendet denselben reinen Kalenderhelfer wie die
      Aufbewahrungs- und Anonymisierungsprüfung. Sein Manifest deklariert
      dazu den internen Workspace-Link auf config. Es werden weder neue
      Fremdpakete noch Installations-Hooks eingeführt.
    tests:
      - packages/gwg/src/__tests__/retention.test.ts
      - apps/web/src/server/dsgvo/__tests__/client-retention.test.ts
    reviewer: Codex (technischer Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20261120-005
    date: '2026-11-20'
    paths:
      - apps/web/src/app/staff/(protected)/tax-deadlines/page.tsx
      - apps/web/src/app/staff/(protected)/tax-deadlines/__tests__/page-render.test.tsx
    rule_ids:
      - TAX-DEADLINE-AUTOREQUEST-001
      - ACCESS-SEARCH-SCOPE-001
    reason: >-
      Die Monatsansicht bestimmt die Suchgrenzen aus einem gültigen
      Kalendermonat. Der Heute-Link verwendet den aktuellen Berliner Monat.
      Die Änderung betrifft die Datumsauswahl im Kalender. Sie löst keine
      Anforderung aus und verändert keine Zuständigkeit oder Zugriffsprüfung.
    tests:
      - apps/web/src/app/staff/(protected)/tax-deadlines/__tests__/page-render.test.tsx
      - apps/web/src/app/staff/(protected)/calendar/__tests__/page-render.test.tsx
    reviewer: Codex (technischer Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20261120-004
    date: '2026-11-20'
    paths:
      - apps/web/src/server/ical/feed.ts
    rule_ids:
      - ACCESS-TENANT-RLS-001
    reason: >-
      Der Kalenderexport kodiert Zeilenumbrüche und Steuerzeichen im iCalendar-
      TEXT-Feld gemäß RFC 5545. Diese Ausgabekodierung betrifft nur bereits
      ausgewählte Termine. Tokenprüfung, Kontaktzugriff und mandantenbezogene
      Datenbankabfrage werden durch sie nicht verändert.
    tests:
      - apps/web/src/server/ical/__tests__/fold-line.test.ts
      - apps/web/src/server/ical/__tests__/feed.test.ts
    reviewer: Codex (technischer Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20261120-003
    date: '2026-11-20'
    paths:
      - packages/storage/src/clamav-ping.ts
      - packages/storage/src/__tests__/clamav-ping.test.ts
    rule_ids:
      - DOC-UPLOAD-JOURNAL-001
    reason: >-
      App und Betriebsalarm prüfen die Erreichbarkeit von clamd mit zPING und
      erwarten ein vollständiges PONG innerhalb des Zeitlimits. Die Probe
      überträgt keine Dokumente und schreibt keine Scan- oder Freigabestatus.
      Die Uploadpipeline prüft Dokumentinhalte weiterhin beim eigentlichen Scan.
    tests:
      - packages/storage/src/__tests__/clamav-ping.test.ts
    reviewer: Codex (technischer Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20261120-001
    date: '2026-11-20'
    paths:
      - .forgejo/workflows/ci.yml
      - scripts/release/check-release-gates.mjs
      - scripts/release/tests/check-release-gates.test.mjs
      - packages/evidence/src/__tests__/evidence-db-ci.test.ts
    rule_ids:
      - ASSURANCE-RELEASE-EVIDENCE-001
      - AUDIT-RFC3161-ANCHOR-001
      - AUDIT-VERIFY-ALERT-001
      - TCMS-SAMPLE-PROOF-001
    reason: >-
      Parallelisierung der CI ohne Änderung der geprüften Inhalte. Alle Jobs von
      ci.yml starten ohne needs; der bisherige Job quality ist in quality
      (Format, Dokumentationslinks, Fachkatalog, Guards), lint, typecheck,
      unit-tests und ops aufgeteilt, mit denselben Befehlen wie vorher. Der
      Release ruft weiterhin den gesamten Workflow als Pflicht-Gate auf;
      check-release-gates.mjs verlangt die neuen Jobs und verbietet needs, damit
      kein Job wegen eines anderen übersprungen wird und als Nachweis fehlt. Der
      E2E-Produktionsbuild prüft die Typen wieder selbst, weil er nicht mehr nach
      dem Typecheck läuft (ersetzt B-07). Die Prüfung, dass EVIDENCE_DB_TEST nur
      im db-Job gesetzt ist, deckt jetzt alle übrigen Jobs ab statt nur quality.
      Die DB-Schritte für Kettenprüfung und Rolling-Anchor (db-Job) sowie der
      Cutoff-Test im Job upgrade-path bleiben unverändert. Keine fachliche
      Freigabe.
    tests:
      - scripts/release/tests/check-release-gates.test.mjs
      - packages/evidence/src/__tests__/evidence-db-ci.test.ts
      - scripts/tests/ci-caches.test.mjs
      - apps/web/src/__tests__/next-build-typecheck.test.ts
    reviewer: Claude (automatisierter technischer Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20261120-002
    date: '2026-11-20'
    paths:
      - packages/gwg/vitest.config.ts
      - packages/tax/vitest.config.ts
    rule_ids:
      - GWG-RETENTION-DESTRUCTION-001
      - GWG-REVERIFICATION-VALIDITY-001
      - GWG-RISK-REVIEW-001
      - GWG-SCREENING-001
      - STBVV-CALCULATION-001
      - TAX-DEADLINE-AUTOREQUEST-001
      - TAX-DEADLINE-WORKDAY-001
      - TAX-NOTICE-APPEAL-001
      - TAX-NOTICE-DATARETRIEVAL-001
    reason: >-
      Nur das Zeitlimit je Test der Vitest-Konfiguration steigt von der Vorgabe
      5 s auf 20 s, wie bereits in apps/web und packages/config. Seit alle
      CI-Jobs parallel laufen (FK-EXC-20261120-001), teilen sie sich die
      Runner-CPU; einzelne Tests wurden 2- bis 3-mal langsamer und rissen das
      Limit, ohne dass sich ihr Ergebnis änderte. Testauswahl, Prüfaussagen,
      Pool und Fachlogik der Pakete gwg und tax bleiben unverändert; ein
      hängender Test scheitert weiterhin, nach 20 statt 5 s. Keine fachliche
      Freigabe.
    tests:
      - packages/gwg/src/__tests__/retention.test.ts
      - packages/gwg/src/__tests__/check-lifecycle.test.ts
      - packages/tax/src/__tests__/engine.test.ts
      - packages/tax/src/stbvv/calculator.test.ts
    reviewer: Claude (automatisierter technischer Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20261120-040
    date: '2026-11-20'
    paths:
      - apps/web/src/app/gwg-onboarding/person-steps.tsx
      - apps/web/src/app/gwg-onboarding/wizard.tsx
      - 'apps/web/src/app/portal/(protected)/bwa/page.tsx'
      - 'apps/web/src/app/staff/(auth)/login/actions.ts'
      - 'apps/web/src/app/staff/(protected)/calendar/actions.ts'
      - 'apps/web/src/app/staff/(protected)/clients/[id]/bwa/plans/page.tsx'
      - 'apps/web/src/app/staff/(protected)/clients/[id]/gwg/evidence-view-state.ts'
      - 'apps/web/src/app/staff/(protected)/clients/[id]/notices/data-retrieval.ts'
      - 'apps/web/src/app/staff/(protected)/clients/[id]/notices/notice-assessment.ts'
      - 'apps/web/src/app/staff/(protected)/clients/[id]/subsumtion/[analysisId]/page.tsx'
      - 'apps/web/src/app/staff/(protected)/clients/[id]/subsumtion/marking-panel.tsx'
      - 'apps/web/src/app/staff/(protected)/clients/[id]/workflows/actions.ts'
      - 'apps/web/src/app/staff/(protected)/profile/actions.ts'
      - apps/web/src/components/bwa/plan-comparison.tsx
      - apps/web/src/components/bwa/plan-wizard.tsx
      - apps/web/src/components/tcms/bereich-b/laden.tsx
      - apps/web/src/components/tcms/feststellung.tsx
      - apps/web/src/lib/gwg/identity-image.ts
      - apps/web/src/server/auth/portal.ts
      - apps/web/src/server/auth/staff-login.ts
      - apps/web/src/server/documents/pdf-fonts.ts
      - apps/web/src/server/documents/upload-helpers.ts
      - apps/web/src/server/dsgvo/workflow.ts
      - apps/web/src/server/fristen/eintrag.ts
      - apps/web/src/server/gwg-onboarding/submission-validation.ts
      - apps/web/src/server/gwg/reverification.ts
      - apps/web/src/server/invoicing/archive.ts
      - apps/web/src/server/invoicing/create-draft.ts
      - apps/web/src/server/mail/resend.ts
      - apps/web/src/server/risk/los.ts
      - apps/web/src/server/tcms/durchfuehrung/abgleich.ts
      - apps/web/src/server/tcms/durchfuehrung/nachweis-aktion.ts
      - apps/web/src/server/tcms/durchfuehrung/verweis.ts
      - apps/web/src/server/tcms/portal/meldevorgang.ts
      - apps/web/src/server/tcms/route.ts
      - apps/web/src/server/tcms/seite.ts
      - apps/web/src/server/workflows/year-end-overview.ts
      - apps/worker/src/jobs/mail-outbox.ts
      - apps/worker/src/jobs/tcms-nachrichten.ts
      - packages/config/src/job-queues.ts
      - packages/db/src/portal-zugang.ts
      - packages/evidence/src/__tests__/service-anchor.test.ts
      - packages/evidence/src/__tests__/service-seal-trust.test.ts
      - packages/http-utils/src/index.ts
      - packages/mail/src/outbox.ts
      - packages/storage/src/errors.ts
      - packages/tax/src/__tests__/plausibility-engine.test.ts
      - packages/tax/src/legal-assessments.ts
      - scripts/fachkatalog/diff-guard.mjs
    rule_ids:
      - ACCESS-TENANT-RLS-001
      - ASSURANCE-PROFESSIONAL-REVIEW-001
      - AUDIT-HASH-CHAIN-001
      - AUDIT-RFC3161-ANCHOR-001
      - BWA-IMPORT-MAPPING-001
      - BWA-PROJECTION-001
      - CLIENT-ASSISTANCE-001
      - CLIENT-MANDATE-LIFECYCLE-001
      - CLIENT-OFFBOARDING-001
      - DOC-OBJECT-LOCK-001
      - DOC-UPLOAD-JOURNAL-001
      - DOC-VERSION-IMMUTABILITY-001
      - DSGVO-REQUEST-EVIDENCE-001
      - GWG-BENEFICIAL-OWNERS-001
      - GWG-IDENTIFICATION-EVIDENCE-001
      - GWG-OCR-ASSIST-001
      - GWG-PERSON-LINKS-001
      - GWG-RETENTION-DESTRUCTION-001
      - GWG-REVERIFICATION-VALIDITY-001
      - GWG-SELF-ONBOARDING-001
      - INV-ARCHIVE-EINVOICE-001
      - INV-NUMBER-ALLOCATION-001
      - INV-PORTAL-SHARING-001
      - MAIL-OUTBOX-001
      - MANDATE-STRUCTURE-001
      - PAYROLL-INTAKE-001
      - RISK-AI-SUGGESTION-001
      - TAX-CONTROL-STATUS-001
      - TAX-DEADLINE-WORKDAY-001
      - TAX-NOTICE-APPEAL-001
      - TAX-NOTICE-DATARETRIEVAL-001
      - TCMS-AKTEUR-001
      - TCMS-DIENST-001
      - TCMS-NACHWEIS-001
      - TCMS-SAMPLE-PROOF-001
      - WORKFLOW-LIFECYCLE-001
      - YEAR-END-CAMPAIGN-001
    reason: >-
      Reine Formatierung durch das Prettier-Update 3.8.3 → 3.10.1: Typ- und
      String-Unions stehen einzeilig, `for`-Köpfe ohne Leerzeichen vor der
      schließenden Klammer, in der GoBD-Vorlage ist ein Unterstrich im
      Platzhalter maskiert. Logik, Typen, Texte, Tests und Regeln bleiben
      unverändert; Lint, Typecheck und Unit-Tests laufen unverändert grün.
      pnpm-lock.yaml und die vendorten TCMS-Pakete sind von Prettier
      ausgenommen. Keine fachliche Freigabe.
    tests:
      - packages/tax/src/__tests__/plausibility-engine.test.ts
      - packages/evidence/src/__tests__/service-anchor.test.ts
      - apps/web/src/server/tcms/__tests__/meldevorgang-db.test.ts
      - scripts/tests/fachkatalog.test.mjs
    reviewer: Claude (automatisierter technischer Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20261119-001
    date: '2026-11-19'
    paths:
      - scripts/check-pnpm-supply-chain.sh
    rule_ids:
      - ACCESS-TENANT-RLS-001
    reason: >-
      Die Soll-Liste der Release-Age-Ausnahmen im Supply-Chain-Guard verliert den
      versionsgebundenen Eintrag postcss@8.5.23. Mit dem Update des Dev-/Test-
      Werkzeugs Vite auf 8.3.8 (verlangt postcss ^8.5.32) steigt der postcss-Pin
      auf 8.5.32, das bereits außerhalb der siebentägigen Mindestwartezeit liegt;
      die Ausnahme wird nicht mehr gebraucht und ist zusammen damit auch aus
      pnpm-workspace.yaml entfernt. Die WebAuthn-, Ketten- und CRL-Prüfungen des
      Guards, die Build-Script-Sollliste sowie Zugriffsschutz und RLS bleiben
      unverändert. Keine fachliche Freigabe.
    tests:
      - packages/crypto/src/__tests__/certificate-path.test.ts
    reviewer: Claude (automatisierter technischer Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20261119-030
    date: '2026-11-19'
    paths:
      - apps/web/src/server/auth/staff-login.ts
      - apps/web/src/app/staff/(protected)/clients/[id]/subsumtion/actions.ts
      - apps/web/src/app/staff/(protected)/clients/[id]/subsumtion/research-actions.ts
      - apps/web/src/app/staff/(protected)/clients/[id]/subsumtion/__tests__/operator-injection.test.ts
    rule_ids:
      - ACCESS-TENANT-RLS-001
      - RISK-AI-SUGGESTION-001
    reason: >-
      Laufzeitprüfung untypisierter Server-Action-Argumente (SAST-Befund
      NoSQL-/Prisma-Operator-Injection): Der Staff-Passwortschritt reicht
      Kanzlei-Slug und E-Mail nur noch als Strings an die Lookups am
      Owner-Client weiter; Nicht-Strings finden weder Kanzlei noch Konto und
      laufen über denselben einen Dummy-Vergleich mit derselben generischen
      Ablehnung. llmStatusAction und deletePromptTemplateAction prüfen
      clientId, analysisId und id als UUID, bevor Guard, findFirst bzw.
      deleteMany sie sehen. Gültige Eingaben, Kontolookup, genau ein
      bcrypt-Vergleich, Limits, Lockout, Audit, Zugriffsprüfung und
      LLM-Statusabbildung bleiben unverändert. Keine fachliche Freigabe.
    tests:
      - apps/web/src/server/auth/__tests__/staff-login-enumeration.test.ts
      - apps/web/src/app/staff/(protected)/clients/[id]/subsumtion/__tests__/operator-injection.test.ts
    reviewer: Claude (automatisierter technischer Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20261119-020
    date: '2026-11-19'
    paths:
      - apps/web/src/app/poa/sign/page.tsx
      - apps/web/src/app/staff/(protected)/poa/[id]/page.tsx
      - apps/web/src/app/staff/(protected)/clients/[id]/subsumtion/research-results-block.tsx
      - apps/web/src/components/knowledge-context.tsx
      - apps/web/src/app/staff/(protected)/knowledge/context/actions.ts
    rule_ids:
      - POA-SIGNING-SNAPSHOT-001
      - POA-LIFECYCLE-001
      - RISK-AI-SUGGESTION-001
      - KNOWLEDGE-CONTEXT-001
    reason: >-
      Bündelung der HTML-Einfügestellen (SAST-Befund dangerouslySetInnerHTML):
      Vollmachtsumfang auf Unterschrifts- und Staff-Detailseite,
      Rechercheergebnisse und Kanzleileitfäden rendern ihr Markdown über die
      neue Komponente MarkdownContent, die denselben unveränderten Renderer
      renderMarkdown aufruft und dieselbe Ausgabe einfügt. Die
      Unterschriftsseite zeigt weiterhin ausschließlich den Snapshot-Text aus
      loadPoaForSigning. Der Leitfaden-Ladepfad liefert statt vorgerendertem
      HTML den Markdown-Quelltext der weiterhin nur veröffentlichten Artikel;
      gerendert wird er mit demselben Renderer im Client. Zugriffsprüfung,
      Modulgates, Artikelauswahl, Snapshot-Bindung und Statusführung bleiben
      unverändert. Keine fachliche Freigabe.
    tests:
      - apps/web/src/__tests__/html-sinks.test.ts
      - apps/web/src/components/__tests__/markdown-content.test.tsx
      - apps/web/src/lib/__tests__/markdown.test.ts
    reviewer: Claude (automatisierter technischer Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20261119-012
    date: '2026-11-19'
    paths:
      - apps/web/src/server/client-assistance/service.ts
    rule_ids:
      - CLIENT-ASSISTANCE-001
    reason: >-
      Vereinheitlichung des Hashvergleichs beim Word-Reimport (SAST-Befund
      Timing-Vergleich): Der SHA-256-Hex-Hash der gewählten DOCX-Version wird
      statt mit === über timingSafeEqual mit dem gespeicherten
      externalDocumentHash verglichen; ein fehlender Hash gilt weiterhin als
      ungleich. Der Vergleich bleibt ein exakter Stringvergleich, sodass
      unveränderte Word-Inhalte wie bisher abgelehnt und abweichende als neue
      eingereichte Revision mit erneuter Prüfpflicht übernommen werden.
      Keine fachliche Freigabe.
    tests:
      - apps/web/src/server/client-assistance/__tests__/service.test.ts
    reviewer: Claude (automatisierter technischer Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20261119-011
    date: '2026-11-19'
    paths:
      - apps/worker/src/jobs/backup-drill.ts
    rule_ids:
      - BACKUP-DRILL-INTEGRITY-001
    reason: >-
      Härtung des pg_restore-Aufrufs im Restore-Drill (SAST-Befund
      Kommandoinjektion): Der Drill startet das feste Programm pg_restore aus dem
      Worker-Image ohne Shell und liest PG_RESTORE_PATH nicht mehr; keine
      Worker-Konfiguration setzte es. Ein nicht absoluter Pfad der Laufkopie
      wird vor Wegwerf-DB und pg_restore abgelehnt, damit das positionale
      Argument nie als Option gelesen wird. Prüfung der Laufkopie gegen Hash und
      Größe vor pg_restore, Flag-Liste, Drill-Rolle und Ergebnis von
      BACKUP-DRILL-INTEGRITY-001 bleiben unverändert. Keine fachliche Freigabe.
    tests:
      - apps/worker/src/jobs/__tests__/backup-drill-integrity.test.ts
    reviewer: Claude (automatisierter technischer Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20261022-003
    date: '2026-10-22'
    paths:
      - packages/gwg/package.json
      - packages/tax/package.json
    rule_ids:
      - GWG-SCREENING-001
    reason: >-
      Sicherheitsupdate des Testwerkzeugs: In beiden Paketen ändert sich nur die
      Dev-Abhängigkeit vitest von 4.1.11 auf 4.1.12 (GHSA-qxg6-89mg-rqv8,
      GHSA-xp26-3454-mjgp), zusammen mit Next.js 16.4.1, Vite 8.1.6 und ip-address
      10.7.4 im selben Commit. Produktivcode, Laufzeitabhängigkeiten und Fachlogik
      der Pakete bleiben unverändert; die Paket-Tests laufen unverändert. Keine
      fachliche Freigabe.
    tests:
      - packages/gwg/src/__tests__/check-lifecycle.test.ts
      - packages/tax/src/__tests__/engine.test.ts
    reviewer: Claude (automatisierter technischer Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20261022-002
    date: '2026-10-22'
    paths:
      - apps/web/src/server/gwg/__tests__/identity-pdf-pages.test.ts
    rule_ids:
      - GWG-IDENTIFICATION-EVIDENCE-001
    reason: >-
      TCMS Stufe 3 (CI-Lauf 3918): Nur eine Testeingabe ändert sich. Der Fall
      „Speichergrenze überschritten“ setzte das RSS-Budget auf -1; gibt der
      Hauptprozess zwischen Basiswert und Antwort Speicher frei, ist die
      Differenz kleiner als -1 und die Seitenzahl galt als gelesen. Der Test
      nutzt jetzt ein Budget von minus unendlich, das jede Differenz
      überschreitet. Produktivcode, Grenzen der Zählung, Entscheidung,
      Geltungsbereich und Ergebnis von GWG-IDENTIFICATION-EVIDENCE-001 bleiben
      unverändert; ohne die Speicherprüfung des Worker-Threads wird der Test
      rot. Keine fachliche Freigabe.
    tests:
      - apps/web/src/server/gwg/__tests__/identity-pdf-pages.test.ts
    reviewer: Claude (automatisierter technischer Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20261022-001
    date: '2026-10-22'
    paths:
      - .forgejo/workflows/ci.yml
    rule_ids:
      - ASSURANCE-RELEASE-EVIDENCE-001
      - AUDIT-RFC3161-ANCHOR-001
      - AUDIT-VERIFY-ALERT-001
      - TCMS-SAMPLE-PROOF-001
    reason: >-
      TCMS Stufe 3 (Commit 1347309, CI-Lauf 3895): Nur die Paketinstallation
      der CI-Werkzeuge ändert sich. Die Schritte für shellcheck, ssh-keygen
      und Java rufen apt-get über scripts/ci/apt.sh auf, das nur Quellen des
      Ubuntu-Archivs und von PGDG zulässt und update dreimal versucht; Pakete,
      Versionsprüfungen, Jobs, Reihenfolge, Testbefehle und Artefakte der
      Workflow-Datei bleiben gleich. Die Release-, Zeitanker-, Prüflauf- und
      Stichprobenschritte der genannten Regeln sind nicht berührt;
      Entscheidung, Geltungsbereich, Ausnahmen und Ergebnis ändern sich nicht.
      Das Verhalten des Hilfsskripts belegt der Bash-Test
      scripts/tests/ci-apt.test.sh in test:ops. Keine fachliche Freigabe.
    tests:
      - scripts/tests/ci-caches.test.mjs
      - scripts/tests/db-suites-ci.test.mjs
      - scripts/tests/check-paranoid-e2e.test.mjs
    reviewer: Claude (automatisierter technischer Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20261020-001
    date: '2026-10-20'
    paths:
      - apps/web/src/server/fristen/__tests__/bescheid-vorab-db.test.ts
      - apps/web/src/server/gwg/__tests__/services-db.test.ts
      - apps/web/src/server/invoicing/__tests__/invoice-concurrency-db.test.ts
      - apps/web/src/server/poa/__tests__/poa-services-db.test.ts
    rule_ids:
      - TAX-CONTROL-STATUS-001
      - TAX-NOTICE-APPEAL-001
      - GWG-IDENTIFICATION-EVIDENCE-001
      - GWG-BENEFICIAL-OWNERS-001
      - INV-LIFECYCLE-FREEZE-001
      - AUDIT-HASH-CHAIN-001
      - POA-LIFECYCLE-001
      - POA-SIGNING-SNAPSHOT-001
    reason: >-
      TCMS Stufe 3 (kk-tcms-qual, Commit edc4c1d): Nur die Form der Assertion
      in vier Testdateien ändert sich. bescheid-vorab-db prüft Ablehnungen mit
      dbAbgewiesen über dieselben Meldungen bzw. Namen der Bedingungen der
      Datenbank statt über die Prisma-Meldung mit Codeausschnitt;
      services-db (GwG) und poa-services-db prüfen dieselben Meldungen der
      Anwendung mit anwendungAbgewiesen, das Datenbank- und Prisma-Fehler
      zurückweist; der staffAction-Nachbau in invoice-concurrency-db gibt
      Datenbankfehler als SQLSTATE statt als Prisma-Text weiter, die erwarteten
      Ergebnisse bleiben gleich. Produktivcode, Eingaben, Entscheidung,
      Geltungsbereich und Ergebnis der genannten Regeln bleiben unverändert.
      Keine fachliche Freigabe.
    tests:
      - apps/web/src/server/fristen/__tests__/bescheid-vorab-db.test.ts
      - apps/web/src/server/gwg/__tests__/services-db.test.ts
      - apps/web/src/server/invoicing/__tests__/invoice-concurrency-db.test.ts
      - apps/web/src/server/poa/__tests__/poa-services-db.test.ts
      - packages/db/src/__tests__/db-fehler.test.ts
      - apps/web/src/__tests__/db-fehlerabgleich.test.ts
    reviewer: Claude (automatisierter technischer Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20261019-003
    date: '2026-10-19'
    paths:
      - apps/web/src/server/tcms/aktion.ts
      - apps/web/src/server/tcms/seite.ts
      - apps/web/src/server/tcms/route.ts
    rule_ids:
      - TCMS-AKTEUR-001
      - TCMS-DIENST-001
    reason: >-
      TCMS Stufe 4: Der Vertrag nennt je Endpunkt die zulässigen Akteursarten
      (akteure; portal bleibt abgeleitet). Seiten-, Aktions- und Route-Helfer
      der Web-App lassen einen Endpunkt nur zu, wenn akteure die Art der Fläche
      nennt (Kanzlei KANZLEI, Portal MANDANT); die Endpunkte des Systemakteurs
      (Postausgang) sind für die Web-App damit gesperrt, die Web-App bildet nie
      einen Systemakteur. Das ist eine strengere technische Zulassung derselben
      Bestätigungen: Wer bestätigt wird, mit welchem Mandantenbezug und welchen
      Rollen, sowie die Entscheidungen des Dienstes ändern sich nicht;
      Entscheidung, Geltungsbereich und Ergebnis von TCMS-AKTEUR-001 und
      TCMS-DIENST-001 bleiben gleich (TCMS-AKTEUR-001 nennt die Zulassung in
      der Umsetzung). Keine fachliche Freigabe.
    tests:
      - apps/web/src/server/tcms/__tests__/seite.test.ts
      - apps/web/src/server/tcms/__tests__/aktion.test.ts
      - apps/web/src/server/tcms/__tests__/route.test.ts
      - apps/web/src/__tests__/tcms-systemakteur-guard.test.ts
    reviewer: Claude (automatisierter technischer Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20261019-002
    date: '2026-10-19'
    paths:
      - apps/web/next.config.mjs
    rule_ids:
      - MAIL-INBOX-001
    reason: >-
      transpilePackages erhält nur das neue Workspace-Paket @taxtronik/tcms-domain
      (geprüfte Kopie der Labels und Formatierung des Tax-CMS); der Technik-Test
      verlangt jede Workspace-Laufzeitabhängigkeit dort. Mail-Pakete,
      serverExternalPackages und Standalone-Paketierung bleiben unverändert;
      Entscheidung, Geltungsbereich und Ergebnis von MAIL-INBOX-001 ändern sich
      nicht. Keine fachliche Freigabe.
    tests:
      - apps/web/src/__tests__/next-workspace-transpilation.test.ts
    reviewer: Claude (automatisierter technischer Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20261019-001
    date: '2026-10-19'
    paths:
      - .forgejo/workflows/ci.yml
      - .forgejo/workflows/release.yml
      - apps/web/next.config.mjs
      - apps/web/src/app/staff/(protected)/admin/settings/modules-actions.ts
      - apps/web/src/server/settings/modules.ts
      - packages/http-utils/src/index.ts
      - scripts/release/tests/verify-tcms-pins.test.sh
      - scripts/release/verify-tcms-pins.sh
    rule_ids:
      - ACCESS-CLIENT-MODE-001
      - ASSURANCE-RELEASE-EVIDENCE-001
      - AUDIT-HASH-CHAIN-001
      - AUDIT-RFC3161-ANCHOR-001
      - AUDIT-VERIFY-ALERT-001
      - MAIL-INBOX-001
      - TCMS-SAMPLE-PROOF-001
    reason: >-
      Anbindung des Tax-CMS als interner Dienst (TCMS Stufe 2), ohne fachliche
      Logik und ohne Oberfläche: ci.yml erhält nur einen Kommentar zum neuen
      Guard guard:tcms-contract; next.config.mjs transpiliert zwei neue
      Workspace-Pakete; modules.ts und modules-actions.ts führen den
      Modulschalter tcms (Standard aus) wie die übrigen booleschen Module,
      Zugriffsmodell und Audit in derselben Transaktion bleiben unverändert;
      http-utils/index.ts erhält nur einen Kopfkommentar (SSRF-Guard und
      safeFetch unverändert); release.yml und verify-tcms-pins.sh prüfen die
      TCMS-Image-Digests aus infra/compose/tcms-release.env als weiteres
      Release-Artefakt gegen die Registry, Signaturkette und Release-Gates
      bleiben gleich (Bash-Test scripts/release/tests/verify-tcms-pins.test.sh
      in test:ops). Entscheidung, Geltungsbereich, Ausnahmen und Ergebnis der
      Regeln ändern sich nicht. Keine fachliche Freigabe.
    tests:
      - apps/web/src/__tests__/next-workspace-transpilation.test.ts
      - apps/web/src/app/staff/(protected)/admin/settings/__tests__/settings-form-parsing.test.ts
      - apps/web/src/server/actions/__tests__/module-action-gates.test.ts
      - apps/web/src/server/settings/__tests__/settings-atomicity-db.test.ts
      - packages/http-utils/src/__tests__/resilience.test.ts
      - scripts/tests/ci-caches.test.mjs
      - scripts/tests/db-suites-ci.test.mjs
      - scripts/tests/tcms-compose.test.mjs
      - scripts/tests/turbo-pipeline.test.mjs
    reviewer: Claude (automatisierter technischer Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20261014-002
    date: '2026-10-14'
    paths:
      - apps/web/src/app/gwg-onboarding/__tests__/wizard-flow.test.tsx
      - apps/web/src/app/gwg-onboarding/__tests__/wizard-representatives.test.ts
      - apps/web/src/app/gwg-onboarding/__tests__/wizard-steps-structure.test.ts
      - apps/web/src/app/portal/(protected)/requests/[id]/__tests__/internal-comment-visibility.test.ts
      - apps/web/src/app/staff/(protected)/admin/audit/__tests__/audit-verify-refresh-ui.test.ts
      - apps/web/src/app/staff/(protected)/admin/audit/__tests__/entry-actor.test.ts
      - apps/web/src/app/staff/(protected)/admin/audit/__tests__/entry-actor.test.tsx
      - apps/web/src/app/staff/(protected)/clients/[id]/gwg/__tests__/decision-forms.test.ts
      - apps/web/src/app/staff/(protected)/clients/[id]/gwg/__tests__/decision-forms.test.tsx
      - apps/web/src/app/staff/(protected)/clients/[id]/gwg/__tests__/gwg-layout.test.ts
      - apps/web/src/app/staff/(protected)/clients/[id]/gwg/__tests__/ui-state.test.ts
      - apps/web/src/app/staff/(protected)/clients/[id]/subsumtion/__tests__/compose-editor-structure.test.ts
      - apps/web/src/app/staff/(protected)/clients/[id]/subsumtion/__tests__/compose-editor-structure.test.tsx
      - apps/web/src/app/staff/(protected)/clients/[id]/subsumtion/__tests__/document-surface.test.tsx
      - apps/web/src/app/staff/(protected)/clients/[id]/subsumtion/__tests__/workspace-views.test.tsx
      - apps/web/src/app/staff/(protected)/documents/__tests__/acknowledge-access.test.ts
      - apps/web/src/app/staff/(protected)/documents/__tests__/acknowledge-button.test.tsx
      - apps/web/src/app/staff/(protected)/poa/__tests__/client-context.test.ts
      - apps/web/src/app/staff/(protected)/poa/__tests__/client-context.test.tsx
      - apps/web/src/app/staff/(protected)/tax-deadlines/__tests__/page-render.test.tsx
      - apps/web/src/server/privacy/__tests__/consent-policy-ui.test.ts
    rule_ids:
      - ACCESS-SEARCH-SCOPE-001
      - AUDIT-HASH-CHAIN-001
      - AUDIT-VERIFY-ALERT-001
      - CLIENT-MANDATE-LIFECYCLE-001
      - DOC-PORTAL-SHARING-001
      - DOC-VERSION-IMMUTABILITY-001
      - DSGVO-CONSENT-SNAPSHOT-001
      - GWG-BENEFICIAL-OWNERS-001
      - GWG-IDENTIFICATION-EVIDENCE-001
      - GWG-REPRESENTATIVE-AUTHORITY-001
      - GWG-RISK-REVIEW-001
      - GWG-SELF-ONBOARDING-001
      - POA-LIFECYCLE-001
      - REQ-INTERNAL-COMMENT-001
      - RISK-AI-SUGGESTION-001
      - RISK-ARCHIVE-SNAPSHOT-001
      - RISK-EXTERNAL-ANONYMIZATION-001
    reason: >-
      Nur die Nachweisform ändert sich (Befund B-08): Tests, die .tsx- und
      .css-Quelltext lasen und mit toContain/toMatch prüften, sind durch
      Render- und Verhaltenstests mit jsdom und Testing Library ersetzt
      (teils als .tsx neu angelegt, teils gelöscht und in benannte Nachfolger
      übernommen); reine Architektur- und Strukturguards bleiben. Jede
      fachliche Zusicherung der alten Dateien ist in den neuen Tests erhalten,
      der Commit-Text ordnet sie zu und gezielte Mutationen belegen sie.
      Produktcode der betroffenen Regeln ist unverändert; Entscheidung,
      Geltungsbereich, Ausnahmen und Ergebnis bleiben gleich. Keine fachliche
      Freigabe.
    tests:
      - apps/web/src/app/gwg-onboarding/__tests__/wizard-flow.test.tsx
      - apps/web/src/app/gwg-onboarding/__tests__/wizard-steps-structure.test.ts
      - apps/web/src/app/portal/(protected)/requests/[id]/__tests__/internal-comment-visibility.test.ts
      - apps/web/src/app/staff/(protected)/admin/__tests__/admin-status-cards.test.tsx
      - apps/web/src/app/staff/(protected)/admin/audit/__tests__/audit-verify-refresh-ui.test.ts
      - apps/web/src/app/staff/(protected)/admin/audit/__tests__/entry-actor.test.tsx
      - apps/web/src/app/staff/(protected)/clients/[id]/gwg/__tests__/decision-forms.test.tsx
      - apps/web/src/app/staff/(protected)/clients/[id]/gwg/__tests__/gwg-layout.test.ts
      - apps/web/src/app/staff/(protected)/clients/[id]/gwg/__tests__/ui-state.test.ts
      - apps/web/src/app/staff/(protected)/clients/[id]/subsumtion/__tests__/compose-editor-structure.test.tsx
      - apps/web/src/app/staff/(protected)/clients/[id]/subsumtion/__tests__/document-surface.test.tsx
      - apps/web/src/app/staff/(protected)/clients/[id]/subsumtion/__tests__/workspace-views.test.tsx
      - apps/web/src/app/staff/(protected)/clients/onboarding/__tests__/onboarding-page.test.tsx
      - apps/web/src/app/staff/(protected)/documents/__tests__/acknowledge-access.test.ts
      - apps/web/src/app/staff/(protected)/documents/__tests__/acknowledge-button.test.tsx
      - apps/web/src/app/staff/(protected)/poa/__tests__/client-context.test.tsx
      - apps/web/src/app/staff/(protected)/tax-deadlines/__tests__/page-render.test.tsx
      - apps/web/src/server/privacy/__tests__/consent-policy-ui.test.ts
    reviewer: Claude (automatisierter technischer Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20261014-001
    date: '2026-10-14'
    paths:
      - apps/web/src/app/staff/(protected)/documents/page.tsx
      - apps/web/src/server/documents/__tests__/managed-docs.test.ts
      - apps/web/src/server/documents/__tests__/title-search.test.ts
      - apps/web/src/server/documents/title-search.ts
    rule_ids:
      - ACCESS-TENANT-RLS-001
      - ACCESS-CLIENT-MODE-001
      - ACCESS-STAFF-PERMISSION-001
      - DOC-PORTAL-SHARING-001
    reason: >-
      Die Titelsuche der Dokumentenseite (eine Ebene: Mandant oder
      Kanzlei-intern, ein Ordner, aktiv oder gelöscht) wählt Kandidaten über
      app.document_title_search_candidates und den Trigramm-Index vor und lädt
      nur diese Dokumente unter RLS mit unverändertem Filter (P-10). Die
      Funktion nimmt Tenant und Akteur nur aus dem Transaktionskontext, lässt nur
      aktive Kanzleipersonen zu, prüft den Mandantenzugriff wie
      canAccessClientTx, die Lohn-Sperre und Mandatsartefakte wie die
      restriktiven Dokument-Policies und kann daher höchstens strenger sein; RLS
      prüft jede geladene Zeile erneut. Treffer, Reihenfolge und Gesamtzahl
      bleiben gleich (288 Vergleiche mit der bisherigen Seitenabfrage), bei
      gleicher Erstellzeit entscheidet die ID. Der Dokument-DTO-Test prüft den
      gemeinsamen Mapper jetzt über gerenderte Seiten statt Quelltext (B-08).
      Zugriffs-, Freigabe- und Lohnregeln sind unverändert. Keine fachliche
      Freigabe.
    tests:
      - apps/web/src/server/documents/__tests__/title-search-db.test.ts
      - apps/web/src/server/documents/__tests__/title-search.test.ts
      - packages/db/src/__tests__/document-title-search-candidates.test.ts
      - apps/web/src/server/documents/__tests__/managed-docs.test.ts
    reviewer: Claude (automatisierter technischer Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20261008-002
    date: '2026-10-08'
    paths:
      - .forgejo/workflows/ci.yml
      - packages/mail/src/send.ts
    rule_ids:
      - ASSURANCE-RELEASE-EVIDENCE-001
      - AUDIT-RFC3161-ANCHOR-001
      - AUDIT-VERIFY-ALERT-001
      - TAX-DEADLINE-AUTOREQUEST-001
    reason: >-
      Der E2E-Job startet seit dem Wechsel auf den Produktions-Standalone-Server
      mit NODE_ENV=production; der Mailversand verlangte dadurch STARTTLS auch von
      MailHog auf localhost:1025, und jede Magic-Link-Mail scheiterte. Ohne
      STARTTLS liefert der Produktionsbuild nur mit CI=true und
      E2E_ALLOW_PLAINTEXT_SMTP_IN_PRODUCTION=true (nur im E2E-Job gesetzt) und nur
      über Loopback auf Port 1025 ein. Echte Installationen, Empfänger, Vorlagen
      und Zeitpunkte der automatischen Anforderungen bleiben unverändert. Keine
      fachliche Freigabe.
    tests:
      - packages/mail/src/__tests__/plaintext-mailhog.test.ts
    reviewer: Claude (automatisierter technischer Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20261008-001
    date: '2026-10-08'
    paths:
      - packages/tax/src/screening/prepared.test.ts
    rule_ids:
      - GWG-SCREENING-001
    reason: >-
      Der P-16-Äquivalenztest der vorbereiteten EU-Liste erhält ein eigenes
      Zeitbudget von 30 s statt der Vitest-Vorgabe von 5 s, weil die bewusst
      unvorbereitete Referenz im CI-Job parallel zu den übrigen Paket-Suiten
      8,8 s brauchte. Fixture, Referenzalgorithmus und Erwartungen bleiben
      unverändert; Trefferlogik, Schwellen und Kürzungen sind nicht betroffen.
      Keine fachliche Freigabe.
    tests:
      - packages/tax/src/screening/prepared.test.ts
    reviewer: Claude (automatisierter technischer Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20261007-051
    date: '2026-10-07'
    paths:
      - apps/worker/src/jobs/audit-anchor.ts
      - apps/worker/src/jobs/audit-rotate.ts
      - apps/worker/src/jobs/audit-verify-check.ts
      - apps/worker/src/jobs/backup-drill.ts
      - apps/worker/src/jobs/fido-mds-refresh.ts
      - apps/worker/src/tsa-port.ts
      - packages/storage/src/__tests__/lazy-config.test.ts
      - packages/storage/src/client.ts
      - packages/storage/src/config.ts
      - packages/storage/src/deploy-readiness.ts
      - packages/storage/src/index.ts
      - packages/storage/src/service.ts
    rule_ids:
      - ACCESS-TENANT-RLS-001
      - AUDIT-ARCHIVE-001
      - AUDIT-RFC3161-ANCHOR-001
      - AUDIT-VERIFY-ALERT-001
      - BACKUP-DRILL-INTEGRITY-001
      - DOC-OBJECT-LOCK-001
      - DOC-RETENTION-CLASS-001
      - DOC-VERSION-IMMUTABILITY-001
      - GWG-RETENTION-DESTRUCTION-001
      - INV-ARCHIVE-EINVOICE-001
    reason: >-
      `@taxtronik/storage` validiert Object-Store- und ClamAV-Konfiguration beim
      ersten Zugriff und erzeugt den S3-Client dann einmalig, mit unveränderten
      Optionen und Fehlermeldungen; Worker-Module lesen die ENV über
      `apps/worker/src/env.ts` mit dem Typ des Worker-Profils. Speicherpfade, Object
      Lock, Aufbewahrung und die Logik der betroffenen Jobs bleiben unverändert.
      Keine fachliche Freigabe.
    tests:
      - apps/worker/src/__tests__/env.test.ts
      - packages/storage/src/__tests__/lazy-config.test.ts
    reviewer: Claude (automatisierter technischer Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20261007-050
    date: '2026-10-07'
    paths:
      - apps/web/src/app/staff/(protected)/clients/[id]/requests/new/page.tsx
      - apps/web/src/app/staff/(protected)/clients/page.tsx
    rule_ids:
      - ACCESS-SEARCH-SCOPE-001
    reason: >-
      Katalog-gepinnte UI-Dateien (GwG-Strukturpanel, Planungsassistent,
      Planvergleich, Plan↔Hochrechnung, Anforderungsformular) liegen unter
      `components/`; die Seiten übergeben die Server-Actions als Prop. Die
      Codeverweise der betroffenen Regeln sind angepasst; Verhalten und Fachlogik
      bleiben unverändert. Keine fachliche Freigabe.
    tests:
      - apps/web/src/__tests__/app-layer-imports.test.ts
      - apps/web/src/app/__tests__/code-splitting.test.ts
      - apps/web/src/app/staff/(protected)/clients/[id]/gwg/__tests__/page-render.test.tsx
      - apps/web/src/app/staff/(protected)/clients/__tests__/list-document-count.test.tsx
      - apps/web/src/components/__tests__/form-error-migrations.test.ts
      - apps/web/src/components/__tests__/quick-request-dialog.test.ts
      - apps/web/src/components/bwa/__tests__/plan-comparison-contrast.test.ts
      - apps/web/src/components/bwa/__tests__/plan-page-basis.test.tsx
    reviewer: Claude (automatisierter technischer Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20261007-049
    date: '2026-10-07'
    paths:
      - .forgejo/workflows/ci.yml
      - apps/web/src/app/api/portal/logout/route.ts
      - apps/web/src/app/staff/(auth)/login/password/route.ts
    rule_ids:
      - ACCESS-TENANT-RLS-001
      - ASSURANCE-RELEASE-EVIDENCE-001
      - AUDIT-RFC3161-ANCHOR-001
      - AUDIT-VERIFY-ALERT-001
    reason: >-
      Der Passwortschritt der Staff-Anmeldung und die Portal-Abmeldung leiten
      pfadrelativ und mit `no-store` weiter statt auf die aus `req.url` gebildete
      Bind-Adresse (`http://0.0.0.0:…`); Ziele und Statuscodes bleiben unverändert.
      Ein CI-Schritt prüft die Weiterleitungen gegen den gebauten Standalone-Server.
      Anmeldeprüfung, Sitzungen und Mandantentrennung bleiben unverändert. Keine
      fachliche Freigabe.
    tests:
      - apps/web/src/__tests__/redirect-location.test.ts
      - apps/web/src/server/auth/__tests__/staff-login-enumeration.test.ts
      - apps/web/src/server/auth/__tests__/staff-login-ticket.test.ts
    reviewer: Claude (automatisierter technischer Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20261007-048
    date: '2026-10-07'
    paths:
      - .forgejo/workflows/ci.yml
    rule_ids:
      - ASSURANCE-RELEASE-EVIDENCE-001
      - AUDIT-RFC3161-ANCHOR-001
      - AUDIT-VERIFY-ALERT-001
    reason: >-
      Der Job `quality` führt die PowerShell-Tests der Windows-Hilfsskripte mit
      gepinntem PowerShell 7.6.6 aus und parst alle PowerShell-Skripte unter
      `scripts/`. Nur CI; Prüfschritte der übrigen Jobs und Fachlogik bleiben
      unverändert. Keine fachliche Freigabe.
    tests:
      - scripts/release/tests/check-release-gates.test.mjs
    reviewer: Claude (automatisierter technischer Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20261007-047
    date: '2026-10-07'
    paths:
      - .forgejo/workflows/ci.yml
    rule_ids:
      - ASSURANCE-RELEASE-EVIDENCE-001
      - AUDIT-RFC3161-ANCHOR-001
      - AUDIT-VERIFY-ALERT-001
    reason: >-
      Der CI-Workflow nutzt `actions/cache` (per Commit-SHA gepinnt) für
      Turbo-Cache, Turbopack-Cache des Produktionsbuilds und Playwright-Browser. Nur
      CI-Caching; Tests, Prüfschritte und Fachlogik bleiben unverändert. Keine
      fachliche Freigabe.
    tests:
      - scripts/tests/ci-caches.test.mjs
    reviewer: Claude (automatisierter technischer Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20261007-046
    date: '2026-10-07'
    paths:
      - .forgejo/workflows/ci.yml
      - apps/web/next.config.mjs
      - packages/gwg/package.json
      - packages/tax/package.json
    rule_ids:
      - ASSURANCE-RELEASE-EVIDENCE-001
      - AUDIT-RFC3161-ANCHOR-001
      - AUDIT-VERIFY-ALERT-001
      - GWG-SCREENING-001
      - MAIL-INBOX-001
    reason: >-
      Die Schein-Builds (`build: tsc --noEmit`) der Pakete entfallen; Turbo bezieht
      Änderungen abhängiger Workspace-Pakete in die Hashes von Typprüfung, Tests und
      Builds ein, und der Produktionsbuild im Job `e2e-paranoid` überspringt die
      zweite Typprüfung, weil der Job `quality` denselben Commit prüft. Betroffen
      sind CI-Workflow, `next.config.mjs` und Paket-Skripte; Laufzeitverhalten und
      Fachlogik bleiben unverändert. Keine fachliche Freigabe.
    tests:
      - apps/web/src/__tests__/next-build-typecheck.test.ts
      - scripts/tests/turbo-pipeline.test.mjs
    reviewer: Claude (automatisierter technischer Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20261007-045
    date: '2026-10-07'
    paths:
      - .forgejo/workflows/ci.yml
    rule_ids:
      - ASSURANCE-RELEASE-EVIDENCE-001
      - AUDIT-RFC3161-ANCHOR-001
      - AUDIT-VERIFY-ALERT-001
    reason: >-
      Die neuen PostgreSQL-Suiten dieser Welle (Worker- und Web-Suiten der
      S-01-Folgearbeit, Seitenzahl-Nachtrag, Mail-Versand) akzeptieren wie die
      übrigen Suiten `DB_TESTS=1` und scheitern mit `CI=true` ohne Opt-in;
      `@taxtronik/mail` erhält den Glob-Lauf im db-CI-Job samt archiviertem
      Protokoll. Testinhalte und geprüfte Fachlogik bleiben unverändert. Keine
      fachliche Freigabe.
    tests:
      - scripts/tests/db-suites-ci.test.mjs
      - packages/mail/src/__tests__/dispatch-db.test.ts
    reviewer: Claude (automatisierter technischer Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20261007-044
    date: '2026-10-07'
    paths:
      - .forgejo/workflows/ci.yml
      - apps/web/src/app/staff/(protected)/documents/__tests__/bulk-actions-ci.test.ts
      - apps/web/src/app/staff/(protected)/documents/__tests__/bulk-actions-db.test.ts
      - apps/web/src/server/documents/__tests__/retag-db-ci.test.ts
      - apps/web/src/server/documents/__tests__/retag-db.test.ts
      - apps/web/src/server/fristen/__tests__/bescheid-vorab-db.test.ts
      - apps/web/src/server/gwg/__tests__/services-db-ci.test.ts
      - apps/web/src/server/gwg/__tests__/services-db.test.ts
      - apps/web/src/server/poa/__tests__/poa-services-db-ci.test.ts
      - apps/web/src/server/poa/__tests__/poa-services-db.test.ts
      - packages/evidence/src/__tests__/anchor-schedule-db.test.ts
      - packages/evidence/src/__tests__/evidence-db-ci.test.ts
      - packages/evidence/src/__tests__/verify-checkpoint-db.test.ts
    rule_ids:
      - ASSURANCE-RELEASE-EVIDENCE-001
      - AUDIT-HASH-CHAIN-001
      - AUDIT-RFC3161-ANCHOR-001
      - AUDIT-VERIFY-ALERT-001
      - DOC-VERSION-IMMUTABILITY-001
      - GWG-ACTIVATION-GATE-001
      - GWG-BENEFICIAL-OWNERS-001
      - GWG-IDENTIFICATION-EVIDENCE-001
      - GWG-RISK-REVIEW-001
      - POA-LIFECYCLE-001
      - POA-SIGNING-CONFIRMATION-001
      - POA-SIGNING-SNAPSHOT-001
      - TAX-CONTROL-STATUS-001
      - TAX-NOTICE-APPEAL-001
    reason: >-
      Der db-CI-Job findet alle PostgreSQL-Suiten (`*-db.test.ts`) von Web, Worker
      und Evidence per Glob (`scripts/ci/db-suites.mjs`) statt über gepflegte
      Einzelschritte; jede Suite akzeptiert ihr bisheriges Flag oder `DB_TESTS=1`
      und scheitert mit `CI=true` ohne Opt-in, statt still übersprungen zu werden.
      Die CI-Strukturtests der einzelnen Suiten prüfen ihre Zuordnung über dasselbe
      Modul. Testinhalte und geprüfte Fachlogik bleiben unverändert. Keine fachliche
      Freigabe.
    tests:
      - apps/web/src/app/staff/(protected)/documents/__tests__/bulk-actions-ci.test.ts
      - apps/web/src/app/staff/(protected)/documents/__tests__/bulk-actions-db.test.ts
      - apps/web/src/server/auth/__tests__/client-access-filter-ci.test.ts
      - apps/web/src/server/auth/__tests__/client-access-filter-db.test.ts
      - apps/web/src/server/auth/__tests__/invoice-selection-ci.test.ts
      - apps/web/src/server/auth/__tests__/invoice-selection-db.test.tsx
      - apps/web/src/server/documents/__tests__/retag-db-ci.test.ts
      - apps/web/src/server/documents/__tests__/retag-db.test.ts
      - apps/web/src/server/fristen/__tests__/bescheid-vorab-db.test.ts
      - apps/web/src/server/gwg/__tests__/services-db-ci.test.ts
      - apps/web/src/server/gwg/__tests__/services-db.test.ts
      - apps/web/src/server/invoicing/__tests__/invoice-concurrency-ci.test.ts
      - apps/web/src/server/invoicing/__tests__/invoice-concurrency-db.test.ts
      - apps/web/src/server/mandate-expansion/__tests__/service-db.test.ts
      - apps/web/src/server/n8n-settings/__tests__/n8n-settings-db-ci.test.ts
      - apps/web/src/server/n8n-settings/__tests__/n8n-settings-db.test.ts
      - apps/web/src/server/poa/__tests__/poa-services-db-ci.test.ts
      - apps/web/src/server/poa/__tests__/poa-services-db.test.ts
      - apps/web/src/server/reminders/__tests__/tickets-db.test.ts
      - apps/web/src/server/settings/__tests__/settings-atomicity-ci.test.ts
      - apps/web/src/server/settings/__tests__/settings-atomicity-db.test.ts
      - apps/web/src/server/tax-deadlines/__tests__/day-groups-db.test.ts
      - apps/web/src/server/workflows/__tests__/year-end-db.test.ts
      - apps/worker/src/__tests__/worker-db-ci.test.ts
      - apps/worker/src/jobs/__tests__/mail-outbox-db.test.ts
      - apps/worker/src/jobs/__tests__/reminders-daily-db.test.ts
      - apps/worker/src/jobs/__tests__/storage-orphan-cleanup-db.test.ts
      - apps/worker/src/jobs/__tests__/workflow-n8n-dispatch-db.test.ts
      - packages/evidence/src/__tests__/anchor-schedule-db.test.ts
      - packages/evidence/src/__tests__/evidence-db-ci.test.ts
      - packages/evidence/src/__tests__/verify-checkpoint-db.test.ts
      - scripts/tests/db-suites-ci.test.mjs
    reviewer: Claude (automatisierter technischer Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20261007-043
    date: '2026-10-07'
    paths:
      - packages/tax/src/materialize.ts
    rule_ids:
      - TAX-DEADLINE-AUTOREQUEST-001
      - TAX-DEADLINE-WORKDAY-001
    reason: >-
      Kopf- und `runAtomic`-Kommentar des gemeinsamen Fristenkerns beschreiben den
      Worker-Aufruf mit `systemContextClient` und `withSystemContext` (App-Rolle im
      SYSTEM-Kontext) statt mit der Owner-Verbindung. Nur Kommentare; Verhalten
      unverändert. Keine fachliche Freigabe.
    tests:
      - packages/tax/src/__tests__/materialize.test.ts
    reviewer: Claude (automatisierter technischer Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20261007-042
    date: '2026-10-07'
    paths:
      - packages/mail/src/dispatch.ts
    rule_ids:
      - ACCESS-NOTIFICATION-RECIPIENT-001
      - TAX-DEADLINE-AUTOREQUEST-001
    reason: >-
      Der gemeinsame Mail-Versand (`packages/mail/src/dispatch.ts`, Web und Worker
      einschließlich Mail-Outbox) liest Vorlage, Mandantenname und Mandantenkontakte
      über die App-Rolle im SYSTEM-Kontext des Tenants (Row-Level-Security) statt
      über die Owner-Verbindung mit BYPASSRLS; Filter, Empfänger, Vorlagen und der
      Profilzusatz im Betreff bleiben unverändert. Eine PostgreSQL-Suite belegt das
      und dass Vorlagen und Kontakte fremder Tenants mit gleichem Slug bzw. gleicher
      Adresse unsichtbar bleiben. Keine fachliche Freigabe.
    tests:
      - packages/mail/src/__tests__/dispatch-db.test.ts
      - packages/mail/src/__tests__/dispatch-n8n-dedupe.test.ts
      - packages/mail/src/__tests__/dispatch-profile-context.test.ts
      - packages/mail/src/__tests__/dispatch-render.test.ts
      - packages/mail/src/__tests__/n8n-emitter.test.ts
      - packages/mail/src/__tests__/smtp-config-classification.test.ts
    reviewer: Claude (automatisierter technischer Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20261007-041
    date: '2026-10-07'
    paths:
      - apps/worker/src/jobs/audit-rotate.ts
      - apps/worker/src/jobs/dsgvo-retention.ts
      - apps/worker/src/jobs/fido-mds-refresh.ts
      - apps/worker/src/jobs/magic-link-cleanup.ts
      - apps/worker/src/jobs/n8n-retention.ts
      - apps/worker/src/jobs/storage-orphan-cleanup.ts
      - apps/worker/src/jobs/workflow-feedback.ts
    rule_ids:
      - ACCESS-TENANT-RLS-001
      - AUDIT-ARCHIVE-001
      - CLIENT-FEEDBACK-001
      - DOC-UPLOAD-JOURNAL-001
      - DOC-VERSION-IMMUTABILITY-001
      - DSGVO-OPERATIONAL-RETENTION-001
      - TAX-DEADLINE-AUTOREQUEST-001
      - WORKFLOW-LIFECYCLE-001
    reason: >-
      Die Pfade, die nach S-01 weiter die Owner-Verbindung nutzen (u. a.
      Audit-Archivierung, DSGVO-Löschläufe, Magic-Link- und n8n-Bereinigung,
      Bereinigung verwaister Speicherobjekte, FIDO-Metadaten, Workflow-Feedback),
      nennen ihren Grund in einer Kommentarzeile. Nur Kommentare; Verhalten
      unverändert. Keine fachliche Freigabe.
    tests:
      - apps/worker/src/jobs/__tests__/audit-rotate.test.ts
      - apps/worker/src/jobs/__tests__/dsgvo-retention.test.ts
      - apps/worker/src/jobs/__tests__/storage-orphan-cleanup.test.ts
      - apps/worker/src/jobs/__tests__/workflow-feedback.test.ts
    reviewer: Claude (automatisierter technischer Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20261007-040
    date: '2026-10-07'
    paths:
      - apps/worker/src/jobs/evidence-seal.ts
    rule_ids:
      - AUDIT-RFC3161-ANCHOR-001
    reason: >-
      Das Tagessiegel (`evidence-seal`) findet offene Siegeltage und versiegelt sie
      über `systemContextClient`: jede Abfrage läuft in einer eigenen kurzen
      Transaktion über die App-Rolle im SYSTEM-Kontext des Tenants
      (Row-Level-Security) statt über die Owner-Verbindung mit BYPASSRLS; der
      TSA-Aufruf bleibt außerhalb jeder Transaktion. Abfragen, Idempotenz und
      Nachhol-Grenzen bleiben unverändert; eine PostgreSQL-Suite belegt das und dass
      Audit-Einträge und Siegel fremder Tenants unberührt bleiben. Keine fachliche
      Freigabe.
    tests:
      - apps/worker/src/jobs/__tests__/evidence-seal-db.test.ts
      - apps/worker/src/jobs/__tests__/evidence-seal.test.ts
    reviewer: Claude (automatisierter technischer Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20261007-039
    date: '2026-10-07'
    paths:
      - apps/worker/src/jobs/audit-anchor.ts
    rule_ids:
      - AUDIT-RFC3161-ANCHOR-001
    reason: >-
      Der Rolling Anchor (`audit-anchor`) liest und schreibt den Ankerstatus je
      Tenant (einschließlich des bedingten Upserts, der einen neueren Versuch nie
      überschreibt) über die App-Rolle im SYSTEM-Kontext des Tenants
      (Row-Level-Security) statt über die Owner-Verbindung mit BYPASSRLS; das SQL
      bleibt unverändert. Fällige Tenants, Lease und Anker-Insert bleiben auf der
      Owner-Verbindung, weil die App-Rolle darauf bewusst keine Rechte hat. Eine
      PostgreSQL-Suite belegt das und dass der Status fremder Tenants unsichtbar
      bleibt. Keine fachliche Freigabe.
    tests:
      - apps/worker/src/jobs/__tests__/audit-anchor-db.test.ts
    reviewer: Claude (automatisierter technischer Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20261007-038
    date: '2026-10-07'
    paths:
      - apps/worker/src/jobs/backup-drill.ts
    rule_ids:
      - BACKUP-DRILL-INTEGRITY-001
    reason: >-
      Der Restore-Drill speichert Ergebnis, Audit-Eintrag `backup.drill.*` und die
      Auflösung bzw. Meldung von Backup-Fehlerhinweisen über die App-Rolle im
      SYSTEM-Kontext des Tenants (Row-Level-Security) statt über die
      Owner-Verbindung mit BYPASSRLS. Tenant-Liste und installationsweite
      Backup-Historie bleiben auf der Owner-Verbindung, die Scratch-Datenbank prüft
      weiterhin die Drill-Rolle. Ergebnis, Empfänger und Texte bleiben unverändert;
      eine PostgreSQL-Suite belegt das und dass fremde Tenants kein Ergebnis
      erhalten. Keine fachliche Freigabe.
    tests:
      - apps/worker/src/jobs/__tests__/backup-drill-app-role-db.test.ts
      - apps/worker/src/jobs/__tests__/backup-drill-integrity.test.ts
      - apps/worker/src/jobs/__tests__/backup-drill.test.ts
    reviewer: Claude (automatisierter technischer Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20261007-037
    date: '2026-10-07'
    paths:
      - apps/worker/src/jobs/audit-verify-check.ts
    rule_ids:
      - AUDIT-VERIFY-ALERT-001
    reason: >-
      Die Kettenprüfung (`audit-verify-check`) liest das vorige Ergebnis und die
      Checkpoint-Einstellung und schreibt Ergebnis, Bruchwarnungen und Entwarnungen
      über die App-Rolle im SYSTEM-Kontext des Tenants (Row-Level-Security) statt
      über die Owner-Verbindung mit BYPASSRLS. Die Prüfung selbst bleibt in
      Owner-Transaktionen, weil sie die Prüf-Checkpoints schreibt, auf die die
      App-Rolle nur Leserecht hat. Empfänger (aktive ADMIN/PARTNER bzw. Auslöser
      eines manuellen Laufs) und Transaktionsgrenzen bleiben unverändert; eine
      PostgreSQL-Suite belegt das und dass Warnungen fremder Tenants unberührt
      bleiben. Keine fachliche Freigabe.
    tests:
      - apps/worker/src/jobs/__tests__/audit-verify-check-db.test.ts
      - apps/worker/src/jobs/__tests__/audit-verify-check.test.ts
    reviewer: Claude (automatisierter technischer Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20261007-036
    date: '2026-10-07'
    paths:
      - apps/worker/src/tsa-port.ts
    rule_ids:
      - AUDIT-ARCHIVE-001
    reason: >-
      Die TSA-Auswahl (`selectTsaUrl` in `tsa-port.ts`) für Siegel, Rolling Anchors,
      Archivsegmente, Kettenprüfung und Restore-Drill liest die Tenant-Einstellung
      `evidence.tsa` über die App-Rolle im SYSTEM-Kontext des Tenants
      (Row-Level-Security) statt über die Owner-Verbindung mit BYPASSRLS. Die
      Reihenfolge (Tenant-Vorgabe, dann `TIMESTAMP_AUTHORITY_URL`, dann GlobalSign)
      bleibt unverändert; eine PostgreSQL-Suite belegt das und dass Einstellungen
      fremder Tenants unsichtbar bleiben. Keine fachliche Freigabe.
    tests:
      - apps/worker/src/__tests__/tsa-port-db.test.ts
      - apps/worker/src/__tests__/tsa-port.test.ts
      - apps/worker/src/jobs/__tests__/evidence-seal.test.ts
    reviewer: Claude (automatisierter technischer Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20261007-035
    date: '2026-10-07'
    paths:
      - apps/worker/src/jobs/backup-drill.ts
    rule_ids:
      - BACKUP-DRILL-INTEGRITY-001
    reason: >-
      Der Restore-Drill liest die Verbindung der Drill-Rolle (`DATABASE_DRILL_URL`)
      aus der validierten Worker-Konfiguration statt direkt aus `process.env`; in
      Produktion ist sie Pflicht (Startprüfung und `SCHEMA_WORKER`), sonst fällt der
      Drill wie bisher auf `DATABASE_URL` zurück. Ablauf, Prüfschritte und Ergebnis
      des Drills bleiben unverändert. Keine fachliche Freigabe.
    tests:
      - apps/worker/src/__tests__/env-check.test.ts
      - apps/worker/src/jobs/__tests__/backup-drill-integrity.test.ts
      - apps/worker/src/jobs/__tests__/backup-drill.test.ts
      - packages/config/src/__tests__/env-profile-findings.test.ts
      - packages/config/src/__tests__/env-profiles.test.ts
    reviewer: Claude (automatisierter technischer Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20261007-034
    date: '2026-10-07'
    paths:
      - apps/web/src/server/risk/index.ts
      - apps/web/src/server/risk/research.ts
    rule_ids:
      - RISK-EXTERNAL-ANONYMIZATION-001
      - TCMS-SAMPLE-PROOF-001
    reason: >-
      Der authentifizierte Recherche-Callback (v1) liest Korrelation,
      Rechercheanfrage und Modulschalter über die App-Rolle im SYSTEM-Kontext des
      Tenants (Row-Level-Security) statt über die Owner-Verbindung mit BYPASSRLS,
      mit expliziter Tenant-Bindung; eine unbekannte oder fremde Korrelations-ID
      bleibt wie bisher nicht zuordenbar. Nur der Legacy-Callback ohne
      authentifizierten Tenant löst die Korrelations-ID weiterhin über die
      Owner-Verbindung auf. Gespeichertes Ergebnis, Anonymisierung, Audit-Ereignis
      und Benachrichtigung bleiben unverändert; eine PostgreSQL-Suite belegt das und
      die Idempotenz. Keine fachliche Freigabe.
    tests:
      - apps/web/src/app/__tests__/prisma-client-guard.test.ts
      - apps/web/src/server/n8n/__tests__/operations.test.ts
      - apps/web/src/server/n8n/__tests__/research-callback-idempotency.test.ts
      - apps/web/src/server/n8n/__tests__/research-result-db.test.ts
    reviewer: Claude (automatisierter technischer Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20261007-033
    date: '2026-10-07'
    paths:
      - apps/worker/src/jobs/portal-inbox-cleanup.ts
    rule_ids:
      - AUDIT-HASH-CHAIN-001
      - DOC-UPLOAD-JOURNAL-001
      - DSGVO-OPERATIONAL-RETENTION-001
      - PORTAL-INBOX-SUBMISSION-001
    reason: >-
      Die Bereinigung des Portal-Posteingangs (`portal-inbox-cleanup`) lässt offene
      Upload-Stapel ablaufen, wählt Staging-Kandidaten, entfernt fehlende Absichten
      und schreibt das Speicher-Journal über die App-Rolle im SYSTEM-Kontext des
      Tenants (Row-Level-Security) statt über die Owner-Verbindung mit BYPASSRLS;
      nur die Tenant-Liste (IDs) bleibt auf der Owner-Verbindung.
      Transaktionsgrenzen, Status `EXPIRED`, Audit-Nachweis und Journalzeilen
      bleiben unverändert; eine PostgreSQL-Suite belegt das und dass Stapel und
      Anhänge fremder Tenants unsichtbar und unberührt bleiben. Keine fachliche
      Freigabe.
    tests:
      - apps/worker/src/jobs/__tests__/portal-inbox-cleanup-db.test.ts
      - apps/worker/src/jobs/__tests__/portal-inbox-cleanup.test.ts
    reviewer: Claude (automatisierter technischer Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20261007-032
    date: '2026-10-07'
    paths:
      - apps/worker/src/jobs/sanctions-refresh.ts
    rule_ids:
      - GWG-SCREENING-001
    reason: >-
      Der Sanktionslistenabgleich (`sanctions-refresh`) speichert Snapshot und
      Quellstand, legt Folgeprüfungen samt Audit-Ereignissen an und schreibt die
      Prüfhinweise über die App-Rolle im SYSTEM-Kontext des Tenants
      (Row-Level-Security) statt über die Owner-Verbindung mit BYPASSRLS; die
      Screening-Policies lassen den SYSTEM-Akteur zu, nur die Tenant-Liste bleibt
      auf der Owner-Verbindung. Snapshot, Folgeprüfungen und Hinweise bleiben
      unverändert; eine PostgreSQL-Suite belegt das und dass Prüfläufe fremder
      Tenants unsichtbar und ohne Folgeprüfung bleiben. Keine fachliche Freigabe.
    tests:
      - apps/worker/src/jobs/__tests__/sanctions-refresh-db.test.ts
      - apps/worker/src/jobs/__tests__/sanctions-refresh.test.ts
    reviewer: Claude (automatisierter technischer Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20261007-031
    date: '2026-10-07'
    paths:
      - apps/worker/src/jobs/tax-deadline-materialize.ts
    rule_ids:
      - TAX-DEADLINE-AUTOREQUEST-001
    reason: >-
      Die Fristmaterialisierung (`tax-deadline-materialize`) übergibt dem
      gemeinsamen Fristenkern statt der Owner-Verbindung
      `systemContextClient(tenantId)`: jede Abfrage läuft in einer eigenen kurzen
      Transaktion über die App-Rolle im SYSTEM-Kontext des Tenants
      (Row-Level-Security) statt über die Owner-Verbindung mit BYPASSRLS, atomare
      Blöcke über `withSystemContext`. Transaktionsgrenzen, Fristen, automatische
      Anforderungen, Audit-Ereignisse und Benachrichtigungen bleiben unverändert;
      nur die Tenant-Liste bleibt auf der Owner-Verbindung. Eine PostgreSQL-Suite
      belegt das und dass Fristpläne fremder Tenants unsichtbar und unbearbeitet
      bleiben. Keine fachliche Freigabe.
    tests:
      - apps/worker/src/__tests__/tenant-context.test.ts
      - apps/worker/src/jobs/__tests__/tax-deadline-materialize-db.test.ts
      - apps/worker/src/jobs/__tests__/tax-deadline-materialize.test.ts
    reviewer: Claude (automatisierter technischer Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20261007-030
    date: '2026-10-07'
    paths:
      - apps/worker/src/jobs/gwg-expiry-check.ts
    rule_ids:
      - GWG-RETENTION-DESTRUCTION-001
      - GWG-REVERIFICATION-VALIDITY-001
    reason: >-
      Die GwG-Fristprüfung (`gwg-expiry-check`) liest Prüfungen, Ausweisdokumente,
      offene Anforderungen und Portalkontakte und schreibt Stufe 3 (Prüfung
      `EXPIRED`, Mandant deaktiviert, Audit, Sperrmarker), Hinweise und automatische
      Ausweisanforderungen über die App-Rolle im SYSTEM-Kontext des Tenants
      (Row-Level-Security) statt über die Owner-Verbindung mit BYPASSRLS. Bei der
      Owner-Verbindung bleiben die mandantenübergreifende Liste offener Sperrmarker
      (nur IDs) und die Zählung der Dokumente in der GwG-Löschprüfung, weil RLS
      Dokumente von Mandatsartefakten verbirgt, die diese Prüfung zählen muss.
      Stufen, Fristen und Empfänger bleiben unverändert; eine PostgreSQL-Suite
      belegt das und dass Prüfungen fremder Tenants unsichtbar bleiben. Keine
      fachliche Freigabe.
    tests:
      - apps/worker/src/jobs/__tests__/gwg-expiry-check-db.test.ts
      - apps/worker/src/jobs/__tests__/gwg-expiry-check.test.ts
    reviewer: Claude (automatisierter technischer Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20261007-029
    date: '2026-10-07'
    paths:
      - apps/worker/src/jobs/reminders-daily.ts
    rule_ids:
      - ACCESS-NOTIFICATION-RECIPIENT-001
      - REMINDER-TICKET-001
      - TAX-CONTROL-STATUS-001
      - TAX-DEADLINE-AUTOREQUEST-001
      - TAX-NOTICE-APPEAL-001
    reason: >-
      Die täglichen Erinnerungen (`reminders-daily`) lesen Einspruchsfristen,
      fällige Erinnerungen und überfällige Ordner und schreiben die Hinweise je
      Block (Sperren, Nachprüfung, Zugriffsfilter, Einfügen) über die App-Rolle im
      SYSTEM-Kontext des Tenants (Row-Level-Security) statt über die
      Owner-Verbindung mit BYPASSRLS; nur die Tenant-Liste bleibt auf der
      Owner-Verbindung. Kandidaten, Empfänger, Tagesidempotenz und die
      P-15-Blockgrenzen bleiben unverändert; PostgreSQL-Suiten belegen das und dass
      Erinnerungen fremder Tenants unsichtbar bleiben. Keine fachliche Freigabe.
    tests:
      - apps/worker/src/jobs/__tests__/reminders-daily-app-role-db.test.ts
      - apps/worker/src/jobs/__tests__/reminders-daily.test.ts
    reviewer: Claude (automatisierter technischer Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20261007-028
    date: '2026-10-07'
    paths:
      - apps/worker/src/jobs/workflow-auto-resume.ts
    rule_ids:
      - WORKFLOW-LIFECYCLE-001
    reason: >-
      Die automatische Wiederaufnahme pausierter Workflows (`workflow-auto-resume`)
      setzt fällige Instanzen samt Abgleich und Audit-Ereignis über die App-Rolle im
      SYSTEM-Kontext des Tenants (Row-Level-Security) statt über die
      Owner-Verbindung mit BYPASSRLS fort; die mandantenübergreifende
      Kandidatensuche (nur ID und Tenant) bleibt auf der Owner-Verbindung.
      Fälligkeit, Modulschalter und Audit-Ereignis bleiben unverändert; eine
      PostgreSQL-Suite belegt das und dass Instanzen fremder Tenants unsichtbar
      bleiben. Keine fachliche Freigabe.
    tests:
      - apps/worker/src/jobs/__tests__/workflow-auto-resume-db.test.ts
      - apps/worker/src/jobs/__tests__/workflow-auto-resume.test.ts
    reviewer: Claude (automatisierter technischer Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20261007-027
    date: '2026-10-07'
    paths:
      - apps/worker/src/jobs/poa-expiry-check.ts
    rule_ids:
      - ACCESS-NOTIFICATION-RECIPIENT-001
      - POA-LIFECYCLE-001
    reason: >-
      Der Vollmachtsablauf (`poa-expiry-check`) sucht unterschriebene Vollmachten
      und setzt sie samt Audit-Ereignis, Auflösung der Ablaufwarnung und
      Benachrichtigungen über die App-Rolle im SYSTEM-Kontext des Tenants
      (Row-Level-Security) statt über die Owner-Verbindung mit BYPASSRLS auf
      `EXPIRED` bzw. kündigt den Ablauf an; nur die Tenant-Liste bleibt auf der
      Owner-Verbindung. Fristen, Statusübergang und Empfänger bleiben unverändert;
      eine PostgreSQL-Suite belegt das und dass Vollmachten fremder Tenants
      unsichtbar bleiben. Keine fachliche Freigabe.
    tests:
      - apps/worker/src/jobs/__tests__/poa-expiry-atomicity.test.ts
      - apps/worker/src/jobs/__tests__/poa-expiry-check-db.test.ts
      - apps/worker/src/jobs/__tests__/poa-expiry-check.test.ts
    reviewer: Claude (automatisierter technischer Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20261007-026
    date: '2026-10-07'
    paths:
      - apps/worker/src/jobs/invoice-overdue-check.ts
    rule_ids:
      - ACCESS-NOTIFICATION-RECIPIENT-001
      - INV-DUE-OVERDUE-001
    reason: >-
      Die Prüfung überfälliger Rechnungen (`invoice-overdue-check`) sucht versendete
      Rechnungen und setzt sie samt Audit-Ereignis und Benachrichtigung über die
      App-Rolle im SYSTEM-Kontext des Tenants (Row-Level-Security) statt über die
      Owner-Verbindung mit BYPASSRLS auf `OVERDUE`; nur die mandantenübergreifende
      Tenant-Liste bleibt auf der Owner-Verbindung. Fälligkeitslogik, Empfänger
      (einschließlich Ersatzempfänger) und Idempotenz bleiben unverändert; eine
      PostgreSQL-Suite belegt das und dass Rechnungen fremder Tenants unsichtbar und
      unverändert bleiben. Keine fachliche Freigabe.
    tests:
      - apps/worker/src/jobs/__tests__/invoice-overdue-check-db.test.ts
      - apps/worker/src/jobs/__tests__/invoice-overdue-check.test.ts
    reviewer: Claude (automatisierter technischer Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20261007-025
    date: '2026-10-07'
    paths:
      - apps/worker/src/jobs/risk-analyse-llm.ts
    rule_ids:
      - RISK-AI-SUGGESTION-001
      - RISK-ARCHIVE-SNAPSHOT-001
    reason: >-
      Die KI-Anreicherung von Risikoanalysen (`risk-analyse-llm`) liest den
      Sachverhalt unter der Analysesperre und ergänzt Markierungen, `llmEnrichedAt`
      und das Audit-Ereignis über die App-Rolle im SYSTEM-Kontext des Tenants
      (Row-Level-Security) statt über die Owner-Verbindung mit BYPASSRLS.
      Archivschutz und expliziter Tenant-Filter bleiben; ergänzt werden weiterhin
      nur neue Markierungen. Eine PostgreSQL-Suite belegt das und dass Analysen
      fremder Tenants unsichtbar und unverändert bleiben. Keine fachliche Freigabe.
    tests:
      - apps/worker/src/jobs/__tests__/risk-analyse-llm-db.test.ts
      - apps/worker/src/jobs/__tests__/risk-analyse-llm.test.ts
    reviewer: Claude (automatisierter technischer Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20261007-024
    date: '2026-10-07'
    paths:
      - apps/worker/src/jobs/reminder-done-notify.ts
    rule_ids:
      - REMINDER-TICKET-001
    reason: >-
      Die Erledigt-Benachrichtigung zu Erinnerungen (`reminder-done-notify`) sperrt
      und liest die Erinnerung, prüft den Mandantenzugriff des Empfängers und
      schreibt die Benachrichtigung über die App-Rolle im SYSTEM-Kontext des Tenants
      (Row-Level-Security) statt über die Owner-Verbindung mit BYPASSRLS. Dieselben
      Zeilen werden gelesen und dieselbe Benachrichtigung geschrieben; eine
      PostgreSQL-Suite belegt das und dass Erinnerungen fremder Tenants auch mit
      ihrer ID im Job unsichtbar bleiben. Keine fachliche Freigabe.
    tests:
      - apps/worker/src/jobs/__tests__/reminder-done-notify-db.test.ts
      - apps/worker/src/jobs/__tests__/reminder-done-notify.test.ts
    reviewer: Claude (automatisierter technischer Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20261007-023
    date: '2026-10-07'
    paths:
      - apps/web/src/app/api/portal/interactions/[id]/document/route.ts
      - apps/web/src/app/api/portal/logout/route.ts
      - apps/web/src/app/api/staff/gwg/identity-source/route.ts
      - apps/web/src/app/api/staff/mailbox/oauth/route.ts
      - apps/web/src/app/gwg-onboarding/__tests__/actions-expiry.test.ts
      - apps/web/src/app/gwg-onboarding/actions.ts
      - apps/web/src/app/portal/(protected)/forms/[id]/actions.ts
      - apps/web/src/app/staff/(protected)/clients/[id]/elster/actions.ts
      - apps/web/src/app/staff/(protected)/clients/[id]/subsumtion/actions.ts
      - apps/web/src/app/staff/(protected)/clients/onboarding/[id]/actions.ts
      - apps/web/src/app/staff/(protected)/poa/sign-actions.ts
      - apps/web/src/server/auth/magic-link.ts
      - apps/web/src/server/compliance/verfahrensdoku.ts
      - apps/web/src/server/documents/__tests__/delivery.test.ts
      - apps/web/src/server/documents/delivery.ts
      - apps/web/src/server/forms/revision-download.ts
      - apps/web/src/server/gwg-onboarding/service.ts
      - apps/web/src/server/payroll/download.ts
      - apps/web/src/server/rate-limit/index.ts
      - apps/web/src/server/settings/quantenlos.ts
    rule_ids:
      - ACCESS-STAFF-PERMISSION-001
      - ACCESS-TENANT-RLS-001
      - AUDIT-HASH-CHAIN-001
      - DOC-PORTAL-SHARING-001
      - DOC-UPLOAD-JOURNAL-001
      - DOC-VERSION-IMMUTABILITY-001
      - FORM-PRESUBMIT-UPLOAD-001
      - FORM-SCHEMA-SNAPSHOT-001
      - GOBD-VERFAHRENSDOKU-001
      - GWG-OCR-ASSIST-001
      - GWG-SELF-ONBOARDING-001
      - MAIL-INBOX-001
      - PAYROLL-INTAKE-001
      - POA-LIFECYCLE-001
      - POA-SIGNING-CONFIRMATION-001
      - POA-SIGNING-SNAPSHOT-001
      - REMINDER-TICKET-001
      - REQ-LIFECYCLE-001
      - RISK-ARCHIVE-SNAPSHOT-001
      - TAX-MASTER-DATA-001
      - TAX-NOTICE-DECISION-001
      - YEAR-END-CAMPAIGN-001
    reason: >-
      Bisher stillschweigend verworfene Fehler werden protokolliert, mit Request-ID
      und ohne personenbezogene Daten (u. a. GwG-Onboarding-Tokenprüfungen,
      `lastLoginAt`-Update im Portal, Sperrzähler und Rate-Limit, Abmeldung,
      Zugriffsprotokoll und Vorschau von Dokumenten, Formular-, Lohn-, Bescheid- und
      Vollmachtsdownloads, Postfach-OAuth). Erwartete 404 bei Formularrevisionen
      erhalten eine eigene Fehlerklasse und bleiben ohne Log. Nutzerseitige
      Ergebnisse, Meldungen, Statuscodes und fachliche Abläufe bleiben unverändert.
      Keine fachliche Freigabe.
    tests:
      - apps/web/src/app/gwg-onboarding/__tests__/actions-expiry.test.ts
      - apps/web/src/server/auth/__tests__/lockout.test.ts
      - apps/web/src/server/auth/__tests__/magic-link.test.ts
      - apps/web/src/server/documents/__tests__/delivery.test.ts
      - apps/web/src/server/forms/__tests__/revision-download.test.ts
      - apps/web/src/server/payroll/__tests__/action-result.test.ts
      - apps/web/src/server/rate-limit/__tests__/reset-rate-limit.test.ts
    reviewer: Claude (automatisierter technischer Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20261007-022
    date: '2026-10-07'
    paths:
      - packages/db/prisma/migrations/20261007140000_app_role_lock_timeout/migration.sql
    rule_ids:
      - ACCESS-TENANT-RLS-001
    reason: >-
      Migration `20261007140000` setzt für `taxtronik_app` in der App-Datenbank
      `lock_timeout = '5s'` (gleich der Pool-Wartezeit, unter Transaktions- und
      Statement-Timeout). Eine App-Anweisung, die länger auf eine Sperre wartet,
      bricht mit SQLSTATE 55P03 ab, statt eine Pool-Verbindung zu belegen; Owner-
      und Migrationsrolle bleiben ohne Grenze. Rechte, RLS und Tenant-Isolation
      bleiben unverändert. Keine fachliche Freigabe.
    tests:
      - packages/db/src/__tests__/app-session-limits.test.ts
    reviewer: Claude (automatisierter technischer Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20261007-021
    date: '2026-10-07'
    paths:
      - apps/web/src/instrumentation.ts
    rule_ids:
      - ACCESS-TENANT-RLS-001
    reason: >-
      `instrumentation.ts` registriert zusätzlich `onRequestError`, das unbehandelte
      Fehler mit Request-ID, Routenmuster und Digest protokolliert (ohne konkreten
      Pfad, weil die Query Einmal-Tokens tragen kann). Die bestehende
      Startinitialisierung, Zugriffsschutz, Sitzungen und Tenant-Isolation bleiben
      unverändert; die Änderung ergänzt nur Protokollierung. Keine fachliche
      Freigabe.
    tests:
      - apps/web/src/__tests__/instrumentation.test.ts
      - apps/web/src/server/__tests__/log-request-error.test.ts
    reviewer: Claude (automatisierter technischer Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20261007-020
    date: '2026-10-07'
    paths:
      - apps/web/src/app/staff/(protected)/documents/__tests__/page-labels.test.tsx
      - apps/web/src/app/staff/(protected)/documents/page.tsx
    rule_ids:
      - DOC-RETENTION-CLASS-001
      - DOC-VERSION-IMMUTABILITY-001
    reason: >-
      Die Dokumentablage nutzt für ihre Einstiegsebenen die gemeinsamen
      Bezeichnungen (`DOCUMENT_SCOPE_LABELS`) statt einer eigenen Tabelle; sichtbare
      Texte bleiben gleich. Der Löschdialog bestimmt den Aufbewahrungshinweis über
      `documentTier()` statt über das Namenspräfix der Klassifikation. Löschbarkeit,
      Aufbewahrung und Zugriffsrechte bleiben unverändert. Keine fachliche Freigabe.
    tests:
      - apps/web/src/app/staff/(protected)/documents/__tests__/page-labels.test.tsx
    reviewer: Claude (automatisierter technischer Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20261007-019
    date: '2026-10-07'
    paths:
      - apps/web/src/app/api/staff/documents/[id]/new-version/commit/__tests__/route-poa-lock.test.ts
      - apps/web/src/app/api/staff/documents/[id]/new-version/commit/route.ts
      - apps/web/src/app/api/staff/documents/commit/__tests__/route-toctou.test.ts
      - apps/web/src/app/api/staff/documents/commit/route.ts
      - apps/web/src/server/documents/__tests__/upload-helpers.test.ts
      - apps/web/src/server/documents/upload-helpers.ts
    rule_ids:
      - DOC-OBJECT-LOCK-001
      - DOC-RETENTION-CLASS-001
      - DOC-UPLOAD-JOURNAL-001
      - DOC-VERSION-IMMUTABILITY-001
      - REMINDER-TICKET-001
    reason: >-
      Upload-Fehler bei Staff-Upload, neuer Version, Wissensanhang und
      Mandantenposteingang werden nach Fehlerklasse (`UploadRejectedError`,
      `StoredObjectError`, `UploadValidationError`, `GwgEvidenceLockedError`) statt
      nach Meldungstext eingeordnet; die GwG-Sperre einer neuen Version liest die
      Zuordnung nach der Zeilensperre selbst, der Trigger bleibt als
      Datenbanksicherung. Meldungen, Statuscodes, Journal- und Sperrlogik bleiben
      unverändert; fremde Fehler mit passendem Textanfang gelten nicht mehr als
      Ablehnung. Keine fachliche Freigabe.
    tests:
      - apps/web/src/app/api/staff/documents/commit/__tests__/route-toctou.test.ts
      - apps/web/src/app/api/staff/documents/[id]/new-version/commit/__tests__/route-poa-lock.test.ts
      - apps/web/src/server/documents/__tests__/upload-helpers.test.ts
      - apps/web/src/app/api/portal/inbox/batches/[id]/files/__tests__/route.test.ts
    reviewer: Claude (automatisierter technischer Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20261007-018
    date: '2026-10-07'
    paths:
      - apps/web/src/app/staff/(protected)/documents/__tests__/acknowledge-button.test.tsx
      - apps/web/src/app/staff/(protected)/documents/__tests__/restore-gwg.test.ts
      - apps/web/src/app/staff/(protected)/documents/__tests__/retag-race.test.ts
      - apps/web/src/app/staff/(protected)/documents/acknowledge-button.tsx
      - apps/web/src/app/staff/(protected)/documents/actions.ts
      - apps/web/src/app/staff/(protected)/documents/folder-actions.ts
      - apps/web/src/server/documents/retag.ts
    rule_ids:
      - DOC-PORTAL-SHARING-001
      - DOC-VERSION-IMMUTABILITY-001
    reason: >-
      Drei Einzel-Actions ohne Aufrufer (`softDeleteDocumentAction`,
      `retagDocumentAction`, `moveFolderAction`) entfallen; ihre Tests laufen über die
      Sammelaktionen bzw. den Dienst. Die Empfangsbestätigung lädt die Seite nur
      noch einmal neu und setzt bei Ablehnung den gespeicherten Stand zurück.
      Freigabe, Bestätigung, Versionierung und Zugriffsprüfung der Dokumente bleiben
      unverändert. Keine fachliche Freigabe.
    tests:
      - apps/web/src/app/staff/(protected)/documents/__tests__/acknowledge-button.test.tsx
      - apps/web/src/app/staff/(protected)/documents/__tests__/restore-gwg.test.ts
      - apps/web/src/app/staff/(protected)/documents/__tests__/retag-race.test.ts
    reviewer: Claude (automatisierter technischer Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20261007-017
    date: '2026-10-07'
    paths:
      - apps/web/src/server/documents/__tests__/resumable-upload.test.ts
      - apps/web/src/server/documents/resumable-upload.ts
      - apps/web/src/server/gwg/identity-pdf-pages.ts
      - packages/db/prisma/migrations/20261007160000_document_version_pdf_page_count_checked/migration.sql
      - packages/db/prisma/schema.prisma
    rule_ids:
      - DOC-UPLOAD-JOURNAL-001
      - GWG-IDENTIFICATION-EVIDENCE-001
    reason: >-
      Fortsetzbare Uploads (übernommene Posteingangsanlagen, Postfach-Import mit
      GwG-Dokumenttyp) zählen die Seiten von GWG_EVIDENCE-PDFs beim Vorbereiten der
      Bytes außerhalb jeder Transaktion mit demselben Parser und denselben Grenzen
      wie bisher; ein täglicher, idempotenter Backfill-Job (App-Rolle, Batches,
      Laufzeitbudget) trägt die Seitenzahl älterer Versionen nach und vermerkt den
      Versuch in `document_version.pdf_page_count_checked_at`. Prüfregeln,
      Seitengrenzen und Ergebnisse der GwG-Prüfung bleiben unverändert. Keine
      fachliche Freigabe.
    tests:
      - apps/web/src/server/documents/__tests__/resumable-upload.test.ts
      - apps/worker/src/jobs/__tests__/pdf-page-count-backfill.test.ts
      - apps/worker/src/jobs/__tests__/pdf-page-count-backfill-db.test.ts
      - packages/db/src/__tests__/document-version-pdf-page-count.test.ts
    reviewer: Claude (automatisierter technischer Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20261007-016
    date: '2026-10-07'
    paths:
      - apps/web/src/server/mandate-expansion/service.ts
    rule_ids:
      - MANDATE-STRUCTURE-001
      - WORKFLOW-DEPENDENCY-001
    reason: >-
      Die Abhängigkeitsübersicht der Workflows lädt die sichtbaren Mandate nicht
      mehr als Liste der ersten 1.000 (nach Name), sondern wendet dieselbe
      Sichtbarkeitsregel (Tenant, Mandantenzugriff, nicht anonymisiert) als
      Relationsfilter in der Datenbank an. Sichtbarkeit, Rückgabeform und die
      Begrenzung auf die jüngsten 1.000 Schritte bleiben unverändert; ab dem
      1.001. Mandat fehlen keine Schritte mehr. Keine fachliche Freigabe.
    tests:
      - apps/web/src/server/auth/__tests__/client-access-filter-db.test.ts
    reviewer: Claude (automatisierter technischer Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20261007-015
    date: '2026-10-07'
    paths:
      - apps/web/src/app/staff/(protected)/admin/dsgvo/__tests__/actions.test.ts
      - apps/web/src/app/staff/(protected)/clients/[id]/elster/actions.ts
      - apps/web/src/app/staff/(protected)/clients/[id]/reminders/actions.ts
      - apps/web/src/app/staff/(protected)/tax-deadlines/__tests__/actions.test.ts
    rule_ids:
      - REMINDER-TICKET-001
      - TAX-CONTROL-STATUS-001
      - TAX-DEADLINE-AUTOREQUEST-001
      - TAX-MASTER-DATA-001
    reason: >-
      Reine Meldungsänderung (C7): Die Feldschemata liefern deutsche Standardmeldungen
      je Parse (kein globaler Zod-Locale); ELSTER-Kontoabfrage und Wiedervorlagen
      erhalten feldspezifische Meldungen für Jahr, Datum TTMMJJJJ und
      Fälligkeitsdatum und zeigen Feldfehler am Feld. Akzeptierte Eingaben, Prüfungen,
      Fristen- und Wiedervorlagelogik bleiben unverändert; zwei Tests erwarten die
      deutschen statt der englischen Texte. Keine fachliche Freigabe.
    tests:
      - apps/web/src/server/actions/__tests__/form-data.test.ts
      - apps/web/src/app/staff/(protected)/__tests__/form-field-errors.test.tsx
    reviewer: Claude (automatisierter technischer Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20261007-014
    date: '2026-10-07'
    paths:
      - apps/web/src/app/gwg-onboarding/wizard-steps.tsx
      - apps/web/src/app/staff/(protected)/clients/[id]/gwg/beneficial-owner-form.tsx
      - apps/web/src/app/staff/(protected)/clients/[id]/gwg/evidence-form-toggle.tsx
      - apps/web/src/app/staff/(protected)/clients/[id]/gwg/gwg-page-evidence.tsx
      - apps/web/src/app/staff/(protected)/clients/[id]/gwg/gwg-page-overview.tsx
      - apps/web/src/app/staff/(protected)/clients/[id]/gwg/gwg-page-status.tsx
      - apps/web/src/app/staff/(protected)/clients/[id]/gwg/identity-document-review.tsx
      - apps/web/src/app/staff/(protected)/clients/[id]/gwg/invite-section.tsx
      - apps/web/src/app/staff/(protected)/clients/[id]/gwg/start-check-cycle-form.tsx
      - apps/web/src/app/staff/(protected)/clients/[id]/notices/new/page.tsx
      - apps/web/src/app/staff/(protected)/clients/[id]/subsumtion/editor-toolbar.tsx
      - apps/web/src/app/staff/(protected)/clients/[id]/subsumtion/new-marking-panel.tsx
      - apps/web/src/app/staff/(protected)/clients/[id]/subsumtion/norm-ref-editor.tsx
      - apps/web/src/app/staff/(protected)/clients/[id]/subsumtion/research-results-block.tsx
      - apps/web/src/app/staff/(protected)/clients/[id]/subsumtion/research-view.tsx
      - apps/web/src/app/staff/(protected)/reminders/[id]/ticket-context.tsx
      - apps/web/src/components/gwg/identity-capture.tsx
    rule_ids:
      - DSGVO-CONSENT-SNAPSHOT-001
      - GWG-BENEFICIAL-OWNERS-001
      - GWG-IDENTIFICATION-EVIDENCE-001
      - GWG-OCR-ASSIST-001
      - GWG-REPRESENTATIVE-AUTHORITY-001
      - GWG-RETENTION-DESTRUCTION-001
      - GWG-REVERIFICATION-VALIDITY-001
      - GWG-SELF-ONBOARDING-001
      - REMINDER-TICKET-001
      - TAX-NOTICE-APPEAL-001
      - TAX-NOTICE-DATARETRIEVAL-001
    reason: >-
      Reine Darstellungsänderung (C6): Tailwind-Klassen ohne erzeugtes CSS
      (`bg-subtle`, `border-border-subtle`, `text-brand`, `text-danger` u. a.) sind
      auf vorhandene Design-Tokens umgestellt; Statustexte nutzen Tokens mit
      mindestens 4,5:1 Kontrast im Dark Mode. Betroffen sind nur `className`-Werte in
      GwG-, Onboarding-, Bescheid-, Subsumtions- und Wiedervorlagen-Komponenten;
      Daten, Validierung, Aktionen, Zustände und Texte bleiben unverändert. Keine
      fachliche Freigabe.
    tests:
      - apps/web/src/app/__tests__/tailwind-classes.test.ts
      - apps/web/src/app/__tests__/dark-mode-tokens.test.ts
      - apps/web/src/app/__tests__/css-important.test.ts
    reviewer: Claude (automatisierter technischer Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20261007-013
    date: '2026-10-07'
    paths:
      - apps/web/src/server/audit/labels.ts
      - apps/web/src/server/inbox/client-notification.ts
    rule_ids:
      - TCMS-SAMPLE-PROOF-001
      - ACCESS-NOTIFICATION-RECIPIENT-001
      - AUDIT-HASH-CHAIN-001
      - PORTAL-INBOX-SUBMISSION-001
    reason: >-
      Termine lassen sich im Kanzleikalender bearbeiten und absagen (Status
      CANCELLED statt Löschen, auditiert als `appointment.cancel`; neues Label, das
      historische `appointment.delete` bleibt lesbar). In der Mandantenpost zeigt der
      Thread „Erneut senden“ an Kanzleiantworten, deren letzter Versandversuch
      sicher wiederholbar gescheitert ist; `retryableInboxClientMailsTx` liest dafür
      das Versandjournal, die bestehende Retry-Action prüft unter ihrer Sperre
      erneut. Empfängerauflösung, Wiederholungslogik, Hashkette und
      Portal-Posteingang bleiben unverändert. Keine fachliche Freigabe; ob Mandanten
      bei Änderung oder Absage eine Mail erhalten, ist offen.
    tests:
      - apps/web/src/app/staff/(protected)/calendar/__tests__/appointment-actions.test.tsx
      - apps/web/src/server/inbox/__tests__/client-notification.test.ts
    reviewer: Claude (automatisierter technischer Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20261007-012
    date: '2026-10-07'
    paths:
      - apps/web/src/app/staff/(protected)/clients/[id]/gwg/__tests__/page-render.test.tsx
      - apps/web/src/app/staff/(protected)/clients/[id]/gwg/gwg-page-activation-mail.tsx
      - apps/web/src/app/staff/(protected)/clients/[id]/gwg/gwg-page-data.ts
      - apps/web/src/app/staff/(protected)/clients/[id]/gwg/page.tsx
      - apps/web/src/server/audit/labels.ts
      - packages/db/prisma/migrations/20261007120100_mail_outbox_resend/migration.sql
    rule_ids:
      - GWG-SELF-ONBOARDING-001
      - GWG-ACTIVATION-GATE-001
      - ACCESS-STAFF-PERMISSION-001
      - ACCESS-TENANT-RLS-001
      - AUDIT-HASH-CHAIN-001
    reason: >-
      An den Zustellstatus-Zeilen fehlgeschlagener (FAILED) oder unklarer (UNKNOWN)
      Mandanten-Mails gibt es „Erneut senden“: berechtigt wie die auslösende Aktion,
      mit Mandantenzugriff und bei GwG-Mails Berufsträger-Rolle, bei UNKNOWN mit
      Rückfrage, auditiert (`mail_outbox.resend`/`.resend_skipped`). Die Funktion
      `app.mail_outbox_resend` (Migration 20261007120100) stellt den Auftrag mit
      vollem Versuchsbudget wieder in die Warteschlange oder beendet ihn nach der
      Aktualitätsprüfung als SKIPPED; die App-Rolle erhält weiterhin kein UPDATE.
      Abweichend von FK-EXC-20261006-014 bleibt der verschlüsselte Inhalt solcher
      Aufträge (bei GwG-Einladungen einschließlich Link) bis zu 30 Tage nach dem
      Endstatus erhalten und wird danach, bei anonymisierten Mandanten sofort,
      gelöscht. Die GwG-Seite zeigt den Status der Freischaltungsmail, der Kalender
      den der Terminentscheidung. Keine fachliche Freigabe; die 30-Tage-Frist ist
      eine offene Betriebsentscheidung.
    tests:
      - apps/web/src/server/mail/__tests__/resend.test.ts
      - apps/web/src/server/mail/__tests__/resend-actions.test.ts
      - apps/web/src/app/staff/(protected)/clients/[id]/gwg/__tests__/page-render.test.tsx
      - packages/db/src/__tests__/mail-outbox-rls.test.ts
    reviewer: Claude (automatisierter technischer Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20261007-011
    date: '2026-10-07'
    paths:
      - packages/db/prisma/migrations/20261007120000_mail_outbox_skipped/migration.sql
      - packages/db/prisma/schema.prisma
    rule_ids:
      - GWG-SELF-ONBOARDING-001
      - GWG-ACTIVATION-GATE-001
      - REQ-LIFECYCLE-001
      - INV-LIFECYCLE-FREEZE-001
      - ACCESS-TENANT-RLS-001
    reason: >-
      Die Mail-Outbox erhält den Endstatus SKIPPED. Vor jedem Versand und jeder
      Wiederholung prüft der Worker im selben Tenant-Transaktionsclient je Zweck, ob
      der auslösende Vorgang noch aktuell ist (Rechnung im Portal sichtbar, Übergabe
      bereit, Anforderung offen, GwG-Prüfung freigegeben und Mandant aktiv,
      Einladung offen und nicht abgelaufen, Termin weder abgesagt noch verschoben,
      Formular nicht eingereicht, Mandant nicht anonymisiert). Überholte Aufträge
      enden ohne SMTP-Kontakt mit Grund; Inhalt und Geheimnis werden geleert. Inhalt,
      Empfänger und Auslöser der Mails bleiben unverändert. Keine fachliche Freigabe.
    tests:
      - packages/mail/src/__tests__/outbox-relevance.test.ts
      - apps/worker/src/jobs/__tests__/mail-outbox.test.ts
      - apps/worker/src/jobs/__tests__/mail-outbox-db.test.ts
      - packages/db/src/__tests__/mail-outbox-rls.test.ts
    reviewer: Claude (automatisierter technischer Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20261007-010
    date: '2026-10-07'
    paths:
      - apps/web/src/app/api/staff/invoices/[id]/xrechnung/__tests__/route.test.ts
      - apps/web/src/app/api/staff/invoices/[id]/xrechnung/route.ts
      - apps/web/src/app/api/staff/invoices/[id]/zugferd/__tests__/route.test.ts
      - apps/web/src/app/api/staff/invoices/[id]/zugferd/route.ts
      - apps/web/src/app/staff/(protected)/invoices/actions.ts
      - apps/web/src/server/invoicing/__tests__/archive-failure.test.ts
      - apps/web/src/server/invoicing/__tests__/archive.test.ts
      - apps/web/src/server/invoicing/__tests__/invoice-actions.test.ts
      - apps/web/src/server/invoicing/__tests__/zugferd.test.ts
      - apps/web/src/server/invoicing/archive-failure.ts
      - apps/web/src/server/invoicing/archive.ts
      - apps/web/src/server/invoicing/zugferd.ts
    rule_ids:
      - INV-ARCHIVE-EINVOICE-001
      - INV-STORNO-REFERENCE-001
    reason: >-
      Produktentscheidung C5: ZUGFeRD-Rechnungen und Korrekturbelege weisen Zeichen
      außerhalb der eingebetteten Noto Sans (Emoji, CJK) weiterhin ab. `zugferd.ts`
      prüft vor dem Zeichnen genau die gezeichneten Angaben und nennt bis zu zehn
      Zeichen mit Codepunkt und die Felder; Versand und Storno zeigen diese Meldung,
      die Downloadrouten antworten mit 422 `unsupported_text` statt 502. Welche
      Rechnungen abgewiesen werden, Status, Archiv, Nummernvergabe, aktives Original
      und PDF-Inhalt bleiben unverändert. Keine fachliche Freigabe.
    tests:
      - apps/web/src/server/invoicing/__tests__/zugferd.test.ts
      - apps/web/src/server/invoicing/__tests__/archive.test.ts
      - apps/web/src/server/invoicing/__tests__/archive-failure.test.ts
      - apps/web/src/server/invoicing/__tests__/invoice-actions.test.ts
      - apps/web/src/app/api/staff/invoices/[id]/zugferd/__tests__/route.test.ts
      - apps/web/src/app/api/staff/invoices/[id]/xrechnung/__tests__/route.test.ts
    reviewer: Claude (automatisierter technischer Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20261007-009
    date: '2026-10-07'
    paths:
      - packages/db/prisma/schema.prisma
    rule_ids:
      - GWG-REVERIFICATION-VALIDITY-001
      - ACCESS-TENANT-RLS-001
    reason: >-
      Das Prisma-Schema spiegelt die neue Spalte
      `client.portal_session_revocation_pending_at` der Migration
      `20261007100300_client_portal_session_revocation_pending`, mit der der
      GwG-Ablaufjob einen fehlgeschlagenen Widerruf von Portal-Sessions nachholt
      (`GWG-REVERIFICATION-VALIDITY-001`, in diesem Commit fortgeschrieben). Andere
      Modelle, Relationen und Zugriffsregeln des Schemas bleiben unverändert. Keine
      fachliche Freigabe.
    tests:
      - packages/db/src/__tests__/portal-session-revocation-pending.test.ts
      - apps/worker/src/jobs/__tests__/gwg-expiry-check.test.ts
    reviewer: Claude (automatisierter technischer Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20261007-008
    date: '2026-10-07'
    paths:
      - packages/db/prisma/migrations/20261007100100_inbound_attachment_status_check/migration.sql
      - packages/db/prisma/schema.prisma
    rule_ids:
      - MAIL-INBOX-001
    reason: >-
      `inbound_attachment.status` erhält einen CHECK auf die Werte, die IMAP-Abruf
      und Postfach-Archivierung schreiben (PENDING, SCAN_ERROR, BLOCKED, CLEAN,
      IMPORTING, IMPORTED). Abweichende Bestandswerte lassen die Migration mit Wert
      und Anzahl abbrechen. Annahme, Scan, Freigabe und Ablage von Anhängen bleiben
      unverändert; die Datenbank weist nur Werte ab, die der Code nie schreibt.
      `risk_marking.engine_status` bleibt bewusst freier Text. Keine fachliche
      Freigabe.
    tests:
      - packages/db/src/__tests__/status-text-checks.test.ts
    reviewer: Claude (automatisierter technischer Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20261007-007
    date: '2026-10-07'
    paths:
      - .forgejo/workflows/ci.yml
    rule_ids:
      - ASSURANCE-RELEASE-EVIDENCE-001
      - AUDIT-RFC3161-ANCHOR-001
      - AUDIT-VERIFY-ALERT-001
    reason: >-
      Die CI führt zusätzlich `pnpm db:sql:check` im Job upgrade-path nach der
      Migration vom letzten Release und die Node-Tests des Migrations-Ledgers im
      Quality-Job aus. Bestehende Prüfschritte, Release-Nachweise, Zeitstempel- und
      Prüflauf-Schritte bleiben unverändert; die Änderung ergänzt nur Prüfungen.
      Keine fachliche Freigabe.
    tests:
      - packages/db/src/__tests__/sql-sources.test.ts
    reviewer: Claude (automatisierter technischer Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20261007-006
    date: '2026-10-07'
    paths:
      - scripts/check-pnpm-supply-chain.sh
    rule_ids:
      - ACCESS-TENANT-RLS-001
    reason: >-
      Die Soll-Liste der Release-Age-Ausnahmen im Supply-Chain-Guard erhält den
      versionsgebundenen Eintrag source-map-js@1.2.2 (Sicherheitsstand für
      GHSA-68fv-2mgg-jv7q, jünger als die siebentägige Mindestwartezeit). Die
      WebAuthn-, Ketten- und CRL-Prüfungen des Guards sowie Zugriffsschutz und RLS
      bleiben unverändert. Keine fachliche Freigabe.
    tests:
      - packages/crypto/src/__tests__/certificate-path.test.ts
    reviewer: Claude (automatisierter technischer Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20261007-005
    date: '2026-10-07'
    paths:
      - apps/web/src/app/staff/(protected)/clients/[id]/notices/__tests__/notice-transition.test.ts
      - apps/web/src/app/staff/(protected)/clients/[id]/notices/notice-transition.ts
    rule_ids:
      - TAX-CONTROL-STATUS-001
      - TAX-NOTICE-APPEAL-001
    reason: >-
      Die Statusprüfung für die Bestandskraft zählt die Begründung wie die
      Datenbankfunktion app.legal_final_reason_sufficient in Zeichen (Codepoints)
      nach Entfernen des Leerraums am Rand, statt in UTF-16-Einheiten. Eine
      Begründung aus fünf Emoji erhält damit die reguläre Formularmeldung statt
      eines Datenbankfehlers. Mindestlänge, Meldung und Statuslogik bleiben
      unverändert. Keine fachliche Freigabe.
    tests:
      - apps/web/src/app/staff/(protected)/clients/[id]/notices/__tests__/notice-transition.test.ts
    reviewer: Claude (automatisierter technischer Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20261007-004
    date: '2026-10-07'
    paths:
      - apps/web/src/server/gwg/__tests__/services-db.test.ts
      - apps/web/src/server/gwg/invalidated-identity-sets.ts
    rule_ids:
      - GWG-IDENTIFICATION-EVIDENCE-001
      - GWG-BENEFICIAL-OWNERS-001
      - GWG-RISK-REVIEW-001
      - GWG-ACTIVATION-GATE-001
    reason: >-
      Nach dem Ändern einer Person, eines wirtschaftlich Berechtigten oder der
      Angaben zum Rechtsträger gibt der Service die neuen Revisionen der
      entwerteten Ausweissätze zurück. Die Abfrage las die Dokumente ohne
      viewports, obwohl die Satz-Revision sie enthält und die
      Compare-and-set-Prüfung beim Speichern sie lädt; das nächste Speichern des
      Satzes scheiterte deshalb mit „parallel geändert“. Die Abfrage liest viewports
      jetzt mit. Identitätsprüfung, Entwertung und Bestätigungspflicht bleiben
      unverändert. Keine fachliche Freigabe.
    tests:
      - apps/web/src/server/gwg/__tests__/services-db.test.ts
    reviewer: Claude (automatisierter technischer Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20261007-003
    date: '2026-10-07'
    paths:
      - apps/web/src/app/staff/(protected)/admin/settings/branding-actions.ts
      - apps/web/src/app/staff/(protected)/admin/settings/infra-actions.ts
      - apps/web/src/app/staff/(protected)/admin/settings/mail-actions.ts
      - apps/web/src/app/staff/(protected)/admin/settings/modules-actions.ts
    rule_ids:
      - ACCESS-CLIENT-MODE-001
      - AUDIT-HASH-CHAIN-001
    reason: >-
      Alle Einstellungs-Actions (Branding, Infrastruktur, E-Mail-Versand, Module,
      n8n, Signal-Einbettung) laufen über den gemeinsamen Action-Baustein mit
      requireAdmin; 17 Audit-Ereignisse über audit(tx, g, …) mit unverändertem
      Inhalt; die Formulare lesen über parseFormData (Meldungstexte unverändert,
      zusätzlich fieldErrors). Zugriffsmodus-Einstellung, Transaktionen,
      Audit-Kette und revalidierte Pfade bleiben unverändert; ein Datenbankfehler
      beim Speichern erscheint als Meldung „Datenbankfehler.“ statt als
      Fehlerseite, Einstellung und Protokolleintrag werden weiterhin vollständig
      zurückgerollt. Keine fachliche Freigabe.
    tests:
      - apps/web/src/app/staff/(protected)/admin/settings/__tests__/settings-form-parsing.test.ts
      - apps/web/src/server/settings/__tests__/settings-atomicity-db.test.ts
    reviewer: Claude (automatisierter technischer Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20261007-002
    date: '2026-10-07'
    paths:
      - apps/web/src/app/staff/(protected)/documents/__tests__/bulk-actions.test.ts
      - apps/web/src/app/staff/(protected)/documents/__tests__/restore-gwg.test.ts
      - apps/web/src/app/staff/(protected)/documents/__tests__/retag-race.test.ts
      - apps/web/src/app/staff/(protected)/documents/actions.ts
      - apps/web/src/app/staff/(protected)/poa/__tests__/actions.test.ts
      - apps/web/src/app/staff/(protected)/poa/__tests__/create-form.test.ts
      - apps/web/src/app/staff/(protected)/poa/actions.ts
    rule_ids:
      - CLIENT-MANDATE-LIFECYCLE-001
      - DOC-PORTAL-SHARING-001
      - DOC-VERSION-IMMUTABILITY-001
      - POA-LIFECYCLE-001
      - POA-SIGNING-CONFIRMATION-001
      - POA-SIGNING-SNAPSHOT-001
    reason: >-
      Umklassifizierung einzelner Dokumente sowie Vorbelegen, Anlegen und Versenden
      von Vollmachten laufen über den gemeinsamen Action-Baustein (staffAction) mit
      unveränderten Gates (Modul poa, ADMIN/PARTNER mit eigener Meldung nach dem
      Gate); Lösch-, Wiederherstellungs- und Freigabe-Ereignisse der Dokumente über
      audit(tx, g, …); das Vollmachtsformular liest über parseFormData (gleiche
      Gesamtmeldung, zusätzlich fieldErrors). Transaktionen, Audit-Inhalte,
      Versandsnapshot, Meldungen und revalidierte Pfade bleiben unverändert;
      technische Fehler der Zugriffsprüfung erscheinen als Fehlermeldung statt als
      Fehlerseite. Keine fachliche Freigabe.
    tests:
      - apps/web/src/app/staff/(protected)/poa/__tests__/create-form.test.ts
      - apps/web/src/app/staff/(protected)/poa/__tests__/actions.test.ts
      - apps/web/src/app/staff/(protected)/documents/__tests__/retag-race.test.ts
    reviewer: Claude (automatisierter technischer Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20261007-001
    date: '2026-10-07'
    paths:
      - apps/web/src/app/staff/(protected)/clients/[id]/gwg/__tests__/actions.test.ts
      - apps/web/src/app/staff/(protected)/clients/[id]/gwg/__tests__/form-parsing.test.ts
      - apps/web/src/app/staff/(protected)/clients/[id]/gwg/__tests__/invite-actions-access.test.ts
      - apps/web/src/app/staff/(protected)/clients/[id]/gwg/actions.ts
      - apps/web/src/app/staff/(protected)/clients/[id]/gwg/id-document-actions.ts
      - apps/web/src/app/staff/(protected)/clients/[id]/gwg/invite-actions.ts
      - apps/web/src/app/staff/(protected)/clients/[id]/gwg/owner-actions.ts
    rule_ids:
      - GWG-ACTIVATION-GATE-001
      - GWG-BENEFICIAL-OWNERS-001
      - GWG-IDENTIFICATION-EVIDENCE-001
      - GWG-OCR-ASSIST-001
      - GWG-REPRESENTATIVE-AUTHORITY-001
      - GWG-RETENTION-DESTRUCTION-001
      - GWG-REVERIFICATION-VALIDITY-001
      - GWG-RISK-REVIEW-001
      - GWG-SCREENING-001
    reason: >-
      Die verbliebenen handgeschriebenen GwG-Actions (Einreichen, Freigeben,
      Zurückweisen, Einladung) laufen über den gemeinsamen Action-Baustein
      (staffAction); Audit-Ereignisse der Einladung über audit(tx, g, …); die
      Formulare zu Prüfzyklus, Angaben der juristischen Person, Ausweisdokumenten
      und wirtschaftlich Berechtigten lesen ihre Felder über parseFormData.
      Gates, Transaktionskörper (tokenidentisch), n8n-Ereignisse, Meldungen und
      revalidierte Pfade bleiben unverändert (Differenztests über rund 800
      FormData-Varianten je Action). Eingabefehler tragen zusätzlich fieldErrors;
      technische Fehler außerhalb der bisherigen try-Blöcke erscheinen als
      Fehlermeldung statt als Fehlerseite. Keine fachliche Freigabe.
    tests:
      - apps/web/src/app/staff/(protected)/clients/[id]/gwg/__tests__/form-parsing.test.ts
      - apps/web/src/app/staff/(protected)/clients/[id]/gwg/__tests__/actions.test.ts
    reviewer: Claude (automatisierter technischer Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20261006-041
    date: '2026-10-06'
    paths:
      - .forgejo/workflows/ci.yml
    rule_ids:
      - ASSURANCE-RELEASE-EVIDENCE-001
    reason: >-
      Der Qualitäts-Job der CI installiert bei Bedarf shellcheck und prüft
      taxtronik, scripts/*.sh, scripts/ops/*.sh und infra/scripts/*.sh
      (.shellcheckrc, begründete Ausnahmen an der Fundstelle). Release-, Audit- und
      Anker-Nachweise bleiben unverändert. Keine fachliche Freigabe.
    tests:
      - scripts/tests/fachkatalog.test.mjs
    reviewer: Claude (automatisierter technischer Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20261006-040
    date: '2026-10-06'
    paths:
      - scripts/check-pnpm-supply-chain.sh
    rule_ids:
      - ACCESS-TENANT-RLS-001
    reason: >-
      Die CRL- und Zertifikatskettenhärtung der Hardware-Anmeldung liegt nicht mehr
      als versionsgebundener Patch auf @simplewebauthn/server, sondern als eigener
      Code (@taxtronik/crypto/certificate-path; Attestationsketten in der Web-App,
      MDS-Signaturkette im Worker gegen gepinnte GlobalSign-Wurzeln). Die
      Bibliothek läuft ungepatcht in der weiterhin exakt gepinnten Version 13.3.3,
      erhält keine Wurzelzertifikate mehr und greift nicht selbst aufs Netz zu.
      Das Supply-Chain-Gate prüft weiter die exakte Version und statt der
      Patch-Marker die Härtungs-Marker im Repository-Code. Prüfsemantik
      (fail-closed, Ausstellerbindung, Pfadlänge, Sperrlisten) unverändert;
      Sperrlisten werden erst nach erfolgreicher Signaturprüfung geladen. Der
      Umsetzungstext von ACCESS-TENANT-RLS-001 nennt noch Patch- und
      Patch-Hash-Prüfungen und ist vom Regelverantwortlichen nachzuziehen. Keine
      fachliche Freigabe.
    tests:
      - packages/crypto/src/__tests__/certificate-path.test.ts
      - apps/web/src/server/auth/__tests__/webauthn-attestation.test.ts
      - apps/web/src/server/auth/__tests__/webauthn-library-contract.test.ts
    reviewer: Claude (automatisierter technischer Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20261006-039
    date: '2026-10-06'
    paths:
      - .forgejo/workflows/ci.yml
    rule_ids:
      - ASSURANCE-RELEASE-EVIDENCE-001
    reason: >-
      Der Qualitäts-Job der CI installiert vor den Operator-CLI-Tests bei Bedarf
      openssh-client, weil die Signaturtests des Source-Updates (S-04) ssh-keygen
      brauchen und in CI Pflicht sind. Release-, Audit- und Anker-Nachweise bleiben
      unverändert. Keine fachliche Freigabe.
    tests:
      - scripts/tests/fachkatalog.test.mjs
    reviewer: Claude (automatisierter technischer Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20261006-038
    date: '2026-10-06'
    paths:
      - .forgejo/workflows/ci.yml
      - apps/web/src/app/staff/(protected)/documents/__tests__/bulk-actions-db.test.ts
      - packages/evidence/src/__tests__/anchor-schedule-db.test.ts
      - packages/evidence/src/__tests__/verify-checkpoint-db.test.ts
    rule_ids:
      - ASSURANCE-RELEASE-EVIDENCE-001
      - AUDIT-VERIFY-ALERT-001
      - AUDIT-RFC3161-ANCHOR-001
      - DOC-PORTAL-SHARING-001
      - DOC-VERSION-IMMUTABILITY-001
    reason: >-
      Die Web-, Worker- und Evidence-DB-Suiten der CI (einschließlich Mandats-Suite
      und E2E-Webserver) verbinden ihren Owner-Client wie die Container als
      taxtronik_owner; Migrationen, Ledger-, Drift- und RLS-Gates und die
      packages/db-Suite behalten den Superuser. Der Restore-Job prüft zusätzlich auf
      PostgreSQL 18 den Drill-Pfad (Dump als Owner, Restore als Drill-Rolle,
      gleiche Zeilenzahlen). Zwei Test-Hilfen, die Superuser-Details nutzten
      (Lock-Warten über pg_stat_activity, Manipulations-Fixtures der
      Evidence-Tests), arbeiten jetzt ohne diese. Geprüftes Verhalten, Audit-Kette,
      Anker und Release-Nachweise bleiben unverändert. Keine fachliche Freigabe.
    tests:
      - packages/evidence/src/__tests__/verify-checkpoint-db.test.ts
      - packages/evidence/src/__tests__/anchor-schedule-db.test.ts
      - apps/web/src/app/staff/(protected)/documents/__tests__/bulk-actions-db.test.ts
    reviewer: Claude (automatisierter technischer Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20261006-037
    date: '2026-10-06'
    paths:
      - apps/worker/src/jobs/backup-drill.ts
      - apps/worker/src/jobs/dsgvo-retention.ts
      - packages/db/prisma/migrations/20261006160000_owner_role_least_privilege/migration.sql
      - scripts/release/smoke-release-images.sh
    rule_ids:
      - ACCESS-TENANT-RLS-001
      - AUDIT-HASH-CHAIN-001
      - AUDIT-ARCHIVE-001
      - BACKUP-DRILL-INTEGRITY-001
      - DSGVO-OPERATIONAL-RETENTION-001
      - TAX-DEADLINE-AUTOREQUEST-001
      - ASSURANCE-RELEASE-EVIDENCE-001
    reason: >-
      Web-App und Worker verbinden sich nicht mehr als PostgreSQL-Superuser, sondern
      als neue Rolle taxtronik_owner (NOSUPERUSER, NOCREATEDB, NOCREATEROLE,
      NOREPLICATION, BYPASSRLS; Migration 20261006160000): Sie umgeht RLS wie
      bisher, darf aber nur Daten lesen und schreiben; Audit-Tabellen sind für sie
      nur anfügbar. Die Bereinigung der Steuerfrist-Anforderungsverweise im
      DSGVO-Lauf passierte bisher einen Trigger nur, weil die Verbindung
      Tabelleneigentümer war; sie nutzt jetzt die mandantengebundene Funktion
      app.purge_tax_deadline_request_links mit denselben Zeilen und Ergebnissen.
      Der Restore-Drill läuft als eigene Rolle taxtronik_drill und lässt nur die
      DEFAULT-ACL-Einträge des Dumps aus. RLS-Semantik, Aufbewahrungsfristen,
      Drill-Integritätsprüfung und Release-Smoke-Ablauf bleiben unverändert. Keine
      fachliche Freigabe.
    tests:
      - packages/db/src/__tests__/owner-role-privileges.test.ts
      - apps/worker/src/jobs/__tests__/backup-drill.test.ts
      - apps/worker/src/jobs/__tests__/dsgvo-retention.test.ts
    reviewer: Claude (automatisierter technischer Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20261006-036
    date: '2026-10-06'
    paths:
      - apps/web/src/server/fristen/__tests__/bescheid-vorab-db.test.ts
      - apps/web/src/server/fristen/__tests__/eintrag.test.ts
      - apps/web/src/server/fristen/__tests__/kontrollbuch.test.ts
      - apps/web/src/server/fristen/eintrag.ts
      - apps/web/src/server/fristen/quellen/bescheid.ts
      - apps/web/src/server/fristen/quellen/einspruchsfristen.ts
      - apps/web/src/server/fristen/quellen/klagefristen.ts
      - packages/db/prisma/migrations/20261006170000_tax_notice_legal_final_reason_whitespace/migration.sql
      - .forgejo/workflows/ci.yml
    rule_ids:
      - TAX-CONTROL-STATUS-001
      - TAX-NOTICE-APPEAL-001
      - ASSURANCE-RELEASE-EVIDENCE-001
    reason: >-
      Fristenkontrollbuch (Folgefunde aus K-05): Datenbank und Anwendung verlangen
      für die Bestandskraft-Begründung einheitlich mindestens zehn Zeichen nach
      Entfernen des Leerraums am Rand (dieselben Zeichen wie String.prototype.trim,
      neue Funktion app.legal_final_reason_sufficient, CHECK
      tax_notice_legal_final_evidence_check neu gesetzt, weiter NOT VALID; bisher
      trimmte die Datenbank nur Leerzeichen). Altbestände mit einer nur aus Tabs
      oder Zeilenumbrüchen bestehenden Begründung bleiben gespeichert, erscheinen
      aber als offen in „Offen“ und im Tagesabschluss. Die Erkennung verspäteter
      Einspruchs- und Klageeinlegungen nutzt in SQL und Anwendung denselben
      UTC-Kalendertag, unabhängig von der Zeitzone der Datenbanksitzung (keine
      Änderung in UTC-Sitzungen). Die Rechtsfrage, ob der Berliner Kalendertag
      maßgeblich ist, bleibt dem Regelverantwortlichen vorbehalten. Neuer CI-Schritt
      für die Vorab-Abfragen. Keine fachliche Freigabe.
    tests:
      - apps/web/src/server/fristen/__tests__/eintrag.test.ts
      - apps/web/src/server/fristen/__tests__/kontrollbuch.test.ts
      - apps/web/src/server/fristen/__tests__/bescheid-vorab-db.test.ts
    reviewer: Claude (automatisierter technischer Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20261006-035
    date: '2026-10-06'
    paths:
      - .forgejo/workflows/ci.yml
    rule_ids:
      - ASSURANCE-RELEASE-EVIDENCE-001
    reason: >-
      Neuer CI-Schritt im Job db: Nach den Migrationen vergleicht
      pnpm db:sql:check die kanonischen SQL-Quellen (Funktionen, Trigger und
      RLS-Policies je Objekt unter packages/db/prisma/sql/) mit der migrierten
      Datenbank und zeigt Abweichungen als Diff. Migrationen, Release-Nachweise,
      Audit-Prüfungen und Anker bleiben unverändert; die Quelldateien werden nicht
      ausgeführt. Keine fachliche Freigabe.
    tests:
      - packages/db/src/__tests__/sql-sources.test.ts
      - packages/db/src/__tests__/sql-sources-db.test.ts
    reviewer: Claude (automatisierter technischer Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20261006-034
    date: '2026-10-06'
    paths:
      - apps/web/src/app/portal/(protected)/requests/[id]/actions.ts
      - apps/web/src/app/staff/(protected)/admin/dsgvo/__tests__/actions.test.ts
      - apps/web/src/app/staff/(protected)/admin/dsgvo/actions.ts
      - apps/web/src/app/staff/(protected)/admin/privacy/actions.ts
      - apps/web/src/app/staff/(protected)/admin/users/actions.ts
      - apps/web/src/app/staff/(protected)/clients/[id]/edit/actions.ts
      - apps/web/src/app/staff/(protected)/clients/[id]/elster/actions.ts
      - apps/web/src/app/staff/(protected)/clients/[id]/notices/actions.ts
      - apps/web/src/app/staff/(protected)/clients/[id]/privacy/actions.ts
      - apps/web/src/app/staff/(protected)/clients/[id]/reminders/actions.ts
      - apps/web/src/app/staff/(protected)/clients/[id]/tax-schedule/actions.ts
      - apps/web/src/app/staff/(protected)/clients/onboarding/[id]/actions.ts
      - apps/web/src/app/staff/(protected)/dashboard/rss-feed-actions.ts
      - apps/web/src/app/staff/(protected)/gwg/actions.ts
      - apps/web/src/app/staff/(protected)/interactions/actions.ts
      - apps/web/src/app/staff/(protected)/mailbox/actions.ts
      - apps/web/src/app/staff/(protected)/profile/actions.ts
      - apps/web/src/app/staff/(protected)/tax-deadlines/__tests__/actions.test.ts
      - apps/web/src/app/staff/(protected)/tax-deadlines/actions.ts
      - apps/web/src/app/staff/(protected)/year-end/actions.ts
    rule_ids:
      - ACCESS-STAFF-PERMISSION-001
      - ACCESS-TENANT-RLS-001
      - AUDIT-HASH-CHAIN-001
      - CLIENT-FEEDBACK-001
      - CLIENT-MANDATE-LIFECYCLE-001
      - DSGVO-CONSENT-SNAPSHOT-001
      - DSGVO-CONTACT-EXPORT-001
      - DSGVO-REQUEST-DEADLINE-001
      - DSGVO-REQUEST-EVIDENCE-001
      - GWG-PERSON-LINKS-001
      - GWG-REVERIFICATION-VALIDITY-001
      - MAIL-INBOX-001
      - REMINDER-TICKET-001
      - REQ-LIFECYCLE-001
      - TAX-CONTROL-STATUS-001
      - TAX-DEADLINE-AUTOREQUEST-001
      - TAX-MASTER-DATA-001
      - TAX-NOTICE-APPEAL-001
      - TAX-NOTICE-DATARETRIEVAL-001
      - TAX-NOTICE-DECISION-001
      - WORKFLOW-LIFECYCLE-001
      - YEAR-END-CAMPAIGN-001
    reason: >-
      Formular-Actions lesen ihre Felder über parseFormData (mit absentAsNull und
      Feld-Schemas für Checkbox-, Optional-, Default- und Listenfelder, die die
      bisherigen Umwandlungen exakt nachbilden) statt Feld für Feld über
      formData.get; Eingabefehler tragen zusätzlich errorCode VALIDATION_ERROR und
      fieldErrors je Formularfeld. Akzeptierte Eingaben, Standardwerte,
      Meldungstexte und deren Reihenfolge bleiben gleich (Differenztests gegen die
      alten get-Ketten über sechs FormData-Varianten); Transaktionskörper sind
      tokenidentisch. Ein Architekturtest verhindert neue Feld-für-Feld-Zugriffe.
      Keine fachliche Freigabe.
    tests:
      - apps/web/src/server/actions/__tests__/form-data.test.ts
      - apps/web/src/app/staff/(protected)/tax-deadlines/__tests__/actions.test.ts
    reviewer: Claude (automatisierter technischer Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20261006-033
    date: '2026-10-06'
    paths:
      - apps/web/src/app/portal/(protected)/forms/[id]/actions.ts
      - apps/web/src/app/portal/(protected)/interactions/actions.ts
      - apps/web/src/app/portal/(protected)/requests/[id]/actions.ts
      - apps/web/src/app/portal/(protected)/stammdaten/tax-actions.ts
      - apps/web/src/app/staff/(protected)/admin/audit/actions.ts
      - apps/web/src/app/staff/(protected)/admin/dsgvo-retention/actions.ts
      - apps/web/src/app/staff/(protected)/admin/dsgvo/actions.ts
      - apps/web/src/app/staff/(protected)/admin/gwg-retention/actions.ts
      - apps/web/src/app/staff/(protected)/admin/privacy/actions.ts
      - apps/web/src/app/staff/(protected)/admin/quantenlos/actions.ts
      - apps/web/src/app/staff/(protected)/admin/users/actions.ts
      - apps/web/src/app/staff/(protected)/clients/[id]/change-requests/actions.ts
      - apps/web/src/app/staff/(protected)/clients/[id]/contacts/actions.ts
      - apps/web/src/app/staff/(protected)/clients/[id]/edit/actions.ts
      - apps/web/src/app/staff/(protected)/clients/[id]/elster/actions.ts
      - apps/web/src/app/staff/(protected)/clients/[id]/notices/actions.ts
      - apps/web/src/app/staff/(protected)/clients/[id]/notices/filings/actions.ts
      - apps/web/src/app/staff/(protected)/clients/[id]/privacy/actions.ts
      - apps/web/src/app/staff/(protected)/clients/[id]/reminders/actions.ts
      - apps/web/src/app/staff/(protected)/clients/[id]/requests/actions.ts
      - apps/web/src/app/staff/(protected)/clients/[id]/screening/actions.ts
      - apps/web/src/app/staff/(protected)/clients/[id]/subsumtion/actions.ts
      - apps/web/src/app/staff/(protected)/clients/[id]/tax-schedule/actions.ts
      - apps/web/src/app/staff/(protected)/clients/[id]/workflows/actions.ts
      - apps/web/src/app/staff/(protected)/clients/onboarding/[id]/actions.ts
      - apps/web/src/app/staff/(protected)/dashboard/rss-feed-actions.ts
      - apps/web/src/app/staff/(protected)/documents/__tests__/acknowledge-access.test.ts
      - apps/web/src/app/staff/(protected)/documents/acknowledge-actions.ts
      - apps/web/src/app/staff/(protected)/documents/folder-actions.ts
      - apps/web/src/app/staff/(protected)/interactions/actions.ts
      - apps/web/src/app/staff/(protected)/invoices/actions.ts
      - apps/web/src/app/staff/(protected)/knowledge/context/actions.ts
      - apps/web/src/app/staff/(protected)/mailbox/actions.ts
      - apps/web/src/app/staff/(protected)/profile/actions.ts
      - apps/web/src/app/staff/(protected)/stbvv/actions.ts
      - apps/web/src/app/staff/(protected)/tax-deadlines/__tests__/actions.test.ts
      - apps/web/src/app/staff/(protected)/tax-deadlines/actions.ts
      - apps/web/src/app/staff/(protected)/year-end/actions.ts
      - apps/web/src/server/invoicing/__tests__/invoice-actions.test.ts
      - apps/web/src/server/invoicing/__tests__/invoice-concurrency-db.test.ts
    rule_ids:
      - AUDIT-HASH-CHAIN-001
      - ACCESS-STAFF-PERMISSION-001
      - ACCESS-TENANT-RLS-001
      - AUDIT-VERIFY-ALERT-001
      - CLIENT-FEEDBACK-001
      - CLIENT-MANDATE-LIFECYCLE-001
      - DSGVO-CONSENT-SNAPSHOT-001
      - DSGVO-CONTACT-EXPORT-001
      - DSGVO-MANDATE-ANONYMIZATION-001
      - DSGVO-REQUEST-DEADLINE-001
      - DSGVO-REQUEST-EVIDENCE-001
      - FORM-PRESUBMIT-UPLOAD-001
      - FORM-SCHEMA-SNAPSHOT-001
      - GWG-RETENTION-DESTRUCTION-001
      - GWG-REVERIFICATION-VALIDITY-001
      - GWG-SCREENING-001
      - INV-LIFECYCLE-FREEZE-001
      - INV-STORNO-REFERENCE-001
      - INV-VAT-TOTALS-001
      - KNOWLEDGE-CONTEXT-001
      - MAIL-INBOX-001
      - POA-SIGNER-RETENTION-001
      - REMINDER-TICKET-001
      - REQ-INTERNAL-COMMENT-001
      - REQ-LIFECYCLE-001
      - RISK-ARCHIVE-SNAPSHOT-001
      - STBVV-CALCULATION-001
      - TAX-CONTROL-STATUS-001
      - TAX-DEADLINE-AUTOREQUEST-001
      - TAX-MASTER-DATA-001
      - TAX-NOTICE-APPEAL-001
      - TAX-NOTICE-DATARETRIEVAL-001
      - TAX-NOTICE-DECISION-001
      - TCMS-SAMPLE-PROOF-001
      - WORKFLOW-LIFECYCLE-001
      - YEAR-END-CAMPAIGN-001
    reason: >-
      Audit-Einträge der Server Actions übernehmen Mandant und Akteur (tenantId,
      actorType, actorId) aus dem Gate-Kontext über den Helfer audit(tx, g, …)
      (server/actions/audit.ts) statt sie an 193 Stellen von Hand zu setzen; der
      Kontext hat Vorrang vor dem Ereignis. Inhalt und Form der Audit-Ereignisse
      und damit die Hash-Kette bleiben gleich (Test vergleicht Ereignis und
      Kettenhash mit dem handgefüllten Aufruf). Ein Architekturtest verhindert neue
      handgefüllte Akteure. Keine fachliche Freigabe.
    tests:
      - apps/web/src/server/actions/__tests__/audit.test.ts
    reviewer: Claude (automatisierter technischer Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20261006-032
    date: '2026-10-06'
    paths:
      - apps/web/src/app/portal/(protected)/forms/[id]/__tests__/actions.test.ts
      - apps/web/src/app/portal/(protected)/forms/[id]/actions.ts
      - apps/web/src/app/portal/(protected)/inbox/actions.ts
      - apps/web/src/app/portal/(protected)/payroll/actions.ts
      - apps/web/src/app/portal/(protected)/requests/[id]/actions.ts
      - apps/web/src/app/portal/(protected)/stammdaten/tax-actions.ts
      - apps/web/src/app/staff/(protected)/payroll/actions.ts
    rule_ids:
      - FORM-PRESUBMIT-UPLOAD-001
      - FORM-SCHEMA-SNAPSHOT-001
      - PAYROLL-INTAKE-001
      - PORTAL-INBOX-SUBMISSION-001
      - REQ-LIFECYCLE-001
      - TAX-MASTER-DATA-001
      - YEAR-END-CAMPAIGN-001
    reason: >-
      Die bisher handgeschriebenen Portal- und Lohn-Actions (Formulare,
      Posteingang, Lohn, Anforderungen, Steuer-Stammdaten) laufen über den
      gemeinsamen Action-Baustein (portalAction bzw. payrollEmployerAction).
      Portal-Gate, Feature-Gates, Transaktionskörper (tokenidentisch je Datei
      geprüft), Formular-Snapshot und Vorab-Upload, Audit-Ereignisse,
      revalidierte Pfade und Meldungen bleiben unverändert; technische Fehler
      außerhalb der bisherigen try-Blöcke erscheinen als Fehlermeldung statt als
      Fehlerseite. Keine fachliche Freigabe.
    tests:
      - apps/web/src/app/portal/(protected)/forms/[id]/__tests__/actions.test.ts
      - apps/web/src/server/payroll/__tests__/action-surfaces.test.ts
    reviewer: Claude (automatisierter technischer Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20261006-031
    date: '2026-10-06'
    paths:
      - apps/web/src/app/staff/(protected)/dashboard/rss-feed-actions.ts
      - apps/web/src/app/staff/(protected)/documents/__tests__/folder-actions-access.test.ts
      - apps/web/src/app/staff/(protected)/documents/folder-actions.ts
      - apps/web/src/app/staff/(protected)/inbox/actions.ts
      - apps/web/src/app/staff/(protected)/invoices/actions.ts
      - apps/web/src/app/staff/(protected)/mailbox/actions.ts
      - apps/web/src/app/staff/(protected)/payroll/actions.ts
      - apps/web/src/app/staff/(protected)/tax-deadlines/__tests__/actions.test.ts
      - apps/web/src/app/staff/(protected)/tax-deadlines/actions.ts
      - apps/web/src/server/invoicing/__tests__/invoice-actions.test.ts
      - apps/web/src/server/invoicing/__tests__/invoice-concurrency-db.test.ts
    rule_ids:
      - ACCESS-TENANT-RLS-001
      - INV-LIFECYCLE-FREEZE-001
      - INV-STORNO-REFERENCE-001
      - INV-VAT-TOTALS-001
      - MAIL-INBOX-001
      - PAYROLL-INTAKE-001
      - PORTAL-INBOX-SUBMISSION-001
      - TAX-CONTROL-STATUS-001
      - TAX-DEADLINE-AUTOREQUEST-001
    reason: >-
      Die übrigen handgeschriebenen Staff-Actions (Ordner, Posteingang, Rechnungen,
      Postfach, Lohn, Steuerfristen, RSS) laufen über den gemeinsamen
      Action-Baustein (staffAction bzw. payrollStaffAction mit unverändertem
      Lohn-Fehlertext und Revalidierungspfaden). Gates, Transaktionskörper
      (tokenidentisch je Datei geprüft), Rechnungsfestschreibung und Storno,
      Audit-Ereignisse, revalidierte Pfade und Meldungen bleiben unverändert;
      technische Fehler außerhalb der bisherigen try-Blöcke (etwa beim
      Rechnungsversand oder bei Folgeaufrufen nach dem Speichern) erscheinen als
      Fehlermeldung statt als Fehlerseite. Keine fachliche Freigabe.
    tests:
      - apps/web/src/server/invoicing/__tests__/invoice-actions.test.ts
      - apps/web/src/app/staff/(protected)/tax-deadlines/__tests__/actions.test.ts
      - apps/web/src/app/staff/(protected)/inbox/__tests__/actions.test.ts
    reviewer: Claude (automatisierter technischer Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20261006-030
    date: '2026-10-06'
    paths:
      - apps/web/src/app/staff/(protected)/clients/[id]/billing/actions.ts
      - apps/web/src/app/staff/(protected)/clients/[id]/contacts/actions.ts
      - apps/web/src/app/staff/(protected)/clients/[id]/edit/actions.ts
      - apps/web/src/app/staff/(protected)/clients/[id]/elster/actions.ts
      - apps/web/src/app/staff/(protected)/clients/[id]/notices/__tests__/create-notice-action.test.ts
      - apps/web/src/app/staff/(protected)/clients/[id]/notices/actions.ts
      - apps/web/src/app/staff/(protected)/clients/[id]/notices/filings/__tests__/actions-journal.test.ts
      - apps/web/src/app/staff/(protected)/clients/[id]/notices/filings/actions.ts
      - apps/web/src/app/staff/(protected)/clients/[id]/privacy/__tests__/actions.test.ts
      - apps/web/src/app/staff/(protected)/clients/[id]/privacy/actions.ts
      - apps/web/src/app/staff/(protected)/clients/[id]/requests/__tests__/actions.test.ts
      - apps/web/src/app/staff/(protected)/clients/[id]/requests/actions.ts
      - apps/web/src/app/staff/(protected)/clients/[id]/tax-schedule/__tests__/actions.test.ts
      - apps/web/src/app/staff/(protected)/clients/[id]/tax-schedule/actions.ts
      - apps/web/src/app/staff/(protected)/clients/[id]/workflows/actions.ts
      - apps/web/src/app/staff/(protected)/clients/onboarding/[id]/actions.ts
      - apps/web/src/server/gwg-onboarding/__tests__/invite-lifecycle.test.ts
      - apps/web/src/server/invoicing/__tests__/create-draft.test.ts
    rule_ids:
      - ACCESS-TENANT-RLS-001
      - CLIENT-MANDATE-LIFECYCLE-001
      - DSGVO-CONSENT-SNAPSHOT-001
      - GWG-REVERIFICATION-VALIDITY-001
      - GWG-SELF-ONBOARDING-001
      - INV-TIME-ENTRY-CLAIM-001
      - REQ-INTERNAL-COMMENT-001
      - REQ-LIFECYCLE-001
      - TAX-DEADLINE-AUTOREQUEST-001
      - TAX-MASTER-DATA-001
      - TAX-NOTICE-APPEAL-001
      - TAX-NOTICE-DATARETRIEVAL-001
      - WORKFLOW-LIFECYCLE-001
    reason: >-
      Die bisher handgeschriebenen Mandanten-, Onboarding- und Anforderungs-Actions
      (Abrechnung, Kontakte, Stammdaten, ELSTER, Bescheide und Einreichungen,
      Datenschutz, Anforderungen, Steuerplan, Workflows, Onboarding) laufen über den
      gemeinsamen Action-Baustein (staffAction). Gates, Transaktionskörper
      (tokenidentisch je Datei geprüft), Audit-Ereignisse, revalidierte Pfade und
      Meldungen bleiben unverändert; technische Fehler außerhalb der bisherigen
      try-Blöcke (etwa ELSTER-Transaktionen, Steuerplan, Workflow-Schritte)
      erscheinen als Fehlermeldung statt als Fehlerseite. Keine fachliche Freigabe.
    tests:
      - apps/web/src/app/staff/(protected)/clients/[id]/notices/__tests__/create-notice-action.test.ts
      - apps/web/src/app/staff/(protected)/clients/[id]/requests/__tests__/actions.test.ts
      - apps/web/src/app/staff/(protected)/clients/[id]/tax-schedule/__tests__/actions.test.ts
    reviewer: Claude (automatisierter technischer Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20261006-029
    date: '2026-10-06'
    paths:
      - apps/web/src/app/staff/(protected)/admin/audit/__tests__/actions-result.test.ts
      - apps/web/src/app/staff/(protected)/admin/audit/actions.ts
      - apps/web/src/app/staff/(protected)/admin/dsgvo-retention/__tests__/poa-signer-actions.test.ts
      - apps/web/src/app/staff/(protected)/admin/dsgvo-retention/__tests__/tax-data-actions.test.ts
      - apps/web/src/app/staff/(protected)/admin/dsgvo-retention/actions.ts
      - apps/web/src/app/staff/(protected)/admin/gwg-retention/__tests__/actions.test.ts
      - apps/web/src/app/staff/(protected)/admin/gwg-retention/actions.ts
      - apps/web/src/app/staff/(protected)/admin/privacy/__tests__/actions.test.ts
      - apps/web/src/app/staff/(protected)/admin/privacy/actions.ts
      - apps/web/src/app/staff/(protected)/admin/quantenlos/actions.ts
      - apps/web/src/app/staff/(protected)/admin/users/actions.ts
      - apps/web/src/app/staff/(protected)/profile/actions.ts
    rule_ids:
      - ACCESS-STAFF-PERMISSION-001
      - ACCESS-TENANT-RLS-001
      - AUDIT-HASH-CHAIN-001
      - AUDIT-VERIFY-ALERT-001
      - DSGVO-CONSENT-SNAPSHOT-001
      - DSGVO-MANDATE-ANONYMIZATION-001
      - GWG-RETENTION-DESTRUCTION-001
      - POA-SIGNER-RETENTION-001
      - RISK-ARCHIVE-SNAPSHOT-001
      - TAX-MASTER-DATA-001
      - TCMS-SAMPLE-PROOF-001
    reason: >-
      Die bisher handgeschriebenen Admin- und Profil-Actions (Audit, DSGVO- und
      GwG-Aufbewahrung, Datenschutz, Quantenlos, Benutzer, Profil, Einrichtung,
      Screening) laufen über den gemeinsamen Action-Baustein (staffAction). Gates,
      Transaktionskörper (tokenidentisch je Datei geprüft), Audit-Ereignisse,
      revalidierte Pfade und Meldungen bleiben unverändert; technische Fehler
      außerhalb der bisherigen try-Blöcke erscheinen als Fehlermeldung statt als
      Fehlerseite. Keine fachliche Freigabe.
    tests:
      - apps/web/src/app/staff/(protected)/admin/gwg-retention/__tests__/actions.test.ts
      - apps/web/src/app/staff/(protected)/admin/privacy/__tests__/actions.test.ts
      - apps/web/src/app/staff/(protected)/admin/audit/__tests__/actions-result.test.ts
    reviewer: Claude (automatisierter technischer Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20261006-028
    date: '2026-10-06'
    paths:
      - apps/web/src/app/staff/(protected)/admin/dsgvo/__tests__/actions.test.ts
      - apps/web/src/app/staff/(protected)/admin/dsgvo/actions.ts
      - apps/web/src/server/actions/staff-action.ts
    rule_ids:
      - ACCESS-STAFF-PERMISSION-001
      - DSGVO-CONTACT-EXPORT-001
      - DSGVO-REQUEST-DEADLINE-001
      - DSGVO-REQUEST-EVIDENCE-001
    reason: >-
      Ein gemeinsamer Baustein für mehrphasige Server Actions
      (server/actions/action-runner.ts mit staffAction/portalAction) führt Gate,
      Eingabeprüfung mit Feldfehlern, Arbeit, zentrales Fehler-Mapping und
      Revalidierung einheitlich; withStaff und withPortalContext nutzen dasselbe
      Fehler-Mapping. Die Gate-Entscheidung (Session, Admin-Stufe, Einzelrecht,
      Module) bleibt in staffActionGuard unverändert; neue Option deniedMessage
      ersetzt Rollenprüfungen, die nur einen genaueren Ablehnungstext lieferten.
      Pilot: DSGVO-Anfragen; Berechtigungen, Transaktionen, Audit-Ereignisse und
      Meldungen bleiben gleich. Ein Architekturtest friert den handgeschriebenen
      Stil je Datei ein. Keine fachliche Freigabe.
    tests:
      - apps/web/src/app/staff/(protected)/admin/dsgvo/__tests__/actions.test.ts
      - apps/web/src/server/actions/__tests__/action-runner.test.ts
      - apps/web/src/server/actions/__tests__/staff-action.test.ts
    reviewer: Claude (automatisierter technischer Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20261006-027
    date: '2026-10-06'
    paths:
      - apps/web/src/app/staff/(protected)/admin/quantenlos/quantenlos-panel.tsx
    rule_ids:
      - TCMS-SAMPLE-PROOF-001
    reason: >-
      Das Quantenlos-Panel hält seinen Formularzustand (Ziehung, IBM-Token,
      Recovery) in typisierten, unit-getesteten Reducern mit Bereichs-Hooks
      (quantenlos-state.ts, quantenlos-hooks.ts, quantenlos-recovery.tsx,
      quantenlos-ziehungen.tsx). Ziehungssperre, Recovery- und Freigabe-Gates (Job
      oder Nachweis exklusiv; Freigabe nur mit bestätigter Nichtausführung und
      Begründung ab 30 Zeichen), Aktionsdaten, Meldungen und Bestätigungen bleiben
      unverändert (byte-identischer Vergleich von DOM, Aktionsargumenten und
      Bestätigungen in 8 Szenarien). Die serverseitige Prüfung der Stichprobe ist
      nicht betroffen. Keine fachliche Freigabe.
    tests:
      - apps/web/src/app/staff/(protected)/admin/quantenlos/__tests__/quantenlos-state.test.ts
      - apps/web/src/app/staff/(protected)/admin/quantenlos/__tests__/quantenlos-hooks.test.tsx
    reviewer: Claude (automatisierter technischer Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20261006-026
    date: '2026-10-06'
    paths:
      - apps/web/src/app/staff/(protected)/clients/[id]/notices/__tests__/notice-row-vm.test.ts
      - apps/web/src/app/staff/(protected)/clients/[id]/notices/__tests__/notice-row.test.tsx
      - apps/web/src/app/staff/(protected)/clients/[id]/notices/notice-row-vm.ts
      - apps/web/src/app/staff/(protected)/clients/[id]/notices/notice-row.tsx
      - apps/web/src/app/staff/(protected)/clients/[id]/notices/page.tsx
    rule_ids:
      - TAX-NOTICE-APPEAL-001
      - TAX-NOTICE-DATARETRIEVAL-001
      - TAX-CONTROL-STATUS-001
    reason: >-
      Die Bescheidliste berechnet Fristen-, Status- und Abweichungsanzeige jeder
      Zeile in einem reinen View-Model (notices/notice-row-vm.ts, toNoticeRowVm)
      statt im JSX-Callback der Seite; eine Zeilenkomponente rendert es. Die
      Darstellung ist unverändert (Differenzvergleich über 54 Tabellenfälle und
      4000 Zufallslisten mit identischem Markup); Fristberechnung, Statuslogik und
      Datenabruf sind nicht betroffen. Keine fachliche Freigabe.
    tests:
      - apps/web/src/app/staff/(protected)/clients/[id]/notices/__tests__/notice-row-vm.test.ts
      - apps/web/src/app/staff/(protected)/clients/[id]/notices/__tests__/notice-row.test.tsx
    reviewer: Claude (automatisierter technischer Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20261006-025
    date: '2026-10-06'
    paths:
      - apps/web/src/app/staff/(protected)/clients/[id]/_data.ts
      - apps/web/src/app/staff/(protected)/clients/[id]/page.tsx
      - apps/web/src/app/staff/(protected)/poa/__tests__/client-context.test.ts
    rule_ids:
      - ACCESS-SEARCH-SCOPE-001
      - REMINDER-TICKET-001
    reason: >-
      Das Mandanten-Cockpit lädt jeden Block über einen eigenen Loader
      (clients/[id]/_data.ts) und rendert ihn als eigene Server-Komponente in
      seiner Suspense-Grenze; die Blöcke teilen weiterhin eine Mandanten-Transaktion.
      Suchumfang, Zugriffsprüfung, Modul-Gates, Reihenfolge der Blöcke und
      Wiedervorlage-Links bleiben unverändert. Nur der Fehlerpfad ändert sich:
      schlägt eine Abfrage fehl, zeigen der betroffene Block und die danach
      eingeplanten Blöcke den Fehler statt aller Blöcke. Keine fachliche Freigabe.
    tests:
      - apps/web/src/app/staff/(protected)/poa/__tests__/client-context.test.ts
    reviewer: Claude (automatisierter technischer Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20261006-024
    date: '2026-10-06'
    paths:
      - apps/web/next.config.mjs
      - apps/web/src/server/gwg/__tests__/editable-check.test.ts
      - apps/web/src/server/gwg/__tests__/lifecycle-lock-call-sites.test.ts
      - apps/web/src/server/gwg/check-mutation.ts
      - apps/web/src/server/gwg/editable-check.ts
      - apps/web/src/server/gwg/retention.ts
      - apps/web/src/server/gwg/reverification.ts
      - apps/worker/src/jobs/gwg-expiry-check.ts
      - packages/gwg/package.json
      - packages/gwg/src/__tests__/check-lifecycle.test.ts
      - packages/gwg/src/__tests__/expiry.test.ts
      - packages/tax/src/__tests__/gwg-retention.test.ts
      - packages/gwg/src/__tests__/retention.test.ts
      - packages/gwg/src/__tests__/review-queue.test.ts
      - packages/gwg/src/check-lifecycle.ts
      - packages/gwg/src/expiry.ts
      - packages/gwg/src/index.ts
      - packages/tax/src/gwg-retention.ts
      - packages/gwg/src/retention.ts
      - packages/gwg/src/review-queue.ts
      - packages/gwg/tsconfig.json
      - packages/gwg/vitest.config.ts
      - packages/tax/src/index.ts
      - scripts/fachkatalog/diff-guard.mjs
    rule_ids:
      - GWG-RETENTION-DESTRUCTION-001
      - GWG-REVERIFICATION-VALIDITY-001
      - GWG-IDENTIFICATION-EVIDENCE-001
      - GWG-PERSON-LINKS-001
      - GWG-RISK-REVIEW-001
      - GWG-SELF-ONBOARDING-001
      - ASSURANCE-PROFESSIONAL-REVIEW-001
    reason: >-
      Erster Paketschnitt (K-01): Das neue Workspace-Paket @taxtronik/gwg enthält
      die GwG-Regeln, die Web-App und Worker gemeinsam brauchen, mit
      Transaktions-Signatur und ohne Next.js-Abhängigkeit: Lebenszyklus der
      GwG-Prüfung (Lifecycle-Sperre, Bearbeitbarkeit, Status-Claim), die
      Aufbewahrungs- und Löschfristen samt Review-Queue nach § 8 Abs. 4 GwG
      (vormals packages/tax/src/gwg-retention.ts bzw. Web-App) und die
      Eskalationsstufen der Wiederholungsprüfung (vormals nur im Worker-Job
      gwg-expiry-check). Code wurde unverändert verschoben; SQL, Sperrschlüssel und
      -reihenfolge, Meldungen, Benachrichtigungsarten und Schwellen bleiben gleich.
      Die Web-Module re-exportieren die Funktionen, bestehende Importpfade und
      code_refs bleiben gültig. Das Diff-Gate überwacht packages/gwg/ als Fachpfad.
      Keine fachliche Freigabe.
    tests:
      - packages/gwg/src/__tests__/retention.test.ts
      - packages/gwg/src/__tests__/check-lifecycle.test.ts
      - packages/gwg/src/__tests__/expiry.test.ts
      - scripts/tests/fachkatalog.test.mjs
    reviewer: Claude (automatisierter technischer Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20261006-023
    date: '2026-10-06'
    paths:
      - .forgejo/workflows/ci.yml
      - apps/web/src/app/staff/(protected)/clients/[id]/gwg/_action-helpers.ts
      - apps/web/src/app/staff/(protected)/clients/[id]/gwg/actions.ts
      - apps/web/src/app/staff/(protected)/clients/[id]/gwg/id-document-actions.ts
      - apps/web/src/app/staff/(protected)/clients/[id]/gwg/owner-actions.ts
      - apps/web/src/server/gwg-onboarding/__tests__/invite-lifecycle.test.ts
      - apps/web/src/server/gwg/__tests__/lifecycle-lock-call-sites.test.ts
      - apps/web/src/server/gwg/__tests__/services-db-ci.test.ts
      - apps/web/src/server/gwg/__tests__/services-db.test.ts
      - apps/web/src/server/gwg/beneficial-owners.ts
      - apps/web/src/server/gwg/check-cycle.ts
      - apps/web/src/server/gwg/check-decisions.ts
      - apps/web/src/server/gwg/check-mutation.ts
      - apps/web/src/server/gwg/editable-check.ts
      - apps/web/src/server/gwg/identity-document-confirmation.ts
      - apps/web/src/server/gwg/identity-document-links.ts
      - apps/web/src/server/gwg/identity-document-sets.ts
      - apps/web/src/server/gwg/identity-document-validation.ts
      - apps/web/src/server/gwg/invalidated-identity-sets.ts
      - apps/web/src/server/gwg/legal-entity.ts
      - apps/web/src/server/gwg/persons.ts
    rule_ids:
      - GWG-IDENTIFICATION-EVIDENCE-001
      - GWG-BENEFICIAL-OWNERS-001
      - GWG-RISK-REVIEW-001
      - GWG-ACTIVATION-GATE-001
      - GWG-REPRESENTATIVE-AUTHORITY-001
      - GWG-REVERIFICATION-VALIDITY-001
      - GWG-SCREENING-001
      - GWG-RETENTION-DESTRUCTION-001
      - GWG-SELF-ONBOARDING-001
      - ASSURANCE-RELEASE-EVIDENCE-001
    reason: >-
      Die bearbeitenden GwG-Aktionen (Personen, wirtschaftlich Berechtigte, Angaben
      zum Rechtsträger, Ausweisnachweise, Prüfzyklus, Einreichen, Freigeben,
      Ablehnen) laufen über Services mit Transaktions-Signatur unter
      apps/web/src/server/gwg; das zuvor zwölfmal ausgeschriebene Prelude
      (Mandantenzugriff, Lifecycle-Sperre, Prüfung laden, Vorbedingung,
      Bearbeitbarkeit, Status-Claim) liegt einmal in withEditableGwgCheckTx. Namen,
      Signaturen und Ergebnisse der Actions, Meldungen, Schreibvorgänge,
      Audit-Ereignisse, revalidierte Pfade und die Sperrreihenfolge bleiben
      unverändert. Neue PostgreSQL-Tests prüfen die Services unter der App-Rolle im
      CI-db-Job. Keine fachliche Freigabe; die code_refs der betroffenen Regeln
      zeigen weiter auf die (jetzt dünnen) Action-Dateien und werden um die
      Service-Pfade ergänzt.
    tests:
      - apps/web/src/server/gwg/__tests__/services-db.test.ts
      - apps/web/src/server/gwg/__tests__/lifecycle-lock-call-sites.test.ts
    reviewer: Claude (automatisierter technischer Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20261006-022
    date: '2026-10-06'
    paths:
      - .forgejo/workflows/ci.yml
    rule_ids:
      - ASSURANCE-RELEASE-EVIDENCE-001
    reason: >-
      Die n8n-Administration (Verbindung, API-Test, Endpunkte, Zustellungen,
      Workflow-Import) ist in Server-Services je Aufgabe aufgeteilt; die CI erhält
      einen eigenen Schritt für die neue PostgreSQL-Testsuite der n8n-Einstellungen
      samt Testbericht. Freigabe-, Audit- und Release-Nachweise bleiben unverändert.
      Keine fachliche Freigabe.
    tests:
      - apps/web/src/server/n8n-settings/__tests__/n8n-settings-db.test.ts
    reviewer: Claude (automatisierter technischer Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20261006-021
    date: '2026-10-06'
    paths:
      - .forgejo/workflows/ci.yml
      - apps/web/src/app/staff/(protected)/poa/_signing-shared.ts
      - apps/web/src/app/staff/(protected)/poa/actions.ts
      - apps/web/src/server/poa/__tests__/poa-services-db-ci.test.ts
      - apps/web/src/server/poa/__tests__/poa-services-db.test.ts
      - apps/web/src/server/poa/create-poa.ts
      - apps/web/src/server/poa/revoke-poa.ts
      - apps/web/src/server/poa/send-for-signature.ts
      - apps/web/src/server/poa/signing-token.ts
    rule_ids:
      - POA-LIFECYCLE-001
      - POA-SIGNING-CONFIRMATION-001
      - POA-SIGNING-SNAPSHOT-001
      - CLIENT-MANDATE-LIFECYCLE-001
      - ASSURANCE-RELEASE-EVIDENCE-001
    reason: >-
      Anlage, Versand zur Signatur und Widerruf von Vollmachten laufen über eigene
      Server-Services (apps/web/src/server/poa/create-poa.ts,
      send-for-signature.ts, revoke-poa.ts, signing-token.ts); die Actions behalten
      ADMIN/PARTNER-Gate, Eingabeprüfung, Fehlerabbildung und Revalidierung.
      Abfragen, Schreibvorgänge, Versandsnapshot und Hash, Token-Hash, DB-Uhrzeit,
      Audit-Events und Meldungen bleiben unverändert. Neue PostgreSQL-Testsuite gegen
      die PoA-Integritätstrigger im CI-db-Job. Keine fachliche Freigabe.
    tests:
      - apps/web/src/server/poa/__tests__/poa-services-db.test.ts
    reviewer: Claude (automatisierter technischer Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20261006-020
    date: '2026-10-06'
    paths:
      - .forgejo/workflows/ci.yml
      - apps/web/src/app/staff/(protected)/documents/actions.ts
      - apps/web/src/server/documents/__tests__/retag-db-ci.test.ts
      - apps/web/src/server/documents/__tests__/retag-db.test.ts
      - apps/web/src/server/documents/retag.ts
    rule_ids:
      - DOC-VERSION-IMMUTABILITY-001
      - DOC-UPLOAD-JOURNAL-001
      - DOC-PORTAL-SHARING-001
      - ASSURANCE-RELEASE-EVIDENCE-001
    reason: >-
      Die Umklassifizierung von Dokumenten (Einzelaktion und Auswahl) läuft über
      einen gemeinsamen Dokument-Service (apps/web/src/server/documents/retag.ts);
      die bisher in der Action-Datei liegenden Schritte (Ziel auflösen, Sperre,
      Metadaten-Retag, journal-first Re-Store, Fehlermeldung) wurden unverändert
      verschoben. Sperrreihenfolge, Transaktionen, Journalquelle, Audit-Events,
      Meldungen und revalidierte Pfade bleiben gleich; geschützte Versionen werden
      weiterhin durch eine neue Version ergänzt statt geändert. Neue PostgreSQL-
      Testsuite im CI-db-Job. Keine fachliche Freigabe.
    tests:
      - apps/web/src/server/documents/__tests__/retag-db.test.ts
      - apps/web/src/app/staff/(protected)/documents/__tests__/retag-race.test.ts
    reviewer: Claude (automatisierter technischer Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20261006-019
    date: '2026-10-06'
    paths:
      - apps/web/src/server/gwg-onboarding/__tests__/invite-lifecycle.test.ts
    rule_ids:
      - GWG-SELF-ONBOARDING-001
    reason: >-
      Der Quelltext-Test des GwG-Einladungs-Lifecycles normalisiert die
      Zeilenenden der gelesenen Action-Dateien vor dem Mehrzeilenvergleich, weil die
      Working-Copy unter Windows CRLF trägt (.gitattributes hält nur das Repository
      auf LF). Geprüfte Aussagen, Einladungslogik und Supersession bleiben
      unverändert. Keine fachliche Freigabe.
    tests:
      - apps/web/src/server/gwg-onboarding/__tests__/invite-lifecycle.test.ts
    reviewer: Claude (automatisierter technischer Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20261006-018
    date: '2026-10-06'
    paths:
      - .forgejo/workflows/ci.yml
      - apps/web/src/app/staff/(protected)/documents/__tests__/bulk-actions-ci.test.ts
      - apps/web/src/app/staff/(protected)/documents/__tests__/bulk-actions-db.test.ts
      - apps/web/src/app/staff/(protected)/documents/__tests__/bulk-actions.test.ts
      - apps/web/src/app/staff/(protected)/documents/actions.ts
      - apps/web/src/app/staff/(protected)/documents/folder-actions.ts
      - apps/web/src/server/documents/__tests__/document-bulk.test.ts
      - apps/web/src/server/documents/document-bulk.ts
    rule_ids:
      - DOC-PORTAL-SHARING-001
      - DOC-VERSION-IMMUTABILITY-001
      - DOC-UPLOAD-JOURNAL-001
      - ASSURANCE-RELEASE-EVIDENCE-001
    reason: >-
      Verschieben, Freigeben, Löschen und Umtypisieren einer Auswahl im
      Dokumenten-Explorer laufen als eine Server Action mit ID-Liste (höchstens
      1.000) statt als eine Action je Dokument. Je Block von 200 Dokumenten läuft
      eine Transaktion; Zugriffsprüfung, Freigabe-, Lösch-, Verschiebe- und
      Umtypisierungslogik sowie das Audit-Event je Dokument sind dieselben
      Funktionen wie bei der Einzelaktion. Eine fachliche Ablehnung betrifft nur das
      einzelne Dokument; ein Datenbankfehler (etwa der Trigger der Lohn-Freigabesperre)
      rollt den Block zurück, der dann dokumentweise wiederholt wird. Umtypisieren
      mit Anhebung der Schutzstufe behält den journalisierten Re-Store je Dokument.
      Freigaberegeln, Versionsschutz, Aufbewahrung und RLS bleiben unverändert. Neuer
      CI-Schritt prüft die Bulk-Actions gegen PostgreSQL mit der App-Rolle. Keine
      fachliche Freigabe.
    tests:
      - apps/web/src/app/staff/(protected)/documents/__tests__/bulk-actions.test.ts
      - apps/web/src/server/documents/__tests__/document-bulk.test.ts
      - apps/web/src/app/staff/(protected)/documents/__tests__/bulk-actions-db.test.ts
    reviewer: Claude (automatisierter technischer Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20261006-017
    date: '2026-10-06'
    paths:
      - apps/web/next.config.mjs
      - apps/web/src/app/gwg-onboarding/__tests__/actions-expiry.test.ts
      - apps/web/src/app/gwg-onboarding/actions.ts
      - apps/web/src/app/gwg-onboarding/wizard-steps.tsx
      - apps/web/src/app/gwg-onboarding/wizard.tsx
      - apps/web/src/app/portal/(protected)/forms/[id]/__tests__/actions.test.ts
      - apps/web/src/app/portal/(protected)/forms/[id]/actions.ts
      - apps/web/src/app/portal/(protected)/forms/[id]/filler.tsx
      - apps/web/src/app/staff/(protected)/clients/[id]/notices/filings/__tests__/actions-journal.test.ts
      - apps/web/src/app/staff/(protected)/clients/[id]/notices/filings/actions.ts
      - apps/web/src/app/staff/(protected)/clients/[id]/notices/filings/filings-section.tsx
      - apps/web/src/app/staff/(protected)/clients/[id]/subsumtion/actions.ts
      - apps/web/src/app/staff/(protected)/invoices/actions.ts
      - apps/web/src/app/staff/(protected)/invoices/new/external-form.tsx
      - apps/web/src/server/documents/__tests__/upload-file.test.ts
      - apps/web/src/server/documents/upload-file.ts
      - apps/web/src/server/invoicing/__tests__/invoice-actions.test.ts
    rule_ids:
      - GWG-SELF-ONBOARDING-001
      - FORM-PRESUBMIT-UPLOAD-001
      - DOC-UPLOAD-JOURNAL-001
      - INV-LIFECYCLE-FREEZE-001
      - INV-VAT-TOTALS-001
      - MAIL-INBOX-001
    reason: >-
      Uploads über Server Actions (externe Rechnungs-PDF, Steuererklärungs-PDF,
      DATEV-BWA-XLSX, Formular-Datei im Mandantenportal, GwG-Onboarding) werden
      als binäre Datei in FormData statt als base64-String übertragen; die
      Grenzen je Upload-Art kommen aus einer Quelle (src/lib/upload-limits.mjs),
      aus der auch die Anzeige und das bodySizeLimit in next.config.mjs (26 MiB)
      abgeleitet sind. Die angezeigten Grenzen von 10 bzw. 20 MB gelten damit
      tatsächlich (bisher Abbruch ab rund 7,5 MB). Virenscan, Typprüfung,
      Aufbewahrung, Formular- und Rechnungslogik bleiben unverändert. Keine
      fachliche Freigabe.
    tests:
      - apps/web/src/server/documents/__tests__/upload-file.test.ts
      - apps/web/src/app/portal/(protected)/forms/[id]/__tests__/actions.test.ts
      - apps/web/src/server/invoicing/__tests__/invoice-actions.test.ts
    reviewer: Claude (automatisierter technischer Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20261006-016
    date: '2026-10-06'
    paths:
      - .forgejo/workflows/ci.yml
      - apps/web/src/app/api/portal/documents/__tests__/commit-journal.test.ts
      - apps/web/src/app/api/portal/documents/commit/route.ts
      - apps/web/src/app/api/staff/documents/[id]/new-version/commit/__tests__/route-poa-lock.test.ts
      - apps/web/src/app/api/staff/documents/[id]/new-version/commit/route.ts
      - apps/web/src/app/api/staff/documents/commit/__tests__/route-toctou.test.ts
      - apps/web/src/app/api/staff/documents/commit/route.ts
      - apps/web/src/app/portal/(protected)/forms/[id]/__tests__/actions.test.ts
      - apps/web/src/app/portal/(protected)/forms/[id]/actions.ts
      - apps/web/src/app/staff/(protected)/clients/[id]/notices/filings/__tests__/actions-journal.test.ts
      - apps/web/src/app/staff/(protected)/clients/[id]/notices/filings/actions.ts
      - apps/web/src/app/staff/(protected)/documents/__tests__/retag-race.test.ts
      - apps/web/src/app/staff/(protected)/documents/actions.ts
      - apps/web/src/app/staff/(protected)/invoices/actions.ts
      - apps/web/src/server/documents/__tests__/journaled-upload.test.ts
      - apps/web/src/server/documents/__tests__/storage-intent.test.ts
      - apps/web/src/server/documents/__tests__/storage-journal-fake.ts
      - apps/web/src/server/documents/journaled-upload.ts
      - apps/web/src/server/documents/storage-compensation.ts
      - apps/web/src/server/documents/storage-intent.ts
      - apps/web/src/server/invoicing/__tests__/archive.test.ts
      - apps/web/src/server/invoicing/archive.ts
      - apps/web/src/server/risk/__tests__/research-shelf.test.ts
      - apps/web/src/server/risk/research-shelf.ts
      - apps/worker/src/jobs/storage-orphan-cleanup.ts
      - packages/db/prisma/migrations/20261006130000_storage_orphan_absent_resolution/migration.sql
      - packages/db/prisma/migrations/20261006130100_storage_upload_intent/migration.sql
      - packages/db/prisma/schema.prisma
    rule_ids:
      - DOC-UPLOAD-JOURNAL-001
      - DOC-OBJECT-LOCK-001
      - DOC-RETENTION-CLASS-001
      - DOC-VERSION-IMMUTABILITY-001
      - INV-ARCHIVE-EINVOICE-001
      - FORM-PRESUBMIT-UPLOAD-001
      - DSGVO-OPERATIONAL-RETENTION-001
      - ASSURANCE-RELEASE-EVIDENCE-001
    reason: >-
      Alle direkten Upload-Pfade (Staff- und Portal-Upload, neue Version,
      Wissensanhänge, Umklassifizierung mit Re-Store, externe Rechnung,
      Steuererklärungs-PDF, Formular-Datei, Aktenregal, E-Rechnungsarchiv)
      journalisieren die Speicherabsicht (storage_orphan.intent) vor dem
      Object-Store-Write und schließen sie in der Commit-Transaktion per
      app.settle_storage_intent ab (Migrationen 20261006130000 und
      20261006130100). Nach einem Abbruch zwischen Write und Commit löst der
      Cleanup-Worker die offene Absicht auf (referenziert, versionsgenau löschen
      nach Sicherheitsfrist bzw. nach Ablauf der Aufbewahrung, nie geschrieben).
      Virenscan, MIME-Prüfung, Größengrenzen, Schutzstufen, Aufbewahrung und RLS
      bleiben unverändert; vorhersehbare Ablehnungen greifen jetzt vor dem Write.
      Keine fachliche Freigabe; der Umsetzungstext von DOC-UPLOAD-JOURNAL-001
      beschreibt noch das bisherige Store-first-Verfahren und ist vom
      Regelverantwortlichen nachzuziehen.
    tests:
      - packages/db/src/__tests__/storage-upload-intent.test.ts
      - apps/worker/src/jobs/__tests__/storage-orphan-cleanup-db.test.ts
      - apps/web/src/server/documents/__tests__/journaled-upload.test.ts
    reviewer: Claude (automatisierter technischer Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20261006-015
    date: '2026-10-06'
    paths:
      - apps/web/src/instrumentation.ts
      - packages/evidence/src/ports/rfc3161-http.ts
      - packages/mail/src/dispatch.ts
      - packages/mail/src/index.ts
    rule_ids:
      - ACCESS-TENANT-RLS-001
      - AUDIT-RFC3161-ANCHOR-001
      - TAX-DEADLINE-AUTOREQUEST-001
      - ACCESS-NOTIFICATION-RECIPIENT-001
      - AUDIT-HASH-CHAIN-001
    reason: >-
      Die n8n-Anbindung des Mail-Pakets wird beim Start von Web-App
      (instrumentation.ts) und Worker ausdrücklich genau einmal registriert statt
      als Seiteneffekt eines Imports; fehlt die Registrierung, bricht ein Versand
      im Modus „App + n8n“ vor dem SMTP-Kontakt mit klarer Meldung ab, statt das
      Ereignis still auszulassen. Die SSRF-Grenze in ssrf-guard.ts, rss und dem
      RFC-3161-Port nutzt die typisierte HttpTargetPolicy aus
      @taxtronik/http-utils statt Casts; die Richtlinie selbst ist unverändert.
      Versandinhalte, Empfängerauflösung, Zeitstempelstelle und
      Hardware-Richtlinie bleiben unverändert. Keine fachliche Freigabe.
    tests:
      - packages/mail/src/__tests__/n8n-emitter.test.ts
      - apps/web/src/__tests__/instrumentation.test.ts
      - apps/web/src/server/http/__tests__/ssrf-guard-policy.test.ts
    reviewer: Claude (automatisierter technischer Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20261006-014
    date: '2026-10-06'
    paths:
      - .forgejo/workflows/ci.yml
      - apps/web/src/app/staff/(protected)/clients/[id]/_data.ts
      - apps/web/src/app/staff/(protected)/clients/[id]/gwg/__tests__/actions.test.ts
      - apps/web/src/app/staff/(protected)/clients/[id]/gwg/__tests__/invite-actions-access.test.ts
      - apps/web/src/app/staff/(protected)/clients/[id]/gwg/__tests__/page-render.test.tsx
      - apps/web/src/app/staff/(protected)/clients/[id]/gwg/actions.ts
      - apps/web/src/app/staff/(protected)/clients/[id]/gwg/gwg-page-data.ts
      - apps/web/src/app/staff/(protected)/clients/[id]/gwg/gwg-page-invitation.tsx
      - apps/web/src/app/staff/(protected)/clients/[id]/gwg/invite-actions.ts
      - apps/web/src/app/staff/(protected)/clients/[id]/gwg/invite-section.tsx
      - apps/web/src/app/staff/(protected)/clients/[id]/requests/__tests__/actions.test.ts
      - apps/web/src/app/staff/(protected)/clients/[id]/requests/actions.ts
      - apps/web/src/app/staff/(protected)/clients/onboarding/[id]/actions.ts
      - apps/web/src/app/staff/(protected)/forms/submissions/[id]/page.tsx
      - apps/web/src/app/staff/(protected)/invoices/[id]/page.tsx
      - apps/web/src/app/staff/(protected)/invoices/actions.ts
      - apps/web/src/app/staff/(protected)/requests/[id]/page.tsx
      - apps/web/src/server/invoicing/__tests__/invoice-actions.test.ts
      - apps/web/src/server/invoicing/__tests__/invoice-concurrency-db.test.ts
      - packages/db/prisma/migrations/20261006120000_mail_outbox/migration.sql
      - packages/db/prisma/schema.prisma
      - packages/mail/src/dispatch.ts
      - packages/mail/src/index.ts
      - packages/mail/src/request-opened.ts
    rule_ids:
      - GWG-SELF-ONBOARDING-001
      - GWG-ACTIVATION-GATE-001
      - REQ-LIFECYCLE-001
      - INV-LIFECYCLE-FREEZE-001
      - ACCESS-TENANT-RLS-001
      - ACCESS-NOTIFICATION-RECIPIENT-001
      - TAX-DEADLINE-AUTOREQUEST-001
    reason: >-
      Elf Mandanten-Mails (neue Anforderung, Kanzlei-Antwort, Formular,
      GwG-Einladung und -Freischaltung, Terminentscheidung, Rechnungsversand,
      externe Rechnung, Abholbereitschaft) werden nicht mehr nach dem Commit per
      nicht abgewartetem Promise versendet, sondern im fachlichen Commit als
      Versandauftrag in mail_outbox gespeichert (Migration 20261006120000, RLS wie
      die n8n-Outbox, App-Rolle nur SELECT/INSERT) und vom Worker zugestellt:
      eindeutige Fehlschläge bis zu sechsmal mit wachsendem Abstand, unklarer
      Ausgang ohne Wiederholung, Benachrichtigung der Kanzlei bei endgültigem
      Fehlschlag. Inhalte, Empfänger und Abmeldungen bleiben gleich; Empfänger
      werden wie bisher beim Versand aufgelöst. Der GwG-Einladungslink liegt nur
      verschlüsselt im Auftrag und wird nach Abschluss gelöscht. Keine fachliche
      Freigabe; die Aufbewahrungsdauer der Auftragsmetadaten ist offen.
    tests:
      - apps/web/src/server/mail/__tests__/outbox.test.ts
      - apps/worker/src/jobs/__tests__/mail-outbox.test.ts
      - packages/db/src/__tests__/mail-outbox-rls.test.ts
      - packages/mail/src/__tests__/outbox.test.ts
    reviewer: Claude (automatisierter technischer Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20261006-013
    date: '2026-10-06'
    paths:
      - apps/web/src/app/portal/(protected)/requests/[id]/page.tsx
      - apps/web/src/app/portal/(protected)/requests/page.tsx
      - apps/web/src/app/staff/(protected)/clients/[id]/gwg/gwg-page-labels.ts
      - apps/web/src/app/staff/(protected)/clients/[id]/page.tsx
      - apps/web/src/app/staff/(protected)/documents/[id]/__tests__/tier-badge.test.tsx
      - apps/web/src/app/staff/(protected)/documents/[id]/page.tsx
      - apps/web/src/app/staff/(protected)/requests/[id]/page.tsx
      - apps/web/src/server/documents/managed-docs.ts
      - packages/storage/src/__tests__/tiers.test.ts
      - packages/storage/src/client.ts
      - packages/storage/src/index.ts
      - packages/storage/src/tiers.ts
    rule_ids:
      - GWG-RETENTION-DESTRUCTION-001
      - DOC-RETENTION-CLASS-001
      - REQ-LIFECYCLE-001
      - ACCESS-SEARCH-SCOPE-001
    reason: >-
      Bezeichnungen für Anforderungsstatus, Priorität und Mandantentyp kommen
      zentral aus lib/domain-labels.ts statt aus Kopien je Seite; die
      Schutzstufe eines Dokuments bestimmt eine einzige umgebungsfreie Regel in
      @taxtronik/storage (tiers.ts), die managed-docs wiederverwendet. Portal und
      Kanzlei teilen eine AuthShell. Die Dokument-Detailseite kennzeichnet
      GwG-Nachweise nicht mehr fälschlich als „GoBD-immutable“ mit
      COMPLIANCE-Hinweis. Angezeigte Texte, Aufbewahrungsklassen, Object-Lock-
      Regeln und Zugriffsprüfungen bleiben sonst unverändert. Keine fachliche
      Freigabe.
    tests:
      - packages/storage/src/__tests__/tiers.test.ts
      - apps/web/src/app/staff/(protected)/documents/[id]/__tests__/tier-badge.test.tsx
    reviewer: Claude (automatisierter technischer Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20261006-012
    date: '2026-10-06'
    paths:
      - apps/web/src/app/gwg-onboarding/__tests__/actions-expiry.test.ts
      - apps/web/src/app/gwg-onboarding/__tests__/bound-draft-submit.test.ts
      - apps/web/src/app/gwg-onboarding/__tests__/identity-source.test.ts
      - apps/web/src/app/gwg-onboarding/actions.ts
      - apps/web/src/app/portal/(protected)/forms/[id]/__tests__/actions.test.ts
      - apps/web/src/app/portal/(protected)/forms/[id]/actions.ts
      - apps/web/src/app/staff/(protected)/admin/audit/__tests__/actions-result.test.ts
      - apps/web/src/app/staff/(protected)/admin/dsgvo-retention/actions.ts
      - apps/web/src/app/staff/(protected)/admin/dsgvo/__tests__/actions.test.ts
      - apps/web/src/app/staff/(protected)/admin/gwg-retention/actions.ts
      - apps/web/src/app/staff/(protected)/admin/privacy/__tests__/actions.test.ts
      - apps/web/src/app/staff/(protected)/admin/privacy/actions.ts
      - apps/web/src/app/staff/(protected)/admin/privacy/page.tsx
      - apps/web/src/app/staff/(protected)/admin/quantenlos/actions.ts
      - apps/web/src/app/staff/(protected)/admin/settings/infra-actions.ts
      - apps/web/src/app/staff/(protected)/admin/settings/mail-actions.ts
      - apps/web/src/app/staff/(protected)/clients/[id]/gwg/__tests__/actions.test.ts
      - apps/web/src/app/staff/(protected)/clients/[id]/gwg/__tests__/invite-actions-access.test.ts
      - apps/web/src/app/staff/(protected)/clients/[id]/notices/__tests__/create-notice-action.test.ts
      - apps/web/src/app/staff/(protected)/clients/[id]/privacy/__tests__/actions.test.ts
      - apps/web/src/app/staff/(protected)/clients/[id]/privacy/actions.ts
      - apps/web/src/app/staff/(protected)/clients/[id]/reminders/actions.ts
      - apps/web/src/app/staff/(protected)/clients/[id]/requests/__tests__/actions.test.ts
      - apps/web/src/app/staff/(protected)/clients/[id]/requests/actions.ts
      - apps/web/src/app/staff/(protected)/clients/[id]/screening/actions.ts
      - apps/web/src/app/staff/(protected)/clients/[id]/subsumtion/actions.ts
      - apps/web/src/app/staff/(protected)/clients/[id]/subsumtion/norm-actions.ts
      - apps/web/src/app/staff/(protected)/clients/[id]/subsumtion/research-actions.ts
      - apps/web/src/app/staff/(protected)/dashboard/rss-feed-actions.ts
      - apps/web/src/app/staff/(protected)/documents/__tests__/folder-actions-access.test.ts
      - apps/web/src/app/staff/(protected)/documents/__tests__/restore-gwg.test.ts
      - apps/web/src/app/staff/(protected)/documents/__tests__/retag-race.test.ts
      - apps/web/src/app/staff/(protected)/documents/actions.ts
      - apps/web/src/app/staff/(protected)/documents/folder-actions.ts
      - apps/web/src/app/staff/(protected)/inbox/actions.ts
      - apps/web/src/app/staff/(protected)/invoices/actions.ts
      - apps/web/src/app/staff/(protected)/poa/__tests__/actions.test.ts
      - apps/web/src/app/staff/(protected)/poa/actions.ts
      - apps/web/src/app/staff/(protected)/stbvv/actions.ts
      - apps/web/src/app/staff/(protected)/tax-deadlines/__tests__/actions.test.ts
      - apps/web/src/server/actions/staff-action.ts
      - apps/web/src/server/auth/rbac.ts
      - apps/web/src/server/gwg-onboarding/submission-transaction.ts
      - apps/web/src/server/invoicing/__tests__/create-draft.test.ts
      - apps/web/src/server/invoicing/__tests__/invoice-actions.test.ts
      - apps/web/src/server/invoicing/__tests__/invoice-concurrency-db.test.ts
      - apps/web/src/server/invoicing/create-draft.ts
      - apps/web/src/server/privacy/consent-catalog.ts
      - apps/web/src/server/risk/catalog-norms.ts
      - apps/web/src/server/risk/delegate.ts
      - apps/web/src/server/risk/los-state.ts
      - apps/web/src/server/risk/los.ts
      - apps/web/src/server/risk/markings.ts
      - apps/web/src/server/risk/norms-core.ts
      - apps/web/src/server/risk/norms.ts
      - apps/web/src/server/risk/reanalyze.ts
      - apps/web/src/server/risk/reformat.ts
      - apps/web/src/server/risk/research.ts
      - apps/web/src/server/settings/modules.ts
      - apps/web/src/server/settings/portal-features.ts
      - apps/web/src/server/workflows/execute-step.ts
      - packages/storage/src/errors.ts
      - packages/storage/src/index.ts
      - packages/storage/src/service.ts
    rule_ids:
      - GWG-ACTIVATION-GATE-001
      - GWG-SELF-ONBOARDING-001
      - DOC-UPLOAD-JOURNAL-001
      - INV-ARCHIVE-EINVOICE-001
      - REQ-LIFECYCLE-001
      - POA-LIFECYCLE-001
      - RISK-AI-SUGGESTION-001
      - ACCESS-TENANT-RLS-001
    reason: >-
      Server-Actions ordnen Fehler zentral in einem Fehler-Mapper ein: fachliche
      Fehler als ActionError, Datenbankfehler nach Prisma-Code und SQLSTATE
      (einschließlich der GwG-Schranke 23514 mit Marker), Speicherfehler nach
      Fehlerklasse, Netzwerkfehler nach Name/Code; Eingaben werden mit safeParse
      statt parse geprüft. Bisher als „Unerwarteter Fehler“ endende Fälle zeigen
      ihre vorgesehene deutsche Meldung, rohe Datenbank- und Systemmeldungen
      erreichen die Oberfläche nicht mehr, auch nicht im anonymen
      GwG-Onboarding. Ein AST-Guard verbietet neue Fehlertexte per throw new
      Error in Server-Actions. Prüfungen, Berechtigungen, Trigger und
      Audit-Ereignisse bleiben unverändert; nur der Rückkanal der Fehler ändert
      sich. Keine fachliche Freigabe.
    tests:
      - apps/web/src/__tests__/action-error-contract.test.ts
      - apps/web/src/server/actions/__tests__/to-action-error.test.ts
      - packages/db/src/__tests__/database-error-classification.test.ts
    reviewer: Claude (automatisierter technischer Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20261006-011
    date: '2026-10-06'
    paths:
      - apps/web/src/app/portal/(protected)/bwa/plan/plan-comparison.tsx
      - apps/web/src/app/staff/(protected)/clients/[id]/gwg/__tests__/page-render.test.tsx
      - apps/web/src/app/staff/(protected)/clients/[id]/gwg/_action-helpers.ts
      - apps/web/src/app/staff/(protected)/clients/[id]/gwg/page.tsx
      - apps/web/src/app/staff/(protected)/clients/[id]/page.tsx
      - apps/web/src/app/staff/(protected)/dashboard/widgets/my-work-basket.tsx
      - apps/web/src/app/staff/(protected)/mandate-expansion/dependencies/page.tsx
      - apps/web/src/app/staff/(protected)/notifications/__tests__/actions.test.ts
      - apps/web/src/app/staff/(protected)/notifications/__tests__/page.test.tsx
      - apps/web/src/app/staff/(protected)/notifications/page.tsx
      - apps/web/src/app/staff/(protected)/requests/[id]/page.tsx
      - apps/web/src/components/bwa/projection-snapshot.ts
      - apps/web/src/components/knowledge-context.tsx
      - apps/web/src/server/gwg/check-mutation.ts
      - apps/web/src/server/mandate-expansion/gwg-structure-panel.tsx
      - apps/web/src/server/mandate-expansion/gwg-structure.ts
      - apps/web/src/app/staff/(protected)/notifications/actions.ts
    rule_ids:
      - GWG-BENEFICIAL-OWNERS-001
      - GWG-IDENTIFICATION-EVIDENCE-001
      - MANDATE-STRUCTURE-001
      - BWA-PROJECTION-001
      - KNOWLEDGE-CONTEXT-001
      - ACCESS-NOTIFICATION-RECIPIENT-001
      - ACCESS-SEARCH-SCOPE-001
    reason: >-
      Geteilte Oberflächenteile liegen nicht mehr unter src/server bzw. werden
      nicht mehr aus Routenordnern importiert: die Mandantenassistenz-Seite, der
      Mein-Tag-Schalter, das ActionForm der Mandatserweiterung und die
      BWA-Planbausteine liegen unter components/, die Benachrichtigungs-Actions
      unter server/notifications, die GwG-Prüfhilfen unter
      server/gwg/check-mutation.ts (von _action-helpers.ts re-exportiert);
      Wissenskontext, Kontaktpanel und GwG-Strukturpanel erhalten ihre Actions als
      Props. Eine ESLint-Regel sichert die Schichtgrenzen mit begründeter
      Allowlist. Nur Modulorte, Props und Importe ändern sich; Prüfungen,
      Zugriffsregeln, GwG-, BWA- und Benachrichtigungslogik bleiben unverändert.
      Keine fachliche Freigabe.
    tests:
      - apps/web/src/__tests__/app-layer-imports.test.ts
    reviewer: Claude (automatisierter technischer Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20261006-010
    date: '2026-10-06'
    paths:
      - apps/web/src/app/staff/(protected)/fristen/page.tsx
      - apps/web/src/server/fristen/__tests__/kontrollbuch-seite.test.ts
      - apps/web/src/server/fristen/__tests__/kontrollbuch.test.ts
      - apps/web/src/server/fristen/__tests__/tagesabschluss.test.ts
      - apps/web/src/server/fristen/kontrollbuch.ts
      - apps/web/src/server/fristen/quellen/anforderungen.ts
      - apps/web/src/server/fristen/quellen/bescheid.ts
      - apps/web/src/server/fristen/quellen/einspruchsfristen.ts
      - apps/web/src/server/fristen/quellen/index.ts
      - apps/web/src/server/fristen/quellen/interne-prueftermine.ts
      - apps/web/src/server/fristen/quellen/klagefristen.ts
      - apps/web/src/server/fristen/quellen/steuertermine.ts
      - apps/web/src/server/fristen/quellen/typen.ts
      - apps/web/src/server/fristen/quellen/wiedervorlagen.ts
      - apps/web/src/server/fristen/tagesabschluss.ts
    rule_ids:
      - TAX-CONTROL-STATUS-001
    reason: >-
      Das Fristen-Kontrollbuch ist in je einen Adapter pro Fristquelle
      (Bescheide, Steuertermine, Einspruchs- und Klagefristen, interne
      Prüftermine, Anforderungen, Wiedervorlagen) und einen Orchestrator
      zerlegt. Die Fristenseite lädt offene Einträge seitenweise (200 je Seite,
      dringendste zuerst) mit Zählern aus count-Abfragen; die
      Tagesabschluss-Vorschau entsteht aus dem geladenen Ergebnis statt aus einem
      zweiten Volllauf. CSV-Export und Tagesabschluss-Protokoll nutzen weiter den
      vollständigen Lader. Ein einmaliger Differenzvergleich gegen den alten Lader
      auf PostgreSQL (1.152 Kombinationen, rund 132.000 Einträge) ergab gleiche
      Einträge, Reihenfolge, Zähler und Tagesabschlüsse. Bei mehreren
      Hauptbearbeitern oder Zuständigen gilt jetzt einheitlich die erste
      Zuweisung als verantwortlich statt einer von der Zeilenreihenfolge
      abhängigen. Fristberechnung, Status und Kontrollpflichten bleiben
      unverändert. Keine fachliche Freigabe.
    tests:
      - apps/web/src/server/fristen/__tests__/kontrollbuch.test.ts
      - apps/web/src/server/fristen/__tests__/kontrollbuch-seite.test.ts
      - apps/web/src/server/fristen/__tests__/tagesabschluss.test.ts
    reviewer: Claude (automatisierter technischer Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20261006-009
    date: '2026-10-06'
    paths:
      - packages/tax/src/__tests__/legal-assessments.test.ts
      - packages/tax/src/__tests__/plausibility-engine.test.ts
      - packages/tax/src/engine.ts
      - packages/tax/src/legal-assessments.ts
    rule_ids:
      - TAX-NOTICE-APPEAL-001
      - TAX-DEADLINE-WORKDAY-001
      - TAX-NOTICE-DATARETRIEVAL-001
    reason: >-
      Der als veraltet markierte, nicht exportierte Fristen-Rechenkern in
      packages/tax/src/engine.ts (appealDeadline, klageDeadline und Hilfen) wurde
      nur von einem Test aufgerufen und ist entfernt. Dessen Fallbeispiele laufen
      jetzt gegen die produktiven assess*-Funktionen in legal-assessments.ts, die
      zusätzlich Jahresfrist, Auslandspost, Datenabruf-Altfall und fehlendes
      Bescheiddatum abdecken. Die Feiertagsprüfung speichert je Jahr, Region und
      Bayern-Annahme zwischen; ein Test belegt Gleichheit für jeden Tag 2025/2026
      in allen Regionen. Fristergebnisse bleiben unverändert. Keine fachliche
      Freigabe; der Implementierungstext von TAX-NOTICE-APPEAL-001 erwähnt die
      entfernten Hilfsfunktionen noch und ist vom Regelverantwortlichen
      nachzuziehen.
    tests:
      - packages/tax/src/__tests__/legal-assessments.test.ts
      - packages/tax/src/__tests__/plausibility-engine.test.ts
    reviewer: Claude (automatisierter technischer Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20261006-008
    date: '2026-10-06'
    paths:
      - apps/web/src/app/staff/(protected)/admin/audit/__tests__/actions-result.test.ts
      - apps/web/src/app/staff/(protected)/clients/[id]/gwg/__tests__/actions.test.ts
      - apps/web/src/app/staff/(protected)/clients/[id]/gwg/_action-helpers.ts
      - apps/web/src/app/staff/(protected)/clients/[id]/gwg/actions.ts
      - apps/web/src/app/staff/(protected)/clients/[id]/gwg/id-document-actions.ts
      - apps/web/src/app/staff/(protected)/clients/[id]/reminders/actions.ts
    rule_ids:
      - GWG-BENEFICIAL-OWNERS-001
      - GWG-IDENTIFICATION-EVIDENCE-001
      - GWG-ACTIVATION-GATE-001
      - GWG-REVERIFICATION-VALIDITY-001
      - REMINDER-TICKET-001
    reason: >-
      Ungenutzte Server-Actions ohne Aufrufer außerhalb von Tests entfallen:
      deleteReminderAction (Alias von archiveReminderAction), openCheckAction
      (Alias von startNewCheckCycleAction), markPhoneNoteReadById, der manuelle
      Audit-Rotations-Trigger sowie die nie eingebundene Altfassung zum Anlegen
      wirtschaftlich Berechtigter (add-owner-form.tsx, addBeneficialOwnerAction);
      deren Tests laufen jetzt gegen addGwgPersonAction, den produktiven Pfad.
      Der Fachkatalog-Verweis auf add-owner-form.tsx ist entfernt; die Regel nennt
      bereits new-gwg-person-form.tsx. Erreichbare Abläufe, Prüfungen und
      Audit-Ereignisse bleiben unverändert. Keine fachliche Freigabe.
    tests:
      - apps/web/src/app/staff/(protected)/clients/[id]/gwg/__tests__/actions.test.ts
      - apps/web/src/app/staff/(protected)/admin/audit/__tests__/actions-result.test.ts
    reviewer: Claude (automatisierter technischer Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20261006-007
    date: '2026-10-06'
    paths:
      - .forgejo/workflows/ci.yml
    rule_ids:
      - ASSURANCE-RELEASE-EVIDENCE-001
      - AUDIT-RFC3161-ANCHOR-001
      - AUDIT-VERIFY-ALERT-001
    reason: >-
      Der CI-Job e2e-paranoid baut die Web-App mit NODE_ENV=production und startet
      für die Playwright-Suite den ausgelieferten Standalone-Server statt
      next start, mit expliziten Nicht-Default-Zugangsdaten für S3 und den
      digest-gepinnten Produktions-Images von PostgreSQL (18-alpine) und Redis.
      Playwright wiederholt fehlgeschlagene Tests nicht mehr (retries: 0); der
      Paranoid-Guard lehnt Wiederholungen ab. Umfang der Suite, Release-Gates und
      der Testnachweis „E2E Paranoid“ bleiben unverändert. Keine fachliche
      Freigabe.
    tests:
      - scripts/tests/check-paranoid-e2e.test.mjs
      - scripts/release/tests/check-release-gates.test.mjs
    reviewer: Claude (automatisierter technischer Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20261006-006
    date: '2026-10-06'
    paths:
      - apps/web/src/app/staff/(protected)/clients/[id]/_data.ts
      - apps/web/src/app/staff/(protected)/clients/[id]/page.tsx
      - apps/web/src/app/staff/(protected)/documents/page.tsx
      - apps/web/src/server/documents/__tests__/managed-docs.test.ts
      - apps/web/src/server/documents/managed-docs.ts
    rule_ids:
      - ACCESS-SEARCH-SCOPE-001
      - REMINDER-TICKET-001
    reason: >-
      Dokumentenverwaltung, Mandanten-Tab und Subsumtionsablage nutzen ein
      gemeinsames DTO und eine gemeinsame Stufenzuordnung aus
      server/documents/managed-docs.ts. loadClientDocumentsPage filtert Ordner
      (mit Unterordnern) und Titelsuche serverseitig über alle Dokumente des
      zugriffsgeprüften Mandanten statt nur über die geladene Seite; Zähler und
      Blättern folgen der Auswahl. Ein gemeinsamer Löschdialog fragt in beiden
      Ansichten nach einem optionalen Grund und zeigt die GoBD-/GwG-Hinweise.
      Zugriffsprüfungen, das Audit-Ereignis document.delete und die
      Wiedervorlagen-Abfrage bleiben unverändert. Keine fachliche Freigabe.
    tests:
      - apps/web/src/server/documents/__tests__/managed-docs.test.ts
    reviewer: Claude (automatisierter technischer Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20261006-005
    date: '2026-10-06'
    paths:
      - apps/web/src/app/portal/(protected)/bwa/page.tsx
      - apps/web/src/app/portal/(protected)/bwa/plan/new/page.tsx
      - apps/web/src/app/portal/(protected)/forms/[id]/page.tsx
      - apps/web/src/app/portal/(protected)/forms/page.tsx
      - apps/web/src/app/portal/(protected)/invoices/page.tsx
      - apps/web/src/app/portal/(protected)/steuer/page.tsx
      - apps/web/src/app/staff/(protected)/admin/quantenlos/page.tsx
      - apps/web/src/app/staff/(protected)/clients/[id]/bwa/[periodId]/page.tsx
      - apps/web/src/app/staff/(protected)/clients/[id]/bwa/plans/new/page.tsx
      - apps/web/src/app/staff/(protected)/clients/[id]/bwa/plans/page.tsx
      - apps/web/src/app/staff/(protected)/clients/[id]/notices/new/page.tsx
      - apps/web/src/app/staff/(protected)/clients/[id]/notices/page.tsx
      - apps/web/src/app/staff/(protected)/clients/[id]/page.tsx
      - apps/web/src/app/staff/(protected)/clients/[id]/subsumtion/_guard.ts
      - apps/web/src/app/staff/(protected)/clients/[id]/tax-schedule/page.tsx
      - apps/web/src/app/staff/(protected)/forms/submissions/[id]/page.tsx
      - apps/web/src/app/staff/(protected)/interactions/page.tsx
      - apps/web/src/app/staff/(protected)/invoices/[id]/page.tsx
      - apps/web/src/app/staff/(protected)/invoices/__tests__/page.test.tsx
      - apps/web/src/app/staff/(protected)/invoices/new/__tests__/page.test.tsx
      - apps/web/src/app/staff/(protected)/invoices/new/page.tsx
      - apps/web/src/app/staff/(protected)/invoices/page.tsx
      - apps/web/src/app/staff/(protected)/mailbox/page.tsx
      - apps/web/src/app/staff/(protected)/payroll/page.tsx
      - apps/web/src/app/staff/(protected)/poa/[id]/page.tsx
      - apps/web/src/app/staff/(protected)/poa/__tests__/client-context.test.ts
      - apps/web/src/app/staff/(protected)/poa/new/page.tsx
      - apps/web/src/app/staff/(protected)/poa/page.tsx
      - apps/web/src/app/staff/(protected)/reminders/[id]/page.tsx
      - apps/web/src/app/staff/(protected)/reminders/page.tsx
      - apps/web/src/app/staff/(protected)/tax-deadlines/__tests__/page-render.test.tsx
      - apps/web/src/app/staff/(protected)/tax-deadlines/group/page.tsx
      - apps/web/src/app/staff/(protected)/tax-deadlines/page.tsx
      - apps/web/src/app/staff/(protected)/year-end/page.tsx
    rule_ids:
      - ACCESS-SEARCH-SCOPE-001
      - ACCESS-CLIENT-MODE-001
      - REMINDER-TICKET-001
      - TAX-NOTICE-APPEAL-001
      - TAX-NOTICE-DATARETRIEVAL-001
      - TAX-DEADLINE-AUTOREQUEST-001
      - TAX-CONTROL-STATUS-001
      - BWA-IMPORT-MAPPING-001
      - BWA-PROJECTION-001
      - BWA-TAX-ESTIMATE-001
      - FORM-SCHEMA-SNAPSHOT-001
      - YEAR-END-CAMPAIGN-001
      - INV-PORTAL-SHARING-001
      - INV-DUE-OVERDUE-001
      - MAIL-INBOX-001
      - PAYROLL-INTAKE-001
      - CLIENT-FEEDBACK-001
      - TCMS-SAMPLE-PROOF-001
    reason: >-
      Navigation, Routen-Gate und Seitenprüfung lesen die Zuordnung Pfad → Modul
      aus einer gemeinsamen Registry (lib/module-registry.ts); jede Modulseite
      prüft ihr Modul zusätzlich selbst über requireModulePage() und antwortet
      bei abgeschaltetem Modul mit 404, auch bei Navigation innerhalb der App.
      Es werden nur Einstiegsprüfungen der Seiten ergänzt; Fachlogik,
      Zugriffsregeln, Fristen, Bescheid-, BWA-, Rechnungs-, Formular- und
      Jahreswechsel-Abläufe bleiben unverändert. Der Kanzleikalender erscheint,
      sobald Termine oder Steuertermine aktiv sind, und zeigt nur Inhalte
      aktiver Module. Keine fachliche Freigabe.
    tests:
      - apps/web/src/lib/__tests__/module-registry.test.ts
      - apps/web/src/server/settings/__tests__/module-page.test.ts
      - apps/web/src/__tests__/module-page-guard.test.ts
    reviewer: Claude (automatisierter technischer Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20261006-004
    date: '2026-10-06'
    paths:
      - apps/web/src/app/staff/(protected)/clients/[id]/billing/actions.ts
      - apps/web/src/app/staff/(protected)/invoices/actions.ts
      - apps/web/src/server/invoicing/__tests__/archive.test.ts
      - apps/web/src/server/invoicing/__tests__/create-draft.test.ts
      - apps/web/src/server/invoicing/create-draft.ts
      - apps/web/src/server/invoicing/time-billing.ts
      - apps/web/src/server/invoicing/vat.ts
      - apps/web/src/server/stbvv/service.ts
    rule_ids:
      - INV-NUMBER-ALLOCATION-001
      - INV-VAT-TOTALS-001
      - INV-TIME-ENTRY-CLAIM-001
      - STBVV-CALCULATION-001
      - INV-ARCHIVE-EINVOICE-001
    reason: >-
      Manuelle Rechnung, Stundenabrechnung und StBVV-Rechnung legen Entwürfe über
      einen gemeinsamen Dienst createDraftInvoiceTx an: dieselben Prüfungen wie
      bisher der manuelle Pfad (Reverse-Charge nach § 13b UStG nur mit
      USt-IdNr von Kanzlei und Mandant, BR-AE-01; Beträge innerhalb
      Decimal(12,2); Rechnungsdatum im laufenden Jahr ±1), danach
      Nummernvergabe, Kopf, Positionen, Übernahme der Quelle und
      Audit-Ereignis. Für gültige Rechnungen sind Nummernvergabe, Kopf- und
      Positionsdaten, Übernahme der Zeiteinträge und Audit-Ereignisse je Pfad
      unverändert (Tests je Pfad, Differenzvergleich mit 7.000 Zufallsentwürfen).
      Ungültige Zeit- und StBVV-Rechnungen werden jetzt vor der Nummernvergabe
      abgelehnt statt erst beim Versand. Keine fachliche Freigabe; die
      Rückdatierungsgrenze für Zeit- und StBVV-Rechnungen bleibt eine offene
      Prüffrage zu INV-NUMBER-ALLOCATION-001.
    tests:
      - apps/web/src/server/invoicing/__tests__/create-draft.test.ts
      - apps/web/src/server/invoicing/__tests__/archive.test.ts
    reviewer: Claude (automatisierter technischer Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20261006-003
    date: '2026-10-06'
    paths:
      - apps/web/src/app/api/staff/invoices/[id]/xrechnung/__tests__/route.test.ts
      - apps/web/src/app/api/staff/invoices/[id]/xrechnung/route.ts
      - apps/web/src/app/api/staff/invoices/[id]/zugferd/__tests__/route.test.ts
      - apps/web/src/app/api/staff/invoices/[id]/zugferd/route.ts
      - apps/web/src/app/staff/(protected)/invoices/actions.ts
      - apps/web/src/server/invoicing/__tests__/archive-failure.test.ts
      - apps/web/src/server/invoicing/__tests__/archive-lock-call-sites.test.ts
      - apps/web/src/server/invoicing/__tests__/archive.test.ts
      - apps/web/src/server/invoicing/archive-failure.ts
      - apps/web/src/server/invoicing/archive.ts
    rule_ids:
      - INV-ARCHIVE-EINVOICE-001
      - INV-PORTAL-SHARING-001
      - INV-STORNO-REFERENCE-001
      - INV-LIFECYCLE-FREEZE-001
    reason: >-
      Die Download-Routen für XRechnung und ZUGFeRD nutzen die aus archive.ts
      exportierten Prüfungen (Freigabe, Stammdaten, Entwurf, Käufer-Mapping,
      Recheck) statt eigener Kopien und antworten über eine gemeinsame
      Fehlerzuordnung mit festen deutschen Texten; technische Details stehen nur
      im Server-Log. Reverse-Charge ohne USt-IdNr der Kanzlei liefert in beiden
      Routen 422 mit Grund statt 404. Ein Entwurf, dessen Archivverweis während
      der Vorschau verschwindet, erzeugt kein GoBD-Archiv mehr aus einem GET.
      Archivierung, Rechnungsinhalt, Freigabe- und Storno-Regeln gültiger
      Rechnungen bleiben unverändert. Keine fachliche Freigabe.
    tests:
      - apps/web/src/app/api/staff/invoices/[id]/xrechnung/__tests__/route.test.ts
      - apps/web/src/app/api/staff/invoices/[id]/zugferd/__tests__/route.test.ts
      - apps/web/src/server/invoicing/__tests__/archive-failure.test.ts
      - apps/web/src/server/invoicing/__tests__/archive.test.ts
    reviewer: Claude (automatisierter technischer Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20261006-002
    date: '2026-10-06'
    paths:
      - apps/web/src/app/api/portal/documents/__tests__/read-rate-limit.test.ts
      - apps/web/src/app/api/portal/interactions/[id]/document/route.ts
      - apps/web/src/app/api/staff/clients/[id]/subsumtion/[analysisId]/export/route.ts
      - apps/web/src/app/api/staff/documents/__tests__/delivery-access.test.ts
      - apps/web/src/app/api/staff/gwg/export/route.ts
      - apps/web/src/app/api/staff/gwg/identity-source/route.ts
      - apps/web/src/app/gwg-onboarding/__tests__/bound-draft-submit.test.ts
      - apps/web/src/app/staff/(protected)/clients/[id]/gwg/__tests__/actions.test.ts
      - apps/web/src/server/client-assistance/download.ts
      - apps/web/src/server/client-assistance/outputs.ts
      - apps/web/src/server/documents/__tests__/delivery.test.ts
      - apps/web/src/server/documents/delivery.ts
      - apps/web/src/server/forms/revision-download.ts
      - apps/web/src/server/gwg/__tests__/identity-source.test.ts
      - apps/web/src/server/gwg/identity-source.ts
      - apps/web/src/server/payroll/download.ts
      - apps/web/src/server/payroll/storage.ts
      - apps/web/src/server/storage/document-preview.ts
      - packages/storage/src/__tests__/verified-read.test.ts
      - packages/storage/src/index.ts
      - packages/storage/src/service.ts
    rule_ids:
      - DOC-VERSION-IMMUTABILITY-001
      - DOC-PORTAL-SHARING-001
      - DOC-UPLOAD-JOURNAL-001
      - TAX-NOTICE-DECISION-001
      - CLIENT-ASSISTANCE-001
      - PAYROLL-INTAKE-001
      - GWG-IDENTIFICATION-EVIDENCE-001
      - GWG-OCR-ASSIST-001
      - GWG-CONTROL-EXPORT-001
      - ACCESS-CLIENT-MODE-001
      - FORM-SCHEMA-SNAPSHOT-001
      - YEAR-END-CAMPAIGN-001
    reason: >-
      Alle Lesepfade für gespeicherte Objekte (Dokument-Download und -Vorschau,
      Bescheid-Rückfrage, Mandantenassistenz, Lohnunterlagen, Formularrevisionen,
      GwG-Ausweisquelle, Postfach-Anhang) lesen über fetchVerifiedObjectBytes bzw.
      streamVerifiedObject aus @taxtronik/storage: gebundene Objektversion,
      Größengrenze und, wo bekannt, Größe und SHA-256 werden immer geprüft;
      abweichende Bytes werden nicht vollständig ausgeliefert. Die Vorschau
      erkennt den Dateityp über die ersten 1 KB per Range-Request. Header,
      Statuscodes, Zugriffsprüfungen, Audit-Ereignisse und ausgelieferte Inhalte
      konsistenter Daten bleiben unverändert. Keine fachliche Freigabe.
    tests:
      - packages/storage/src/__tests__/verified-read.test.ts
      - apps/web/src/app/api/portal/interactions/[id]/document/__tests__/route.test.ts
      - apps/web/src/app/api/staff/mailbox/attachments/[id]/__tests__/route.test.ts
      - apps/web/src/server/documents/__tests__/delivery.test.ts
    reviewer: Claude (automatisierter technischer Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20261006-001
    date: '2026-10-06'
    paths:
      - apps/web/src/server/auth/revocation.ts
      - apps/web/src/server/backup/restore.ts
      - apps/web/src/server/gwg/retention.ts
      - apps/worker/src/jobs/backup-drill.ts
      - apps/worker/src/jobs/gwg-expiry-check.ts
      - packages/tax/src/__tests__/gwg-retention.test.ts
      - packages/tax/src/gwg-retention.ts
      - packages/tax/src/index.ts
    rule_ids:
      - GWG-RETENTION-DESTRUCTION-001
      - GWG-REVERIFICATION-VALIDITY-001
      - BACKUP-DRILL-INTEGRITY-001
      - ACCESS-TENANT-RLS-001
      - AUDIT-HASH-CHAIN-001
    reason: >-
      Web und Worker nutzen für den Widerruf von Portal-Sitzungen, die Prädikate
      der GwG-Löschfrist (§ 8 Abs. 4 GwG), die pg_restore-Argumente und den
      Backup-Lauf jeweils eine gemeinsame Implementierung in @taxtronik/crypto,
      @taxtronik/tax und @taxtronik/db/pg-tools statt synchron gehaltener
      Kopien. Referenz ist jeweils die Web-Fassung: Fristbeginn, Löschfrist und
      Höchstfrist sowie die Review-Queue bleiben unverändert; ein
      PostgreSQL-Test belegt die Gleichheit der Filter. Der Worker widerruft
      Sitzungen jetzt wie das Web monoton und fail-closed, der Operator-Backup
      schließt wie der Worker verwaiste RUNNING-Einträge. Keine fachliche
      Freigabe.
    tests:
      - packages/gwg/src/__tests__/retention.test.ts
      - packages/crypto/src/__tests__/session-revocation.test.ts
      - packages/db/src/__tests__/pg-tools.test.ts
      - packages/db/src/__tests__/gwg-retention-count.test.ts
      - apps/worker/src/jobs/__tests__/gwg-expiry-check.test.ts
      - apps/web/src/server/backup/__tests__/runner.test.ts
    reviewer: Claude (automatisierter technischer Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20261005-044
    date: '2026-10-05'
    paths:
      - apps/web/src/app/portal/(protected)/forms/page.tsx
    rule_ids:
      - REQ-LIFECYCLE-001
      - TAX-NOTICE-DECISION-001
    reason: >-
      Die Formularliste des Portals nutzt für „offen“ und „Geschlossen“ eine
      gemeinsame Funktion (server/portal/form-open.ts) mit unveränderter Logik:
      Ein Formular ist nur offen, solange es PENDING/DRAFT ist und seine gebundene
      Anforderung offen ist; ohne gebundene Anforderung fail-closed über alle
      verknüpften Anforderungen. Die Portal-Startseite verwendet dieselbe Regel
      und zählt an persönliche Rückfragen gebundene Anforderungen wie
      /portal/requests nicht als allgemeine Anforderung; der gebundene Kontakt
      sieht seine offene Rückfrage als eigenes To-do. Antwortrechte, Status und
      Fristen bleiben unverändert. Keine fachliche Freigabe.
    tests:
      - apps/web/src/server/portal/__tests__/form-open.test.ts
      - apps/web/src/app/portal/(protected)/dashboard/__tests__/page.test.tsx
    reviewer: Claude (automatisierter technischer Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20261005-043
    date: '2026-10-05'
    paths:
      - .forgejo/workflows/ci.yml
      - .forgejo/workflows/release.yml
    rule_ids:
      - ASSURANCE-RELEASE-EVIDENCE-001
      - AUDIT-RFC3161-ANCHOR-001
      - AUDIT-VERIFY-ALERT-001
    reason: >-
      Die von keiner Plattform gelesene .forgejo/dependabot.yml entfällt; ein
      selbst gehostetes Renovate (renovate.json, Workflow renovate.yml) schlägt
      npm-Updates frühestens nach 7 Tagen sowie neue Image-Digests und Action-SHAs
      vor. In ci.yml und release.yml erhalten die SHA-gepinnten Actions nur ihren
      Release-Tag als Kommentar; die Pins selbst, Release-Gates, Testnachweise,
      RFC-3161-Anker und Prüfalarme bleiben unverändert. Keine fachliche Freigabe.
    tests:
      - scripts/release/tests/check-release-gates.test.mjs
      - scripts/tests/check-docker-bases-pinned.test.mjs
    reviewer: Claude (automatisierter technischer Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20261005-042
    date: '2026-10-05'
    paths:
      - .forgejo/workflows/ci.yml
      - scripts/release/check-release-gates.mjs
      - scripts/release/tests/check-release-gates.test.mjs
    rule_ids:
      - ASSURANCE-RELEASE-EVIDENCE-001
      - AUDIT-RFC3161-ANCHOR-001
      - AUDIT-VERIFY-ALERT-001
    reason: >-
      Die CI-Jobs db, restore, upgrade-path und e2e-paranoid laufen nach dem
      Quality-Job parallel, jeder mit eigenem PostgreSQL-Port, statt nur wegen
      desselben Host-Ports als serielle Kette. Der separate e2e-smoke-Job geht in
      e2e-paranoid auf, das die Smoke-Spec ohnehin mit ausführt; die wiederholten
      Setup-Schritte bündelt scripts/ci/setup.sh. check-release-gates.mjs prüft
      statt der Serialisierung eindeutige Ports, konsistente Datenbank-URLs und die
      Abhängigkeit vom Quality-Job. Alle bisherigen Prüf-, Test- und
      Nachweisschritte bleiben erhalten; der Testnachweis „Browser E2E“ entfällt
      zugunsten des unveränderten Nachweises „E2E Paranoid“. Keine fachliche
      Freigabe.
    tests:
      - scripts/release/tests/check-release-gates.test.mjs
      - packages/db/src/__tests__/migration-cutoff-ci.test.ts
      - apps/web/src/server/mandate-expansion/__tests__/service-db-ci.test.ts
    reviewer: Claude (automatisierter technischer Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20261005-041
    date: '2026-10-05'
    paths:
      - .forgejo/workflows/ci.yml
      - .forgejo/workflows/release.yml
    rule_ids:
      - ASSURANCE-RELEASE-EVIDENCE-001
      - AUDIT-RFC3161-ANCHOR-001
      - AUDIT-VERIFY-ALERT-001
    reason: >-
      Alle Workflows (ci.yml, release.yml u. a.) beziehen die Node-Version aus
      .nvmrc (24.19.0, identisch mit der gepinnten Host-Laufzeit), statt je Schritt
      node-version 24 zu setzen; CI-Jobs installieren ohne --ignore-scripts mit
      genau den in allowBuilds freigegebenen Install-Skripten statt
      handgepflegter pnpm-rebuild-Listen. Web- und Worker-Image teilen eine
      digest-gepinnte Basis. Release-Gates, Signatur- und Manifestprüfung,
      Testnachweise, RFC-3161-Anker und Prüfalarme bleiben unverändert. Keine
      fachliche Freigabe.
    tests:
      - scripts/tests/check-docker-bases-pinned.test.mjs
      - scripts/release/tests/check-release-gates.test.mjs
    reviewer: Claude (automatisierter technischer Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20261005-040
    date: '2026-10-05'
    paths:
      - .forgejo/workflows/ci.yml
    rule_ids:
      - ASSURANCE-RELEASE-EVIDENCE-001
      - GWG-ACTIVATION-GATE-001
      - GWG-SELF-ONBOARDING-001
    reason: >-
      Die Altbestandstests für die GwG-Migration 034 und den Onboarding-Backfill
      041 stehen nicht mehr als Inline-Bash in ci.yml, sondern als SQL-Fixtures
      und -Erwartungen unter scripts/ci/migration-cutoff, ausgeführt von
      scripts/ci/migration-cutoff.sh. Sie laufen im upgrade-path-Job bei jedem
      CI-Lauf statt nur nach einem v*-Tag und lokal. Das SQL der Fixtures und
      Erwartungen ist gegenüber der bisherigen Fassung unverändert; ein Guard-Test
      hält die Schritte unbedingt und die Cutoffs korrekt. Keine fachliche
      Freigabe.
    tests:
      - packages/db/src/__tests__/migration-cutoff-ci.test.ts
    reviewer: Claude (automatisierter technischer Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20261005-039
    date: '2026-10-05'
    paths:
      - .forgejo/workflows/ci.yml
      - scripts/release/generate-update-key.mjs
      - scripts/release/verify-release-version.mjs
    rule_ids:
      - ASSURANCE-RELEASE-EVIDENCE-001
      - AUDIT-RFC3161-ANCHOR-001
      - AUDIT-VERIFY-ALERT-001
    reason: >-
      ESLint läuft je Quality-Lauf nur noch einmal: React-Compiler-Regeln sind
      Fehler, die bestehende Komplexitätsschuld steht je Datei in
      eslint-suppressions.json und kann nur sinken. Der Quality-Job in ci.yml ruft
      deshalb die beiden entfallenen Baseline-Skripte nicht mehr auf. Die
      Release-Skripte generate-update-key.mjs und verify-release-version.mjs sind
      nur neu formatiert (Prettier erfasst jetzt alle .mjs-Dateien). Release-Gates,
      Testnachweise, RFC-3161-Anker und Prüfalarme bleiben unverändert. Keine
      fachliche Freigabe.
    tests:
      - scripts/release/tests/check-release-gates.test.mjs
      - scripts/release/tests/verify-release-version.test.mjs
      - scripts/tests/check-paranoid-e2e.test.mjs
    reviewer: Claude (automatisierter technischer Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20261005-038
    date: '2026-10-05'
    paths:
      - apps/web/src/app/portal/(protected)/layout.tsx
    rule_ids:
      - ACCESS-TENANT-RLS-001
    reason: >-
      Die Kopfleiste des Mandantenportals erhält nur die CSS-Klasse app-topbar,
      damit der Glaseffekt des modernen Modus ausschließlich die Kopfleiste trifft
      statt sticky Tabellenzellen und Aktionsleisten. Sitzungsprüfung,
      Tenant-Kontext und Zugriffsentscheidungen des Layouts bleiben unverändert.
      Keine fachliche Freigabe.
    tests:
      - apps/web/src/app/__tests__/dark-mode-tokens.test.ts
      - apps/web/src/components/__tests__/accessible-display-css.test.ts
    reviewer: Claude (automatisierter technischer Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20261005-037
    date: '2026-10-05'
    paths:
      - apps/web/src/app/staff/(protected)/clients/[id]/_data.ts
      - apps/web/src/app/staff/(protected)/clients/[id]/page.tsx
    rule_ids:
      - ACCESS-SEARCH-SCOPE-001
      - REMINDER-TICKET-001
    reason: >-
      Das Mandanten-Cockpit lädt seine Daten in drei Transaktionen mit je eigenem
      Tenant-Kontext und derselben positiven Zugriffsprüfung wie bisher: Kopf
      (blockierend), Kartenblöcke (parallel gestartet, Abfragen abgeschalteter
      Module entfallen) und Dokumente (unverändert). Die Karten streamen in
      eigenen Suspense-Grenzen nach Kopf und Navigation. Die
      Wiedervorlagen-Abfrage und alle Sichtbarkeitsregeln bleiben unverändert;
      höchstens drei gleichzeitige Transaktionen je Aufruf. Keine fachliche
      Freigabe.
    tests:
      - apps/web/src/app/staff/(protected)/clients/[id]/__tests__/data.test.ts
      - apps/web/src/app/staff/(protected)/clients/[id]/__tests__/page-streaming.test.tsx
    reviewer: Claude (automatisierter technischer Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20261005-036
    date: '2026-10-05'
    paths:
      - .forgejo/workflows/ci.yml
      - apps/web/src/app/staff/(protected)/tax-deadlines/__tests__/page-render.test.tsx
      - apps/web/src/app/staff/(protected)/tax-deadlines/page.tsx
    rule_ids:
      - ACCESS-SEARCH-SCOPE-001
      - TAX-DEADLINE-AUTOREQUEST-001
      - ASSURANCE-RELEASE-EVIDENCE-001
    reason: >-
      Die Monatsansicht der Steuertermine zählt die Termine je Tag per groupBy
      unter derselben Sichtbarkeitsregel, statt alle Termine des Monats samt
      Mandant zu laden; Monatsraster und Tageszellen teilt sie mit dem
      Kanzleikalender. Das gerenderte HTML ist für Monatsansicht, Ansicht mit
      Filter und Suche sowie den Kanzleikalender byteidentisch, nur die Reihenfolge
      der Termine eines Tages ist jetzt fest. Ein Datenbanktest unter der App-Rolle
      mit RLS läuft im DB-CI-Job. Fristberechnung und automatische Anforderungen
      bleiben unverändert. Keine fachliche Freigabe.
    tests:
      - apps/web/src/server/tax-deadlines/__tests__/day-groups-db.test.ts
      - apps/web/src/lib/__tests__/tax-calendar-month.test.ts
      - apps/web/src/app/staff/(protected)/tax-deadlines/__tests__/page-render.test.tsx
    reviewer: Claude (automatisierter technischer Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20261005-035
    date: '2026-10-05'
    paths:
      - apps/web/src/app/staff/(protected)/clients/page.tsx
      - apps/web/src/app/staff/(protected)/tax-deadlines/__tests__/list-data.test.ts
      - apps/web/src/app/staff/(protected)/tax-deadlines/__tests__/page-render.test.tsx
      - apps/web/src/app/staff/(protected)/tax-deadlines/_list-data.ts
      - apps/web/src/app/staff/(protected)/tax-deadlines/page.tsx
    rule_ids:
      - ACCESS-SEARCH-SCOPE-001
      - TAX-DEADLINE-AUTOREQUEST-001
    reason: >-
      Die Kacheln „Überfällig“ und „Anstehend“ der Steuertermine zählen per
      count() mit exakt den Filtern der Listen einschließlich des
      Sichtbarkeitsfilters, statt die Länge der auf 100 bzw. 200 Zeilen begrenzten
      Listen anzuzeigen; beide Listen sind seitenweise blätterbar. Die
      Mandantenliste zählt wie Mandantenseite und CSV-Export keine gelöschten
      Dokumente mehr. Sichtbarkeitsregeln, Fristberechnung und automatische
      Anforderungen bleiben unverändert. Keine fachliche Freigabe.
    tests:
      - apps/web/src/app/staff/(protected)/tax-deadlines/__tests__/list-data.test.ts
      - apps/web/src/app/staff/(protected)/tax-deadlines/__tests__/page-render.test.tsx
      - apps/web/src/app/staff/(protected)/clients/__tests__/list-document-count.test.tsx
      - apps/web/src/app/portal/(protected)/dashboard/__tests__/page.test.tsx
    reviewer: Claude (automatisierter technischer Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20261005-034
    date: '2026-10-05'
    paths:
      - apps/web/next.config.mjs
      - apps/web/scripts/verify-standalone-trace.mjs
    rule_ids:
      - MAIL-INBOX-001
    reason: >-
      next.config.mjs führt bcryptjs zusätzlich als externes Serverpaket, weil die
      Staff-Passwortprüfung jetzt in einem begrenzten Worker-Thread-Pool läuft und
      das echte Modul lädt; das Standalone-Prüfskript sichert, dass das
      Produktionspaket bcryptjs auflöst. Die Einträge für den PDF-Vorabcheck der
      Mail-Anhänge (pdf-lib) und die übrigen Worker-Parser bleiben unverändert.
      Hash-Format, Kostenfaktor und Ergebnis der Passwortprüfung bleiben gleich.
      Keine fachliche Freigabe.
    tests:
      - apps/web/src/server/auth/__tests__/password-hash-pool.test.ts
      - apps/web/src/server/auth/__tests__/staff-login-enumeration.test.ts
    reviewer: Claude (automatisierter technischer Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20261005-033
    date: '2026-10-05'
    paths:
      - apps/web/src/instrumentation.ts
      - apps/web/src/server/auth/webauthn.ts
      - packages/db/prisma/migrations/20261005120000_fido_mds_snapshot/migration.sql
      - packages/db/prisma/schema.prisma
      - scripts/check-pnpm-supply-chain.sh
    rule_ids:
      - ACCESS-TENANT-RLS-001
      - AUDIT-HASH-CHAIN-001
    reason: >-
      Der signierte FIDO-Metadaten-BLOB wird nicht mehr im Request der
      Hardware-Anmeldung geladen und geprüft, sondern vom Hintergrundjob
      fido-mds-refresh alle 20 Minuten mit unveränderter Prüfung (Signer-Identität,
      Signatur, Kette, CRLs, Seriennummer, nextUpdate). Der geprüfte Stand liegt in
      neuen Snapshot-Spalten des bestehenden owner-only Ankers fido_mds_trust_state
      (Migration 20261005120000); keine neue Tabelle, keine Rechte der App-Rolle,
      keine neue RLS-Ausnahme. Die Web-App liest nur diesen Stand und sperrt
      Hardware-Vorgänge fail-closed, wenn kein Snapshot zur verankerten Serie
      existiert, die letzte Prüfung älter als eine Stunde ist oder nextUpdate
      erreicht ist. webauthn.ts wird ohne Änderung der öffentlichen API und der
      Audit-Ereignisse in Module aufgeteilt. Keine fachliche Freigabe.
    tests:
      - apps/web/src/server/auth/__tests__/webauthn.test.ts
      - apps/worker/src/jobs/__tests__/fido-mds-refresh.test.ts
      - apps/worker/src/jobs/__tests__/fido-mds-verify.test.ts
      - packages/db/src/__tests__/fido-mds-snapshot.test.ts
      - packages/db/src/__tests__/staff-webauthn-migration.test.ts
    reviewer: Claude (automatisierter technischer Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20261005-032
    date: '2026-10-05'
    paths:
      - apps/web/next.config.mjs
      - apps/web/scripts/verify-standalone-trace.mjs
      - apps/web/src/server/documents/__tests__/pdf-font-location.test.ts
      - apps/web/src/server/documents/pdf-fonts.ts
    rule_ids:
      - INV-ARCHIVE-EINVOICE-001
      - RISK-ARCHIVE-SNAPSHOT-001
      - CLIENT-ASSISTANCE-001
      - CLIENT-OFFBOARDING-001
      - MANDATE-STRUCTURE-001
      - PAYROLL-INTAKE-001
      - MAIL-INBOX-001
    reason: >-
      Die eingebetteten Noto-Schriften für Rechnungs-, Lohn-, Mandanten-,
      Mandatsstruktur-, Offboarding- und Subsumtions-PDFs liegen nicht mehr unter
      apps/web/public, sondern unter apps/web/assets/fonts/noto, und sind damit ohne
      Sitzung nicht mehr abrufbar. pdf-fonts.ts liest sie dort und prüft weiter die
      SHA-256-Werte aus manifest.json; eine übrig gebliebene Kopie unter public
      wird nicht verwendet. next.config.mjs nimmt das Verzeichnis für alle Routen
      ins Standalone-Paket auf, Prüfskript und Web-Image sichern Vorhandensein und
      Prüfsummen. Schriftdateien, Zeichenabdeckung und erzeugte PDFs bleiben
      unverändert. Keine fachliche Freigabe.
    tests:
      - apps/web/src/server/documents/__tests__/pdf-font-location.test.ts
      - apps/web/src/server/documents/__tests__/pdf-fonts.test.ts
    reviewer: Claude (automatisierter technischer Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20261005-031
    date: '2026-10-05'
    paths:
      - apps/web/src/app/api/staff/mailbox/oauth/route.ts
      - apps/web/src/app/staff/(protected)/mailbox/actions.ts
      - apps/web/src/server/settings/quantenlos.ts
      - packages/mail/src/imap.ts
      - packages/mail/src/smtp-settings.ts
    rule_ids:
      - MAIL-INBOX-001
      - AUDIT-HASH-CHAIN-001
    reason: >-
      Neue Secret-Box-Werte (SMTP-Passwort, Quantenlos-Token, n8n-Schlüssel,
      Postfach-Secret und Token-Cache, OAuth-State) werden als v3 mit Schlüssel-ID
      geschrieben und per AAD an Kanzlei, Ablageort und Feld gebunden; ein in der
      Datenbank kopierter Wert lässt sich nicht mehr entschlüsseln. Der optionale
      Schlüsselbund SECRET_BOX_KEYRING erlaubt eine Rotation ohne Ausfall; v1/v2
      bleiben lesbar. Der MAC-Schlüssel der Audit-Checkpoints leitet sich weiter
      allein aus SECRET_BOX_KEY bzw. AUTH_SECRET ab, bestehende Checkpoints bleiben
      gültig. Das Kommando secret-box:rewrap verschlüsselt Bestandswerte ohne
      Klartextänderung neu. Postfachabruf, SMTP-Versand und Audit-Kette bleiben
      fachlich unverändert. Keine fachliche Freigabe.
    tests:
      - packages/crypto/src/__tests__/secret-box.test.ts
      - packages/crypto/src/__tests__/secret-slots.test.ts
      - packages/crypto/src/__tests__/audit-checkpoint-key.test.ts
      - packages/db/src/__tests__/secret-box-rewrap.test.ts
      - packages/mail/src/__tests__/imap.test.ts
      - packages/mail/src/__tests__/microsoft-cache.test.ts
      - apps/web/src/server/mailbox/__tests__/import.test.ts
    reviewer: Claude (automatisierter technischer Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20261005-030
    date: '2026-10-05'
    paths:
      - apps/web/src/app/api/staff/documents/[id]/new-version/commit/route.ts
      - apps/web/src/app/api/staff/documents/commit/__tests__/route-toctou.test.ts
      - apps/web/src/app/api/staff/documents/commit/route.ts
      - apps/web/src/app/gwg-onboarding/__tests__/actions-expiry.test.ts
      - apps/web/src/app/gwg-onboarding/__tests__/bound-draft-submit.test.ts
      - apps/web/src/app/gwg-onboarding/actions.ts
      - apps/web/src/app/staff/(protected)/clients/[id]/gwg/__tests__/actions.test.ts
      - apps/web/src/app/staff/(protected)/clients/[id]/gwg/id-document-actions.ts
      - apps/web/src/server/documents/upload-helpers.ts
      - apps/web/src/server/gwg-onboarding/__tests__/identity-persistence.test.ts
      - apps/web/src/server/gwg-onboarding/identity-persistence.ts
      - apps/web/src/server/gwg-onboarding/submission-transaction.ts
      - apps/web/src/server/gwg/__tests__/identity-pdf-pages.test.ts
      - apps/web/src/server/gwg/__tests__/identity-source.test.ts
      - apps/web/src/server/gwg/identity-pdf-pages.ts
      - apps/web/src/server/gwg/identity-source.ts
      - packages/db/prisma/migrations/20261005140000_document_version_pdf_page_count/migration.sql
      - packages/db/prisma/schema.prisma
    rule_ids:
      - GWG-IDENTIFICATION-EVIDENCE-001
      - GWG-SELF-ONBOARDING-001
      - GWG-OCR-ASSIST-001
      - GWG-PERSON-LINKS-001
      - DOC-UPLOAD-JOURNAL-001
      - DOC-VERSION-IMMUTABILITY-001
      - DOC-OBJECT-LOCK-001
    reason: >-
      Die Seitenzahl einer PDF-Ausweisquelle wird beim Upload (Staff-Upload, neue
      Version, Onboarding) einmalig aus genau diesen Bytes im begrenzten
      Worker-Thread gezählt und in der neuen, nullbaren Spalte
      document_version.pdf_page_count gespeichert (Migration 20261005140000, CHECK
      >= 0, kein Backfill). Die Prüfung der Ausweisausschnitte unter Lifecycle-Lock
      liest keine Originalbytes mehr; Altbestand ohne Wert wird vor der Transaktion
      gezählt und nur für dieselbe Version-ID und denselben SHA-256 akzeptiert.
      Speicherfehler, Hash-Abweichungen und unlesbare PDFs führen an derselben
      Stelle zur selben Ablehnung; eine PDF jenseits der Worker-Grenzen gilt als
      unlesbar. Trigger und Unveränderlichkeitsschutz von document_version bleiben
      unverändert. Keine fachliche Freigabe.
    tests:
      - apps/web/src/server/gwg/__tests__/identity-pdf-pages.test.ts
      - apps/web/src/server/gwg/__tests__/identity-source.test.ts
      - apps/web/src/server/gwg-onboarding/__tests__/identity-persistence.test.ts
      - apps/web/src/app/gwg-onboarding/__tests__/bound-draft-submit.test.ts
      - packages/db/src/__tests__/document-version-pdf-page-count.test.ts
    reviewer: Claude (automatisierter technischer Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20261005-029
    date: '2026-10-05'
    paths:
      - apps/web/next.config.mjs
      - apps/web/scripts/verify-standalone-trace.mjs
      - apps/web/src/server/risk/__tests__/extract-text-limits.test.ts
      - apps/web/src/server/risk/__tests__/extract-text.test.ts
      - apps/web/src/server/risk/extract-text.ts
      - packages/mail/src/attachments.ts
    rule_ids:
      - MAIL-INBOX-001
      - RISK-AI-SUGGESTION-001
      - RISK-ARCHIVE-SNAPSHOT-001
    reason: >-
      Der PDF-Vorabcheck für Mail-Anhänge lagert seinen begrenzten Worker-Thread
      unverändert nach @taxtronik/mail/bounded-worker aus; dieselbe Begrenzung
      (30 s, 256 MB Heap, 512 MiB RSS) liest jetzt auch PDF- und DOCX-Texte für die
      Subsumtionsakte außerhalb des Web-Event-Loops. Unlesbare Dateien enden mit
      einer allgemeinen Meldung statt den Prozess zu blockieren. next.config.mjs
      und der Standalone-Prüfer nehmen die Parser-Pakete samt Abhängigkeiten in
      die Produktionsausgabe auf. Annahme- und Ablehnungsregeln für Anhänge,
      extrahierter Text und Analyseablauf bleiben unverändert. Keine fachliche
      Freigabe.
    tests:
      - apps/web/src/server/risk/__tests__/extract-text-limits.test.ts
      - apps/web/src/server/risk/__tests__/extract-text.test.ts
      - apps/web/src/server/util/__tests__/worker-parser.test.ts
      - packages/mail/src/__tests__/attachment-resource-limits.test.ts
      - packages/mail/src/__tests__/attachments.test.ts
    reviewer: Claude (automatisierter technischer Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20261005-028
    date: '2026-10-05'
    paths:
      - apps/web/src/server/dsgvo/__tests__/client-retention.test.ts
      - apps/web/src/server/dsgvo/client-retention.ts
      - apps/web/src/server/gwg/retention.ts
      - apps/web/src/server/update/manifest.ts
    rule_ids:
      - ASSURANCE-RELEASE-EVIDENCE-001
      - CLIENT-MANDATE-LIFECYCLE-001
      - DSGVO-MANDATE-ANONYMIZATION-001
      - GWG-RETENTION-DESTRUCTION-001
      - POA-SIGNER-RETENTION-001
      - RISK-ARCHIVE-SNAPSHOT-001
    reason: >-
      Die Admin-Übersicht ruft den Update-Server nicht mehr bei jedem Aufruf ab;
      die unveränderte Prüfung des signierten Manifests (Signatur, striktes Schema,
      Größen- und Zeitgrenzen) wandert nach @taxtronik/config und läuft als
      Hintergrundjob alle sechs Stunden, die Seite liest das gespeicherte Ergebnis.
      Die Kacheln zählen löschreife GwG-Belege und fällige Anonymisierungen per
      COUNT. Der Anonymisierungsfilter ist genau isClientAnonymizationDue, der
      GwG-Filter bildet Fristbeginn und Löschfrist von findDueGwgDeletionDocs nach;
      ein PostgreSQL-Test prüft die Gleichheit zu fünf Stichtagen. Fristlogik,
      Review-Queues und Löschentscheidungen bleiben unverändert. Keine fachliche
      Freigabe.
    tests:
      - apps/worker/src/jobs/__tests__/update-check.test.ts
      - packages/config/src/__tests__/update-check-result.test.ts
      - packages/db/src/__tests__/gwg-retention-count.test.ts
      - apps/web/src/server/dsgvo/__tests__/client-retention.test.ts
    reviewer: Claude (automatisierter technischer Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20261005-027
    date: '2026-10-05'
    paths:
      - .forgejo/workflows/ci.yml
      - apps/web/src/app/staff/(protected)/year-end/actions.ts
      - apps/web/src/app/staff/(protected)/year-end/page.tsx
    rule_ids:
      - YEAR-END-CAMPAIGN-001
      - ASSURANCE-RELEASE-EVIDENCE-001
    reason: >-
      Die Jahreswechsel-Übersicht blättert Kampagnen (5 je Seite) und Einträge
      (50 je Seite), ermittelt die Statusverteilung per groupBy und ersetzt
      find()-Schleifen durch Maps; Einreichungen und Anforderungen werden nur für
      angezeigte Einträge geladen. Der Rollout lädt Daten vorab und legt
      Einreichungen, Anforderungen und Zuordnungen gesammelt per createMany an; die
      Berechtigungsprüfung je Mandant und die Grenze von 200 Mandanten je Rollout
      bleiben. Ein opt-in Datenbanktest läuft im DB-CI-Job. Kampagnenlogik und
      Ergebnis je Mandant bleiben unverändert. Keine fachliche Freigabe.
    tests:
      - apps/web/src/server/workflows/__tests__/year-end-rollout.test.ts
      - apps/web/src/server/workflows/__tests__/year-end-db.test.ts
    reviewer: Claude (automatisierter technischer Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20261005-026
    date: '2026-10-05'
    paths:
      - apps/web/src/app/staff/(protected)/clients/[id]/tax-schedule/__tests__/actions.test.ts
      - apps/web/src/app/staff/(protected)/clients/[id]/tax-schedule/actions.ts
      - packages/tax/src/__tests__/materialize.test.ts
      - packages/tax/src/materialize.ts
    rule_ids:
      - TAX-DEADLINE-AUTOREQUEST-001
      - TAX-DEADLINE-WORKDAY-001
    reason: >-
      Beim Speichern eines Steuertermin-Zeitplans materialisiert die
      Web-Transaktion nur noch die Termine dieses Mandanten statt aller Termine der
      Kanzlei unter einem kanzleiweiten Lock; MaterializeParams erhält dafür eine
      optionale clientId. Vorwarnung und automatische Anforderung erstellt der
      sofort angestoßene Hintergrundlauf, nicht mehr der Speichervorgang selbst.
      Ein Datenbanktest belegt für den Mandanten dieselben Termine wie der
      kanzleiweite Lauf und unveränderte andere Mandanten. Fristberechnung,
      Werktagsregeln und Anforderungsentscheidungen bleiben unverändert. Keine
      fachliche Freigabe.
    tests:
      - packages/tax/src/__tests__/materialize.test.ts
      - apps/web/src/app/staff/(protected)/clients/[id]/tax-schedule/__tests__/actions.test.ts
    reviewer: Claude (automatisierter technischer Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20261005-025
    date: '2026-10-05'
    paths:
      - apps/web/src/app/portal/(protected)/interactions/actions.ts
      - apps/web/src/app/portal/(protected)/layout.tsx
      - apps/web/src/app/staff/(protected)/admin/settings/branding-actions.ts
      - apps/web/src/app/staff/(protected)/interactions/actions.ts
      - apps/web/src/app/staff/(protected)/knowledge/context/actions.ts
      - apps/web/src/app/staff/(protected)/stbvv/actions.ts
      - apps/web/src/app/staff/(protected)/year-end/actions.ts
      - apps/web/src/server/auth/portal-profiles.ts
      - apps/web/src/server/settings/branding.ts
      - apps/web/src/server/settings/legal.ts
      - apps/web/src/server/settings/modules.ts
      - apps/web/src/server/settings/portal-features.ts
      - apps/web/src/server/settings/smtp.ts
      - apps/web/src/server/settings/tax-region.ts
      - apps/web/src/server/settings/tenant-settings.ts
      - packages/mail/src/index.ts
      - packages/mail/src/smtp-settings.ts
    rule_ids:
      - ACCESS-TENANT-RLS-001
      - AUDIT-HASH-CHAIN-001
      - CLIENT-FEEDBACK-001
      - CLIENT-MANDATE-LIFECYCLE-001
      - KNOWLEDGE-CONTEXT-001
      - PORTAL-INBOX-SUBMISSION-001
      - STBVV-CALCULATION-001
      - TAX-DEADLINE-AUTOREQUEST-001
      - TAX-DEADLINE-WORKDAY-001
      - TAX-NOTICE-DECISION-001
      - WORKFLOW-LIFECYCLE-001
      - YEAR-END-CAMPAIGN-001
    reason: >-
      Staff- und Portal-Layout laden ihre Einstellungen (Branding, Module,
      Portal-Funktionen, Darstellung) mit Glocke beziehungsweise Mandantenprofil in
      einer Transaktion und je Request gecacht; nur das Branding wird prozessweit
      60 Sekunden gecacht und beim Schreiben geleert. getSetupStatus läuft in einer
      Transaktion; Modulprüfungen innerhalb laufender Transaktionen nutzen die
      Tx-Variante statt einer zweiten Verbindung. App- und Owner-Pools werden je
      Dienst über eigene Variablen bemessen, doctor prüft die Summe gegen
      max_connections. Geprüfte Einstellungen, Modulentscheidungen und
      Zugriffsregeln bleiben unverändert. Keine fachliche Freigabe.
    tests:
      - apps/web/src/server/settings/__tests__/layout-settings.test.ts
      - apps/web/src/server/settings/__tests__/module-checks-in-transactions.test.ts
    reviewer: Claude (automatisierter technischer Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20261005-024
    date: '2026-10-05'
    paths:
      - apps/web/src/app/staff/(protected)/clients/[id]/reminders/actions.ts
      - apps/worker/src/jobs/reminder-done-notify.ts
    rule_ids:
      - REMINDER-TICKET-001
    reason: >-
      Der verzögerte Auftrag „Wiedervorlage erledigt“ trägt in Redis nur noch
      Tenant, Wiedervorlage und Mitarbeitenden; Betreff und Name lädt der Worker aus
      der Datenbank. Erledigte Aufträge werden nach 24 Stunden, fehlgeschlagene
      nach 7 Tagen entfernt, Altaufträge beim Worker-Start bereinigt und im alten
      Format weiterhin verarbeitet. Empfänger, Zeitpunkt und Inhalt der
      Benachrichtigung bleiben unverändert. Keine fachliche Freigabe.
    tests:
      - apps/worker/src/jobs/__tests__/reminder-done-notify.test.ts
    reviewer: Claude (automatisierter technischer Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20261005-023
    date: '2026-10-05'
    paths:
      - apps/worker/src/jobs/audit-rotate.ts
      - apps/worker/src/jobs/gwg-expiry-check.ts
      - apps/worker/src/jobs/poa-expiry-check.ts
      - apps/worker/src/jobs/reminders-daily.ts
    rule_ids:
      - AUDIT-ARCHIVE-001
      - GWG-REVERIFICATION-VALIDITY-001
      - POA-LIFECYCLE-001
      - TAX-NOTICE-APPEAL-001
      - REMINDER-TICKET-001
    reason: >-
      Fünf Worker-Jobs registrieren ihren eigenen failed-Handler nicht mehr
      zusätzlich zur Worker-Fabrik, sodass Job-Fehler nicht doppelt im Log stehen.
      Die Web-Hilfen für Steuertermin-Materialisierung und erledigte
      Wiedervorlagen protokollieren fehlgeschlagene Entfernungen eingeplanter
      Aufträge, statt sie zu verschlucken. Joblogik, Zeitpläne und Ergebnisse
      bleiben unverändert. Keine fachliche Freigabe.
    tests:
      - apps/worker/src/__tests__/worker-registry.test.ts
    reviewer: Claude (automatisierter technischer Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20261005-022
    date: '2026-10-05'
    paths:
      - apps/worker/src/jobs/audit-verify-check.ts
      - apps/worker/src/jobs/backup-drill.ts
      - apps/worker/src/jobs/gwg-expiry-check.ts
      - apps/worker/src/jobs/invoice-overdue-check.ts
      - apps/worker/src/jobs/poa-expiry-check.ts
      - apps/worker/src/jobs/reminder-done-notify.ts
      - apps/worker/src/jobs/reminders-daily.ts
      - apps/worker/src/jobs/sanctions-refresh.ts
      - apps/worker/src/jobs/tax-deadline-materialize.ts
      - packages/db/src/notification.ts
    rule_ids:
      - ACCESS-NOTIFICATION-RECIPIENT-001
      - AUDIT-VERIFY-ALERT-001
      - BACKUP-DRILL-INTEGRITY-001
      - GWG-RETENTION-DESTRUCTION-001
      - GWG-REVERIFICATION-VALIDITY-001
      - GWG-SCREENING-001
      - INV-DUE-OVERDUE-001
      - POA-LIFECYCLE-001
      - REMINDER-TICKET-001
      - TAX-CONTROL-STATUS-001
      - TAX-DEADLINE-AUTOREQUEST-001
      - TAX-NOTICE-APPEAL-001
    reason: >-
      Alle Worker-Benachrichtigungen laufen über eine gemeinsame, batchfähige
      notify-Funktion auf Basis von upsertNotificationTx mit Textbereinigung, auch
      die RSS-Titel externer Feeds; Empfänger und Deduplizierung je Tag bleiben.
      Konflikte mit dem Tages-Deduplizierungsindex brechen die Transaktion nicht
      mehr ab. Eine Kettenbruch-Warnung zu einer neuen Bruchstelle wird als eigene
      Meldung geführt, weil die bisherige Aktualisierung der offenen Meldung am
      Scope-Trigger scheiterte und den Prüflauf abbrach. Empfängerregeln,
      Benachrichtigungsarten und Inhalte bleiben unverändert. Keine fachliche
      Freigabe.
    tests:
      - packages/db/src/__tests__/notification-batch.test.ts
      - apps/worker/src/__tests__/notify.test.ts
    reviewer: Claude (automatisierter technischer Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20261005-021
    date: '2026-10-05'
    paths:
      - apps/worker/src/jobs/audit-rotate.ts
      - apps/worker/src/jobs/storage-orphan-cleanup.ts
    rule_ids:
      - AUDIT-ARCHIVE-001
      - DOC-UPLOAD-JOURNAL-001
      - DOC-VERSION-IMMUTABILITY-001
      - DSGVO-OPERATIONAL-RETENTION-001
    reason: >-
      audit-rotate archiviert je Lauf aufeinanderfolgende Segmente und
      storage-orphan-cleanup arbeitet Stapel ab, bis nichts mehr fällig ist oder ein
      Zeitbudget von etwa zehn Minuten erreicht ist (beim Herunterfahren des Workers
      früher); bisher galten feste Mengen von 5.000 Einträgen pro Woche
      beziehungsweise 400 Objekten pro Tag. Beide Jobs melden den verbleibenden
      Rückstand, den die Jobübersicht anzeigt. Auswahl, Prüfungen vor Archivierung
      und Löschung, Segmentinhalt und Aufbewahrungsregeln bleiben unverändert.
      Keine fachliche Freigabe.
    tests:
      - apps/worker/src/jobs/__tests__/audit-rotate.test.ts
      - apps/worker/src/jobs/__tests__/storage-orphan-cleanup.test.ts
      - apps/worker/src/__tests__/run-budget.test.ts
    reviewer: Claude (automatisierter technischer Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20261005-020
    date: '2026-10-05'
    paths:
      - apps/worker/src/jobs/sanctions-refresh.ts
      - packages/tax/src/screening/core.ts
      - packages/tax/src/screening/persistence.ts
      - packages/tax/src/screening/prepared.test.ts
    rule_ids:
      - GWG-SCREENING-001
    reason: >-
      Der EU-Sanktionsabgleich bereitet die Aliasliste einmal je Lauf vor
      (normalisierte Namen und Bigramm-Mengen); ein Test belegt für 501 Einträge
      und 302 Prüfsubjekte identische Treffer, Bewertungen und Kürzungen wie der
      bisherige Algorithmus. Folgeläufe entstehen weiterhin idempotent je neuer
      Quellversion, aber nur noch für Läufe ohne Folgelauf zur aktuellen Version.
      Interne Hinweise gehen bei Namenstreffern wie bisher je Mandant an die Admins,
      ohne Treffer höchstens als ein Sammelhinweis je Kanzlei und Lauf statt je
      Mandant. Fehler beim Listenabruf werden protokolliert. Trefferlogik,
      Schwellen, Freigabesperren und Audit bleiben unverändert. Keine fachliche
      Freigabe; Wortlaut und Empfänger des Sammelhinweises sind fachlich zu
      bestätigen.
    tests:
      - packages/tax/src/screening/prepared.test.ts
      - apps/worker/src/jobs/__tests__/sanctions-refresh.test.ts
    reviewer: Claude (automatisierter technischer Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20261005-019
    date: '2026-10-05'
    paths:
      - .forgejo/workflows/ci.yml
      - apps/worker/src/jobs/reminders-daily.ts
      - packages/db/src/staff-client-access.ts
    rule_ids:
      - TAX-NOTICE-APPEAL-001
      - TAX-CONTROL-STATUS-001
      - ACCESS-NOTIFICATION-RECIPIENT-001
      - ACCESS-CLIENT-MODE-001
      - REMINDER-TICKET-001
      - ASSURANCE-RELEASE-EVIDENCE-001
    reason: >-
      Die tägliche Erinnerungsrunde verarbeitet je Kanzlei Abschnitte von 200
      Mandanten in eigenen kurzen Transaktionen und prüft den Mandantenzugriff der
      Empfänger mit der neuen Batch-Variante filterStaffAccessClientsTx, die Policy
      und Rollen einmal liest; ein Datenbanktest belegt paarweise Gleichheit mit
      der Einzelprüfung und dieselben Benachrichtigungen wie der bisherige Lauf.
      Der DB-CI-Job führt die neuen Worker-DB-Tests aus. Fälligkeiten, Empfänger
      und Benachrichtigungsinhalte bleiben unverändert. Keine fachliche Freigabe.
    tests:
      - packages/db/src/__tests__/staff-client-access-batch.test.ts
      - apps/worker/src/jobs/__tests__/reminders-daily-db.test.ts
    reviewer: Claude (automatisierter technischer Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20261005-018
    date: '2026-10-05'
    paths:
      - apps/worker/src/jobs/audit-anchor.ts
      - apps/worker/src/jobs/audit-rotate.ts
      - apps/worker/src/jobs/audit-verify-check.ts
      - apps/worker/src/jobs/backup-drill.ts
      - apps/worker/src/jobs/evidence-seal.ts
      - packages/db/prisma/migrations/20261005110100_audit_archive_tsa_status/migration.sql
      - packages/db/prisma/schema.prisma
      - packages/evidence/src/cli/verify.ts
    rule_ids:
      - AUDIT-ARCHIVE-001
      - AUDIT-RFC3161-ANCHOR-001
      - AUDIT-VERIFY-ALERT-001
      - BACKUP-DRILL-INTEGRITY-001
      - AUDIT-HASH-CHAIN-001
    reason: >-
      Alle Worker-Pfade wählen die Zeitstempelstelle über eine gemeinsame Funktion
      resolveTsa(tenantId, 'stamp' | 'verify') in derselben Reihenfolge (Kanzlei,
      TIMESTAMP_AUTHORITY_URL, Standard-TSA); die Prüfung vorhandener Tokens braucht
      in Produktion kein Netz. Scheitert beim Archivieren der RFC-3161-Stempel,
      wird das Segment wie bisher ohne Token archiviert, jetzt aber als PENDING
      geführt und von einem späteren Lauf nach Prüfung von Größe, SHA-256 und Kette
      des gesperrten Objekts nachgestempelt (STAMPED_LATE). Der Update-Trigger
      erlaubt ausschließlich diesen einmaligen Übergang und nur für die Token-
      Felder; Segmentgrenzen, Kettenanker, Datei-Hash und Speicherort bleiben
      unveränderlich. Keine fachliche Freigabe; die Prüffrage zur Nachholung bleibt
      offen.
    tests:
      - packages/db/src/__tests__/audit-archive-tsa-status.test.ts
      - apps/worker/src/__tests__/tsa-port.test.ts
      - apps/worker/src/jobs/__tests__/audit-rotate.test.ts
    reviewer: Claude (automatisierter technischer Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20261005-017
    date: '2026-10-05'
    paths:
      - .forgejo/workflows/ci.yml
      - packages/db/prisma/migrations/20261005110000_workflow_n8n_dispatch_settlement/migration.sql
      - packages/db/prisma/schema.prisma
    rule_ids:
      - WORKFLOW-LIFECYCLE-001
      - ASSURANCE-RELEASE-EVIDENCE-001
      - ACCESS-TENANT-RLS-001
    reason: >-
      Workflow-Übergaben an n8n, die nicht abonniert sind, bei abgeschaltetem n8n
      anfallen oder keine aktive Route haben (SKIPPED, UNROUTED, INVALID_EVENT),
      werden mit settled_status und settled_at abschließend verbucht statt
      minütlich erneut geholt; UNROUTED öffnet erst ein Admin-Replay wieder.
      Echte Schreibfehler werden mit Backoff von einer Minute bis einer Stunde
      wiederholt und auch bei vielen verbuchten Einträgen nachgezogen. Der
      DB-CI-Job führt die neuen Worker-DB-Tests aus. Workflow-Status und
      Ereignisinhalte bleiben unverändert. Keine fachliche Freigabe.
    tests:
      - apps/worker/src/jobs/__tests__/workflow-n8n-dispatch.test.ts
      - apps/worker/src/jobs/__tests__/workflow-n8n-dispatch-db.test.ts
      - apps/worker/src/__tests__/worker-db-ci.test.ts
    reviewer: Claude (automatisierter technischer Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20261005-016
    date: '2026-10-05'
    paths:
      - apps/worker/src/jobs/gwg-expiry-check.ts
      - apps/worker/src/jobs/poa-expiry-check.ts
    rule_ids:
      - GWG-REVERIFICATION-VALIDITY-001
      - GWG-RETENTION-DESTRUCTION-001
      - POA-LIFECYCLE-001
      - ACCESS-NOTIFICATION-RECIPIENT-001
    reason: >-
      GwG- und Vollmachts-Ablaufwarnungen gehen nur noch an zuständige
      Mitarbeitende, die aktiv sind und den Mandanten nach der bestehenden
      Zugriffsregel sehen dürfen; bleibt niemand übrig, an aktive ADMIN/PARTNER mit
      Zugriff. Bisher erhielten deaktivierte oder nicht mehr berechtigte Zuständige
      die Warnung, und der Admin-Fallback griff nur ohne jede Zuständigkeit.
      Fristen, Stufen und Inhalte der Warnungen bleiben unverändert. Keine
      fachliche Freigabe.
    tests:
      - apps/worker/src/__tests__/notification-recipients.test.ts
      - apps/worker/src/jobs/__tests__/gwg-expiry-check.test.ts
    reviewer: Claude (automatisierter technischer Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20261005-015
    date: '2026-10-05'
    paths:
      - apps/web/src/server/auth/portal.ts
      - apps/web/src/server/auth/staff.ts
    rule_ids:
      - ACCESS-TENANT-RLS-001
      - CLIENT-MANDATE-LIFECYCLE-001
    reason: >-
      Sitzungen im Kanzlei- und Mandantenportal enden spätestens 24 Stunden nach
      der ursprünglichen, signierten Anmeldezeit. Die Session-Fabrik begrenzt jede
      Erneuerung, Profilwechsel und direkte Ausstellung auf diese Grenze und weist
      ältere Tokens ab; Cookies ohne Anmeldezeit werden nie verlängert. Bisher
      verlängerte jeder Aufruf des Auth.js-Session-Endpunkts eine Sitzung um volle
      24 Stunden. Widerrufs-, Revisions- und Mandatsprüfungen bleiben unverändert.
      Keine fachliche Freigabe.
    tests:
      - apps/web/src/server/auth/__tests__/session-renewal.test.ts
      - apps/web/src/server/auth/__tests__/session-factory.test.ts
    reviewer: Claude (automatisierter technischer Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20261005-014
    date: '2026-10-05'
    paths:
      - apps/web/src/app/staff/(auth)/login/actions.ts
      - apps/web/src/app/staff/(auth)/login/page.tsx
      - apps/web/src/app/staff/(auth)/login/password/route.ts
      - apps/web/src/server/auth/staff.ts
    rule_ids:
      - ACCESS-TENANT-RLS-001
    reason: >-
      Die Mitarbeiteranmeldung prüft das Passwort nur noch einmal im neuen
      Staff-Login-Service. Der zweite Schritt (TOTP, Recovery-Code,
      TOTP-Ersteinrichtung) löst statt einer erneuten Passwortprüfung ein fünf
      Minuten gültiges Einmal-Ticket ein, das an Zweck, Konto, Tenant,
      Auth-Revision und Passwort-Hash gebunden ist und in Redis nur als Hash liegt;
      ohne Redis schlägt die Anmeldung geschlossen fehl. Passwort-, TOTP-, Replay-
      und Backup-Code-Prüfungen, Limits, Sperrlogik und Audit-Ereignisse bleiben
      unverändert. Keine fachliche Freigabe.
    tests:
      - apps/web/src/server/auth/__tests__/staff-login-ticket.test.ts
      - apps/web/src/app/staff/(auth)/login/__tests__/totp-enrollment.test.ts
    reviewer: Claude (automatisierter technischer Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20261005-013
    date: '2026-10-05'
    paths:
      - apps/web/src/app/staff/(auth)/login/actions.ts
      - apps/web/src/server/auth/staff.ts
      - apps/web/src/server/rate-limit/index.ts
    rule_ids:
      - ACCESS-TENANT-RLS-001
    reason: >-
      Die Mitarbeiteranmeldung antwortet für unbekannte Kanzlei, unbekanntes,
      deaktiviertes, gesperrtes oder auf Hardware-Schlüssel umgestelltes Konto und
      falsches Passwort mit derselben Meldung und führt in jedem Fall genau einen
      bcrypt-Vergleich aus, bei nicht zulässigen Konten gegen einen festen
      Dummy-Hash gleicher Kosten. Konto- und E-Mail-gebundene Limits sowie die
      Sperrlogik bleiben unverändert. Keine fachliche Freigabe.
    tests:
      - apps/web/src/server/auth/__tests__/staff-login-enumeration.test.ts
    reviewer: Claude (automatisierter technischer Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20261005-012
    date: '2026-10-05'
    paths:
      - apps/web/src/app/api/portal/logout/route.ts
      - apps/web/src/app/staff/(auth)/login/password/route.ts
      - apps/web/src/server/auth/portal-session.ts
      - apps/web/src/server/auth/portal.ts
      - apps/web/src/server/auth/staff.ts
    rule_ids:
      - ACCESS-TENANT-RLS-001
      - CLIENT-MANDATE-LIFECYCLE-001
    reason: >-
      Session-Cookies von Kanzlei und Mandantenportal werden nur noch über eine
      Session-Fabrik je Oberfläche gelesen, ausgestellt und gelöscht; Auth.js
      erhält Sitzungseinstellungen, JWT-Codec und Cookie-Namen aus dieser Fabrik. In
      Produktion akzeptiert der Server ausschließlich den konfigurierten
      __Host-/__Secure-Namen. Der ungenutzte Portal-Credentials-Provider entfällt,
      der über /api/auth/portal/callback/credentials einen zweiten, öffentlich
      erreichbaren Anmeldeweg bot und einen Magic-Link verbrauchen konnte; der
      Magic-Link-Ablauf bleibt unverändert. Die wirkungslose Angabe updateAge
      entfällt. Widerrufs-, Revisions- und Mandatsprüfungen bleiben unverändert.
      Keine fachliche Freigabe.
    tests:
      - apps/web/src/server/auth/__tests__/session-factory.test.ts
    reviewer: Claude (automatisierter technischer Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20261005-011
    date: '2026-10-05'
    paths:
      - apps/web/src/app/gwg-onboarding/__tests__/actions-expiry.test.ts
      - apps/web/src/app/gwg-onboarding/__tests__/bound-draft-submit.test.ts
      - apps/web/src/app/gwg-onboarding/__tests__/identity-source.test.ts
      - apps/web/src/app/gwg-onboarding/actions.ts
      - apps/web/src/server/gwg-onboarding/__tests__/invite-uploads.test.ts
      - apps/web/src/server/gwg-onboarding/__tests__/submission-validation.test.ts
      - apps/web/src/server/gwg-onboarding/invite-uploads.ts
      - apps/web/src/server/gwg-onboarding/submission-validation.ts
      - packages/db/prisma/migrations/20261005100700_gwg_invite_uploads_by_fk/migration.sql
      - packages/db/prisma/schema.prisma
    rule_ids:
      - GWG-SELF-ONBOARDING-001
      - GWG-IDENTIFICATION-EVIDENCE-001
      - GWG-OCR-ASSIST-001
      - DOC-UPLOAD-JOURNAL-001
      - ACCESS-TENANT-RLS-001
    reason: >-
      Alle Lesepfade des GwG-Onboardings ordnen Uploads der Einladung über den
      Fremdschlüssel document.gwg_onboarding_invite_id zu, beschränkt auf Dokumente
      mit sauberer Version; für offene Einladungen ist das genau die bisherige
      Menge. Die Verwerfen-Funktion prüft nicht mehr das JSON-Array; Attribute,
      Rechte und Meldungen bleiben. Das Array uploaded_document_ids wird nach dem
      Expand/Contract-Verfahren für Rollbacks weiter gepflegt, aber nicht mehr
      gelesen. Die Onboarding-Übersicht der Kanzlei zeigt einzeln vernichtete
      Belege nicht mehr an. Zulässige Uploads und Verwerfen-Regeln des anonymen
      Ablaufs bleiben unverändert. Keine fachliche Freigabe.
    tests:
      - apps/web/src/server/gwg-onboarding/__tests__/invite-uploads.test.ts
      - packages/db/src/__tests__/gwg-onboarding-document-discard.test.ts
    reviewer: Claude (automatisierter technischer Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20261005-010
    date: '2026-10-05'
    paths:
      - packages/db/prisma/migrations/20261005100600_status_text_checks/migration.sql
      - packages/db/prisma/schema.prisma
    rule_ids:
      - MAIL-INBOX-001
      - BWA-PROJECTION-001
    reason: >-
      inbound_message.status und bwa_plan.status erhalten CHECK-Constraints mit
      genau den Werten, die der Code schreibt (PENDING, BLOCKED, COMPLETE
      beziehungsweise DRAFT, FINAL). Eine vorgeschaltete Datenprüfung bricht die
      Migration bei abweichendem Bestand mit Werten und Anzahl ab. Schreibpfade,
      Statusübergänge und Regeln bleiben unverändert. Keine fachliche Freigabe.
    tests:
      - packages/db/src/__tests__/status-text-checks.test.ts
    reviewer: Claude (automatisierter technischer Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20261005-009
    date: '2026-10-05'
    paths:
      - packages/db/prisma/migrations/20261005100500_drop_redundant_indexes/migration.sql
      - packages/db/prisma/schema.prisma
    rule_ids:
      - AUDIT-HASH-CHAIN-001
      - TAX-CONTROL-STATUS-001
      - DOC-VERSION-IMMUTABILITY-001
    reason: >-
      Die Migration entfernt 18 B-Tree-Indizes, die jeweils vollständig durch einen
      anderen Index mit denselben führenden Spalten gedeckt sind, darunter
      document_version_document_id_idx und audit_seal_tenant_id_seal_date_idx.
      Alle Unique-Constraints bleiben; der redundante, aber von der
      GwG-Invariante 043 verlangte Index gwg_representative_gwg_check_id_idx bleibt.
      Abfragen nutzen die deckenden Indizes; Daten, Regeln und Zugriffe bleiben
      unverändert. Keine fachliche Freigabe.
    tests:
      - packages/db/src/__tests__/redundant-indexes.test.ts
    reviewer: Claude (automatisierter technischer Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20261005-008
    date: '2026-10-05'
    paths:
      - .forgejo/workflows/ci.yml
      - packages/db/prisma/migrations/20261005100400_fk_indexes_followup/migration.sql
      - packages/db/prisma/schema.prisma
    rule_ids:
      - ASSURANCE-RELEASE-EVIDENCE-001
      - INV-STORNO-REFERENCE-001
      - INV-TIME-ENTRY-CLAIM-001
      - WORKFLOW-DEPENDENCY-001
      - TAX-NOTICE-APPEAL-001
    reason: >-
      Neue Indizes auf time_entry.invoice_id, workflow_dependency.successor_item_id
      und tax_notice.filing_id beschleunigen Fremdschlüsselprüfungen bei Storno und
      Löschung sowie Workflow-Bereitschaft und Bescheidzuordnung. Die neue
      CI-Prüfung verify:fk-indexes läuft im db-Job direkt nach verify:rls und meldet
      Fremdschlüssel ohne führenden Index mit begründeter Allowlist. Bestehende
      Gates, Regeln und Datenzugriffe bleiben unverändert. Keine fachliche Freigabe.
    tests:
      - packages/db/src/__tests__/fk-index-gate.test.ts
    reviewer: Claude (automatisierter technischer Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20261005-007
    date: '2026-10-05'
    paths:
      - packages/db/prisma/migrations/20261005100300_rls_policies_current_tenant_helper/migration.sql
    rule_ids:
      - ACCESS-TENANT-RLS-001
    reason: >-
      Sechs RLS-Policies lesen den Tenant-Kontext über app.current_tenant_id()
      statt über current_setting(...)::uuid; Name, Befehl, Rollen und permissiver
      Modus bleiben. Ein fehlender oder geleerter Kontext auf einer wiederverwendeten
      Pool-Verbindung liefert damit keine Zeilen statt eines Cast-Fehlers. Die
      Kontextfunktionen app.current_tenant_id, current_actor_id und
      current_actor_type sind PARALLEL SAFE. Sichtbare Zeilen bei gesetztem Kontext
      bleiben identisch. Keine fachliche Freigabe.
    tests:
      - packages/db/src/__tests__/rls-current-tenant-helper.test.ts
    reviewer: Claude (automatisierter technischer Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20261005-006
    date: '2026-10-05'
    paths:
      - packages/db/prisma/migrations/20261005100200_audit_log_action_actor_indexes/migration.sql
      - packages/db/prisma/schema.prisma
    rule_ids:
      - AUDIT-HASH-CHAIN-001
      - DSGVO-CONTACT-EXPORT-001
      - RISK-CATALOG-FOUR-EYES-001
      - TCMS-SAMPLE-PROOF-001
      - ACCESS-TENANT-RLS-001
    reason: >-
      Zwei neue Indizes auf audit_log, (tenant_id, action, id) und (tenant_id,
      actor_id, actor_type), beschleunigen Los-Liste, Vier-Augen-Prüfung des
      Risikokatalogs, Kategoriefilter der Audit-Seite und DSGVO-Kontaktauskunft.
      Die Reihenfolge der Akteur-Spalten folgt den unter RLS als Indexbedingung
      zulässigen LEAKPROOF-Operatoren. Hash-Kette, Inhalte und Leserechte von
      audit_log bleiben unverändert. Keine fachliche Freigabe.
    tests:
      - packages/db/src/__tests__/audit-log-reader-indexes.test.ts
    reviewer: Claude (automatisierter technischer Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20261005-005
    date: '2026-10-05'
    paths:
      - apps/web/src/app/api/staff/search/route.ts
      - packages/db/prisma/migrations/20261005100100_staff_search_trigram_candidates/migration.sql
    rule_ids:
      - ACCESS-SEARCH-SCOPE-001
      - ACCESS-TENANT-RLS-001
      - ACCESS-CLIENT-MODE-001
    reason: >-
      Die globale Kanzleisuche ermittelt je Kategorie zuerst Kandidaten-IDs über
      die Trigramm-Indizes mit der SECURITY-DEFINER-Funktion
      app.staff_search_candidates, deren Tenant ausschließlich aus
      app.current_tenant_id() stammt, und lädt danach nur diese IDs unter RLS mit
      den unveränderten Zugriffsfiltern und demselben Suchfilter. Was die zweite
      Stufe nicht sieht, erscheint nicht. Bekannte Grenze: Die erste Stufe prüft nur
      den Tenant; sehr breite Suchbegriffe können bei stark eingeschränkter
      Sichtbarkeit weniger Treffer liefern, weil höchstens fünf Kandidatenblöcke
      geladen werden. Keine fachliche Freigabe.
    tests:
      - packages/db/src/__tests__/staff-search-candidates.test.ts
      - apps/web/src/server/search/__tests__/staff-candidates.test.ts
    reviewer: Claude (automatisierter technischer Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20261005-004
    date: '2026-10-05'
    paths:
      - .forgejo/workflows/ci.yml
      - apps/web/src/app/api/staff/documents/__tests__/bulk-download-audit.test.ts
      - apps/web/src/app/api/staff/documents/__tests__/bulk-download-filenames.test.ts
      - apps/web/src/app/api/staff/documents/__tests__/bulk-download-readiness.test.ts
      - apps/web/src/app/api/staff/documents/__tests__/bulk-download-stream.test.ts
      - apps/web/src/app/api/staff/documents/download/route.ts
      - apps/web/src/app/api/staff/invoices/export/__tests__/module-gate.test.ts
      - apps/web/src/app/api/staff/invoices/export/route.ts
      - apps/web/src/app/api/staff/search/route.ts
      - apps/web/src/app/staff/(protected)/clients/page.tsx
      - apps/web/src/app/staff/(protected)/dashboard/actions.ts
      - apps/web/src/app/staff/(protected)/dashboard/page.tsx
      - apps/web/src/app/staff/(protected)/dashboard/widgets/my-work-basket.tsx
      - apps/web/src/app/staff/(protected)/documents/page.tsx
      - apps/web/src/app/staff/(protected)/invoices/__tests__/page.test.tsx
      - apps/web/src/app/staff/(protected)/invoices/page.tsx
      - apps/web/src/app/staff/(protected)/poa/page.tsx
      - apps/web/src/app/staff/(protected)/tax-deadlines/group/page.tsx
      - apps/web/src/app/staff/(protected)/tax-deadlines/page.tsx
      - apps/web/src/server/auth/rbac.ts
      - apps/web/src/server/dashboard/my-day.ts
      - apps/web/src/server/fristen/__tests__/kontrollbuch.test.ts
      - apps/web/src/server/fristen/kontrollbuch.ts
      - apps/web/src/server/work/basket.ts
    rule_ids:
      - ACCESS-CLIENT-MODE-001
      - ACCESS-TENANT-RLS-001
      - ACCESS-SEARCH-SCOPE-001
      - ACCESS-STAFF-PERMISSION-001
      - REMINDER-TICKET-001
      - ASSURANCE-RELEASE-EVIDENCE-001
      - AUDIT-RFC3161-ANCHOR-001
      - AUDIT-VERIFY-ALERT-001
      - DOC-UPLOAD-JOURNAL-001
      - DOC-VERSION-IMMUTABILITY-001
      - INV-DUE-OVERDUE-001
      - PORTAL-INBOX-SUBMISSION-001
      - TAX-CONTROL-STATUS-001
      - TAX-DEADLINE-AUTOREQUEST-001
    reason: >-
      Die Mandantensichtbarkeit (vertrauliche Mandanten, RESTRICTED-Modus) wird in
      Listen, Kalender, Dashboard, Arbeitskorb, Fristenkontrollbuch, Exporten,
      ZIP-Download und globaler Suche als Relationsfilter accessibleClientsWhereFor
      statt über NOT-IN-Listen aller gesperrten Mandanten-IDs geprüft; der alte
      Helfer entfällt. Ein PostgreSQL-Test belegt identische sichtbare Zeilen für
      OPEN und RESTRICTED, Admin und Mitarbeitende. Einzige beabsichtigte Änderung:
      Das Dashboard-Widget zeigt interne Wiedervorlagen ohne Mandant auch dann,
      wenn ein Mandant gesperrt ist. Der DB-CI-Job führt den neuen Test aus.
      Zugriffsentscheidungen bleiben unverändert. Keine fachliche Freigabe.
    tests:
      - apps/web/src/server/auth/__tests__/client-access-filter.test.ts
      - apps/web/src/server/auth/__tests__/client-access-filter-db.test.ts
      - apps/web/src/server/auth/__tests__/client-access-filter-ci.test.ts
    reviewer: Claude (automatisierter technischer Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20261005-003
    date: '2026-10-05'
    paths:
      - apps/web/src/app/staff/(protected)/clients/[id]/workflows/actions.ts
      - apps/web/src/server/workflows/auto-resume.ts
      - packages/db/src/workflow-lifecycle.ts
    rule_ids:
      - WORKFLOW-LIFECYCLE-001
      - CLIENT-FEEDBACK-001
    reason: >-
      Pausierte Workflows mit erreichtem Pausentermin setzt ein Worker-Job alle
      fünf Minuten fort, je Instanz in einer kurzen Tenant-Transaktion mit
      demselben Compare-and-Set auf PAUSED und erreichten Termin und derselben
      Evidence mit tatsächlichem Endstatus; bisher geschah das nur beim Rendern der
      Workflow-Seite eines Mandanten. Die Seite schreibt nicht mehr und zeigt eine
      abgelaufene Pause bis zum nächsten Lauf an. Statusregeln, Pausen- und
      Abbruchschutz bleiben unverändert. Keine fachliche Freigabe.
    tests:
      - apps/worker/src/jobs/__tests__/workflow-auto-resume.test.ts
      - apps/web/src/server/workflows/__tests__/auto-resume.test.ts
    reviewer: Claude (automatisierter technischer Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20261005-002
    date: '2026-10-05'
    paths:
      - apps/worker/src/jobs/risk-analyse-llm.ts
      - packages/db/src/risk-analysis.ts
    rule_ids:
      - RISK-AI-SUGGESTION-001
      - RISK-ARCHIVE-SNAPSHOT-001
    reason: >-
      Der Auftrag der KI-Subsumtion in Redis enthält nur noch Tenant, Analyse und
      den Hash des Sachverhalts; der Worker lädt den Text unter der bestehenden
      Analysesperre aus der Datenbank und arbeitet nur bei übereinstimmendem Hash.
      Erledigte Aufträge werden nach 24 Stunden, fehlgeschlagene nach 7 Tagen
      entfernt, Altaufträge beim Worker-Start bereinigt; Altaufträge mit Volltext
      werden weiterhin verarbeitet. Die drei bestehenden Aktualitätsprüfungen,
      Vorschlagslogik und Archivstand bleiben unverändert. Keine fachliche
      Freigabe.
    tests:
      - apps/worker/src/jobs/__tests__/risk-analyse-llm.test.ts
    reviewer: Claude (automatisierter technischer Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20261005-001
    date: '2026-10-05'
    paths:
      - apps/web/src/app/gwg-onboarding/__tests__/bound-draft-submit.test.ts
      - apps/web/src/app/gwg-onboarding/__tests__/identity-source.test.ts
      - apps/web/src/app/gwg-onboarding/actions.ts
      - apps/web/src/app/staff/(auth)/login/actions.ts
      - apps/web/src/app/staff/(protected)/clients/[id]/gwg/__tests__/actions.test.ts
      - apps/web/src/app/staff/(protected)/clients/[id]/gwg/id-document-actions.ts
      - apps/web/src/server/gwg-onboarding/__tests__/identity-persistence.test.ts
      - apps/web/src/server/gwg-onboarding/identity-persistence.ts
      - apps/web/src/server/gwg/__tests__/identity-source.test.ts
      - apps/web/src/server/gwg/identity-source.ts
      - apps/worker/src/jobs/audit-anchor.ts
      - apps/worker/src/jobs/audit-rotate.ts
      - apps/worker/src/jobs/audit-verify-check.ts
      - apps/worker/src/jobs/backup-drill.ts
      - apps/worker/src/jobs/dsgvo-retention.ts
      - apps/worker/src/jobs/evidence-seal.ts
      - apps/worker/src/jobs/gwg-expiry-check.ts
      - apps/worker/src/jobs/invoice-overdue-check.ts
      - apps/worker/src/jobs/magic-link-cleanup.ts
      - apps/worker/src/jobs/n8n-retention.ts
      - apps/worker/src/jobs/poa-expiry-check.ts
      - apps/worker/src/jobs/portal-inbox-cleanup.ts
      - apps/worker/src/jobs/reminder-done-notify.ts
      - apps/worker/src/jobs/reminders-daily.ts
      - apps/worker/src/jobs/risk-analyse-llm.ts
      - apps/worker/src/jobs/storage-orphan-cleanup.ts
      - apps/worker/src/jobs/tax-deadline-materialize.ts
      - apps/worker/src/jobs/workflow-feedback.ts
      - packages/mail/src/index.ts
    rule_ids:
      - ACCESS-TENANT-RLS-001
      - GWG-IDENTIFICATION-EVIDENCE-001
      - GWG-SELF-ONBOARDING-001
      - GWG-OCR-ASSIST-001
      - DOC-UPLOAD-JOURNAL-001
      - AUDIT-HASH-CHAIN-001
      - AUDIT-ARCHIVE-001
      - AUDIT-RFC3161-ANCHOR-001
      - AUDIT-VERIFY-ALERT-001
      - BACKUP-DRILL-INTEGRITY-001
      - DSGVO-OPERATIONAL-RETENTION-001
      - TAX-DEADLINE-AUTOREQUEST-001
      - INV-DUE-OVERDUE-001
      - POA-LIFECYCLE-001
      - REMINDER-TICKET-001
      - RISK-AI-SUGGESTION-001
      - WORKFLOW-LIFECYCLE-001
      - CLIENT-FEEDBACK-001
    reason: >-
      Alle 26 Worker entstehen über eine Fabrik, die fehlgeschlagene Jobs und
      Worker-Fehler protokolliert; die Job-Dateien ändern nur den Konstruktoraufruf
      und entfernen doppelte failed-Handler. Im Web werden Fehler beim
      Fehlversuchs-Audit geloggt statt verworfen, das Sammel-Schließen von
      Anfragen schließt die übrigen und nennt nicht geschlossene mit Grund,
      Speicherfehler bei GwG-Ausweisen erscheinen als Speicherfehler statt als
      Aufforderung zur Neuerfassung, und Datenbankfehler gehen an die zentrale
      Fehlerbehandlung. Ist die Kanzlei-SMTP-Konfiguration wegen eines
      Datenbankfehlers nicht lesbar, bricht der Versand ab, statt still über den
      ENV-Server zu senden; der dokumentierte Rückfall bei fehlender Konfiguration
      bleibt. Prüfregeln, Fristen, Zustellklassifikation und Audit-Inhalte bleiben
      unverändert. Keine fachliche Freigabe.
    tests:
      - apps/worker/src/__tests__/worker-factory.test.ts
      - apps/worker/src/__tests__/worker-registry.test.ts
    reviewer: Claude (automatisierter technischer Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20261004-018
    date: '2026-10-04'
    paths:
      - apps/web/src/app/staff/(protected)/mailbox/page.tsx
    rule_ids:
      - MAIL-INBOX-001
      - ACCESS-SEARCH-SCOPE-001
    reason: >-
      Der Posteingang ermittelt Zuordnungsvorschläge je Seite mit einer
      Datenbankabfrage (E-Mail-Abgleich mit derselben Zugriffs- und Aktivregel wie
      der Import) statt alle Kontakte zu laden, bietet je Anhang die serverseitige
      Mandantensuche statt einer vollständigen Auswahlliste und verlinkt importierte
      Dokumente auf die bestehende Dokumentansicht. Import, Prüfungen und Ablage
      bleiben unverändert. Keine fachliche Freigabe.
    tests:
      - apps/web/src/app/staff/(protected)/mailbox/__tests__/page.test.tsx
      - apps/web/src/server/mailbox/__tests__/suggestions.test.ts
    reviewer: Claude (automatisierter technischer Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20261004-017
    date: '2026-10-04'
    paths:
      - apps/web/src/app/staff/(protected)/gwg/page.tsx
      - apps/web/src/app/staff/(protected)/interactions/page.tsx
      - apps/web/src/app/staff/(protected)/invoices/new/__tests__/page.test.tsx
      - apps/web/src/app/staff/(protected)/invoices/new/external-form.tsx
      - apps/web/src/app/staff/(protected)/invoices/new/form.tsx
      - apps/web/src/app/staff/(protected)/invoices/new/page.tsx
      - apps/web/src/app/staff/(protected)/payroll/actions.ts
      - apps/web/src/app/staff/(protected)/payroll/page.tsx
      - apps/web/src/app/staff/(protected)/poa/__tests__/client-context.test.ts
      - apps/web/src/app/staff/(protected)/poa/__tests__/client-selection.test.ts
      - apps/web/src/app/staff/(protected)/poa/actions.ts
      - apps/web/src/app/staff/(protected)/poa/new/client-selection.ts
      - apps/web/src/app/staff/(protected)/poa/new/form.tsx
      - apps/web/src/app/staff/(protected)/poa/new/page.tsx
      - apps/web/src/app/staff/(protected)/reminders/page.tsx
      - apps/web/src/app/staff/(protected)/year-end/page.tsx
      - apps/web/src/server/mandate-expansion/service.ts
    rule_ids:
      - ACCESS-CLIENT-MODE-001
      - ACCESS-SEARCH-SCOPE-001
      - CLIENT-FEEDBACK-001
      - CLIENT-MANDATE-LIFECYCLE-001
      - GWG-CONTROL-EXPORT-001
      - MANDATE-STRUCTURE-001
      - WORKFLOW-DEPENDENCY-001
      - PAYROLL-INTAKE-001
      - POA-LIFECYCLE-001
      - POA-SIGNING-CONFIRMATION-001
      - POA-SIGNING-SNAPSHOT-001
      - REMINDER-TICKET-001
      - YEAR-END-CAMPAIGN-001
    reason: >-
      Mandantenauswahlen in Terminen, Wiedervorlagen, Zeiterfassung,
      Mandanten-Assistent, Vollmacht, Rechnung, Lohn, StBVV, Jahreswechsel,
      Workflows, GwG-Kontrollliste, Interaktionen und Mandatsorganisation laden
      nicht mehr den ganzen Bestand oder die ersten 500 beziehungsweise 1.000
      Mandanten, sondern suchen serverseitig mit derselben Sichtbarkeitsregel und
      denselben Einschlussregeln (aktiv, nicht beendet, nicht anonymisiert) wie
      bisher. Spätere Mandanten sind dadurch wieder auswählbar. Vollmacht-,
      Rechnungs- und StBVV-Formulare wählen keinen Mandanten mehr still vor. Die
      Aktionen, ihre Prüfungen und fachlichen Abläufe bleiben unverändert. Keine
      fachliche Freigabe.
    tests:
      - apps/web/src/app/staff/(protected)/invoices/new/__tests__/page.test.tsx
      - apps/web/src/app/staff/(protected)/poa/__tests__/client-selection.test.ts
      - apps/web/src/app/staff/(protected)/poa/__tests__/client-context.test.ts
      - apps/web/src/server/clients/__tests__/picker.test.ts
    reviewer: Claude (automatisierter technischer Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20261004-016
    date: '2026-10-04'
    paths:
      - apps/web/src/app/staff/(protected)/clients/[id]/requests/__tests__/actions.test.ts
      - apps/web/src/app/staff/(protected)/clients/[id]/requests/actions.ts
      - apps/web/src/app/staff/(protected)/clients/[id]/requests/new/form.tsx
      - apps/web/src/server/rate-limit/index.ts
    rule_ids:
      - REQ-LIFECYCLE-001
      - REQ-INTERNAL-COMMENT-001
      - ACCESS-TENANT-RLS-001
      - ACCESS-SEARCH-SCOPE-001
    reason: >-
      Die Mandantenauswahl der Anfrageerfassung nutzt die neue gemeinsame
      serverseitige Mandantensuche (GET /api/staff/clients/search) mit derselben
      Sichtbarkeitsregel accessibleClientsWhereFor statt der bisherigen eigenen
      Such-Action, die entfällt. Die Suche hat ein eigenes Rate-Limit je
      Mitarbeitendem. Anlage, Prüfung, Statusübergänge und Kommentare von Anfragen
      bleiben unverändert. Keine fachliche Freigabe.
    tests:
      - apps/web/src/server/clients/__tests__/picker.test.ts
      - apps/web/src/app/api/staff/clients/search/__tests__/route.test.ts
      - apps/web/src/components/ui/__tests__/client-combobox.test.tsx
      - apps/web/src/app/staff/(protected)/clients/[id]/requests/__tests__/actions.test.ts
    reviewer: Claude (automatisierter technischer Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20261004-015
    date: '2026-10-04'
    paths:
      - apps/web/src/app/staff/(protected)/admin/audit/__tests__/actions-result.test.ts
      - apps/web/src/app/staff/(protected)/admin/audit/__tests__/page.test.tsx
      - apps/web/src/app/staff/(protected)/admin/audit/actions.ts
      - apps/web/src/app/staff/(protected)/admin/audit/audit-chain-status.tsx
      - apps/web/src/app/staff/(protected)/clients/[id]/contacts/actions.ts
      - apps/web/src/app/staff/(protected)/clients/[id]/gwg/__tests__/actions.test.ts
      - apps/web/src/app/staff/(protected)/clients/[id]/gwg/actions.ts
      - apps/web/src/app/staff/(protected)/clients/[id]/privacy/__tests__/actions.test.ts
      - apps/web/src/app/staff/(protected)/clients/[id]/privacy/actions.ts
      - apps/web/src/app/staff/(protected)/clients/[id]/privacy/page.tsx
      - apps/web/src/app/staff/(protected)/clients/[id]/reminders/actions.ts
      - apps/web/src/app/staff/(protected)/clients/[id]/requests/__tests__/actions.test.ts
      - apps/web/src/app/staff/(protected)/clients/[id]/requests/actions.ts
      - apps/web/src/app/staff/(protected)/mailbox/actions.ts
      - apps/web/src/app/staff/(protected)/mailbox/page.tsx
      - apps/web/src/app/staff/(protected)/notifications/__tests__/actions.test.ts
      - apps/web/src/app/staff/(protected)/notifications/actions.ts
      - apps/web/src/app/staff/(protected)/notifications/page.tsx
      - apps/web/src/app/staff/(protected)/requests/[id]/page.tsx
      - apps/web/src/server/invoicing/__tests__/invoice-actions.test.ts
    rule_ids:
      - REQ-LIFECYCLE-001
      - REQ-INTERNAL-COMMENT-001
      - AUDIT-VERIFY-ALERT-001
      - AUDIT-HASH-CHAIN-001
      - DSGVO-CONSENT-SNAPSHOT-001
      - GWG-ACTIVATION-GATE-001
      - GWG-REPRESENTATIVE-AUTHORITY-001
      - GWG-REVERIFICATION-VALIDITY-001
      - GWG-RISK-REVIEW-001
      - GWG-SCREENING-001
      - GWG-IDENTIFICATION-EVIDENCE-001
      - GWG-OCR-ASSIST-001
      - GWG-RETENTION-DESTRUCTION-001
      - ACCESS-TENANT-RLS-001
      - ACCESS-NOTIFICATION-RECIPIENT-001
      - MAIL-INBOX-001
      - REMINDER-TICKET-001
      - KNOWLEDGE-CONTEXT-001
      - INV-LIFECYCLE-FREEZE-001
      - INV-VAT-TOTALS-001
    reason: >-
      Die übrigen Server-Actions ohne Rückkanal (Abwesenheiten, Audit und
      Archiv, Einrichtung, BWA, Kontakte, GwG-Prüfung, Einwilligungswiderruf,
      Anfragen, Wissen, Smart-Mailbox, Benachrichtigungen, Telefonnotizen,
      Zeiterfassung) geben Fehler als ActionResult an das Formular zurück;
      bisher verworfene Ergebnisse von withStaff und den Action-Guards werden
      ausgewertet. Regeln, die bisher still ignoriert wurden (etwa das
      Vier-Augen-Prinzip beim eigenen Urlaubsantrag), zeigen jetzt ihre
      bestehende Meldung. Prüfregeln, Berechtigungen, Audit-Ereignisse und
      Datenänderungen bleiben unverändert. Keine fachliche Freigabe.
    tests:
      - apps/web/src/app/staff/(protected)/admin/audit/__tests__/actions-result.test.ts
      - apps/web/src/app/staff/(protected)/clients/[id]/gwg/__tests__/actions.test.ts
      - apps/web/src/app/staff/(protected)/clients/[id]/privacy/__tests__/actions.test.ts
      - apps/web/src/app/staff/(protected)/clients/[id]/requests/__tests__/actions.test.ts
      - apps/web/src/app/staff/(protected)/notifications/__tests__/actions.test.ts
      - apps/web/src/__tests__/action-result-contract.test.ts
    reviewer: Claude (automatisierter technischer Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20261004-014
    date: '2026-10-04'
    paths:
      - apps/web/src/app/staff/(protected)/admin/dsgvo/[id]/anonymize-contact-button.tsx
      - apps/web/src/app/staff/(protected)/admin/dsgvo/[id]/page.tsx
      - apps/web/src/app/staff/(protected)/admin/dsgvo/__tests__/actions.test.ts
      - apps/web/src/app/staff/(protected)/admin/dsgvo/actions.ts
      - apps/web/src/app/staff/(protected)/admin/dsgvo/new/page.tsx
      - apps/web/src/app/staff/(protected)/clients/[id]/notices/__tests__/create-notice-action.test.ts
      - apps/web/src/app/staff/(protected)/clients/[id]/notices/actions.ts
      - apps/web/src/app/staff/(protected)/clients/[id]/notices/new/page.tsx
      - apps/web/src/app/staff/(protected)/clients/onboarding/[id]/actions.ts
      - apps/web/src/app/staff/(protected)/invoices/[id]/invoice-status-actions.tsx
      - apps/web/src/app/staff/(protected)/invoices/actions.ts
      - apps/web/src/app/staff/(protected)/poa/[id]/revoke-poa-form.tsx
      - apps/web/src/app/staff/(protected)/poa/__tests__/actions.test.ts
      - apps/web/src/app/staff/(protected)/poa/actions.ts
      - apps/web/src/app/staff/(protected)/tax-deadlines/__tests__/actions.test.ts
      - apps/web/src/app/staff/(protected)/tax-deadlines/actions.ts
      - apps/web/src/app/staff/(protected)/tax-deadlines/group/page.tsx
      - apps/web/src/app/staff/(protected)/tax-deadlines/page.tsx
      - apps/web/src/server/invoicing/__tests__/invoice-actions.test.ts
      - apps/web/src/server/invoicing/__tests__/invoice-concurrency-db.test.ts
    rule_ids:
      - TAX-NOTICE-APPEAL-001
      - TAX-NOTICE-DATARETRIEVAL-001
      - TAX-DEADLINE-AUTOREQUEST-001
      - TAX-CONTROL-STATUS-001
      - DSGVO-REQUEST-DEADLINE-001
      - DSGVO-REQUEST-EVIDENCE-001
      - DSGVO-CONTACT-EXPORT-001
      - INV-LIFECYCLE-FREEZE-001
      - INV-STORNO-REFERENCE-001
      - INV-VAT-TOTALS-001
      - POA-LIFECYCLE-001
      - POA-SIGNING-CONFIRMATION-001
      - POA-SIGNING-SNAPSHOT-001
      - CLIENT-MANDATE-LIFECYCLE-001
      - ACCESS-TENANT-RLS-001
      - ACCESS-SEARCH-SCOPE-001
    reason: >-
      Server-Actions der Bescheid- und Fristerfassung, der DSGVO-Anträge, der
      Mandantenanlage und des Onboardings, des Rechnungsstatus und des
      Vollmachtswiderrufs geben Validierungs-, Berechtigungs- und Fachfehler als
      ActionResult an das Formular zurück, statt sie zu werfen oder zu
      verwerfen; die Eingaben bleiben erhalten. Der Vollmachtswiderruf meldet
      Erfolg nur noch, wenn der Wrapper ihn bestätigt. Prüfregeln, Fehlertexte,
      Berechtigungsprüfungen, Audit-Ereignisse und Datenänderungen bleiben
      unverändert; geändert ist nur der Rückweg des Fehlers in die Oberfläche.
      Keine fachliche Freigabe.
    tests:
      - apps/web/src/app/staff/(protected)/clients/[id]/notices/__tests__/create-notice-action.test.ts
      - apps/web/src/app/staff/(protected)/admin/dsgvo/__tests__/actions.test.ts
      - apps/web/src/app/staff/(protected)/tax-deadlines/__tests__/actions.test.ts
      - apps/web/src/app/staff/(protected)/poa/__tests__/actions.test.ts
      - apps/web/src/server/invoicing/__tests__/invoice-actions.test.ts
      - apps/web/src/__tests__/action-result-contract.test.ts
    reviewer: Claude (automatisierter technischer Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20261004-013
    date: '2026-10-04'
    paths:
      - apps/web/src/server/rate-limit/index.ts
      - apps/web/src/server/auth/staff.ts
      - apps/web/src/server/auth/magic-link-entry.ts
      - apps/web/src/app/portal/(auth)/login/actions.ts
      - apps/web/src/app/staff/(auth)/login/actions.ts
      - apps/web/src/app/gwg-onboarding/actions.ts
      - apps/web/src/app/gwg-onboarding/page.tsx
      - apps/web/src/app/poa/sign/document/route.ts
      - apps/web/src/app/staff/(protected)/poa/sign-actions.ts
      - apps/web/src/server/payroll/capability.ts
    rule_ids:
      - ACCESS-TENANT-RLS-001
      - GWG-SELF-ONBOARDING-001
      - GWG-OCR-ASSIST-001
      - DOC-UPLOAD-JOURNAL-001
      - POA-SIGNING-SNAPSHOT-001
      - POA-SIGNING-CONFIRMATION-001
      - POA-LIFECYCLE-001
      - PAYROLL-INTAKE-001
    reason: >-
      Ohne vertrauenswürdige Client-IP fallen die öffentlichen Rate-Limits nicht
      mehr auf einen kleinen gemeinsamen Zähler aller Nutzer zurück, sondern auf
      konto- beziehungsweise E-Mail-gebundene Zähler (HMAC statt Klartext) und
      eine großzügige globale Sturm-Obergrenze; Fehlversuche ohne Client-IP
      sperren Staff-Konten nicht mehr 30 Minuten, die kontogebundenen Limits vor
      Passwort- und TOTP-Prüfung bleiben. Mit Proxy-Vertrauen stammt die
      Client-IP vom rechten Ende von X-Forwarded-For (TRUST_PROXY_HOPS) statt
      aus dem vom Client setzbaren linken Eintrag; dieselbe Adresse landet in
      Vollmacht-, GwG- und Lohn-Nachweisen. Token-, OTP- und Signaturgrenzen,
      Nachweisinhalte und fachliche Abläufe bleiben unverändert. Keine
      fachliche Freigabe.
    tests:
      - apps/web/src/server/rate-limit/__tests__/client-ip.test.ts
      - apps/web/src/server/rate-limit/__tests__/ip-or-global-limit.test.ts
      - apps/web/src/server/auth/__tests__/staff-login-without-client-ip.test.ts
      - apps/web/src/server/auth/__tests__/magic-link-request-limit.test.ts
      - apps/web/src/server/auth/__tests__/lockout.test.ts
    reviewer: Claude (automatisierter technischer Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20261004-012
    date: '2026-10-04'
    paths:
      - .forgejo/workflows/ci.yml
    rule_ids:
      - ASSURANCE-RELEASE-EVIDENCE-001
      - GWG-ACTIVATION-GATE-001
      - GWG-IDENTIFICATION-EVIDENCE-001
      - GWG-RETENTION-DESTRUCTION-001
      - GWG-SELF-ONBOARDING-001
    reason: >-
      Der db-Job und der upgrade-path-Job prüfen nach der Migration zusätzlich
      die GwG-Schutzinvarianten aus packages/db/invariants gegen die echte
      Datenbank. Es sind dieselben Prüfungen, mit denen ops-lib.sh beim
      Kunden-Update über den Start schreibender Dienste entscheidet; Inhalt
      und Ergebnis der Prüfungen sind unverändert. Bestehende Schritte, Gates
      und Release-Nachweise bleiben unverändert. Keine fachliche Freigabe.
    tests:
      - packages/db/src/__tests__/db-invariants-ci.test.ts
      - packages/db/src/__tests__/db-invariants.test.ts
    reviewer: Claude (automatisierter technischer Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20261004-011
    date: '2026-10-04'
    paths:
      - apps/web/src/app/staff/(protected)/clients/[id]/page.tsx
      - apps/web/src/app/staff/(protected)/clients/[id]/bwa/[periodId]/page.tsx
      - apps/web/src/app/staff/(protected)/clients/[id]/bwa/plans/page.tsx
      - apps/web/src/app/staff/(protected)/clients/[id]/bwa/plans/new/page.tsx
      - apps/web/src/app/staff/(protected)/clients/[id]/change-requests/page.tsx
      - apps/web/src/app/staff/(protected)/clients/[id]/gwg/page.tsx
      - apps/web/src/app/staff/(protected)/clients/[id]/gwg/__tests__/page-render.test.tsx
      - apps/web/src/app/staff/(protected)/clients/[id]/notices/page.tsx
      - apps/web/src/app/staff/(protected)/clients/[id]/notices/new/page.tsx
      - apps/web/src/app/staff/(protected)/clients/[id]/privacy/page.tsx
      - apps/web/src/app/staff/(protected)/clients/[id]/privacy/__tests__/page.test.tsx
      - apps/web/src/app/staff/(protected)/clients/[id]/requests/new/page.tsx
      - apps/web/src/app/staff/(protected)/clients/[id]/subsumtion/_guard.ts
      - apps/web/src/app/staff/(protected)/clients/[id]/tax-schedule/page.tsx
    rule_ids:
      - ACCESS-CLIENT-MODE-001
      - BWA-TAX-ESTIMATE-001
      - BWA-IMPORT-MAPPING-001
      - BWA-PROJECTION-001
      - TAX-MASTER-DATA-001
      - GWG-BENEFICIAL-OWNERS-001
      - GWG-IDENTIFICATION-EVIDENCE-001
      - GWG-REPRESENTATIVE-AUTHORITY-001
      - GWG-RETENTION-DESTRUCTION-001
      - GWG-REVERIFICATION-VALIDITY-001
      - GWG-RISK-REVIEW-001
      - GWG-SELF-ONBOARDING-001
      - TAX-NOTICE-APPEAL-001
      - TAX-NOTICE-DATARETRIEVAL-001
      - TAX-CONTROL-STATUS-001
      - ACCESS-SEARCH-SCOPE-001
      - DSGVO-CONSENT-SNAPSHOT-001
    reason: >-
      Alle Seiten unter /staff/clients/[id] rufen vor jedem Datenzugriff den
      request-gecachten Seiten-Guard requireClientPageAccess auf, der dieselbe
      canAccessClient-Entscheidung wie bisher das Segment-Layout trifft und bei
      Verweigerung wie bisher auf die Mandantenliste umleitet. Bisher prüfte
      für 16 Seiten nur das Layout, das bei Navigation zwischen Unterseiten
      nicht erneut läuft. Die Entscheidungstabelle von ACCESS-CLIENT-MODE-001,
      Seiteninhalte und alle fachlichen Abläufe bleiben unverändert; an den
      Seiten ändern sich nur Import und Reihenfolge des Guards. Keine fachliche
      Freigabe.
    tests:
      - apps/web/src/__tests__/client-page-authz.test.ts
      - apps/web/src/server/auth/__tests__/client-page-access.test.ts
      - apps/web/src/app/staff/(protected)/clients/[id]/gwg/__tests__/page-render.test.tsx
      - apps/web/src/app/staff/(protected)/clients/[id]/privacy/__tests__/page.test.tsx
    reviewer: Claude (automatisierter technischer Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20261004-010
    date: '2026-10-04'
    paths:
      - apps/web/src/server/invoicing/zugferd.ts
      - apps/web/src/server/invoicing/__tests__/zugferd.test.ts
      - apps/web/src/server/documents/pdf-fonts.ts
      - apps/web/src/server/documents/__tests__/pdf-fonts.test.ts
      - apps/web/src/server/risk/export/to-pdf.ts
      - apps/web/src/app/staff/(protected)/clients/[id]/subsumtion/export-panel.tsx
    rule_ids:
      - INV-ARCHIVE-EINVOICE-001
      - STBVV-CALCULATION-001
      - CLIENT-ASSISTANCE-001
      - CLIENT-OFFBOARDING-001
      - MANDATE-STRUCTURE-001
      - PAYROLL-INTAKE-001
      - RISK-ARCHIVE-SNAPSHOT-001
    reason: >-
      Neu erzeugte ZUGFeRD-PDFs für Rechnungen und Korrekturbelege betten die
      hashgeprüften Noto-Schriften als Teilmenge ein statt WinAnsi-Helvetica zu
      nutzen. Namen und Texte mit ı, Ş, ğ, Ł oder ř brechen Ausstellung und
      Storno nicht mehr ab; nicht abgedeckte Zeichen wie Emoji oder CJK sperren
      die Erzeugung weiterhin, jetzt mit Angabe der Zeichen. Positionen,
      Beträge, factur-x.xml und XMP-Metadaten bleiben unverändert; archivierte
      Fassungen werden weiter byte-identisch ausgeliefert und nicht neu
      gerendert. Der gemeinsame PDF-Schrifthelfer setzt Tabulatoren als
      Leerzeichen und misst Ersatzglyphen in ihrer tatsächlichen Schrift, was
      Zeilenumbrüche in Lohn-, Mandanten-, Mandatsstruktur- und
      Offboarding-PDFs nur bei bisher zu schmal gemessenen Zeichen ändert. Der
      Subsumtions-Export zeigt nicht darstellbare Zeichen im Exportfenster an.
      Keine fachliche Freigabe.
    tests:
      - apps/web/src/server/invoicing/__tests__/zugferd.test.ts
      - apps/web/src/server/documents/__tests__/pdf-fonts.test.ts
      - apps/web/src/server/risk/export/__tests__/to-pdf.test.ts
      - apps/web/src/lib/__tests__/route-download.test.ts
    reviewer: Claude (automatisierter technischer Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20261004-009
    date: '2026-10-04'
    paths:
      - apps/web/src/server/risk/export/to-pdf.ts
      - apps/web/src/server/risk/export/__tests__/to-pdf.test.ts
      - apps/web/src/app/api/staff/clients/[id]/subsumtion/[analysisId]/export/route.ts
    rule_ids:
      - RISK-ARCHIVE-SNAPSHOT-001
      - ACCESS-CLIENT-MODE-001
    reason: >-
      Der PDF-Export der Subsumtionsanalyse setzt Texte mit den vorhandenen,
      hashgeprüften Noto-Schriften statt mit WinAnsi-Helvetica. Zeichen wie ı,
      Ş, ğ, Ł oder ř wurden bisher still verstümmelt und erscheinen jetzt
      korrekt; nicht abgedeckte Zeichen wie Emoji sperren den PDF-Export mit
      HTTP 422 und Angabe der Zeichen, ohne Audit-Eintrag, statt fehlerhafter
      Ausgabe. Inhalt, Gliederung, Zugriffsprüfung, Archivstand und der
      DOCX-Export bleiben unverändert. Keine fachliche Freigabe.
    tests:
      - apps/web/src/server/risk/export/__tests__/to-pdf.test.ts
      - apps/web/src/app/api/staff/clients/[id]/subsumtion/[analysisId]/export/__tests__/route.test.ts
    reviewer: Claude (automatisierter technischer Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20261004-008
    date: '2026-10-04'
    paths:
      - apps/web/src/app/api/staff/clients/[id]/datev-belege-export/route.ts
      - apps/web/src/app/api/staff/documents/download/route.ts
      - apps/web/src/app/api/staff/documents/__tests__/bulk-download-audit.test.ts
      - apps/web/src/app/api/staff/documents/__tests__/bulk-download-filenames.test.ts
      - apps/web/src/app/api/staff/documents/__tests__/bulk-download-readiness.test.ts
      - apps/web/src/app/api/staff/documents/__tests__/bulk-download-stream.test.ts
    rule_ids:
      - DOC-UPLOAD-JOURNAL-001
      - DOC-VERSION-IMMUTABILITY-001
    reason: >-
      Sammel-Download und DATEV-Belegexport erzeugen das ZIP als Datenstrom aus
      dem Object-Store statt es bis zu 1 GiB mehrfach im Webprozess zu puffern;
      der Export-Slot bleibt bis zum Ende der Übertragung belegt. Auswahl,
      Auslieferbarkeitsprüfung vor Abrufnachweis und Store-Zugriff,
      Versionsbindung, Größen- und Eintragsgrenzen sowie Dateiinhalte bleiben
      unverändert. Im DATEV-Export stehen index.csv und manifest.txt am Ende
      des Archivs, weil sie fehlende Belege melden; ihr Inhalt bleibt gleich.
      Ein Fehler nach Beginn der Übertragung bricht den Download ab, statt ein
      unvollständiges Archiv zu liefern. Keine fachliche Freigabe.
    tests:
      - apps/web/src/app/api/staff/documents/__tests__/bulk-download-stream.test.ts
      - apps/web/src/app/api/staff/documents/__tests__/bulk-download-readiness.test.ts
      - apps/web/src/app/api/staff/clients/[id]/datev-belege-export/__tests__/route.test.ts
      - apps/web/src/server/export/__tests__/zip-stream.test.ts
    reviewer: Claude (automatisierter technischer Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20261004-007
    date: '2026-10-04'
    paths:
      - apps/web/src/app/api/staff/documents/download/route.ts
      - apps/web/src/server/documents/delivery.ts
      - apps/web/src/server/audit/labels.ts
      - apps/web/src/app/api/staff/admin/audit/export/route.ts
      - apps/web/src/app/api/portal/documents/__tests__/read-rate-limit.test.ts
      - apps/web/src/app/api/staff/documents/__tests__/bulk-download-audit.test.ts
      - apps/web/src/app/api/staff/documents/__tests__/bulk-download-filenames.test.ts
      - apps/web/src/app/api/staff/documents/__tests__/bulk-download-readiness.test.ts
      - apps/web/src/app/api/staff/documents/__tests__/delivery-access.test.ts
      - apps/web/src/server/documents/__tests__/delivery.test.ts
    rule_ids:
      - DOC-UPLOAD-JOURNAL-001
      - DOC-VERSION-IMMUTABILITY-001
      - DOC-PORTAL-SHARING-001
      - ACCESS-STAFF-PERMISSION-001
      - AUDIT-HASH-CHAIN-001
      - TCMS-SAMPLE-PROOF-001
    reason: >-
      Ein Sammel-Download als ZIP schreibt statt eines document.download je
      Dokument genau ein Ereignis document.download.bulk, dessen Nachher-Zustand
      alle gelieferten Dokument-IDs vollständig, dedupliziert und in
      Archivreihenfolge sowie Anzahl und Ordner enthält; Einzeldownloads bleiben
      bei document.download. Vorschauen werden nur noch beim Byte-Abruf
      protokolliert, nicht zusätzlich bei der Metadatenanfrage; Zugriffs- und
      Auslieferbarkeitsprüfung laufen für beide Anfragen unverändert. Gesperrte
      Versionen erscheinen weiterhin weder im Archiv noch im Abrufnachweis. Der
      Audit-CSV-Export erhält eine Spalte Details mit Anzahl und IDs, die neue
      Aktion ein Label. Die Form des Abrufnachweises ändert sich, Umfang und
      Zugriffsentscheidungen nicht. Keine fachliche Freigabe; Compliance und
      Archiv sollen die neue Nachweisform bestätigen.
    tests:
      - apps/web/src/app/api/staff/documents/__tests__/bulk-download-audit.test.ts
      - apps/web/src/app/api/staff/documents/__tests__/bulk-download-readiness.test.ts
      - apps/web/src/server/documents/__tests__/delivery.test.ts
      - apps/web/src/app/api/staff/admin/audit/export/__tests__/route.test.ts
    reviewer: Claude (automatisierter technischer Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20261004-006
    date: '2026-10-04'
    paths:
      - apps/web/src/app/api/staff/clients/[id]/datev-belege-export/route.ts
      - apps/web/src/app/api/staff/documents/download/route.ts
      - apps/web/src/app/api/staff/documents/__tests__/bulk-download-readiness.test.ts
    rule_ids:
      - DOC-UPLOAD-JOURNAL-001
      - DOC-VERSION-IMMUTABILITY-001
    reason: >-
      DATEV-Belegexport und Sammel-Download schreiben ihren Abrufnachweis erst,
      nachdem Größen-, Eintrags- und Slot-Prüfung bestanden sind, und vor dem
      Laden des ersten Objekts. Mit 413 oder 429 abgelehnte Exporte erscheinen
      dadurch nicht mehr als Abruf im Prüfprotokoll. Die Eintragszahl wird jetzt
      vor dem Laden geprüft statt erst beim ZIP-Bau. Audit-Inhalt,
      Zugriffsprüfung, Versionsbindung und gelieferte Dateien bleiben
      unverändert. Keine fachliche Freigabe.
    tests:
      - apps/web/src/app/api/staff/clients/[id]/datev-belege-export/__tests__/route.test.ts
      - apps/web/src/app/api/staff/documents/__tests__/bulk-download-readiness.test.ts
    reviewer: Claude (automatisierter technischer Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20261004-005
    date: '2026-10-04'
    paths:
      - packages/evidence/src/service.ts
      - packages/evidence/src/__tests__/chain-walk.test.ts
    rule_ids:
      - AUDIT-HASH-CHAIN-001
      - AUDIT-RFC3161-ANCHOR-001
    reason: >-
      verifyChain und verifyRecoverySegment nutzen einen gemeinsamen
      Kettendurchlauf walkChain und eine gemeinsame Siegelprüfung verifySeals
      statt zweier kopierter Implementierungen. Ergebnisfelder, Bruchdetails mit
      erwartetem und tatsächlichem Hash, der frühe Abbruch vor Siegel- und
      Ankerprüfung, die Siegelzählung und der Umfang des Recovery-Segments ohne
      Rolling-Anker und ohne Unanchored-Policy bleiben unverändert. Die neuen
      Tests bestehen auch gegen die vorherige Implementierung. Keine fachliche
      Freigabe.
    tests:
      - packages/evidence/src/__tests__/chain-walk.test.ts
      - packages/evidence/src/__tests__/service-anchor.test.ts
    reviewer: Claude (automatisierter technischer Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20261004-004
    date: '2026-10-04'
    paths:
      - packages/db/prisma/migrations/20261004121000_tenant_client_pair_key_share_lock/migration.sql
    rule_ids:
      - ACCESS-TENANT-RLS-001
    reason: >-
      Der Paar-Guard app.enforce_tenant_client_pair_integrity sperrt den
      Mandanten mit FOR KEY SHARE statt FOR SHARE; Prüfung, Fehlercodes,
      search_path und Rechte bleiben identisch. FOR KEY SHARE blockiert
      weiterhin Löschung, Schlüsseländerungen und explizites SELECT FOR UPDATE,
      mit denen Anonymisierung, Offboarding und Stammdatenpflege serialisieren.
      Nur gewöhnliche Stammdaten-Updates warten nicht mehr auf parallele
      Kind-Inserts. Die Tenant-/Mandanten-Paarinvariante ändert sich nicht.
      Keine fachliche Freigabe.
    tests:
      - packages/db/src/__tests__/tenant-client-pair-lock.test.ts
      - packages/db/src/__tests__/rls-cross-tenant.test.ts
    reviewer: Claude (automatisierter technischer Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20261004-003
    date: '2026-10-04'
    paths:
      - .forgejo/workflows/ci.yml
    rule_ids:
      - ASSURANCE-RELEASE-EVIDENCE-001
      - MANDATE-STRUCTURE-001
      - GWG-BENEFICIAL-OWNERS-001
      - GWG-RISK-REVIEW-001
      - GWG-RETENTION-DESTRUCTION-001
    reason: >-
      Der blockierende DB-Job führt den bereits als Nachweis katalogisierten
      PostgreSQL-Test service-db.test.ts zusätzlich gegen eine frische,
      isolierte Datenbank aus und lädt dessen Protokoll mit den übrigen
      DB-Testberichten hoch. Bestehende Schritte, Gates und Release-Nachweise
      bleiben unverändert; Regeln, Testinhalte und Produktverhalten ändern sich
      nicht. Keine fachliche Freigabe.
    tests:
      - apps/web/src/server/mandate-expansion/__tests__/service-db-ci.test.ts
      - apps/web/src/server/mandate-expansion/__tests__/service-db.test.ts
    reviewer: Claude (automatisierter technischer Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20261004-002
    date: '2026-10-04'
    paths:
      - apps/web/src/server/auth/rbac.ts
    rule_ids:
      - ACCESS-STAFF-PERMISSION-001
      - ACCESS-CLIENT-MODE-001
    reason: >-
      toActionError protokolliert bekannte Prisma-Fehler zusätzlich im
      Server-Log: P2025 und P2002 als warn, alle übrigen Codes als error, jeweils
      mit Prisma-Code, Modell, SQLSTATE, Constraint, Meldung und Stack, aber ohne
      die rohen meta-Daten mit möglichen Zeilenwerten. Rückgabewerte,
      UI-Meldungen, Rollen- und Rechteprüfungen sowie der Mandantenzugriff
      bleiben unverändert. Keine fachliche Freigabe.
    tests:
      - apps/web/src/server/auth/__tests__/rbac.test.ts
    reviewer: Claude (automatisierter technischer Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20261004-001
    date: '2026-10-04'
    paths:
      - packages/db/prisma/migrations/20261004120000_rls_resource_uuid_lookup/migration.sql
    rule_ids:
      - ACCESS-NOTIFICATION-RECIPIENT-001
      - PORTAL-INBOX-SUBMISSION-001
      - ACCESS-TENANT-RLS-001
      - ACCESS-STAFF-PERMISSION-001
      - DOC-PORTAL-SHARING-001
      - MANDATE-STRUCTURE-001
      - CLIENT-OFFBOARDING-001
    reason: >-
      Die Migration ersetzt in app.notification_resource_scope,
      app.mandate_artifact_document_allowed und
      app.document_payroll_scope_allowed ausschließlich den ID-Vergleich
      `id::text = p` durch `id = app.canonical_uuid_or_null(p)`. Der Helfer
      akzeptiert nur die kanonische Textform, die uuid::text immer liefert;
      jede Eingabe trifft daher dieselben Zeilen wie bisher, und
      Nicht-UUID-Werte wie BIGINT-Audit-IDs treffen weiterhin nichts.
      Signaturen, Policies und Grants sowie Empfänger-, Mandanten-, Lohn- und
      Artefaktentscheidungen bleiben unverändert; Primär- und Unique-Indizes
      werden lediglich nutzbar. Keine fachliche Freigabe.
    tests:
      - packages/db/src/__tests__/rls-resource-uuid-lookup.test.ts
      - packages/db/src/__tests__/notification-client-scope-rls.test.ts
      - packages/db/src/__tests__/portal-inbox-rls.test.ts
      - packages/db/src/__tests__/mailbox-rls.test.ts
      - packages/db/src/__tests__/rls-cross-tenant.test.ts
    reviewer: Claude (automatisierter technischer Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20260914-001
    date: '2026-09-14'
    paths:
      - apps/web/src/app/staff/(protected)/poa/new/page.tsx
    rule_ids:
      - POA-LIFECYCLE-001
      - ACCESS-STAFF-PERMISSION-001
    reason: >-
      Die Vollmachtsanlage erhält mobile Außenabstände und einen neutralen
      Leerzustand mit Link zur Mandantenliste. Der Aufnahmeweg erscheint nur
      mit dem bestehenden CLIENT_CREATE-Recht. Mandantenauswahl, expliziter
      Onboarding-Kontext, Modul- und Adminprüfung, Uploadkontext, Server-Actions
      und fachliche Statusmaschine bleiben unverändert. Der bisher pauschale
      Hinweis auf eine noch abzuschließende GwG-Prüfung wird nicht länger als
      Erklärung eines unbekannten Grundes verwendet. Keine fachliche Freigabe.
    tests:
      - apps/web/src/app/staff/(protected)/poa/new/__tests__/return-context.test.ts
      - apps/web/src/app/staff/(protected)/invoices/new/__tests__/page.test.tsx
      - apps/web/src/server/client-assistance/__tests__/page.test.tsx
      - apps/e2e/tests/12-accessibility.spec.ts
    reviewer: Codex (technischer Layout- und Leerzustandsabgleich, keine fachliche Freigabe)
  - id: FK-EXC-20260910-001
    date: '2026-09-10'
    paths:
      - packages/tax/package.json
    rule_ids:
      - GWG-SCREENING-001
    reason: >-
      Ausschließlich die Entwicklungsabhängigkeit Vitest wird von ^4.1.7
      auf den Sicherheitsstand 4.1.11 gepinnt (GHSA-82fw-gwwq-j7x9).
      Der in GWG-SCREENING-001 referenzierte Paketpfad erhält keine Änderung
      an Laufzeitabhängigkeiten, Exporten oder Skripten. Quellenprüfung,
      Namensabgleich, Nachweisbindung, Persistenz und GwG-Freigabesperren
      bleiben unverändert. Die bestehenden Screening-Tests dienen dem
      technischen Regressionsabgleich mit dem aktualisierten Testwerkzeug;
      dies ist keine fachliche Freigabe.
    tests:
      - packages/tax/src/screening/screening.test.ts
      - packages/tax/src/screening/persistence.test.ts
      - apps/web/src/server/screening/__tests__/gwg-gate.test.ts
    reviewer: Codex (technischer Dependency-Diff-Abgleich, keine fachliche Freigabe)
  - id: FK-EXC-20260907-004
    date: '2026-09-07'
    paths:
      - apps/web/src/app/staff/(protected)/clients/[id]/subsumtion/subsumtion-workspace.tsx
      - apps/web/src/app/staff/(protected)/clients/[id]/subsumtion/subsumtion-document.tsx
      - apps/web/src/app/staff/(protected)/clients/[id]/subsumtion/subsumtion-compose.tsx
      - apps/web/src/app/staff/(protected)/clients/[id]/subsumtion/subsumtion-review-controls.tsx
      - apps/web/src/app/staff/(protected)/clients/[id]/subsumtion/subsumtion-selection-panel.tsx
      - apps/web/src/app/staff/(protected)/clients/[id]/subsumtion/use-format-autosave.ts
      - apps/web/src/app/staff/(protected)/clients/[id]/subsumtion/use-subsumtion-llm.ts
      - apps/web/src/app/staff/(protected)/clients/[id]/subsumtion/workspace-types.ts
      - apps/web/src/app/staff/(protected)/clients/[id]/subsumtion/__tests__/compose-editor-structure.test.ts
    rule_ids:
      - RISK-AI-SUGGESTION-001
      - RISK-ARCHIVE-SNAPSHOT-001
    reason: >-
      Die Editoransicht trennt Erfassung, Prüfung, Auswahl und technische
      Speicherzustände. Importierter Text wird an das bestehende Rich-Text-
      Dokument angehängt, ohne vorhandene Formatierungen oder zwischenzeitlich
      eingegebene Titel zu überschreiben. Fehlgeschlagene Formatierungssaves
      wiederholen den neuesten unveränderten Inhaltsstand. Fachanalyse,
      Berechtigungen, fachliche Prüfmarkierung, Provenienz und Archivierung
      bleiben unverändert; Inhaltsänderungen verhindern die Formatierungssave-
      Wiederholung. Browsertests nutzen echte Komponenten mit synthetischen
      Action-Grenzen, keine fachliche Freigabe.
    tests:
      - apps/e2e/tests/20-subsumtion-editor-state.spec.ts
      - apps/web/src/app/staff/(protected)/clients/[id]/subsumtion/__tests__/compose-editor-structure.test.ts
    reviewer: Codex (technische Zustands- und Komponentenprüfung, keine fachliche Freigabe)
  - id: FK-EXC-20260907-003
    date: '2026-09-07'
    paths:
      - apps/web/src/app/staff/(protected)/notifications/page.tsx
      - apps/web/src/app/staff/(protected)/notifications/__tests__/page.test.tsx
    rule_ids:
      - ACCESS-NOTIFICATION-RECIPIENT-001
    reason: >-
      Die Listenansicht sortiert ungelesene Einträge ausdrücklich vor
      gelesenen und zählt alle aktuell sichtbaren ungelesenen Hinweise
      unabhängig vom 100er-Anzeigefenster. Liste und Count bleiben in
      derselben Tenant-Transaktion mit demselben persönlichen oder
      kanzleiweiten Empfängerfilter, ausdrücklicher Tenantbedingung
      und bestehender RLS. Keine
      Empfängerauswahl, Zugriffsentscheidung oder Gelesen-Mutation ändert sich.
    tests:
      - apps/web/src/app/staff/(protected)/notifications/__tests__/page.test.tsx
      - apps/web/src/app/staff/(protected)/notifications/__tests__/actions.test.ts
    reviewer: Codex (technischer Anzeigeabgleich, keine fachliche Freigabe)
  - id: FK-EXC-20260907-002
    date: '2026-09-07'
    paths:
      - apps/web/src/app/staff/(protected)/admin/audit/__tests__/hash-column.test.ts
      - apps/web/src/app/staff/(protected)/admin/audit/audit-access-card.tsx
      - apps/web/src/app/staff/(protected)/admin/audit/rolling-anchor-card.tsx
    rule_ids:
      - AUDIT-HASH-CHAIN-001
      - AUDIT-VERIFY-ALERT-001
    reason: >-
      Der Hash-Spaltentest wird als TSX-Test an der tatsächlich gerenderten
      Tabelle fortgeführt. Prüfer-Link und Rolling-Ankerkarte werden mit
      unveränderter Tokenbindung, Laufzeit und Statusdarstellung aus der
      bereits geschützten Audit-Seite extrahiert. Diese Verschiebungen
      ändern keine Zugriffsentscheidung, Audit-Aktion oder fachliche
      Bewertung. Die getrennte Korrektur des Kanzlei-Zählers ist direkt
      in AUDIT-HASH-CHAIN-001 dokumentiert.
    tests:
      - apps/web/src/app/staff/(protected)/admin/audit/__tests__/hash-column.test.tsx
      - apps/web/src/app/staff/(protected)/admin/audit/__tests__/page.test.tsx
      - apps/web/src/app/staff/(protected)/admin/audit/__tests__/audit-verify-refresh-ui.test.ts
    reviewer: Codex (technischer Refactoring-Abgleich, keine fachliche Freigabe)
  - id: FK-EXC-20260907-001
    date: '2026-09-07'
    paths:
      - apps/web/src/app/api/staff/documents/download/route.ts
      - apps/web/src/app/api/staff/documents/__tests__/bulk-download-filenames.test.ts
    rule_ids:
      - DOC-VERSION-IMMUTABILITY-001
    reason: >-
      Technische Fortsetzung der kollisionsfreien ZIP-Transportnamen:
      Benötigte Verzeichnisse einschließlich aller Elternpfade werden vor
      Dateien reserviert. Eine namensgleiche Datei kann dadurch das Entpacken
      eines ausgewählten Ordners nicht blockieren. Zugriff, Dokumentauswahl,
      Originalbytes, gespeicherte Namen, Versionen und Aufbewahrung bleiben
      unverändert. Geändert werden ausschließlich Pfade der Downloadkopie.
    tests:
      - apps/web/src/app/api/staff/documents/__tests__/bulk-download-filenames.test.ts
      - apps/web/src/server/export/__tests__/zip.test.ts
    reviewer: Codex (technischer Verhaltensabgleich, keine fachliche Freigabe)
  - id: FK-EXC-20260906-003
    date: '2026-09-06'
    paths:
      - apps/web/src/app/api/staff/documents/download/route.ts
      - apps/web/src/app/api/staff/documents/__tests__/bulk-download-filenames.test.ts
    rule_ids:
      - DOC-VERSION-IMMUTABILITY-001
    reason: >-
      Die technische ZIP-Auslieferung reserviert eindeutige Transportnamen
      einschließlich erzeugter Suffixe, Groß-/Kleinschreibung und
      Unicode-Normalisierung. So überschreibt ein Archiveintrag beim Entpacken
      keinen anderen ausgewählten Beleg. Dokumentauswahl, Autorisierung,
      Quelldaten, Versionsbindung und Aufbewahrung bleiben unverändert;
      es werden ausschließlich die Namen in der heruntergeladenen Kopie
      kollisionsfrei vergeben, keine archivierten Dokumentnamen geändert.
    tests:
      - apps/web/src/app/api/staff/documents/__tests__/bulk-download-filenames.test.ts
      - apps/web/src/server/export/__tests__/zip.test.ts
    reviewer: Codex (technischer Verhaltensabgleich, keine fachliche Freigabe)
  - id: FK-EXC-20260906-001
    date: '2026-09-06'
    paths:
      - apps/web/src/app/staff/(protected)/clients/[id]/gwg/__tests__/ui-state.test.ts
      - apps/web/src/app/staff/(protected)/clients/[id]/gwg/add-id-doc-form.tsx
      - apps/web/src/app/staff/(protected)/clients/[id]/gwg/identity-document-review.tsx
      - apps/web/src/app/staff/(protected)/clients/[id]/gwg/legal-entity-details-form.tsx
      - apps/web/src/app/staff/(protected)/clients/[id]/gwg/use-gwg-document-search.ts
      - apps/web/src/app/staff/(protected)/clients/[id]/subsumtion/new-marking-panel.tsx
      - apps/web/src/app/staff/(protected)/clients/[id]/subsumtion/norm-ref-editor.tsx
      - apps/web/src/app/staff/(protected)/clients/[id]/subsumtion/subsumtion-workspace.tsx
      - apps/web/src/app/staff/(protected)/invoices/[id]/page.tsx
      - apps/web/src/app/staff/(protected)/invoices/new/form.tsx
    rule_ids:
      - GWG-IDENTIFICATION-EVIDENCE-001
      - GWG-BENEFICIAL-OWNERS-001
      - RISK-AI-SUGGESTION-001
      - RISK-ARCHIVE-SNAPSHOT-001
      - INV-VAT-TOTALS-001
      - INV-LIFECYCLE-FREEZE-001
    reason: >-
      Rein technische React-Zustandsbereinigung und Extraktion bestehender
      Ansichten. Auswahlentwürfe werden an ihre Eingabe gebunden, Suchantworten
      gegen überholte Anfragen geschützt, URL-Ansichten über Browsersubscriptions
      synchronisiert und Ereignis-Refs nach dem Render aktualisiert. Fachliche
      Eingaben, Berechnungen, Normvorschläge, Prüfentscheidungen, Server-Actions,
      Autorisierung und Archivierung werden dadurch nicht geändert. Die
      Rechnungsdetailansicht verwendet einen gemeinsamen Zeitpunkt pro Request;
      das neue Rechnungsformular initialisiert denselben Datumsdefault einmalig.
      Fachliche Rechnungsänderungen sind separat in den betroffenen Regeln erfasst.
    tests:
      - apps/web/src/app/staff/(protected)/clients/[id]/gwg/__tests__/ui-state.test.ts
      - apps/web/src/app/staff/(protected)/clients/[id]/gwg/__tests__/actions.test.ts
      - apps/web/src/app/staff/(protected)/clients/[id]/subsumtion/__tests__/document-selection.test.ts
      - apps/web/src/app/staff/(protected)/clients/[id]/subsumtion/__tests__/compose-editor-structure.test.ts
      - apps/web/src/app/staff/(protected)/clients/[id]/subsumtion/__tests__/katalog-overlay.test.ts
      - apps/web/src/server/invoicing/__tests__/archive-lock-call-sites.test.ts
    reviewer: Codex (technischer Strukturabgleich, keine fachliche Freigabe)
  - id: FK-EXC-20260906-002
    date: '2026-09-06'
    paths:
      - apps/web/src/server/bwa/liquidity.ts
      - apps/web/src/server/bwa/tax-estimator.ts
      - apps/web/src/server/bwa/__tests__/liquidity.test.ts
      - packages/tax/src/materialize.ts
    rule_ids:
      - BWA-TAX-ESTIMATE-001
      - BWA-PROJECTION-001
      - TAX-DEADLINE-AUTOREQUEST-001
      - TAX-DEADLINE-WORKDAY-001
    reason: >-
      Bestehende Berechnungsschritte, Optionsdefaults und Datensatzabbildungen
      werden unverändert in benannte Helfer aufgeteilt. Formeln, Tarifwerte,
      Vorzeichen, Rundungen, Terminregeln, Anspruchs- und Anforderungsauswahl,
      Tenantfilter und Transaktionsgrenzen bleiben erhalten. Der zusätzliche
      Liquiditätstest fixiert die bereits bestehende Berechnung; die laufenden
      Steuer- und Materialisierungstests prüfen Ergebnisse und Nebenwirkungen.
    tests:
      - apps/web/src/server/bwa/__tests__/liquidity.test.ts
      - apps/web/src/server/bwa/__tests__/tax-estimator.test.ts
      - packages/tax/src/__tests__/materialize.test.ts
    reviewer: Codex (technischer Strukturabgleich, keine fachliche Freigabe)
  - id: FK-EXC-20260830-012
    date: '2026-08-30'
    paths:
      - apps/web/src/app/staff/(protected)/clients/[id]/gwg/page.tsx
      - apps/web/src/app/staff/(protected)/clients/[id]/gwg/add-id-doc-form.tsx
      - apps/web/src/app/staff/(protected)/clients/[id]/gwg/identity-document-review.tsx
      - apps/web/src/app/staff/(protected)/clients/[id]/gwg/person-roles-panel.tsx
      - apps/web/src/app/staff/(protected)/clients/[id]/gwg/invite-section.tsx
      - apps/web/src/app/staff/(protected)/clients/[id]/gwg/id-document-actions.ts
      - apps/web/src/app/staff/(protected)/clients/[id]/gwg/owner-actions.ts
      - apps/web/src/app/staff/(protected)/clients/[id]/subsumtion/subsumtion-document.tsx
      - apps/web/src/app/staff/(protected)/clients/[id]/subsumtion/subsumtion-workspace.tsx
      - apps/web/src/app/staff/(protected)/clients/[id]/gwg/__tests__/actions.test.ts
      - apps/web/src/app/staff/(protected)/clients/[id]/gwg/__tests__/gwg-layout.test.ts
      - apps/web/src/app/staff/(protected)/clients/[id]/subsumtion/__tests__/document-selection.test.ts
    rule_ids:
      - GWG-IDENTIFICATION-EVIDENCE-001
      - GWG-BENEFICIAL-OWNERS-001
      - GWG-REPRESENTATIVE-AUTHORITY-001
      - GWG-SELF-ONBOARDING-001
      - GWG-REVERIFICATION-VALIDITY-001
      - RISK-AI-SUGGESTION-001
      - RISK-ARCHIVE-SNAPSHOT-001
    reason: >-
      Der Integrationsabschluss extrahiert unveränderte JSX-Abschnitte,
      Statusanzeigen, Vergleiche und Datenabbildungen in kleine lokale
      Komponenten und Helfer. Rollen, Ausweiszuordnung, Datumsprüfung,
      Revisionsvergleich, Transaktions- und Sperrreihenfolge, Auditinhalt,
      Editorbefehle, Snapshot und Persistenz bleiben unverändert. Die
      Ref-Synchronisierung des Editors erfolgt vor Browserereignissen in
      Layout-Effects statt während des Renderns; bestehende Speicher- und
      Markierungsbefehle bleiben erhalten. Die
      Komplexitätsbaseline wird nur nach unten korrigiert; neue oder höhere
      Warnungen werden nicht durch eine gelockerte Grenze akzeptiert.
    tests:
      - apps/web/src/app/staff/(protected)/clients/[id]/gwg/__tests__/actions.test.ts
      - apps/web/src/app/staff/(protected)/clients/[id]/gwg/__tests__/gwg-layout.test.ts
      - apps/web/src/app/staff/(protected)/clients/[id]/gwg/__tests__/ui-state.test.ts
      - apps/web/src/app/staff/(protected)/clients/[id]/subsumtion/__tests__/compose-editor-structure.test.ts
      - apps/web/src/app/staff/(protected)/clients/[id]/subsumtion/__tests__/guards-tx.test.ts
      - apps/web/src/app/staff/(protected)/clients/[id]/subsumtion/__tests__/document-selection.test.ts
      - apps/web/src/components/__tests__/presentation-extraction.test.ts
      - apps/e2e/tests/12-accessibility.spec.ts
    reviewer: Codex (technischer Strukturabgleich ohne fachliche Freigabe)
  - id: FK-EXC-20260830-011
    date: '2026-08-30'
    paths:
      - apps/web/src/app/staff/(protected)/tax-deadlines/group/page.tsx
    rule_ids:
      - TAX-DEADLINE-AUTOREQUEST-001
      - TAX-CONTROL-STATUS-001
    reason: >-
      Nach Integration des main-Refactorings verbleibt ausschließlich der
      Wechsel vom Markenfarb-Fokusring auf den gemeinsamen kontrastgeprüften
      Fokus-Token an der Auswahlcheckbox. Auswahlwerte, zugänglicher Name,
      Filter, Fristen, Zuständigkeit, Actions und Persistenz bleiben unverändert.
    tests:
      - apps/web/src/app/staff/(protected)/tax-deadlines/__tests__/actions.test.ts
      - apps/web/src/lib/__tests__/brand-palette.test.ts
    reviewer: Codex (technischer UI-Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20260830-010
    date: '2026-08-30'
    paths:
      - packages/db/prisma/migrations/20260830233000_personal_display_options/migration.sql
      - packages/db/prisma/schema.prisma
    rule_ids:
      - ACCESS-TENANT-RLS-001
    reason: >-
      Additive Profilspalten speichern nur Schriftgröße, Zeilenabstand,
      Kontrast und Bewegungsreduktion. Fachentscheidungen, Tenantgrenzen,
      Berechtigungen, bestehende RLS-Policies und Grants bleiben unverändert.
      Die Actions schreiben ausschließlich erlaubte Anzeigefelder am aktiven
      Sitzungsprofil; Einzeländerungen überschreiben keine anderen Optionen.
    tests:
      - apps/web/src/lib/__tests__/accessible-display-options.test.ts
      - apps/web/src/server/actions/__tests__/accessible-display.test.ts
      - apps/web/src/server/settings/__tests__/accessible-display.test.ts
      - apps/e2e/tests/13-accessible-display.spec.ts
    reviewer: Codex (technischer UI-Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20260830-009
    date: '2026-08-30'
    paths:
      - packages/db/prisma/migrations/20260830220000_personal_accessible_display/migration.sql
      - packages/db/prisma/schema.prisma
    rule_ids:
      - ACCESS-TENANT-RLS-001
    reason: >-
      Zwei additive Boolean-Spalten speichern ausschließlich die persönliche
      Anzeigepräferenz an bestehenden StaffUser- und ClientContact-Profilen.
      Fachentscheidungen, Mandatsdaten, Tabellenzuordnung, RLS-Policies,
      Grants und Berechtigungen bleiben unverändert. Lesen und Schreiben
      verwenden den vorhandenen Tenantkontext und ausschließlich das aktive,
      angemeldete Profil; Portal-Schreibfilter binden zusätzlich den Mandanten.
    tests:
      - apps/web/src/server/settings/__tests__/accessible-display.test.ts
      - apps/web/src/server/actions/__tests__/accessible-display.test.ts
      - apps/e2e/tests/13-accessible-display.spec.ts
    reviewer: Codex (automatisierter technischer UI-Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20260830-008
    date: '2026-08-30'
    paths:
      - apps/web/src/app/staff/(protected)/documents/[id]/page.tsx
      - apps/web/src/app/staff/(protected)/invoices/[id]/page.tsx
      - apps/web/src/app/staff/(protected)/invoices/new/form.tsx
      - apps/web/src/app/staff/(protected)/invoices/new/page.tsx
      - apps/web/src/app/staff/(protected)/poa/[id]/page.tsx
      - apps/web/src/app/staff/(protected)/poa/new/page.tsx
    rule_ids:
      - DOC-VERSION-IMMUTABILITY-001
      - INV-NUMBER-ALLOCATION-001
      - INV-LIFECYCLE-FREEZE-001
      - POA-LIFECYCLE-001
    reason: >-
      Reine A11Y-Korrekturen geben symbolischen Zurück-Links zugängliche Namen
      und kennzeichnen die nur angezeigte automatische Rechnungsnummer nicht
      länger fälschlich als Formular-Label. Dokumentversionen,
      Rechnungsnummernvergabe, Festschreibung, Vollmachtsstatus, Actions,
      Eingabewerte und gespeicherte Ergebnisse bleiben unverändert.
    tests:
      - apps/e2e/tests/12-accessibility.spec.ts
      - apps/web/src/app/staff/(protected)/documents/__tests__/retag-race.test.ts
      - apps/web/src/server/invoicing/__tests__/number.test.ts
      - apps/web/src/app/staff/(protected)/poa/__tests__/actions.test.ts
    reviewer: Codex (automatisierter technischer UI-Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20260830-007
    date: '2026-08-30'
    paths:
      - apps/web/src/app/staff/(protected)/clients/[id]/subsumtion/editor-toolbar.tsx
      - apps/web/src/app/staff/(protected)/clients/[id]/subsumtion/export-panel.tsx
      - apps/web/src/app/staff/(protected)/clients/[id]/subsumtion/page.tsx
    rule_ids:
      - RISK-AI-SUGGESTION-001
      - RISK-ARCHIVE-SNAPSHOT-001
    reason: >-
      Die Formatierleiste erhält Toolbar-, Zustands- und Tastatursemantik; das
      Exportpanel erhält Fokus-Rückgabe, Escape-Bedienung und benannte
      Beziehungen, der Zurück-Link einen zugänglichen Namen. Editorbefehle,
      Exportauswahl und -payload, Vorschlagsprovenienz, Archivierung,
      Inhaltsguards und gespeicherte Ergebnisse bleiben unverändert.
    tests:
      - apps/e2e/tests/12-accessibility.spec.ts
      - apps/web/src/app/staff/(protected)/clients/[id]/subsumtion/__tests__/compose-editor-structure.test.ts
      - apps/web/src/app/staff/(protected)/clients/[id]/subsumtion/__tests__/guards-tx.test.ts
    reviewer: Codex (automatisierter technischer UI-Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20260830-006
    date: '2026-08-30'
    paths:
      - apps/web/src/app/staff/(protected)/clients/[id]/notices/new/page.tsx
      - apps/web/src/app/staff/(protected)/clients/[id]/requests/new/form.tsx
      - apps/web/src/app/staff/(protected)/clients/[id]/requests/new/page.tsx
      - apps/web/src/app/staff/(protected)/tax-deadlines/page.tsx
    rule_ids:
      - TAX-NOTICE-APPEAL-001
      - TAX-NOTICE-DATARETRIEVAL-001
      - REQ-LIFECYCLE-001
      - TAX-CONTROL-STATUS-001
      - TAX-DEADLINE-AUTOREQUEST-001
    reason: >-
      Formularbeschriftungen werden über stabile IDs mit ihren bestehenden
      Feldern verbunden, Symbol-Links erhalten zugängliche Namen und aktive
      Filter nutzen die semantische Kontrastfarbe. Feldnamen, Werte,
      Pflichtlogik, Bescheid- und Fristberechnung, Anforderungsstatus,
      Versandautomatik, Actions und Persistenz bleiben unverändert.
    tests:
      - apps/e2e/tests/12-accessibility.spec.ts
      - apps/web/src/app/staff/(protected)/clients/[id]/notices/__tests__/notice-assessment.test.ts
      - apps/web/src/app/staff/(protected)/clients/[id]/requests/__tests__/actions.test.ts
      - apps/web/src/app/staff/(protected)/tax-deadlines/__tests__/actions.test.ts
    reviewer: Codex (automatisierter technischer UI-Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20260830-005
    date: '2026-08-30'
    paths:
      - apps/web/src/app/staff/(protected)/admin/audit/[id]/page.tsx
      - apps/web/src/app/staff/(protected)/admin/dsgvo/new/page.tsx
      - apps/web/src/app/staff/(protected)/admin/privacy/config-form.tsx
      - apps/web/src/app/staff/(protected)/clients/[id]/privacy/consent-editor.tsx
    rule_ids:
      - AUDIT-HASH-CHAIN-001
      - DSGVO-REQUEST-EVIDENCE-001
      - DSGVO-CONSENT-SNAPSHOT-001
    reason: >-
      Symbol-Links erhalten zugängliche Namen, Beschriftungen und Hilfetexte
      werden programmatisch mit den unveränderten Formularfeldern verbunden
      und vorhandene Rückmeldungen als Status oder Fehler angekündigt.
      Auditkette, Abschlussnachweise, Einwilligungssnapshots, Formulardaten,
      Actions und gespeicherte Ergebnisse bleiben unverändert.
    tests:
      - apps/e2e/tests/12-accessibility.spec.ts
      - packages/evidence/src/__tests__/hash-chain.test.ts
      - apps/web/src/server/dsgvo/__tests__/workflow.test.ts
      - apps/web/src/app/staff/(protected)/clients/[id]/privacy/__tests__/actions.test.ts
    reviewer: Codex (automatisierter technischer UI-Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20260830-004
    date: '2026-08-30'
    paths:
      - apps/web/src/app/gwg-onboarding/wizard-steps.tsx
      - apps/web/src/app/staff/(protected)/clients/[id]/gwg/risk-assessment-form.tsx
    rule_ids:
      - GWG-SELF-ONBOARDING-001
      - GWG-RISK-REVIEW-001
    reason: >-
      Der Onboarding-Wizard und die Risikomaske erhalten ausschließlich
      programmatisch zugeordnete Labels und Hilfetexte, Live-Statussemantik
      sowie kontrastfähige semantische Textfarben. Eingabewerte,
      Dokumentzuordnung, Score, PEP-Override, Einladung, Einreichung,
      Freigabe, Actions und Persistenz bleiben unverändert.
    tests:
      - apps/e2e/tests/12-accessibility.spec.ts
      - apps/web/src/app/gwg-onboarding/__tests__/bound-draft-submit.test.ts
      - apps/web/src/server/gwg/__tests__/risk-score.test.ts
    reviewer: Codex (automatisierter technischer UI-Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20260830-003
    date: '2026-08-30'
    paths:
      - apps/web/src/app/staff/(protected)/clients/[id]/subsumtion/[analysisId]/page.tsx
      - apps/web/src/app/staff/(protected)/clients/[id]/subsumtion/_guard.ts
    rule_ids:
      - RISK-AI-SUGGESTION-001
      - RISK-ARCHIVE-SNAPSHOT-001
    reason: >-
      Die Subsumtionsseite reicht ausschließlich eine tenantweite
      Bedienvorgabe für die optionale schwebende Formatierleiste durch und
      vergrößert die bereits vorhandene Editorfläche; die feste Leiste wird
      auch im Review sichtbar. Analyse- und Archivierungsaktionen, Markierungen,
      Vorschlagscharakter, Inhaltsguards und der Schreibschutz archivierter
      Stände bleiben unverändert.
    tests:
      - apps/web/src/app/staff/(protected)/clients/[id]/subsumtion/__tests__/compose-editor-structure.test.ts
      - apps/web/src/app/staff/(protected)/clients/[id]/subsumtion/__tests__/guards-tx.test.ts
    reviewer: Codex (automatisierter technischer UI-Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20260830-002
    date: '2026-08-30'
    paths:
      - apps/web/src/app/staff/(protected)/clients/[id]/subsumtion/new/page.tsx
      - apps/web/src/app/staff/(protected)/clients/[id]/subsumtion/subsumtion-document.tsx
      - apps/web/src/app/staff/(protected)/clients/[id]/subsumtion/__tests__/compose-editor-structure.test.ts
    rule_ids:
      - RISK-AI-SUGGESTION-001
    reason: >-
      Der Anlagemodus nutzt ausschließlich eine größere Schreibfläche und den
      bereits in der Wissensdatenbank verwendeten Kartenaufbau. Editorinhalt,
      Plaintext-Serialisierung, Dokumentimport, Analyse-Action, Engine-Eingaben,
      Vorschlagscharakter und gespeicherte Ergebnisse bleiben unverändert.
    tests:
      - apps/web/src/app/staff/(protected)/clients/[id]/subsumtion/__tests__/compose-editor-structure.test.ts
    reviewer: Codex (automatisierter technischer UI-Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20260830-001
    date: '2026-08-30'
    paths:
      - apps/web/src/app/staff/(protected)/clients/[id]/gwg/owner-actions.ts
      - apps/web/src/app/staff/(protected)/clients/[id]/gwg/person-general-form.tsx
      - apps/web/src/app/staff/(protected)/clients/[id]/gwg/person-general-conflict.ts
      - apps/web/src/app/staff/(protected)/clients/[id]/gwg/__tests__/actions.test.ts
      - apps/web/src/app/staff/(protected)/clients/[id]/gwg/__tests__/person-general-conflict.test.ts
      - apps/web/src/app/staff/(protected)/clients/[id]/gwg/__tests__/ui-state.test.ts
    rule_ids:
      - GWG-BENEFICIAL-OWNERS-001
      - GWG-IDENTIFICATION-EVIDENCE-001
      - GWG-REPRESENTATIVE-AUTHORITY-001
    reason: >-
      Die bestehende CAS-Sperre für parallel geänderte allgemeine
      Personenangaben bleibt unverändert fail-closed. Der Konfliktpfad liefert
      dem Staff-Formular zusätzlich den aktuellen Lesestand und seine Revision;
      das UI aktualisiert die Serveransicht automatisch, übernimmt neue Werte
      ausschließlich für lokal unberührte Felder und bewahrt bewusste Eingaben
      für eine erneute Prüfung und Speicherung. Rollen-, Identitäts-,
      Verifikations-, Audit- und Persistenzentscheidungen ändern sich nicht.
    tests:
      - apps/web/src/app/staff/(protected)/clients/[id]/gwg/__tests__/actions.test.ts
      - apps/web/src/app/staff/(protected)/clients/[id]/gwg/__tests__/person-general-conflict.test.ts
      - apps/web/src/app/staff/(protected)/clients/[id]/gwg/__tests__/ui-state.test.ts
    reviewer: Codex (automatisierter technischer UI-Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20260827-001
    date: '2026-08-27'
    paths:
      - apps/worker/src/jobs/audit-anchor.ts
      - apps/worker/src/jobs/audit-rotate.ts
      - apps/worker/src/jobs/audit-verify-check.ts
      - apps/worker/src/jobs/dsgvo-retention.ts
      - apps/worker/src/jobs/evidence-seal.ts
      - apps/worker/src/jobs/gwg-expiry-check.ts
      - apps/worker/src/jobs/invoice-overdue-check.ts
      - apps/worker/src/jobs/magic-link-cleanup.ts
      - apps/worker/src/jobs/n8n-retention.ts
      - apps/worker/src/jobs/poa-expiry-check.ts
      - apps/worker/src/jobs/reminders-daily.ts
      - apps/worker/src/jobs/risk-analyse-llm.ts
      - apps/worker/src/jobs/tax-deadline-materialize.ts
    rule_ids:
      - ACCESS-NOTIFICATION-RECIPIENT-001
      - AUDIT-ARCHIVE-001
      - AUDIT-RFC3161-ANCHOR-001
      - AUDIT-VERIFY-ALERT-001
      - DSGVO-OPERATIONAL-RETENTION-001
      - INV-DUE-OVERDUE-001
      - POA-LIFECYCLE-001
      - RISK-AI-SUGGESTION-001
      - TAX-CONTROL-STATUS-001
      - TAX-DEADLINE-AUTOREQUEST-001
      - TAX-NOTICE-APPEAL-001
    reason: >-
      Die Worker-Registrierungen ersetzen ausschließlich ihre bisherigen
      identischen Queue-Namensliterale durch typisierte Konstanten aus der
      gemeinsamen Queue-Metadatenquelle. Der Audit-Prüfworker delegiert zudem
      sein unverändertes tenant_setting-Upsert mit demselben Transaktionsclient,
      Schlüssel und Ergebniswert an den gemeinsamen Persistenzhelfer.
      Prozessoren, Jobdaten, fachliche Auswahl, Statusentscheidungen,
      Retry-Verhalten und Ergebnisse bleiben unverändert.
    tests:
      - apps/worker/src/__tests__/queues.test.ts
      - apps/worker/src/__tests__/scheduler.test.ts
      - apps/worker/src/jobs/__tests__/audit-rotate.test.ts
      - apps/worker/src/jobs/__tests__/audit-verify-check.test.ts
      - apps/worker/src/jobs/__tests__/dsgvo-retention.test.ts
      - apps/worker/src/jobs/__tests__/evidence-seal.test.ts
      - apps/worker/src/jobs/__tests__/invoice-overdue-check.test.ts
      - apps/worker/src/jobs/__tests__/n8n-retention.test.ts
      - apps/worker/src/jobs/__tests__/poa-expiry-check.test.ts
      - apps/worker/src/jobs/__tests__/reminders-daily.test.ts
      - apps/worker/src/jobs/__tests__/risk-analyse-llm.test.ts
      - apps/worker/src/jobs/__tests__/tax-deadline-materialize.test.ts
    reviewer: Codex (automatisierter technischer Refactoring-Abgleich)
  - id: FK-EXC-20260827-002
    date: '2026-08-27'
    paths:
      - apps/web/src/app/api/portal/documents/[id]/download/route.ts
      - apps/web/src/app/api/portal/documents/[id]/preview-url/route.ts
      - apps/web/src/app/api/staff/documents/[id]/download/route.ts
      - apps/web/src/app/api/staff/documents/[id]/preview-url/route.ts
      - apps/web/src/app/staff/(protected)/admin/audit/actions.ts
      - apps/web/src/app/staff/(protected)/admin/audit/page.tsx
      - apps/web/src/server/compliance/verfahrensdoku.ts
      - apps/web/src/server/privacy/consent-catalog.ts
      - apps/web/src/server/privacy/notice.ts
      - apps/web/src/server/risk/los.ts
      - apps/web/src/server/settings/access-policy.ts
      - apps/worker/src/jobs/audit-anchor.ts
      - apps/worker/src/jobs/audit-rotate.ts
      - apps/worker/src/jobs/audit-verify-check.ts
      - packages/db/src/staff-client-access.ts
      - packages/evidence/src/cli/verify.ts
      - apps/web/src/app/api/staff/documents/__tests__/delivery-access.test.ts
      - apps/web/src/server/documents/__tests__/delivery.test.ts
      - apps/web/src/server/documents/delivery.ts
    rule_ids:
      - ACCESS-CLIENT-MODE-001
      - ACCESS-NOTIFICATION-RECIPIENT-001
      - AUDIT-VERIFY-ALERT-001
      - DOC-PORTAL-SHARING-001
      - DSGVO-CONSENT-SNAPSHOT-001
      - RISK-AI-SUGGESTION-001
      - TCMS-SAMPLE-PROOF-001
    reason: >-
      Gemeinsame Dokumentauslieferungs- und Tenant-Setting-Bausteine ersetzen
      duplizierte Prisma-, Storage-, Lese- und Upsert-Sequenzen. Portal-Freigabefilter,
      Staff-Zugriffsgate, Audit-Reihenfolge, MIME-Policy, Schlüssel, Werte und
      Normalisierung bleiben explizit an den bisherigen Aufrufern erhalten.
      Der bereits vorgesehene Best-effort-Audit der Staff-Vorschau läuft nun
      korrekt in einer eigenen Transaktion; dies ändert keine fachliche
      Zugriffs- oder Freigabeentscheidung.
    tests:
      - apps/web/src/app/api/portal/documents/__tests__/read-rate-limit.test.ts
      - apps/web/src/app/api/staff/documents/__tests__/delivery-access.test.ts
      - apps/web/src/server/documents/__tests__/delivery.test.ts
      - apps/web/src/server/compliance/__tests__/verfahrensdoku.test.ts
      - apps/web/src/server/privacy/__tests__/consent-catalog.test.ts
      - apps/web/src/server/privacy/__tests__/consent-display.test.ts
      - apps/web/src/server/risk/__tests__/los.test.ts
      - apps/web/src/server/settings/__tests__/access-policy.test.ts
      - apps/web/src/server/settings/__tests__/access-policy.property.test.ts
      - apps/worker/src/jobs/__tests__/audit-rotate.test.ts
      - apps/worker/src/jobs/__tests__/audit-verify-check.test.ts
      - packages/db/src/__tests__/tenant-settings.test.ts
    reviewer: Codex (automatisierter technischer Refactoring-Abgleich)
  - id: FK-EXC-20260827-003
    date: '2026-08-27'
    paths:
      - apps/web/src/app/portal/(protected)/forms/[id]/filler.tsx
      - apps/web/src/app/staff/(protected)/admin/dsgvo-retention/anonymize-button.tsx
      - apps/web/src/app/staff/(protected)/admin/dsgvo/[id]/page.tsx
      - apps/web/src/app/staff/(protected)/admin/gwg-retention/delete-button.tsx
      - apps/web/src/app/staff/(protected)/admin/privacy/consent-options-editor.tsx
      - apps/web/src/app/staff/(protected)/clients/[id]/gwg/decision-forms.tsx
      - apps/web/src/app/staff/(protected)/clients/[id]/gwg/invite-section.tsx
      - apps/web/src/app/staff/(protected)/clients/[id]/gwg/start-check-cycle-form.tsx
      - apps/web/src/app/staff/(protected)/clients/[id]/notices/filings/filings-section.tsx
      - apps/web/src/app/staff/(protected)/clients/[id]/subsumtion/marking-panel.tsx
      - apps/web/src/app/staff/(protected)/clients/[id]/subsumtion/norm-ref-editor.tsx
      - apps/web/src/app/staff/(protected)/clients/[id]/subsumtion/research-composer.tsx
      - apps/web/src/app/staff/(protected)/clients/[id]/subsumtion/subsumtion-workspace.tsx
    rule_ids:
      - ACCESS-CLIENT-MODE-001
      - DSGVO-CONSENT-SNAPSHOT-001
      - DSGVO-MANDATE-ANONYMIZATION-001
      - DSGVO-REQUEST-EVIDENCE-001
      - FORM-PRESUBMIT-UPLOAD-001
      - GWG-RETENTION-DESTRUCTION-001
      - GWG-REVERIFICATION-VALIDITY-001
      - GWG-RISK-REVIEW-001
      - GWG-SELF-ONBOARDING-001
      - POA-SIGNER-RETENTION-001
      - RISK-AI-SUGGESTION-001
      - RISK-ARCHIVE-SNAPSHOT-001
      - RISK-CATALOG-FOUR-EYES-001
      - RISK-EXTERNAL-ANONYMIZATION-001
    reason: >-
      Die UI-Konsolidierung ersetzt native Browserdialoge und verstreute
      Portal-Overlays durch die gemeinsame Modal-Infrastruktur und vereinheitlicht
      Checkbox- sowie Layoutklassen. Bestätigungstexte, Form-Submitter,
      Server-Actions, Eingaben, Rollen- und Statusprüfungen sowie gespeicherte
      Ergebnisse bleiben unverändert; die Änderung betrifft ausschließlich
      Bedienung, Fokusführung und Darstellung.
    tests:
      - apps/web/src/components/ui/__tests__/modal-consolidation.test.ts
      - apps/web/src/app/portal/(protected)/forms/[id]/__tests__/actions.test.ts
      - apps/web/src/app/staff/(protected)/admin/dsgvo-retention/__tests__/poa-signer-actions.test.ts
      - apps/web/src/app/staff/(protected)/admin/gwg-retention/__tests__/actions.test.ts
      - apps/web/src/app/staff/(protected)/admin/privacy/__tests__/actions.test.ts
      - apps/web/src/app/staff/(protected)/clients/[id]/gwg/__tests__/actions.test.ts
      - apps/web/src/app/staff/(protected)/clients/[id]/gwg/__tests__/decision-forms.test.ts
      - apps/web/src/app/staff/(protected)/clients/[id]/subsumtion/__tests__/guards-tx.test.ts
      - apps/web/src/server/risk/__tests__/catalog-review.test.ts
      - apps/web/src/server/risk/__tests__/research-payload.test.ts
    reviewer: Codex (automatisierter technischer UI-Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20260827-004
    date: '2026-08-27'
    paths:
      - packages/db/prisma/migrations/20260827090000_remove_state_machine_builder/migration.sql
      - packages/db/prisma/schema.prisma
    rule_ids:
      - ACCESS-TENANT-RLS-001
    reason: >-
      Die Migration entfernt ausschließlich die drei tenantisolierten Tabellen
      des eigenständigen State-Builders, der nie an einen Fachvorgang oder eine
      fachliche Ressource angebunden war. Abhängige Tabellen werden zuerst
      entfernt; historische Audit-Bezeichnungen bleiben für bereits vorhandene
      Nachweise lesbar. Eine fachliche Statusentscheidung wird nicht verändert.
    tests:
      - packages/db/src/__tests__/state-machine-removal-migration.test.ts
    reviewer: Codex (automatisierter technischer Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20260827-005
    date: '2026-08-27'
    paths:
      - packages/db/prisma/migrations/20260827100000_reconcile_late_security_guards/migration.sql
    rule_ids:
      - ACCESS-CLIENT-MODE-001
      - ACCESS-NOTIFICATION-RECIPIENT-001
      - ACCESS-TENANT-RLS-001
      - INV-ARCHIVE-EINVOICE-001
      - TAX-CONTROL-STATUS-001
      - TAX-DEADLINE-AUTOREQUEST-001
      - TAX-NOTICE-APPEAL-001
    reason: >-
      Eine Forward-Migration stellt für zwei exakt attestierte Pre-Release-
      Migrationsstände das bereits katalogisierte Sollverhalten wieder her:
      interne Rechnungs- und Bescheidfunktionen sind nicht direkt durch die
      App-Rolle ausführbar, Teilabhilfe-Nachweise bleiben vollständig und
      unveränderlich, die interne Fristenhistorie bleibt für die App unlesbar
      und Notifications werden empfänger-, ressourcen- und tenantgebunden
      fail-closed geprüft. Es werden keine fachlichen Tatsachen ergänzt und
      keine bestehende Regelentscheidung verändert. Der Deploy-Gate akzeptiert
      ausschließlich die beiden bekannten Alt-Checksummen bis zur atomaren
      Reparatur und lehnt unbekannte Abweichungen weiterhin ab.
    tests:
      - packages/db/src/__tests__/late-security-repair-migration.test.ts
      - packages/db/src/__tests__/invoice-xrechnung-document-link.test.ts
      - packages/db/src/__tests__/notification-client-scope-migration.test.ts
      - packages/db/src/__tests__/notification-client-scope-rls.test.ts
      - packages/db/src/__tests__/tax-deadline-request-consistency.test.ts
      - packages/db/src/__tests__/tax-notice-evidence.test.ts
    reviewer: Codex (automatisierter technischer Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20260826-001
    date: '2026-08-26'
    paths:
      - packages/db/prisma/migrations/20260826021500_kb_article_attachments/migration.sql
    rule_ids:
      - ACCESS-TENANT-RLS-001
      - DOC-RETENTION-CLASS-001
      - DOC-VERSION-IMMUTABILITY-001
    reason: >-
      Die Migration ergänzt ausschließlich eine mandantengetrennte Zuordnung
      zwischen Wissensartikeln und bereits nach den bestehenden Dokumentregeln
      gespeicherten Dokumenten. Sie erzwingt RLS, verändert aber weder
      Klassifikations- und Aufbewahrungsentscheidung noch Versionierung,
      Object-Lock oder die Auslieferungsbedingungen bestehender Dokumente.
    tests:
      - packages/db/src/__tests__/knowledge-attachment-migration.test.ts
      - apps/web/src/app/staff/(protected)/knowledge/__tests__/editor-structure.test.ts
    reviewer: Codex (automatisierter technischer Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20260824-001
    date: '2026-08-24'
    paths:
      - packages/tax/src/legal-assessments.ts
      - packages/mail/src/dispatch.ts
      - apps/web/src/server/fristen/kontrollbuch.ts
      - apps/web/src/app/staff/(protected)/tax-deadlines/group/page.tsx
      - apps/web/src/app/staff/(protected)/clients/[id]/notices/actions.ts
      - apps/web/src/app/staff/(protected)/clients/[id]/notices/data-retrieval.ts
      - apps/web/src/app/staff/(protected)/clients/[id]/notices/notice-assessment.ts
      - apps/web/src/app/staff/(protected)/clients/[id]/notices/page.tsx
      - apps/web/src/app/staff/(protected)/clients/[id]/notices/transitions.ts
      - apps/worker/src/jobs/tax-deadline-notification.ts
    rule_ids:
      - TAX-NOTICE-APPEAL-001
      - TAX-NOTICE-DATARETRIEVAL-001
      - TAX-DEADLINE-WORKDAY-001
      - TAX-CONTROL-STATUS-001
      - TAX-DEADLINE-AUTOREQUEST-001
      - ACCESS-NOTIFICATION-RECIPIENT-001
    reason: >-
      Prettier ändert ausschließlich das Layout; die Complexity-Korrektur
      verschiebt vorhandene Prüfungen, Abbildungen und JSX-Blöcke unverändert
      in lokale Helfer oder Komponenten. Eingaben, Berechnungen,
      Statusentscheidungen, Empfängerauswahl, Persistenz und Ergebnisse bleiben
      unverändert.
    tests:
      - packages/tax/src/__tests__/legal-assessments.test.ts
      - packages/mail/src/__tests__/dispatch-profile-context.test.ts
      - apps/web/src/server/fristen/__tests__/kontrollbuch.test.ts
      - apps/web/src/app/staff/(protected)/tax-deadlines/__tests__/actions.test.ts
      - apps/web/src/app/staff/(protected)/clients/[id]/notices/__tests__/data-retrieval.test.ts
      - apps/web/src/app/staff/(protected)/clients/[id]/notices/__tests__/notice-assessment.test.ts
      - apps/web/src/app/staff/(protected)/clients/[id]/notices/__tests__/notice-transition.test.ts
      - apps/worker/src/jobs/__tests__/tax-deadline-notification.test.ts
    reviewer: Codex (automatisierter technischer Refactoring-Abgleich)
  - id: FK-EXC-20260827-006
    date: '2026-08-27'
    paths:
      - apps/web/src/app/staff/(protected)/clients/[id]/gwg/invite-section.tsx
    rule_ids:
      - GWG-SELF-ONBOARDING-001
    reason: >-
      Die Einladung wird ohne fachliche Änderung in den neuen Seitenaufbau
      eingebettet. Das Zurückziehen verwendet den gemeinsamen App-Dialog statt
      des nativen Browserdialogs; Ziel-ID, Server-Action, Bestätigungstext und
      Wirkung der Aktion bleiben unverändert.
    tests:
      - apps/web/src/app/staff/(protected)/clients/[id]/gwg/__tests__/gwg-layout.test.ts
      - apps/web/src/app/staff/(protected)/clients/[id]/gwg/__tests__/actions.test.ts
    reviewer: Codex (automatisierter technischer UI-Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20261217-141
    date: '2026-12-17'
    paths:
      - apps/web/src/server/settings/tax-region.ts
      - packages/tax/src/__tests__/materialize.test.ts
      - packages/tax/src/index.ts
      - packages/tax/src/materialize.ts
    rule_ids:
      - TAX-DEADLINE-WORKDAY-001
    reason: >-
      Eine Quelle für das Lesen der Einstellung tax_region der GbR: Die
      Fristen-Engine (materialize.ts, readDeadlineCalendar) und die Web-App
      (readTaxRegionSettingTx) lasen den Wert je selbst; beide nutzen jetzt
      leseKanzleiRegion aus packages/tax/src/steuerregion.ts (dort auch die
      Regionsregel des Stammdatenabgleichs mit fibu, FIBU-DIENST-001). Gelesen
      wird derselbe Schlüssel mit derselben Auslegung (Region ohne Prüfung wie
      bisher, Mariä Himmelfahrt standardmäßig an); die Abfrage nennt jetzt
      ausdrücklich select value, deshalb erwartet der Test der Fristen-Engine
      dieses Argument. Werktagsverschiebung, Fristen und Anforderungen bleiben
      unverändert. index.ts exportiert die neuen Funktionen. Keine fachliche
      Freigabe.
    tests:
      - packages/tax/src/__tests__/materialize.test.ts
      - packages/tax/src/__tests__/steuerregion.test.ts
    reviewer: Claude (automatisierter technischer Abgleich ohne fachliche Freigabe)
  - id: FK-EXC-20261218-401
    date: '2026-12-18'
    paths:
      - .forgejo/workflows/ci.yml
    rule_ids:
      - ASSURANCE-RELEASE-EVIDENCE-001
    reason: >-
      Nur das Zeitlimit des Jobs db (Migrations, RLS, Drift) steigt von 20 auf
      35 Minuten. Grün brauchte der Job am 18.12.2026 bereits 19,8 Minuten
      (Läufe 2239 und 2258); die Läufe 2262 und 2268 brachen mit bis dahin
      grünen Tests am Job-Limit ab. Schritte, Testauswahl, Dienste, Ports,
      Pflichtjobs und die übrigen Jobs bleiben unverändert; ein hängender Job
      scheitert weiterhin, nach 35 statt 20 Minuten. Keine fachliche Freigabe.
    tests:
      - scripts/release/tests/check-release-gates.test.mjs
    reviewer: Claude (automatisierter technischer Abgleich ohne fachliche Freigabe)
---

# Fachkatalog – dokumentierte Änderungen ohne Regelwirkung

Diese Datei ist die bewusst sichtbare Ausnahme zum CI-Diff-Gate. Sie wird nur
aktualisiert, wenn sich ein überwachter Fachpfad ändert, **ohne** dass sich die
fachliche Aussage einer Regel ändert, etwa bei einer reinen Umbenennung oder
einem nachweislich verhaltensneutralen Refactoring.

Jede Ausnahme wird im YAML-Kopf als unveränderlicher Datensatz ergänzt und
nennt:

- Datum und betroffene Regel-ID(s),
- geänderte Fachpfade,
- warum Entscheidung, Geltungsbereich, Ausnahmen und Ergebnis unverändert
  bleiben,
- welche Tests die Verhaltensneutralität belegen,
- prüfende Person.

Beispiel (unter `exceptions` einrücken):

```yaml
- id: FK-EXC-20260823-001
  date: '2026-08-23'
  paths:
    - packages/tax/src/engine.ts
  rule_ids:
    - TAX-DEADLINE-WORKDAY-001
  reason: Die Umbenennung verändert weder Eingaben noch Entscheidung oder Ergebnis der Regel.
  tests:
    - packages/tax/src/__tests__/engine.test.ts
  reviewer: Vorname Nachname
```

Die CI akzeptiert nur **neu hinzugefügte** Datensätze für die aktuelle Änderung,
prüft Fachpfade, Regel-IDs und vorhandene Testdateien und verhindert spätere
Änderungen oder Löschungen bestehender Ausnahmen.

Eine neue oder geänderte Fachentscheidung gehört immer direkt in die
betroffenen Regeldateien und nicht in diese Ausnahmeliste. Regeldateien werden
bei Ablösung mit Status `superseded` erhalten; das Diff-Gate verbietet ihre
Löschung.

## Einträge

- `FK-EXC-20261121-002` — begrenzte Prozesszahl bei der Seitengenerierung.
- `FK-EXC-20261121-001` — eindeutige Hauptbereiche und schmale Detailansichten.

- 21.11.2026 · `TCMS-DIENST-001`. Der gemeinsame Formularbaustein
  lässt die nächste Eingabe zu, sobald das Ergebnis der vorherigen Aktion
  sichtbar ist. Der Regressionstest löst beide Eingaben im selben Formular
  aus und prüft zugleich, dass ein Doppelklick während des Sendens blockiert bleibt.

- 21.11.2026 · `GWG-OCR-ASSIST-001`. Eine zusätzliche OCR-Ziffer kann die
  Felder der maschinenlesbaren Zone verschieben. Trotz zufällig passender
  Einzelprüfziffer hält die Erfassung bei widersprüchlicher Feldgrenze oder
  lesbarer widersprechender Gesamtprüfziffer den Nummernvorschlag zurück.
  Regressionen decken auch die synthetische Rückseite aus dem Browsertest ab.

- 20.11.2026 · `ASSURANCE-RELEASE-EVIDENCE-001`. Der Stack-Smoke bricht bei
  belegter Umgebung oder fehlgeschlagener Bestandsabfrage vor jeder
  Bereinigung ab. Der Release-Workflow prüft beide Fälle. Der lokale
  Wiederholungslauf an einem vorhandenen Testcontainer bestätigte dessen
  ursprüngliche ID und den gespeicherten Volumeninhalt. SQL-Gegenproben der
  Browsertests prüfen ihre Zieldatenbank vor dem Zugriff und wiederholen
  eine fehlgeschlagene Anweisung nicht an anderer Stelle.

- 2026-11-20 · `ACCESS-NOTIFICATION-RECIPIENT-001`, `RISK-ARCHIVE-SNAPSHOT-001` ·
  Externe Rechercheantworten prüfen die aktuelle Berechtigung an der Analyse
  und der konkreten Markierung bei der Zustellung und beim späteren Lesen des
  Hinweises. PostgreSQL-Regressionen mit der App-Rolle prüfen Wechsel im
  OPEN-Mandat, kanzleiweite Eingänge und verwaiste persönliche Hinweise.
  Die Behandlung eines Rücklaufs nach Archivierung bleibt eine fachliche Prüffrage.

- 2026-11-20 · `ACCESS-TENANT-RLS-001` · Die unmittelbar nach einer Abmeldung
  neu ausgestellte Sitzung wird auch innerhalb derselben Sekunde akzeptiert.
  Neue Cookies binden den ursprünglichen Anmeldezeitpunkt millisekundengenau.
  Web und Worker setzen Widerrufe mit derselben Redis-Uhr wie die Ausstellung.
  Regressionen prüfen die Widerrufsgrenzen in Redis und die Gültigkeit
  verschlüsselter Cookies vor und nach Erneuerung und Portal-Profilwechsel.

- 2026-11-20: `DOC-OBJECT-LOCK-001`. Der Release-Stack führt die
  Bucket-Initialisierung vor Web und Worker aus. Die Reihenfolge ist im
  Release-Guard belegt. Zuvor konnten Web und Worker Bereitschaft melden,
  während ein geschützter Upload im neu gestarteten Speicher fehlschlug.

- 2026-11-20 · `BACKUP-DRILL-INTEGRITY-001`, `AUDIT-HASH-CHAIN-001` ·
  Der Selbsttest bescheinigt einer leeren Ereignistabelle keine Kettenintegrität
  mehr. Zwei CI-Roundtrips mit vorab gespeicherter synthetischer Kettenspitze
  bestätigen den richtigen Wert und weisen einen abweichenden zurück.
  Wegwerfziele erhalten Zufallsnamen. Bei fehlgeschlagenem CREATE bleibt die
  vorhandene Datenbank erhalten, geprüft über ihre PostgreSQL-OID.
- 2026-11-20 · `BWA-PROJECTION-001` · Die lineare Hochrechnung prüft Anfang
  und Ende der BWA-Periode gegen das Zieljahr. Ein November-bis-Februar-Import
  konnte bisher eine geeignete Halbjahres-BWA verdrängen und Umsatz des
  Folgejahrs einrechnen. Die gemeinsame Dashboardansicht wechselt das Zieljahr
  um Berliner Mitternacht. Vier Tests führen ADDISON-CSV-Daten bis zur
  gerenderten Jahresüberschrift, Periodenangabe und Umsatzschätzung.

- 2026-11-20 · `DOC-RETENTION-CLASS-001`, `DOC-OBJECT-LOCK-001`,
  `GWG-RETENTION-DESTRUCTION-001`, `TCMS-NACHWEIS-001`,
  `DSGVO-MANDATE-ANONYMIZATION-001`, `POA-SIGNER-RETENTION-001` und
  `CLIENT-MANDATE-LIFECYCLE-001` · Die Zuordnung von Upload, Feststellung
  und Mandatsende zum deutschen Kalenderjahr steuert Schutzstichtage,
  Queue-Filter, Claims und personenbezogene Redaktion. Frühere Tests legten
  UTC als Ankerjahr zugrunde und konnten die Freigabe um ein Jahr vorziehen.
  Die technische Freigabe bleibt am 1. Januar um 00:00 UTC. Die zwei
  Fachmigrationen unterscheiden gespeicherte Zeitpunkte und Sitzungseinstellungen.
  Der Worker-Test prüft die frühere Berliner Mitternacht im Filter für das
  Ankerjahr. Seine bisherige Erwartung setzte diese Grenze eine Stunde zu spät.
  § 8 Abs. 4 GwG unterscheidet in Satz 1 längere gesetzliche Pflichten, in
  Satz 2 die Höchstfrist und in Satz 3 und 4 die Ereignisse. Offen bleibt die
  Behandlung doppelfunktionaler TCMS-Unterlagen nach zehn Jahren.
- 2026-11-20 · `STBVV-CALCULATION-001` · Die elektronische Dokumentenpauschale
  wird nach § 17 StBVV und VV 7000 Nr. 2 RVG je dokumentiertem Arbeitsgang
  berechnet. Frühere Eingabeprüfungen ließen nur einen Arbeitsgang je
  Angelegenheit zu. Der Scan-Mindestbetrag erfordert ganze Cent. Die
  277 Standardstufen und vier Quellenhashes wurden mit den amtlichen Anlagen
  abgeglichen.

- 2026-11-20 · `GWG-SELF-ONBOARDING-001` · Die lokale Objekt-URL eines
  Ausweisfotos endet mit seiner Anzeige im Wizard. Ein Strict-Mode-Test deckt
  Schließen der Personenansicht, Wiederöffnen, Entfernen und Verlassen ab.
  Der Entwurfstest prüft die Beschränkung auf Dateiverweise.
- 2026-11-20 · `ACCESS-SEARCH-SCOPE-001` · Der Namensdialog für persönliche
  Filteransichten übernimmt beim Bestätigen den aktuellen Speicherstand
  desselben Kontos. Der Browsertest deckt eine zwischenzeitliche Speicherung
  in einem zweiten Tab ab. Ein Speichertest belegt die sitzungslokale Anzeige
  bei voller Browserquote und die Übernahme eines neueren persistierten Werts.
- 2026-11-20 · `RISK-EXTERNAL-ANONYMIZATION-001` · Featureübersicht und
  Scope-Matrix beschrieben noch ungeschützte Normanker und separate
  Platzhalter. Sie dokumentieren jetzt die Ersetzung aller ausgehenden
  Freitextfelder im gemeinsamen Kontext, die vorhandenen Prüfgrenzen und
  die fehlende Bindung an die Vorschau.
- 2026-11-20 · `RISK-ARCHIVE-SNAPSHOT-001` · Die Archivierung sperrt manuelle
  Änderungen an Rechercheergebnissen und neue Rechercheaufträge. Die
  Schreibprüfung verwendet die Zeilensperre der Analyse, bei Aktenablage
  nochmals nach dem Speichervorgang. Das Markierungspanel kennzeichnet
  automatisch zugeordnete n8n-Antworten als „zugeordnet“ und ermöglicht
  Berechtigten die fachliche Ablehnung. Tests belegen die betroffenen Pfade.
  Der Umgang mit späteren Antworten auf bereits erteilte Aufträge bleibt
  fachlich zu klären.
- 2026-11-20 · `REMINDER-TICKET-001`, `WORKFLOW-LIFECYCLE-001`,
  `TAX-CONTROL-STATUS-001`, `DOC-UPLOAD-JOURNAL-001` · Die Erfassung von
  Wiedervorlagen, Workflowterminen, Pendelordnerrückgaben und
  Steuererklärungsabgaben lehnt unmögliche Kalendertage ab. Die bisherigen
  Zeichenmuster ließen den 31. April als 1. Mai speichern. Die Nachweise
  prüfen die Serveraktionen und die Ablehnung vor dem PDF-Journal.
- 2026-11-20 · `TAX-DEADLINE-ANNUAL-001` · Der ungeprüfte Regelentwurf
  beschreibt den Kontrolltermin für kalenderjährige Jahreserklärungen.
  Für 2019 berücksichtigt der Generator bei beauftragter Erstellung im
  Regelfall den 31.08.2021 nach Art. 97 § 36 Abs. 1 EGAO. Vier Tests
  prüfen beratene und unberatene Fristen. Die Konfiguration nennt die
  individuell und landwirtschaftlich zu prüfenden Sonderfälle.
- 2026-11-20 · `TAX-DEADLINE-WORKDAY-001` · Die Fristenberechnung berücksichtigt
  die einmaligen Feiertage in Berlin 2020, 2025 und 2028, die Einführung
  von Frauen- und Weltkindertag in den jeweiligen Ländern sowie den
  bundesweiten Reformationstag 2017 und die anschließenden Landesregelungen.
  Grenztests prüfen Landeszugehörigkeit, Einführungsjahr, Einmaligkeit und
  die resultierenden Standard-Fristenden bei bestätigtem Kalender. Für die
  Stichtagsquellen akzeptiert der Katalog acht weitere konkrete Landeshosts
  getrennt nach Gesetz und Verwaltungsauskunft (`ASSURANCE-PROFESSIONAL-REVIEW-001`).
- 2026-11-20 · `ACCESS-CLIENT-MODE-001` · Die Einzelprüfung für ADMIN und
  PARTNER verlangt eine vorhandene Mandanten-ID des Sitzungstenants. Der
  Anforderungsexport verwendet die Listenfilter einschließlich Suche und
  Mitarbeiterzuständigkeit sowie dieselbe Sortierung. Die Mandanten-CSV
  berücksichtigt unter anderem Aktivierungsstatus, Rechtsform und Onboarding.
  Die Kombination „aktiv“ und „Onboarding offen“ ergibt die leere Schnittmenge.
  Die Regel nennt den bisherigen Widerspruch und die zugehörigen Prüfungen.
- 2026-11-20 · `BWA-TAX-ESTIMATE-001` · Die Periodenansicht übernahm das
  Endjahr auch für Monate und abweichende Wirtschaftsjahre, der Rechner den
  KSt-Satz von 15 Prozent auch für 2028 und spätere Jahre. Eingabe und
  Berechnung beachten nun den Geltungsbereich der Regel. Außerhalb der
  vollständigen Kalenderjahre 2025 und 2026 entfällt die Jahresschätzung.
  Leere oder außerhalb des Eingabebereichs liegende Hebesätze ergeben keine
  Teil- oder Gesamtsumme. Die Regel enthält die amtlichen Quellen zur
  jahresbezogenen Abgrenzung und die Regressionsnachweise.
- 2026-11-20 · `BWA-IMPORT-MAPPING-001` · Die Grenze von vier Millionen
  Rasterzellen gilt beim XLSX-Einlesen für die gesamte Arbeitsmappe.
  Eingeschlossen sind leere Zellen innerhalb eines belegten Rechtecks. Der
  Reader-Test prüft das gemeinsame Budget über mehrere Tabellenblätter.
- 2026-11-20 · `REQ-LIFECYCLE-001`, `TAX-NOTICE-DECISION-001`,
  `PAYROLL-INTAKE-001`, `MAIL-OUTBOX-001` · Vor der Zeitumstellung lag die
  Umrechnung gültiger Berliner Eingaben um eine Stunde daneben. Ein früherer
  Test akzeptierte für die fehlende Stunde jeden gültigen UTC-Zeitpunkt, auch
  wenn er beim Anzeigen eine andere Uhrzeit ergab. Der Parser weist fehlende
  Stunden und ungültige Kalendertage jetzt ab. Für neue mehrdeutige Eingaben
  gilt weiter das spätere Vorkommen. Ein unverändert übermittelter Termin
  behält den gespeicherten Zeitpunkt. Wunschterminlisten und Terminbestätigung
  verwenden dieselbe Zeitzone. Das Tagesende für Personalfragebögen liegt
  genau auf der letzten Millisekunde des gewählten Tages.
- 2026-11-20 · `INV-DUE-OVERDUE-001` · Die Kanzlei- und Portalansicht
  berücksichtigten bei der Überfälligkeitsanzeige das Korrekturkennzeichen
  eines versendeten Belegs nicht. Beide prüfen jetzt wie der Tagesjob die
  Referenz auf das Original. Seitentests prüfen Karte und Tabelle im Portal
  sowie die Rechnungszeile der Kanzlei.
- 2026-11-20 · `ASSURANCE-PROFESSIONAL-REVIEW-001` · Die manuelle Übersicht
  zählte 85 aktive Regeln. Der Export enthielt 86. Der Regelindex zählt sie
  jetzt aus den Regeldateien insgesamt und je Fachbereich.

- 2026-10-14: `FK-EXC-20261014-002` dokumentiert die Umstellung der
  UI-Quelltexttests auf Render- und Verhaltenstests (B-08).

- 2026-10-14: `FK-EXC-20261014-001` dokumentiert die Kandidatensuche der
  Dokumentenseite über den Trigramm-Index (P-10).

- 2026-10-07: `FK-EXC-20261007-051` dokumentiert die verzögerte
  Konfigurationsprüfung des Storage-Pakets und die typisierte Worker-ENV.

- 2026-10-07: `FK-EXC-20261007-050` dokumentiert die Verlagerung
  katalog-gepinnter UI-Dateien nach `components/`.

- 2026-10-07: `FK-EXC-20261007-049` dokumentiert pfadrelative
  Weiterleitungen der Anmelde- und Abmelderouten.

- 2026-10-07: `FK-EXC-20261007-048` dokumentiert die PowerShell-Tests im CI.

- 2026-10-07: `FK-EXC-20261007-047` dokumentiert die CI-Caches für Turbo,
  Turbopack und Playwright.

- 2026-10-07: `FK-EXC-20261007-046` dokumentiert die Build- und
  Typprüfungs-Pipeline ohne Schein-Builds.

- 2026-10-07: `FK-EXC-20261007-045` dokumentiert die CI-Einbindung der neuen
  PostgreSQL-Suiten.

- 2026-10-07: `FK-EXC-20261007-044` dokumentiert die Glob-Ausführung der
  PostgreSQL-Suiten im db-CI-Job.

- 2026-10-07: `FK-EXC-20261007-043` dokumentiert die Kommentare des
  Fristenkerns zur App-Rolle.

- 2026-10-07: `FK-EXC-20261007-042` dokumentiert den Mail-Versand über die
  App-Rolle.

- 2026-10-07: `FK-EXC-20261007-041` dokumentiert die Begründung der
  verbleibenden Owner-Pfade im Worker.

- 2026-10-07: `FK-EXC-20261007-040` dokumentiert das Tagessiegel über die
  App-Rolle.

- 2026-10-07: `FK-EXC-20261007-039` dokumentiert den Ankerstatus über die
  App-Rolle.

- 2026-10-07: `FK-EXC-20261007-038` dokumentiert die Drill-Ergebnisse über
  die App-Rolle.

- 2026-10-07: `FK-EXC-20261007-037` dokumentiert Ergebnis und Warnungen der
  Kettenprüfung über die App-Rolle.

- 2026-10-07: `FK-EXC-20261007-036` dokumentiert die TSA-Auswahl über die
  App-Rolle.

- 2026-10-07: `FK-EXC-20261007-035` dokumentiert die Konfigurationsprüfung
  der Drill-Verbindung.

- 2026-10-07: `FK-EXC-20261007-034` dokumentiert den Recherche-Callback über
  die App-Rolle.

- 2026-10-07: `FK-EXC-20261007-033` dokumentiert die Bereinigung des
  Portal-Posteingangs über die App-Rolle.

- 2026-10-07: `FK-EXC-20261007-032` dokumentiert den Sanktionslistenabgleich
  über die App-Rolle.

- 2026-10-07: `FK-EXC-20261007-031` dokumentiert die Fristmaterialisierung
  über die App-Rolle.

- 2026-10-07: `FK-EXC-20261007-030` dokumentiert die GwG-Fristprüfung über
  die App-Rolle.

- 2026-10-07: `FK-EXC-20261007-029` dokumentiert die täglichen Erinnerungen
  über die App-Rolle.

- 2026-10-07: `FK-EXC-20261007-028` dokumentiert die automatische
  Workflow-Wiederaufnahme über die App-Rolle.

- 2026-10-07: `FK-EXC-20261007-027` dokumentiert den Vollmachtsablauf über
  die App-Rolle.

- 2026-10-07: `FK-EXC-20261007-026` dokumentiert die Prüfung überfälliger
  Rechnungen über die App-Rolle.

- 2026-10-07: `FK-EXC-20261007-025` dokumentiert die KI-Anreicherung von
  Risikoanalysen über die App-Rolle.

- 2026-10-07: `FK-EXC-20261007-024` dokumentiert die
  Erledigt-Benachrichtigung zu Erinnerungen über die App-Rolle.

- 2026-10-07: `FK-EXC-20261007-023` dokumentiert die Protokollierung bisher
  stillschweigend verworfener Fehler.

- 2026-10-07: `FK-EXC-20261007-022` dokumentiert den `lock_timeout` der
  App-Datenbankrolle.

- 2026-10-07: `FK-EXC-20261007-021` dokumentiert die Fehlerprotokollierung
  mit Request-ID in der Next-Instrumentierung.

- 2026-10-07: `FK-EXC-20261007-020` dokumentiert gemeinsame Bezeichnungen
  und den stufenbasierten Löschhinweis der Dokumentablage.

- 2026-10-07: `FK-EXC-20261007-019` dokumentiert die Einordnung von
  Upload-Fehlern nach Fehlerklasse statt nach Meldungstext.

- 2026-10-07: `FK-EXC-20261007-018` dokumentiert das Entfernen
  ungenutzter Einzel-Actions der Dokumentablage.

- 2026-10-07: `FK-EXC-20261007-017` dokumentiert die Seitenzählung bei
  fortsetzbaren Uploads und den nächtlichen Seitenzahl-Backfill.

- 2026-10-07: `FK-EXC-20261007-016` dokumentiert die mengenbasierte
  Sichtbarkeitsprüfung der Mandate in der Workflow-Abhängigkeitsübersicht.

- 2026-10-07: `FK-EXC-20261007-015` dokumentiert deutsche Feldmeldungen
  und Feldfehler in ELSTER-Kontoabfrage und Wiedervorlagen.

- 2026-10-07: `FK-EXC-20261007-014` dokumentiert die Umstellung
  undefinierter Stilklassen auf Design-Tokens in fachlichen Komponenten.

- 2026-10-07: `FK-EXC-20261007-013` dokumentiert Bearbeiten und Absagen
  von Terminen sowie „Erneut senden“ im Mandantenpost-Thread.

- 2026-10-07: `FK-EXC-20261007-012` dokumentiert „Erneut senden“ für
  fehlgeschlagene oder unklare Mandanten-Mails und die 30-Tage-Aufbewahrung
  ihres verschlüsselten Inhalts.

- 2026-10-07: `FK-EXC-20261007-011` dokumentiert die Aktualitätsprüfung
  der Mail-Outbox vor jedem Versand und den Endstatus SKIPPED.

- 2026-10-07: `FK-EXC-20261007-010` dokumentiert die präzise Meldung für
  nicht darstellbare Zeichen in ZUGFeRD-Rechnungen und Korrekturbelegen.

- 2026-10-07: `FK-EXC-20261007-009` dokumentiert die Schema-Spalte für
  den nachgeholten Widerruf von Portal-Sessions im GwG-Ablaufjob.

- 2026-10-07: `FK-EXC-20261007-008` dokumentiert den CHECK auf den
  Status eingehender E-Mail-Anhänge.

- 2026-10-07: `FK-EXC-20261007-007` dokumentiert die zusätzlichen
  CI-Prüfungen der kanonischen SQL-Quellen nach dem Upgrade-Pfad und der
  Ledger-Tests.

- 2026-10-07: `FK-EXC-20261007-006` dokumentiert die versionsgebundene
  Release-Age-Ausnahme für source-map-js 1.2.2 im Supply-Chain-Guard.

- 2026-10-07: `FK-EXC-20261007-005` dokumentiert die zeichengenaue Prüfung
  der Bestandskraft-Begründung im Bescheid-Statuswechsel.

- 2026-10-07: `FK-EXC-20261007-004` dokumentiert die vollständige Revision
  entwerteter Ausweissätze nach Personenänderungen.

- 2026-10-07: `FK-EXC-20261007-003` dokumentiert die Einstellungs-Actions
  auf dem gemeinsamen Action-Baustein. Audit-Kette und Rollback bleiben
  unverändert.

- 2026-10-07: `FK-EXC-20261007-002` dokumentiert Dokument- und
  Vollmachts-Actions auf dem gemeinsamen Action-Baustein.

- 2026-10-07: `FK-EXC-20261007-001` dokumentiert die übrigen GwG-Actions auf
  dem gemeinsamen Action-Baustein. Gates, Transaktionen und Meldungen bleiben
  unverändert.

- 2026-10-06: `FK-EXC-20261006-041` dokumentiert den shellcheck-Schritt im
  Qualitäts-Job der CI.

- 2026-10-06: `FK-EXC-20261006-040` dokumentiert die Härtung der
  Hardware-Anmeldung als eigenen Code statt Patch; der Umsetzungstext von
  ACCESS-TENANT-RLS-001 ist nachzuziehen.

- 2026-10-06: `FK-EXC-20261006-039` dokumentiert die Installation von
  ssh-keygen vor den Operator-CLI-Tests.

- 2026-10-06: `FK-EXC-20261006-038` dokumentiert die CI-DB-Suiten unter der
  Owner-Rolle und den Drill-Pfad auf PostgreSQL 18.

- 2026-10-06: `FK-EXC-20261006-037` dokumentiert die Owner-Rolle ohne
  Superuser-Rechte für App und Worker und die eigene Drill-Rolle.

- 2026-10-06: `FK-EXC-20261006-036` dokumentiert die einheitliche Prüfung der
  Bestandskraft-Begründung und die sitzungsunabhängige Erkennung verspäteter
  Einlegungen im Fristenkontrollbuch.

- 2026-10-06: `FK-EXC-20261006-035` dokumentiert den CI-Schritt für die
  kanonischen SQL-Quellen. Migrationen und Nachweise bleiben unverändert.

- 2026-10-06: `FK-EXC-20261006-034` dokumentiert das Einlesen der
  Formular-Actions über parseFormData mit unveränderten Eingaben und
  Meldungen.

- 2026-10-06: `FK-EXC-20261006-033` dokumentiert den Audit-Helfer, der
  Mandant und Akteur aus dem Gate-Kontext übernimmt. Ereignisse und
  Hash-Kette bleiben unverändert.

- 2026-10-06: `FK-EXC-20261006-032` dokumentiert die Portal- und
  Lohn-Actions auf dem gemeinsamen Action-Baustein.

- 2026-10-06: `FK-EXC-20261006-031` dokumentiert die übrigen Staff-Actions
  auf dem gemeinsamen Action-Baustein. Rechnungs- und Lohnlogik bleiben
  unverändert.

- 2026-10-06: `FK-EXC-20261006-030` dokumentiert die Mandanten-, Onboarding-
  und Anforderungs-Actions auf dem gemeinsamen Action-Baustein.

- 2026-10-06: `FK-EXC-20261006-029` dokumentiert die Admin- und
  Profil-Actions auf dem gemeinsamen Action-Baustein. Gates und Audit bleiben
  unverändert.

- 2026-10-06: `FK-EXC-20261006-028` dokumentiert den gemeinsamen
  Action-Baustein mit unveränderter Gate-Entscheidung (Pilot DSGVO-Anfragen).

- 2026-10-06: `FK-EXC-20261006-027` dokumentiert die Reducer des
  Quantenlos-Panels. Gates und Aktionsdaten bleiben unverändert.

- 2026-10-06: `FK-EXC-20261006-026` dokumentiert das View-Model der
  Bescheidliste. Fristen- und Statuslogik bleiben unverändert.

- 2026-10-06: `FK-EXC-20261006-025` dokumentiert eigene Loader je
  Cockpit-Block. Zugriff, Suchumfang und Wiedervorlagen bleiben unverändert.

- 2026-10-06: `FK-EXC-20261006-024` dokumentiert das Paket `@taxtronik/gwg`
  mit unverändert verschobenen GwG-Regeln und dessen Überwachung im Diff-Gate.

- 2026-10-06: `FK-EXC-20261006-023` dokumentiert die GwG-Services mit
  Transaktions-Signatur und das gemeinsame Prelude. Meldungen, Audit und
  Sperrreihenfolge bleiben unverändert.

- 2026-10-06: `FK-EXC-20261006-022` dokumentiert den CI-Schritt für die
  aufgeteilten n8n-Einstellungen. Release-Nachweise bleiben unverändert.

- 2026-10-06: `FK-EXC-20261006-021` dokumentiert eigene Server-Services für
  Anlage, Versand und Widerruf von Vollmachten. Prüfungen, Snapshot und Audit
  bleiben unverändert.

- 2026-10-06: `FK-EXC-20261006-020` dokumentiert die Umklassifizierung über
  einen gemeinsamen Dokument-Service. Sperren, Re-Store und Audit bleiben
  unverändert.

- 2026-10-06: `FK-EXC-20261006-019` dokumentiert die plattformunabhängige
  Zeilenenden-Normalisierung im Quelltext-Test des GwG-Einladungs-Lifecycles.
  Einladungslogik und Prüfaussagen bleiben unverändert.

- 2026-10-06: `FK-EXC-20261006-018` dokumentiert Bulk-Aktionen des
  Dokumenten-Explorers als eine Server Action je Auswahl. Zugriffsprüfung,
  Freigaberegeln und Audit je Dokument bleiben unverändert.

- 2026-10-06: `FK-EXC-20261006-017` dokumentiert binäre Uploads über Server
  Actions mit zentralen Grenzen je Upload-Art. Prüfungen und Aufbewahrung
  bleiben unverändert.

- 2026-10-06: `FK-EXC-20261006-016` dokumentiert journalisierte Speicherabsichten
  vor jedem direkten Upload. Prüfungen und Aufbewahrung bleiben unverändert;
  der Umsetzungstext von DOC-UPLOAD-JOURNAL-001 ist nachzuziehen.

- 2026-10-06: `FK-EXC-20261006-015` dokumentiert die ausdrückliche
  Registrierung der Mail-Integrationen und die typisierte SSRF-Grenze.
  Versand und Zeitstempelung bleiben unverändert.

- 2026-10-06: `FK-EXC-20261006-014` dokumentiert den Versand der
  Mandanten-Mails über eine Outbox mit Wiederholung und Zustellstatus.
  Inhalte und Empfänger bleiben unverändert.

- 2026-10-06: `FK-EXC-20261006-013` dokumentiert zentrale Bezeichnungen, eine
  gemeinsame Schutzstufen-Regel und die korrigierte GwG-Kennzeichnung der
  Dokument-Detailseite.

- 2026-10-06: `FK-EXC-20261006-012` dokumentiert die zentrale Einordnung von
  Action-Fehlern. Prüfungen, Berechtigungen und Audit-Ereignisse bleiben
  unverändert.

- 2026-10-06: `FK-EXC-20261006-011` dokumentiert verschobene UI-Module und
  die abgesicherten Schichtgrenzen der Web-App. Fachlogik bleibt
  unverändert.

- 2026-10-06: `FK-EXC-20261006-010` dokumentiert das in Quell-Adapter zerlegte
  Kontrollbuch mit seitenweiser Fristenseite. Fristberechnung und
  Kontrollpflichten bleiben unverändert.

- 2026-10-06: `FK-EXC-20261006-009` dokumentiert den entfernten veralteten
  Fristen-Rechenkern und den Feiertags-Cache. Fristergebnisse bleiben
  unverändert; der Regeltext zu TAX-NOTICE-APPEAL-001 ist nachzuziehen.

- 2026-10-06: `FK-EXC-20261006-008` dokumentiert entfernte ungenutzte
  Server-Actions und Komponenten. Erreichbare Abläufe und Audit-Ereignisse
  bleiben unverändert.

- 2026-10-06: `FK-EXC-20261006-007` dokumentiert die E2E-Suite gegen den
  Standalone-Produktionsserver ohne Testwiederholungen. Umfang und Nachweis
  der Suite bleiben unverändert.

- 2026-10-06: `FK-EXC-20261006-006` dokumentiert das gemeinsame Dokument-DTO,
  serverseitige Ordner- und Suchfilter und den gemeinsamen Löschdialog.
  Zugriffsprüfung und Audit bleiben unverändert.

- 2026-10-06: `FK-EXC-20261006-005` dokumentiert die gemeinsame
  Modul-Registry und die Modulprüfung je Seite. Fachabläufe und
  Zugriffsregeln bleiben unverändert.

- 2026-10-06: `FK-EXC-20261006-004` dokumentiert den gemeinsamen Dienst für
  Rechnungsentwürfe aller drei Pfade. Gültige Rechnungen bleiben unverändert;
  die Rückdatierungsgrenze bleibt Prüffrage.

- 2026-10-06: `FK-EXC-20261006-003` dokumentiert gemeinsame Prüfungen und
  Fehlerantworten der E-Rechnungs-Downloads. Archivierung gültiger
  Rechnungen bleibt unverändert.

- 2026-10-06: `FK-EXC-20261006-002` dokumentiert den einheitlich geprüften
  Lesepfad für gespeicherte Objekte. Zugriffsprüfungen und Inhalte
  konsistenter Daten bleiben unverändert.

- 2026-10-06: `FK-EXC-20261006-001` dokumentiert gemeinsame Implementierungen
  für Sitzungswiderruf, GwG-Löschfristen und Backup-Lauf in Web und Worker.
  Fristlogik und Review-Queue bleiben unverändert.

- 2026-10-05: `FK-EXC-20261005-044` dokumentiert die gemeinsame Regel für
  offene Portal-Formulare und die Startseite ohne Rückfrage-Anforderungen.
  Antwortrechte und Fristen bleiben unverändert.

- 2026-10-05: `FK-EXC-20261005-043` dokumentiert Renovate statt Dependabot
  und kommentierte Action-Pins in den Workflows. Pins und Nachweise bleiben
  unverändert.

- 2026-10-05: `FK-EXC-20261005-042` dokumentiert die parallelen CI-Jobs
  auf eigenen PostgreSQL-Ports und den zusammengelegten E2E-Job. Prüf- und
  Nachweisschritte bleiben erhalten.

- 2026-10-05: `FK-EXC-20261005-041` dokumentiert Node aus `.nvmrc` und
  Installationen mit geprüften Install-Skripten in allen Workflows.
  Release-Gates und Nachweise bleiben unverändert.

- 2026-10-05: `FK-EXC-20261005-040` dokumentiert die Altbestandstests
  für Migration 034 und 041 als SQL-Dateien in jedem CI-Lauf. Geprüfte
  Erwartungen bleiben unverändert.

- 2026-10-05: `FK-EXC-20261005-039` dokumentiert den zusammengelegten
  ESLint-Lauf mit Bulk-Suppressions. Release-Gates und Testnachweise bleiben
  unverändert.

- 2026-10-05: `FK-EXC-20261005-038` dokumentiert die CSS-Klasse der
  Portal-Kopfleiste. Zugriff und Tenant-Kontext bleiben unverändert.

- 2026-10-05: `FK-EXC-20261005-037` dokumentiert das gestreamte
  Mandanten-Cockpit in drei Transaktionen. Zugriffsprüfung und
  Wiedervorlagen-Abfrage bleiben unverändert.

- 2026-10-05: `FK-EXC-20261005-036` dokumentiert die per groupBy gezählte
  Monatsansicht der Steuertermine und ihren DB-Test im CI. Fristberechnung
  und Sichtbarkeit bleiben unverändert.

- 2026-10-05: `FK-EXC-20261005-035` dokumentiert gezählte Kennzahlen der
  Steuertermine und der Mandantenliste. Sichtbarkeitsregeln und
  Fristberechnung bleiben unverändert.

- 2026-10-05: `FK-EXC-20261005-034` dokumentiert bcryptjs als externes
  Serverpaket für den Passwort-Pool. Mail-Anhangsprüfung bleibt unverändert.

- 2026-10-05: `FK-EXC-20261005-033` dokumentiert die FIDO-Metadatenprüfung
  als Hintergrundjob mit gespeichertem Snapshot. Prüfkette und fail-closed
  Verhalten der Hardware-Anmeldung bleiben erhalten.

- 2026-10-05: `FK-EXC-20261005-032` dokumentiert die Ablage der
  PDF-Schriften außerhalb des öffentlichen Verzeichnisses. Schriften und
  erzeugte PDFs bleiben unverändert.

- 2026-10-05: `FK-EXC-20261005-031` dokumentiert die kontextgebundene
  Secret-Box (v3) mit Schlüsselbund und Re-Wrap. Postfachabruf, Versand und
  Audit-Kette bleiben fachlich unverändert.

- 2026-10-05: `FK-EXC-20261005-030` dokumentiert die beim Upload gezählte
  Seitenzahl von PDF-Ausweisquellen. Annahme- und Ablehnungsentscheidungen
  bleiben unverändert.

- 2026-10-05: `FK-EXC-20261005-029` dokumentiert die Textextraktion der
  Subsumtionsakte im begrenzten Worker-Thread. Anhangsregeln und
  Analyseablauf bleiben unverändert.

- 2026-10-05: `FK-EXC-20261005-028` dokumentiert den Update-Check als
  Hintergrundjob und die COUNT-Kacheln der Admin-Übersicht. Fristlogik und
  Review-Queues bleiben unverändert.

- 2026-10-05: `FK-EXC-20261005-027` dokumentiert die seitenweise
  Jahreswechsel-Übersicht und den gesammelten Rollout. Kampagnenlogik und
  Rollout-Grenze bleiben unverändert.

- 2026-10-05: `FK-EXC-20261005-026` dokumentiert die mandantenbezogene
  Materialisierung beim Speichern eines Zeitplans. Fristberechnung und
  Anforderungsentscheidungen bleiben unverändert.

- 2026-10-05: `FK-EXC-20261005-025` dokumentiert das Laden der
  Layout-Einstellungen in einer Transaktion und getrennt bemessene Pools.
  Einstellungen, Modulentscheidungen und Zugriffsregeln bleiben unverändert.

- 2026-10-05: `FK-EXC-20261005-024` dokumentiert, dass Aufträge für erledigte
  Wiedervorlagen nur Kennungen tragen und befristet gespeichert werden.
  Empfänger und Inhalt bleiben unverändert.

- 2026-10-05: `FK-EXC-20261005-023` dokumentiert das Entfernen doppelter
  Fehler-Handler und protokollierte Queue-Entfernungen. Joblogik und Ergebnisse
  bleiben unverändert.

- 2026-10-05: `FK-EXC-20261005-022` dokumentiert den gemeinsamen
  Benachrichtigungspfad des Workers mit Textbereinigung. Empfängerregeln und
  Inhalte bleiben unverändert.

- 2026-10-05: `FK-EXC-20261005-021` dokumentiert Archivierung und
  Orphan-Bereinigung mit Zeitbudget statt fester Mengen. Prüfungen und
  Aufbewahrungsregeln bleiben unverändert.

- 2026-10-05: `FK-EXC-20261005-020` dokumentiert den vorbereiteten
  EU-Aliasabgleich und Hinweise nur bei Treffern beziehungsweise als
  Sammelhinweis. Trefferlogik und Freigabesperren bleiben unverändert.

- 2026-10-05: `FK-EXC-20261005-019` dokumentiert die abschnittsweise tägliche
  Erinnerungsrunde mit gebündelter Zugriffsprüfung. Fälligkeiten, Empfänger
  und Inhalte bleiben unverändert.

- 2026-10-05: `FK-EXC-20261005-018` dokumentiert die gemeinsame Wahl der
  Zeitstempelstelle und das Nachstempeln ausstehender Archivsegmente.
  Segmentgrenzen, Kettenanker und Datei-Hash bleiben unveränderlich.

- 2026-10-05: `FK-EXC-20261005-017` dokumentiert das abschließende Verbuchen
  nicht weitergeleiteter n8n-Workflow-Übergaben. Workflow-Status und
  Ereignisinhalte bleiben unverändert.

- 2026-10-05: `FK-EXC-20261005-016` dokumentiert, dass Ablaufwarnungen nur an
  aktive, zugriffsberechtigte Zuständige und sonst an Admins und Partner gehen.
  Fristen und Inhalte bleiben unverändert.

- 2026-10-05: `FK-EXC-20261005-015` dokumentiert die absolute Obergrenze von
  24 Stunden ab Anmeldung für alle Sitzungserneuerungen. Widerrufs- und
  Mandatsprüfungen bleiben unverändert.

- 2026-10-05: `FK-EXC-20261005-014` dokumentiert die einmalige Passwortprüfung
  mit Einmal-Ticket für den zweiten Anmeldeschritt. Prüfungen, Limits und Audit
  bleiben unverändert.

- 2026-10-05: `FK-EXC-20261005-013` dokumentiert einheitliche Antworten und
  genau einen Passwortvergleich je Anmeldeversuch. Limits und Sperrlogik
  bleiben unverändert.

- 2026-10-05: `FK-EXC-20261005-012` dokumentiert die zentrale Session-Fabrik
  je Oberfläche und das Entfernen des ungenutzten Portal-Credentials-Logins.
  Widerrufs- und Mandatsprüfungen bleiben unverändert.

- 2026-10-05: `FK-EXC-20261005-011` dokumentiert die Zuordnung von
  Onboarding-Uploads über den Fremdschlüssel statt über das JSON-Array der
  Einladung. Zulässige Uploads und Verwerfen-Regeln bleiben unverändert.

- 2026-10-05: `FK-EXC-20261005-010` dokumentiert CHECK-Constraints für zwei
  bisher ungeprüfte Statusfelder. Schreibpfade und Statusübergänge bleiben
  unverändert.

- 2026-10-05: `FK-EXC-20261005-009` dokumentiert das Entfernen von 18
  redundanten Indizes. Unique-Constraints, Daten und Regeln bleiben
  unverändert.

- 2026-10-05: `FK-EXC-20261005-008` dokumentiert drei Fremdschlüssel-Indizes
  und die CI-Prüfung auf Fremdschlüssel ohne führenden Index. Regeln und
  Datenzugriffe bleiben unverändert.

- 2026-10-05: `FK-EXC-20261005-007` dokumentiert, dass alle RLS-Policies den
  Tenant-Kontext über `app.current_tenant_id()` lesen. Sichtbare Zeilen
  bleiben bei gesetztem Kontext identisch.

- 2026-10-05: `FK-EXC-20261005-006` dokumentiert zwei Leseindizes auf
  `audit_log`. Hash-Kette, Inhalte und Leserechte bleiben unverändert.

- 2026-10-05: `FK-EXC-20261005-005` dokumentiert die zweistufige globale Suche
  über Trigramm-Kandidaten und anschließendes Laden unter RLS. Sichtbarkeit
  und Zugriffsfilter bleiben unverändert.

- 2026-10-05: `FK-EXC-20261005-004` dokumentiert die Mandantensichtbarkeit als
  Relationsfilter statt NOT-IN-Listen. Sichtbare Zeilen und
  Zugriffsentscheidungen bleiben unverändert.

- 2026-10-05: `FK-EXC-20261005-003` dokumentiert, dass ein Worker-Job
  pausierte Workflows mit erreichtem Termin fortsetzt statt das Rendern der
  Workflow-Seite. Statusregeln und Pausenschutz bleiben unverändert.

- 2026-10-05: `FK-EXC-20261005-002` dokumentiert, dass KI-Aufträge der
  Subsumtion keinen Sachverhalt mehr in Redis tragen und befristet gespeichert
  werden. Vorschlagslogik und Archivstand bleiben unverändert.

- 2026-10-05: `FK-EXC-20261005-001` dokumentiert die protokollierte
  Fehlerbehandlung in Worker, Web und Mailversand. Prüfregeln, Fristen und
  Zustellklassifikation bleiben unverändert.

- 2026-10-04: `FK-EXC-20261004-018` dokumentiert SQL-basierte
  Zuordnungsvorschläge und die Mandantensuche je Anhang im Posteingang.
  Import und Ablage bleiben unverändert.

- 2026-10-04: `FK-EXC-20261004-017` dokumentiert die serverseitige
  Mandantensuche in allen Mandantenauswahlen statt gekappter oder
  vollständiger Bestandslisten. Sichtbarkeits- und Einschlussregeln bleiben
  unverändert.

- 2026-10-04: `FK-EXC-20261004-016` dokumentiert die gemeinsame
  serverseitige Mandantensuche, die die eigene Such-Action der
  Anfrageerfassung ersetzt. Sichtbarkeitsregel und Anfrageablauf bleiben
  unverändert.

- 2026-10-04: `FK-EXC-20261004-015` dokumentiert die Rückgabe von Fehlern an
  das Formular für die übrigen Server-Actions und die Auswertung bisher
  verworfener Prüfergebnisse. Prüfregeln, Berechtigungen und Audit bleiben
  unverändert.

- 2026-10-04: `FK-EXC-20261004-014` dokumentiert, dass die Kern-Formulare
  (Bescheide, Fristen, DSGVO, Mandantenanlage, Rechnungsstatus,
  Vollmachtswiderruf) Fehler an das Formular zurückgeben statt sie zu werfen.
  Prüfregeln, Berechtigungen und Audit bleiben unverändert.

- 2026-10-04: `FK-EXC-20261004-013` dokumentiert konto- und E-Mail-gebundene
  Login-Limits ohne Client-IP, den Verzicht auf die harte Kontosperre ohne
  vertrauenswürdige IP und die IP-Ermittlung vom rechten Ende von
  `X-Forwarded-For`. Token-, OTP- und Signaturgrenzen bleiben unverändert.

- 2026-10-04: `FK-EXC-20261004-012` dokumentiert, dass CI die GwG-
  Schutzinvarianten des Deploy-Gates jetzt gegen die echte, migrierte
  Datenbank prüft. Prüfinhalt und Deploy-Verhalten bleiben unverändert.

- 2026-10-04: `FK-EXC-20261004-011` dokumentiert, dass jede Mandanten-
  Detailseite die bestehende Zugriffsentscheidung selbst prüft statt nur im
  Layout. Entscheidungstabelle und Seiteninhalte bleiben unverändert.

- 2026-10-04: `FK-EXC-20261004-010` dokumentiert eingebettete Unicode-Schriften
  in neu erzeugten ZUGFeRD-PDFs und die genauere Breitenmessung des
  gemeinsamen PDF-Schrifthelfers. Archivierte Rechnungsfassungen, Beträge und
  XML bleiben unverändert.

- 2026-10-04: `FK-EXC-20261004-009` dokumentiert die Unicode-Schriften im
  PDF-Export der Subsumtionsanalyse. Bisher verstümmelte Zeichen erscheinen
  korrekt, nicht darstellbare sperren den Export; Inhalt und Zugriff bleiben
  unverändert.

- 2026-10-04: `FK-EXC-20261004-008` dokumentiert die gestreamte Erzeugung von
  Sammel-Download und DATEV-Belegexport. Auswahl, Auslieferbarkeitsprüfung,
  Abrufnachweis und Dateiinhalte bleiben unverändert.

- 2026-10-04: `FK-EXC-20261004-007` dokumentiert den gebündelten
  Abrufnachweis `document.download.bulk` für Sammel-Downloads und die
  einfache Protokollierung von Vorschauen beim Byte-Abruf. Umfang des
  Nachweises und Zugriffsentscheidungen bleiben unverändert; die neue
  Nachweisform ist fachlich noch zu bestätigen.

- 2026-10-04: `FK-EXC-20261004-006` dokumentiert, dass ZIP-Exporte ihren
  Abrufnachweis erst nach Größen-, Eintrags- und Slot-Prüfung schreiben.
  Abgelehnte Exporte erscheinen nicht mehr als Abruf; Audit-Inhalt und
  Zugriffsprüfung bleiben unverändert.

- 2026-10-04: `FK-EXC-20261004-005` dokumentiert die Zusammenführung von
  Kettendurchlauf und Siegelprüfung im EvidenceService. Prüfergebnisse,
  Bruchmeldungen und der Umfang der Recovery-Prüfung bleiben unverändert.

- 2026-10-04: `FK-EXC-20261004-004` dokumentiert die schwächere, für den
  Paar-Guard ausreichende Sperre FOR KEY SHARE. Die Paarinvariante und die
  Serialisierung mit Löschung und FOR UPDATE bleiben unverändert.

- 2026-10-04: `FK-EXC-20261004-003` dokumentiert, dass der DB-CI-Job den
  katalogisierten Nachweis `service-db.test.ts` jetzt tatsächlich ausführt.
  Regeln und Produktverhalten bleiben unverändert.

- 2026-10-04: `FK-EXC-20261004-002` dokumentiert das zusätzliche Logging
  bekannter Prisma-Fehler in `toActionError`. Rückgaben, UI-Meldungen und
  Zugriffsentscheidungen bleiben unverändert.

- 2026-10-04: `FK-EXC-20261004-001` dokumentiert die Umstellung der
  RLS-Lookup-Funktionen für Benachrichtigungen, Lohnakten und Mandatsartefakte
  auf indexfähige UUID-Vergleiche. Treffermengen, Policies und Grants bleiben
  unverändert; keine fachliche Freigabe wurde erteilt oder verändert.

- 2026-09-10: `FK-EXC-20260910-001` dokumentiert den reinen
  Vitest-Sicherheitswechsel im von `GWG-SCREENING-001` referenzierten
  Tax-Paketmanifest. Fachlogik, Regelinhalt und fachlicher Prüfstatus
  bleiben unverändert.

- 2026-09-07: Dritter gemeinsamer Qualitätsdurchlauf. `AUDIT-HASH-CHAIN-001`
  und `AUDIT-ARCHIVE-001` erhalten vollständige Bindung eigener JSON-Schlüssel
  einschließlich `__proto__`; historische Sonderfälle werden ausdrücklich
  dokumentiert und niemals umgeschrieben. `BWA-IMPORT-MAPPING-001`,
  `BWA-PROJECTION-001` und `BWA-TAX-ESTIMATE-001` korrigieren DATEV-Positionen,
  fehlende Werte, Vorsteuerbasis und die belegbare automatische Planvorbelegung.
  `POA-LIFECYCLE-001` und `ACCESS-NOTIFICATION-RECIPIENT-001` binden Ablauf,
  Nachweis und aktuelle Empfänger an dieselbe Transaktion.
  `DOC-UPLOAD-JOURNAL-001`, `DOC-VERSION-IMMUTABILITY-001` und
  `DOC-PORTAL-SHARING-001` sperren die Auslieferung nicht vollständig
  finalisierter Versionen. Die vorhandenen Zugriffsregeln
  `ACCESS-TENANT-RLS-001` und `ACCESS-CLIENT-MODE-001` bleiben bei der
  konkurrierenden Terminabsage und den DATEV-Transportkorrekturen erhalten.
  `FK-EXC-20260907-004` dokumentiert die technische Editorreparatur.
  Restore erhält zusätzlich eine obligatorische Prüfung effektiver Rollen,
  erreichbarer privilegierter Rollen, Audit-Schreibsperren und RLS vor jedem
  Erfolg (`ACCESS-TENANT-RLS-001`, `AUDIT-HASH-CHAIN-001`). Fehler verhindern
  die Dienstfreigabe; sie rollen den bereits angewendeten Restore nicht zurück.
  Keine fachliche Freigabe wurde erteilt oder verändert.

- `FK-EXC-20260830-012` — verhaltensneutrale Komponenten- und
  Helferextraktionen zum Integrationsabschluss; Fachprüfungen und
  Speicherreihenfolge bleiben unverändert.
- `FK-EXC-20260830-011` — kontrastgeprüfter Fokus-Token für die
  Gruppen-Fristenauswahl bei unveränderter Fachlogik.
- `FK-EXC-20260830-010` — einzeln speicherbare Optionen für Schriftgröße,
  Zeilenabstand, Kontrast und Bewegungsreduktion ohne fachliche Regelwirkung.
- `FK-EXC-20260830-009` — persönliche Anzeigepräferenzen an bestehenden
  Benutzerprofilen; Tenant-Isolation und fachliche Entscheidungen unverändert.
- `FK-EXC-20260830-008` — zugängliche Symbol-Links und korrekte Semantik für
  die angezeigte Rechnungsnummer bei unveränderten Dokument-, Rechnungs- und
  Vollmachtsregeln.
- `FK-EXC-20260830-007` — Tastatur- und Fokussemantik für Subsumtions-Toolbar
  und Exportpanel bei unveränderten Editor-, Export- und Archivregeln.
- `FK-EXC-20260830-006` — verknüpfte Formularlabels, zugängliche Symbol-Links
  und Kontrastfarben bei unveränderten Bescheid-, Anforderungs- und
  Fristenregeln.
- `FK-EXC-20260830-005` — zugängliche Namen, Formularbeziehungen und
  Statusankündigungen bei unveränderter Audit-, DSGVO- und
  Einwilligungslogik.
- `FK-EXC-20260830-004` — Labels, Live-Status und Kontrast im GwG-Onboarding
  und in der Risikomaske bei unveränderter Einreichungs-, Score- und
  Freigabelogik.
- `FK-EXC-20260830-003` — feste und optional schwebende Editorleiste sowie
  größere Subsumtions-Arbeitsfläche und kontrastreiche interne Notizen bei
  unveränderten Fach-, Archiv- und Kanalregeln.
- `FK-EXC-20260830-002` — größere, zusammenhängende Schreibfläche für neue
  Subsumtionen bei unveränderter Analyse-Action und Plaintext-Grundlage.
- `FK-EXC-20260830-001` — automatischer Abgleich parallel geänderter
  GwG-Personenangaben bei unveränderter CAS-Sperre, Persistenz- und
  Verifikationslogik.
- `FK-EXC-20260827-001` — zentrale Queue-Namen ersetzen identische Literale in
  Worker-Registrierungen; Jobverarbeitung und Fachentscheidungen bleiben
  unverändert.
- `FK-EXC-20260827-002` — gemeinsame Dokumentauslieferung und
  Tenant-Setting-Persistenz bei unveränderten Zugriffs-, Audit- und
  Einstellungsregeln.
- `FK-EXC-20260827-003` — zentrale App-Dialoge und einheitliche UI-Klassen bei
  unveränderten Server-Actions und Fachentscheidungen.
- `FK-EXC-20260827-004` — Entfernung des fachlich unverbundenen State-Builders
  einschließlich seiner drei Datenbanktabellen.
- `FK-EXC-20260827-005` — atomare Wiederherstellung der bereits dokumentierten
  ACL-, Nachweis-, Empfänger- und RLS-Guards für zwei exakt attestierte
  Pre-Release-Migrationsstände.
- `FK-EXC-20260826-001` — mandantengetrennte Verknüpfung von
  Wissensanhängen mit dem bestehenden Dokumentenspeicher; keine Änderung der
  Klassifikations-, Aufbewahrungs- oder Unveränderbarkeitsregeln.
- `FK-EXC-20260824-001` — mechanische Prettier-Formatierung und reine
  Helper-/Komponentenextraktion in bereits dokumentierten Frist-, Bescheid- und
  Benachrichtigungsabläufen; keine Regelwirkung.
- `FK-EXC-20260827-006` — Einbettung der GwG-Einladung in den neuen Seitenaufbau
  und gemeinsamer Bestätigungsdialog bei unveränderter Einladungslogik.

## 2026-09-07 — Wiedervorlagen als Tickets

Neue Produktregel `REMINDER-TICKET-001`: kanzleiweite Nummern, ausdrückliche
Erwähnungen mit Rückverweisen und getrenntes Archiv erledigter Aufgaben.
Die Erweiterung des aktiven Katalog-Scope von 80 auf 81 Regeln ist ausdrücklich
in `SCOPE.md` erfasst. Keine fachliche Freigabe wird behauptet oder geändert.

Nummern werden für sämtliche Erzeuger atomar in der Datenbank vergeben;
Bestands-UUIDs bleiben erhalten. Rechercheherkunft wird unabhängig vom
aktuellen Delegationszeiger gespeichert. Das Archiv verlangt Abschlusszeit
und abschließende Person, bleibt schreibgeschützt und bewahrt Verweise.
Wiederherstellung aus dem Ticketarchiv behält den Arbeitsabschluss.

Die Berechtigung eines Verweises wird bei Erzeugung und Anzeige geprüft;
Ketten und Anhänge verwenden ebenfalls aktuelle Mandanten- bzw. interne
Beteiligungsrechte. Ein gemeinsamer Row-Lock verhindert, dass die endgültige
Anhangzuordnung die Archivierung überholt. Die Restore-Sicherheitsabnahme
prüft die Owner-Rechte des Zählers und die nur ergänzbaren Referenzkanten.

Technische Nachweise stehen in der neuen Regel und unter
`docs/reviews/2026-09-07-wiedervorlagen-tickets.md`. Fachliche Ergebnisfreigaben,
Fristenkontrolle und getrennte Aufbewahrungs-/Löschverfahren bleiben eigene
Entscheidungen.
