---
id: TCMS-DIENST-001
title: Tax-CMS als Werkzeug – fachliche Entscheidungen trifft der Dienst, die kanzleikonsole zeigt an
domain: subsumtion-und-tcms
rule_type: product_rule
jurisdiction: DE
validity:
  valid_from: null
  valid_until: null
professional_owner_role: Berufsträger TCMS und Qualitätssicherung
professional_review:
  status: unreviewed
  reviewer: null
  reviewed_at: null
  reviewed_content_hash: null
implementation:
  status: partial
  summary: >-
    Rechte, Vier-Augen-Prinzip, §-153-Würdigung, Vertraulichkeit und
    Statusübergänge entscheidet der Tax-CMS-Dienst. Die Oberflächen der
    kanzleikonsole zeigen dessen Antworten an, bilden Fehler über feste Texte
    ab und rechnen nichts nach. Umgesetzt sind alle Bereiche: Portfolio,
    Arbeitskorb, Cockpit, Kontakte & Rollen, Programm und Dokumentation,
    Risiken, Kontrollen, Kalender, Prüfung, Länder, Durchführungen mit
    Nachweisen, Feststellungen, Ereignisse, Mandanten-Portal, Katalog und
    Audit; Mitteilungen stellt der Worker zu. Stand 28. Dezember 2026
    (ADR 0017, ungeprüfter Entwurf) – Der Dienst nennt seinen Vertragsstand;
    Verbindungsprüfung, doctor und tcms status sagen, welche Seite älter ist.
    Alle Versuche eines Aufrufs teilen sich eine Frist, eine Seite wartet
    insgesamt höchstens 50, eine Aktion 45 Sekunden. Stand 29. Dezember 2026
    (ungeprüfter Entwurf) – Der Dienst führt Token und Schlüssel je Aufrufer
    (Kanzlei, Portal). Weist er einen Zugang deshalb ab, zeigt die Konsole
    „derzeit nicht erreichbar“ und nennt Token und Schlüssel in der
    Verbindungsprüfung; als fehlendes Recht der Person gilt das nie. Der Betrieb
    legt für Kanzlei und Portal je einen eigenen Zugang an, erneuert sie getrennt
    und stellt die Listen einer bestehenden Anlage beim Wechsel der Images um.
sources:
  - kind: product_documentation
    citation: Leitfaden Tax-CMS-Oberflächen
    path: docs/development/tcms-oberflaechen.md
    checked_at: '2026-10-19'
    primary: true
  - kind: product_documentation
    citation: Anwenderdokumentation Tax-CMS
    path: docs/anwenderdoku/tax-cms.md
    checked_at: '2026-10-19'
    primary: false
  - kind: internal_policy
    citation: TCMS-Einordnung und Abgrenzung zu einer unabhängigen Prüfung
    path: docs/compliance/idw-ps980-tcms.md
    checked_at: '2026-10-19'
    primary: false
