---
id: ACCESS-CLIENT-MODE-001
title: Kanzleiweiten Mandantenzugriff nach OPEN, RESTRICTED und Vertraulichkeit steuern
domain: mandat-und-zugriff
rule_type: product_rule
jurisdiction: EU/DE
validity:
  valid_from: null
  valid_until: null
professional_owner_role: Berufsträger Datenschutz und Kanzleiorganisation
professional_review:
  status: unreviewed
  reviewer: null
  reviewed_at: null
  reviewed_content_hash: null
implementation:
  status: implemented
  summary: >-
    Die zentrale Policy erlaubt aktiven Mitarbeitern im Modus OPEN Zugriff auf
    nicht vertrauliche Mandanten. RESTRICTED und das Vertraulichkeitsflag
    verlangen eine Berufsträger- oder Hauptbearbeiterzuordnung; ADMIN und
    PARTNER bleiben unabhängig davon berechtigt. Prüferkonten der
    fibu-Anbindung (Kontoart FIBU_AUDITOR) gelten seit F6 nie als
    Mitarbeiter: Die zentrale Policy lässt sie nicht zu, und Personenlisten,
    Auswahlen, Zuständigkeiten und die Auswahlprüfung der Konsole schließen
    sie über die gemeinsame Bedingung NUR_PERSONAL aus.
sources:
  - kind: product_documentation
    citation: Feature-Katalog, Zugriffsmodell OPEN/RESTRICTED
    path: FEATURES.md
    checked_at: '2026-08-24'
    primary: true
  - kind: product_documentation
    citation: Technische Modulbeschreibung Zugriffsschutz und Benutzerverwaltung
    path: docs/development/module/zugriffsschutz.md
    checked_at: '2026-08-24'
    primary: false
  - kind: official_law
    citation: § 57 Abs. 1 StBerG
    url: https://www.gesetze-im-internet.de/stberg/__57.html
    checked_at: '2026-08-24'
    primary: false
  - kind: official_law
    citation: § 62 StBerG
    url: https://www.gesetze-im-internet.de/stberg/__62.html
    checked_at: '2026-08-24'
    primary: false
  - kind: official_law
    citation: Art. 5 Abs. 1 Buchst. c und f, Art. 25 und 32 DSGVO
    url: https://eur-lex.europa.eu/eli/reg/2016/679/oj?locale=de
    checked_at: '2026-08-24'
    primary: false
code_refs:
  - packages/db/src/staff-client-access.ts
  - apps/web/src/server/settings/access-policy.ts
  - apps/web/src/app/staff/(protected)/admin/settings/modules-actions.ts
  - apps/web/src/server/auth/rbac.ts
  - apps/web/src/app/staff/(protected)/invoices/new/page.tsx
  - apps/web/src/app/api/staff/clients/[id]/subsumtion/[analysisId]/export/route.ts
  - apps/web/src/server/auth/client-page-access.ts
  - apps/web/src/server/auth/client-access-filter.ts
  - apps/web/src/app/staff/(protected)/dashboard/widgets.tsx
  - apps/web/src/app/staff/(protected)/clients/change-requests/page.tsx
  - apps/web/src/app/staff/(protected)/clients/[id]/change-requests/page.tsx
  - apps/web/src/server/clients/pending-master-changes.ts
  - apps/web/src/server/requests/list-filters.ts
  - apps/web/src/app/staff/(protected)/requests/page.tsx
  - apps/web/src/app/api/staff/requests/export/route.ts
  - apps/web/src/app/staff/(protected)/clients/list-query.ts
  - apps/web/src/app/staff/(protected)/clients/page.tsx
  - apps/web/src/app/api/staff/clients/export/route.ts
  - apps/web/src/app/staff/(protected)/forms/submissions/[id]/page.tsx
  - apps/web/src/app/api/staff/documents/commit/route.ts
  - apps/web/src/app/staff/(protected)/clients/[id]/subsumtion/[analysisId]/page.tsx
  - apps/web/src/server/absences/coverage.ts
  - apps/web/src/app/staff/(protected)/reports/data.ts
  - apps/web/src/app/staff/(protected)/forms/page.tsx
  - apps/web/src/app/staff/(protected)/workflows/templates/page.tsx
  - apps/web/src/app/staff/(protected)/workflows/stats/page.tsx
  - apps/web/src/server/db/assert-tenant.ts
  - apps/web/src/app/staff/(protected)/clients/[id]/_data.ts
  - apps/web/src/app/staff/(protected)/clients/[id]/subsumtion/_guard.ts
  - apps/web/src/app/staff/(protected)/calendar/actions.ts
  - apps/web/src/app/staff/(protected)/calendar/page.tsx
  - apps/web/src/app/staff/(protected)/absences/calendar/page.tsx
  - apps/web/src/app/staff/(protected)/phone-notes/actions.ts
  - apps/web/src/app/staff/(protected)/phone-notes/page.tsx
  - apps/web/src/app/staff/(protected)/time/actions.ts
  - apps/web/src/app/staff/(protected)/time/page.tsx
  - apps/web/src/app/portal/(protected)/appointments/staff-options.ts
  - apps/web/src/server/workflows/queries.ts
  - apps/web/src/server/tcms/personen.ts
  - apps/web/src/server/tcms/kanzlei-personen.ts
  - apps/web/src/server/tcms/bereich-b/personen-auswahl.ts
  - apps/web/src/server/tcms/ereignisse/personen.ts
  - apps/web/src/server/tcms/feststellungen/personen.ts
  - apps/web/src/server/tcms/programm/zustaendigkeit.ts
  - apps/web/src/server/clients/create.ts
  - packages/db/src/like-pattern.ts
  - apps/web/src/app/staff/(protected)/clients/new/actions.ts
  - apps/web/src/app/staff/(protected)/clients/onboarding/new/actions.ts
  - apps/web/src/app/staff/(protected)/clients/[id]/edit/actions.ts
  - apps/web/src/app/staff/(protected)/clients/[id]/edit/stammdaten-stand.ts
  - apps/web/src/server/actions/form-revision.ts
  - apps/web/src/server/settings/form-lock.ts
  - apps/web/src/server/audit/client-scope.ts
  - apps/web/src/server/dashboard/document-count.ts
  - apps/web/src/app/staff/(protected)/dashboard/widgets/list-widgets.tsx
  - packages/db/src/bedingungen.ts
  - apps/web/src/app/staff/(protected)/documents/acknowledge-actions.ts
  - apps/web/src/app/staff/(protected)/clients/[id]/subsumtion/_guards.ts
  - apps/web/src/app/staff/(protected)/clients/[id]/change-requests/actions.ts
  - apps/web/src/app/staff/(protected)/clients/[id]/notices/filings/actions.ts
  - apps/web/src/app/staff/(protected)/documents/folder-actions.ts
