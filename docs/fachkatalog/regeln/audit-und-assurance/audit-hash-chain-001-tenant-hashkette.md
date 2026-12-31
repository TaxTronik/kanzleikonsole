---
id: AUDIT-HASH-CHAIN-001
title: Audit-Ereignisse je Kanzlei-Tenant kanonisch verketten
domain: audit-und-assurance
rule_type: product_rule
jurisdiction: DE
validity:
  valid_from: null
  valid_until: null
professional_owner_role: Berufsträger Compliance und Verfahrensdokumentation
professional_review:
  status: unreviewed
  reviewer: null
  reviewed_at: null
  reviewed_content_hash: null
implementation:
  status: implemented
  summary: Der Evidence-Service bildet pro Kanzlei-Tenant eine serialisierte SHA-256-Kette über kanonische Audit-Ereignisse und prüft sie mit derselben Abbildung nach.
sources:
  - kind: product_documentation
    citation: Technische Modulbeschreibung Audit-Protokollierung, Mechanik der Hash-Kette
    path: docs/development/module/audit-protokollierung.md
    checked_at: '2026-08-24'
    primary: true
  - kind: product_documentation
    citation: ADR 0004, Manipulationsevidenz durch Hash-Kette und RFC 3161
    path: docs/adr/0004-evidence-chain-mit-rfc3161.md
    checked_at: '2026-08-24'
    primary: false
code_refs:
  - scripts/ci/restore-roundtrip.sh
  - apps/web/scripts/ci-restore-audit.ts
  - apps/web/src/app/staff/(protected)/admin/settings/modules-actions.ts
  - apps/web/src/app/staff/(protected)/admin/settings/branding-actions.ts
  - apps/web/src/app/staff/(protected)/admin/settings/mail-actions.ts
  - apps/web/src/app/staff/(protected)/admin/settings/infra-actions.ts
  - apps/web/src/app/staff/(protected)/admin/quantenlos/actions.ts
  - apps/web/src/server/settings/access-policy.ts
  - apps/web/src/server/settings/modules.ts
  - apps/web/src/server/settings/tenant-settings.ts
  - apps/web/src/server/settings/branding.ts
  - apps/web/src/server/settings/letterhead.ts
  - apps/web/src/server/settings/legal.ts
  - apps/web/src/server/settings/client-layout.ts
  - apps/web/src/server/settings/tax-region.ts
  - apps/web/src/server/settings/tsa.ts
  - apps/web/src/server/settings/quantenlos.ts
  - apps/web/src/server/settings/smtp.ts
  - apps/web/src/server/settings/mail-dispatch.ts
  - packages/mail/src/smtp-settings.ts
  - packages/mail/src/dispatch-settings.ts
  - packages/mail/src/index.ts
  - apps/web/src/server/backup/restore.ts
  - packages/db/src/restore-security.ts
  - apps/web/src/app/staff/(protected)/admin/audit/page.tsx
  - apps/web/src/app/staff/(protected)/admin/audit/audit-page-data.ts
  - apps/web/src/app/staff/(protected)/admin/audit/audit-page-state.ts
  - apps/web/src/app/staff/(protected)/admin/audit/audit-filters.tsx
  - apps/web/src/app/staff/(protected)/admin/audit/audit-entries.tsx
  - apps/web/src/app/staff/(protected)/admin/audit/local-hash-card.tsx
  - apps/web/src/app/staff/(protected)/admin/audit/audit-access-card.tsx
  - apps/web/src/components/copy-field.tsx
  - packages/evidence/src/recorder.ts
  - packages/evidence/src/service.ts
  - apps/web/src/server/container.ts
  - packages/evidence/src/chain.ts
  - packages/evidence/src/canonical-json.ts
  - apps/web/src/server/audit/query.ts
  - apps/web/src/app/api/staff/admin/audit/export/route.ts
  - apps/worker/src/jobs/portal-inbox-cleanup.ts
  - apps/web/src/server/inbox/attachment-delivery.ts
  - apps/web/src/server/inbox/client-notification.ts
  - apps/web/src/server/auth/webauthn.ts
  - apps/web/src/server/auth/webauthn-login.ts
  - apps/web/src/server/auth/login-audit.ts
  - apps/web/src/server/auth/staff-login.ts
  - apps/web/src/server/auth/admin-break-glass.ts
  - apps/web/scripts/reset-admin-password.ts
  - apps/web/src/app/staff/(protected)/profile/actions.ts
  - apps/web/src/app/staff/(protected)/admin/users/actions.ts
  - packages/db/prisma/migrations/20260903010000_staff_security_reset_credential_revocation/migration.sql
  - apps/web/src/server/actions/audit.ts
  - packages/db/src/tenant-context.ts
  - packages/db/prisma/migrations/20261201120000_audit_chain_linear_unique/migration.sql
  - packages/db/src/testing/prozess-datenbanken.ts
  - apps/web/src/server/risk/prompt-templates.ts
  - apps/web/src/server/audit/labels.ts
  - packages/db/prisma/migrations/20261228170100_portal_enge_funktionen/migration.sql
  - packages/db/prisma/sql/functions/app.audit_record(uuid,public.audit_actor_type,uuid,text,text,text,jsonb,jsonb,inet,text).sql
  - packages/db/prisma/sql/functions/app.audit_append(uuid,public.audit_actor_type,uuid,text,text,text,jsonb,jsonb,inet,text,timestamptz).sql
  - packages/db/prisma/migrations/20261229200400_protokoll_lesen/migration.sql
  - packages/db/prisma/migrations/20261231220200_vollmacht_unterschrift_im_portal/migration.sql
  - packages/db/prisma/migrations/20261231210100_pruefkette_in_der_datenbank/migration.sql
  - packages/db/prisma/sql/functions/app.audit_append_guest(text,text,text,jsonb,jsonb,inet,text).sql
  - packages/db/prisma/sql/functions/app.audit_canonical_json(jsonb).sql
  - packages/db/prisma/migrations/20261230234800_protokoll_ziehungen_speicherjournal/migration.sql
  - packages/db/prisma/migrations/20261231325000_form_der_portalangaben/migration.sql
  - packages/db/prisma/rollback/20261230234800_protokoll_ziehungen_speicherjournal.sql
  - packages/db/src/database-error.ts
  - apps/web/src/server/actions/to-action-error.ts
  - packages/evidence/src/testing/gestellte-uhr.ts
