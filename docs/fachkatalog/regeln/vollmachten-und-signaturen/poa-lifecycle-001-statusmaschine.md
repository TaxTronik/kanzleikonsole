---
id: POA-LIFECYCLE-001
title: Vollmachten kontrolliert durch DRAFT, SENT, SIGNED, REVOKED und EXPIRED führen
domain: vollmachten-und-signaturen
rule_type: product_rule
jurisdiction: EU/DE
validity:
  valid_from: null
  valid_until: null
professional_owner_role: Berufsträger Vollmachten und Kanzleiorganisation
professional_review:
  status: unreviewed
  reviewer: null
  reviewed_at: null
  reviewed_content_hash: null
implementation:
  status: implemented
  summary: >-
    Datenbanktrigger und Actions erzwingen die technische Statusmaschine von
    DRAFT über SENT zu SIGNED sowie REVOKED oder EXPIRED. Der Ablaufworker
    behandelt nur signierte Vollmachten. Ablaufstatus, Evidence und vorhandene
    Empfängerhinweise werden gemeinsam committed; fehlende Empfänger verhindern
    den technischen Ablaufstatus nicht.
sources:
  - kind: product_documentation
    citation: Feature-Katalog, Vollmachten und Statusmaschine
    path: FEATURES.md
    checked_at: '2026-08-24'
    primary: true
  - kind: product_documentation
    citation: ADR 0009, elektronischer Vollmachtsnachweis via Token und E-Mail-Code
    path: docs/adr/0009-eidas-aes-via-token-und-otp.md
    checked_at: '2026-08-24'
    primary: false
  - kind: official_law
    citation: § 167 BGB, Erteilung der Vollmacht
    url: https://www.gesetze-im-internet.de/bgb/__167.html
    checked_at: '2026-08-24'
    primary: false
  - kind: official_law
    citation: § 168 BGB, Erlöschen der Vollmacht
    url: https://www.gesetze-im-internet.de/bgb/__168.html
    checked_at: '2026-08-24'
    primary: false
code_refs:
  - apps/web/src/app/staff/(protected)/poa/new/page.tsx
  - apps/web/src/app/staff/(protected)/poa/new/form.tsx
  - apps/web/src/app/staff/(protected)/poa/actions.ts
  - apps/web/src/app/poa/sign/actions.ts
  - apps/web/src/server/poa/signing-link.ts
  - apps/worker/src/jobs/poa-expiry-check.ts
  - packages/db/prisma/schema.prisma
  - packages/db/prisma/migrations/20260801003600_poa_signing_snapshot/migration.sql
  - apps/web/src/server/poa/create-poa.ts
  - apps/web/src/server/poa/send-for-signature.ts
  - apps/web/src/server/poa/revoke-poa.ts
  - packages/db/prisma/migrations/20261222102002_poa_signed_portal_notification/migration.sql
  - packages/db/prisma/migrations/20261222114003_poa_signed_recipient_fallback/migration.sql
  - packages/db/prisma/migrations/20261228130000_festschreibung_abweichungen/migration.sql
  - packages/db/prisma/migrations/20261228130600_vollmacht_festschreibung/migration.sql
  - packages/db/prisma/migrations/20261231220000_vollmacht_link_im_portal/migration.sql
  - packages/db/prisma/migrations/20261231220100_vollmacht_code_im_worker/migration.sql
  - packages/db/prisma/migrations/20261231220200_vollmacht_unterschrift_im_portal/migration.sql
  - packages/db/prisma/migrations/20261231220300_vollmacht_ohne_kontaktzugriff/migration.sql
  - packages/db/prisma/sql/functions/app.poa_protect_integrity().sql
test_refs:
  - apps/web/src/app/staff/(protected)/poa/__tests__/client-context.test.tsx
  - apps/worker/src/jobs/__tests__/poa-expiry-atomicity.test.ts
  - apps/web/src/app/staff/(protected)/poa/__tests__/actions.test.ts
  - apps/worker/src/jobs/__tests__/poa-expiry-check.test.ts
  - apps/worker/src/jobs/__tests__/poa-expiry-check-db.test.ts
  - packages/db/src/__tests__/poa-signing-integrity.test.ts
  - apps/web/src/server/poa/__tests__/poa-services-db.test.ts
  - apps/web/src/app/staff/(protected)/poa/__tests__/sign-contact-db.test.ts
  - apps/web/src/server/poa/__tests__/signing-link-db.test.ts
  - packages/db/src/__tests__/festschreibung-spalten.test.ts
  - packages/db/src/__tests__/festschreibung-regeln.test.ts
feature_refs:
  - docs/development/module/vollmachten-ablauf.md
  - FEATURES.md
  - docs/adr/0009-eidas-aes-via-token-und-otp.md
