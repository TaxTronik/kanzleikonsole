---
id: DSGVO-MANDATE-ANONYMIZATION-001
title: Personenbezogene Mandatsdaten nach manueller Fristenprüfung anonymisieren
domain: datenschutz
rule_type: professional_interpretation
jurisdiction: EU/DE
validity:
  valid_from: null
  valid_until: null
professional_owner_role: Berufsträger Datenschutz und Berufsrecht
professional_review:
  status: unreviewed
  reviewer: null
  reviewed_at: null
  reviewed_content_hash: null
implementation:
  status: partial
  summary: >-
    Für natürliche Personen erzeugt TaxTronik nach Mandatsende plus pauschal
    zehn Jahren ab Jahresende eine manuelle Review-Queue; Gesellschafts-PoA-
    Personendaten besitzen einen getrennten Redaktionspfad. Ein mit dem Schema
    abgeglichenes Register hält je Tabelle fest, was ersetzt, gelöscht oder mit
    Grund ausgenommen ist. Fallbezogene
    Fristen, Legal Holds und die Berufsträgerqualifikation der ausführenden
    Rolle werden nicht vollständig geprüft.
sources:
  - kind: official_law
    citation: Art. 5 Abs. 1 Buchst. e sowie Art. 17 Abs. 1 und 3 DSGVO
    url: https://eur-lex.europa.eu/eli/reg/2016/679/oj?locale=de
    checked_at: '2026-08-24'
    primary: true
  - kind: official_law
    citation: § 66 Abs. 1, 2 und 4 StBerG
    url: https://www.gesetze-im-internet.de/stberg/__66.html
    checked_at: '2026-11-20'
    primary: true
  - kind: product_documentation
    citation: DSGVO-Konzept, Mandanten-Anonymisierung nach Fristablauf
    path: docs/compliance/dsgvo-konzept.md
    checked_at: '2026-08-24'
    primary: false
code_refs:
  - packages/config/src/retention-calendar.ts
  - packages/db/prisma/migrations/20261120120100_berlin_mandate_redaction/migration.sql
  - packages/db/prisma/migrations/20261222113000_client_anonymization_free_text/migration.sql
  - packages/db/prisma/sql/functions/app.risk_retention_redaction_allowed(uuid,uuid).sql
  - packages/db/prisma/sql/functions/app.anonymize_client_form_revisions(uuid).sql
  - packages/db/prisma/sql/functions/app.guard_form_submission_revision().sql
  - packages/db/prisma/sql/functions/app.guard_risk_analysis_archive().sql
  - packages/db/prisma/sql/functions/app.guard_risk_marking_archive().sql
  - apps/web/src/server/dsgvo/client-retention.ts
  - apps/web/src/server/dsgvo/anonymize-client-data.ts
  - apps/web/src/server/dsgvo/anonymize-contact.ts
  - apps/web/src/server/dsgvo/client-data-register.ts
  - apps/web/src/app/staff/(protected)/admin/dsgvo-retention/actions.ts
  - apps/web/src/app/staff/(protected)/admin/dsgvo-retention/page.tsx
  - apps/web/src/app/staff/(protected)/admin/dsgvo-retention/anonymize-button.tsx
  - apps/web/src/app/staff/(protected)/admin/page.tsx
test_refs:
  - apps/web/src/server/dsgvo/__tests__/client-retention.test.ts
  - apps/web/src/server/dsgvo/__tests__/client-data-register-db.test.ts
  - apps/web/src/app/staff/(protected)/admin/dsgvo-retention/__tests__/anonymisierung-db.test.ts
  - apps/web/src/app/staff/(protected)/admin/dsgvo-retention/__tests__/nachlauf-button.test.tsx
  - apps/web/src/app/staff/(protected)/admin/__tests__/admin-status-cards.test.tsx
  - apps/web/src/app/staff/(protected)/admin/dsgvo-retention/__tests__/poa-signer-actions.test.ts
  - apps/web/src/app/staff/(protected)/admin/dsgvo-retention/__tests__/tax-data-actions.test.ts
  - apps/web/src/server/tax-master-data/__tests__/service.test.ts
  - packages/db/src/__tests__/poa-signing-integrity.test.ts
  - packages/db/src/__tests__/risk-archive-consistency.test.ts
  - packages/db/src/__tests__/mandantensperre.test.ts