code_refs:
  - apps/web/src/app/portal/(protected)/tcms/aufgaben/[id]/page.tsx
  - apps/web/src/app/staff/(protected)/clients/[id]/tcms/beschreibung/actions.ts
  - apps/web/src/app/staff/(protected)/clients/[id]/tcms/durchfuehrungen/[did]/actions.ts
  - apps/web/src/app/staff/(protected)/clients/[id]/tcms/einrichtung/actions.ts
  - apps/web/src/app/staff/(protected)/clients/[id]/tcms/einrichtung/schritte.tsx
  - apps/web/src/app/staff/(protected)/clients/[id]/tcms/feststellungen/actions.ts
  - apps/web/src/components/tcms/risiken/detail.tsx
  - apps/web/src/server/tcms/zustand.ts
  - apps/web/src/server/actions/form-data.ts
  - apps/web/src/server/tcms/zeichen.ts
  - apps/web/src/server/tcms/audit.ts
  - apps/web/src/server/tcms/seite.ts
  - apps/web/src/server/tcms/portal-seite.ts
  - apps/web/src/server/tcms/seitenabruf.ts
  - apps/web/src/server/tcms/aktion.ts
  - apps/web/src/server/tcms/portal-aktion.ts
  - apps/web/src/components/tcms/durchfuehrung/editor.tsx
  - apps/web/src/components/tcms/formular.ts
  - apps/web/src/server/tcms/bereich-b/laender-formular.ts
  - apps/web/src/components/tcms/feststellung.tsx
  - apps/web/src/components/tcms/badges.tsx
  - apps/web/src/components/tcms/disclaimer.tsx
  - apps/web/src/app/staff/(protected)/clients/[id]/tcms/cockpit.tsx
  - apps/web/src/lib/navigation-registry.ts
  - apps/web/src/app/staff/(protected)/layout.tsx
  - apps/web/src/app/portal/(protected)/layout.tsx
  - apps/web/src/app/staff/(protected)/clients/[id]/page.tsx
  - apps/web/src/app/staff/(protected)/clients/[id]/tcms/durchfuehrungen/[did]/ansicht.tsx
  - apps/web/src/app/staff/(protected)/clients/[id]/tcms/durchfuehrungen/liste.tsx
  - apps/web/src/app/staff/(protected)/clients/[id]/tcms/durchfuehrungen/faellige.ts
  - apps/web/src/app/staff/(protected)/clients/[id]/tcms/feststellungen/liste.tsx
  - apps/web/src/app/staff/(protected)/clients/[id]/tcms/feststellungen/[fid]/ansicht.tsx
  - apps/web/src/components/tcms/feststellungen/formulare.tsx
  - apps/web/src/server/tcms/feststellungen/weiter.ts
  - apps/web/src/components/tcms/laender/ansicht.tsx
  - apps/web/src/app/staff/(protected)/tcms/arbeitskorb/ansicht.tsx
  - apps/web/src/app/staff/(protected)/clients/[id]/tcms/einrichtung/page.tsx
  - apps/web/src/app/staff/(protected)/clients/[id]/tcms/profil/page.tsx
  - apps/web/src/app/staff/(protected)/clients/[id]/tcms/beschreibung/page.tsx
  - apps/web/src/app/staff/(protected)/clients/[id]/tcms/beschreibung/teile.tsx
  - apps/web/src/app/staff/(protected)/clients/[id]/tcms/beschreibung/editor.tsx
  - apps/web/src/app/staff/(protected)/clients/[id]/tcms/kommunikation/page.tsx
  - apps/web/src/components/tcms/programm/beschreibung.tsx
  - apps/web/src/components/tcms/bereich-b/seite.ts
  - apps/web/src/components/tcms/bereich-b/laden.tsx
  - apps/web/src/app/staff/(protected)/clients/[id]/tcms/risiken/page.tsx
  - apps/web/src/app/staff/(protected)/clients/[id]/tcms/risiken/actions.ts
  - apps/web/src/app/staff/(protected)/clients/[id]/tcms/kontrollen/page.tsx
  - apps/web/src/app/staff/(protected)/clients/[id]/tcms/kontrollen/actions.ts
  - apps/web/src/app/staff/(protected)/clients/[id]/tcms/kalender/page.tsx
  - apps/web/src/app/staff/(protected)/clients/[id]/tcms/pruefung/page.tsx
  - apps/web/src/app/staff/(protected)/clients/[id]/tcms/laender/page.tsx
  - apps/web/src/app/staff/(protected)/clients/[id]/tcms/laender/actions.ts
  - apps/web/src/server/tcms/abruf/auslieferung.ts
  - packages/tcms-client/src/client.ts
  - packages/tcms-client/src/nachrichten.ts
  - apps/web/src/server/tcms/anbindung.ts
  - apps/web/src/server/tcms/dienst.ts
  - apps/web/src/server/tcms/route.ts
  - apps/web/src/server/tcms/portal-route.ts
  - apps/web/src/server/tcms/routenabruf.ts
  - apps/worker/src/module-gate.ts
  - apps/web/src/server/health/checks.ts
  - packages/http-utils/src/dienst-client/index.ts
  - packages/http-utils/src/dienst-client/fehler.ts
  - packages/http-utils/src/dienst-client/antwort.ts
  - packages/http-utils/src/dienst-client/ziel.ts
  - packages/http-utils/src/mandanten-schutzschalter.ts
  - apps/web/src/server/dienstanbindung/dienst.ts
  - apps/web/src/server/dienstanbindung/seite.ts
  - apps/web/src/server/dienstanbindung/aktion.ts
  - apps/web/src/server/dienstanbindung/route.ts
  - scripts/vendor/sync-kern.mjs
  - scripts/ops/tcms.sh
  - scripts/ops/dienst.sh
  - scripts/ops/compose.sh
  - scripts/ops/betrieb.mts
  - scripts/ops/doctor.sh
  - apps/web/src/app/staff/(protected)/clients/[id]/tcms/ereignisse/actions.ts
  - apps/web/src/app/staff/(protected)/clients/[id]/tcms/ereignisse/triage.tsx
  - apps/web/src/server/tcms/portal/anlagen.ts
  - apps/web/src/server/tcms/portal/aufgabe.ts
  - apps/web/src/app/portal/(protected)/tcms/aufgaben/[id]/actions.ts
  - apps/web/src/app/portal/(protected)/tcms/ereignis/actions.ts
  - apps/web/src/app/portal/(protected)/tcms/freigaben/actions.ts
  - apps/web/src/components/tcms/portal/freigabe-formulare.tsx
  - apps/web/src/app/staff/(protected)/tcms/audit/actions.ts
  - apps/web/src/server/tcms/gesehen.ts
  - apps/web/src/server/tcms/durchfuehrung/formular.ts
  - apps/web/src/components/tcms/durchfuehrung/formulare.tsx
  - apps/web/src/components/tcms/durchfuehrung/durchfuehrung-link.tsx
  - apps/web/src/components/tcms/durchfuehrung/karten.tsx
  - apps/web/src/components/tcms/ereignisse/folgen.tsx
  - apps/web/src/components/tcms/kontrollen/labels.ts
  - apps/web/src/components/tcms/kontrollen/liste.tsx
  - apps/web/src/components/tcms/kontrollen/detail.tsx
  - apps/web/src/app/staff/(protected)/clients/[id]/tcms/actions.ts
  - apps/web/src/app/staff/(protected)/clients/[id]/tcms/zeitraum-fortsetzen.tsx
  - apps/web/src/app/staff/(protected)/clients/[id]/tcms/profil/actions.ts
