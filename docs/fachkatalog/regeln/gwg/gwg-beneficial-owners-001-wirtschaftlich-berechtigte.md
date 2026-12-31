---
id: GWG-BENEFICIAL-OWNERS-001
title: Wirtschaftlich Berechtigte ermitteln, erfassen und plausibilisieren
domain: gwg
rule_type: statute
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
  status: partial
  summary: >-
    TaxTronik verlangt bei Rechtsträgern mindestens einen wirtschaftlich
    Berechtigten, vollständige Personendaten, eine Beschreibung der Eigentums-
    und Kontrollstruktur und regelmäßig einen Transparenzregister-Nachweis.
    Die rechtliche Ermittlung, Schwellen-, Kontroll- und Auffanglogik sowie
    Stiftungs-, Trust- und Veranlassungsfälle werden nicht automatisch
    entschieden.
sources:
  - kind: official_law
    citation: § 3 GwG
    url: https://www.gesetze-im-internet.de/gwg_2017/__3.html
    checked_at: '2026-08-24'
    primary: true
  - kind: official_law
    citation: § 10 Abs. 1 Nr. 2 GwG
    url: https://www.gesetze-im-internet.de/gwg_2017/__10.html
    checked_at: '2026-08-24'
    primary: false
  - kind: official_law
    citation: § 11 Abs. 5 bis 7 GwG
    url: https://www.gesetze-im-internet.de/gwg_2017/__11.html
    checked_at: '2026-08-24'
    primary: false
  - kind: official_law
    citation: § 12 Abs. 3 und 4 GwG
    url: https://www.gesetze-im-internet.de/gwg_2017/__12.html
    checked_at: '2026-08-24'
    primary: false
  - kind: official_law
    citation: § 8 Abs. 1 GwG
    url: https://www.gesetze-im-internet.de/gwg_2017/__8.html
    checked_at: '2026-08-24'
    primary: false
code_refs:
  - apps/web/src/app/staff/(protected)/clients/[id]/gwg/gwg-page-model.ts
  - apps/web/src/app/staff/(protected)/clients/[id]/gwg/gwg-page-persons.tsx
  - apps/web/src/server/mandate-expansion/gwg-structure.ts
  - apps/web/src/components/mandate-expansion/gwg-structure-panel.tsx
  - apps/web/src/app/staff/(protected)/clients/[id]/gwg/discarded-input.ts
  - apps/web/src/app/staff/(protected)/clients/[id]/gwg/discarded-input-notice.tsx
  - apps/web/src/server/gwg/verification.ts
  - apps/web/src/server/gwg/identity-subject.ts
  - apps/web/src/server/gwg/revisions.ts
  - apps/web/src/server/gwg-onboarding/owner-submission.ts
  - apps/web/src/server/gwg-onboarding/ownership-share.ts
  - packages/db/prisma/migrations/20261222112000_gwg_confirmed_identity_parity/migration.sql
  - apps/web/src/server/gwg-onboarding/submission-validation.ts
  - apps/web/src/app/staff/(protected)/clients/[id]/gwg/owner-actions.ts
  - apps/web/src/app/staff/(protected)/clients/[id]/gwg/beneficial-owner-form.tsx
  - apps/web/src/app/staff/(protected)/clients/[id]/gwg/add-beneficial-owner-role-form.tsx
  - apps/web/src/app/staff/(protected)/clients/[id]/gwg/new-gwg-person-form.tsx
  - apps/web/src/app/staff/(protected)/clients/[id]/gwg/person-general-form.tsx
  - apps/web/src/app/staff/(protected)/clients/[id]/gwg/person-roles-panel.tsx
  - apps/web/src/app/staff/(protected)/clients/[id]/gwg/person-roles-state.ts
  - apps/web/src/app/staff/(protected)/clients/[id]/gwg/record-draft.ts
  - apps/web/src/app/staff/(protected)/clients/[id]/gwg/use-page-state.ts
  - apps/web/src/app/staff/(protected)/clients/[id]/gwg/person-cards.tsx
  - apps/web/src/app/staff/(protected)/clients/[id]/gwg/conflict-notice.tsx
  - apps/web/src/app/staff/(protected)/clients/[id]/gwg/legal-entity-details-form.tsx
  - apps/web/src/app/staff/(protected)/clients/[id]/gwg/page.tsx
  - packages/db/prisma/schema.prisma
  - packages/db/prisma/migrations/20260826010000_gwg_representative_general_person_data/migration.sql
  - apps/web/src/server/gwg/beneficial-owners.ts
  - apps/web/src/server/gwg/persons.ts
  - apps/web/src/server/gwg/legal-entity.ts
  - packages/db/prisma/migrations/20261228150000_gwg_waechter_verborgene_zeilen/migration.sql
  - packages/db/prisma/migrations/20261228150100_gwg_folgen_verborgene_zeilen/migration.sql
