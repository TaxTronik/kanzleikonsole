---
id: GWG-RISK-REVIEW-001
title: Regelbasierten Risikoentwurf nur durch zugeordneten Berufsträger freigeben
domain: gwg
rule_type: product_rule
jurisdiction: DE
validity:
  valid_from: null
  valid_until: null
professional_owner_role: Berufsträger Geldwäscheprävention
professional_review:
  status: unreviewed
  reviewer: null
  reviewed_at: null
  reviewed_content_hash: null
implementation:
  status: implemented
  summary: >-
    TaxTronik berechnet aus sechs vollständig zu beantwortenden Faktoren einen
    reproduzierbaren Risikovorschlag, erzwingt bei PEP-Angabe die Stufe HIGH und
    trennt Vorbereitung, Einreichung und ausdrückliche Freigabe durch den dem
    Mandanten zugeordneten Berufsträger. Der Score ersetzt keine gesetzliche
    Risikoanalyse oder verstärkte Sorgfaltspflicht.
sources:
  - kind: product_documentation
    citation: GwG-Pflichten und technische Umsetzung in TaxTronik
    path: docs/compliance/gwg.md
    checked_at: '2026-08-24'
    primary: true
  - kind: official_law
    citation: § 10 Abs. 1 Nr. 3 bis 5 und Abs. 2 GwG
    url: https://www.gesetze-im-internet.de/gwg_2017/__10.html
    checked_at: '2026-08-24'
    primary: false
  - kind: official_law
    citation: § 15 GwG
    url: https://www.gesetze-im-internet.de/gwg_2017/__15.html
    checked_at: '2026-08-24'
    primary: false
  - kind: official_law
    citation: § 8 Abs. 1 Nr. 2 GwG
    url: https://www.gesetze-im-internet.de/gwg_2017/__8.html
    checked_at: '2026-08-24'
    primary: false
code_refs:
  - apps/web/src/app/staff/(protected)/clients/[id]/gwg/gwg-page-data.ts
  - apps/web/src/app/staff/(protected)/clients/[id]/gwg/gwg-page-assessment.tsx
  - apps/web/src/server/mandate-expansion/gwg-structure.ts
  - apps/web/src/server/gwg/screening-gate.ts
  - apps/web/src/app/staff/(protected)/clients/[id]/gwg/decision-forms.tsx
  - packages/db/prisma/migrations/20260831102000_staff_professional/migration.sql
  - packages/db/prisma/migrations/20261228130000_festschreibung_abweichungen/migration.sql
  - packages/db/prisma/migrations/20261228130200_gwg_pruefung_festschreibung/migration.sql
  - apps/web/src/server/gwg/risk-score.ts
  - apps/web/src/server/gwg/pep-representatives.ts
  - apps/web/src/app/staff/(protected)/clients/[id]/gwg/risk-assessment-form.tsx
  - apps/web/src/app/staff/(protected)/clients/[id]/gwg/conflict-notice.tsx
  - apps/web/src/app/staff/(protected)/clients/[id]/gwg/use-risk-answers.ts
  - apps/web/src/app/staff/(protected)/clients/[id]/gwg/record-draft.ts
  - apps/web/src/app/staff/(protected)/clients/[id]/gwg/use-page-state.ts
  - apps/web/src/server/gwg/verification.ts
  - apps/web/src/server/gwg/professional-review.ts
  - apps/web/src/server/gwg/review-snapshot.ts
  - apps/web/src/server/gwg/snapshot-normalize.ts
  - apps/web/src/app/staff/(protected)/clients/[id]/gwg/actions.ts
  - apps/web/src/server/gwg/check-cycle.ts
  - apps/web/src/server/gwg/check-decisions.ts
  - apps/web/src/server/gwg/shown-client-kind.ts
  - apps/web/src/server/gwg/editable-check.ts
  - packages/gwg/src/check-lifecycle.ts