test_refs:
  - apps/web/src/server/tcms/__tests__/bereich-b-live.test.tsx
  - apps/web/src/server/tcms/__tests__/bereich-c-live.test.tsx
  - apps/web/src/server/tcms/__tests__/bereich-d-live.test.tsx
  - apps/web/src/server/tcms/__tests__/durchfuehrungsformulare-live.ts
  - packages/tcms-client/src/__tests__/vertrag.contract.test.ts
  - packages/tcms-client/src/__tests__/client.test.ts
  - packages/http-utils/src/__tests__/mandanten-schutzschalter.test.ts
  - packages/http-utils/src/__tests__/dienst-aktiv.test.ts
  - apps/web/src/__tests__/dienstrouten-einstieg.test.ts
  - apps/web/src/server/health/__tests__/checks.test.ts
  - scripts/tests/check-tcms-contract-vendor.test.mjs
  - scripts/tests/tcms-compose.test.mjs
  - apps/web/src/server/tcms/programm/__tests__/programm-live.test.tsx
  - apps/web/src/components/tcms/__tests__/formular.test.tsx
  - apps/web/src/server/tcms/__tests__/zustand.test.ts
  - apps/web/src/server/actions/__tests__/form-data.test.ts
  - apps/web/src/server/tcms/durchfuehrung/__tests__/formular.test.ts
  - apps/web/src/app/staff/(protected)/clients/[id]/tcms/__tests__/objektwechsel.test.tsx
  - apps/web/src/server/tcms/__tests__/seite.test.ts
  - apps/web/src/server/dienstanbindung/__tests__/portalseite-db.test.ts
  - apps/web/src/server/tcms/__tests__/aktion.test.ts
  - apps/web/src/app/staff/(protected)/clients/[id]/tcms/__tests__/seiten.test.tsx
  - apps/web/src/app/staff/(protected)/tcms/__tests__/portfolio.test.tsx
  - apps/web/src/app/portal/(protected)/tcms/__tests__/portal.test.tsx
  - apps/web/src/lib/__tests__/navigation-registry.test.ts
  - apps/web/src/app/__tests__/protected-layouts.test.tsx
  - apps/web/src/app/staff/(protected)/clients/[id]/__tests__/page-streaming.test.tsx
  - apps/web/src/app/staff/(protected)/clients/[id]/tcms/durchfuehrungen/__tests__/seiten.test.tsx
  - apps/web/src/app/staff/(protected)/clients/[id]/tcms/feststellungen/__tests__/seiten.test.tsx
  - apps/web/src/app/staff/(protected)/clients/[id]/tcms/feststellungen/__tests__/actions.test.ts
  - apps/web/src/server/tcms/feststellungen/__tests__/weiter.test.ts
  - apps/web/src/app/staff/(protected)/clients/[id]/tcms/beschreibung/__tests__/aktionen.test.ts
  - apps/web/src/app/staff/(protected)/tcms/arbeitskorb/__tests__/seite.test.tsx
  - apps/web/src/app/staff/(protected)/clients/[id]/tcms/einrichtung/__tests__/seite.test.tsx
  - apps/web/src/app/staff/(protected)/clients/[id]/tcms/profil/__tests__/seite.test.tsx
  - apps/web/src/app/staff/(protected)/clients/[id]/tcms/beschreibung/__tests__/seite.test.tsx
  - apps/web/src/app/staff/(protected)/clients/[id]/tcms/kommunikation/__tests__/seite.test.tsx
  - apps/web/src/app/staff/(protected)/tcms/katalog/__tests__/seite.test.tsx
  - apps/web/src/components/tcms/programm/__tests__/programm.test.tsx
  - apps/web/src/components/tcms/bereich-b/__tests__/hilfen.test.ts
  - apps/web/src/components/tcms/bereich-b/__tests__/aktion.test.tsx
  - apps/web/src/server/tcms/bereich-b/__tests__/formular.test.ts
  - apps/web/src/app/staff/(protected)/clients/[id]/tcms/risiken/__tests__/seite.test.tsx
  - apps/web/src/app/staff/(protected)/clients/[id]/tcms/risiken/__tests__/actions.test.ts
  - apps/web/src/components/tcms/risiken/__tests__/anzeige.test.tsx
  - apps/web/src/app/staff/(protected)/clients/[id]/tcms/kontrollen/__tests__/seite.test.tsx
  - apps/web/src/app/staff/(protected)/clients/[id]/tcms/kontrollen/__tests__/actions.test.ts
  - apps/web/src/components/tcms/kontrollen/__tests__/kontrollen.test.tsx
  - apps/web/src/app/staff/(protected)/clients/[id]/tcms/kalender/__tests__/seite.test.tsx
  - apps/web/src/app/staff/(protected)/clients/[id]/tcms/pruefung/__tests__/seite.test.tsx
  - apps/web/src/components/tcms/kalender/__tests__/zeitfenster.test.ts
  - apps/web/src/app/staff/(protected)/clients/[id]/tcms/laender/__tests__/seite.test.tsx
  - apps/web/src/app/staff/(protected)/clients/[id]/tcms/laender/__tests__/actions.test.ts
  - apps/web/src/components/tcms/laender/__tests__/laender.test.tsx
  - apps/web/src/server/tcms/bereich-b/__tests__/laender-formular.test.ts
  - apps/web/src/server/tcms/__tests__/abruf.test.ts
  - apps/web/src/app/staff/(protected)/clients/[id]/tcms/__tests__/ereignisse-seite.test.tsx
  - apps/web/src/app/staff/(protected)/clients/[id]/tcms/ereignisse/__tests__/triage-verwerfen.test.tsx
  - apps/web/src/server/tcms/__tests__/portal-anlagen.test.ts
  - apps/web/src/server/tcms/__tests__/bereich-d-helfer.test.ts
  - apps/web/src/server/tcms/__tests__/bereich-d-db.test.ts
  - apps/web/src/app/portal/(protected)/tcms/__tests__/portal-seiten.test.tsx
  - apps/web/src/app/staff/(protected)/tcms/__tests__/audit.test.tsx
  - apps/web/src/app/staff/(protected)/clients/[id]/tcms/__tests__/actions.test.ts
  - apps/web/src/app/staff/(protected)/clients/[id]/tcms/durchfuehrungen/__tests__/actions.test.ts
  - apps/web/src/app/staff/(protected)/clients/[id]/tcms/profil/__tests__/aktionen.test.ts
  - apps/web/src/app/portal/(protected)/tcms/__tests__/portal-aktionen.test.ts