test_refs:
  - packages/db/src/__tests__/personal-und-kanzlei-rls.test.ts
  - packages/db/src/__tests__/portalangaben-form.test.ts
  - apps/web/src/app/api/staff/admin/audit/export/__tests__/export-lange-eintraege-db.test.ts
  - apps/web/src/server/settings/__tests__/settings-atomicity-db.test.ts
  - scripts/tests/db-suites-ci.test.mjs
  - apps/web/src/app/staff/(protected)/admin/settings/__tests__/smtp-passwort-db.test.ts
  - apps/web/src/app/staff/(protected)/admin/settings/__tests__/n8n-unlesbar-db.test.ts
  - apps/web/src/server/backup/__tests__/restore-security.test.ts
  - apps/web/src/server/backup/__tests__/restore.test.ts
  - packages/db/src/__tests__/restore-security.test.ts
  - apps/web/src/app/staff/(protected)/admin/audit/__tests__/page.test.tsx
  - apps/web/src/app/staff/(protected)/admin/audit/__tests__/hash-column.test.tsx
  - apps/e2e/tests/12-accessibility.spec.ts
  - packages/evidence/src/__tests__/service-record.test.ts
  - packages/evidence/src/__tests__/hash-chain.test.ts
  - packages/evidence/src/__tests__/canonical-json.property.test.ts
  - packages/evidence/src/__tests__/canonical-json-keys.test.ts
  - packages/evidence/src/__tests__/pruefkette-format.test.ts
  - packages/evidence/src/__tests__/chain-walk.test.ts
  - packages/evidence/src/__tests__/verify-checkpoint-db.test.ts
  - packages/evidence/src/__tests__/record-isolation-db.test.ts
  - packages/evidence/src/__tests__/chain-tampering-db.test.ts
  - packages/evidence/src/__tests__/cli-verify-db.test.ts
  - apps/web/src/server/audit/__tests__/query.test.ts
  - apps/web/src/app/api/staff/admin/audit/export/__tests__/route.test.ts
  - apps/worker/src/jobs/__tests__/portal-inbox-cleanup.test.ts
  - apps/web/src/server/inbox/__tests__/attachment-delivery.test.ts
  - apps/web/src/server/inbox/__tests__/client-notification.test.ts
  - apps/web/src/app/staff/(protected)/profile/__tests__/actions.test.ts
  - apps/web/src/app/staff/(protected)/admin/users/__tests__/account-actions.test.ts
  - apps/web/src/server/auth/__tests__/webauthn.test.ts
  - apps/web/src/server/auth/__tests__/anmeldung-personal-db.test.ts
  - apps/web/src/server/auth/__tests__/admin-break-glass.test.ts
  - apps/web/src/server/actions/__tests__/audit.test.ts
  - apps/web/src/server/risk/__tests__/prompt-templates-db.test.ts
  - packages/evidence/src/__tests__/audit-record-db.test.ts
  - apps/web/src/server/poa/__tests__/signing-link-db.test.ts
  - packages/evidence/src/__tests__/kette-in-der-datenbank-db.test.ts
  - packages/evidence/src/__tests__/portal-eintrag-groesse-db.test.ts
  - packages/db/src/__tests__/angriff-portal-sperren.test.ts
  - packages/db/src/__tests__/angriff-personal-protokoll.test.ts
  - packages/db/src/__tests__/angriff-kontakt-vorgaenge.test.ts
  - packages/db/src/__tests__/database-error-classification.test.ts
  - apps/web/src/app/staff/(protected)/fristen/__tests__/tagesabschluss-ueberholt-db.test.ts
feature_refs:
  - docs/development/module/audit-protokollierung.md
  - docs/adr/0004-evidence-chain-mit-rfc3161.md
related_rules:
  - AUDIT-RFC3161-ANCHOR-001
  - AUDIT-VERIFY-ALERT-001
  - AUDIT-ARCHIVE-001
  - PORTAL-INBOX-SUBMISSION-001
tags:
  - audit
  - hashkette
  - manipulationsevidenz
---

# AUDIT-HASH-CHAIN-001 — Audit-Ereignisse je Kanzlei-Tenant kanonisch verketten

## Kurzfassung

TaxTronik schreibt über den Evidence-Service Audit-Ereignisse in eine eigene
Kette je Kanzlei-Tenant. Jeder Kettenwert bindet den Vorgänger und eine
deterministisch kanonisierte Darstellung von Zeitpunkt, Tenant, Akteur, Aktion,
Ressource sowie Vorher- und Nachherzustand. Schreiben und spätere Prüfung
verwenden dieselbe Hash-Abbildung.

## Wann gilt die Regel?