related_rules:
  - POA-SIGNING-SNAPSHOT-001
  - POA-SIGNING-CONFIRMATION-001
  - POA-SIGNER-RETENTION-001
  - ACCESS-NOTIFICATION-RECIPIENT-001
  - CLIENT-MANDATE-LIFECYCLE-001
tags:
  - vollmacht
  - statusmaschine
  - widerruf
  - ablauf
---

# POA-LIFECYCLE-001 — Vollmachten kontrolliert durch DRAFT, SENT, SIGNED, REVOKED und EXPIRED führen

## Kurzfassung

TaxTronik führt Vollmachten in einer technischen Statusmaschine. Ein Entwurf
wird versandt, eine versandte Vollmacht kann nach erfolgreichem
Bestätigungsprozess signiert werden, und DRAFT, SENT oder SIGNED können in den
vorgesehenen Grenzen widerrufen oder als abgelaufen markiert werden. REVOKED
und EXPIRED sind technische Endzustände.

Diese Zustände verwalten den Produktworkflow. Sie entscheiden nicht, wann eine
Vertretungsmacht materiell entsteht oder nach § 168 BGB beziehungsweise dem
zugrunde liegenden Rechtsverhältnis erlischt.

## Wann gilt die Regel?

Die Regel gilt für Vollmachtsdatensätze im TaxTronik-Modul vom Entwurf bis zum
technischen Endzustand. Der automatische Ablaufpfad gilt nur für `SIGNED`-
Vollmachten mit gesetztem `validUntil`. Eine außerhalb des Produkts erteilte,
widerrufene oder erloschene Vollmacht wird nicht automatisch erkannt.

## Benötigte Angaben

- Tenant, Mandant und Vollmachtsdatensatz
- aktueller Status
- Versand- und Bestätigungsdaten
- optionales `validFrom` und `validUntil`
- bei Widerruf Grund und serverseitiger Zeitpunkt
- aktive Hauptbearbeiter/Berufsträger oder ADMIN/PARTNER als Empfänger

## Entscheidungslogik

| Wenn                                                     | Dann                                                                                                                                  | Begründung                                 |
| -------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------ |
| Vollmacht wird angelegt                                  | Status DRAFT setzen                                                                                                                   | bearbeitbarer Ausgangszustand              |
| gültiger DRAFT wird erstmals versandt                    | Snapshot erzeugen, Versanddaten setzen und nach SENT wechseln                                                                         | Inhalt vor externer Bestätigung einfrieren |
| SENT wird erneut versandt                                | Zustand SENT beibehalten und begrenzten neuen Token ausgeben                                                                          | kontrollierter Ersatz eines Zugangslinks   |
| SENT wird mit gültigem Link, Code und Snapshot bestätigt | atomar nach SIGNED wechseln                                                                                                           | abgeschlossener technischer Nachweis       |
| DRAFT, SENT oder SIGNED wird berechtigt widerrufen       | Grund und DB-Zeit speichern, Token entkräften und nach REVOKED wechseln                                                               | expliziter technischer Endzustand          |
| SIGNED hat ein `validUntil` in den nächsten 30 Tagen     | zuständige Mitarbeiter benachrichtigen                                                                                                | Ablaufkontrolle                            |
| SIGNED liegt nach dem inklusiven `validUntil`-Tag        | Status nach EXPIRED wechseln, alte Hinweise auflösen und Evidence samt Hinweisen an vorhandene berechtigte Empfänger atomar schreiben | automatisierter Ablauf ab dem Folgetag     |
| Mandat ist beendet oder Mandant anonymisiert             | Ablaufstatus und Evidence weiterführen, keine Ablaufhinweise erzeugen                                                                 | kein neuer Handlungsbedarf ohne Mandat     |
| Status ist REVOKED oder EXPIRED                          | weiteren fachlichen Statuswechsel verweigern                                                                                          | terminaler technischer Zustand             |

## Ausnahmen und Grenzfälle

`validUntil` gilt im Worker einschließlich des angegebenen Tages; EXPIRED ist
erst am Folgetag fällig. Der Worker betrachtet nur SIGNED. Ein abgelaufener
DRAFT oder SENT kann nicht mehr regulär versandt beziehungsweise bestätigt
werden, erhält durch den Worker aber nicht automatisch den Status EXPIRED. Sind
weder aktuell berechtigte verantwortliche Mitarbeiter noch aktive ADMIN/PARTNER
vorhanden, werden Ablaufstatus und Evidence trotzdem geschrieben; es gibt in
diesem Fall keine persönliche Benachrichtigung. Zuständigkeiten bleiben
organisatorisch zu klären.