feature_refs:
  - FEATURES.md
  - docs/anwenderdoku/tax-cms.md
related_rules:
  - TCMS-AKTEUR-001
  - TCMS-SAMPLE-PROOF-001
tags:
  - tcms
  - werkzeug
  - anzeige
  - vertraulichkeit
---

# TCMS-DIENST-001 — Tax-CMS als Werkzeug – fachliche Entscheidungen trifft der Dienst, die kanzleikonsole zeigt an

## Kurzfassung

Das Tax-CMS strukturiert und belegt das Tax-Compliance-Programm eines
Mandanten. Ob eine Person bearbeiten oder würdigen darf, ob ein Vier-Augen-
Schritt zulässig ist, wie eine §-153-Würdigung festgehalten wird, was
vertraulich bleibt und welcher Status folgt, entscheidet allein der Dienst.
Die kanzleikonsole zeigt Daten und Rechte-Kennzeichen des Dienstes an, bildet
Fehler über feste Texte ab und erfindet keine Ersatzlogik. Weder Werkzeug
noch Oberfläche treffen eine Aussage über Angemessenheit oder Wirksamkeit
(Ausschluss TCMS-EFFECTIVENESS-001).

## Wann gilt die Regel?

Für alle Oberflächen und Aktionen des Moduls „Tax-CMS“ in der
kanzleikonsole. Nicht erfasst ist das Modul „Subsumtion / TCMS“ (Modul
`risk`), dessen Stichproben TCMS-SAMPLE-PROOF-001 beschreibt.

## Benötigte Angaben

- Antwort des Dienstes einschließlich Rechte-Kennzeichen (`rechte.bearbeiten`,
  `rechte.wuerdigen`, Portal: `portalLesen`, `melden`)
- Fehlerantwort des Dienstes (Status und Code)
- Personennamen aus der kanzleikonsole (TCMS-AKTEUR-001)

## Entscheidungslogik

| Wenn                                                                                    | Dann                                                                                                                              | Begründung                                                        |
| --------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------- |
| der Dienst eine Feststellung maskiert liefert (`maskiert: true`)                        | Anzeige „<Nummer> · Vertrauliche Feststellung“, keine weiteren Felder                                                             | Vertraulichkeit entscheidet der Dienst; nichts erraten            |
| der Dienst mit 403 und Grund antwortet                                                  | feste Meldung je Schritt (z. B. Vier-Augen, Würdigung), nie der Text des Dienstes                                                 | keine Rohtexte, keine Personendaten in Meldungen                  |
| der Dienst Token oder Schlüssel des Prozesses nicht zulässt (`ZUGANG_NICHT_ZUGELASSEN`) | wie nicht erreichbar, nie „Kein Zugriff“; Warnung im Log; auch bei Schreibzugriffen ist sicher nichts geändert                    | Fehler der Einrichtung, kein Recht der Person                     |
| der Dienst mit 409 antwortet                                                            | „Wurde zwischenzeitlich geändert – bitte neu laden.“                                                                              | Konflikte löst der Dienst, nicht die Oberfläche                   |
| der Dienst mit 404 antwortet                                                            | Seite nicht gefunden bzw. „noch nicht angelegt“ (Cockpit)                                                                         | keine Existenz verraten                                           |
| der Dienst nicht erreichbar ist                                                         | Hinweis „derzeit nicht erreichbar“ mit Vorgangsnummer; bei Schreibzugriffen ohne verlässliche Antwort Hinweis auf offenen Ausgang | keine Ersatzentscheidung, keine Wiederholung schreibender Aufrufe |
| Modul an, Dienst nicht konfiguriert                                                     | kein Menüpunkt; Seiten zeigen „nicht eingerichtet“                                                                                | Betrieb entscheidet über die Anbindung                            |
| Kennzahlen, Phasen, Klassen, Fälligkeiten                                               | Anzeige aus der Antwort; die Oberfläche filtert und sortiert nur                                                                  | keine zweite Berechnung neben dem Dienst                          |

Schreibende Bestätigungen beziehen sich auf den angezeigten Inhalt, Antrag,
Bewertungsstand oder die Entwurfsrevision. Eine zwischenzeitliche Änderung
erfordert eine neue Prüfung durch die Person. Bei der Sammelfreigabe von
Risiken weist der Dienst übersprungene Einträge mit Grund aus. Beim
Beschreibungsreview ist jede Person, die an den geprüften Abschnitten
mitgeschrieben hat, vom Abschluss ausgeschlossen.

## Ausnahmen und Grenzfälle

Die Oberfläche blendet Aktionen nach den Rechte-Kennzeichen des Dienstes aus
oder zeigt sie an; wo eine Antwort keine Kennzeichen trägt (z. B. Kontakte &
Rollen, Mandant anlegen), zeigt sie die Aktion und bildet die Ablehnung des
Dienstes ab. Die Auswahl „fällig in 14 Tagen“ im Cockpit ist eine
Anzeigeauswahl auf den vom Dienst berechneten Status.

