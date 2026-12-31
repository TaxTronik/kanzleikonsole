---
id: ACCESS-SEARCH-SCOPE-001
title: Suche auf aktuell autorisierte Metadaten begrenzen
domain: mandat-und-zugriff
rule_type: product_rule
jurisdiction: EU/DE
validity:
  valid_from: null
  valid_until: null
professional_owner_role: Datenschutzverantwortliche Kanzlei
professional_review:
  status: unreviewed
  reviewer: null
  reviewed_at: null
  reviewed_content_hash: null
implementation:
  status: partial
  summary: >-
    Inbox-Listen und -Suche verwenden denselben Tenant-, Mandanten-, Kontakt-,
    Feature- und Staff-Permission-Scope wie der direkte Objektzugriff und suchen
    nur freigegebene Metadaten. Im Portal sind dies Betreff und der bereits
    sichtbare Mandantenname; interne DATEV-/Addison-Nummern bleiben Staff-only.
    Ein vollständiger automatisierter Nachweis für
    alle Suchoberflächen und den anschließenden Deep-Link-Zugriff steht aus.
sources:
  - kind: product_documentation
    citation: Zugriffsschutz, autorisierungsidentische Suche
    path: docs/development/module/zugriffsschutz.md
    checked_at: '2026-09-01'
    primary: true
  - kind: product_documentation
    citation: Sicherer Mandantenposteingang, Metadatensuche
    path: docs/development/module/portal-inbox.md
    checked_at: '2026-09-01'
    primary: false
code_refs:
  - apps/web/src/components/recent-clients.tsx
  - apps/web/src/components/saved-views.tsx
  - apps/web/src/components/use-browser-storage.ts
  - apps/web/src/lib/browser-data.ts
  - apps/web/src/app/staff/(protected)/tax-deadlines/page.tsx
  - apps/web/src/app/staff/(protected)/clients/page.tsx
  - apps/web/src/app/staff/(protected)/clients/[id]/page.tsx
  - apps/web/src/server/inbox/access.ts
  - apps/web/src/server/inbox/queries.ts
  - apps/web/src/server/inbox/search.ts
  - apps/web/src/app/portal/(protected)/requests/page.tsx
  - apps/web/src/app/api/staff/search/route.ts
  - apps/web/src/components/global-search.tsx
  - packages/db/prisma/schema.prisma
  - packages/db/prisma/migrations/20260901001000_portal_inbox/migration.sql
  - packages/db/prisma/migrations/20261007160200_portal_inbox_staff_search_candidates/migration.sql
  - packages/db/prisma/sql/functions/app.portal_inbox_staff_search_candidates(text,int4).sql
  - packages/db/prisma/migrations/20261012120000_portal_inbox_staff_search_recent/migration.sql
  - packages/db/prisma/sql/functions/app.portal_inbox_staff_search_candidates_v2(text,text,text,text,text,int4).sql
  - packages/db/prisma/migrations/20261012120200_portal_inbox_contact_search_candidates/migration.sql
  - packages/db/prisma/sql/functions/app.portal_inbox_contact_search_candidates(text,text,text,text,int4).sql
  - apps/web/src/app/portal/(protected)/inbox/page.tsx
  - apps/web/src/app/staff/(protected)/inbox/page.tsx
  - packages/db/src/like-pattern.ts
  - packages/db/prisma/migrations/20261222125000_search_terms_literal/migration.sql
  - apps/web/src/server/search/staff-candidates.ts
  - packages/db/prisma/migrations/20261228160600_kanzleisuche_nach_zugriff/migration.sql
  - packages/db/prisma/sql/functions/app.staff_search_candidates(text,text,int4,int4).sql
  - packages/db/prisma/migrations/20261230234600_auskunft_nur_zugaengliches/migration.sql