test_refs:
  - apps/e2e/tests/33-zurueck.spec.ts
  - apps/web/src/app/staff/(protected)/clients/[id]/gwg/__tests__/page-render.test.tsx
  - apps/web/src/__tests__/verbindungsabbruch.test.tsx
  - apps/web/src/app/staff/(protected)/__tests__/eingaben-nach-ablehnung.test.tsx
  - apps/web/src/server/mandate-expansion/__tests__/service-db.test.ts
  - apps/web/src/server/gwg/__tests__/screening-gate.test.ts
  - apps/web/src/server/gwg/__tests__/risk-score.test.ts
  - apps/web/src/app/staff/(protected)/clients/[id]/gwg/__tests__/risk-assessment-form.test.tsx
  - apps/web/src/app/staff/(protected)/clients/[id]/gwg/__tests__/record-draft.test.ts
  - apps/web/src/app/staff/(protected)/clients/[id]/gwg/__tests__/rollenbereich-db.test.tsx
  - apps/web/src/app/staff/(protected)/clients/[id]/gwg/__tests__/zwei-bearbeiter-db.test.tsx
  - apps/web/src/app/staff/(protected)/clients/[id]/gwg/__tests__/mandantenart-db.test.tsx
  - apps/web/src/app/staff/(protected)/clients/[id]/gwg/__tests__/decision-forms.test.tsx
  - apps/web/src/app/staff/(protected)/clients/[id]/gwg/__tests__/form-parsing.test.ts
  - apps/web/src/server/gwg/__tests__/revisions.test.ts
  - apps/web/src/server/gwg/__tests__/verification.test.ts
  - apps/web/src/server/gwg/__tests__/professional-review.test.ts
  - apps/web/src/server/gwg/__tests__/lifecycle-lock-call-sites.test.ts
  - packages/db/src/__tests__/gwg-professional-lock.test.ts
  - apps/web/src/app/staff/(protected)/clients/[id]/gwg/__tests__/actions.test.ts
  - apps/web/src/server/gwg/__tests__/services-db.test.ts
  - packages/gwg/src/__tests__/check-lifecycle.test.ts
  - packages/db/src/__tests__/festschreibung-spalten.test.ts
  - packages/db/src/__tests__/festschreibung-regeln.test.ts
  - packages/db/src/__tests__/gwg-destruction.test.ts
feature_refs:
  - FEATURES.md
  - docs/compliance/gwg.md
related_rules:
  - MANDATE-STRUCTURE-001
  - GWG-SCREENING-001
  - GWG-ACTIVATION-GATE-001
  - GWG-BENEFICIAL-OWNERS-001
  - GWG-REVERIFICATION-VALIDITY-001
tags:
  - risiko
  - pep
  - berufstraeger
  - vier-augen-prinzip
---

# GWG-RISK-REVIEW-001 — Regelbasierten Risikoentwurf nur durch zugeordneten Berufsträger freigeben

## Kurzfassung

TaxTronik erzeugt aus sechs manuell beantworteten Risikofaktoren einen
reproduzierbaren Vorschlag für `LOW`, `MEDIUM` oder `HIGH`. Eine PEP-Angabe
erzwingt unabhängig vom Summenscore `HIGH`. Erst nach vollständiger
Identifizierungs- und Risikoprüfung kann der Entwurf eingereicht und durch den
dem Mandanten zugeordneten Berufsträger ausdrücklich freigegeben werden.

Faktoren, Gewichte, Schwellen und Wiederholungsintervalle sind Produktregeln,
keine gesetzlich festgelegten Punktwerte. Die Freigabe bestätigt einen
angezeigten Snapshot, ersetzt aber weder die kanzleiweite Risikoanalyse noch
verstärkte oder laufende Sorgfaltspflichten.

## Wann gilt die Regel?

Die Regel gilt für jeden GwG-Prüfsnapshot, der in TaxTronik vom Entwurf in die
Berufsträgerprüfung und anschließend gegebenenfalls auf `VERIFIED` wechseln
soll. Sie gilt nicht als automatische Einstufung eines Sachverhalts ohne
vollständige manuelle Eingaben.

Kanzleiweite Risiken nach §§ 4 und 5 GwG, interne Sicherungsmaßnahmen nach § 6
GwG, konkrete Transaktionsüberwachung und Verdachtsmeldungen sind nicht Teil
dieser Score- und Freigaberegel.

## Benötigte Angaben

- Antworten zu Jurisdiktion, Branche, PEP, Bargeldintensität,
  Eigentümertransparenz und Transaktions-/Geschäftsmodellkomplexität
- hinterlegte Produktgewichte und Schwellenwerte
- vollständiger Identitäts-, Vertretungs- und Berechtigten-Snapshot
- PEP-Angabe je wirtschaftlich Berechtigtem
- Mitarbeiter der Vorbereitung und Zeitpunkt der Einreichung
- zugeordneter aktiver Mitarbeiter mit ausdrücklich gepflegter Berufsträgerqualifikation
- Hash des vollständig angezeigten Review-Snapshots
- ausdrückliche Berufsträgerbestätigung