test_refs:
  - apps/web/src/__tests__/zugriffsfaelle/dokumente-routen-db.test.ts
  - apps/web/src/__tests__/zugriffsfaelle/gwg-akte-db.test.ts
  - apps/web/src/__tests__/zugriffsfaelle/workflows-ablauf-db.test.ts
  - apps/web/src/server/settings/__tests__/settings-atomicity-db.test.ts
  - scripts/tests/db-suites-ci.test.mjs
  - apps/web/src/server/settings/__tests__/access-policy.test.ts
  - apps/web/src/server/settings/__tests__/access-policy.property.test.ts
  - apps/web/src/server/auth/__tests__/rbac.test.ts
  - apps/web/src/app/staff/(protected)/invoices/new/__tests__/page.test.tsx
  - apps/web/src/server/auth/__tests__/invoice-selection-db.test.tsx
  - apps/web/src/app/staff/(protected)/dashboard/__tests__/my-work-basket.test.tsx
  - apps/web/src/app/staff/(protected)/clients/change-requests/__tests__/page.test.tsx
  - apps/web/src/app/staff/(protected)/clients/[id]/change-requests/__tests__/selected-request.test.tsx
  - apps/web/src/app/staff/(protected)/requests/__tests__/list-pagination.test.tsx
  - apps/web/src/app/staff/(protected)/clients/__tests__/list-document-count.test.tsx
  - apps/web/src/app/api/staff/clients/[id]/subsumtion/[analysisId]/export/__tests__/route.test.ts
  - apps/web/src/app/staff/(protected)/forms/submissions/[id]/__tests__/page-access.test.tsx
  - apps/web/src/app/api/staff/documents/commit/__tests__/route-analysis-access.test.ts
  - apps/web/src/server/absences/__tests__/coverage.test.ts
  - apps/web/src/app/staff/(protected)/reports/__tests__/top-clients-access.test.ts
  - apps/web/src/app/staff/(protected)/reports/__tests__/top-clients-db.test.ts
  - apps/web/src/app/staff/(protected)/reports/__tests__/kanzleiweite-zahlen-db.test.tsx
  - apps/web/src/app/staff/(protected)/workflows/stats/__tests__/page-db.test.tsx
  - apps/web/src/__tests__/personenlisten-nur-personal.test.ts
  - apps/web/src/server/db/__tests__/nur-personal-db.test.ts
  - apps/web/src/server/tcms/feststellungen/__tests__/personen.test.ts
  - apps/web/src/server/tcms/__tests__/bereich-d-helfer.test.ts
  - apps/web/src/app/portal/(protected)/appointments/__tests__/staff-options.test.ts
  - apps/web/src/app/staff/(protected)/time/__tests__/actions-access.test.ts
  - apps/web/src/app/staff/(protected)/time/__tests__/laufender-timer-db.test.tsx
  - apps/web/src/app/staff/(protected)/clients/__tests__/mandantenanlage-db.test.ts
  - apps/web/src/app/staff/(protected)/clients/__tests__/create-client-actions.test.ts
  - apps/web/src/app/staff/(protected)/clients/[id]/edit/__tests__/stammdaten-db.test.tsx
  - apps/web/src/app/staff/(protected)/clients/[id]/edit/__tests__/ausgeschiedene-zustaendige-db.test.tsx
  - apps/web/src/app/staff/(protected)/admin/settings/__tests__/schalter-veraltet-db.test.tsx
  - apps/web/src/app/staff/(protected)/dashboard/__tests__/recent-activity-db.test.ts
  - apps/web/src/app/staff/(protected)/dashboard/__tests__/kpi-widgets-db.test.ts
  - apps/web/src/__tests__/audit-client-scope-coverage.test.ts
  - apps/web/src/server/dashboard/__tests__/document-count.test.ts
  - apps/web/src/server/db/__tests__/listenzaehler-db.test.tsx
  - apps/web/src/__tests__/mandantenzugriff-authz.test.ts
  - packages/db/src/__tests__/bedingungen.test.ts
  - apps/web/src/__tests__/regelgleichstand-db.test.ts
  - packages/db/src/__tests__/schutzklassen.test.ts
