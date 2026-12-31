---
id: BACKUP-DRILL-INTEGRITY-001
title: Automatische Restore-Drills nur mit vorab verifizierten Dumpbytes ausführen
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
  status: partial
  summary: Der automatische Drill prüft eine private Laufkopie vollständig gegen Hash und Größe des BackupRecord, bevor pg_restore die Datei lesen darf. Ein vollständiger Infrastruktur- und Wiederanlaufnachweis bleibt gesondert erforderlich.
sources:
  - kind: product_documentation
    citation: Technische Modulbeschreibung Backup und Restore
    path: docs/development/module/backup-restore.md
    checked_at: '2026-10-01'
    primary: true
code_refs:
  - scripts/restore-selftest.sh
  - .forgejo/workflows/ci.yml
  - scripts/ci/restore-roundtrip.sh
  - apps/web/scripts/ci-restore-audit.ts
  - apps/web/src/server/backup/restore.ts
  - apps/worker/src/jobs/backup-drill.ts
  - apps/worker/src/jobs/backup-drill-file.ts
  - packages/db/src/restore-security.ts
  - packages/evidence/src/verify-segments.ts
  - scripts/ops/backup.sh
  - scripts/release/smoke-release-images.sh
test_refs:
  - apps/web/src/server/backup/__tests__/restore.test.ts
  - apps/worker/src/jobs/__tests__/backup-drill.test.ts
  - apps/worker/src/jobs/__tests__/backup-drill-file.test.ts
  - apps/worker/src/jobs/__tests__/backup-drill-integrity.test.ts
  - apps/worker/src/jobs/__tests__/backup-drill-verify-db.test.ts
  - apps/worker/src/jobs/__tests__/backup-drill-wegwerfdb-db.test.ts
  - packages/db/src/__tests__/zusammenfuehrung-drill-rolle.test.ts
  - scripts/tests/backup-rechte-compose.test.mjs
  - scripts/tests/s3-zugaenge-compose.test.mjs
feature_refs:
  - docs/development/module/backup-restore.md
related_rules:
  - AUDIT-HASH-CHAIN-001
  - ACCESS-TENANT-RLS-001
tags:
  - backup
  - restore
  - integritaet
---

# BACKUP-DRILL-INTEGRITY-001 — Automatische Restore-Drills nur mit vorab verifizierten Dumpbytes ausführen

## Kurzfassung

Ungeprüfter Entwurf: Ein PostgreSQL-Dump enthält ausführbare Anweisungen. Der
automatische Restore-Drill darf ausschließlich eine vollständig gegen den
zugehörigen Datenbanknachweis geprüfte lokale Kopie ausführen. Eine erst nach
dem Restore erkannte Abweichung kann vorausgegangene Wirkungen nicht verhindern.

## Wann gilt die Regel?

Für den automatischen monatlichen Backup-Drill. Die vom Betreiber ausdrücklich
ausgewählte externe Disaster-Recovery-Quelle der Restore-CLI hat einen eigenen
Vertrauens- und Freigabeprozess und wird hier nicht umdefiniert.

## Benötigte Angaben

Erfolgreicher BackupRecord mit S3-Bucket/Key, 32-Byte-SHA-256 und positiver
Bytegröße; ausreichend freier Platz auf einem für den Worker schreibbaren
Backup-Volume; vertrauenswürdige Datenbankreferenz und Laufumgebung.

## Entscheidungslogik

Ein fehlender oder ungültiger Hash-/Größennachweis verhindert den Drill. Das
S3-Objekt wird nur bis zur nachgewiesenen Größe in einen zufälligen privaten
Laufordner geschrieben. Die Datei wird exklusiv angelegt. Erst nach Streamende
und vollständigem Hash-/Größenvergleich erhält pg_restore genau diesen Pfad.
Ein zweiter Abruf aus dem veränderlichen S3-Bucket ist keine zulässige
Ersatzquelle. Jeder Lauf erhält eine eigene, intern erzeugte Datenbankkennung.

## Ausnahmen und Grenzfälle