## Entscheidungslogik

| Wenn                                                                      | Dann                                                                        | Begründung                                    |
| ------------------------------------------------------------------------- | --------------------------------------------------------------------------- | --------------------------------------------- |
| Ein Risikofaktor fehlt oder enthält keinen zulässigen Wert                | Speichern beziehungsweise Einreichen ablehnen                               | Unvollständiger Risikovorschlag               |
| Alle Faktoren liegen vor                                                  | Score als Summe aus Antwortwert mal Gewicht berechnen                       | Reproduzierbare Produktlogik                  |
| Score ist kleiner als 10                                                  | Vorschlag `LOW`                                                             | Produktschwelle                               |
| Score ist mindestens 10 und kleiner als 25                                | Vorschlag `MEDIUM`                                                          | Produktschwelle                               |
| Score ist mindestens 25                                                   | Vorschlag `HIGH`                                                            | Produktschwelle                               |
| PEP-Faktor ist positiv                                                    | Unabhängig vom Score `HIGH` erzwingen                                       | PEP darf nicht als LOW/MEDIUM durchlaufen     |
| Berechtigten-Snapshot enthält PEP, Faktor oder Stufe passen aber nicht    | Einreichung und Freigabe blockieren                                         | Widerspruch im Snapshot                       |
| Vertretung ist als PEP angegeben, der PEP-Faktor steht auf 0              | Vor der Freigabe deutlich hinweisen; nicht sperren, Stufe unverändert       | Ungeprüfter Entwurf, siehe Prüffragen         |
| Neuer Prüfzyklus beginnt                                                  | Risikoformular leer anzeigen                                                | Eigenständige neue Bewertung                  |
| Gespeicherte Antworten wurden inzwischen von anderen geändert             | Ohne eigene Eingabe übernehmen, sonst Speichern sperren und Konflikt zeigen | Fremden Stand nicht überschreiben             |
| Vollständiger Entwurf wird eingereicht                                    | Status `IN_REVIEW`, Einreicher und Zeitpunkt speichern                      | Nachvollziehbare Übergabe                     |
| Nicht zugeordneter Mitarbeiter oder veralteter Snapshot versucht Freigabe | Freigabe blockieren                                                         | Zuständigkeit und Anzeige-CAS                 |
| Zugeordneter Berufsträger bestätigt den aktuellen vollständigen Snapshot  | `VERIFIED`, Prüfer, Zeitpunkt und Produktgültigkeit speichern               | Ausdrückliche menschliche Produktentscheidung |
| Freigegebene Prüfung soll geändert werden                                 | Nur das Ablaufen (`EXPIRED`) zulassen; sonst neuen Prüfzyklus beginnen      | Freigabe gilt für den bestätigten Stand       |

## Ausnahmen und Grenzfälle

- PEP, Familienmitglieder und bekanntermaßen nahestehende Personen müssen
  fachlich richtig eingeordnet werden; die Software prüft nur die übermittelten
  Angaben.
- Die Auswahl „Hochrisikoland“ beruht auf der Eingabe des Mitarbeiters. Es gibt
  keinen automatisch aktualisierten amtlichen Länderlistenabgleich.
- Ein hoher Score löst keine eigenen Workflows für Mittelherkunft,
  Führungsebenenzustimmung oder verstärkte kontinuierliche Überwachung aus.
- Der zugeordnete Berufsträger ist nicht zwingend das nach § 15 GwG erforderliche
  Mitglied der Führungsebene.
- Ein vollständiger Score kann fachlich unzutreffend sein, wenn Tatsachen oder
  Risikofaktoren fehlen.

## Beispiele

### Normalfall

Alle sechs Faktoren sind beantwortet und ergeben einen Score von 8. Der
Vorschlag lautet `LOW`. Nach vollständiger Identifizierung reicht ein
Mitarbeiter den Snapshot ein; der zugeordnete Berufsträger prüft ihn, bestätigt
den aktuellen Hash und gibt ihn frei.

### Grenzfall

Der gewichtete Score wäre 15 und damit `MEDIUM`; ein wirtschaftlich
Berechtigter ist jedoch als PEP erfasst. TaxTronik verlangt einen positiven
PEP-Faktor und erzwingt `HIGH`. Ob zusätzlich alle erforderlichen verstärkten
Sorgfaltspflichten erfüllt wurden, entscheidet und dokumentiert das Scoremodul
nicht.

## Umsetzung in TaxTronik