feature_refs:
  - FEATURES.md
  - docs/development/module/zugriffsschutz.md
related_rules:
  - ACCESS-STAFF-PERMISSION-001
  - ACCESS-TENANT-RLS-001
  - ACCESS-NOTIFICATION-RECIPIENT-001
  - FIBU-AKTEUR-001
tags:
  - mandantenzugriff
  - vertraulichkeit
  - zuständigkeit
---

# ACCESS-CLIENT-MODE-001 — Kanzleiweiten Mandantenzugriff nach OPEN, RESTRICTED und Vertraulichkeit steuern

## Kurzfassung

TaxTronik trennt organisatorische Zuständigkeit vom technischen Lesezugriff.
Im Modus `OPEN` dürfen aktive Mitarbeiter an allen nicht vertraulichen
Mandanten der Kanzlei mitarbeiten. `RESTRICTED` und ein gesetztes
Vertraulichkeitsflag beschränken Nicht-Admins auf zugeordnete Berufsträger oder
Hauptbearbeiter; ADMIN und PARTNER sind immer zugelassen.

Diese Produktpolicy entscheidet nicht, ob ein Zugriff im Einzelfall fachlich
erforderlich oder wegen einer Interessenkollision unzulässig ist.

## Wann gilt die Regel?

Die Regel gilt für staffseitige, mandantengebundene Lese- und Aktionspfade, die
das zentrale Zugriffsgate verwenden. Sie gilt nicht für Portalnutzer, reine
Tenant-Isolation, externe Systeme oder Tätigkeiten außerhalb von TaxTronik.
Den Ausschluss der Prüferkonten (seit F6) wenden auch Personenlisten ohne
Mandantenbezug an (Kalender, Abwesenheiten, Telefonnotizen, interne
Wiedervorlagen, Bearbeiter- und Terminauswahl).

## Benötigte Angaben

- aktiver Mitarbeiter und Tenant
- Rollen ADMIN/PARTNER oder sonstige Mitarbeiterrolle
- Kanzleieinstellung `OPEN` oder `RESTRICTED`
- Vertraulichkeitsflag des Mandanten
- Berufsträger- oder Hauptbearbeiterzuordnung

## Entscheidungslogik

| Wenn                                                   | Dann                                                          | Begründung                                                 |
| ------------------------------------------------------ | ------------------------------------------------------------- | ---------------------------------------------------------- |
| ADMIN oder PARTNER                                     | Zugriff erlauben                                              | produktseitiger Rollen-Override                            |
| OPEN und Mandant nicht vertraulich                     | aktivem Mitarbeiter Zugriff erlauben                          | kanzleiweite Zusammenarbeit                                |
| OPEN und Mandant vertraulich                           | nur bei Berufsträger-/Hauptbearbeiterzuordnung erlauben       | mandantenbezogenes Vertraulichkeitsventil                  |
| RESTRICTED                                             | nur ADMIN/PARTNER oder Berufsträger-/Hauptbearbeiter zulassen | strikter Kanzleimodus                                      |
| Setting fehlt                                          | OPEN verwenden                                                | dokumentierter Produktdefault                              |
| Setting enthält keinen exakt erkannten RESTRICTED-Wert | OPEN verwenden                                                | bewusster derzeitiger Fallback                             |
| Mandant oder aktiver Mitarbeiter fehlt                 | Zugriff verweigern                                            | fail-closed auf das Zielobjekt                             |
| Konto ist ein Prüferkonto (`FIBU_AUDITOR`, F6)         | Zugriff verweigern, auch bei OPEN; in keiner Personenauswahl  | Prüfer sehen Mandantendaten nur über eine Freigabe in fibu |

## Ausnahmen und Grenzfälle

