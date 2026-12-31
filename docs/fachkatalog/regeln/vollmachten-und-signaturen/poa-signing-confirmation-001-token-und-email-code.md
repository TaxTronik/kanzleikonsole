---
id: POA-SIGNING-CONFIRMATION-001
title: Vollmachtsinhalt mit Magic-Link, E-Mail-Code und ausdrücklicher Zustimmung bestätigen
domain: vollmachten-und-signaturen
rule_type: product_rule
jurisdiction: EU/DE
validity:
  valid_from: null
  valid_until: null
professional_owner_role: Berufsträger Vollmachten und Datenschutz
professional_review:
  status: unreviewed
  reviewer: null
  reviewed_at: null
  reviewed_content_hash: null
implementation:
  status: implemented
  summary: >-
    TaxTronik verlangt einen gehashten 32-Byte-Linktoken, eine ausdrückliche
    Inhaltsbestätigung und einen kurzlebigen sechsstelligen E-Mail-Code.
    Link, Zähler und Code prüft die Datenbank; den Code erzeugt und versendet der
    Worker, das Portal sieht ihn erst bei der Eingabe. Der Abschluss schreibt Status
    und Evidence atomar, ist aber weder eine belastbare Identitätsfeststellung noch
    eine zugesagte AES oder QES.
sources:
  - kind: product_documentation
    citation: ADR 0009, elektronischer Vollmachtsnachweis via Token und E-Mail-Code
    path: docs/adr/0009-eidas-aes-via-token-und-otp.md
    checked_at: '2026-08-24'
    primary: true
  - kind: product_documentation
    citation: Feature-Katalog, Vollmachten
    path: FEATURES.md
    checked_at: '2026-08-24'
    primary: false
  - kind: official_law
    citation: Art. 25 und 26 eIDAS-Verordnung, konsolidierte Fassung
    url: https://eur-lex.europa.eu/legal-content/DE/TXT/?uri=CELEX%3A02014R0910-20241018
    checked_at: '2026-08-24'
    primary: false
  - kind: official_law
    citation: § 126a BGB, elektronische Form
    url: https://www.gesetze-im-internet.de/bgb/__126a.html
    checked_at: '2026-08-24'
    primary: false
  - kind: official_law
    citation: § 127 BGB, vereinbarte Form
    url: https://www.gesetze-im-internet.de/bgb/__127.html
    checked_at: '2026-08-24'
    primary: false
code_refs:
  - apps/web/src/app/staff/(protected)/poa/actions.ts
  - apps/web/src/app/poa/sign/actions.ts
  - apps/web/src/app/poa/sign/sign-flow.tsx
  - packages/db/prisma/migrations/20260801002800_iter103_poa_signed_content_binding/migration.sql
  - packages/db/prisma/migrations/20260801003600_poa_signing_snapshot/migration.sql
  - apps/web/src/server/poa/send-for-signature.ts
  - apps/web/src/server/poa/signing-token.ts
  - apps/web/src/server/auth/token-hash.ts
  - apps/web/src/server/poa/signing-link.ts
  - apps/web/src/app/poa/sign/document/route.ts
  - apps/web/src/server/rate-limit/index.ts
  - apps/worker/src/jobs/poa-signing-code.ts
  - apps/worker/src/worker-registry.ts
  - packages/config/src/job-queues.ts
  - packages/db/prisma/migrations/20261222102002_poa_signed_portal_notification/migration.sql
  - packages/db/prisma/migrations/20261222114003_poa_signed_recipient_fallback/migration.sql
  - packages/db/prisma/migrations/20261228170100_portal_enge_funktionen/migration.sql
  - packages/db/prisma/migrations/20261228170200_portal_schutztrigger/migration.sql
  - packages/db/prisma/migrations/20261231220000_vollmacht_link_im_portal/migration.sql
  - packages/db/prisma/migrations/20261231220100_vollmacht_code_im_worker/migration.sql
  - packages/db/prisma/migrations/20261231220200_vollmacht_unterschrift_im_portal/migration.sql
  - packages/db/prisma/migrations/20261231220300_vollmacht_ohne_kontaktzugriff/migration.sql
  - packages/db/prisma/sql/functions/app.poa_protect_integrity().sql