Die Regel gilt, wenn ein fachlicher oder administrativer Schreibpfad den
`AuditRecorder.record()` innerhalb seiner Datenbanktransaktion aufruft. Sie
beschreibt die Integrität der so aufgezeichneten Ereignisse. Sie beweist nicht,
dass jeder denkbare Schreibpfad bereits ein Audit-Ereignis erzeugt.

## Benötigte Angaben

- ID des Kanzlei-Tenants (`tenantId`), nicht die ID eines Mandanten/Clients
- Akteurtyp und, soweit vorhanden, Akteur-ID
- Aktionskennung
- Ressourcentyp und Ressourcen-ID
- optionaler Vorher- und Nachherzustand
- Ereigniszeitpunkt: die Uhr der Datenbank beim Eintrag
- letzter Kettenwert desselben Kanzlei-Tenants

## Entscheidungslogik

| Ausgangslage                                       | Ergebnis                                                         |
| -------------------------------------------------- | ---------------------------------------------------------------- |
| Erstes Ereignis eines Kanzlei-Tenants              | tenantspezifischen Genesis-Wert als Vorgänger verwenden          |
| Vorgänger existiert                                | dessen `thisHash` als `prevHash` des neuen Ereignisses binden    |
| Zwei Schreiber desselben Kanzlei-Tenants           | per transaktionsgebundenem Advisory Lock serialisieren           |
| Schreiber mit festem, veraltetem Snapshot          | am eindeutigen Kettenindex abweisen und Transaktion wiederholen  |
| Objekt enthält unterschiedlich sortierte Schlüssel | Schlüssel kanonisch sortieren und identisch serialisieren        |
| Nicht endliche Zahl oder nicht unterstützter Wert  | Kanonisierung ablehnen statt einen mehrdeutigen Hash zu erzeugen |
| Ereigniszeitpunkt weicht mehr als eine Minute ab   | Ereignis und auslösende Aktion abweisen                          |
| Schreiber sieht das Kettenende nicht               | Ereignis und auslösende Aktion abweisen, nie neu beginnen        |
| Eintrag über 8 MiB, aus dem Portal über 64 KiB     | Ereignis und auslösende Aktion abweisen                          |
| Nachrechnung weicht ab                             | Kettenprüfung als fehlerhaft melden                              |
| Audit-ID kleiner als 1                             | als eingeschobene Zeile melden; IDs vergibt nur die Sequenz ab 1 |

## Ausnahmen und Grenzfälle

Die administrativen Mutationen für Zugriffsmodus, Module, Mandantenlayout
einschließlich Reset, Verkäuferstammdaten, Branding, Briefkopf, Rechtshinweise,
SMTP einschließlich Reset, Mail-Dispatch, Steuerregion, TSA sowie IBM-Quantum-Token
einschließlich Entfernung schreiben
Einstellung und Audit-Ereignis atomar. Dazu erhalten die Setting-Writer den
bereits geöffneten Transaktionsclient; eigenständige Writer bleiben für
interne Aufrufer als Wrapper verfügbar. Eine eigene verschachtelte Transaktion
darf den Einstellungswert nicht vor dem Audit committen. Die Revalidierung des
Next-Caches erfolgt erst nach erfolgreichem Commit. SMTP- und IBM-Geheimnisse bleiben
verschlüsselt gespeichert und im Audit maskiert.

„Gespeichertes Passwort beibehalten“ gilt in den SMTP-Einstellungen nur für
denselben Server und Benutzernamen; bei einem anderen Zugang lehnen Speichern
und Testversand die Übernahme ab. Die Einstellungsseite erhält das Passwort nie,
nur seinen Zustand. Ein nicht entschlüsselbares SMTP-Passwort, Signatur-Secret
oder n8n-API-Key wird als „nicht lesbar“ angezeigt; beim Speichern anderer
Felder bleibt der Geheimtext unverändert, und das Audit führt ihn weiter als
vorhanden (`***`). Entfernt oder ersetzt wird er nur ausdrücklich.

Der verpflichtende CI-Datenbanktest verwendet echte Actions, Rollenprüfung,
Writer, Verschlüsselung, Evidence-Service und PostgreSQL-App-Rolle. Ein
injizierter SQL-Fehler nach dem Audit-Insert muss sowohl den Einstellungswert
als auch das neue Kettenende zurückrollen; Erfolgsfälle müssen genau das
zugehörige Audit-Ereignis und eine weiterhin gültige Hashkette liefern.

`BigInt` wird als Dezimaltext, binäre Daten werden hexadezimal und Datumswerte
werden als ISO-Zeitpunkt kanonisiert. Die Zahl `-0` wird wie im JSON-Datenmodell
und in `jsonb` als `0` dargestellt; Aufzeichnung, gespeicherter Wert und
Nachrechnung ergeben dafür denselben Hash. IP-Adresse und User-Agent können am
Audit-Datensatz stehen, gehören aber bewusst nicht zum gehashten Ereignis.
Ereignisse verschiedener Kanzlei-Tenants bilden getrennte Ketten.

## Beispiele

### Normalfall

Eine Rechnung wird in einer Tenant-Transaktion versendet. Derselbe
Transaktionsclient schreibt `invoice.send`; der neue Audit-Wert bindet die
vorherige Spitze dieses Kanzlei-Tenants und den Statuswechsel.

### Grenzfall

Zwei Transaktionen wollen gleichzeitig Audit-Ereignisse für denselben
Kanzlei-Tenant schreiben. Der Advisory Lock ordnet beide Inserts, sodass genau
eine lineare Vorgängerfolge entsteht.