Administrativ gespeicherte Änderungen zwischen OPEN und RESTRICTED werden
zusammen mit dem Audit-Ereignis in derselben Datenbanktransaktion committet.
Scheitert das Audit oder der Commit, bleibt der bisherige Zugriffsmodus
unverändert; insbesondere darf ein fehlgeschlagener Wechsel nach OPEN den
Mandantenzugriff nicht ohne Nachweis erweitern. Cache-Revalidierung erfolgt
erst nach erfolgreichem Commit. Die PostgreSQL-Regression injiziert nach einem
echten Audit-Insert einen SQL-Fehler und prüft den Rollback von Einstellung und
Hashketten-Ende sowie den erfolgreichen und den rollenbedingt abgewiesenen Pfad.

Einen laufenden Eintrag der Zeiterfassung darf die erfassende Person auch dann
beenden, wenn ihr Zugriff auf dessen Mandanten während des Laufs entfallen ist.
Geschrieben wird nur die Endzeit. Die Seite zeigt den Eintrag ohne Namen und
Beschreibung als „Gesperrter Mandant“. Neue Timer auf diesem Mandanten und das
Löschen des Eintrags bleiben gesperrt.

Die Doppelprüfung bei der Mandantenanlage sucht über alle Mandanten der Kanzlei,
also auch über nicht zugängliche. Den Namen eines Treffers nennt sie nur, wenn
die anlegende Person ihn öffnen darf. Sonst warnt sie ohne Angabe zum Treffer und
verweist an die Kanzleileitung. Sie lässt sich mit „Trotzdem anlegen“ übergehen.
Name und E-Mail-Adresse werden ohne Rücksicht auf Groß- und Kleinschreibung
verglichen, aber zeichengenau: `_` und `%` gelten nicht als Platzhalter. Ein
eingegebenes „%“ fragt den Bestand so nicht ab.

Den Namen eines nicht zugänglichen Mandanten nennt die Anwendung nur bei den
Workflow-Abhängigkeiten bewusst, jeweils mit Vorgang, Schritt und Ansprechpartner:
in der Meldung, wenn eine neue Verbindung einen Kreis schlösse, in der
Bereitschaftsanzeige und im Hinweis zu einer wieder geöffneten Vorleistung
(WORKFLOW-DEPENDENCY-001; Entscheidungen der Kanzlei vom 28. Dezember 2026,
ungeprüfter Entwurf).

Das Formular der Verwaltungsdaten ersetzt alle Felder zugleich, auch die
Vertraulich-Markierung. Es sendet deshalb den Stand mit, aus dem es vorbelegt
wurde. Hat ihn inzwischen eine andere Person geändert, wird nichts gespeichert und
das Formular bittet um Neuladen. Ein länger offenes Formular hebt so weder die
Vertraulichkeit noch eine Zuständigkeit wieder auf.

Eine Fach- oder Vertretungszuordnung außerhalb der beiden Rollen
`BERUFSTRAEGER` und `HAUPTBEARBEITER` begründet in diesem Gate keinen Zugriff.
Das OPEN-Modell ist bewusst breit und kann für besonders sensible Bestände
ungeeignet sein. Verschwiegenheitspflicht und technische Berechtigung ersetzen
weder Need-to-know-Regeln noch Kollisionsprüfung, Weisungen und Aufsicht der
Kanzlei.

## Beispiele

### Normalfall

Die Kanzlei nutzt OPEN. Eine aktive Mitarbeiterin ist dem nicht vertraulichen
Mandanten nicht zugeordnet, soll aber spontan eine Aufgabe übernehmen. Das
zentrale Gate erlaubt den Zugriff.

### Grenzfall

Der Mandant wird nachträglich als vertraulich markiert. Dieselbe Mitarbeiterin
verliert den Zugriff, sofern sie nicht als Berufsträgerin oder
Hauptbearbeiterin zugeordnet wird. Eine ADMIN-Rolle bleibt berechtigt.

## Umsetzung in TaxTronik

Die Dashboard-Zähler für offene Anforderungen und Stammdaten-Anträge und ihre
Ziellisten berücksichtigen dieselbe aktuelle Mandantensichtbarkeit. Die
Kanzlei erhält bei Stammdaten-Anträgen eine Zeile pro offenem Antrag und kann
den einzelnen Antrag in der zugehörigen Mandantenakte aufrufen.

„Letzte Aktivitäten“ liest das Audit-Log, das keinen Mandanten je Eintrag führt.
`server/audit/client-scope.ts` leitet ihn aus dem Kontakt als Akteur, aus der
Ressource und aus `clientId` im protokollierten Stand ab. Personen ohne
Leitungsrolle sehen nur Ereignisse zugänglicher Mandanten und Ereignisse ohne
Mandantenbezug. Lässt sich der Mandant einer mandantenbezogenen Ressource nicht
feststellen oder ist die Ressourcenart nicht zugeordnet, entfällt das Ereignis.
Die Dokument-Kachel speichert ihre Zahl je Person und Sichtbarkeitsregel bis zu
zehn Minuten; so lange kann eine geänderte Zuordnung dort nachwirken. Inhalte
werden nicht zwischengespeichert.