test_refs:
  - apps/web/src/app/staff/(protected)/poa/__tests__/actions.test.ts
  - apps/web/src/server/poa/__tests__/signing-link-db.test.ts
  - apps/web/src/server/poa/__tests__/signing-link.test.ts
  - apps/web/src/app/poa/sign/__tests__/actions.test.ts
  - apps/worker/src/jobs/__tests__/poa-signing-code.test.ts
  - apps/worker/src/jobs/__tests__/poa-signing-code-db.test.ts
  - apps/web/src/server/poa/__tests__/signing-snapshot.test.ts
  - packages/db/src/__tests__/poa-signing-integrity.test.ts
  - apps/web/src/server/poa/__tests__/poa-services-db.test.ts
  - apps/web/src/app/staff/(protected)/poa/__tests__/sign-contact-db.test.ts
  - apps/web/src/app/poa/sign/__tests__/sign-flow.test.tsx
  - apps/web/src/server/portal/__tests__/enge-funktionen-db.test.ts
feature_refs:
  - FEATURES.md
  - docs/adr/0009-eidas-aes-via-token-und-otp.md
related_rules:
  - POA-SIGNING-SNAPSHOT-001
  - POA-LIFECYCLE-001
  - POA-SIGNER-RETENTION-001
  - ACCESS-NOTIFICATION-RECIPIENT-001
tags:
  - vollmacht
  - magic-link
  - email-code
  - bestaetigung
---

# POA-SIGNING-CONFIRMATION-001 — Vollmachtsinhalt mit Magic-Link, E-Mail-Code und ausdrücklicher Zustimmung bestätigen

## Kurzfassung

TaxTronik stellt einen technischen elektronischen Bestätigungsprozess bereit:
Ein zufälliger Magic-Link öffnet die unveränderliche Vollmachtsfassung. Erst
nach ausdrücklicher Zustimmung wird ein kurzlebiger sechsstelliger Code an
dasselbe E-Mail-Postfach versandt; ein gültiger Code schließt den Vorgang
atomar ab.

Link und Code an dasselbe Postfach sind keine unabhängigen Faktoren. Der
Prozess wird deshalb nicht als belastbare Identitätsprüfung, fortgeschrittene
elektronische Signatur oder qualifizierte elektronische Signatur zugesagt.

## Wann gilt die Regel?

Die Regel gilt für den öffentlichen Bestätigungsweg einer zuvor versandten,
nicht widerrufenen und noch gültigen Vollmacht mit vollständigem Snapshot. Sie
gilt nicht für externe Signaturdienste, papiergebundene Vorgänge oder eine
rechtliche Prüfung von Identität, Vollmachtstyp und Form.

## Benötigte Angaben

- versandte Vollmacht und unveränderlicher Snapshot
- zufälliger Linktoken und dessen gespeicherter Hash
- hinterlegte Unterzeichner-E-Mail-Adresse
- ausdrückliche Zustimmung zum angezeigten Inhalt
- sechsstelliger E-Mail-Code und dessen Hash
- Ablaufzeiten und bisherige Fehlversuche
- serverseitig erfasster Zeitpunkt, IP-Adresse und User-Agent

## Entscheidungslogik