Der Datenlader der Staff-Einzelprüfung verwendet den gemeinsamen lesenden Berufsträger-Helper für die aktuelle aktive qualifizierte Mandantenzuordnung. Risikobewertung und Entscheidung sind eigene Darstellungsabschnitte; der Freigabehash wird weiterhin aus dem vollständigen unveränderten geladenen Snapshot erzeugt. Transaktionale Entscheidungslogik, Sperren und Auditierung bleiben unverändert.

Bei aktiviertem Zusatzmodul `sanctionsScreening` prüft der bestehende
Freigabepfad vor dem VERIFIED-Claim zusätzlich **GWG-SCREENING-001**: aktuelle
erfolgreich geprüfte Quelle, Nachweise für alle aktuellen Mandanten-/Vertreter-/
Berechtigtenziele, Bindung an den aktuellen Prüfsnapshot, geklärte
Sanktionskandidaten und abgeschlossene manuelle PEP-Recherchen. Ein PEP-Fund
erfordert die vorhandene HIGH-/PEP-Risikoeinstufung. Diese Ergänzung ändert keine
bestehende Freigabe und vergibt selbst keine Berufsträgerfreigabe. Das Modul
bleibt standardmäßig aus; sein Entwurf ist fachlich ungeprüft.

`risk-score.ts` enthält Faktoren, Standardgewichte, Schwellen und PEP-Override.
Die Staff-Action validiert jede Antwort und speichert Score, Stufe und
Aufschlüsselung. Jede inhaltliche Änderung setzt eine laufende Einreichung auf
`DRAFT` zurück. Nach einer Ablehnung oder ohne Antwort des Servers bleiben
gewählte Antworten, Ablehnungsgrund und die ausdrückliche Bestätigung stehen; die
Bestätigung gilt nur für den angezeigten Prüfstand und entfällt mit einem neuen. Die Seite
nennt das und bittet um erneute Prüfung; ein schon eingegebener Ablehnungsgrund bleibt auch
dann stehen. Letzteres ist eine Produktannahme, von der Kanzlei noch zu bestätigen.

Antworten und erwartete Revision des Risikoformulars gehören zusammen und gelten je
Prüfung. Erreicht ein fremder Stand die offene Seite, übernimmt das Formular ihn
nur, wenn noch nichts Eigenes gewählt ist. Andernfalls bleibt die eigene Auswahl
stehen, Speichern ist gesperrt, und „Gespeicherten Stand übernehmen“ löst den
Konflikt. Weist der Server das Speichern wegen eines fremden Stands ab, lädt die
Seite diesen nach. Ein Seitenstand, dessen Laden vor dem eigenen Speichern begann, ändert das
Formular nicht mehr (GWG-IDENTIFICATION-EVIDENCE-001). Die Erfolgsmeldung steht nur, solange der angezeigte Stand der
eigene gespeicherte ist. Nach dem Abschluss der Prüfung zeigt das Formular allein die
gespeicherte Bewertung. Auch die erste Bewertung, Einreichung und Entscheidung gelten nur für die
Mandantenart, mit der die Seite geladen ist. Setzt eine Änderung an Personen oder Rechtsträger die Bewertung zurück,
bleiben die gewählten Antworten wie bisher zur erneuten Prüfung stehen.

Nach „Zurück“ oder Neuladen zeigt jedes Formular der GwG-Prüfung den gespeicherten Stand;
ungespeicherte Eingaben sind dann verworfen. Bis zur Behebung vom 30.12.2026 setzte Chromium
frühere Kreuze und Auswahlen in die neu geladene Seite ein: Die Bestätigung der Freigabe stand
wieder an einem inzwischen geänderten Prüfstand, und „kein Registereintrag“ löschte beim
Speichern eine neu erfasste Registernummer.

Ist eine Vertretung als PEP angegeben und der PEP-Faktor verneint, nennt schon das
Risikoformular einer offenen Prüfung die Person, und vor der Entscheidung steht ein Hinweis. Score, Stufe
und Freigabegate ändern sich dadurch nicht. Ist der Mandant inzwischen eine natürliche Person,
nennt der Hinweis die Vertretungen des früheren Rechtsträgers nicht mehr; die Seite zeigt sie
auch sonst nicht. Bei wirtschaftlich Berechtigten
blockiert derselbe Widerspruch weiterhin, auch bei natürlichen Personen als Mandant. Trifft eine
von dort übernommene PEP-Angabe nicht auf den Mandanten zu, entfernt die Kanzlei die Person aus
der Prüfung (GWG-IDENTIFICATION-EVIDENCE-001).