`decideClientAccess` enthält die Wahrheitstabelle. Die Datenbank-Helfer laden
nur aktive Mitarbeiter, die Kanzleipolicy, das Vertraulichkeitsflag und bei
Bedarf Verantwortungen. `rbac.ts` stellt Einzel-, Batch- und Prisma-Filter für
Seiten, Actions, Exporte und Empfängerlisten bereit. Ein ungültiger
Konfigurationswert wird derzeit wie OPEN behandelt.

Die Einzelprüfung für lesende und schreibende Zugriffe bindet die Mandanten-ID
an den Tenant der aktiven Sitzung. Für ADMIN und PARTNER entfallen
Vertraulichkeits- und Zuständigkeitsfilter nach erfolgreichem Ziellookup.
Bei Mengenabfragen liefert die tenantgebundene Datenbankabfrage bereits die
vorhandenen Ziele. Die Listen und CSV-Downloads für Anforderungen und Mandanten
verwenden dieselbe Suche, Statusauswahl, Mitarbeiterzuständigkeit und
Sortierung. Bei Mandanten gelten zusätzlich die Filter für Rechtsform und
Onboarding. Alle ausgewählten Filter gelten gemeinsam.

Die Mandantenauswahl bei neuer Rechnung und externem Rechnungsupload wendet
`accessibleClientsWhereFor` bereits in der Datenbankabfrage zusätzlich zu
`allowActive` an. Ein Rechnungsrecht ersetzt den Mandantenzugriff nicht.
Ein leerer sichtbarer Bestand führt zu einem neutralen Hinweis mit Link auf
die Mandantenliste; der Aufnahmeweg erscheint nur mit `CLIENT_CREATE`.
Der Hinweis behauptet weder einen leeren Kanzleibestand noch das Vorhandensein
vertraulicher Mandate. Die Schreibaktionen prüfen den Zugriff weiterhin erneut.

Der PDF-/DOCX-Export einer Subsumtionsanalyse gleicht den aus der Analyse
ermittelten Mandanten mit der URL ab und prüft dessen Zugriff vor dem Rendern.
Vertrauliche Analysen benötigen zusätzlich Schreibzugriff, weil der Report den
gesamten Sachverhalt enthält. Für internationale Titel verwendet der
Download-Header einen ByteString-kompatiblen Dateinamen-Fallback und bewahrt
den bereinigten Originaltitel UTF-8-kodiert in `filename*`.
Die Längenbegrenzung schneidet nur an Unicode-Codepoint-Grenzen, damit keine
ungültigen halben Surrogatpaare in die UTF-8-Kodierung gelangen. Dadurch scheitert
ein berechtigter Export nicht mehr beim Aufbau des HTTP-Headers; die
Zugriffsvoraussetzungen bleiben unverändert.

Vier Lesepfade und ein Schreibpfad wendeten die Zugriffsregel bis zum
Code-Sweep vom 01.12.2026 nicht an; die RLS-Policies der betroffenen Tabellen
trennen nur nach Kanzlei-Tenant. Die Detailseite einer Formular-Einreichung
behandelt eine Einreichung eines nicht zugänglichen Mandanten jetzt wie nicht
gefunden. Der Vertretungsblock der Abwesenheiten und die Auswertung
„Top-Mandanten nach Stunden“ zeigen nur zugängliche Mandanten. Der Upload in das
Aktenregal einer Analyse prüft den Zugriff auf den Mandanten der Analyse, die
Mandantengleichheit, den Archivstatus und das Schreibrecht
(`RISK-ARCHIVE-SNAPSHOT-001`). Ein Mitarbeiter mit Mandantenzugriff ohne
Schreibrecht an der Subsumtion kann dort deshalb nicht mehr hochladen.

Die Workflow-Auswertung zählt seit dem 28. Dezember 2026 nur Vorgänge zugänglicher
Mandanten. Vorher nannte ihre Spalte „Engpass-Schritt“ allen Mitarbeitenden den Titel
eines Schritts aus der ganzen Kanzlei, auch den frei eingegebenen Titel eines
Einzelschritts bei einem vertraulichen Mandanten.

### Prüferkonten (Nachtrag 17. Dezember 2026, F6 der fibu-Anbindung)