Der Tagesabschluss der Fristenkontrolle läuft unter REPEATABLE READ. Während er
seine Fristquellen liest, committet eine andere Aktion desselben Kanzlei-Tenants
ein Audit-Ereignis. Der Abschluss sieht in seinem Snapshot noch die alte Spitze.
Sein Insert scheitert am eindeutigen Kettenindex, die Transaktion wird
zurückgerollt und mit frischem Snapshot wiederholt. Beide Ereignisse stehen
danach in einer Folge.

## Umsetzung in TaxTronik

Die Restore-CLI prüft vor jeder Erfolgsmeldung auch die effektiven
Schreibsperren auf `audit_log`, `audit_seal`, `audit_archive` und
`audit_anchor` sowie auf die nur vom Owner beschreibbaren Prüf-Checkpoints
`audit_verify_checkpoint`. Beim
Wiederherstellen können Ziel-Defaultprivilegien sonst entzogene Rechte erneut
erteilen, obwohl der Dump die ursprünglichen ACLs enthält. Diese obligatorische
Sicherheitsabnahme bleibt bei `--no-smoke-test` aktiv. Abweichungen sperren die
Erfolgsmeldung. In einer gefüllten Ziel-Datenbank gilt dann der bisherige Stand
weiter; in einer leeren weist die Meldung ausdrücklich darauf hin, dass der
Restore bereits angewendet wurde und Dienste nicht gestartet werden dürfen. Historische
Auditdaten und Hashes werden dabei nicht geändert. Die Rechteprüfung ist
zusätzlich zur gesonderten inhaltlichen Kettenprüfung erforderlich
(`ACCESS-TENANT-RLS-001`).

Der Advisory Lock allein ordnet nur Schreiber unter READ COMMITTED: Dort liest
`app.audit_append` nach dem Lock die aktuelle Spitze. Unter REPEATABLE READ und
SERIALIZABLE steht der Snapshot seit dem ersten Statement der Transaktion fest.
Der eindeutige Index `audit_log_tenant_id_prev_hash_key` auf
`(tenant_id, prev_hash)` erzwingt deshalb in der Datenbank genau einen
Nachfolger je Kettenglied. `withTenantContext` wiederholt eine Transaktion mit
festem Snapshot bis zu dreimal, wenn sie an diesem Index oder mit einem
Serialisierungsfehler scheitert. Der Callback einer solchen Transaktion darf
deshalb nur Datenbankarbeit enthalten. Betroffen sind der CSV-Export des
Fristenkontrollbuchs, der Export der GwG-Kontrollliste, der Tagesabschluss und
der Rollout einer Jahresabschluss-Kampagne. Die Migration bricht ab, wenn ein
Tenant bereits zwei Einträge mit demselben Vorgänger enthält; das Vorgehen
steht in `docs/operations/audit-kette-verzweigt.md`.

Ungeprüfter Entwurf (29. Dezember 2026): Scheitern alle drei Versuche, meldet die Anwendung, dass
gleichzeitig ein anderer Vorgang gespeichert hat und die Aktion zu wiederholen ist; beide Exporte
antworten mit 409. Ein vergebener Platz in der Kette gilt nirgends als bereits vorhandener
Eintrag. Vorher erschien der Tagesabschluss dann als schon dokumentiert.

Ungeprüfter Entwurf (30. Dezember 2026): Nur die Datenbank hängt an. `recorder.ts` nennt
`app.audit_record` das Ereignis; die Funktion sperrt die Kette der Kanzlei, liest den Vorgänger,
setzt die Zeit nach der Uhr der Datenbank und bildet den Hash. Keine Anwendungsrolle hat ein
Schreibrecht an `audit_log` oder seiner Sequenz. Verankern und Nachrechnen stehen in
`service.ts`; `chain.ts` rechnet dasselbe Format unabhängig von der Datenbank nach. Ein Nachtrag
trägt die Zeit seines Eintrags und nennt die des Vorgangs in den Angaben.

Personal und Kontakte tragen nur unter der eigenen Kennung und für die eigene Kanzlei ein,
Einträge für andere schreibt der Systemprozess. Anmeldung, Wartung und Worker mit
Eigentümerverbindung schreiben auch ohne Kontext.
Wiederherstellung und Übernahme alter Einträge schreiben die Tabelle selbst; ob dort der Hash zum
Inhalt passt, prüft erst die Verifikation. Lesen darf in der Datenbank
das aktive Personal das ganze Protokoll seiner Kanzlei, damit Mandantenakte, Vorgangsverlauf und
Aktivitäten vollständig bleiben. Kontakte und Prüferkonten lesen nur Einträge unter der
eigenen Kennung. Siegel liest nur der Systemprozess, Anker, Prüf-Checkpoints und
Archivübersicht nur die Leitung und, wo er sie braucht, der Systemprozess.

Ungeprüfter Entwurf (29. Dezember 2026): Als `taxtronik_portal` schreibt eine Verbindung nur
Einträge des angemeldeten Kontakts in seiner Kanzlei. `STAFF`, `SYSTEM`, eine fremde Kennung
oder keine Angabe weist die Datenbank ab; ein Gast ohne Sitzung kann nichts eintragen. Lesen
kann die Rolle nur eigene Einträge, ohne deren Hashwerte, IP-Adresse und Vorzustand. Zeit,
Vorgänger und Hash bestimmt sie nicht (30. Dezember 2026).