| Wenn                                                             | Dann                                                                                                      | Begründung                                            |
| ---------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------- | ----------------------------------------------------- |
| Vollmacht wird versandt                                          | 32 Byte Zufall erzeugen, nur Hash speichern und Link auf 72 Stunden begrenzen                             | Roh-Token nicht in der Datenbank ablegen              |
| Link ist ungültig, abgelaufen oder Vorgang nicht mehr signierbar | Inhalt und Codeanforderung verweigern                                                                     | keine Wiederverwendung außerhalb des Zustandsfensters |
| ausdrückliche Zustimmung fehlt                                   | keinen E-Mail-Code erzeugen                                                                               | bewusste Erklärung vor Codeversand verlangen          |
| Zustimmung liegt vor und Limits sind frei                        | sechsstelligen Code gehasht speichern, zehn Minuten gültig machen und an dasselbe Postfach senden         | kurzlebige zweite Bestätigungsstufe                   |
| E-Mail mit dem Code ist nicht zustellbar                         | Fehler melden, keinen Versand behaupten; bei unklarem Ausgang die Codeeingabe trotzdem anbieten           | kein Warten auf einen Code, den es nicht gibt         |
| Code wird eingegeben                                             | Eingabe zählen und festschreiben, erst danach vergleichen                                                 | Zurückrollen gibt keinen weiteren Versuch             |
| Code ist falsch                                                  | nach den Grenzen Link und Code entwerten                                                                  | Online-Ratenbegrenzung und Race-Schutz                |
| Link oder Code wurde während einer laufenden Anfrage ersetzt     | alten Schreibversuch verweigern; keinen Ersatzcode und keine Fehlversuche in den neuen Zustand übernehmen | wirksame Ablösung auch bei überlappenden Anfragen     |
| Code, Link, Snapshot und Zustand sind gültig                     | Signaturclaim atomar setzen, Status auf SIGNED wechseln und Evidence schreiben                            | kein Status ohne zugehörigen Nachweis                 |
| Vorgang wurde bereits abgeschlossen                              | erneuten Abschluss verweigern                                                                             | Einmaligkeit                                          |

## Ausnahmen und Grenzfälle

Für einen Code sind höchstens fünf Fehlversuche vorgesehen; über den
gesamten Link-Lebenszyklus sind höchstens 15 OTP-Fehlversuche und höchstens zehn
Codeausgaben innerhalb von 72 Stunden zugelassen. Allgemeine Rate-Limits
ergänzen diese Zustandsgrenzen. Ein kompromittiertes E-Mail-Postfach kann
jedoch sowohl Link als auch Code offenlegen. IP und User-Agent sind
Protokolldaten, keine sichere Personenidentifizierung.

## Beispiele

### Normalfall

Die Empfängerin öffnet den noch gültigen Link, sieht den Snapshot, bestätigt
ausdrücklich den Inhalt und gibt innerhalb von zehn Minuten den per E-Mail
erhaltenen Code ein. TaxTronik setzt Status und Evidence in einer Transaktion.

### Grenzfall

Eine andere Person hat Zugriff auf dasselbe Postfach und kann Link und Code
lesen. Der technische Ablauf kann dadurch erfolgreich sein, obwohl TaxTronik
die natürliche Person nicht belastbar identifiziert hat. Ob der Nachweis für
den konkreten Zweck genügt, muss ein Berufsträger außerhalb des Prozesses
beurteilen.

Der Portalzugang eines als Unterzeichner ausgewählten Ansprechpartners wird nach
dem Versand deaktiviert. Link, Code und Versandfassung bleiben gültig; die
Unterschrift ist möglich, bis die Kanzlei die Vollmacht widerruft oder der Link
abläuft.

## Umsetzung in TaxTronik

Die Staff-Actions erzeugen den gehashten Linktoken und versenden den Link. Den
Weg zur Unterschrift gehen seit dem 29. Dezember 2026 (ungeprüfter Entwurf) drei
Schritte im Portalprozess, der sich dafür als Gast mit `taxtronik_portal` anmeldet
(`ACCESS-TENANT-RLS-001`). Er hat kein Recht an der Vollmacht, sondern ruft
Datenbankfunktionen auf, denen er nur den Hash des Linktokens nennt:

1. **Link öffnen.** `app.poa_signing_open` liefert den versandten Inhalt,
   `app.poa_signing_document` den Speicherort genau der versandten Fassung
   (`POA-SIGNING-SNAPSHOT-001`). Ohne gültigen Link bleibt die Antwort leer, gleich aus
   welchem Grund.
2. **Code anfordern.** `app.poa_signing_request_code` prüft die Obergrenzen und vermerkt die
   Anforderung. Der Worker übernimmt sie, würfelt den Code, hinterlegt dessen Hash
   (`app.poa_signing_issue_code`) und versendet ihn. Hinterlegen darf nur die Owner-Rolle des
   Workers, kein Webprozess: Wer den Hash bestimmt, kennt den Code. Auftragsdaten und
   Protokoll des Workers enthalten ihn nicht. Eine Anforderung gilt nur für den aktuellen
   Link, nur einmal und zwei Minuten lang.
3. **Unterschreiben.** `app.poa_signing_submit_code` zählt die Eingabe,
   `app.poa_signing_complete` vergleicht sie in einer zweiten Transaktion und schließt ab.
   Verglichen wird nur eine Eingabe, deren Zählung festgeschrieben ist. In einem Schritt könnte
   ein übernommener Portalprozess vergleichen und danach zurückrollen; der Zähler stünde wieder
   am Anfang. So bleiben ihm fünf Versuche je Code und 15 je Link.

Jeder Schritt sperrt die Vollmacht und prüft danach Status, Link, Ablauf, Snapshot-Hash und
gebundene Dokumentfassung neu. Ein neuer Code entwertet den alten, ein neuer Link alle Codes des
alten; Widerruf und Abschluss warten aufeinander. Ein abgelaufener Code zählt nicht als
Fehlversuch. Status, Evidence und Hinweis an die Kanzlei schreibt der Abschluss in einer
Transaktion; Inhalt und Beteiligte liest er selbst, der Prozess meldet nur IP-Adresse und
Browser. Ob zugestimmt wurde, meldet ebenfalls der Prozess; ohne Zustimmung schließt die Funktion
nicht ab. Die Oberfläche stellt die Zustimmung als zwingende Eingabe dar.

Nachtrag 22. Dezember 2026 (ungeprüfter Entwurf): Ist ein Ansprechpartner als
Unterzeichner ausgewählt, steht er als Akteur im Prüfprotokoll. Der
Hinweis `POA_SIGNED` an die Person, die die Vollmacht angelegt hat, fehlte in der
Positivliste der Datenbank und rollte jede solche Unterschrift zurück. Seit dem 29. Dezember 2026 schreibt ihn der Abschluss in der Datenbank selbst. Fällt die
anlegende Person aus, geht er an den Ersatz nach `POA-LIFECYCLE-001`. Ein
deaktivierter Portalzugang verhindert die Unterschrift nicht, weil sie ohne
Portalsitzung erfolgt; zurückgezogen wird eine Vollmacht über den Widerruf.

Der ausgewählte Ansprechpartner erreicht die Vollmacht nur über den Link; über seinen
Portalzugang liest und ändert er sie in der Datenbank nicht mehr (29. Dezember 2026, ungeprüfter
Entwurf).

Die Seite wartet auf das Ergebnis des Versands und meldet „gesendet“ nur, wenn der Mailserver
die Nachricht angenommen hat. Scheitert der Versand sicher, nennt sie den Fehler und bleibt bei
der Anforderung; der nicht zugestellte Code gilt nicht und zählt nicht gegen die zehn Ausgaben
je Link. Das Limit von drei Anforderungen in 15 Minuten gilt weiter. Ist der Ausgang unklar,
bleibt der Code gültig und zählt; die Seite bietet die Eingabe an, ohne den Versand zu
behaupten. Unklar ist er auch, wenn der Worker nach 25 Sekunden kein Ergebnis vermerkt hat oder
das Redis des Portals nicht erreichbar ist (Auslegung der Umsetzung, von der Kanzlei noch zu
bestätigen). Eine Anforderung, die kein Worker übernommen hat, zählt nach zwei Minuten nicht mehr
gegen die zehn Ausgaben.