test_refs:
  - apps/web/src/app/staff/(protected)/tax-deadlines/__tests__/page-render.test.tsx
  - apps/e2e/tests/recent-clients-state.spec.ts
  - apps/e2e/tests/saved-views-state.spec.ts
  - apps/web/src/components/__tests__/browser-storage.test.tsx
  - apps/web/src/components/__tests__/browser-data.test.tsx
  - apps/e2e/tests/12-accessibility.spec.ts
  - packages/db/src/__tests__/portal-inbox-rls.test.ts
  - packages/db/src/__tests__/portal-inbox-staff-search-candidates.test.ts
  - packages/db/src/__tests__/portal-inbox-staff-search-candidates-v2.test.ts
  - packages/db/src/__tests__/portal-inbox-contact-search-candidates.test.ts
  - apps/web/src/server/inbox/__tests__/staff-search-db.test.ts
  - apps/web/src/server/inbox/__tests__/portal-search-db.test.ts
  - packages/db/src/__tests__/rls-cross-tenant.test.ts
  - apps/web/src/app/api/staff/search/__tests__/route.test.ts
  - apps/web/src/components/__tests__/global-search-a11y.test.tsx
  - apps/web/src/app/staff/(protected)/knowledge/__tests__/articles-db.test.tsx
  - apps/web/src/app/portal/(protected)/__tests__/list-ux.test.ts
  - apps/web/src/server/inbox/__tests__/queries.test.ts
  - apps/web/src/server/portal/__tests__/list-query.test.ts
  - packages/db/src/__tests__/like-pattern.test.ts
  - packages/db/src/__tests__/document-title-search-candidates.test.ts
  - apps/web/src/server/db/__tests__/suchbegriffe-db.test.tsx
  - apps/web/src/__tests__/suchbegriffe-guard.test.ts
  - packages/db/src/__tests__/staff-search-candidates.test.ts
  - apps/web/src/server/search/__tests__/staff-candidates.test.ts
  - packages/db/src/__tests__/angriff-personal-funktionen.test.ts
feature_refs:
  - docs/development/module/zugriffsschutz.md
  - docs/development/module/portal-inbox.md
related_rules:
  - ACCESS-TENANT-RLS-001
  - ACCESS-STAFF-PERMISSION-001
  - ACCESS-CLIENT-MODE-001
  - CLIENT-MANDATE-LIFECYCLE-001
  - PORTAL-INBOX-SUBMISSION-001
tags:
  - suche
  - metadaten
  - least-privilege
  - portal
---

# ACCESS-SEARCH-SCOPE-001 — Suche auf aktuell autorisierte Metadaten begrenzen

## Kurzfassung

Ein Suchtreffer darf nie mehr verraten als der aktuelle Akteur beim direkten
Öffnen des Objekts sehen dürfte. Suche, Filter, Trefferzähler, Sortierung und
Deep-Link verwenden deshalb denselben Tenant-, Mandanten-, Rollen-,
Einzelrechte-, Kontakt-, Feature- und Lebenszyklus-Scope wie das Zielobjekt.

## Wann gilt die Regel?

Die Regel gilt für Portal- und Kanzleisuche sowie listenartige Filter, sobald
sie tenant-, mandanten- oder personenbezogene Objekte auffindbar machen. Der
aktuelle Inbox-Scope umfasst Betreff, Themenkategorie, Status und Zuständigkeit.
Im Portal kommt nur der sichtbare Mandantenname hinzu; interne DATEV-/Addison-
Kennungen sind dort auch als Trefferorakel ausgeschlossen. Nachrichtentext,
Dateiname und Anlageninhalt sind keine Suchfelder.

## Benötigte Angaben

- aktueller Tenant und authentifizierter Akteur
- für Portalakteure die aktive Kontakt- und Mandantenzuordnung
- für Staff der aktuelle Mandantenzugriff und alle verlangten Einzelrechte
- Feature- und Modulstatus
- ausdrücklich für die jeweilige Suche freigegebene Metadatenfelder
- dieselbe Objekt-ID für Treffer und anschließende Detailautorisierung

## Entscheidungslogik