Jeder Eintrag hält die Kette seiner Kanzlei bis zum Ende der Transaktion. Transaktionen des Portals reihen sich vor der Kette auf einer eigenen
Sperre auf; es steht also höchstens eine vor der Kanzlei, auch wenn viele zugleich eintragen.
Lässt ein übernommener Portalprozess seine Transaktion offen, brechen Vorgänge der Kanzlei nach fünf
Sekunden mit einer Meldung ab, bis das Portal angehalten ist (`ACCESS-TENANT-RLS-001`). Einträge
gehen dabei nicht verloren: Ohne Eintrag gelingt der Vorgang nicht.

Ein Eintrag lässt sich nie entfernen, und jede Prüfung liest ihn. Zu große lehnt die Datenbank
deshalb ab: Einen Text über rund 537 Millionen Zeichen kann der Prüfer nicht lesen, und die Prüfung
endete an dieser Kanzlei dauerhaft. Der größte echte Eintrag, eine Stichprobe mit 50.000 Kennungen,
hat rund 2 MB. Einträge des Portals haben wenige Kilobyte; ihre engere Grenze hält auch viele
Einträge hintereinander lesbar. Der CSV-Export liest die Zustände nur dort, wo er sie zeigt, und nur
aus Einträgen des Personals.

Ungeprüfter Entwurf (30. Dezember 2026): Ereignis, Art und Kennung des Gegenstands dürfen höchstens
500 Zeichen haben, gleich wer schreibt; einen längeren Eintrag weist die Datenbank ab. Den
User-Agent kürzt sie auf 500 Zeichen, weil ihn der Browser bestimmt und ein langer Wert keinen
Vorgang verhindern soll. Liste und CSV-Export zeigen diese Felder in jeder Zeile. Ohne Grenze
machten Einträge aus dem Portal beide unbrauchbar, und entfernen lassen sie sich nicht.

Ungeprüfter Entwurf (30. Dezember 2026): Vor- und Nachzustand eines Eintrags dürfen höchstens
100 Ebenen unter dem äußeren Objekt haben, gleich wer schreibt. Nachrechnung und Detailseite gehen
sie Ebene für Ebene durch; ein Eintrag mit 6.000 Ebenen ließ `verify:chain` und den Prüflauf für
die ganze Kanzlei abbrechen, ohne den Eintrag zu nennen. Die Anwendung schreibt höchstens zehn
Ebenen (`20261231325000_form_der_portalangaben`, `portalangaben-form.test.ts`).

Ungeprüfter Entwurf (29. Dezember 2026): Die Unterschrift einer Vollmacht über den Link schreibt
ihren Eintrag in der Datenbank (`app.audit_append`), weil der Portalprozess ohne Sitzung nichts
eintragen kann. Es ist dieselbe Funktion, über die auch `record()` schreibt. Aufrufen kann sie nur eine
andere Funktion der Datenbank. `signing-link-db.test.ts` rechnet einen solchen Eintrag mit `verifyChain` nach.

Ungeprüfter Entwurf (29. Dezember 2026): Die Schritte der GwG-Selbstauskunft schreibt die Datenbank
selbst an die Kette (`app.audit_append_guest`). Aufrufen lässt sich die Funktion nur aus anderen
Datenbankfunktionen; der Gast bestimmt weder Ereignis noch Hash.
`kette-in-der-datenbank-db.test.ts` hängt Einträge beider Wege abwechselnd an und prüft die Kette.

`canonical-json.ts` normalisiert den Ereignisinhalt;
`chain.ts` berechnet Genesis- und Folgewerte. Die Verifikation rekonstruiert
dieselbe Ereignisform aus den gespeicherten Spalten. `verifyChain` rechnet die
Kette ab Genesis nach. Der tägliche Prüflauf rechnet mit derselben Abbildung
nur den Zuwachs ab einem Prüf-Checkpoint nach und die gesamte Kette erst in der
periodischen Vollprüfung erneut (`AUDIT-VERIFY-ALERT-001`).
Jede Prüfung ab Genesis hat keine untere ID-Grenze: Eine an der Anwendung
vorbei eingefügte Zeile mit negativer ID oder der ID 0 gehört zum Prüfumfang und
ist ein Bruch.

Die Objektaufbereitung verwendet ein Wörterbuch ohne geerbte Setter.
Dadurch bleibt auch ein eigener JSON-Schlüssel `__proto__` vollständig in
der kanonischen Darstellung und im Ereignishash erhalten. Die bisherige
Implementierung verwarf diesen Schlüssel beim Aufbau eines gewöhnlichen
JavaScript-Objekts. Gewöhnliche Schlüssel, bestehende numerische
Schlüsselreihenfolge und Wertnormalisierung bleiben bytekompatibel.
Aufzeichnung, Onlineprüfung und Archivprüfung verwenden weiterhin dieselbe
korrigierte Abbildung; ein stiller Rückfall auf die fehlerhafte Abbildung
findet nicht statt.

Die kanonische Reihenfolge ist nicht rein alphabetisch: Ganzzahlige Schlüssel
wie Kennzahlen stehen zuerst und nach ihrem Wert, alle übrigen folgen nach
UTF-16-Einheiten. Das vollständige Format steht in
`docs/development/module/audit-protokollierung.md`; feste Vektoren halten es
fest. Vorhandene Hashes sind davon nicht berührt.

Inbox-Call-Sites sollen technische Ressourcen-IDs, Statusmerkmale und Zähler
protokollieren, jedoch keine Nachrichtentexte, Betreffe, Originaldateinamen,
Mandantennamen, Suchbegriffe, Scannerdiagnosen oder freien Ablehnungstexte.
Der Cleanup eines nie abgesendeten, abgelaufenen PENDING-Intents ohne
auffindbare Bytes löscht Intent und schreibt seinen technischen Reason-Code in
derselben Tenant-`SYSTEM`-Transaktion; ein Auditfehler rollt die Löschung zurück.
DB-Trigger schützen Zustandsinvarianten, ersetzen aber kein erfolgreich
gekoppeltes Auditereignis im fachlichen Schreibpfad.