Hat die Kanzlei das Vollmachtsmodul ausgeschaltet (Vollmachtsmodus „Aus“), setzt
der Worker EXPIRED samt Evidence weiterhin; Ablaufwarnungen und Ablaufhinweise
entfallen, weil die verlinkte Seite gesperrt ist. Ebenso führt ein bereits
versandter Signaturlink weiterhin zu SIGNED samt Evidence, aber ohne Hinweis
`POA_SIGNED`.

Ungeprüfter Entwurf (22. Dezember 2026): Bei beendetem Mandat oder anonymisiertem
Mandanten entfallen Ablaufwarnung und Ablaufhinweis ebenfalls
(`CLIENT-MANDATE-LIFECYCLE-001`). EXPIRED und Evidence bleiben. Wird das Mandat
wieder aufgenommen, warnt der nächste Lauf vor einem noch bevorstehenden Ablauf.
Eine inzwischen abgelaufene Vollmacht löst keinen nachträglichen Hinweis aus.

## Beispiele

### Normalfall

Eine bis zum 30. September gültige SIGNED-Vollmacht bleibt am 30. September
gültig. Beim Lauf am 1. Oktober wechselt sie nach EXPIRED; der Statuswechsel
wird protokolliert und die zuständigen Mitarbeiter erhalten einen Hinweis.

### Grenzfall

Für eine abgelaufene SIGNED-Vollmacht gibt es weder berechtigte Verantwortliche
noch aktive ADMIN/PARTNER. Der Worker setzt den technischen Status EXPIRED und
protokolliert den Übergang. Eine persönliche Benachrichtigung entsteht nicht;
die Kanzlei muss die fehlende Zuständigkeit organisatorisch nachhalten.

## Umsetzung in TaxTronik

Für einen neuen Entwurf schlägt das Anlageformular den aktuellen Berliner Kalendertag als Gültigkeitsbeginn vor. Der Server liefert denselben bearbeitbaren Wert für das Markdown- und das PDF-Verfahren. Das optionale Gültigkeitsende bleibt eine gesonderte Eingabe.

Staff-Actions legen Entwürfe an, versenden und widerrufen; den Wechsel nach SIGNED vollzieht
allein `app.poa_signing_complete` an einem noch signierbaren SENT-Datensatz
(`POA-SIGNING-CONFIRMATION-001`).
Der Datenbanktrigger erlaubt nur die definierte Vorwärtsmatrix, friert
statusabhängige Felder ein und verlangt serverseitige Zeit- und
Nachweiskonsistenz. Nach dem Versand lässt er außerdem nur Status, Signaturweg,
Signatur und Widerruf zu; jede andere Spalte ist fest. Löschen kann die App-Rolle
Vollmachten nicht. Ein täglicher Worker prüft SIGNED-Vollmachten im
30-Tage-Fenster, warnt und setzt nach dem inklusiven Gültigkeitstag EXPIRED.

Die Kandidatenabfrage lädt nur Kennungen. Jeder Kandidat wird im Tenantkontext
gesperrt und danach erneut gelesen, einschließlich aktuellem Status und Datum.
Ein zwischenzeitlicher Widerruf erzeugt weder Warn- noch Ablaufhinweis. Der
gemeinsame Empfängerfilter prüft Aktivität und Mandantenzugriff; nur wenn keine
zuständige Person übrig bleibt, werden aktuelle ADMIN/PARTNER herangezogen.
Statuswechsel, Auflösung alter Warnungen, Evidence und sämtliche neuen Hinweise
liegen in derselben Transaktion. Ein fehlgeschlagener Hinweis rollt deshalb
auch EXPIRED zurück und lässt den nächsten Lauf den Vorgang erneut vollständig
bearbeiten. Ein verlorener Status-Claim schreibt keine Folgeereignisse.
Scheitert eine Vollmacht oder eine Kanzlei, bearbeitet der Lauf die übrigen
trotzdem und endet danach als Fehler; die automatische Wiederholung holt den
Rest nach.

Der Wechsel nach SIGNED meldet sich in derselben Transaktion bei der Person, die
die Vollmacht angelegt hat (`POA_SIGNED`). Das gilt seit dem 22. Dezember 2026
auch für Vollmachten mit ausgewähltem Ansprechpartner; zuvor wies die Datenbank
diesen Hinweis ab und die Vollmacht blieb SENT. Ist die anlegende Person nicht
mehr aktiv oder ohne Zugriff auf den Mandanten, geht der Hinweis an die
berechtigten Zuständigen, sonst an ADMIN/PARTNER und zuletzt an alle
Berechtigten (`ACCESS-NOTIFICATION-RECIPIENT-001`, ungeprüfter Entwurf). Seit dem 29. Dezember 2026 trifft der Abschluss diese Auswahl in der Datenbank und schreibt den Hinweis
selbst; Reihenfolge, Text und Ziel sind unverändert (ungeprüfter Entwurf).