| Wenn                                            | Dann                                                                                                 | Begründung                                                                |
| ----------------------------------------------- | ---------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------- |
| kein gültiger Akteurkontext                     | keine Treffer liefern                                                                                | fail-closed                                                               |
| Objekt wäre beim direkten Öffnen nicht sichtbar | weder Treffer noch Zähler oder Snippet liefern                                                       | Suche darf kein Existenzorakel sein                                       |
| Portal-Kontakt sucht Inbox                      | ausschließlich abgesendete Threads des eigenen Mandanten durchsuchen                                 | keine kontaktfremden Drafts oder Mandate                                  |
| Staff sucht Inbox                               | `PORTAL_INBOX_MANAGE` und aktuellen Mandantenzugriff verlangen                                       | kumulative Gates                                                          |
| Portal-Inbox-Suchbegriff vorhanden              | nur Betreff und sichtbaren Mandantennamen vergleichen                                                | weder Kommunikationsinhaltsindex noch Orakel für interne Kanzleikennungen |
| Staff-Inbox-Suchbegriff vorhanden               | Betreff, Mandantenname und im berechtigten Staff-Scope verwendete DATEV-/Addison-Kennung vergleichen | interne Kennungen bleiben kanzleiintern                                   |
| Treffer wird geöffnet                           | Autorisierung erneut gegen den aktuellen Datenstand prüfen                                           | Rechte können zwischen Suche und Klick entzogen werden                    |
| Feature oder Modul wird deaktiviert             | Treffer sofort ausblenden                                                                            | Navigation ist kein Zugriffsgate                                          |

## Ausnahmen und Grenzfälle

Die Suche ist keine Vollständigkeitsgarantie. Begrenzung, Paginierung,
Normalisierung und Indexlatenz können zulässige Treffer auslassen, dürfen aber
keine unzulässigen Treffer hinzufügen. Treffertexte und Zähler können bereits
Vertraulichkeit verletzen; sie unterliegen demselben Scope wie das Zielobjekt.

Die Inbox führt in Version 0.3 keinen Volltextindex für Nachrichtentexte,
Anlagenbytes, OCR-Texte oder Scannerdiagnosen ein. Suchbegriffe werden nicht in
Auditereignisse, Benachrichtigungstitel oder gewöhnliche Logs kopiert.

## Beispiele

### Normalfall

Ein Mitarbeiter mit `PORTAL_INBOX_MANAGE` sucht nach einem Betreff. Er erhält
nur Threads von Mandanten, die er nach der aktuellen OPEN-/RESTRICTED-/
Vertraulich-Policy öffnen darf. Nach Entzug des Mandantenzugriffs liefert die
Suche keinen Treffer mehr und der alte Deep-Link scheitert ebenfalls.

### Grenzfall

Ein aktiver Portal-Kontakt kennt den Betreff eines fremden Mandanten. Die Suche
liefert weder den Thread noch einen positiven Zähler. Ein offener Uploadbatch
eines anderen Kontakts desselben Mandanten bleibt ebenfalls unsichtbar.

## Umsetzung in TaxTronik

Die Kanzleisuche und die Suche der Wissensdatenbank liefern auch
unveröffentlichte Wissensartikel und kennzeichnen sie als Entwurf. Die
Detailseite zeigt Entwürfe allen Kanzleikonten mit aktivem Modul; Treffer und
direkter Aufruf haben damit denselben Scope. Als Leitfaden verknüpfen lassen
sich weiterhin nur veröffentlichte Artikel (KNOWLEDGE-CONTEXT-001).

Der Tagesdialog im Steuerkalender zeigt die weiteren Gruppen aus derselben
gefilterten Monatsabfrage. Die Links zur Gruppenansicht übernehmen den
gewählten Mandantenbereich und den Suchbegriff.

Die Navigationshilfe „Zuletzt“ speichert ausschließlich Mandanten-IDs in einem
versionierten, tenant- und mitarbeitergebundenen Browser-Schlüssel. Alte,
ungebundene Einträge mit gespeicherten Namen werden verworfen. Angezeigt werden
nur IDs aus dem aktuellen autorisierten Serverergebnis, mit dessen aktuellen
Namen. Eine leere, gefilterte oder paginierte Serverliste kann Einträge
ausblenden; sie löscht die übrige Besuchshistorie nicht. Der Browsercache
begründet weder Sichtbarkeit noch Zugriff auf eine Mandantenakte.