Gekürzte Karten nennen den Weg zum Rest. „N weitere“ öffnet im Cockpit den Filter
„Fällig in 14 Tagen“ mit derselben Auswahl; er enthält auch Überfälliges und alles zur
Gegenzeichnung. Die Zahl der Durchführungen, die auf Gegenzeichnung warten, umfasst
alle, auch solche vor dem Wirksamkeitszeitraum. Die Liste der Durchführungen blättert durch
alle, die der Dienst liefert, der Freigabeverlauf klappt ältere Schritte auf. Beim
Erfassen einer Feststellung ist jede Durchführung mit Handlungsbedarf als Quelle
wählbar.

Eine Portalseite liest vom Mandanten nur Kennung und Name; Nachweis mit der Portalrolle:
`portalseite-db.test.ts`.

Im Mandanten-Portal liefert der Dienst höchstens die 20 neuesten Meldungen und keine
Gesamtzahl. Die Portalseiten nennen deshalb keine Gesamtzahl und weisen ab 20 Meldungen
darauf hin, dass ältere fehlen können.

## Beispiele

### Normalfall

Eine Mitarbeiterin ohne Würdigungsrecht öffnet das Cockpit. Der Dienst
liefert `rechte.wuerdigen: false`; der Hinweis „§-153-Würdigung offen“ führt
zur Feststellung, die Würdigung selbst lehnt der Dienst ab, wenn sie versucht
wird, und die Oberfläche zeigt die feste Meldung.

### Grenzfall

Der Dienst antwortet auf das Einreichen einer Durchführung nicht innerhalb
des Zeitlimits. Die Oberfläche meldet, dass der Ausgang offen ist, und bittet
um Neuladen; sie wiederholt den Aufruf nicht und nimmt keinen Erfolg an.

## Umsetzung in TaxTronik

`server/tcms/zustand.ts` enthält die einzige Abbildung von Fehlern auf
Seiten- und Aktionszustände mit festen Texten; Logs enthalten nur
Klassifikation und Vorgangsnummer. Den Text einer Ablehnung (403) wählt der
maschinenlesbare Grund des Dienstes (`fehler.grund`, ein fester Text je Grund
des Vertrags); die Festlegung der Aktion gilt nur als Rückfall.
Als verlässliche Antwort auf einen Schreibzugriff gilt nur eine eindeutige
Ablehnung (4xx, offener Breaker, lokal abgewiesen; `eindeutigAbgelehnt`).
Zeitlimit, Transportfehler, jede 5xx-Antwort und eine unlesbare Antwort sind
ein offener Ausgang: Die Meldung bittet um Neuladen und Prüfen und rät nie zum
Wiederholen. Scheitert eine mehrstufige Aktion, nachdem der Dienst schon etwas
angenommen hat, nennt die Meldung den gespeicherten Teil („Entwurf
gespeichert, …“, je Datei beim Hochladen), und die Seite lädt den Stand neu.

Bleibt der Dienst mehrmals eine Antwort schuldig, sendet die Konsole 30 Sekunden
nichts mehr („offener Breaker“), zuerst nur für den betroffenen Mandanten, für alle
erst nach ausbleibenden Antworten bei fünf verschiedenen Mandanten in Folge. Fehler,
die der Dienst zu einem Mandanten meldet, sperren andere nicht.

Ein Aufruf wartet samt Wiederholungen höchstens zehn Sekunden, eine Seite insgesamt
höchstens 50 und eine Aktion höchstens 45, damit die feste Meldung auch vor dem
Standardwert von nginx (60 Sekunden) ankommt; die Vorlage der Konsole setzt 300 (28. Dezember 2026, wie bei fibu;
`server/dienstanbindung`, ADR 0017).

Rechte-
Kennzeichen der Durchführung tragen denselben Grund (`verweigerung`), damit
Vorprüfungen und Ablehnungen dieselbe Meldung zeigen. `components/tcms/feststellung.tsx` zeigt
maskierte Feststellungen, `components/tcms/disclaimer.tsx` das Pflicht-
Framing aus `@taxtronik/tcms-domain`. Labels und Formatierung stammen aus
dem vendorten Domain-Paket des Dienstes. Menüpunkte und der Reiter der
Mandantenakte erscheinen nur bei eingeschaltetem Modul und konfiguriertem
Dienst (`dienst: 'tcms'` in `lib/navigation-registry.ts`, gespeist in den
geschützten Layouts und der Mandantenakte aus `tcmsKonfiguriert()`); das
Tax-CMS-Audit zusätzlich nur für Admins und Partner. Die Audit-Seite ist
mandantenübergreifend und sendet keinen Mandantenbezug. Produktentscheidung
(Rey Koxha, 21.10.2026, fachlich ungeprüft): Die Kanzleileitung liest
vertrauliche Feststellungen vollständig; der Dienst liefert ihr das Audit
deshalb unmaskiert mit allen Hashes (TCMS s12). Liefert der Dienst dennoch
maskierte Einträge, zeigt die Seite nur deren Felder, die Akteursart als festen
Text und „vertraulich“, Hashes ab der ersten maskierten Position als „nicht
angezeigt“ (TCMS s11). Gleiche Antwortfelder
zeigen Kanzlei und Portal mit denselben Bausteinen (Nachweisliste,
Beschreibung, Formular-Baustein `useTcmsFormular`). Der erste Klick hält Felder und auslösenden Knopf fest. Bei einer Rückfrage
bleibt dieser Stand auch dann verbindlich, wenn die Seite im Hintergrund
neu rendert. Eine offene Rückfrage und die laufende Aktion blockieren weitere
Übermittlungen. Sobald die Oberfläche das
Ergebnis zeigt und das Formular freigibt, kann die nächste Eingabe gesendet werden.
Ein Dialog mit eigenem Formular, etwa „Folge verwerfen“ in der Triage, sendet nur
sich selbst und nicht zusätzlich das umgebende Formular.