## Bekannte Abweichungen und Grenzen

Die technische Statusmaschine selbst ist für den beschriebenen Produktworkflow
implementiert. Ohne ermittelbaren Empfänger entsteht weiterhin kein persönlicher
Hinweis; dies verhindert den technischen Ablaufstatus jedoch nicht.
Außerhalb von TaxTronik erklärte Widerrufe, der Fortbestand des
Grundverhältnisses und gesetzliche Erlöschensgründe werden nicht ermittelt.

`POA-LEGAL-VALIDITY-001` bleibt deshalb ein ausdrücklicher Scope-Ausschluss:
Die Software gibt keine Rechtsmeinung zu Erteilung, Vertretungsmacht,
Wirksamkeit, Fortbestand oder Form einer konkreten Vollmacht ab.

## Fachliche Prüffragen

- Welche Vollmachtstypen und externen Widerrufswege müssen organisatorisch abgeglichen werden?
- Wie werden Vollmachten ohne zuständigen Benachrichtigungsempfänger organisatorisch kontrolliert?
- Müssen DRAFT oder SENT nach Ablauf des Gültigkeitsdatums formal auf EXPIRED wechseln?
- Wer kontrolliert, ob das zugrunde liegende Rechtsverhältnis fortbesteht?
- Ist die Reihenfolge der Ersatzempfänger richtig, wenn die anlegende Person ausgeschieden ist?
- Soll die Kanzlei nach dem Mandatsende über auslaufende Vollmachten informiert
  werden, etwa um sie zu widerrufen oder zurückzugeben?

## Technische Nachweise

Der Formulartest öffnet beide Anlageverfahren am 31. Dezember um 23:15 UTC. Er prüft den vorgeschlagenen 1. Januar im serverseitigen HTML und im interaktiven Formular sowie die Übergabe eines manuell geänderten Gültigkeitsbeginns.

Ein ergänzender isolierter PostgreSQL-18-Test am 07.09.2026 belegt vier Fälle
mit echtem Worker-Prozessor und nativen Transaktionen: SQL-Fehler nach dem
Notification-Insert mit vollständigem Rollback und genau einmal erfolgreichem
Retry, Ablauf ohne aktive Empfänger sowie zwei über `pg_blocking_pids`
bestätigte Lockkonkurrenzen, nach denen ein inzwischen widerrufener Kandidat
keine Ablauf-/Warnhinweise mehr erzeugt. BullMQ-Start und externe Dienste
werden dabei abgefangen; das ist kein Nachweis eines Signaturverfahrens.

Action- und Datenbanktests belegen zulässige sowie verbotene Übergänge,
Widerrufszeit, Grund, Tokenentkräftung und atomaren Abschluss. Worker-Tests
belegen das inklusive Gültigkeitsdatum, Warnfenster, Evidence,
Benachrichtigungen und den Empfänger-leer-Grenzfall. Sie belegen keine
materiell-rechtliche Wirkung.

Die Regression `poa-expiry-atomicity.test.ts` reproduziert den früheren
Teilcommit bei fehlgeschlagenem Notification-Write mit einem transaktionalen
Testmodell und prüft Rollback, erfolgreichen Retry und anschließende Idempotenz.
Weitere Fälle belegen den Ablauf ohne Empfänger sowie das Verwerfen bereits
widerrufener Warn- und Ablaufkandidaten. Das Testmodell ersetzt keine zusätzliche
PostgreSQL-Abnahme der tatsächlichen Sperren.

`poa-expiry-check.test.ts` belegt, dass ein Fehler an einer Vollmacht oder
Kanzlei die übrigen nicht aufhält und der Lauf danach scheitert.
`poa-expiry-check-db.test.ts` prüft gegen PostgreSQL den Ablauf ohne Hinweis bei
ausgeschaltetem Vollmachtsmodul sowie Warnung und Ablauf bei laufendem, beendetem
und anonymisiertem Mandat, `sign-contact-db.test.ts` die Unterschrift ohne Hinweis
und den Hinweis an die Leitung bei ausgeschiedener anlegender Person, `signing-link-db.test.ts`
den Hinweis an die Betreuung und an alle Berechtigten.

`festschreibung-spalten.test.ts` versucht im jeweiligen Zustand jede Spalte zu ändern und
vergleicht das Ergebnis mit der Liste der zulässigen Änderungen. Die Probe ergänzt jede
Tabelle um eine Spalte, die keine Schutzfunktion kennt; auch sie muss fest sein.
`festschreibung-regeln.test.ts` prüft den gemeinsamen Vergleich und jede Spalte, die eine
Triggerfunktion nennt, gegen die Tabelle.