Auch benannte Suchansichten speichern Namen und Query-Strings ausschließlich
in einem versionierten Tenant-/Mitarbeiter-Schlüssel. Ein Kontowechsel zeigt
keine Ansichten des vorherigen Kontos an. Ungebundene Altbestände werden ohne
Übernahme geleert, da ihre Urheberschaft nicht rekonstruierbar ist. Beschädigte
Einträge werden verworfen. Suchansichten sind persönliche Filtervorlagen;
der erneute Seitenaufruf prüft die aktuelle serverseitige Berechtigung.
Beide Einträge bleiben beim Abmelden erhalten; alle nicht ausdrücklich
ausgenommenen Angaben im Browser fallen dabei weg (`lib/browser-data.ts`).

Beim Bestätigen des Ansichtsnamens liest der Browser den aktuellen Stand des
Kontos erneut. So bleibt eine zwischen Öffnen und Bestätigen des Dialogs in
einem anderen Tab gespeicherte Ansicht mit anderem Namen erhalten. Schlägt das
Schreiben wegen voller Browser-Speicherquote fehl, hält der laufende Tab die
Einstellung im Arbeitsspeicher. Ein geänderter persistierter Wert hat Vorrang,
sobald der Tab ihn liest.

Die Kopfzeile der Mandantenliste ordnet Titel und Aktionen auf schmalen
Bildschirmen untereinander an; die Aktionsgruppe kann umbrechen. Diese reine
Darstellungsänderung belässt Suchfilter, Trefferzähler, Aktionsziele,
Erstellberechtigung und die autorisierte Quelle der „Zuletzt“-Einträge unverändert.

Inbox-Abfragen setzen Tenant und Mandant explizit, prüfen das opt-in Feature und
verwenden RLS als zusätzlichen Backstop. Staff-Listen kombinieren
`accessibleClientsWhereFor` mit aktivem Mandat; Detailabfragen prüfen den
Mandantenzugriff erneut. Die Portal-Policy bindet abgesendete Threads an einen
aktiven Kontakt desselben Mandanten und offene Batches ausschließlich an ihren
Ersteller.

Der einzige Inbox-Trigramindex liegt auf `portal_inbox_thread.subject`. Auf
`portal_inbox_message.body` existiert bewusst weder ein Trigram-/GIN- noch ein
anderer globaler Inhaltsindex. Status, Topic, Zuständigkeit und Zeit besitzen
normale Scope-Indizes; diese ändern keine Sichtbarkeitsentscheidung.

Unter RLS darf PostgreSQL die Teilstringsuche nicht als Indexbedingung nutzen.
Die tenantweite Staff-Suche des Posteingangs wählt deshalb zuerst Kandidaten
aus: `app.portal_inbox_staff_search_candidates_v2` (SECURITY DEFINER, Tenant
und Bearbeiter für „Meine Arbeit“ ausschließlich aus dem Transaktionskontext)
sucht mit demselben Muster in denselben Feldern über den Trigramindex, wendet
dieselben Listenfilter und die Bedingungen der Staff-Policy an
(Kanzleiperson, `PORTAL_INBOX_MANAGE`, Mandantenzugriff) und liefert die 500
zuletzt aktiven sichtbaren Treffer. Die Liste lädt genau diese Threads unter
RLS mit allen Filtern, zählt höchstens 500, blättert per Keyset und zeigt bei
mehr Treffern „Mehr als 500 Treffer – Suche verfeinern“. Die Portalsuche wählt
über `app.portal_inbox_contact_search_candidates` vor (Mandant ausschließlich
aus dem Kontakt des Transaktionskontexts, nur Betreff und eigener
Mandantenname, Bedingungen der Kontakt-Policy, höchstens 500 Treffer mit
demselben Hinweis) und lädt die Kandidaten ebenfalls unter RLS. Suchfelder und
Autorisierungsscope ändern sich dadurch nicht; die Begrenzung lässt höchstens
ältere zulässige Treffer aus und wird angezeigt. Die Vorgängerfunktion
`app.portal_inbox_staff_search_candidates` bleibt bis zum Contract-Schritt
eines Folgerelease für das Image des Vorreleases bestehen.

