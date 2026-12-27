# Nachprüfung des zusammengeführten Stands vom 26. Dezember 2026

Die Nachprüfung fand 30 weitere Fehler: 9 mittlere und 21 niedrige, keinen hohen. 22 sind behoben, 8 müssen in den Repositories taxone und fibu behoben werden und bleiben offen. 17 der 30 bestanden schon auf `main`.

## Umfang

- Geprüft: `claude/pruefung-abschluss-2026-12-25` am Stand `b0421ebd` gegenüber `forgejo/main` (`743580e6`).
- Vorgehen: zehn Prüfgänge nach Risikobereich, danach drei zu Lücken. Ein unabhängiger Prüfgang versuchte jede Meldung zu widerlegen. 28 Meldungen bestätigten sich ganz, 2 teilweise (NP-16, NP-27); alle wurden mit einer Probe nachgestellt.
- Jede Behebung prüfte ein weiterer Gang. Er fand zwei Lücken bei der GwG-Selbstauskunft und eine veraltete Stelle in der Entwicklerdoku; alle drei sind nachgebessert.
- Alle Prüfgänge führten KI-Werkzeuge aus. Eine fachliche Freigabe ist damit nicht verbunden.

## Gelesen

- [Vollprüfung der Konsole](2026-12-21-vollpruefung.md) und [Prüfung der fibu-Anbindung](2026-12-21-fibu-anbindung-pruefung.md). Ihre offenen Punkte gelten weiter, soweit unten nichts anderes steht.
- [fibu-Abschluss](2026-12-17-fibu-abschluss.md). Die offenen Punkte K-B, K-R und K-T bleiben offen.

## Behobene Befunde

„Neu“ heißt: seit `main` entstanden. Die neuen Tests scheitern ohne die Behebung; Ausnahmen nennt der Abschnitt „Grenzen der Nachweise“.

### Belege und Hintergrundläufe

- [x] **NP-01 (mittel, neu seit `main`) Von der Kanzlei als erledigt vermerkter Beleg ging trotzdem an fibu** (`apps/worker/src/jobs/fibu-belege.ts`).
      Der Worker kannte nur offene Bindungen und band einen erledigten Beleg neu. Er endet jetzt vor dem Senden ohne Anfrage; auch das Nachreichen und der Speicherausfall sind abgedeckt. Regel: FIBU-NACHWEIS-001.
      **Nachweis:** `fibu-belege-db.test.ts`.
- [x] **NP-02 (niedrig, neu seit `main`) „Eingereicht“ zeigte den Tag der letzten Wiederholung** (`apps/web/src/server/fibu/uebergabe.ts`).
      Datum und Reihenfolge kommen jetzt vom Dokument statt von der Bindung, auch bei den Hinweisen zu Kontoauszügen und im Portal. Regel: FIBU-NACHWEIS-001.
      **Nachweis:** `uebergabe-db.test.ts`.
- [x] **NP-03 (niedrig, neu seit `main`) Betriebsanleitung beschrieb das Nachreichen nach einem Restore falsch** (`docs/operations/fibu-betrieb.md`).
      Die Anleitung nennt jetzt den Abgleich aller angenommenen Belege alle 15 Minuten.
      **Nachweis:** `docs:check`; das Verhalten belegt `fibu-belege-db.test.ts`.
- [x] **NP-04 (niedrig, schon auf `main`) Mail-Outbox sendete überholte Mails** (`apps/worker/src/jobs/mail-outbox.ts`).
      Die Aktualität wurde mit der Uhrzeit des Laufbeginns geprüft, jetzt mit der des Versuchs. Regel: MAIL-OUTBOX-001.
      **Nachweis:** `mail-outbox.test.ts`, `mail-outbox-appointment-db.test.ts`.
- [x] **NP-05 (mittel, schon auf `main`) Ablaufender Ausweis aus zwei Dateien erzeugte zwei Anforderungen** (`apps/worker/src/jobs/gwg-expiry-check.ts`).
      Der Job arbeitet je Ausweissatz statt je Datei. Das Wiederöffnen einer Anforderung sucht ebenfalls je Satz. Regel: GWG-REVERIFICATION-VALIDITY-001, GWG-IDENTIFICATION-EVIDENCE-001.
      **Nachweis:** `gwg-expiry-check-db.test.ts`, `requests/actions.test.ts`.

### Oberfläche der Kanzlei und Prüferansicht