Speicherplatzmangel, Downloadabbruch, Hashabweichung oder ein zu kurzer/langer
Stream führen zum Fehler, bevor Dumpanweisungen ausgeführt werden. Reguläre
Erfolgs- und Fehlerpfade entfernen die Laufdatei und ihren privaten Ordner.
Ein harter Prozessabbruch kann Reste hinterlassen; diese sind betrieblich nach
Abgleich mit aktiven Läufen zu bereinigen und werden nie ungeprüft fortgesetzt.

Bricht der Lauf ab (Download, Hashvergleich, Restore, Datenbankfehler), endet
der Job als Fehler und wird einmal wiederholt, mit neuer Laufkopie und neuer
Drill-Datenbank. Jeder Versuch schreibt Ergebnis und Audit; der Hinweis an
ADMIN/PARTNER folgt erst nach dem letzten gescheiterten Versuch. Ein Befund am
Inhalt (gebrochene Kette, fehlender Tenant) oder ein fehlendes Backup ändert
sich durch eine Wiederholung nicht: Er wird sofort gemeldet und nicht
wiederholt. Das gilt auch, wenn derselbe Lauf bei einer anderen Kanzlei
abbricht; der spätere Hinweis auf einen Abbruch ersetzt einen ungelesenen
Befund nicht.

## Beispiele

### Normalfall

Der SHA-256 der privaten Kopie stimmt mit dem BackupRecord überein. Erst dann
wird die Wegwerf-DB angelegt, pg_restore ausgeführt und die Auditkette geprüft.

### Grenzfall

Jemand ersetzt das S3-Objekt durch einen gleich großen anderen Dump. Der
SHA-Vergleich schlägt fehl und pg_restore wird nicht gestartet.

## Umsetzung in TaxTronik

`backup-drill-file.ts` koppelt Streaming, Größenlimit, SHA-Vergleich, private
Datei und Cleanup. Unter POSIX trägt der Laufordner Modus 0700 und die Datei 0600. Compose bindet in den Worker nur das Unterverzeichnis `restore-drill` des
Backup-Hostpfads ein, wartet auf dessen Rechteinitialisierung und legt den Spool
außerhalb des 64-MB-tmpfs ab. Die übrigen lokalen Sicherungen sieht der Worker
nicht. Kanzlei und Portal binden das Verzeichnis nicht ein, und ihr Image enthält
keinen PostgreSQL-Client. Ihre S3-Zugänge haben kein Recht am Bucket `backups`; den
Zugriff haben nur Worker und Betrieb. Das Ergebnis wird weiterhin tenantgebunden protokolliert.
Den Dump spielt `taxtronik_drill` ohne Superuserrechte ein. Keine Funktion der Datenbank setzt
deshalb einen eigenen Parameter in ihrer Definition; PostgreSQL ließe sie die Rolle sonst nicht
anlegen, und der ganze Lauf bräche ab. Die Wegwerf-DB entsteht aus `template0`, damit eine offene
Sitzung an `template1` den Lauf nicht verhindert, und nimmt erst Anmeldungen an, wenn sie für
PUBLIC gesperrt ist: Sie enthält alle Kanzleidaten.
Nach dem Einspielen verlangt der Drill dieselben Rechte wie die Restore-CLI
(`assertRestoreTargetSecurity`). Eine Sicherung, die sie nicht wiederherstellen ließe, fällt damit im
Monatslauf auf. Ausgenommen sind die Eigenschaften des Clusters, die nicht im Dump stehen.
Ein äußerer Cleanup-Block versucht den Drop der eigenen Drill-Datenbank auch
bei fehlerhafter Ergebnispersistierung, Auditfehler oder Disconnect-Fehler.

## Bekannte Abweichungen und Grenzen

Diese Regel ist fachlich ungeprüft. Sie garantiert weder die Vertrauenswürdigkeit
eines kompromittierten BackupRecord noch die Isolation eines kompromittierten
Hosts. Der Worker darf Sicherungen im Bucket auch löschen, weil er alte entfernt;
gegen einen übernommenen Worker hilft nur eine Kopie außerhalb des Hosts. Der Drill prüft PostgreSQL und Auditdaten, keine vollständige
Wiederherstellung aller Kanzleidateien und externen Dienste. Die Laufkopie
benötigt zusätzlich freien Plattenplatz in Höhe des komprimierten Dumps.
Datenbankbezogene Rolleneinstellungen (`pg_db_role_setting`, etwa das
`lock_timeout` der App-Rolle) sind nicht Teil des Dumps; der Drill setzt und
prüft sie nicht, weil die Drill-Rolle ohne `CREATEROLE` Einstellungen anderer
Rollen nicht ändern darf und die Wegwerf-DB nie von der App-Rolle genutzt wird.
Diesen Nachweis führt die Restore-CLI (`ACCESS-TENANT-RLS-001`).