Die Kanzleisuche wählt Mandanten, Anforderungen, Dokumente und Rechnungen über
`app.staff_search_candidates` vor. Seit dem 28. Dezember 2026 liefert die Funktion nur
Kennungen zugänglicher Mandanten (`ACCESS-CLIENT-MODE-001`) und Dokumente ohne Mandant,
vertrauliche davon nur der Leitung. Im Portal, für gesperrte Personen und Prüferkonten
liefert sie nichts. Vorher gab sie Kennungen aus der ganzen Kanzlei zurück; angezeigt
wurden sie nicht, weil die Anwendung danach filterte. Wer nur wenige Mandanten sieht,
findet bei häufigen Begriffen jetzt auch Treffer, die sonst hinter den ersten tausend
Kandidaten der Kanzlei lagen.
Die Kanzleisuche zeigt je Art höchstens fünf Treffer. Sie sucht einen mehr und
sagt in der Liste und im Live-Status, wenn es weitere gibt (`limited`).

Suchbegriffe gelten wörtlich: `%`, `_` und der umgekehrte Schrägstrich sind keine
Platzhalter. Prisma maskiert sie nicht; alle Textfilter entstehen deshalb über
`packages/db/src/like-pattern.ts`. Die Vorauswahlfunktionen maskieren seit der
Migration `20261222125000_search_terms_literal` gleich. Aus der Adresse kommt der
Begriff nur über `searchTerm` (`lib/list-page.ts`): Bei doppeltem Parameter gilt der
erste Wert, Nullbytes entfallen.

Die Suchfelddefinition ist nach Oberfläche getrennt. Portalabfragen enthalten
nur Betreff und Mandantenname. DATEV- und Addison-Nummern werden ausschließlich
der Staff-Abfrage hinzugefügt und können im Portal weder Treffer noch Zähler
beeinflussen.

Ungeprüfter Entwurf (29. Dezember 2026): Beide Vorauswahlfunktionen für Dokumente wenden die
Bedingungen der Tabelle selbst an, auch für Lohnunterlagen, vertrauliche Analysen und
Übergabeakten, und antworten keinem Prüferkonto. Zuvor filterte bei der Kanzleisuche erst die
Anwendung die Treffer; die Vorauswahl nannte die Kennungen und verbrauchte Plätze der Seite.

## Bekannte Abweichungen und Grenzen

Die DB- und Query-Grenzen des Inbox-Moduls sowie der getrennte
Suchfeld-Vertragstest sind vorhanden. Ein vollständiger automatisierter
Vertragstest über Portal- und Staff-HTTP-Oberflächen,
Trefferzähler, Rechteentzug, Modul-Aus und Deep-Link fehlt noch. Die allgemeine
Kanzleisuche besitzt eigene Kategorien; ihre Aufnahme in diese Regel verlangt
je Kategorie eine gesonderte Scope-Inventur. Nachrichtenvolltextsuche ist kein
Bestandteil von Version 0.3.

Bis zum 22. Dezember 2026 wirkten `%` und `_` in den meisten Suchfeldern als
Platzhalter: `kunde_1` traf auch „Kunde 21“, ein einzelnes `%` jeden Eintrag. Die
Treffer blieben dabei im erlaubten Scope.

## Fachliche Prüffragen

- Welche Metadaten dürfen je Suchoberfläche überhaupt als Treffer erscheinen?
- Sind Mandantenname und externe Ordnungsnummern für jeden berechtigten Staff-Scope erforderlich?
- Wie werden Such- und Deep-Link-Rechteentzug gemeinsam getestet?
- Welche Protokollierung ist für Missbrauchserkennung nötig, ohne Suchbegriffe unnötig zu speichern?
- Welche zukünftigen Inhaltsindizes würden eine neue Datenschutz- und Berechtigungsprüfung auslösen?

## Technische Nachweise