feature_refs:
  - docs/compliance/dsgvo-konzept.md
related_rules:
  - DSGVO-OPERATIONAL-RETENTION-001
  - DOC-RETENTION-CLASS-001
  - TAX-MASTER-DATA-001
tags:
  - anonymisierung
  - mandatsende
  - handakte
---

# DSGVO-MANDATE-ANONYMIZATION-001 — Personenbezogene Mandatsdaten nach manueller Fristenprüfung anonymisieren

## Kurzfassung

TaxTronik stellt personenbezogene Mandatsdaten nicht automatisch frei zur
Anonymisierung. Für natürliche Personen erscheint nach dem dokumentierten
Mandatsende und einem pauschalen Zehnjahresfenster ab Jahresende ein
Prüfvorschlag; die Ausführung bleibt ein manueller Admin-/Partner-Schritt.
Dieser Vorschlag ersetzt weder die aktenbezogene Prüfung des § 66 StBerG noch
weitere Aufbewahrungs-, Herausgabe-, Anspruchs- oder Beweisgründe.

## Wann gilt die Regel?

Der Hauptpfad gilt für Mandanten der Art `NATPERS` mit dokumentiertem
Mandatsende, die noch nicht anonymisiert sind. Für juristische Personen und
Personengesellschaften wird nicht die Gesellschaft anonymisiert; dort kann
nach demselben Zeitfenster ein getrennter Pfad noch vorhandene personenbezogene
Vollmachtsangaben redigieren. GoBD-, Steuer- und GwG-Objekte folgen ihren
eigenen Aufbewahrungs- und Vernichtungsregeln.

## Benötigte Angaben

- Mandantenart und tatsächliches Mandatsende
- vollständige Akten- und Dokumentenklassifikation
- offene Herausgabeverlangen, Verfahren, Ansprüche und Beweiszwecke
- Stand sämtlicher Steuer-, Handels- und GwG-Fristen
- bereits vernichtete GwG-Belege und -Aufzeichnungen
- verantwortliche prüfende und ausführende Person

## Entscheidungslogik

| Wenn                                                                      | Dann                                                                                                 | Begründung                                                                  |
| ------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------- |
| Mandatsende fehlt                                                         | keinen Anonymisierungsvorschlag erzeugen                                                             | Fristanker fehlt                                                            |
| natürliche Person, Mandatsende-Jahr plus zehn Jahre noch nicht abgelaufen | nicht in Review-Queue aufnehmen                                                                      | pauschaler Produktschutzzeitraum                                            |
| natürliche Person nach Produktstichtag                                    | als manuell zu prüfenden Kandidaten anzeigen                                                         | noch keine Löschfreigabe                                                    |
| offene GwG-Objekte bestehen                                               | Anonymisierung blockieren                                                                            | eigener Vernichtungs- und Nachweispfad                                      |
| manuelle Bestätigung gelingt                                              | Stammdaten und definierte Nebentabellen anonymisieren, Sessions entziehen und Audit-Zähler schreiben | nachvollziehbare Produktaktion                                              |
| bereits anonymisiertes Mandat enthält noch Angaben der Feldliste          | als Nachlauf anzeigen und je Mandat bestätigen lassen                                                | Eingriff braucht handelnde Person und Auditnachweis                         |
| Datensatz ist fester Nachweis ohne festgelegte Löschfrist                 | unverändert lassen und als Ausnahme benennen                                                         | gesonderte Entscheidung über Nachweis und Vorgang                           |
| Gesellschaft nach Stichtag mit PoA-Personendaten                          | nur getrennte PoA-Signer-Redaktion anbieten                                                          | Gesellschaftsstammdaten sind nicht pauschal Personendaten der Kontaktperson |

## Ausnahmen und Grenzfälle

