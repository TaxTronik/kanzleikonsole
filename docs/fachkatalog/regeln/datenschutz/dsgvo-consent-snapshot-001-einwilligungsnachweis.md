---
id: DSGVO-CONSENT-SNAPSHOT-001
title: Angezeigte Einwilligungs- und Hinweisfassung unverändert nachweisen
domain: datenschutz
rule_type: product_rule
jurisdiction: EU/DE
validity:
  valid_from: null
  valid_until: null
professional_owner_role: Berufsträger Datenschutz
professional_review:
  status: unreviewed
  reviewer: null
  reviewed_at: null
  reviewed_content_hash: null
implementation:
  status: implemented
  summary: >-
    Neue Erklärungen starten ohne Vorauswahl und speichern die
    angezeigte Hinweisfassung, kanonische Optionen sowie verknüpfte
    Dienstleister append-only. Die Kanzlei kann jede aktive Option für den
    Onboardingabschluss verlangen. Diese Vorgabe sperrt keine Widerrufe von
    Kommunikations- oder Marketingeinwilligungen;
    die Eignung der Rechtsgrundlage bleibt außerhalb der Produktregel.
sources:
  - kind: product_documentation
    citation: Benutzerhandbuch Administration, Datenschutz-Einwilligungen und Dienstleister
    path: docs/anwenderdoku/administration.md
    checked_at: '2026-09-14'
    primary: true
  - kind: official_law
    citation: Art. 5 Abs. 2, Art. 6, Art. 7 und Art. 28 DSGVO
    url: https://eur-lex.europa.eu/eli/reg/2016/679/oj?locale=de
    checked_at: '2026-09-14'
    primary: false
code_refs:
  - apps/web/src/server/privacy/consent.ts
  - apps/web/src/server/privacy/consent-catalog.ts
  - apps/web/src/server/privacy/consent-lock.ts
  - apps/web/src/server/privacy/service.ts
  - apps/web/src/server/privacy/notice.ts
  - packages/db/src/privacy-notice.ts
  - apps/web/src/components/consent-fields.tsx
  - apps/web/src/app/gwg-onboarding/wizard-steps.tsx
  - apps/web/src/app/staff/(protected)/admin/privacy/page.tsx
  - apps/web/src/app/staff/(protected)/admin/privacy/consent-options-editor.tsx
  - apps/web/src/app/staff/(protected)/admin/privacy/config-form.tsx
  - apps/web/src/app/staff/(protected)/admin/privacy/actions.ts
  - apps/web/src/app/staff/(protected)/clients/[id]/privacy/actions.ts
  - apps/web/src/app/staff/(protected)/clients/[id]/privacy/consent-editor.tsx
  - apps/web/src/app/staff/(protected)/clients/[id]/privacy/page.tsx
  - apps/web/src/app/portal/(protected)/settings/actions.ts
  - apps/web/src/server/gwg-onboarding/submission-transaction.ts
  - packages/db/prisma/migrations/20261230234900_kontakt_nur_eigene_angaben/migration.sql
  - packages/db/prisma/migrations/20261231610000_portal_widerruft_nur/migration.sql
  - packages/db/prisma/sql/functions/app.set_client_consent_time().sql
  - packages/db/prisma/migrations/20261231210200_gwg_gast_einladung/migration.sql
  - packages/db/prisma/migrations/20261231210400_gwg_gast_einreichung/migration.sql
  - packages/db/prisma/sql/functions/app.gwg_guest_privacy().sql
  - packages/db/prisma/sql/functions/app.gwg_guest_save_consent(public.gwg_onboarding_invite,jsonb).sql
test_refs:
  - apps/e2e/tests/33-zurueck.spec.ts
  - apps/web/src/server/privacy/__tests__/consent.test.ts
  - apps/web/src/server/privacy/__tests__/consent-catalog.test.ts
  - apps/web/src/server/privacy/__tests__/consent-display.test.ts
  - packages/db/src/__tests__/privacy-notice.test.ts
  - apps/web/src/server/privacy/__tests__/consent-policy-ui.test.ts
  - apps/web/src/app/gwg-onboarding/__tests__/bound-draft-submit.test.ts
  - apps/web/src/app/staff/(protected)/admin/privacy/__tests__/actions.test.ts
  - apps/web/src/app/staff/(protected)/admin/privacy/__tests__/consent-options-db.test.tsx
  - apps/web/src/app/staff/(protected)/clients/[id]/privacy/__tests__/actions.test.ts
  - apps/web/src/app/staff/(protected)/clients/[id]/privacy/__tests__/page.test.tsx
  - apps/web/src/app/staff/(protected)/clients/[id]/privacy/__tests__/consent-db.test.ts
  - apps/web/src/app/staff/(protected)/clients/[id]/privacy/__tests__/consent-editor.test.tsx
  - apps/web/src/app/portal/(protected)/settings/__tests__/actions.test.ts
  - apps/web/src/app/portal/(protected)/settings/__tests__/einstellungen-db.test.ts
  - packages/db/src/__tests__/angriff-portal-spalten.test.ts
  - packages/db/src/__tests__/angriff-portal-einwilligung.test.ts
  - packages/db/src/__tests__/gwg-gasteinreichung.test.ts
  - packages/db/src/__tests__/gwg-gastzugang.test.ts
  - apps/web/src/server/gwg-onboarding/__tests__/submission-transaction.test.ts