test_refs:
  - apps/web/src/app/staff/(protected)/clients/[id]/gwg/__tests__/page-render.test.tsx
  - apps/web/src/server/mandate-expansion/__tests__/service-db.test.ts
  - apps/web/src/server/gwg/__tests__/verification.test.ts
  - apps/web/src/server/gwg/__tests__/identity-subject.test.ts
  - apps/web/src/server/gwg-onboarding/__tests__/owner-submission.test.ts
  - apps/web/src/server/gwg-onboarding/__tests__/submission-validation.test.ts
  - apps/web/src/app/staff/(protected)/clients/[id]/gwg/__tests__/gwg-layout.test.ts
  - apps/web/src/server/gwg/__tests__/services-db.test.ts
  - apps/web/src/server/gwg-onboarding/__tests__/ownership-share.test.ts
  - apps/web/src/server/gwg/__tests__/freigabe-gleichstand-db.test.ts
  - apps/web/src/app/gwg-onboarding/__tests__/einladung-db.test.ts
  - apps/web/src/app/staff/(protected)/clients/[id]/gwg/__tests__/rollenbereich-db.test.tsx
  - apps/web/src/app/staff/(protected)/clients/[id]/gwg/__tests__/zwei-bearbeiter-db.test.tsx
  - apps/web/src/app/staff/(protected)/clients/[id]/gwg/__tests__/record-draft.test.ts
  - apps/web/src/app/staff/(protected)/clients/[id]/gwg/__tests__/mandantenart-db.test.tsx
  - apps/web/src/app/staff/(protected)/clients/[id]/gwg/__tests__/conflict-notice.test.tsx
  - apps/web/src/app/staff/(protected)/clients/[id]/gwg/__tests__/person-cards.test.ts
  - packages/db/src/__tests__/verborgene-zeilen.test.ts
feature_refs:
  - FEATURES.md
  - docs/compliance/gwg.md
related_rules:
  - MANDATE-STRUCTURE-001
  - GWG-IDENTIFICATION-EVIDENCE-001
  - GWG-REPRESENTATIVE-AUTHORITY-001
  - GWG-RISK-REVIEW-001
  - GWG-SELF-ONBOARDING-001
tags:
  - wirtschaftlich-berechtigter
  - eigentumsstruktur
  - transparenzregister
---

# GWG-BENEFICIAL-OWNERS-001 — Wirtschaftlich Berechtigte ermitteln, erfassen und plausibilisieren

## Kurzfassung

Bei Rechtsträgern muss geklärt werden, welche natürlichen Personen letztlich
Eigentum oder Kontrolle ausüben beziehungsweise auf wessen Veranlassung die
Geschäftsbeziehung begründet wird. TaxTronik erfasst diese Personen, ihre
Risikodaten sowie eine freie Beschreibung der Eigentums- und Kontrollstruktur
und verlangt vor der Freigabe mindestens einen Datensatz.