Das einheitliche Entscheidungsgate prüft Risiko und Identifikation sowohl bei
der Einreichung als auch bei der finalen Entscheidung. Verifizieren darf nur
ein aktiver, als `isProfessional` qualifizierter und dem Mandanten als
`BERUFSTRAEGER` zugeordneter Mitarbeiter mit gültiger Staff-Rolle. Diese Angaben
werden bei Freigabe und Ablehnung frisch aus der Datenbank gelesen. Vorher gilt
die Sperrreihenfolge Mandanten-Lifecycle, Mitarbeiterzeile, Berufsträgerzuordnung,
Staff-Rollenzeilen. Die Zeilen werden mit `FOR SHARE` bis zum Transaktionsende
gehalten. Ein paralleler Qualifikationsentzug, eine Deaktivierung oder Löschung
der Zuordnung beziehungsweise letzten Rolle wird damit vor oder nach der
Entscheidung wirksam, nicht zwischen Berechtigungsprüfung und Commit.
Fehlt eine zu sperrende Zeile, wird die Entscheidung abgewiesen. Reine
UI-Leseprüfungen erwerben diese Sperren nicht. ADMIN/PARTNER oder eine veraltete
Session ersetzen keine der Voraussetzungen. Auch die
Empfängerauswahl bei Einreichung und neue Zuordnungen beachten die Qualifikation.
Ein Entzug sperrt neue Entscheidungen, ändert aber keine früheren Freigaben. Eine
einmal freigegebene Prüfung hält die Datenbank für jede Rolle fest: Risikoangaben,
Punktzahl, Stufe, Notizen, Einreichung, Prüfperson, Freigabezeitpunkt und Gültigkeit
bleiben stehen, nur der Status wechselt noch auf `EXPIRED`. Die Aufbewahrungsvernichtung
leert davon genau die Angaben aus GWG-RETENTION-DESTRUCTION-001. Status,
Übergabe, neuester Prüfzyklus, Snapshot-Hash und ausdrückliche Bestätigung werden
im selben Entscheidungspfad geprüft und auditiert.

## Bekannte Abweichungen und Grenzen

Bis zum 28. Dezember 2026 schützte die Datenbank nach der Freigabe nur Rechtsträger,
Vertretung und wirtschaftlich Berechtigte; Risikoangaben, Freigabevermerk, Gültigkeit und
Status ließen sich noch ändern (Befund SP-08). Abgelehnte und ohne Freigabe abgelaufene
Prüfungen hält sie weiterhin nicht fest. Fachlich bleiben wesentliche Grenzen:

- Die im Kommentar erwähnte Tenant-Konfiguration `gwg.risk_weights` wird vom
  aktuellen Action-Pfad nicht geladen; tatsächlich werden die im Quellcode
  hinterlegten Standardgewichte verwendet.
- Faktoren und Schwellen sind nicht berufsträgerlich freigegeben und nicht aus
  einer amtlichen Bewertungsmatrix abgeleitet.
- Die Kurzfassung sagt „Eine PEP-Angabe erzwingt … `HIGH`“. Technisch erzwingt das
  nur der PEP-Faktor, und nur die Angabe bei wirtschaftlich Berechtigten wird damit
  abgeglichen. Die PEP-Angabe einer Vertretung führt nur zu einem Hinweis.
- Verstärkte Sorgfaltspflichten, Mittelherkunft, Transaktionsüberwachung,
  Führungsebenenentscheidung und FIU-Meldung werden nicht abgearbeitet.
- Die allgemeine Risikoanalyse der Kanzlei und interne Sicherungsmaßnahmen sind
  ausdrücklich nicht implementiert.
- Die Qualifikation ist eine interne Kanzleifestlegung, kein amtlicher
  Zulassungsabgleich. Aus früheren ausdrücklichen Mandatszuordnungen migrierte
  Qualifikationen tragen sichtbar die Herkunft `legacy` bis zur manuellen Bestätigung.

## Fachliche Prüffragen

- Sind Faktoren, Antwortoptionen, Gewichte und Schwellen für die Kanzlei
  geeignet und dokumentiert genehmigt?
- Muss die PEP-Angabe einer Vertretung wie bei wirtschaftlich Berechtigten einen
  positiven PEP-Faktor und damit `HIGH` erzwingen, oder genügt der Hinweis vor der
  Freigabe?