Kanzlei und Portal übertragen beim Speichern den Hash aus dem Formular und
beim unmittelbaren Einreichen den neuen Hash der eigenen Speicherantwort.
Freigaben übertragen die angezeigte Antragskennung, bei Feststellungen auch
die Auswirkung, im Review den Abschnittshash. Länder und Risiken übermitteln
die angezeigte Stand-ID je Eintrag. Der Assistent sendet die vor der
Bearbeitung gelesene Revisionsnummer. Abschnitte der Beschreibung senden den
SHA-256 des angezeigten Abschnitts (nach dem Speichern den der eigenen
Speicherantwort), Würdigungsangaben einer Feststellung das Merkmal, das der
Dienst zu Schwere, Auswirkung und Ursache mitliefert (`wuerdigungMerkmal`); im
historischen Stand fehlt es, und der Dialog bleibt gesperrt. Der Dienst vergleicht beides unter seiner
Sperre; die kanzleikonsole liest dafür nichts mehr nach. Kontaktrollen
nimmt der Dienst ohne gesehenen Stand an. Die kanzleikonsole liest ihn deshalb
vor dem Speichern neu und weist ab, wenn er nicht mehr dem Formular
entspricht; zwischen Lesen und Speichern bleibt ein kurzes Zeitfenster.

Bei der §-153-Würdigung gibt es ein Fristfeld für alle vier Optionen, ohne
Vorauswahl. Zu Entscheidungen ohne Frist sendet das Formular keine; ein
trotzdem übermitteltes Datum ist ein Feldfehler. Welche Entscheidungen eine
Frist haben, folgt aus `p153HatFrist` des Vertrags. Das Land einer betroffenen
Erklärung wird als Ländercode ausgewählt; früher ausgeschrieben gespeicherte
Länder bleiben unverändert sichtbar. Ob eine Nachkontrolle das Schließen trägt
(`ohneBefund`), überholt ist oder ersetzt werden darf (`ersetzbar`), liefert
der Dienst; die Oberfläche leitet es nicht aus dem Status ab. Im Länder-Monitor
und in der Beschreibung ist ein Land ohne Stand für das Jahr des Stichtags als
„nicht aktuell“ gekennzeichnet. Die Karte zur Lieferschwelle nennt solche
Länder, weil der Dienst sie für das laufende Jahr mit 0 zählt. In der Erfassung
bleibt ihr laufendes Jahr leer; der letzte laufende Betrag ist nur dann als
Vorjahr vorbelegt, wenn sein Stand aus dem direkten Vorjahr stammt, mit dem
Hinweis, das ganze Jahr zu prüfen. Das Schließen einer Feststellung ist
gesperrt, solange ein Antrag auf Verwerfen offen ist.

Die Risikohistorie kennzeichnet
Übersteuerungen und Akzeptanzen, die der Dienst als überholt zurückgibt.
Formulare in Seitenleisten (Risiko, Kontrolle, Ereignis, Land) sind je Objekt
und Stand eigene Formulare: Nach dem Wechsel des Objekts oder einem neuen
Stand zeigen sie dessen Werte, nie die Eingaben zu einem anderen Objekt.

Gegenzeichnen und Bestätigen beim Mandanten übertragen die angezeigte `fassung`
(Inhalt und Nachweise), die Entscheidung über eine Frequenzabweichung die
angezeigte Mindestfrequenz (`mindestBisher`). Offene Dialoge behalten den Stand
vom Öffnen. Fehlt der gesehene Stand, ruft die Konsole den Dienst nicht und
bittet um Neuladen (`server/tcms/gesehen.ts`). Eine Feststellung beim
Gegenzeichnen braucht ein Risiko; ohne Risiko geht sie nur, wenn der Dienst
keines zur Auswahl geliefert hat. Eine verworfene Feststellung deckt den Befund
nicht ab; dann ist wie im Dienst eine neue zu erfassen.

Offene Risikovorschläge halten das Programm in Phase 2. Im Geschäftsprofil
lassen sie sich deshalb aufnehmen oder begründet ablehnen, bezogen auf den
angezeigten Profilstand; Kernrisiken lassen sich nicht ablehnen. Vorschläge aus
einem im Voraus erfassten Profilstand leitet die Seite zur Anzeige mit den
Regeln des vendorten Domain-Pakets ab, die Entscheidung prüft der Dienst.
Abgelehnte bleiben dort mit Begründung stehen und lassen sich doch aufnehmen. Das
Cockpit setzt den Wirksamkeitszeitraum vom angezeigten Ende aus fort. Ist der
Turnus einer Kontrolle ohne weitere Planung verstrichen
(`turnusVerstrichenSeit`) oder der Plan eines Rückblicks unvollständig
(`planUnvollstaendig`), sagt die Kontrollmatrix das. Durchführungen, die eine
Neuplanung nach dem Stichtag entfernt hat, erscheinen ohne Verweis, auch unter
den früheren Durchführungen einer Kontrolle.