Das Produkt berechnet nicht, wer nach § 3 GwG wirtschaftlich Berechtigter ist.
Schwellenwerte, mittelbare Kontrolle, fiktiv wirtschaftlich Berechtigte und
besondere Rechtsgestaltungen müssen fachlich ermittelt und dokumentiert werden.

## Wann gilt die Regel?

Die Regel gilt, wenn der Vertragspartner keine natürliche Person ist oder
Anhaltspunkte dafür bestehen, dass eine natürliche Person für einen Dritten
handelt. Sie betrifft sowohl neue Geschäftsbeziehungen als auch spätere Zweifel
oder relevante Änderungen der Eigentums- und Kontrollstruktur.

Die strukturierte Produktprüfung ist auf juristische Personen und
Personengesellschaften zugeschnitten. Besondere Stiftungen, Trusts,
Treuhandgestaltungen und reine Veranlassungsfälle werden nur über Freitext und
allgemeine Personendatensätze abgebildet.

## Benötigte Angaben

- Vertragspartner und Rechtsform
- natürliche Personen mit Vor- und Nachname
- im Produkt zusätzlich Geburtsdatum, Geburtsort, Wohnsitz und
  Staatsangehörigkeit
- unmittelbare oder mittelbare Beteiligungs- beziehungsweise Kontrollgrundlage
- Anteil, soweit sinnvoll bezifferbar
- PEP-Angabe je erfasster Person
- nachvollziehbare Beschreibung der Eigentums- und Kontrollstruktur
- Dokumentation der Ermittlungsschritte und Schwierigkeiten
- Nachweis der Transparenzregister-Registrierung oder Registerauszug, soweit
  einschlägig
- gegebenenfalls Grundlage eines fiktiv wirtschaftlich Berechtigten

## Entscheidungslogik

| Wenn                                                                                                        | Dann                                                                       | Begründung                                            |
| ----------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------- | ----------------------------------------------------- |
| Rechtsträger ohne erfassten wirtschaftlich Berechtigten                                                     | Freigabe blockieren                                                        | Ermittlung ist im Snapshot nicht dokumentiert         |
| Pflichtdaten einer erfassten Person fehlen                                                                  | Freigabe blockieren                                                        | Produkt verlangt einen vollständigen Personensnapshot |
| Anteil ist nicht eindeutig als Prozentwert angegeben                                                        | Keinen Prozentwert speichern; Angabe im Wortlaut zeigen                    | Ermittlung durch die Kanzlei, keine Schätzung         |
| Eigentums-/Kontrollstruktur ist nicht beschrieben                                                           | Freigabe blockieren                                                        | Ermittlungsschritt muss nachvollziehbar sein          |
| Eingetragener Rechtsträger ohne Transparenzregister-Nachweis                                                | Freigabe blockieren                                                        | Produkt verlangt den unterstützten Registerabgleich   |
| Angaben stimmen mit Transparenzregister überein und es bestehen keine weiteren Zweifel oder höheren Risiken | Berufsträger kann Angemessenheit der Prüfung beurteilen                    | § 12 Abs. 3 GwG bleibt eine fachliche Prüfung         |
| Kein realer wirtschaftlich Berechtigter kann trotz umfassender Prüfung ermittelt werden                     | Auffangfall manuell bestimmen und Ermittlungsschwierigkeiten dokumentieren | § 3 Abs. 2 GwG; keine Automatik                       |
| Eigentums- oder Kontrollangaben ändern sich                                                                 | Neuer Prüfzyklus und erneute Bestätigung                                   | Frühere Ermittlung kann überholt sein                 |

## Ausnahmen und Grenzfälle

- Mehr als 25 Prozent Kapital- oder Stimmrechtsanteil ist nur ein Teil der
  gesetzlichen Ermittlung; vergleichbare und mittelbare Kontrolle bleibt
  gesondert zu prüfen.
- Fiktiv wirtschaftlich Berechtigte dürfen erst nach umfassenden Prüfungen und
  unter den gesetzlichen Voraussetzungen angesetzt werden. Das Produkt hat
  dafür kein eigenes Kennzeichen.