Prüferkonten (`staff_user.account_kind = FIBU_AUDITOR`, `FIBU-AKTEUR-001`) melden
sich über die Staff-Anmeldung an und sind aktive Konten, haben aber weder Rollen
noch Einzelrechte noch eine Staff-Sitzung. Bis F6 fragten Listen, Auswahlen und
Empfängermengen nur `active` und den Tenant ab, und die zentrale Policy ließ im
Modus OPEN bei nicht vertraulichen Mandanten jedes aktive Konto zu. Seit F6
nimmt jede solche Abfrage die Bedingung `NUR_PERSONAL`
(`packages/db/src/staff-client-access.ts`, Kontoart `STAFF`) in ihr `where` auf:
die Einzel- und Sammelprüfung der Policy, die Auswahlprüfung
`assertStaffInTenant`, die Personenauswahl des Mandanten-Cockpits, der
Subsumtion, des Kalenders, der Abwesenheiten, der Telefonnotizen, der Workflows
und der Portal-Terminanfrage sowie die Personenlisten und Zuständigkeiten des
Tax-CMS (dort gehen ihre Namen auch nicht an den Dienst). Ausgenommen sind die
Benutzerverwaltung, Anmeldung und Sitzung sowie die reine Namensauflösung schon
gespeicherter IDs; der Struktur-Guard `personenlisten-nur-personal.test.ts`
führt die Einstiege und die begründeten Ausnahmen.

## Bekannte Abweichungen und Grenzen

Bei der Nachprüfung erlaubten die Web-Einzelprüfungen ADMIN und PARTNER den
sofortigen Erfolg auch für eine fehlende Mandanten-ID. Ein Unit-Test setzte
diesen Kurzschluss ausdrücklich voraus. Dies widersprach dem Katalogeintrag
zum fehlenden Ziel. Die Prüfung verlangt jetzt einen im Sitzungstenant
gefundenen Mandanten. Der Anforderungs-CSV-Export ignorierte außerdem Suche
und Mitarbeiterfilter der Oberfläche. Der Mandantenexport ignorierte sämtliche
Listenfilter. Berechtigte konnten dadurch mehr
Vorgänge exportieren, als die gefilterte Ansicht erwarten ließ.

Bei der UX-Nachprüfung am 14. September 2026 widersprach die Rechnungsanlage
dieser Policy: Ihre Auswahl lud alle aktiven Mandanten im Tenant, obwohl
die Schreibaktionen den Zugriff bereits gesondert prüften. Die Client-RLS
allein beschränkt auf den Tenant und verhinderte diese Namensanzeige nicht.
Der Auswahlfilter wurde ergänzt; Rollen, Zuständigkeiten und Aktionsrechte
wurden nicht erweitert. Ein negativer Gegenlauf ohne diesen Filter zeigt
die früheren unzulässigen Anzeigen mit echten PostgreSQL-Daten.

Keine bekannte Abweichung innerhalb der zentralen Wahrheitstabelle. Seit Dezember
2026 hält `mandantenzugriff-authz.test.ts` fest, welche Funktion welche Prüfung
aufruft, und meldet Einstiege mit Mandantenbezug ohne Prüfung. Er belegt nicht, dass
der richtige Mandant geprüft wird, dass die Prüfung vor dem Zugriff steht und dass
eine Ablehnung wirkt; das zeigen nur die Datenbanktests, die noch nicht für jede
Action bestehen. OPEN ist außerdem keine gesetzliche Freigabe sämtlicher
kanzleiinterner Zugriffe; die Kanzlei muss Modus, Vertraulichkeitsflags,
Beschäftigtenverpflichtung und Kollisionskontrollen organisatorisch festlegen.

Der Ausschluss der Prüferkonten hängt davon ab, dass jede Personenabfrage
`NUR_PERSONAL` trägt; der Struktur-Guard erkennt neue Abfragen, die nur nach
`active` filtern, aber keine anders formulierten. Das Mengengerüst der
Verfahrensdokumentation zählt Prüferkonten weiter als aktive Anmeldekonten; ob
sie dort getrennt auszuweisen sind, ist offen.

Bis zum 22. Dezember 2026 verlangte auch das Beenden eines laufenden Timers den
Mandantenzugriff, und ein Test schrieb das fest. Entfiel der Zugriff während des
Laufs, ließ sich der Eintrag nicht mehr beenden und kein neuer Timer starten,
auch keiner ohne Mandant.

Kanzleiweite Zahlen sehen nur Admin und Partner (Entscheidung der Kanzlei vom 28. Dezember 2026, ungeprüfter Entwurf). Für alle übrigen zählen die Kennzahlen zu
Anforderungen unter „Auswertungen“, die Vorgänge je Workflow-Vorlage und die Anfragen
je Formularvorlage nur Mandanten mit Zugriff. Bis dahin zählten diese drei Seiten auch
Vorgänge gesperrter Mandanten mit und ließen bei kleinen Zahlen erkennen, dass es
einen gibt.

Ebenfalls bis zum 22. Dezember 2026 nannte die Doppelwarnung der Schnellanlage den
Namen eines vertraulichen Mandanten auch Personen ohne Zugriff, sofern sie dessen
Rechnungs-E-Mail eingaben; das Onboarding prüfte auf Doppel überhaupt nicht. Ein
veraltetes Formular der Verwaltungsdaten konnte die Vertraulich-Markierung einer
anderen Person ohne Hinweis löschen. Die neutrale Warnung lässt weiterhin erkennen,
dass ein Treffer besteht; die Anlage eines Doppels wäre der größere Schaden.