§ 66 Abs. 2 StBerG enthält für erhaltene Dokumente eigene Herausgabe- und
Aufbewahrungsregeln sowie Ausnahmen. Daneben können steuerliche Fristen länger
laufen. Der Produktstichtag verwendet pauschal zehn Jahre nach Ablauf des
Mandatsendejahres und kennt keine einzelne Handakte, keine erfolglose
Abholaufforderung, keinen allgemeinen Legal Hold und keine verlängerte
steuerliche Bedeutung. Ein Skelettdatensatz und unveränderbare Auditbezüge
bleiben bestehen.

## Beispiele

### Normalfall

Das Mandat einer natürlichen Person endet am 15. März 2026. TaxTronik nimmt
den Fall frühestens ab 1. Januar 2037 in die Prüfliste auf. Nach dokumentierter
Prüfung und bereits abgeschlossener GwG-Vernichtung kann eine berechtigte
Person die definierten Stammdaten anonymisieren.

### Grenzfall

Der Produktstichtag ist erreicht, aber ein Steuerverfahren ist noch offen oder
eine Handakte enthält anders zu behandelnde Dokumente. Die Queue zeigt nur
einen Kandidaten; die Anonymisierung muss bis zur fachlichen Klärung
unterbleiben.

## Umsetzung in TaxTronik

Der ältere Stammdatenpfad setzt den tatsächlichen Zeitpunkt des Mandatsendes.
Der Offboardingpfad übernimmt ein bestätigtes Kalenderdatum um 00:00 UTC,
das in Berlin denselben Tag bezeichnet. Beide stehen in derselben
`timestamptz`-Spalte. Der Konflikt betraf Zeitpunkte zwischen Berliner
und UTC-Jahreswechsel: Der bisherige Stichtag ließ die Anonymisierung ein
Jahr zu früh zu. Datenbankfilter und abschließende Einzelprüfung der
Aktion verwenden jetzt das Berliner Ankerjahr. Die technische Freigabe
bleibt 00:00 UTC am 1. Januar.

`client-retention.ts` berechnet den jahresende-basierten Stichtag und liefert
Kandidaten. `anonymize-client-data.ts` leert oder ersetzt fest definierte
personenbezogene Felder in Stammdaten, Kontakten, Vollmachten, Einwilligungen,
Formularen samt Namen, eingereichten Fassungen und Prüfnotizen, Terminen,
Wiedervorlagen samt Diskussion, Pendelordnern, Übergaben, Risikoanalysen samt
Titel, Rechercheaufträgen und Rechercheergebnissen, Workflows und nicht
abgeschlossenen Anforderungen. Datensätze bleiben dabei erhalten; gelöscht
werden Custom-Feld-Werte, Stammdatenanträge, Terminanfragen,
Onboarding-Einladungen und Versandzeilen der Workflows. Die Admin-Actions
sperren den Mandanten, revalidieren Fälligkeit und GwG-Vorbedingungen
und schreiben nur Zähler in den Auditnachweis. Portalsitzungen beendet die Datenbank in
derselben Transaktion (`ACCESS-TENANT-RLS-001`). Die
Anonymisierung eines einzelnen Kontakts löscht außerdem offene Aufträge für einen
Anmeldelink zu seiner Adresse; sonst löscht der Worker sie nach Minuten
(DSGVO-OPERATIONAL-RETENTION-001).

Offene Anforderungen erreicht die Löschklasse des Workers nie
(DSGVO-OPERATIONAL-RETENTION-001 löscht nur abgeschlossene); sie werden deshalb
hier ersetzt. Abgeschlossene Anforderungen folgen ihrer eigenen Frist.
Anforderungen zu einer Bekanntgabe oder Jahreskampagne bleiben Teil des festen
Nachweises.