- [x] **NP-06 (niedrig, neu seit `main`) Werkbank sprang weiter und verwarf ungespeicherte Eingaben** (`.../fibu/buchungen/[batchId]/_workbench/workbench.tsx`).
      Die ersatzweise gezeigte Transaktion wird jetzt als Auswahl festgehalten. Nachgang zu FP-L1-N06. Regel: FIBU-DIENST-001.
      **Nachweis:** `werkbank-eingaben.test.tsx`.
- [x] **NP-07 (niedrig, neu seit `main`) Belegsuche blätterte mit geändertem Suchtext** (`.../_workbench/document-search.tsx`).
      Der Filter der angezeigten Treffer gilt beim Blättern weiter. Regel: FIBU-DIENST-001.
      **Nachweis:** `werkbank-belege.test.tsx`.
- [x] **NP-08 (niedrig, neu seit `main`) Nachtragsstapel bei gefilterter Liste nicht erkannt** (`.../fibu/buchungen/page.tsx`).
      Festgeschriebene Zeiträume werden unabhängig vom Anzeigefilter gelesen. Regel: FIBU-DIENST-001, FIBU-UNIT-001.
      **Nachweis:** `freie-umsaetze.test.tsx`.
- [x] **NP-09 (mittel, schon auf `main`) Prüferansicht: Ausgangsrechnungen ohne Titel, Download 404** (`apps/web/src/app/staff/pruefer/_lib/datei.ts`).
      Titel und Datei werden über die offene Bindung aufgelöst. Außerhalb der Freigabe, bei fremdem Mandanten oder Tenant, überholter Fassung und gelöster Bindung bleibt es bei 404. Regel: FIBU-NACHWEIS-001.
      **Nachweis:** `pruefer/datei-db.test.ts` (neu), `datei.test.ts`, `seiten.test.tsx`.
- [x] **NP-10 (niedrig, neu seit `main`) Titelsuche der Belege nannte den falschen Eingangstag** (`.../fibu/belege/titelsuche.tsx`).
      Die Spalte heißt „Übernommen“, und der Link führt in eine Liste, die den Beleg enthält. Der Datumsfilter bleibt eine Grenze, siehe unten. Regel: FIBU-DIENST-001.
      **Nachweis:** `listen-blaettern.test.tsx`, `buchungen-belegtitel.test.ts`.
- [x] **NP-11 (niedrig, schon auf `main`) Wissensartikel: Kategorie eines anderen Tenants ungeprüft übernommen** (`apps/web/src/app/staff/(protected)/knowledge/actions.ts`).
      Anlegen und Bearbeiten nutzen dieselbe Prüfung.
      **Nachweis:** `articles-db.test.tsx`.
- [x] **NP-12 (niedrig, schon auf `main`) StBVV-Rechner: Auslage bei doppelten Leerzeichen nicht zuzuordnen** (`packages/tax/src/stbvv/calculator.ts`).
      Gebührenzeilen, Auslagen und Auswahl nutzen dieselbe vereinheitlichte Bezeichnung. Regel: STBVV-CALCULATION-001.
      **Nachweis:** `calculator.test.ts`, `calculator-form.test.tsx`.

### GwG-Selbstauskunft

- [x] **NP-13 (mittel, schon auf `main`) Einreichen aus veraltetem Fenster löschte neuere Angaben** (`apps/web/src/server/gwg-onboarding/submission-transaction.ts`).
      Die Einreichung nennt ihren Zwischenstand; weicht er ab, wird alles zurückgerollt und „Neu laden“ angeboten. Regel: GWG-SELF-ONBOARDING-001.
      **Nachweis:** `einladung-db.test.ts`, `draft-sync.test.tsx`.
- [x] **NP-14 (niedrig, schon auf `main`) Verlorene Speicherantwort galt als Änderung auf anderem Gerät** (`apps/web/src/server/gwg-onboarding/draft.ts`).
      Der Wizard wiederholt zuerst denselben Inhalt; der Server erkennt ihn und bestätigt. Regel: GWG-SELF-ONBOARDING-001.
      **Nachweis:** `draft.test.ts`, `draft-sync.test.tsx`.
- [x] **NP-15 (niedrig, schon auf `main`) Zweite Dateiwahl ließ eine Ausweiskopie verwaist zurück** (`apps/web/src/app/gwg-onboarding/wizard.tsx`).
      Während des Uploads ist das Feld gesperrt; eine nicht mehr passende Datei wird verworfen. Regel: GWG-SELF-ONBOARDING-001.
      **Nachweis:** `wizard-flow.test.tsx`.