„Letzte Aktivitäten“ zeigte bis zum 22. Dezember 2026 allen Mitarbeitenden die
jüngsten Audit-Ereignisse der ganzen Kanzlei, auch zu gesperrten und vertraulichen
Mandanten.

Die Datenbankfunktion `app.notification_staff_can_access_client` schließt Prüferkonten
(`FIBU_AUDITOR`) nicht aus, anders als die Anwendung (Befund SP-01 vom 27. Dezember 2026).
`regelgleichstand-db.test.ts` hält diese eine Abweichung fest. Für die meisten Tabellen
trennt die Datenbank außerdem nur nach Kanzlei; den Mandanten prüft dort allein die
Anwendung. `schutzklassen.ts` nennt die betroffenen Tabellen.

## Fachliche Prüffragen

- Ist OPEN für den konkreten Kanzleibetrieb und seine Datenarten angemessen?
- Welche Mandanten oder Sachverhalte müssen unabhängig von Zuständigkeiten vertraulich sein?
- Reichen die zwei zugriffsbegründenden Zuordnungsrollen aus?
- Soll ein ungültiges Setting weiterhin auf OPEN statt RESTRICTED fallen?
- Genügt es, dass kanzleiweite Anzahlen nur Admin und Partner sehen?

## Technische Nachweise

Widget- und Seitentests prüfen Status- und Mandantenfilter, die Verknüpfung zum
Einzelantrag und die Seitennavigation der offenen Stammdaten-Anträge.

Wahrheits- und Property-Tests belegen Admin-Override, OPEN, RESTRICTED,
Vertraulichkeit und Zuordnung. RBAC-Tests belegen Einzel- und Batchfilter. Sie
belegen weder die organisatorische Angemessenheit noch die vollständige
Abdeckung aller Call-Sites.

`mandantenzugriff-authz.test.ts` liest den Syntaxbaum; Kommentare und Strings zählen
nicht. `mandantenzugriff.bestand.txt` nennt je Funktion unter `apps/web/src` die
aufgerufenen Prüfungen, auch das Gate für ADMIN/PARTNER (`requireAdmin`). Entfällt
eine Prüfung oder kommt eine dazu, schlägt der Test fehl, bis die Datei bewusst
aktualisiert ist; im PR steht dann genau diese Zeile. Jede Server Action und jeder
Route-Handler, der Modelle mit Mandantenbezug berührt oder unter `clients/[id]` liegt,
muss eine Prüfung erreichen oder mit Grund in `mandantenzugriff.ausnahmen.ts` stehen
(Token-Abläufe, n8n-Rückkanal, eigene und kanzleiweite Datensätze, der laufende Timer).
Dafür genügt auch `requireAdmin`, im Portal die Sitzung; ob die Portalabfrage auf den
Mandanten der Sitzung begrenzt ist, prüft der Test nicht. Neue Seiten ohne Prüfung
meldet er nicht. Prüfungen ohne `await` und verworfene Ja/Nein-Ergebnisse meldet er
ebenfalls. Für Routen außerhalb von `api/staff` und `api/portal` nennt der Bestand auch
Token-, Signatur- und Sitzungsprüfung samt den Abbrüchen des Handlers.

Route-Regressionen führen den DOCX- und PDF-Download mit chinesischen und
kyrillischen Titelzeichen durch die echte `NextResponse`-/`Headers`-Erzeugung
und den gemeinsamen Dateinamen-Sanitizer. Ein zusätzlicher Titel prüft ein
Supplementary-Unicode-Zeichen an der Längengrenze. Sie prüfen Originalbytes,
Inhaltstyp, internationalen Dateinamen und Audit-Ereignis sowie die Abweisung
eines fremden URL-Mandanten und einer vertraulichen Analyse ohne Schreibrecht.
Renderer, Datenbank und Authentifizierung sind in diesen Transporttests
ersetzt; die zentralen Berechtigungs- und RLS-Tests bleiben zusätzlich nötig.

Die PostgreSQL-Regression in `invoice-selection-db.test.tsx` prüft
Administrator- und Partnerzugriffe mit der App-Rolle für vorhandene
vertrauliche, fremde und fehlende Mandanten. Sie ruft außerdem den CSV-Endpunkt
mit Anforderungstiteln verschiedener Mandanten auf, prüft die tatsächliche
Reihenfolge sowie den Ausschluss durch Status, Suchbegriff, Vertraulichkeit
und Mitarbeiterzuständigkeit.
Für die Mandanten-CSV prüft dieselbe Suite auch Aktivierung, Rechtsform,
Onboarding und widersprüchliche Filterauswahlen mit echten Datensätzen.
Seitentests prüfen bei überhöhter Seitenzahl und leeren Treffermengen den
tatsächlich abgefragten Offset. Seitendaten und Trefferzahl werden unter
demselben Datenbanksnapshot gelesen.