feature_refs:
  - docs/anwenderdoku/administration.md
related_rules:
  - DSGVO-OPERATIONAL-RETENTION-001
tags:
  - einwilligung
  - widerruf
  - snapshot
---

# DSGVO-CONSENT-SNAPSHOT-001 — Angezeigte Einwilligungs- und Hinweisfassung unverändert nachweisen

## Kurzfassung

Die Kanzlei legt für jede aktive Datenschutzoption fest, ob sie für den
Abschluss des öffentlichen Onboardings bestätigt werden muss. Neue Erklärungen
enthalten keine vorausgewählte Option. Gespeichert werden die tatsächlich
angezeigte Hinweisfassung, kanonische Optionsdaten und gegebenenfalls ein
Snapshot des zugeordneten Dienstleisters; spätere Katalogänderungen schreiben
historische Erklärungen nicht um.

Die Kenntnisnahme der Datenschutzhinweise ist im öffentlichen Onboarding
zwingend und wird getrennt von den auswählbaren Optionen angezeigt. Sie
bestätigt den Hinweis, erteilt aber keine allgemeine Kommunikationseinwilligung.
Hinweisfassung 4 erläutert die von der Kanzlei vorgegebenen Pflichtauswahlen.
„Zwingend“ bezeichnet eine Abschlussvoraussetzung, keine Rechtsgrundlage oder
Widerrufssperre. Geeignete sichere Kontaktwege bleiben mit dem Mandanten
abzustimmen.

## Wann gilt die Regel?

Die Regel gilt für Einwilligungs- und Hinweiserklärungen, die über die
interne Erfassung oder das öffentliche Onboarding in TaxTronik abgegeben
werden. Sie entscheidet nicht, ob Einwilligung im konkreten Prozess die
richtige Rechtsgrundlage ist, ob sie freiwillig erteilt werden kann oder ob ein
Auftragsverarbeitungsvertrag erforderlich und wirksam ist.

## Benötigte Angaben

- aktive, vollständig validierte Katalogrevision
- angezeigter Datenschutzhinweis samt Fassung und Inhalt
- angebotene Optionen mit Zweck, Bezeichnung und Abschlussvorgabe
- getrennte erforderliche Bestätigungen
- gegebenenfalls verknüpfter Dienstleister und angezeigte Vertragsmetadaten
- tatsächlich ausgewählte Optionen und erklärende Person

## Entscheidungslogik

| Wenn                                                       | Dann                                                                              | Begründung                                                                   |
| ---------------------------------------------------------- | --------------------------------------------------------------------------------- | ---------------------------------------------------------------------------- |
| neue Erklärung beginnt                                     | alle Optionen unselektiert setzen                                                 | keine Vorauswahl durch das Produkt                                           |
| Kanzlei markiert eine aktive Option als zwingend           | Bestätigung beim öffentlichen Abschluss serverseitig verlangen                    | Vorgabe gilt für Standardoptionen und eigene Optionen in jedem Bereich       |
| Pflichtauswahl fehlt im öffentlichen Onboarding            | Übermittlung abweisen                                                             | keine Umgehung durch manipulierte Browserdaten                               |
| Browser sendet Optionsdaten                                | anhand des aktiven Katalogs kanonisieren                                          | Clientwerte dürfen Bezeichnung oder Zweck nicht bestimmen                    |
| Katalog oder Dienstleister ist inkonsistent                | neue Erklärung fail-closed blockieren                                             | kein uneindeutiger Nachweis                                                  |
| Erklärung wird gespeichert                                 | Hinweis, Optionen und Dienstleister-Snapshot append-only binden                   | historischer Anzeige- und Auswahlstand                                       |
| Kommunikations- oder Marketingeinwilligung wird widerrufen | auch eine beim Onboarding zwingende Auswahl entfernen und neuen Nachweis erzeugen | Abschlussvorgabe ist keine Widerrufssperre                                   |
| eigene Pflichtbestätigung im Bereich OTHER liegt vor       | beim Widerruf anhand ihres historischen Snapshots erhalten                        | Bestätigung ist keine widerrufene Kommunikations- oder Marketingeinwilligung |
| Katalog ändert sich später                                 | alte Erklärung unverändert lassen                                                 | historische Nachvollziehbarkeit                                              |
| Stand wurde seit dem Öffnen des Formulars geändert         | Speichern abweisen und neu laden lassen                                           | ein Widerruf darf nicht durch alte Häkchen aufgehoben werden                 |
| Katalog wurde seit dem Öffnen der Verwaltung geändert      | Speichern des Katalogs abweisen und neu laden lassen                              | eine ältere Ansicht darf die neuere Fassung nicht ersetzen                   |
| Zeile für Dritte oder Spezialdienstleister ist ganz leer   | Zeile weglassen                                                                   | keine Erklärung abgegeben                                                    |

