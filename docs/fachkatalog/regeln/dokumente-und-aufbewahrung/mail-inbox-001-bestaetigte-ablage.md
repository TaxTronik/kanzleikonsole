---
id: MAIL-INBOX-001
title: Unbestätigte Posteingänge prüfen und bewusst einem Mandat zuordnen
domain: dokumente-und-aufbewahrung
rule_type: product_rule
jurisdiction: DE
validity:
  valid_from: null
  valid_until: null
professional_owner_role: Berufsträger Kanzleiorganisation und Datenschutz
professional_review:
  status: unreviewed
  reviewer: null
  reviewed_at: null
  reviewed_content_hash: null
implementation:
  status: partial
  summary: >-
    Opt-in-IMAP-Eingang mit dauerhafter Deduplizierung, Microsoft OAuth/PKCE,
    gesperrten ungeprüften Anhängen und ausdrücklich bestätigter Archivablage.
    Reale Microsoft-365-Abnahme und die organisatorische
    Aufbewahrungsentscheidung für den Eingangskorb stehen aus.
sources:
  - kind: product_documentation
    citation: Smart-Mailbox, Technik und Pilotgrenzen
    path: docs/development/module/smart-mailbox.md
    checked_at: '2026-08-31'
    primary: true
  - kind: technical_standard
    citation: Microsoft, Authenticate an IMAP application using OAuth
    url: https://learn.microsoft.com/en-us/exchange/client-developer/legacy-protocols/how-to-authenticate-an-imap-pop-smtp-application-by-using-oauth
    checked_at: '2026-08-31'
    primary: false
code_refs:
  - packages/mail/src/imap.ts
  - packages/mail/src/inbound-text.ts
  - packages/mail/src/attachments.ts
  - packages/lesedienst/src/dienst/auftraege/nachricht.ts
  - packages/lesedienst/src/dienst/auftraege/pdf.ts
  - apps/worker/src/jobs/expansion.ts
  - apps/web/next.config.mjs
  - apps/web/scripts/verify-standalone-trace.mjs
  - apps/web/src/app/staff/(protected)/mailbox/actions.ts
  - apps/web/src/app/staff/(protected)/mailbox/page.tsx
  - apps/web/src/server/mailbox/document-types.ts
  - apps/web/src/app/api/staff/mailbox/oauth/route.ts
  - apps/web/src/server/mailbox/oauth-cache.ts
  - packages/db/prisma/migrations/20260831150000_smart_mailbox/migration.sql
  - packages/db/prisma/migrations/20260831290000_mailbox_receipt_delete_guard/migration.sql
  - packages/db/prisma/migrations/20261222108000_inbound_message_body_truncated/migration.sql
  - packages/db/prisma/migrations/20261230233100_posteingang_mail_je_anweisung/migration.sql
  - packages/db/prisma/rollback/20261230233100_posteingang_mail_je_anweisung.sql
test_refs:
  - packages/mail/src/__tests__/imap.test.ts
  - packages/mail/src/__tests__/imap-abruf-db.test.ts
  - apps/worker/src/jobs/__tests__/mailbox-poll.test.ts
  - apps/web/src/app/staff/(protected)/mailbox/__tests__/page.test.tsx
  - apps/web/src/app/staff/(protected)/mailbox/__tests__/page-db.test.tsx
  - apps/web/src/app/staff/(protected)/mailbox/__tests__/zugangsdaten-db.test.ts
  - apps/web/src/app/staff/(protected)/mailbox/__tests__/import-db.test.ts
  - packages/mail/src/__tests__/microsoft-cache.test.ts
  - packages/mail/src/__tests__/msal-compat.test.ts
  - packages/mail/src/__tests__/attachments.test.ts
  - packages/mail/src/__tests__/attachment-resource-limits.test.ts
  - packages/lesedienst/src/__tests__/dateien.test.ts
  - apps/web/src/__tests__/next-workspace-transpilation.test.ts
  - apps/web/src/server/mailbox/__tests__/oauth-cache.test.ts
  - packages/db/src/__tests__/mailbox-oauth-cache.test.ts
  - packages/db/src/__tests__/mailbox-rls.test.ts
  - packages/db/src/__tests__/mailbox-document-types.test.ts
  - apps/web/src/__tests__/regelgleichstand-db.test.ts
  - apps/web/src/app/__tests__/prisma-client-guard.test.ts
  - packages/db/src/__tests__/kennungslisten.test.ts
