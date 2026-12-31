# Fachkatalog – dokumentierte Änderungen ohne Regelwirkung

Der Ordner `ausnahmen/` ist die bewusst sichtbare Ausnahme zum CI-Diff-Gate. Er
wird nur ergänzt, wenn sich ein überwachter Fachpfad ändert, **ohne** dass sich
die fachliche Aussage einer Regel ändert, etwa bei einer reinen Umbenennung oder
einem nachweislich verhaltensneutralen Refactoring.

Jede Ausnahme ist eine eigene, danach unveränderliche Datei
`ausnahmen/<ID>.yml`. Alle Felder sind Pflicht:

- `id` (gleich dem Dateinamen) und `date`,
- `paths`: geänderte Fachpfade,
- `rule_ids`: betroffene Regeln,
- `reason`: warum Entscheidung, Geltungsbereich, Ausnahmen und Ergebnis
  unverändert bleiben,
- `tests`: welche Tests die Verhaltensneutralität belegen,
- `reviewer`: prüfende Person.

Beispiel `ausnahmen/FK-EXC-20260823-001.yml`:

```yaml
id: FK-EXC-20260823-001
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

Die CI akzeptiert nur **neu hinzugefügte** Ausnahmen für die aktuelle Änderung,
prüft Fachpfade, Regel-IDs und vorhandene Testdateien und verhindert spätere
Änderungen oder Löschungen bestehender Ausnahmen.

Eine reine Teständerung braucht keine Ausnahme: Unter den geänderten Fachpfaden
sind nur Testdateien, und keine geänderte Datei steht in `code_refs` oder
`test_refs` einer Regel. Fixtures und Shell-Tests gehören nicht dazu, weil eine
Regel sie nicht als Nachweis nennen kann.

Eine neue oder geänderte Fachentscheidung gehört immer direkt in die
betroffenen Regeldateien und nicht in eine Ausnahme. Regeldateien werden
bei Ablösung mit Status `superseded` erhalten; das Diff-Gate verbietet ihre
Löschung.

Bis zum 28.12.2026 standen die Ausnahmen als Liste im YAML-Kopf dieser Datei. Das
Diff-Gate liest diesen Kopf weiterhin, damit es ältere Commits und Zweige
vergleichen kann. Einen verbliebenen Kopf, auch den eines anderen Zweigs,
überführt `node scripts/fachkatalog/cli.mjs split-exceptions [datei]` in den
Ordner. Die Kurztexte unter „Einträge“ sind Bestand; neue Ausnahmen stehen nur in
ihrer Datei.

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