## Ausnahmen und Grenzfälle

Die bisherige Beschränkung konfigurierbarer Pflichtvorgaben auf eigene
OTHER-Bestätigungen entfällt. Die Kanzlei kann nun Standardoptionen und eigene
Optionen in allen drei Bereichen für den Onboardingabschluss verlangen. Das ist
eine Änderung der Produktregel, keine fachliche Freigabe einer konkreten
Pflichtauswahl. Frühere Erklärungen werden dadurch nicht nachträglich als
verpflichtend umgedeutet.

Ein eingefrorener Dienstleistername oder AVV-Zeitraum belegt nur die angezeigten Metadaten, nicht
Bestand, Wirksamkeit oder Erforderlichkeit des Vertrags. Eine erteilte Auswahl
beweist auch nicht die tatsächliche technische Deaktivierung aller
Verarbeitungen nach einem Widerruf.

Das Fehlen einer freiwilligen Kontaktfreigabe ist kein pauschales Verbot
notwendiger Mandatskommunikation. Umgekehrt erzeugt die Kenntnisnahme keine
pauschale Erlaubnis für alle Telefon- oder E-Mail-Kontakte. Die jeweils
einschlägige Rechtsgrundlage und gesetzliche Rechte bleiben maßgeblich.
Die getrennte Einstellung für E-Mail-Benachrichtigungen wird dadurch nicht
überschrieben. Dies löst den bisherigen Widerspruch zwischen dem als allgemeine
Kontakterlaubnis formulierten Auswahltext und den Datenschutzhinweisen auf;
historische Nachweise werden nicht umgedeutet.

## Beispiele

### Normalfall

Die Kanzlei markiert Telefon und E-Mail als zwingend und belässt Fax optional.
Ein Kontakt muss Telefon und E-Mail aktiv bestätigen, bevor er das öffentliche
Onboarding abschließen kann. TaxTronik speichert die Auswahl samt Hinweistext,
Katalogrevision und Dienstleister-Snapshot. Der Hinweistext hat einheitliche
Zeilenumbrüche; erneutes Speichern unveränderter Angaben ändert seinen Hash nicht.
Ein späterer Widerruf entfernt auch
diese Kommunikationsauswahl; die damalige Abschlussvorgabe sperrt ihn nicht.

### Grenzfall

Der gespeicherte Katalog verweist auf einen nicht mehr vorhandenen
Dienstleister. Das Produkt sperrt die neue Erfassung, bis ein Administrator
den Katalog kontrolliert repariert hat. Historische Snapshots bleiben lesbar.

## Umsetzung in TaxTronik

Das Symbol im Kopf der Datenschutz-Zentrale behält auch bei schmalen
Ansichten seine feste Größe. Die Textspalte darf umbrechen; diese technische
Layoutkorrektur ändert keine Option, Pflichtvorgabe oder gespeicherte Erklärung.

`consent-catalog.ts` validiert Revision, Optionen, Zwecke und
Dienstleisterbezüge. `consent.ts` erzeugt unselektierte Ausgangswerte,
kanonisiert Eingaben, persistiert append-only und bildet Widerrufe als neuen
Stand ab. `service.ts` lädt Hinweis- und Anbieterdaten. Eine Display-Revision
verhindert, dass eine zwischen Anzeige und Speicherung geänderte Konfiguration
still akzeptiert wird.