- [x] **NP-16 (niedrig, schon auf `main`) Ersetzter Reisepass wurde mit falscher Ausweisart gespeichert** (`apps/web/src/app/gwg-onboarding/wizard.tsx`).
      Beschriftung folgt der Ausweisart; nach dem Entfernen beider Dateien beginnt ein neuer Personalausweis. Regel: GWG-SELF-ONBOARDING-001.
      **Nachweis:** `wizard-flow.test.tsx`.

### KI-Recherche und Anonymisierung

- [x] **NP-17 (mittel, schon auf `main`) Von Hand geschwärzte Stellen gingen in Rechtsfrage und Normanker an n8n** (`apps/web/src/server/risk/research.ts`).
      Beide Felder und der Governance-Typ sind jetzt Teil der bearbeitbaren Vorschau; gesendet wird nur diese Fassung. Regel: RISK-EXTERNAL-ANONYMIZATION-001.
      **Nachweis:** `research-payload.test.ts`, `eingabegrenzen.test.tsx`.
- [x] **NP-18 (mittel, schon auf `main`) Namen mit typografischem Apostroph blieben im Klartext** (`apps/web/src/server/risk/anonymize-patterns.ts`).
      Alle gängigen Apostrophzeichen gelten als gleich, auch bei Firmen. Regel: RISK-EXTERNAL-ANONYMIZATION-001.
      **Nachweis:** `anonymize.test.ts`.
- [x] **NP-19 (niedrig, schon auf `main`) Anschrift blieb bei „12 a“ statt „12a“ stehen** (`apps/web/src/server/risk/anonymize-patterns.ts`).
      Der Leerraum vor dem Zusatzbuchstaben ist in beiden Richtungen frei. Regel: RISK-EXTERNAL-ANONYMIZATION-001.
      **Nachweis:** `anonymize.test.ts`.

### Betrieb

- [x] **NP-20 (niedrig, neu seit `main`) Aufräumen von git hielt nach `update` die fibu-Sperre** (`scripts/ops/update.sh`).
      `git_ohne_sperren` schließt beide Sperren für git; das Aufräumen bleibt eingeschaltet. Gilt auch in `release.sh` und `signal.sh`.
      **Nachweis:** `ops-lib.test.sh`, `ops-tcms.test.sh`.
- [x] **NP-21 (mittel, schon auf `main`) `backup-full` schloss ohne root nie ab und ließ Klartext liegen** (`scripts/ops/backup.sh`).
      Der Export läuft mit der UID des Betreibers; alte Reste entfernt ein Hilfscontainer ohne Netz.
      **Nachweis:** `ops-lib.test.sh` (Docker als Attrappe).
- [x] **NP-22 (mittel, schon auf `main`) `backup-offsite` mit Schrägstrich machte das Backup unprüfbar** (`scripts/ops/backup.sh`).
      Der Pfad wird vor Upload und Beleg absolut aufgelöst.
      **Nachweis:** `ops-lib.test.sh` (Docker als Attrappe).

## Offene Befunde aus übernommenem Code

`packages/taxone-core`, `packages/taxone-ui` und `packages/fibu-contract` sind geprüfte Kopien. Die Behebung gehört in die Quelle, danach wird neu übernommen.