feature_refs:
  - docs/development/module/smart-mailbox.md
related_rules:
  - ACCESS-TENANT-RLS-001
  - ACCESS-STAFF-PERMISSION-001
tags:
  - imap
  - oauth
  - virenpruefung
  - originaldatei
---

# MAIL-INBOX-001 — Unbestätigte Posteingänge prüfen und bewusst einem Mandat zuordnen

## Kurzfassung

E-Mail-Absender und Aliase sind unbestätigte Hinweise. Sie erteilen keinen Portalzugriff und bestätigen keine Mandantenantwort. Eingänge bleiben zunächst im internen Postfachbestand. Ein Archivdokument entsteht ausschließlich durch eine berechtigte, ausdrückliche Zuordnung.

## Wann gilt die Regel?

Für das ausdrücklich aktivierte Modul smartMailbox, konfigurierte IMAP-/Microsoft-365-Postfächer und deren internen Eingangskorb. Die bestehende n8n-Anbindung wird dadurch nicht ersetzt oder automatisch umgestellt.

## Benötigte Angaben

Kanzlei, berechtigter Mitarbeiter, bestätigte Postfachkonfiguration, Ordnerkennung und UID, Originalbytes mit Größe und Hash, Scannerergebnis sowie ausdrücklich gewählter Mandant und Dokumenttyp. Microsoft 365 benötigt Kanzlei-App, Client-Secret und die Einwilligung einer berechtigten Person.

## Entscheidungslogik

Ohne Modulfreigabe oder bei pausiertem Postfach findet kein weiterer Abruf statt. TLS wird geprüft, Microsoft-Anmeldung verlangt die konfigurierte Kanzlei-App und PKCE. Die Transportidentität wird dauerhaft gespeichert. Wiederholungen verwenden vorhandene Empfangsnachweise; geänderte Ordnerkennungen halten den Abruf an. Eine vom Server abgelehnte Anmeldung pausiert das Postfach nach dem ersten Versuch, damit wiederholte Fehlversuche das Konto nicht sperren; ein nur vorübergehend nicht erreichbarer Server pausiert es nicht. Administration und Partner können hinterlegte Zugangsdaten ersetzen; das Profil und seine Empfangsnachweise bleiben dabei bestehen.

Verschlüsselte, infizierte oder nicht prüfbare Dateien bleiben gesperrt. Scannerfehler erlauben keine Freigabe. Größe und Typ werden anhand der Bytes geprüft; automatische Archiventpackung findet nicht statt. Vor Ablage bestätigt ein Mitarbeiter mit INBOUND_MAIL_MANAGE einen zugänglichen aktiven Mandanten und einen zulässigen Dokumenttyp. Die Ablage erhält die Originalbytes, deren Prüfsumme und eine wiederaufnehmbare Dokumentversion; Portalsichtbarkeit bleibt aus.

Eine einzelne Nachricht hält den Abruf nicht auf. Ist ihr Inhalt dauerhaft nicht verarbeitbar oder liefert der Server sie einen Tag lang nicht aus, wird sie als gesperrter Eingang festgehalten, und der Abruf läuft mit der nächsten Nachricht weiter. Angezeigt wird nur Text: Liegt eine Nachricht nur als HTML vor, zeigt TaxTronik den daraus gewonnenen Klartext; ein gekürzter oder nicht darstellbarer Inhalt ist an der Nachricht gekennzeichnet. Maßgeblich bleibt die Nachricht im Postfach.

Jeder Eingang bleibt im Eingangskorb erreichbar, unabhängig von Alter und Menge. Wie viele Nachrichten einen geprüften, noch nicht zugeordneten Anhang haben, steht über der Liste.

## Ausnahmen und Grenzfälle

Das Postfach wird weder bereinigt noch als gelesen markiert. Es gibt keine automatische Fristerkennung, rechtliche Einordnung, Antwortauthentifizierung oder Postfachvollständigkeitsbescheinigung. Größenlimits und gesperrte Dateitypen verlangen einen anderen sicheren Anlieferungsweg. Aufbewahrung des Eingangskorbs und tatsächliche Microsoft-Anmeldung sind vor Produktivfreigabe abzunehmen.