Vor der Kanonisierung prüft der Resolver sämtliche aktiven Dienstleisterbezüge,
auch bei nicht ausgewählten Optionen. Fehlt ein Anbieter, wird die neue
Erklärung im Portal und in der Kanzleierfassung abgewiesen. Der Sichtfilter
darf eine inkonsistente aktive Option insbesondere nicht ausblenden und damit
ihre Abschlussvorgabe umgehen. Inaktive Optionen bleiben aus der neuen
Erklärung ausgeschlossen. Tests prüfen diesen Fehlerfall für zwingende und
optionale eigene Optionen sowie eine zwingende Standardoption, einschließlich
einer zur sichtbaren Teilmenge passenden Displayrevision.

Die Kanzleierfassung sendet den Nachweis mit, dessen Auswahl sie anzeigt. Beim
Speichern sperrt `consent-lock.ts` die Einwilligungen des Mandanten bis zum Ende
der Transaktion und vergleicht den jüngsten Stand: Nach einem Widerruf oder einer
anderen Änderung weist die Aktion das Formular ab. Derselbe Lock gilt für
Widerruf, Mandantenportal und Onboarding. Welcher Stand der jüngste ist, bestimmt die
Datenbank: Sie setzt den Zeitpunkt jeder Erklärung beim Eintragen selbst. Eine vordatierte
Erklärung aus dem Portal überdauert deshalb keinen Widerruf, der nach ihr eingetragen wird.
Nach dem Widerruf zeigt der Editor die Auswahl des neuen Stands. Nach „Zurück“ oder Neuladen
zeigt die Kanzleierfassung den gespeicherten Stand; bis zur Behebung vom 30.12.2026 konnten
die Kreuze in Chromium von der Auswahl abweichen, die gespeichert wird. Fehlt in einer
angefangenen Zeile für Dritte oder
Spezialdienstleister eine Pflichtangabe, nennt die Meldung sie.

Die Verwaltung des Katalogs sendet die Revision mit, aus der ihre Eingaben stammen.
Hat inzwischen jemand anderes den Katalog gespeichert, weist die Aktion das Speichern
ab, auch wenn die Seite zwischendurch neu geladen wurde.

Ungeprüfter Entwurf (29. Dezember 2026): Im öffentlichen Onboarding liest der Portalprozess
Hinweisangaben, Katalog und Dienstleister nur noch über `app.gwg_guest_privacy`, also nur bei
offener Einladung und ohne andere Einstellungen der Kanzlei. Er rendert den Hinweis und löst die
Auswahl auf wie bisher. Die Datenbank speichert die Einwilligung in derselben Transaktion wie
die Einreichung und nur, wenn sich die Grundlage der Anzeige seither nicht geändert hat; sonst
nimmt sie die ganze Einreichung zurück. Den gespeicherten Wortlaut liefert der Portalprozess.

Die Oberfläche kennzeichnet die bereits serverseitig verlangte Kenntnisnahme
als „Zwingend“. Die Kanzlei kann diese Anforderung nicht abschalten.
`noticeAcknowledged: true` bleibt Voraussetzung der öffentlichen Übermittlung;
alle optionalen Auswahlen dürfen leer bleiben. `required` wird für jede aktive
Option ausgewertet; inaktive Optionen dürfen keine Pflichtvorgabe tragen.
`requiredSnapshot` friert die damalige Abschlussvorgabe ein. Beim Widerruf bleiben
nur als verpflichtend gespeicherte OTHER-Bestätigungen erhalten, während
Kommunikations- und Marketingauswahl unabhängig von der Abschlussvorgabe entfernt
wird. Der ergänzte Kommunikationstext
ist Bestandteil der versionierten und eingefrorenen Hinweisfassung, nicht nur
ein zusätzlicher Oberflächentext.

Im Mandantenportal widerruft `revokeOwnConsentAction`
(`portal/(protected)/settings/actions.ts`) im selben Self-Service-Kanal alle
widerrufbaren Auswahlen des jüngsten Einwilligungsstands des Mandanten. Sie
legt dafür einen neuen append-only Stand mit unveränderter Hinweisfassung,
Portalherkunft und `isRevocation` an und auditiert die Zahl der widerrufenen
Auswahlen; als verpflichtend gespeicherte OTHER-Bestätigungen bleiben
erhalten. Ohne widerrufbare Auswahl entsteht kein neuer Stand. Einen Stand,
den nicht der angemeldete Portal-Kontakt abgegeben hat, widerruft die Action
nicht, sondern verweist dafür an die Kanzlei. Die getrennte Einstellung für
E-Mail-Benachrichtigungen speichert `saveNotificationSettingAction` mit
eigenem Audit-Eintrag, ohne einen Einwilligungsstand zu ändern. Beides läuft mit der
Datenbankrolle des Portals (`ACCESS-TENANT-RLS-001`); die Datenbank nimmt eine Erklärung nur
im Namen des angemeldeten Kontakts an.