- Stiftungen und Trusts können mehrere gesetzlich definierte Personengruppen
  umfassen, die das flache Owner-Modell nicht vollständig unterscheidet.
- Ein Transparenzregisterauszug ersetzt nicht in jedem Fall die eigene
  Erhebung beim Vertragspartner und die risikoorientierte Plausibilisierung.
- Eine Person kann gleichzeitig wirtschaftlich Berechtigter und Vertreter sein;
  die Doppelrolle muss ausdrücklich verknüpft werden.

## Beispiele

### Normalfall

Eine natürliche Person hält unmittelbar 100 Prozent der GmbH-Anteile. Sie wird
mit vollständigen Personendaten erfasst, die Struktur wird beschrieben und der
Transparenzregisterauszug wird als sauberer GwG-Beleg hinterlegt. Der
Berufsträger plausibilisiert die Übereinstimmung manuell.

### Grenzfall

Mehrere Gesellschaften halten mittelbar Anteile; keine natürliche Person liegt
offensichtlich über einer numerischen Schwelle. TaxTronik darf nicht automatisch
einen Geschäftsführer als fiktiv wirtschaftlich Berechtigten bestimmen. Die
Kontrollstruktur und die umfassenden Ermittlungsschritte sind manuell zu prüfen
und zu dokumentieren.

## Umsetzung in TaxTronik

Die Staff-Einzelprüfung trennt die reine Personenprojektion von der Darstellung. Eine über den gespeicherten Fremdschlüssel verbundene Vertreter-/WB-Doppelrolle bleibt genau eine Person; Name, allgemeine Angaben, Rollen und Nachweise werden weiterhin aus denselben gespeicherten Quellen zugeordnet.

Wirtschaftlich Berechtigte sind eigene, an den jeweiligen Prüfsnapshot
gebundene Datensätze. Self-Onboarding und Staff-Oberfläche erfassen allgemeine
Personenangaben und PEP-Status getrennt von der rollenspezifischen
Beteiligungsangabe sowie den Nachweisen. Das zentrale Gate verlangt bei
Rechtsträgern mindestens eine wirtschaftlich berechtigte Person, vollständige
Kerndaten und eine Beschreibung der Eigentumsstruktur.

Gibt der Mandant den Anteil als Bruch, Betrag oder Umschreibung an, bleibt der
Prozentwert leer. Die Rollenansicht zeigt dann „nicht beziffert“ und den Wortlaut
als „Anteil laut Selbstauskunft“; die Kanzlei trägt den ermittelten Wert selbst
ein. Ein gespeicherter Prozentwert steht überall ungerundet mit Dezimalkomma.
Die Kurzangabe an der Person rundete ihn zuvor auf ganze Prozent, sodass 24,9
und 25,1 Prozent gleich aussahen.

Bei einem registrierten Rechtsträger muss vor der finalen Freigabe ein
verfügbarer `TRANSPARENZREGISTER_AUSZUG` vorliegen. Der Mandant muss ihn im
Self-Service nicht zwingend beschaffen; die Kanzlei kann ihn anschließend
hinterlegen. Alle inhaltlichen Schlussfolgerungen bleiben manuell.