- [x] **NP-23 (mittel, schon auf `main`) Bankabgleich vermerkt den falschen Beleg als bezahlt** (`packages/taxone-core/src/bank.ts:998`).
      RG-123 gilt als genannt, wenn im Verwendungszweck RG-1234 steht. Bei gleichem Betrag wird ohne Rückfrage zugeordnet, auch bei fremder IBAN. Vorschlag: In `numberFinder` darf an eine Ziffer am Rand der Nummer keine weitere Ziffer anschließen.
      **Nachtrag vom 27. Dezember 2026:** behoben, [Nachweis](2026-12-27-taxone-uebernahme.md#befunde).
- [x] **NP-24 (niedrig, neu seit `main`) Monatspaket: teilweise bezahlte Rechnung fehlt unter „Was noch fehlt“** (`packages/taxone-core/src/package-service.ts:406`).
      Der Filter vergleicht den Anzeigetext. Vorschlag: nach Belegart und Status filtern.
      **Nachtrag vom 27. Dezember 2026:** behoben, [Nachweis](2026-12-27-taxone-uebernahme.md#befunde).
- [x] **NP-25 (niedrig, neu seit `main`) Versand-Mail fordert nach einer Teilzahlung weiter den ganzen Betrag** (`packages/taxone-core/src/monthly-service.ts:253`).
      Vorschlag: gezahlten Betrag und Rest nennen. Dabei klären, ob PDF und GiroCode beim vollen Betrag bleiben.
      **Nachtrag vom 27. Dezember 2026:** behoben, [Nachweis](2026-12-27-taxone-uebernahme.md#befunde).
- [x] **NP-26 (niedrig, neu seit `main`) Nach „Nein“ zur Doppelfrage legt dieselbe Datei die Buchung erneut an** (`packages/taxone-core/src/bank-duplicates.ts:617`).
      Belegt für Dateien mit einer Zeile und ohne Kontospalte. Vorschlag: Das Nein dauerhaft vermerken; das betrifft auch die Ablage in fibu.
      **Nachtrag vom 27. Dezember 2026:** behoben, [Nachweis](2026-12-27-taxone-uebernahme.md#befunde).
- [x] **NP-27 (niedrig, neu seit `main`) Monatspaket: Beleg mit Teilzahlung im Monat fehlt in der Belegtabelle** (`packages/taxone-core/src/package-service.ts:269`).
      Teilweise bestätigt: Das Verhalten steht fest, TX1-MON-004 sagt aber nicht, ob der Tag einer Teilzahlung als Zahlungstag gilt. Zuerst die Regel klären.
      **Nachtrag vom 27. Dezember 2026:** behoben, [Nachweis](2026-12-27-taxone-uebernahme.md#befunde).
- [x] **NP-28 (niedrig, schon auf `main`) Belegstapel verliert Eingaben nach Verbindungsabbruch** (`packages/taxone-ui/src/assignment-view.tsx:306`).
      Lücke in FP-L1-N04. Vorschlag: Entwurf je Beleg halten und bei einem Fehlschlag wieder einsetzen.
      **Nachtrag vom 27. Dezember 2026:** behoben, [Nachweis](2026-12-27-taxone-uebernahme.md#befunde).
- [x] **NP-29 (niedrig, neu seit `main`) Ansichten laden auch ohne Serverantwort nach, die Meldung geht verloren** (`packages/taxone-ui/src/monthly-view.tsx:221`).
      Weitere Stellen: `travel-view.tsx:104`, `document-detail.tsx:1131`, `reading-poll.ts:55`. Vorschlag: nur nachladen, wenn der Server geantwortet hat.
      **Nachtrag vom 27. Dezember 2026:** behoben, [Nachweis](2026-12-27-taxone-uebernahme.md#befunde).
- [ ] **NP-30 (niedrig, schon auf `main`) Neubuchung übernimmt einen Teil der Stornobegründung in den Buchungstext** (`packages/fibu-contract/src/anzeige/stapel.ts:91`).
      Tritt ein, wenn die Begründung einen Gedankenstrich enthält. Vorschlag: fibu liefert Originaltext oder Grund als eigenes Feld.
      **Nachtrag vom 26. Dezember 2026:** behoben mit dem Vertrag von fibu `4dfb2b3`, Nachweis in der
      [Checkliste zur Vertragsanpassung](2026-12-26-vertragsanpassung.md). NP-23 bis NP-29 sind in fibu behoben;
      in den Kopien der Konsole fehlen sie weiter.

## Nachgeholte Nachweise zu FP-L1-N01, FP-L1-N04 und FP-L1-N07

Die Tests aus taxone liefen am übernommenen Stand `0084326`: Kern 932 und Oberfläche 92 bestanden, dazu `action-call.test.ts` der App. Zwei Dateien des Kerns (`repo-dateimodus`, `repo-zeichen`) brachen ab, weil der entpackte Stand kein Git-Repository war; sie prüfen nur Dateirechte und Zeichen. Der Quelltext stimmt mit den Kopien in der Konsole überein.

- [x] **FP-L1-N01:** `editor-lines.test.ts`, `editor-price-mode.test.ts`, `editor-stash.test.ts`; zusätzlich eine eigene Probe mit Öffnen, Speichern und Zurückholen.
- [x] **FP-L1-N07:** `inbound-base.test.ts`, `inbound-form.test.ts`; zusätzlich eine eigene Probe.
- [x] **FP-L1-N04:** `action-call.test.ts` besteht, im Belegstapel gehen Eingaben aber weiter verloren (NP-28).
      **Nachtrag vom 27. Dezember 2026:** behoben, [Nachweis](2026-12-27-taxone-uebernahme.md#befunde).

## Prüfläufe am behobenen Stand

| Prüfung                                                     | Ergebnis                                                                   |
| ----------------------------------------------------------- | -------------------------------------------------------------------------- |
| `pnpm lint`, Typecheck, `format:check`, `docs:check`        | bestanden                                                                  |
| `fachkatalog:check` und `fachkatalog:diff`                  | bestanden, 97 Regeln                                                       |
| Unit-Tests aller Pakete außer `db`                          | 13 877 bestanden, 66 ausgelassen                                           |
| Datenbanktests                                              | RLS 1197, Web 1567, Worker 318, Evidence 105, Mail 24, Mandate 8 bestanden |
| UI in Chromium und Firefox                                  | 136 bestanden                                                              |
| Betriebs-Suiten mit Compose-, nginx-, Signal- und Pin-Tests | bestanden, `ci-apt` nicht gelaufen                                         |
| Produktions-Build der Web-App                               | bestanden                                                                  |
| shellcheck 0.11.0                                           | nur die zwei bekannten Hinweise SC2329                                     |

Der erste Gesamtlauf deckte zwei Folgen der Behebungen auf: ein nicht ausdrücklich abgesichertes `await` im GwG-Wizard und den fehlenden Eintrag der neuen Datenbank-Suite in der Allowlist für `PrismaClient`. Beide sind behoben, danach liefen alle Web-Unit-Tests erneut. Die Datenbanktests liefen vor dieser letzten Änderung an `wizard.tsx`; sie betrifft nur die Oberfläche. Einige Signaltests scheiterten zunächst, weil der Aufruf im Hintergrund SIGINT ignorierte, und bestanden mit üblicher Signalbehandlung.

Migrationen, Schema und Abhängigkeiten sind unverändert. Schema-Drift, Frischinstallation und der fibu-Restore gegen PostgreSQL wurden deshalb nicht wiederholt.

## Grenzen der Nachweise

- NP-02: Der neue Test bricht ohne die Behebung schon an der ersten Liste ab. Für die Hinweise und das Portal ist das Scheitern nicht einzeln belegt.
- NP-05: Das Wiederöffnen je Ausweissatz ist nur mit Attrappen getestet.
- NP-10: Der Test zur Übernahme nach Mitternacht lief nicht gegen den alten Stand. Den alten Link belegt ein anderer Test.
- NP-21 und NP-22: Docker war eine Attrappe. Der Export mit eigener UID kann unter rootless Docker oder mit `userns-remap` scheitern.

## Weiter offen

- [ ] **Datumsfilter der Titelsuche (NP-10):** Er trifft den Tag der Übernahme. Ganz lösbar ist das erst, wenn fibu den Eingangszeitpunkt nennt und die Konsole ihn speichert.
- [ ] **Doppelte Anforderungen im Altbestand (NP-05):** Sie bleiben offen und sind von der Kanzlei zu schließen; Abfrage unten. Öffnet die Kanzlei eine alte Anforderung genau während des Tageslaufs, können noch zwei entstehen. Ein Index je Ausweissatz braucht eine Migration.
- [ ] **Beleg im signierten Verzeichnis (NP-22):** Betroffene Backups werden nicht bereinigt. `.offsite-receipt.txt` von Hand als `<verzeichnis>.offsite-receipt.txt` daneben verschieben.
- [ ] **Backup mit echtem Docker:** `backup-files`, `backup-full` als Benutzer der Gruppe `docker` und `backup-offsite` gegen einen echten Bucket.
- [ ] **Produktfrage (NP-16):** Soll der Mandant die Ausweisart selbst wählen dürfen?
- [ ] **Nicht nachgestellte Verdachtsfälle:** eine `.env` mit CRLF in `get_env`; stillliegende `tcms-db` oder `fibu-db` beim Release-Update; die Auswahl der Entwürfe für die AfA-Buchung bei mehr als 200 Stapeln.
- [ ] **Nicht geprüft:** Bedienung im echten Browser, echte Dienste (fibu, Redis, Objektspeicher, Mailserver, n8n), Sperrkonflikte während der Migrationen und die fachliche Richtigkeit der Steuerregeln.
- [x] **E2E-Suite, Upgrade-Pfad, Restore und Image-Bau:** am 26. Dezember lokal nachgeholt, alle grün ([Läufe](2026-12-23-bullmq-6.md#läufe-am-übertragenen-stand)).
- [ ] **Forgejo-Lauf** mit diesen Jobs steht weiter aus, bis der Runner Docker hat.
- [ ] **Fachliche Freigabe** der geänderten Regeln durch einen Berufsträger.

Lesende Abfrage für doppelte offene Anforderungen (nicht ausgeführt):

```sql
SELECT r.tenant_id, r.client_id, d.document_set_id, array_agg(r.id ORDER BY r.created_at)
FROM request r JOIN gwg_id_document d ON d.id = r.linked_gwg_id_document_id
WHERE r.status IN ('OPEN', 'IN_PROGRESS', 'RESPONDED')
GROUP BY 1, 2, 3 HAVING count(*) > 1;
```