Ungeprüfter Entwurf (30. Dezember 2026): Dieselben Grenzen zieht jetzt die Datenbank
(`app.set_client_consent_time`). Von einem angemeldeten Kontakt nimmt sie nur den vollständigen
Widerruf des jüngsten Standes an, den er selbst abgegeben hat, mit dessen Hinweistext und Fassung.
Vorher konnte ein übernommener Portalprozess eine Erteilung mit erfundenem Hinweistext eintragen.
Erteilen lässt sich eine Einwilligung weiter in der Kanzlei und im Onboarding. Der leere Stand steht
dafür auch in der Funktion: Ein neuer Kommunikations- oder Marketingkanal braucht eine Migration.

## Bekannte Abweichungen und Grenzen

Keine bekannte technische Abweichung innerhalb des beschriebenen Snapshot-,
Vorauswahl- und Widerrufsscopes. Außerhalb liegen die fachliche Wahl der
Rechtsgrundlage, Freiwilligkeit im konkreten Verhältnis, Kopplungsfragen,
Nachweis der tatsächlichen Abschaltung, Vertragsprüfung nach Art. 28 DSGVO und
die Richtigkeit kanzleiseitiger Texte.

## Fachliche Prüffragen

- Welche Prozesse dürfen tatsächlich auf Einwilligung gestützt werden?
- Sind Zweck, Freiwilligkeit und Widerrufsinformation je Option ausreichend?
- Welche erforderlichen Bestätigungen sind keine Einwilligungen und wie sind sie zu benennen?
- Sind die von der Kanzlei vorgegebenen Pflichtauswahlen im konkreten Mandat zulässig?
- Wie wird die operative Umsetzung eines Widerrufs außerhalb des Snapshots nachgewiesen?

## Technische Nachweise

Die Tests belegen fehlende Vorauswahl, kanonische Serverwerte,
Katalogvalidierung, Dienstleister-Snapshots, Display-CAS, append-only
Persistenz und den Erhalt erforderlicher Bestätigungen beim Widerruf. Sie
belegen keine datenschutzrechtliche Eignung einer Option.

Regressionstests zur öffentlichen Übermittlung prüfen zusätzlich, dass eine
fehlende oder falsche Kenntnisnahme trotz ausgewählter Einwilligungen abgewiesen
wird und eine bestätigte Kenntnisnahme ohne weitere Auswahl zulässig bleibt,
sofern der Katalog keine weiteren Pflichtoptionen enthält. Katalog- und
Resolvertests prüfen Pflichtvorgaben in allen Bereichen, fehlende Legacy-Bools
trotz gefälschter Built-in-Snapshots sowie die Trennung zwischen Abschlussvorgabe
und Widerruf. Die Tests belegen keine rechtliche Zulässigkeit einer Pflichtvorgabe.

Die Kanzleiansicht bietet nach einem Teilwiderruf den Sammelwiderruf weiter an,
solange widerrufbare Auswahl besteht. Der Zähler umfasst Datenschutzoptionen
einschließlich erforderlicher Bestätigungen; er zählt nicht ausschließlich
Einwilligungen. SSR-Tests prüfen die Anzeige bei verbleibender Kommunikations-
und Marketingauswahl sowie bei ausschließlich erforderlicher OTHER-Bestätigung.

`consent-db.test.ts` belegt gegen PostgreSQL, dass ein vor dem Widerruf
geöffnetes Formular keine Einwilligung neu erteilt, dass Speichern und Widerruf
auf einen laufenden Schreibvorgang desselben Mandanten warten und dass leere
Zeilen das Speichern nicht verhindern.
`consent-editor.test.tsx` belegt die Auswahl nach dem Widerruf in der Oberfläche,
`33-zurueck.spec.ts` im Browser, dass sie nach „Zurück“ zeigt, was gespeichert wird.
`consent-options-db.test.tsx` belegt gegen PostgreSQL, dass eine ältere Ansicht der
Verwaltung einen neueren Katalog nicht überschreibt.

Die Action-Tests des Portals belegen den Widerruf ausschließlich freiwilliger
Auswahlen aus einem gemischten Stand samt auditierter Anzahl, keinen neuen
Stand bei ausschließlich verpflichtenden Bestätigungen und keinen Widerruf
eines Stands, den ein anderer Kontakt abgegeben hat. `einstellungen-db.test.ts`
führt den Widerruf mit der Portalrolle aus, auch für einen alten Stand mit
fehlenden Angaben. `angriff-portal-einwilligung.test.ts` versucht als
übernommener Portalprozess Erteilung, erfundenen Hinweistext, geänderte
Bestätigungen, Freitexte und den Widerruf eines fremden Standes.