## Beispiele

Eine Rechnung kommt zweimal im gleichen Abrufbereich vor. Die dauerhafte UID-Identität verhindert zwei Empfangsnachweise; eine erneut bestätigte Archivierungsaktion nimmt den ersten Ablagevorgang wieder auf.

Ein manipulierter Absender behauptet, ein bestehender Mandant zu sein. Der Eingang bleibt unbestätigt. Erst die personelle Auswahl legt den tatsächlichen Mandanten fest. Bei Scannerausfall ist auch eine korrekt zugeordnete Datei nicht verfügbar.

## Umsetzung in TaxTronik

Nachrichten mit mehr als 50 Anhängen werden wie übergroße Nachrichten als
BLOCKED protokolliert. Der UID-Cursor wird danach fortgeschrieben, damit
spätere zulässige Nachrichten weiter eingelesen werden. Der technische
Grenzwert ist keine fachliche Aufbewahrungsentscheidung. Scanner- und
Transportausfälle bleiben wiederholbare Fehler. Der Transporttest belegt
einen gesperrten Eingang mit 51 Anhängen, den erfolgreichen Folgeeingang
und die Deduplizierung beim nächsten Poll.

Der BullMQ-Worker speichert Empfangsidentitäten und vorgemerkte Ablagepfade dauerhaft. Die App-Rolle benötigt zusätzliche Posteingangsrechte; Portalakteure erhalten keinen Zugriff. Änderungen an Prüfwerten bleiben dem System-Scanner vorbehalten. Die Archivierung nutzt persistResumableDocumentUpload einschließlich erneuter Rechte- und Modulprüfung in den Schreibtransaktionen.

Scanneränderungen sind atomar auf noch ungebundene Anhänge in PENDING oder
SCAN_ERROR beschränkt. Ein langsamer Poll darf einen inzwischen freigegebenen,
gesperrten oder bereits in Archivierung befindlichen Empfangsnachweis nicht
zurücksetzen. Die Freigabe des Postfach-Claims ist an dessen übernommenen
Zeitwert gebunden und löscht keinen neueren Claim. Auch UID-Cursor, UIDVALIDITY,
Erfolgs-/Fehlerstatus und fehlerbedingtes Pausieren verlangen den eigenen Claim
und ein weiterhin aktives Postfach. Zuvor konnte ein nach Ablauf
des zehnminütigen Claims überlappender Poll IMPORTED wieder auf CLEAN setzen;
die unveränderliche Dokumentbindung allein verhinderte diesen Statusfehler nicht.

Die Dokumenttypauswahl berücksichtigt auch eigene aktive Typen ohne
Klassifikationsschlüssel. Die Datenbankabfrage schließt diese NULL-Werte explizit
ein; Mandantenzuordnung, GwG-Schutzstufe sowie die Ausschlüsse STAFF_PRIVATE und
PERSONNEL bleiben bestehen. Ein echter PostgreSQL-Test belegt eigene Typen der
Stufen NONE und GOBD sowie die Ausschlüsse für fremde, inaktive und gesperrte Typen.
Der Client-Guard erlaubt ausschließlich den dafür begründeten Owner-Testclient;
seine synthetischen Fixtures werden stets zurückgerollt. Der Nachweis prüft den
Produktionsreader, ersetzt aber keinen RLS-Test mit der App-Rolle.

Nach dem externen Microsoft-Tokenaustausch werden Modul, aktive Identität und
Admin-/Partnerrolle erneut unter Datenbanksperren geprüft. Der OAuth-Callback
speichert den verschlüsselten Cache im initiierenden Mitarbeiterkontext;
widerrufene Rechte fallen nicht auf eine SYSTEM-Persistierung zurück.
Die automatische Token-Erneuerung des Workers behält ihren Systemkontext.

Nachrichten zerlegt und PDF-Anhänge prüft der Lesedienst (`packages/lesedienst`), ein
eigener Dienst ohne Zugangsdaten und ohne Internet, mit einem Prozess je Datei. Eine
Prüfung dauert höchstens zehn Sekunden und belegt höchstens 256 MB, eine Nachricht 30
Sekunden und 512 MB. Eine überschrittene Grenze oder ein Parserfehler bedeutet gesperrt
beziehungsweise nicht prüfbar; Originalbytes und Verschlüsselungsprüfung bleiben
unverändert. Ein ausgefallener oder ausgelasteter Dienst ist kein Urteil über die Datei:
Der Abruf hält an der Nachricht an und nennt die Ursache am Postfach.