## Fachliche Prüffragen

- Welche betrieblichen Kontrollen sichern BackupRecord und Backup-Volume?
- Wie werden Platzbedarf, harte Abbrüche und verwaiste Laufkopien überwacht?
- Welche weiteren Prüfungen sind für eine belastbare Wiederanlauffreigabe nötig?

## Technische Nachweise

Der separate CI-Selbsttest verwendet einen lokalen Dump einer eigens geklonten
Testdatenbank. `EvidenceService.record` schreibt dort zwei synthetische
Ereignisse. Vor dem Dump hält die CI die Tenant-ID und den Hash des zweiten
Ereignisses außerhalb der Datenbank fest. Zwei parallele Roundtrips prüfen
Zeilenzahlen, Zielrechte und die nachgerechnete Kette. Nur die richtige
Quellspitze besteht den anschließenden Vergleich. Ein weiterer Lauf erzwingt
eine Namenskollision beim Anlegen und prüft die OID der erhaltenen Datenbank.
Der gewöhnliche Selbsttest liest seine Quelle und weist ein leeres Audit-Log
als fehlenden Nachweis einer wiederhergestellten Ereigniskette aus. Jeder Lauf
räumt ausschließlich die erfolgreich selbst angelegte Wegwerfdatenbank auf.
Verbinden kann sich mit ihr nur die App-Rolle, deren Rechte der Selbsttest prüft; steht sie einer
weiteren Rolle offen, bricht er ab. Offene Sitzungen beendet er beim Löschen, damit keine Kopie der
Daten zurückbleibt (ungeprüfter Entwurf, 30. Dezember 2026).
Der Test der Zieloption prüft die explizite URL-Übergabe per Umgebungsvariable
einschließlich fehlender und ungültiger Werte. Der monatliche S3-Drill hat den
separaten Byte- und Hashnachweis seiner Laufkopie.

Tests verwenden echte Dateien und Streams. Sie prüfen Byteidentität vor dem
Restorecallback, POSIX-Zugriffsmodi, manipulierte und unvollständige Dumps,
fehlende Nachweise, überlange Streams, Download- und Restorefehler, Cleanup
sowie getrennte Laufverzeichnisse paralleler Aufrufe. Diese Tests sind kein
vollständiger Queue-/Image-/Produktionsdrill.
Die Processor-Regression führt zusätzlich den echten Job und Spool aus:
Bei manipuliertem S3-Inhalt entstehen weder Restore-Prozess noch neue Drill-DB;
der gültige Fall übergibt die verifizierten lokalen Bytes, führt nur einen
S3-Abruf aus und prüft anschließend Verifikation und Cleanup. DB, S3 und
Prozessstart sind dort simuliert.
Zusätzliche Fehlerfälle prüfen den Drop nach Restorefehler mit Auditfehler,
nach Auditfehler beim erfolgreichen Lauf und nach fehlerhaftem Disconnect.
Ein S3-Ergebnis ohne Body wird vor CREATE/Restore verständlich abgewiesen.
`backup-rechte-compose.test.mjs` prüft über alle Compose-Dateien, dass nur der
Worker (allein `restore-drill`) und die einmalige Rechteinitialisierung das
Sicherungsverzeichnis einbinden, dass der Drill-Spool in diesem Mount liegt und
dass nur das Worker-Image den PostgreSQL-Client enthält.
`smoke-release-images.sh` startet Kanzlei und Portal vor jedem Release ohne dieses
Verzeichnis und verlangt ihre Bereitschaft.
Weitere Fälle belegen das Scheitern des Jobs bei Abbruch, den Hinweis erst nach
dem letzten Versuch und die sofortige Meldung eines Befunds am Inhalt, auch wenn
die Prüfung einer anderen Kanzlei abbricht.