Der ADMIN-Owner-CLI-Reset koppelt Passwort-/TOTP-Rücksetzung,
Credential-Widerruf, Auth-Revision und das tenantgebundene
`staff.hardware_access.reset` in derselben Transaktion; ohne angemeldete
Anwendungssitzung ist der Akteur dabei `SYSTEM`. Die exklusive, symlinksichere
Recovery-Datei muss nach dem Audit-Write, aber noch vor dem Commit vollständig
und dauerhaft geschrieben sein. Das Klartextpasswort wird ausschließlich in
diese Datei geschrieben und nicht auf Standardausgabe, Standardfehler oder in
Anwendungslogs ausgegeben. Fehler entfernen nur eine in diesem Lauf teilweise
erzeugte Datei; Datei und auf POSIX-Systemen ihr Elternverzeichnis werden vor
Commit synchronisiert. Ein Ausgabefehler rollt Audit und Reset gemeinsam
zurück. Scheitert erst der Datenbank-Commit, kann eine bereits persistierte,
aber unwirksame Recovery-Datei zurückbleiben und muss betrieblich bereinigt
werden. Abgewiesene Logins mit einem
bekannten Hardware-Credential schreiben ein generisches tenantgebundenes
`auth.login.failure`, ohne Credential-ID, AAGUID, E-Mail oder internes
Prüfdetail. Bei unbekanntem Credential ist kein Tenant belastbar bestimmbar und
es entsteht bewusst kein Ereignis.

Die Ereignisse der Personalanmeldung (`auth.login.*`, `auth.backup_code.consume`,
`auth.totp.enroll`, `auth.password_hash.renew`) schreibt die App-Rolle im Kontext des
Kontos; Akteur ist das Konto selbst. Die Abweisung eines Sicherheitsschlüssels schreibt sie
dagegen im SYSTEM-Kontext der Kanzlei, weil sie auch deaktivierte Konten betrifft; Akteur
des Eintrags bleibt das Konto. Fehlversuchszähler und Sperre stehen in einer eigenen
Transaktion davor: Scheitert der Prüfeintrag, bleibt die Sperre bestehen.

Die reguläre administrative Passwort- und TOTP-Rücksetzung widerruft unter
den gemeinsamen Actor-/Target-Kontolocks auch aktive, derzeit ruhende
Hardware-Credentials und bindet die Ausführung an die Auth-Revision der
signierten Actor-Sitzung. Die Audit-Nachzustände von `staff.password.reset`
und `staff.totp.reset` enthalten die Zahl der dabei widerrufenen Credentials;
die selbständige Passwortänderung protokolliert denselben technischen Zähler.

Die zentrale ADMIN/PARTNER-Ansicht und ihr CSV-Export können die unveränderten
Ereignisse nach fachlichen Bereichen filtern und in auf- oder absteigender
Audit-ID-Folge anzeigen. Die Bereiche sind eine Leseprojektion der bekannten
Aktionskennungen; unbekannte historische Kennungen bleiben unter „Sonstige“
sichtbar. Ein GwG-Filter ist keine Behauptung, alle rechtlich relevanten Vorgänge
zu erfassen, insbesondere nicht generische Dokumentzugriffe. Anzeige und Export
verwenden denselben Filter und Berliner Tagesgrenzen, mit exklusiver oberer
Mitternachtsgrenze. Der Prüfstatus betrifft weiterhin die vollständige
Kanzleikette; ein gefilterter CSV-Auszug ist kein lückenloses Kettenarchiv.
Der CSV-Export zeigt für `document.download.bulk` und `client.belege.export` in
der Spalte „Details“ Anzahl und Dokument-IDs; ältere DATEV-Einträge ohne Liste
erscheinen als „N Dokumente (ohne ID-Liste)“.

Der Treffer- beziehungsweise Gesamtzähler zählt ausschließlich Ereignisse des
aktuellen Kanzlei-Tenants, auch ohne aktive Filter. Globale PostgreSQL-
Tabellenstatistiken sind dafür keine zulässige Schätzung: Sie enthalten den
Bestand anderer Kanzleien und werden nicht durch den Tenantkontext gefiltert
(`ACCESS-TENANT-RLS-001`, `ACCESS-SEARCH-SCOPE-001`). Die ADMIN/PARTNER-Prüfung
läuft vor Datenabfragen und vor Ausgabe eines Prüfer-Links. Listenabfrage,
Ressourcenfilter und Zähler tragen zusätzlich zum RLS-Kontext eine explizite
Tenantbedingung. Der Zähler übernimmt die Anzeigefilter, aber keinen
Seiten-Cursor; die nächste Seite folgt ausschließlich der 51. Probezeile bei
50 sichtbaren Einträgen. Der bestehende Index auf `(tenant_id, id)` unterstützt
die Tenantbegrenzung. Ein exakter Count bleibt abhängig von der Größe des
eigenen Bestands und ist keine konstante Operation.