Die gemeinsam referenzierte Next.js-Konfiguration transpiliert alle direkt
eingebundenen Workspace-Laufzeitpakete, einschließlich `@taxtronik/elster`.
Diese Pakete exportieren TypeScript, das auch aus den von pnpm unter
`node_modules` injizierten Kopien verarbeitet werden muss. Der Manifestabgleich
verhindert Auslassungen in der Transpilierungsliste. Diese technische
Build-Korrektur ändert weder Posteingangszuordnung noch Anhangsprüfung,
Archivierung oder die Standalone-Tracing-Grenzen.

Ungeprüfter Entwurf (22. Dezember 2026) für diesen und die beiden folgenden Absätze:
Ein Abruf sucht zuerst die UIDs oberhalb des Cursors und lädt Kopfzeilen und
Inhalte nur für Pakete zu zehn Nachrichten. Er verarbeitet Pakete, bis der
Rückstand abgebaut oder das Zeitbudget des Laufs verbraucht ist; das Budget von
vier Minuten teilen sich alle fälligen Postfächer, damit ein großes Postfach
die übrigen nicht verdrängt. Der Fehler eines Postfachs beendet den Lauf der
übrigen nicht. Der Cursor folgt jeder abgeschlossenen Nachricht.

Betreff, Absender, Dateinamen und Text werden vor dem Speichern von NUL- und
übrigen Steuerzeichen bereinigt. Beschädigtes MIME, unzulässige Zeichen und
nachträglich abweichende Anhangsbytes einer bereits erfassten Nachricht sperren
nur diese Nachricht (`BLOCKED`); früher blieb der Cursor davor stehen und jeder
Lauf wiederholte denselben Fehler. Ausfälle von Scanner, Lesedienst, Speicher und
Datenbank bleiben wiederholbar und halten den Cursor an. Gespeichert werden höchstens
20.000 Zeichen Text; `bodyTruncated` hält eine Kürzung fest. Die Migration
`20261222108000_inbound_message_body_truncated` kennzeichnet Bestandszeilen mit
genau erreichter alter Grenze.

Liefert der Server den Inhalt einer einzelnen Nachricht nicht aus, obwohl die
Verbindung besteht, wiederholt TaxTronik den Abruf 24 Stunden lang ab dem ersten
Versuch. Danach sperrt der Abruf nur diese Nachricht und läuft weiter. Eine
abreißende Verbindung bleibt unbegrenzt wiederholbar; sie beendet den Lauf mit
einem Hinweis am Postfach. Eine abgelehnte Anmeldung pausiert das Postfach nur,
wenn die dabei verwendeten Zugangsdaten noch hinterlegt sind.

Ungeprüfter Entwurf (22. Dezember 2026): Der Eingangskorb zeigt 50 Nachrichten je
Seite, neueste zuerst. Der Filter „Anhang noch nicht zugeordnet“ zeigt nur
Nachrichten mit einem Anhang in CLEAN oder IMPORTING und nennt ihre Zahl. Vorher
endete die Liste nach 100 Nachrichten; ältere Anhänge waren nicht mehr abrufbar.
`page-db.test.tsx` belegt beides gegen PostgreSQL.

Ein zusätzlicher Entzug der aus Bootstrap-Standardrechten geerbten DELETE-Rechte
schützt Postfachprofile und Empfangs-/Anhangsnachweise vor Entfernung durch die
App-Rolle. Eine bekannte UID kann dadurch nicht nach Löschung ihres Nachweises
als neuer Eingang importiert werden. Diese technische Sperre ist keine neue
fachliche Aufbewahrungsfrist.

### Sicht auf eine Nachricht (Nachtrag, ungeprüfter Entwurf)