SSR-Tests der Rechnungsanlage prüfen die tatsächliche zentrale Policy,
Moduswahl und Aufnahmeberechtigung. Fünf zusätzliche Tests führen die echte
Seitenabfrage mit der PostgreSQL-App-Rolle aus: beide Rechnungsmodi ohne
Zuständigkeit, gezielte Hauptbearbeiterzuordnung, OPEN mit Vertraulichkeitsflag
und Admin-Override. Authentifizierung und nachgelagerte Eingabeformulare sind
in diesen isolierten Tests ersetzt; Auswahlabfrage, Policy und RLS sind echt.

Der Datenbanktest läuft mit `DB_TESTS=1`, in CI verpflichtend im `db`-Job im
Glob-Schritt der Web-DB-Suiten nach den Migrationen; das Protokoll wird als `testbericht-web-db.log`
archiviert. Ungültige oder fehlende Datenbank-URLs führen bei aktiviertem Test
zum Fehler. Der Unit-Lauf im Job `unit-tests` schließt `*-db.test.ts(x)` aus; mit
`CI=true` scheitert die Datei ohne Opt-in, statt übersprungen zu werden. Ein
regulärer Test (`db-suites-ci.test.mjs`) prüft die verbindliche CI-Zuordnung, das Opt-in und die
Logarchivierung.

Die Regressionen `page-access.test.tsx`, `route-analysis-access.test.ts`,
`coverage.test.ts` und `top-clients-access.test.ts` scheiterten vor der
Korrektur und bestehen danach. `top-clients-db.test.ts` prüft die Auswertung
gegen PostgreSQL für OPEN und RESTRICTED, `workflows/stats/__tests__/page-db.test.tsx`
ebenso die Workflow-Auswertung.

Seit F6 prüft `nur-personal-db.test.ts` gegen PostgreSQL über die App-Rolle,
dass ein aktives Prüferkonto ohne Rollen im Modus OPEN bei einem nicht
vertraulichen Mandanten weder die Einzel- noch die Sammelprüfung besteht, von
`assertStaffInTenant` abgewiesen wird und in den Auswahllisten des
Mandanten-Cockpits, der Portal-Terminanfrage und des Tax-CMS fehlt; Personen der
Kanzlei bleiben (Gegenprobe). `personenlisten-nur-personal.test.ts` prüft als
Struktur-Guard die Anzahl der Bedingungen je Einstieg und findet neue Abfragen
nur nach `active`; die Tests der Tax-CMS-Personenlisten und der Terminanfrage
prüfen die Bedingung im `where`.

`mandantenanlage-db.test.ts` führt Schnellanlage und Onboarding mit den echten
Actions gegen PostgreSQL aus: gleiche Doppelwarnung auf beiden Wegen, kein Name bei
einem vertraulichen Treffer, Name bei eigenem Zugriff. `stammdaten-db.test.tsx`
prüft, dass ein veraltetes oder gleichzeitig abgesendetes Formular Vertraulichkeit,
Notiz und Zuständigkeiten nicht zurücksetzt.

`recent-activity-db.test.ts` prüft gegen PostgreSQL, dass Ereignisse gesperrter
Mandanten für Mitarbeitende fehlen und für die Leitung erscheinen.
`audit-client-scope-coverage.test.ts` meldet jede protokollierte Ressourcenart, die
in `client-scope.ts` keiner Liste zugeordnet ist. `listenzaehler-db.test.tsx` prüft,
dass die Zähler der Listen Papierkorb, ehemalige Kontakte und nicht zugängliche
Folgetickets auslassen.

Die Zugriffsfälle unter `apps/web/src/__tests__/zugriffsfaelle/` rufen jede Server Action mit
Mandantenbezug als nicht zuständige Person für einen vertraulichen Mandanten auf, mit der
App-Rolle und gegen PostgreSQL. Verlangt werden eine Ablehnung, kein Schreibzugriff und kein
Audit-Eintrag, auch wenn in der Anfrage die Mandanten-ID fehlt. Actions der Leitung prüft derselbe Aufbau auf die Rolle. Ob fibu und Tax-CMS
eigene IDs fremder Mandanten abweisen, prüfen nur diese Dienste; Portal-Actions sind nicht
enthalten.

`regelgleichstand-db.test.ts` beurteilt 288 Kombinationen aus Modus, Vertraulichkeit, Rolle,
Kontoart und Zuständigkeit mit den TypeScript-Fassungen und der Datenbankfunktion.
`bedingungen.test.ts` prüft, dass Abfragen mit einer Bedingung ohne Wert (`undefined`)
abgewiesen werden, statt ohne diese Bedingung zu laufen.