`staff-search-db.test.ts` und `portal-search-db.test.ts` prüfen Treffer, Reihenfolge
und Grenze der Posteingangssuche gegen PostgreSQL. Sie zählen auch die Zugriffsprüfungen:
Seit dem 28. Dezember 2026 fragt die Policy einmal je Anweisung, die Kandidatensuche
höchstens einmal je Mandant.

`articles-db.test.tsx` prüft gegen PostgreSQL für Leitung und Mitarbeit, dass
Übersicht, Suche und Kanzleisuche zum Entwurf führen und die Detailseite ihn
öffnet.

Der Seitentest für den Steuerkalender prüft den Mandantenzugriffsfilter der
Monatsabfrage und die Weitergabe von Bereich und Suchtext an den Gruppenlink
auch beim Öffnen der fünften Gruppe im Tagesdialog.

`recent-clients-state.spec.ts` prüft im echten Browser die Ablösung alter
Namenscaches, Tenant-/Mitarbeiterwechsel, ausschließlich gespeicherte IDs,
aktuelle Namen sowie leere oder eingeschränkte Serverlisten. Die Prüfung
simuliert die bereits autorisierte Serverliste; sie ersetzt keinen
serverseitigen RLS- oder Detailzugriffstest.

`saved-views-state.spec.ts` prüft mit echter Komponente und Browser-Storage
die getrennte Speicherung und Anzeige von Ansichtsname und Suchbegriffen,
Tenant-/Mitarbeiterwechsel, Altbestandsbereinigung, Wiederaufruf der eigenen
Ansichten und beschädigte Einträge. Die Navigation wird als UI-Grenze
simuliert; dieser Test ersetzt keine serverseitige Suchautorisierung.

Ein weiterer Fall derselben Spec öffnet zwei Chromium-Tabs und prüft nach
beiden Speichervorgängen, dass beide Ansichten in beiden Tabs sichtbar sind.
`browser-storage.test.tsx` prüft das Lesen bei voller Speicherquote, die
Übernahme einer fremden Tab-Änderung und das erneute erfolgreiche Speichern.

`12-accessibility.spec.ts` verlangt beim Aufruf der Mandantenliste eine
erfolgreiche Antwort auf der angeforderten Route. Bei 320 Pixeln prüft die
Browserregression zusätzlich zur Dokumentwurzel die Breite sichtbarer
Hauptbereiche, damit seitlich ausgelagerte Kopfaktionen erkannt werden.
Dieser Darstellungsnachweis ersetzt keine Autorisierungsprüfung.

`suchbegriffe-db.test.tsx` prüft an neun Einstiegen gegen PostgreSQL, dass
`50%G`, `kunde_1` und ein Pfad mit umgekehrtem Schrägstrich nur wörtliche Treffer
liefern, und an acht Seiten doppelte Parameter und Nullbytes in der Adresse.
`suchbegriffe-guard.test.ts` meldet jeden Textfilter, der an der gemeinsamen
Maskierung vorbei entsteht, und jeden Suchbegriff, der `searchTerm` umgeht.

`staff-search-candidates.test.ts` vergleicht die Kandidaten der Kanzleisuche je Kategorie
mit dem Zugriff in OPEN und RESTRICTED für Leitung, zuständige Personen und Vertretung und
prüft, dass gesperrte Personen, Prüferkonten, Kontakte und Systemprozesse nichts erhalten.

RLS-Tests belegen Cross-Tenant-, Cross-Client-, Kontakt- und Staff-Permission-
Grenzen sowie sofortigen Rechteentzug. Der Query-Test belegt, dass Portal und
Staff unterschiedliche erlaubte Metadatenfelder verwenden und interne
Kanzleikennungen nicht im Portal-Where erscheinen. Die Portal-Listentests
belegen die stabile 25er-URL-Paginierung, begrenzte Suchparameter und die
vollständigen Sichtbarkeitsfilter der drei migrierten Portalquellen. Diese
Nachweise sind weder eine fachliche Suchvollständigkeit noch eine allgemeine
Datenschutzfreigabe.