- Wer erfüllt bei Hochrisikofällen die erforderliche Führungsebenenfunktion?
- Welche zusätzlichen Maßnahmen müssen vor einer HIGH-Freigabe nachgewiesen
  werden?
- Wie werden Länder-, PEP- und sonstige Risikoinformationen aktuell gehalten?
- Sollen Gewichte tatsächlich tenantbezogen konfigurierbar sein?
- Soll eine abgelehnte oder ohne Freigabe abgelaufene Prüfung ebenfalls unveränderlich
  werden?
- Darf das Speichern einer unveränderten Risikobewertung die laufende Einreichung
  bestehen lassen?

## Technische Nachweise

`page-render.test.tsx`: Der SSR-Nachweis prüft Freigabe mit frischer Berufsträgerzuordnung, fehlende Freigabe allein aufgrund ADMIN-Rolle sowie Gleichheit des gerenderten Freigabehashes mit dem vollständigen gespeicherten Snapshot.

Score- und Verifikationstests belegen Schwellen, PEP-Override, vollständige
Antworten, Widerspruchskontrollen und das einheitliche Entscheidungsgate. Die
Action-Tests prüfen Zuordnung, Übergabe, Snapshot-CAS, Statusrennen und Audit.
`risk-assessment-form.test.tsx` rendert Formular und Entscheidungsbereich neu für
einen neuen Prüfzyklus, eine fremde Änderung mit und ohne eigene Eingabe, den
Reset und die PEP-Angabe einer Vertretung. `zwei-bearbeiter-db.test.tsx` belegt gegen
PostgreSQL, dass eine zweite Bewertung die erste nicht überschreibt und ein Häkchen nicht für
einen geänderten Prüfstand gilt.
`33-zurueck.spec.ts` belegt im Browser, dass nach „Zurück“ weder ein altes Kreuz noch eine
alte Auswahl stehen bleibt; `page-render.test.tsx` prüft die Sperre an jedem Formular der Seite.
PostgreSQL-Tests prüfen konkurrierenden Merkmalsentzug und Zuordnungs-/Rollenlöschung
gegen die tatsächlich verwendeten Lesesperren, ohne fachliche Freigaben zu erzeugen.
Kein Test belegt die fachliche Eignung der Risikomatrix oder die Erfüllung
verstärkter Sorgfaltspflichten.

### Ergänzung: Speichern ohne Änderung

Personen-, Rollen- und Rechtsträger-Angaben nehmen Einreichung und Risikobewertung nur
bei einer inhaltlichen Änderung zurück. Unterschiedliche Zeilenumbrüche älterer Texte
und Leerraum in einem gespeicherten Vertreternamen gelten nicht als Änderung.
`rollenbereich-db.test.tsx` belegt das gegen PostgreSQL. `mandantenart-db.test.tsx` weist
Bewertung, Einreichung und Entscheidung von einer Seite mit der früheren Mandantenart ab.

Dasselbe gilt für die Risikobewertung und die Ausweisangaben: Gleiche Antworten
beziehungsweise gleiche Angaben lassen Einreichung und Prüfbestätigung bestehen und
erzeugen keinen Protokolleintrag. `services-db.test.ts` belegt beides gegen PostgreSQL.
Das ist eine Produktannahme; die fachliche Bestätigung steht aus.

### Ergänzung: neue Strukturübernahme verlangt erneute Einreichung

Die ausdrücklich bestätigte Übernahme einer unveränderlichen Strukturversion nach MANDATE-STRUCTURE-001 verwendet denselben GwG-Lifecycle-Lock und Mutationsclaim wie die bisherigen Fachformulare. Eine laufende Einreichung wird auf DRAFT zurückgesetzt und ihre Einreichungsdaten werden geleert. Nur die neueste offene Prüfung ist zugelassen; abgeschlossene Prüfungen werden nicht verändert. Die Übernahme ist eine dokumentierte Arbeitsgrundlage, keine fachliche Freigabe und keine automatische Ermittlung wirtschaftlich Berechtigter.

`festschreibung-spalten.test.ts` versucht im jeweiligen Zustand jede Spalte zu ändern und
vergleicht das Ergebnis mit der Liste der zulässigen Änderungen. Die Probe ergänzt jede
Tabelle um eine Spalte, die keine Schutzfunktion kennt; auch sie muss fest sein.
`festschreibung-regeln.test.ts` prüft den gemeinsamen Vergleich und jede Spalte, die eine
Triggerfunktion nennt, gegen die Tabelle.