Nachtrag 30. Dezember 2026 (ungeprüfter Entwurf): Aus einem bloßen Hash sind sechs Stellen in
einer Million Versuchen errechnet, und die Zeile der Vollmacht liest die Kanzlei. Zusammen mit
dem Link, den sie selbst erzeugt, hätte ein übernommener Kanzleiprozess für den Mandanten
unterschreiben können. In den gespeicherten Wert geht deshalb ein Zufallswert der Anforderung
ein (`poa_signing_code.code_salt`). Ihn lesen nur die Funktionen der Datenbank und die
Owner-Rolle des Workers; `sign-contact-db.test.ts` probiert als Kanzlei alle Codes durch.

## Bekannte Abweichungen und Grenzen

Keine bekannte technische Abweichung innerhalb des beschriebenen Token-/Code-
Scopes. Die technische Bestätigung ist ausdrücklich keine zugesagte AES oder
QES. `POA-LEGAL-VALIDITY-001` bleibt als Prüfung von Rechtswirksamkeit,
Vertretungsmacht und anwendbarer Form außerhalb des Produktumfangs. Auch die
tatsächliche Kontrolle des E-Mail-Kontos und die Person hinter dem Konto
werden nicht festgestellt.

Wer den Portalprozess übernimmt, sieht Link und Code in dem Augenblick, in dem die
unterzeichnende Person sie eingibt, und kann IP-Adresse, Browser und Zustimmung falsch melden.
Ohne diese Eingabe kommt er nicht an den Code. Wer den Worker oder den Mailserver übernimmt, kennt
jeden Code.

## Fachliche Prüffragen

- Für welche Vollmachtstypen reicht dieser technische Nachweis aus?
- Welche zusätzliche Identitäts- oder Vertretungsprüfung ist erforderlich?
- Ist ein externer Signaturdienst oder eine QES für einzelne Vorgänge notwendig?
- Sind Aufbewahrung, Zugriff und Zweck der IP-/User-Agent-Daten angemessen dokumentiert?
- Soll ein nach dem Versand deaktivierter Ansprechpartner die offene Vollmacht weiterhin unterschreiben können?
- Genügt bei einer Störung des Codeversands der Hinweis auf der Seite, oder soll auch die Kanzlei davon erfahren?

## Technische Nachweise

`signing-link-db.test.ts` ruft jede Funktion als `taxtronik_portal` gegen PostgreSQL 18 auf:
Zustände des Links, veränderter Inhalt, Fassung des Dokuments, Obergrenzen, Zählung mit
zurückgerollter Transaktion und mit Savepoint, gleichzeitige Eingaben, gleichzeitiger Abschluss,
Widerruf während des Abschlusses, neuer Code, neuer Link, Ablauf zwischen Eingabe und Abschluss,
fehlende Rechte zum Hinterlegen eines Codes, Protokolleintrag und Prüfkette, Hinweise an
Betreuung und Leitung. `poa-signing-code-db.test.ts` und `poa-signing-code.test.ts` belegen die Seite
des Workers, auch dass der Code weder im Protokoll noch im Auftrag steht; `signing-link.test.ts`
und `actions.test.ts` die Wartezeit und die Meldungen der Seite. Snapshot- und Datenbanktests belegen
die Inhaltsbindung und unveränderliche Evidence. `sign-contact-db.test.ts` führt
Codeanforderung und Abschluss mit ausgewähltem Ansprechpartner gegen PostgreSQL
mit der Portalrolle bis SIGNED aus, auch bei deaktiviertem Zugang, vertraulichem Mandanten,
Widerruf und zwölfmal nicht zustellbarem Code; `sign-flow.test.tsx` belegt die Anzeige.
Diese Tests können weder eine
Person identifizieren noch eine rechtliche Signaturklasse bestätigen.