Die Audit-Ansicht zeigt zusätzlich den vollständigen gespeicherten SHA-256-Wert
der aktuellen lokalen Kettenspitze mit Audit-ID und Ereigniszeit. Die begrenzte
Abfrage nach höchster ID bleibt explizit tenantgebunden und unabhängig von
Listenfiltern, Sortierung und Seiten-Cursor. Ohne Ereignis wird kein Genesis-
oder Erfolgsnachweis erfunden. Der gespeicherte Wert ist keine Nachrechnung;
der persistierte Integritätsprüfstatus und die externe Rolling-Verankerung
bleiben getrennt sichtbar. Ein fehlender Anker oder fehlendes externes Vertrauen
wird nicht durch eine grüne Darstellung als Erfolg ausgewiesen
(`AUDIT-RFC3161-ANCHOR-001`). Die Seitenregression prüft den ungefilterten
Tenant-Head, vollständige Hashbytes, große IDs und den Leerzustand.

Die Verknüpfung der lokalen Audit-ID ist dauerhaft unterstrichen; das
schreibgeschützte Kopierfeld benennt seinen Inhalt als Prüfer-Link. Diese
Zugänglichkeitskorrektur verändert weder Token, Zugriffsrechte noch Hashwerte.
Die Seitenregression rendert das tatsächliche Kopierfeld; der Accessibility-Test
prüft die zugänglichen Namen und die Linkkennzeichnung der Audit-Ansicht.

## Bekannte Abweichungen und Grenzen

Die Hash-Kette macht nachträgliche Änderungen oder Lücken innerhalb der
aufgezeichneten Folge erkennbar, verhindert aber nicht, dass ein nicht
instrumentierter Fachpfad ohne Audit-Ereignis schreibt. Vollständigkeit braucht
daher zusätzliche Call-Site- und Prozesskontrollen. Ohne einen späteren externen
Anker ist eine vollständig neu erzeugte lokale Historie nicht allein durch
diese Regel von einer ursprünglichen Historie unterscheidbar.
Der `SYSTEM`-Akteur des Owner-CLI-Resets identifiziert den ausgeführten Prozess,
nicht die natürliche Person am Host; dafür bleiben betriebliche Zugriffs- und
Ausführungsnachweise erforderlich. Änderungen an bereits geprüften Einträgen
meldet der tägliche Prüflauf erst mit der nächsten Vollprüfung, sofern sie den
Abgleich des Prüf-Checkpoints nicht berühren (`AUDIT-VERIFY-ALERT-001`).

Historische Ereignisse mit einem eigenen `__proto__`-Schlüssel waren unter
der früheren Implementierung insoweit nicht hashgebunden. Sind diese Daten
noch im gespeicherten Ereignis enthalten, meldet die korrigierte Nachrechnung
eine Abweichung vom alten Hash. Das ist ein ausdrücklich zu prüfender
Altbestandsbefund; vorhandene Hashes, Ereignisse, Anker und Prüferfreigaben
werden nicht automatisch umgeschrieben. Eine erfolgreiche frühere Prüfung
belegt für dieses betroffene Feld keine Unverändertheit. Bereits verlustbehaftet
serialisierte Archivkopien können fehlende Daten nicht rekonstruieren
(`AUDIT-ARCHIVE-001`).

Bis zur Migration `20261201120000_audit_chain_linear_unique` konnte eine
Transaktion mit festem Snapshot ein zweites Ereignis an denselben Vorgänger
hängen. Eine so verzweigte Kette wird nicht automatisch bereinigt; vorhandene
Ereignisse und Hashes bleiben unverändert. Ob ein Bestand betroffen ist, zeigt
die Migration beim Upgrade. Ein Reparaturverfahren enthält das Produkt nicht.

Ereignisse zu vertraulichen Mandanten verbirgt die Datenbank dem übrigen Personal nicht: Ein
Eintrag nennt seinen Mandanten nicht in einer eigenen Spalte. Das filtert die Anwendung
(`ACCESS-CLIENT-MODE-001`).

## Fachliche Prüffragen

- Wie ist mit einem Bestand umzugehen, dessen Kette vor der Migration
  verzweigt wurde?

- Welche Aktionen müssen zwingend in der Audit-Kette erscheinen?
- Ist der bewusste Ausschluss von IP-Adresse und User-Agent aus dem Hashinhalt
  für den vorgesehenen Nachweisumfang richtig?
- Welche Kontrollen belegen die Vollständigkeit aller relevanten Schreibpfade?
- Reicht die Trennung nach Kanzlei-Tenant für den vorgesehenen Prüfungsumfang
  aus?

## Technische Nachweise

Der Restore-CI-Test schreibt zwei Ereignisse für einen neuen synthetischen
Tenant in seiner Wegwerfquelle. Er prüft die Vorgängerverbindung bereits beim
Schreiben, rechnet nach dem Restore mit `verify:chain` nach und vergleicht die
Spitze mit dem vorab festgehaltenen SHA-256. Ein zweiter Restore verwirft den
um ein Hexzeichen abweichenden Erwartungswert. Ein leeres Audit-Log enthält
keine Ereignisfolge, deren Wiederherstellung sich so nachweisen ließe.

Tests mit gestellter Uhr schreiben Vergangenes über `mitGestellterUhr` als Eigentümerrolle; von
der Anwendung nimmt die Datenbank nur ihre eigene Zeit an.

`chain-tampering-db.test.ts` führt Manipulationen an einer verankerten und
versiegelten Kette in PostgreSQL aus: Lücken, vertauschte Reihenfolge,
geänderte Inhalte mit und ohne neu berechnete Kette, Zeilen einer fremden
Kanzlei, ausgetauschte Siegel und Anker, gekürzte Enden und eingeschobene
Zeilen. Für jeden Fall ist festgelegt, ob ihn die Prüfung ab Genesis, der
tägliche Lauf und der manuelle Lauf melden. Vollprüfung in einem Durchgang und
in Abschnitten liefern dabei dasselbe Ergebnis.