Hat eine Kontrolle mit Turnus im Wirksamkeitszeitraum keine planmäßige
Durchführung, nennt der Dienst keinen verstrichenen Turnus. Die Kontrollmatrix
liest den Grund aus den gelieferten Durchführungen ab und sagt, dass der Abschlag
im Netto (Betrieb) auch nach einer Zusatzkontrolle fehlt.

Ein Rückblick zeigt das Kennzeichen „vertraulich“ zum Stichtag und daneben den
heutigen Wert, wenn er abweicht: Die heutige Vertraulichkeit entscheidet mit, wer
die Feststellung sieht. Markierungen „neu bewerten“ stehen im Rückblick als
heutige Angabe.

Schließt der Dienst ein Ereignis nicht ab, weil keine erledigte Folge einen
Nachweis hat, nennt die Triage den Weg über das Verwerfen mit zweiter Person und
die Folgen ohne dokumentierte Neubewertung (`neubewertet`). Den Antrag findet die
zweite Person im Arbeitskorb (`EREIGNIS_VERWERFEN`).

Freitexte kürzt die kanzleikonsole nie. Zeilenumbrüche der Formularübertragung
zählen wie im Eingabefeld als ein Zeichen (`server/actions/form-data.ts`); ein
zu langer Text ist ein Feldfehler, und der Dienst wird nicht gerufen.

Die Prüfung der Audit-Kette setzt ein abgebrochener Lauf an der letzten vom
Dienst bestätigten Position fort (**Prüfung fortsetzen**); die Zahl der
geprüften Einträge summiert sich über die Läufe.

Beträge in Geschäftsprofil, Zielen, Ländererfassung, Durchführungen,
Kontrollaufgaben und Feststellungen werden mit dem gemeinsamen Parser der
Konsole (`lib/betrag.ts`) in deutscher Schreibweise gelesen. „10.000“ ist
zehntausend; „1,234.56“ und „12,345.00“ sind Formatfehler und erreichen den
Dienst nicht.

## Bekannte Abweichungen und Grenzen

Die fachliche Freigabe steht aus. Die Demo-Oberfläche des TCMS-Repos ist kein
Produkt. Die Anzeige historischer Stände (`?stand=`) übernimmt die Angaben des
Dienstes ohne eigene Prüfung. Die frühere Beschreibung einer im Browser
berechneten Vorschau widersprach dem eingebundenen Dienstvertrag und dem
Editor. Der Dienst liefert die Prüfung des gespeicherten Stands einschließlich
Differenzen und Toleranzlage in `pruefung.kennzahlen`. Die Seite übergibt die
gespeicherten Eingabewerte als Liste an den Editor. Dort werden sie für die
Anzeige nach Schlüssel erschlossen.

Dienst und Konsole brauchen denselben Vertragsstand. Fehlt der Konsole ein Feld
oder kennt sie eines nicht, erscheint die Seite als „derzeit nicht erreichbar“;
geraten wird nichts. Der Dienst nennt seinen Stand in `GET /v1/health`;
Einstellungen → Integrationen, `/api/health/detail`, `doctor` (`TCMS_VERTRAG`) und
`tcms status` vergleichen ihn mit der Konsole und nennen die ältere Seite
(28. Dezember 2026, ungeprüfter Entwurf, von der Kanzlei noch zu bestätigen). Welche Aufrufe das zwischen zwei Ständen trifft, steht in
`docs/development/tcms-anbindung.md`, Abschnitt 1.

Zugang je Aufrufer (29. Dezember 2026, ungeprüfter Entwurf, von der Kanzlei noch zu bestätigen): Die
Schlüssel der Kanzlei bestätigen `KANZLEI` und `SYSTEM`, die des Portals nur `MANDANT`. Token und
Schlüssel verschiedener Aufrufer taugen nicht miteinander; das Token des Portals öffnet keinen
Endpunkt ohne Akteur. Ein Prozess der Konsole hat je Dienst einen Zugang. Mit dem der Kanzlei weist
der Dienst die Portalseiten ab; sie brauchen einen eigenen Prozess mit dem Zugang des Portals.

Betrieb der beiden Zugänge (29. Dezember 2026, ungeprüfter Entwurf, von der Kanzlei noch zu bestätigen):

- `tcms setup managed`, `deploy`, `update` und `doctor --fix` legen dem Portal einen eigenen Zugang an,
  soweit er fehlt. app und worker bekommen ihn nicht, das Portal bekommt den der Kanzlei nicht. Ein
  ungültiger Wert wird genannt und nie still ersetzt.
- `rotate-token` und `rotate-key` erneuern den Zugang genau eines Aufrufers (`--aufrufer portal`, sonst die
  Kanzlei) und starten nur dessen Dienste und `tcms-api` neu. Ein angehaltenes Portal bleibt dabei aus,
  ebenso bei `setup` und `disable`; es liest den neuen Zugang beim nächsten Start.
- Ältere Images kennen keine Aufrufer. Die CLI schreibt die Listen vor dem Start von `tcms-api` in der Form,
  die dessen Vertragsstand liest, auch beim `rollback`; Token und Schlüssel der Kanzlei bleiben dabei gleich.
  Das gilt für jeden Aufruf, der den Container neu erzeugt, auch von Hand über `./taxtronik compose`.
  Der `rollback` auf einen solchen Stand ist gesperrt, solange eine Rotation des Portals offen ist.
- Bei `external` nennt die CLI die Einträge beider Aufrufer für den fremden Betreiber, von Tokens nur den
  Ablageort. Bis er den Zugang des Portals hinterlegt, zeigen nur die Portalseiten „derzeit nicht erreichbar“.