In der Staff-Oberfläche heißt der gemeinsame Bereich „Personen“. „Neue Person
erfassen“ erhebt die allgemeinen Angaben unabhängig von den anschließend
ausgewählten Rollen. Anschließend erscheint jede Person in einem eigenen
Expandable; „Allgemeine Angaben“ zeigt und bearbeitet Name, Geburtsdaten,
Wohnsitz, Staatsangehörigkeit und PEP-Status an genau einer Stelle. Der
Unterbereich „Rolle(n)“ zeigt die Zuordnung zuerst nur lesend und öffnet über
„Bearbeiten“ ausschließlich rollenspezifische Daten. Bei der Rolle
„Wirtschaftlich berechtigt“ ist dies insbesondere der gespeicherte Anteil.
Eine bereits als gesetzlicher Vertreter erfasste Person kann deshalb ohne
erneute Eingabe ihrer allgemeinen Angaben zusätzlich als wirtschaftlich
berechtigt zugeordnet werden. Der wirtschaftlich Berechtigte und die
ausdrückliche Verknüpfung zur Vertreterperson entstehen atomar; die
Vertreterrolle bleibt erhalten. Bei einer Doppelrolle werden die technisch
weiterhin rollengebundenen Personensnapshots atomar synchronisiert. Das gilt
für Name, Geburtsdatum, Geburtsort, Wohnsitz, Staatsangehörigkeit und PEP-Status
sowohl beim Herstellen der Verknüpfung als auch bei späteren Korrekturen. Für
ältere, noch unvollständige Vertretersnapshots verwendet das Gate bei
ausdrücklich verknüpfter Doppelrolle die allgemeinen Owner-Angaben; ein auf der
Owner-ID gespeicherter Ausweis erscheint unter derselben sichtbaren Person.

Der geöffnete Rollenbereich übernimmt geänderte allgemeine Angaben; ein schon
eingegebener Anteil bleibt stehen. Wurde der Anteil inzwischen anderswo geändert,
zeigt der Bereich den fremden Anteil und der Server weist die offene Eingabe einmal ab;
erst erneutes Speichern ersetzt ihn. Eine abgewiesene Rollenwahl zählt dafür nicht. Haben andere die Berechtigung mit einem anderen Anteil
schon angelegt, sie entfernt oder die Rechtsträger-Angaben geändert, gilt deren Stand. Der Bereich
öffnet sich und nennt jede eigene, noch nicht gespeicherte Eingabe, die dabei entfallen ist,
bis jemand den Hinweis schließt oder im selben Bereich speichert. Nach jeder Abweisung wegen einer fremden Änderung,
auch einer entfernten Person oder Rolle, lädt die Seite den aktuellen Stand nach. Die
Begründung bleibt sichtbar. Verschwindet der Bereich mit dem neuen Stand oder ist er
zugeklappt, steht sie samt Namen der Person über der Seite, bis jemand sie schließt oder dasselbe
Formular erneut sendet.

Erhält oder verliert eine Person eine Rolle, bleiben ihre übrigen offenen Angaben
stehen. Speichern ohne Änderung nimmt weder die Einreichung noch die Risikobewertung
zurück. Eine abgeschlossene Prüfung zeigt nur gespeicherte Werte. Nach „Zurück“ oder Neuladen
gilt der gespeicherte Stand (GWG-RISK-REVIEW-001).

Allgemeine Angaben speichert der Server nur, wenn die Person genau die Rollen hat, die die
Seite zeigt. Kam eine Rolle hinzu oder fiel eine weg, weist er ab. Sind die Angaben beider
Rollen einer Person auseinandergelaufen, gleicht das nächste Speichern sie an.

Wechselt der Mandant zur natürlichen Person, übernimmt auch eine neue Prüfung die erfassten
wirtschaftlich Berechtigten. Rollen gibt es dann nicht mehr; die Seite führt sie als erfasste
Personen und bietet an, sie aus der Prüfung zu entfernen (GWG-IDENTIFICATION-EVIDENCE-001).

## Bekannte Abweichungen und Grenzen

- Schwellenwerte, mittelbare Beteiligungen und vergleichbare Kontrolle werden
  nicht berechnet oder plausibilisiert.
- Der fiktiv wirtschaftlich Berechtigte ist nicht als eigener Typ mit
  dokumentierten erfolglosen Ermittlungsschritten modelliert.
- Stiftungs-, Trust-, Treuhand- und Veranlassungsfälle besitzen keine
  vollständige strukturierte Entscheidungslogik.
- Es gibt keinen automatischen Abruf und keinen amtlichen Abgleich des
  Transparenzregisters.