`client-data-register.ts` führt jede Tabelle mit Mandanten- oder Kontaktbezug
als ersetzt, gelöscht oder mit Grund ausgenommen. Der Registertest leitet die
Tabellen aus dem Datenbankschema ab, auch über mehrere Fremdschlüssel hinweg. Er
scheitert an jeder neuen Tabelle ohne Entscheidung und an jeder neuen Text-,
Json- oder Adressspalte einer ersetzten oder wegen ihres Inhalts ausgenommenen
Tabelle. Ist eine Tabelle als Ganzes ausgenommen, etwa als fester Nachweis, gilt
ihr Grund auch für neue Spalten.
Tabellen ohne Fremdschlüssel zum Mandanten, in deren Freitext trotzdem Angaben
stehen können, führt `UNLINKED_CLIENT_DATA` von Hand.

Eingereichte Formularfassungen sind für die App-Rolle unveränderlich. Ersetzen
kann sie nur `app.anonymize_client_form_revisions`. Die Funktion prüft aktive
Admin-/Partner-Rolle, NATPERS, Anonymisierungsvermerk und Fristablauf selbst und
setzt ausschließlich `answers` auf `{"anonymized": true}`.

**Bestand:** Frühere Fassungen der Feldliste ließen unter anderem
Diskussionsbeiträge, Rechercheaufträge samt Ersetzungstabelle und
Formularfassungen stehen. Auch nach der Anonymisierung kann noch etwas
hinzukommen, etwa ein verspätetes Rechercheergebnis. Bereits anonymisierte
Mandate mit solchen Resten zeigt
die Prüfliste gesondert an; die Admin-Kachel zählt sie mit. Eine berechtigte
Person bestätigt den Nachlauf je Mandat. Er nutzt dieselben Regeln, ist
wiederholbar, lässt `anonymizedAt` unverändert und schreibt
`client.anonymize.followup` mit Zählern. Eine stille Migration findet nicht
statt, weil die Schutz-Ausnahmen eine handelnde Person verlangen.

Die schon bestehende Redaktion der Risikoanalysen und Markierungen verwendet
denselben Analyse-Row-Lock wie deren Archivierung. Bei archivierten Analysen
erlaubt der DB-Backstop nur das exakte Leeren von `sourceText`, `sourceDoc` und
`title` sowie von `matchedText`, `notiz`, `kontrolle` und `label`; der frei
vergebene Begriff einer Markierung der Kanzlei wird durch „Anonymisiert“ ersetzt.
Voraussetzung sind NATPERS-Anonymisierungsmarker, bisheriger
Jahresende-Stichtag und aktive Admin-/Partner-Rolle. Sonstige
Kernfelder, Katalogbegriffe, Archivpointer und geschützter Archivblob bleiben
unverändert. Archivblob und Engine-Rohergebnis enthalten den damaligen Stand; vor
Ablauf ihrer Speichersperre sind sie nicht löschbar, danach löscht sie kein
automatischer Lauf. Das ist weder eine neue Löschfreigabe
noch eine Erweiterung des Aufbewahrungsnachweises.
Die Sperrfolge ist Mandant vor Risikoanalyse vor Audit. Der Hauptpfad sperrt
die Analyse-Parents deshalb bereits vor dem ersten Kontakt-Audit und nicht
erst bei der späteren Nebentabellenredaktion. Der DB-Stichtag verwendet
das Berliner Mandatsendejahr und dieselbe UTC-Freigabe wie `isClientAnonymizationDue`.

Der NATPERS-Pfad leert außerdem USt-ID und die nur noch zur Migration vorhandene
`Client.steuernummer`. Er redigiert alle aktiven und archivierten
Steuerverbindungen (Nummer, Landeskennung, Finanzamtsname/-code und freie
Bezeichnung) und archiviert ihre leeren Beziehungsdatensätze. Diese IDs bleiben
für separat aufbewahrte ELSTER-Abfragen bestehen; deren Nummernsnapshot wird
hier nicht verändert. Steuerdatenvorschläge werden mit den übrigen
Stammdatenanträgen gelöscht. Der Steuerdaten-Service verweigert eine erneute
Befüllung bereits anonymisierter Mandanten.

Die Migration übernimmt keine Legacy-Steuernummer bereits anonymisierter
NATPERS und entfernt diese dort verbliebenen Legacy-Werte. Sie schreibt keine
historischen Audit- oder ELSTER-Nachweise um.