## Fachliche Prüffragen

- Sind die festen Meldungen bei fehlender Berechtigung für Anwender
  verständlich genug, ohne interne Gründe offenzulegen?
- Reicht der Hinweis auf den offenen Ausgang bei gestörten Schreibzugriffen?
- Ist das Pflicht-Framing an allen Stellen mit Statusangaben sichtbar genug?

## Technische Nachweise

`navigation-registry.test.ts`, `protected-layouts.test.tsx` und
`page-streaming.test.tsx` belegen, dass Menüpunkte und Reiter ohne
konfigurierten Dienst fehlen. `zustand.test.ts` belegt jede Abbildung einschließlich offener Ausgänge (auch 5xx) und
fehlender Rohtexte in Meldung und Log sowie Antworten eines älteren
Vertragsstands, `checks.test.ts` und `ops-tcms.test.sh` die Angabe der älteren
Seite; `seite.test.ts` und `aktion.test.ts`
die Anwendung in Seiten und Aktionen. Die Render-Tests der Seiten zeigen die
maskierte Feststellung ohne Titel, Zustände statt Daten und die Übernahme der
Rechte-Kennzeichen des Dienstes. Der Rendertest der Durchführungen prüft auch
die übertragbare Liste am Übergang vom Server zum interaktiven Editor.
Der Formulartest öffnet die Rückfrage, aktualisiert den sichtbaren Antrag
und bestätigt den alten Stand. Er prüft dies auch beim Anlegen von Version 1,
außerdem Doppelklick, Abbruch und erneutes Absenden nach der Rückmeldung.
`objektwechsel.test.tsx` rendert die Seiten der Risiken, Kontrollen, Ereignisse
und Länder nacheinander für zwei Objekte bzw. Stände und prüft die Werte der
Formulare; `formular.test.ts` und `form-data.test.ts` belegen Längenprüfung
ohne Kürzung und die Zählung der Zeilenumbrüche, `audit.test.tsx` das
Fortsetzen der Kettenprüfung.

`aktionen.test.ts` (Beschreibung) und `actions.test.ts` (Feststellungen)
belegen den gesendeten gesehenen Stand, die Abweisung ohne ihn, die Meldung
bei einem Konflikt ohne Nachlesen, die Frist je §-153-Entscheidung und das
Land als Ländercode; `seiten.test.tsx` und `weiter.test.ts` das gesperrte
Fristfeld, die Kennzeichen der Nachkontrolle und das gesperrte Schließen bei
beantragtem Verwerfen. `laender/__tests__/seite.test.tsx` belegt den Hinweis der
Schwellenkarte und die Vorbelegung nach einem Jahreswechsel.

Die Aktions- und Rendertests der TCMS-Bereiche prüfen die Bindung an die
Formulardaten und die Kennzeichnung überholter Bewertungen. Die Live-Tests
in `bereich-b-live.test.tsx`, `bereich-c-live.test.tsx`,
`bereich-d-live.test.tsx` und `programm-live.test.tsx` verwenden den
signierten Transport und die Antwort des echten Dienstes. Der CI-Job
`tcms-vertrag` führt `vertrag.contract.test.ts` gegen den Dienst aus dem Commit
des vendorten Vertrags aus. Er prüft dort beide Zugänge samt Gegenproben: Kanzleiperson und
Systemakteur mit dem Schlüssel des Portals, ein Kontakt mit dem der Kanzlei, vertauschte Token und
Schlüssel, `/v1/health` mit dem Token des Portals. Dieselben Images startet `scripts/ci/dienst-listen.sh` im
selben Job mit den Listen der Operator-CLI: neu eingerichtet, aus einem Bestand ohne Aufrufer umgestellt und
während einer Rotation des Portals; ohne Umstellung und ohne Token des Portals müssen sie den Start abbrechen.
`ops-tcms.test.sh` prüft Umstellung, Abbruch, Rückweg und Rotation je Aufrufer mit den Prüffunktionen des
vendorten Vertrags, `tcms-compose.test.mjs`, dass die Kanzlei nur ihren Zugang bekommt. `client.test.ts`, `zustand.test.ts` und
`checks.test.ts` belegen, dass die Konsole den Fall als Störung und nicht als fehlendes Recht zeigt.

`feststellungen/__tests__/seiten.test.tsx` und `ereignisse-seite.test.tsx` belegen
die Vertraulichkeit im Rückblick, die Folge ohne Neubewertung und den Hinweis auf
die zweite Person, `kontrollen/__tests__/seite.test.tsx` die Kontrolle ohne
planmäßige Durchführung in Liste und Detail, `beschreibung/__tests__/seite.test.tsx` die Lücke bei
unsichtbarem Freitext und `arbeitskorb/__tests__/seite.test.tsx` den Verweis auf
den Antrag, ein Ereignis zu verwerfen.

Die Aktionstests der Durchführungen, Kontrollen und Kontrollaufgaben prüfen die
gesendete Fassung bzw. Mindestfrequenz und die Meldung ohne gesehenen Stand,
`durchfuehrungen/__tests__/seiten.test.tsx` den Dialog bei neu geladener Seite
und bei verworfener Feststellung.
Die Tests des Cockpits und des Geschäftsprofils belegen Fortsetzen und Ablehnen
(auch aus einem im Voraus erfassten Stand),
die Tests von Liste, Kalender und Kontrollmatrix entfernte Durchführungen ohne
Verweis.