Eine Nachricht sieht, wer das Recht „Posteingang verwalten“ hat und jeden Mandanten sehen darf,
dem ein Anhang der Nachricht zugeordnet ist. Ein gelöschter Mandant oder der einer anderen
Kanzlei verbirgt sie ebenfalls. Diese Regel galt schon; seit
`20261230233100_posteingang_mail_je_anweisung` bestimmt die Datenbank die sichtbaren
Nachrichten einmal je Anweisung (`app.visible_inbound_message_ids()`) statt je Nachricht.
Belege: `mailbox-rls.test.ts`, für Aufrufe ohne Recht oder Akteur `regelgleichstand-db.test.ts`.
Personal kann die Funktion selbst aufrufen; sie nennt deshalb keine verborgene Nachricht
(`kennungslisten.test.ts`).

## Bekannte Abweichungen und Grenzen

Die Liveabnahme mit Microsoft 365 ist noch offen. Adressvorschläge beruhen auf vorhandenen Kontaktadressen, nicht auf einer frei konfigurierbaren Aliasregel-Engine. Archiv-/Office-Container und nicht prüfbare Dateien bleiben gesperrt. Die bestehende Datenklassen-Retention wird nicht pauschal auf den neuen Eingangskorb übertragen.

## Fachliche Prüffragen

Wer erhält das zusätzliche Posteingangsrecht? Welche Aufbewahrung ist für nicht übernommene Nachrichten angemessen? Wie werden gesperrte Dateien sicher erneut angefordert? Ist der M365-Test einschließlich Widerruf, freigegebenem Postfach und Token-Erneuerung dokumentiert?

## Technische Nachweise

Transporttests belegen Read-only-/TLS-Parameter, Deduplizierung und Cursor-Recovery, Wiederaufnahme nach Scannerfehlern, Malware-/Verschlüsselungssperren, Modul-Aus und UIDVALIDITY-Pause. Echte Datenbanktests prüfen zusätzliche Mitarbeiterrechte, fremde Tenants, Portalidentitäten und unveränderliche Anhanghashes. Diese Nachweise ersetzen weder eine Live-Exchange-Abnahme noch eine fachliche Freigabe.

`imap.test.ts` und `attachments.test.ts` belegen, dass ein ausgefallener Lesedienst weder
Nachricht noch Anhang sperrt; `dateien.test.ts` prüft das Zerlegen und die Anhangsgrenze.

Gegen PostgreSQL und eine lokale IMAP-Attrappe mit TLS belegen Tests den Abbau
eines Rückstands über mehrere Pakete, das Laden der Kopfzeilen nur je Paket,
das Zeitbudget, den fortlaufenden Cursor bei beschädigten Nachrichten und
Steuerzeichen, die Sperre einer dauerhaft nicht ausgelieferten Nachricht, die
abreißende Verbindung, die Textfassung reiner HTML-Nachrichten, die Kennzeichnung
gekürzter Texte sowie genau einen Anmeldeversuch bei abgelehnten Zugangsdaten.
Der Worker-Test belegt die Aufteilung des Budgets und das Weiterlaufen nach dem
Fehler eines Postfachs, der Test der Zugangsdaten Rollenprüfung, unverändertes
Profil, verschlüsselte Ablage und Audit ohne Wert.

Der Datenbanktest des Imports belegt Ablage, Dokumentbindung und Frist: Nur ein
GoBD-Typ gibt seine Jahre weiter, ein GwG-Typ wird vor dem Schreiben abgewiesen.

Konkurrierende Poll-Regressionen verzögern einen Scan über einen Claim-Wechsel,
archivieren den Anhang im neueren Lauf und prüfen den unveränderten IMPORTED-
Status nach Abschluss des alten Scans. Ein verzögerter Logout darf außerdem
den neueren Postfach-Claim nicht freigeben.
Ein alter erfolgreicher Poll darf neueren Cursor/Fehlerstatus nicht überschreiben;
ein alter Authentifizierungsfehler darf den neuen Claim nicht deaktivieren.

Der MSAL-Vertragstest läuft mit der echten Bibliothek und ersetzt nur den
Netzwerk-Client. Er belegt für den in Dependency-Audit 4230 aktualisierten Stand,
dass ein von MSAL Node 5.6.0 gespeicherter Token-Cache weiterhin Konto und Token
liefert, abgelaufene Token über den Refresh-Token erneuert werden und der
PKCE-Codefluss die Antwort weiter per Query an den GET-Callback leitet. Auch dieser
Nachweis ersetzt die offene Live-Abnahme mit Microsoft 365 nicht. Die Regel selbst
ändert sich dadurch nicht.