## Bekannte Abweichungen und Grenzen

Die Umsetzung ist teilweise. Der pauschale längste Produktansatz ist weder
eine vollständige Aktenklassifikation noch eine Legal-Hold-Engine. Nicht jede
personenbezogene Datenklasse wird in diesem Pfad verändert; Dokumente,
Rechnungen, Steuerobjekte, BWA, Zeiten und Auditdaten bleiben ihren eigenen
Regeln unterworfen; einen automatischen Löschlauf nach Ablauf ihrer Fristen gibt
es noch nicht. Das zuletzt erzeugte Auskunftspaket eines Kontakts bleibt ohne
festgelegte Löschfrist gespeichert. Mandantenpost, Bekanntgaben, Ausfüllhilfen, Lohnerfassung,
Übergabe- und Strukturnachweise, Sanktionslistenprüfungen,
Gebührenberechnungen und Vollmachtsdatenbank-Vorgänge sind feste Nachweise ohne
festgelegte Löschfrist; Name und Freitext können dort weiter stehen. Für
importierte E-Mails und die Eskalationsnotiz des Tagesabschlusses fehlt eine
Löschfrist ebenfalls. Audit-Einträge aus der Zeit vor der Anonymisierung können
Namen im Klartext enthalten und sind unveränderlich. Das technische Rollen-Gate `ADMIN/PARTNER` beweist keine
Berufsträgerqualifikation und kein Vier-Augen-Prinzip.
Zu einem bereits anonymisierten Mandat weist die Datenbank Dokumente, Rechnungen,
Anforderungen, Strukturversionen, Übergaben, abgelegte Mandatsunterlagen, Einträge zur
Vollmachtsdatenbank und Personenanker ab. Formulare, Einladungen und Verweise auf
Dokumente nimmt sie weiter an; solche Angaben findet erst der Nachlauf.

## Fachliche Prüffragen

- Welche Unterlagen fallen im konkreten Mandat unter § 66 StBerG und welche Ausnahmen greifen?
- Welche weiteren Fristen oder Legal Holds blockieren die Anonymisierung?
- Ist die Feldliste je Datenklasse vollständig und fachlich richtig abgegrenzt?
- Wann und wie werden die ausgenommenen Nachweise (Mandantenpost, Bekanntgaben, Lohnerfassung, Übergabe, Screening) gelöscht?
- Welche Löschfrist gilt für importierte E-Mails und Eskalationsnotizen des Tagesabschlusses?
- Welche qualifizierte Rolle und welches Kontrollprinzip müssen die Aktion freigeben?

## Technische Nachweise

Die Tests belegen Jahresende-Arithmetik, Mandantenart-Filter, Queue-Kandidaten,
Nebentabellen-Anonymisierung und den getrennten PoA-Signerpfad.
`anonymisierung-db.test.ts` trägt gegen PostgreSQL in jede als ersetzt oder
gelöscht geführte Spalte einen Namen ein und findet ihn nach der bestätigten
Aktion nicht mehr. Weitere Fälle belegen erhaltene Nachweisfelder, den Nachlauf
für den Bestand einschließlich eines Rests in nur einer Spalte, ein vertrauliches
Mandat, unveränderte Anforderungen mit eigener Frist, die Ablehnung der
Datenbankfunktion ohne Vermerk oder Rolle und die Einzelanonymisierung eines
Kontakts ohne Klardaten im Audit-Ereignis.
Eine zweite Verbindung legt währenddessen Formular, Einladung, Verweis oder
Strukturversion an: Was vorher steht, wird mitbehandelt; danach weist die Datenbank
Strukturversionen ab, die übrigen drei nimmt sie weiter an.
`client-data-register-db.test.ts` gleicht das Register mit dem Schema ab;
`risk-archive-consistency.test.ts` belegt die Grenzen der Schutz-Ausnahmen für
Titel und Markierungen. Sie belegen
weder die Vollständigkeit einer konkreten Akte noch das Ende aller gesetzlichen
oder vertraglichen Aufbewahrungsgründe.