Die PostgreSQL-Regression `record-isolation-db.test.ts` lässt unter
REPEATABLE READ und SERIALIZABLE einen zweiten Schreiber nach dem Snapshot
committen. Der erste Schreiber wird abgewiesen, die Kette bleibt linear und
`verifyChain` besteht. Über `withTenantContext` läuft der Callback ein zweites
Mal und beide Ereignisse stehen in einer Folge. Unter READ COMMITTED genügt ein
Versuch. Vor der Korrektur ergab dieselbe Probe je einen doppelten Vorgänger
und eine fehlerhafte Kettenprüfung.

`audit-record-db.test.ts` lässt einen Portalkontakt, der fremde Ereignisse nicht lesen darf, gleichzeitig
mit der Kanzlei an deren Kette anhängen und rechnet sie danach nach. Einträge als Personal, System, anderer
Kontakt oder für eine andere Kanzlei weist die Datenbank ab, ebenso jeden Versuch, Zeile, Zeit,
Vorgänger oder Nummer selbst zu bestimmen. `kette-in-der-datenbank-db.test.ts` vergleicht die
Schreibweise der Datenbank an zufälligen Inhalten mit der von `canonical-json.ts`.
`personal-und-kanzlei-rls.test.ts` prüft, wer Einträge liest und unter welcher Kennung anlegt.

Die Service- und Hash-Ketten-Tests prüfen Vorgängerbindung, Tenant-Serialisierung
und Brucherkennung. Der Walker-Test belegt, dass Vollprüfung und
Recovery-Teilkette Hash- und Vorgängerbrüche über dieselbe Iteration identisch
melden; die PostgreSQL-Regression der Checkpoint-Prüfung belegt, dass das
abschnittsweise Nachrechnen dieselben Befunde wie `verifyChain` liefert.
Property-Tests variieren Schlüsselreihenfolgen und
unterstützte Werttypen, damit Aufzeichnung und Nachrechnung dieselbe kanonische
Darstellung verwenden.

Die zusätzlichen Schlüsseltests verwenden echte JSON-Objekte einschließlich
`__proto__` mit skalaren, Objekt- und Arraywerten, einen Persistenz-Roundtrip
sowie reale Ereignis- und Archivfunktionen. Eine Änderung nur innerhalb dieses
Schlüssels muss den Hash ändern und die Archivprüfung scheitern lassen.
Alte Hashes, die einen weiterhin vorhandenen Schlüssel ausließen, werden
nicht als gültig bestätigt. Der Property-Generator erzeugt diese Sondernamen
ausdrücklich und prüft zusätzlich den verlustfreien Roundtrip gegenüber dem
JSON-Datenmodell, in dem auch `jsonb` speichert; dazu erzeugt er ausdrücklich
`-0`. Deterministische Tests belegen, dass `-0` und `0` identisch kanonisiert
und gehasht werden und `record()` den Wert als `0` speichert und genau den
gespeicherten Wert hasht.

`pruefkette-format.test.ts` prüft Kanonisierung, Startwert, Ereignishash und ein
Archivsegment gegen feste Vektoren. `test_pruefkette_format.py` rechnet dieselben
Vektoren in Python nach, ohne Code des Produkts und nach der Formatbeschreibung
geschrieben. Damit fällt eine unbeabsichtigte Formatänderung auf. Den Text der
Beschreibung liest kein Test.

`anmeldung-personal-db.test.ts` meldet ein Konto ohne Leitung, die Leitung und ein
Prüferkonto mit der App-Rolle gegen PostgreSQL an und vergleicht je Fall (Erfolg,
Fehlversuch, Sperre, Backup-Code, Sicherheitsschlüssel, deaktiviertes Konto) die Einträge
samt Akteur; am Ende rechnet `verifyChain` die Kette der Kanzlei nach.

`admin-break-glass.test.ts` belegt, dass der ADMIN-Owner-Reset das Audit vor
der Credential-Ausgabe schreibt, erst danach committen darf und bei einem
Ausgabefehler die gemeinsame Transaktion zurückrollt. Die Dateitests belegen
zusätzlich exklusives Erstellen, Symlink-Sperre, POSIX-Modus `0600`, das
Ausbleiben einer Klartextausgabe, gezielte Teil-Datei-Bereinigung sowie die
Synchronisierung von Datei und POSIX-Elternverzeichnis. Die Profil- und
Admin-Action-Tests belegen die Audit-Zähler für Widerrufe bei regulären
Passwort-/TOTP-Sicherheitsresets.

Die gerenderte Seitenregression stellt zwei eigene Ereignisse einer globalen
Tabellenschätzung von 1.317 gegenüber und verlangt den eigenen Zähler. Sie
prüft außerdem Rollenabweisung vor Daten-/Tokenzugriff, ungültige Filter,
beide Blätterrichtungen mit BigInt-IDs, Berliner Datumsgrenzen und den
cursorfreien Zähler/Export. Der Hash-Spaltentest rendert die vollständigen
32 Hashbytes. Diese Tests simulieren die Persistenzgrenze; sie ersetzen keinen
RLS-Datenbanktest und keine Lastmessung großer produktiver Audit-Bestände.

DB-Suiten laufen je Prozess auf einer eigenen Kopie der Datenbank. Vor dem Löschen rechnet
`prozess-datenbanken.ts` in jeder Kopie mit der CLI hinter `pnpm verify:chain` die Ketten
nach; eine gebrochene Kette lässt den Lauf scheitern.

`prompt-templates-db.test.ts` belegt die Audit-Einträge beim Anlegen und Löschen einer
Prompt-Vorlage.