- Das Produkt erzwingt bei `noRegisterEntry` keinen
  Transparenzregister-Nachweis; ob diese Erklärung im konkreten Fall auch die
  Transparenzregisterpflicht ausschließt, wird nicht geprüft.
- Etwaige Unstimmigkeitsmeldungen an das Transparenzregister sind kein
  Produktworkflow.

Der Implementierungsstatus ist deshalb **teilweise**.

## Fachliche Prüffragen

- Welche Rechtsträger und Rechtsgestaltungen müssen strukturiert unterschieden
  werden?
- Wie wird die mittelbare Kontrolle nachvollziehbar dokumentiert?
- Braucht der fiktiv wirtschaftlich Berechtigte ein eigenes Kennzeichen und
  Pflichtprotokoll der umfassenden Prüfung?
- Welche Registerabweichungen lösen welche organisatorischen Schritte aus?
- Sind die zusätzlich erzwungenen Personendaten in jedem Risikofall angemessen?

## Technische Nachweise

`page-render.test.tsx`: Der gerenderte Seitentest prüft die gemeinsame Doppelrolle mit Anteil und zugehörigem Owner-Ausweis sowie die Reihenfolge allgemeiner Angaben vor Rollenangaben.

Schema, Owner-Submission und Verifikationsgate belegen die gespeicherten
Personendaten, PEP-Angabe, Pflichtstruktur und den Registerbeleg. Action- und
Strukturtests prüfen zusätzlich die zentrale Bearbeitung allgemeiner Angaben,
deren vollständige atomare Synchronisation bei Doppelrollen und die auf den Anteil reduzierte
Rollenpflege. Das Verifikationsgate sowie Identity-Subject- und Strukturtests
belegen zusätzlich, dass ein
bestätigter Owner-Ausweis bei ausdrücklich verknüpfter Doppelrolle zugleich den
Vertreternachweis erfüllen kann und unter der gemeinsamen Person sichtbar
bleibt, während Namensgleichheit allein nicht genügt.
Weitere Tests prüfen fehlende Personendaten, ungültige Beteiligungsangaben,
Zeitplausibilität, fehlende Struktur- und Registerbelege.
`ownership-share.test.ts` belegt, dass „1/3“, „2 von 3“ und Euro-Beträge keinen
Prozentwert ergeben. `rollenbereich-db.test.tsx` belegt gegen PostgreSQL das Speichern
und Entfernen im Rollenbereich nach geänderten allgemeinen Angaben. Wird der Name einer
Vertretung geändert, bleiben offene Eingaben in den Rollenbereichen und in den
Rechtsträger-Angaben stehen und lassen sich speichern. Ersetzt ein fremder Stand offene
Angaben oder den Anteil einer Doppelrolle oder entfernt er deren Berechtigung, nennt der Bereich sie. Speichern zwei
Personen den Anteil, überschreibt die zweite den ersten nicht (`zwei-bearbeiter-db.test.tsx`),
auch nicht nach einer abgewiesenen Rollenwahl (`rollenbereich-db.test.tsx`).
Die Tests belegen nicht die rechtliche Ermittlung der wirtschaftlich Berechtigten.

### Ergänzung: gebundene Strukturversion als zusätzliche Arbeitsgrundlage

Das optionale Modul MANDATE-STRUCTURE-001 erlaubt eine ausdrückliche Bindung einer unveränderlichen allgemeinen Strukturversion an die neueste offene GwG-Prüfung. Die GwG-Seite zeigt deren vollständige Tabelle und Übernahmehistorie mit aktuellen Zugriffsprüfungen auf alle verbundenen Mandanten. Diese zusätzliche Arbeitsgrundlage erzeugt keine wirtschaftlich berechtigten Personen, mittelbaren Quoten oder rechtlichen Schlussfolgerungen und ersetzt keine bisherigen Pflichtangaben oder Registerbelege.
