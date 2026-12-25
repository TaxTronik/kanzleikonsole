# Abgleich früherer Berichte

Stand: 22. Dezember 2026. Aus 40 früheren Berichten standen 361 Punkte offen. 157 davon sind
erledigt oder entfallen, 204 bleiben offen; je Punkt steht der Grund oder der Nachweis. Die
Wortlaute sind gekürzt, maßgeblich ist der jeweilige Bericht. Punkte des fibu-Moduls sind nur
gezählt; sie gehören zu dessen eigener Prüfung.

## Projektprüfung vom 6. September 2026

[Bericht](../2026-09-06-projektpruefung.md)

- [ ] Live-Microsoft-365, vollständiges Browser-E2E und externe KoSIT-Validierung offen **Stand:**
      KoSIT läuft als eigener Job in ci.yml, das volle E2E im Job e2e-paranoid; die Live-Abnahme mit
      Microsoft 365 bleibt Betrieb (MAIL-INBOX-001).

## Zweite lokale Qualitätsprüfung vom 7. September 2026

[Bericht](../2026-09-07-codequalitaet-2.md)

- [x] BWA-Mapping: 1051 als Umsatz, 1300 als Ersatz für das Ergebnis vor Steuern **Stand:**
      Technisch korrigiert, steht so in BWA-IMPORT-MAPPING-001; Browserfälle zu getrennten Achsen am 22. Dezember grün.

## Dritte lokale Sicherheitsprüfung vom 7. September 2026

[Bericht](../2026-09-07-sicherheitspruefung-3.md)

- [ ] Recherchevorschau ist serverseitig nicht an einen Datenstand gebunden **Stand:** Dokumentierte
      Abweichung in RISK-EXTERNAL-ANONYMIZATION-001 mit Prüffragen; eine erzwungene Vorschau ist
      eine Produktentscheidung.

## Quellcodeprüfung vom 1. Oktober 2026

[Bericht](../2026-10-01-vollpruefung.md)

- [ ] Fachliche Freigaben **Stand:** Freigabe durch einen Berufsträger.
- [ ] Dokumentversionen ohne storageVersionId **Stand:** Nachtrag nur mit unabhängigem
      Byte-/Hashabgleich am Bestand (Betrieb).
- [x] Verwaister geschützter Blob nach verlorenem Risk-Archivvergleich **Stand:** Behoben:
      `server/risk/archive.ts` und raw-store.ts journalisieren die Speicherabsicht vor dem
      Schreiben; storage-orphan-cleanup löst offene Absichten auf.
- [ ] Laufreste nach hartem Abbruch von Restore oder Drill **Stand:** Betrieb: Abgleich mit aktiven
      Läufen.
- [ ] Losprotokoll ohne kryptographische Bindung der attemptId **Stand:** Schnittstelle des externen
      Dienstes; Klärung durch den Betreiber.
- [ ] Externe Dienste, FIDO-Hardware, IBM-QPU, vollständiger Wiederanlauf **Stand:** Nur mit echten
      Diensten und Betreiber prüfbar.

## Dependency-Audit 4230 (5.11.2026)

[Bericht](../2026-11-05-dependency-audit-4230.md)

- [ ] Live-Abnahme mit Microsoft 365 aus MAIL-INBOX-001 **Stand:** Betrieb: braucht ein echtes
      Postfach.

## Dependency-Audit 2026-11-17

[Bericht](../2026-11-17-dependency-audit.md)

- [ ] picomatch ohne veröffentlichten Fixstand (nur Entwicklung) **Stand:** Im Lockfile stehen 2.3.2
      und 4.0.7. Ob es inzwischen einen Fixstand gibt, zeigt nur ein Audit mit Netzzugriff (Job
      Dependency Audit).

## Nachprüfung der CVP-Aufgaben vom 20. November 2026

[Bericht](../2026-11-20-cvp-nachpruefung.md)

- [x] Befund 5: Beleg ohne Aufbewahrungsende steht in der Löschprüfung, die Aktion lehnt ab
      **Stand:** Festgelegt in GWG-RETENTION-DESTRUCTION-001 und gwgAufbewahrungAbgelaufen
      (packages/gwg/src/retention.ts): Der Beleg bleibt sichtbar, die Aktion nennt das fehlende
      Aufbewahrungsende.
- [x] Befund 6: Auslagentext nennt den internen Code **Stand:** Behoben: Bezeichnungen in
      `server/stbvv/service.ts` (AUSLAGEN-Texte mit § 17 StBVV).
- [x] Befund 7: Hebesatz mit 400 % vorbelegt **Stand:** Behoben, siehe [Behebung](behebung.md),
      „Hebesatz mit 400 % vorbelegt“: keine Vorbelegung mehr, ohne Eingabe keine Beträge.
- [ ] Recherchehinweise: Nachtrag bei wiederhergestellter Sicht, Empfang durch zuständige Person,
      Idempotenz je Auftrag **Stand:** Produktentscheidung; das heutige Verhalten ist im Bericht als
      Matrix belegt und unverändert.
- [ ] Späte Rechercheergebnisse nach Archivierung **Stand:** Entscheidung eines Berufsträgers
      (RISK-ARCHIVE-SNAPSHOT-001). Von Hand eingetragene Ergebnisse weist die Anwendung seit
      [N57](behebung.md#n57) am archivierten Stand ab.
- [ ] Kalte Wiederherstellung mit dem Betreiber **Stand:** Betrieb: Offsite-Kopie und offline
      verwahrte Schlüssel nötig. Der Runbook-Fehler zu redis_data ist korrigiert
      (docs/operations/disaster-recovery.md).

## Vollprüfung der Kanzleikonsole vom 20. November 2026

[Bericht](../2026-11-20-vollpruefung.md)

- [ ] Aufgaben im CVP-Modus und Betreiberprüfungen **Stand:** Bearbeitet in
      2026-11-20-cvp-nachpruefung.md; Rest siehe dort.
- [ ] Doppelfunktion von GwG- und Steuerunterlagen **Stand:** Frage an den Berufsträger; Prüffragen
      stehen in den Regeln.
- [ ] Bestand und Sonderfristen **Stand:** Frage an den Berufsträger; Prüffragen stehen in den
      Regeln.
- [ ] Abrechnung (§§ 16, 17, 41 StBVV) **Stand:** Frage an den Berufsträger; Prüffragen stehen in
      den Regeln.
- [ ] Wirtschaftsjahr und individuelle Termine **Stand:** Frage an den Berufsträger; Prüffragen
      stehen in den Regeln.

## Nachprüfung vom 21. November 2026 – Berliner Kalendertag

[Bericht](../2026-11-21-berliner-kalendertag.md)

- [ ] Auswahlzeitraum beim Quantenlos. Der Fachkatalog beschreibt UTC-Tagesgrenzen. Ob die Kanzlei
      für einen Auftrag lokale… **Stand:** Fachliche Entscheidung der Kanzlei; die Prüffrage steht
      in der Regel.
- [ ] Gespeicherte Schutzfristen. Die Bestandsprüfung vor einer Produktivfreigabe aus der
      Vollprüfung bleibt offen. Der nächste… **Stand:** Betrieb/Kanzlei: Abgleich gespeicherter
      Schutzfristen am produktiven Bestand.

## CI-Nachprüfung für Formulare und Berliner Tagesgrenzen vom 21. November 2026

[Bericht](../2026-11-21-ci-bedienpruefung.md)

- [ ] Die Kanzlei muss für den Auswahlzeitraum beim Quantenlos entscheiden, wann ein lokal gemeinter
      Auswahltag beginnt. **Stand:** Fachliche Entscheidung der Kanzlei; die Prüffrage steht in der
      Regel.
- [ ] Der produktive Bestand gespeicherter Schutzfristen ist vor Freigabe mit den Akten
      abzugleichen. Die ursprüngliche… **Stand:** Betrieb/Kanzlei: Abgleich am produktiven Bestand.
- [ ] Runner-Kapazität im Betrieb. Die Protokolle desselben Quality-Runners zeigen vier gleichzeitig
      aktive Jobs. Das… **Stand:** Betrieb: nur auf dem Server bzw. mit den Runnern der Kanzlei
      prüfbar. runner.capacity.

## Nachprüfung von Imagepflege und Codeabbau am 21. November 2026

[Bericht](../2026-11-21-nachpruefung-imagepflege-und-codeabbau.md)

- [x] PostgreSQL hält das Release-Gate offen. Am gewählten Digest… **Stand:** Erledigt durch die
      Einzelbewertung `scripts/ci/postgres-gosu-assessment.mjs` für den gepinnten Digest f3ee138d…;
      ein neuer Digest verlangt eine neue Bewertung.
- [ ] HIGH-Befunde nachverfolgen. Für ClamAV meldet Trivy libxml2 2.13.9-r2, CVE-2026-86144, behoben
      in r3. Der nächste… **Stand:** libxml2 im ClamAV-Image prüft
      `scripts/ci/clamav-libraries.mjs`, das Image steht auf 1.5.5; die HIGH-Nachverfolgung im
      täglichen Bericht bleibt Aufgabe des Release-Betriebs.
- [ ] Forgejo und Produktion. Bot-Kommentare und PRs im Dependency Dashboard #3 und die laufenden
      Produktionsdigests sind nach… **Stand:** Betrieb: Bestand und laufende Digests der Produktion
      sind hier nicht einsehbar.
- [ ] Weitere Vorhaben. Der externe API-Pilot benötigt einen benannten Verbraucher und den
      freigegebenen… **Stand:** n8n-Dokumentationskonflikt erledigt (Nachtrag in docs/adr/0013); der
      API-Pilot braucht einen benannten Verbraucher (Entscheidung).
- [ ] Betriebsnachprüfung. Die Freigabe wartet auf einen erneut gescannten PostgreSQL-Digest ohne
      den sperrenden Befund. Der… **Stand:** Betrieb: Bestand und laufende Digests der Produktion
      sind hier nicht einsehbar.
- [ ] Hersteller-Rebuild abwarten. Am 21. November wurde entschieden, das offizielle Image
      beizubehalten. Sobald Docker einen… **Stand:** Hersteller-Rebuild von PostgreSQL ohne die alte
      gosu-Datei abwarten; bis dahin gilt die Einzelbewertung.
- [x] Freigaberegel. Das zu diesem Zeitpunkt vereinbarte Gate sperrte den Trivy-Paketbefund weiter.
      Ein nur wegen dieser CVE… **Stand:** Erledigt durch die Einzelbewertung
      `scripts/ci/postgres-gosu-assessment.mjs` für den gepinnten Digest f3ee138d…; ein neuer Digest
      verlangt eine neue Bewertung.
- [ ] Betrieb und nächste Image-Version. Der Vergleich mit den tatsächlich laufenden
      Produktionsdigests und der nächste… **Stand:** Betrieb: Bestand und laufende Digests der
      Produktion sind hier nicht einsehbar.

## Kanzleikonsole und TCMS am 21. November 2026

[Bericht](../2026-11-21-tcms-integration-und-imagepflege.md)

- [x] Vor dem nächsten TCMS-Upgrade den Zielstand festlegen, die beiden Pakete über das Sync-Skript
      übernehmen und die sechs… **Stand:** Erledigt: packages/tcms-contract und tcms-domain sind
      vendort, die Seiten nutzen den Vertrag; Guard am 22. Dezember grün.
- [x] Umsetzung der drei Extraktionen. Die Vergleiche belegen den heutigen Stand. Bei einer
      Umsetzung dieselben Beispiele als… **Stand:** Konsole-Teile erledigt: Risikomatrix kommt aus
      @taxtronik/tcms-domain (components/tcms/risiken/labels.ts), Planbeträge aus `lib/bwa-plan.ts`
      (alle Ansichten). Der TCMS-Teil liegt im TCMS-Repository.
- [ ] TCMS-Fehlerlisten. Fünf Serviceadapter erzeugen aus Schemafehlern denselben Fehlertyp. Bei 51
      Feldfehlern lieferte die… **Stand:** Interne Grenze der Fehlerlisten liegt im TCMS-Repository;
      keine Datei der Konsole.
- [ ] Partner-Pilot. Für eigene Workflows ist n8n schon ein nutzbarer Einstieg. Für einen
      unabhängigen Partner bietet sich als… **Stand:** Produktentscheidung: Verbraucher, Mandanten
      und Felder für einen Partner-Pilot.
- [x] Dokumentation der n8n-Aktivierung abgleichen. Das ADR verlangt einen erfolgreichen Test vor
      Aktivierung. Implementierung… **Stand:** Erledigt: Nachtrag „Aktivierung und laufende Prüfung“
      in `docs/adr/0013-workflow-spezifische-n8n-ziele.md`.
- [ ] Update und laufender Betrieb. Den geprüften Kandidaten an allen drei Stellen gemeinsam
      übernehmen und den tatsächlich… **Stand:** Image im Repository aktuell (ClamAV 1.5.5 mit
      Digest); der laufende Digest in der Produktion ist Betrieb.
- [x] Security-CI erweitern. Zuerst ClamAV separat von der Sammelgruppe aktuell halten. Gepinnte
      externe Laufzeitimages aus… **Stand:** Erledigt: `scripts/ci/scan-service-images.mjs` scannt
      alle Fremdimages je Digest in security.yml.
- [ ] Weitere Renovate-Schritte. Beim nächsten Bot-Lauf das Dashboard aktualisieren und die
      verbleibenden Gruppen neu bewerten.… **Stand:** Laufende Renovate-Pflege; keine einzelne
      Änderung.

## Code-Sweep am 1. Dezember 2026

[Bericht](../2026-12-01-codesweep.md)

- [x] Audit-Hashkette verzweigt sich unter REPEATABLE READ und SERIALIZABLE. `record()` liest den
      Vorgänger-Hash nach dem… **Stand:** Behoben; Regressionstest am 22. Dezember erneut grün:
      `packages/evidence/src/__tests__/record-isolation-db.test.ts` (5).
- [x] Formular-Einreichung ohne Mandanten-Zugriffsprüfung lesbar. Die Seite
      `/staff/forms/submissions/[id]` prüft Anmeldung und… **Stand:** Behoben; Regressionstest am 22. Dezember erneut grün:
      `staff/(protected)/forms/submissions/[id]/__tests__/page-access.test.tsx`.
- [x] Tagesabschluss lässt heute mit Uhrzeit fällige Anforderungen aus. Die Quelle filtert
      `dueAt = horizont`, der Horizont ist… **Stand:** Behoben; Regressionstest am 22. Dezember
      erneut grün: `server/fristen/__tests__/anforderungen-berliner-tag.test.ts` und -db.test.ts.
- [x] Storno eines versendeten Korrekturbelegs ist nicht gesperrt. `cancelInvoice` prüft
      `stornoOfId` des zu stornierenden… **Stand:** Behoben; Regressionstest am 22. Dezember erneut
      grün: `server/invoicing/__tests__/invoice-actions.test.ts` (Korrekturbeleg nicht erneut
      stornierbar).
- [x] Restore prüft die Integrität nicht, wenn kein Backup-Eintrag existiert. `getExpectedSha`
      liefert bei fehlendem… **Stand:** Behoben; Regressionstest am 22. Dezember erneut grün:
      `server/backup/__tests__/restore-integrity.test.ts`.
- [x] Staff-Upload hängt Dokumente an beliebige Analyse des Tenants. Für `analysisId` prüft die
      Commit-Route nur die Existenz… **Stand:** Behoben; Regressionstest am 22. Dezember erneut
      grün: `api/staff/documents/commit/__tests__/route-analysis-access.test.ts`,
      `staff/(protected)/clients/[id]/subsumtion/__tests__/vertrauliche-analyse-db.test.tsx`.
- [x] Vertretungsblock zeigt Anforderungen gesperrter Mandanten. `loadAbsenceCoverage` erhält keine
      Session und filtert die… **Stand:** Behoben; Regressionstest am 22. Dezember erneut grün:
      `server/absences/__tests__/coverage.test.ts`.
- [x] Auswertung nennt gesperrte Mandanten mit Stunden. Das Raw-SQL für „Top-Mandanten nach Stunden“
      filtert nur nach Tenant.… **Stand:** Behoben; Regressionstest am 22. Dezember erneut grün:
      `staff/(protected)/reports/__tests__/top-clients-access.test.ts` und top-clients-db.test.ts.
- [x] GwG-Ausweisablauf wertet abgelöste Nachweise weiter aus. Die Worker-Abfrage filtert nicht auf
      `supersededAt: null`. Die… **Stand:** Behoben; Regressionstest am 22. Dezember erneut grün:
      `apps/worker/src/jobs/__tests__/gwg-expiry-check.test.ts` und -db.test.ts.
- [x] Löschstichtag für Anforderungen rechnet das Jahresende in UTC. `requestPurgeCutoff` nutzt
      `ge…` **Stand:** Behoben; Regressionstest am 22. Dezember erneut grün:
      `apps/worker/src/jobs/__tests__/dsgvo-retention.test.ts`.
- [x] RSS-Parser mit quadratischer Laufzeit. Der Ausdruck für `item` brauchte für präparierte
      Eingaben von 120, 240 und 480 KB… **Stand:** Behoben; Regressionstest am 22. Dezember erneut
      grün: `packages/rss/src/__tests__/parse-rss-linear.test.ts`.
- [x] Magic-Link-Anforderung unterscheidet bekannte Adressen über die Antwortzeit. Die
      Zufallsverzögerung läuft nur in den… **Stand:** Behoben; Regressionstest am 22. Dezember
      erneut grün: `server/auth/__tests__/magic-link.test.ts`.
- [x] IP-Limits zählen volle IPv6-Adressen. Die Normalisierung ist am Code nachgelesen: Es gibt
      keine Zusammenfassung auf ein… **Stand:** Behoben; Regressionstest am 22. Dezember erneut
      grün: `server/rate-limit/__tests__/ip-or-global-limit.test.ts`,
      `server/auth/__tests__/lockout.test.ts`.
- [x] Vernichtungsvermerk entfällt, wenn der Löschlauf abbricht. Der Job löscht in mehreren
      Transaktionen und schreibt… **Stand:** Behoben; Regressionstest am 22. Dezember erneut grün:
      `apps/worker/src/jobs/__tests__/dsgvo-retention.test.ts`.
- [x] Wiedervorlagen ausgeschiedener Mitarbeiter erreichen niemanden. Der Tageslauf verwirft
      Empfänger ohne aktiven Zugriff… **Stand:** Behoben; Regressionstest am 22. Dezember erneut
      grün: `apps/worker/src/jobs/__tests__/reminders-daily.test.ts`.
- [ ] Klagefristende nutzt den Feiertagskalender des Finanzamts. Nur gemeldet, Konflikt zwischen
      Regel und Code. Ein Test… **Stand:** Entscheidung eines Berufsträgers: maßgeblicher Ort des
      Feiertags für das Klagefristende (TAX-DEADLINE-WORKDAY-001). Code und Test bilden derzeit den
      Ort des Finanzamts ab.
- [x] DEL-Zeichen im Dokumenttitel macht Download und Vorschau unzustellbar. Reproduziert für den
      Header… **Stand:** Behoben; Regressionstest am 22. Dezember erneut grün:
      `packages/storage/src/__tests__/filename-header.test.ts`,
      `server/documents/__tests__/delivery-header-chars.test.ts`.
- [x] Widerrufene Sitzung kann weiter alle Sitzungen des Kontos widerrufen. Die Logout-Route liest
      das Token ohne… **Stand:** Behoben; Regressionstest am 22. Dezember erneut grün:
      `api/staff/force-logout/route.test.ts`,
      `server/auth/__tests__/logout-revoked-session.test.ts`.
- [x] Erschöpftes Passwortkontingent antwortet ohne Hashvergleich. Nur ein bestehendes Konto
      erreicht diesen Zweig. Ein Test… **Stand:** Behoben, siehe [Behebung](behebung.md), „Anmeldung
      ohne Hashvergleich bei erschöpftem Kontingent“; `server/auth/__tests__` am 22. Dezember grün.
- [x] Öffentliche Prüfseite erkennt ein gekürztes Kettenende nicht. Die Seite ruft `verifyChain`
      ohne Abgleich mit beobachteten… **Stand:** Behoben; Regressionstest am 22. Dezember erneut
      grün: `app/audit-verify/[token]/__tests__/page.test.tsx`.
- [x] Einspruchsfrist-Erinnerung wird nicht nachgeholt. Der Lauf erinnert an genau 14, 7 und 1
      Tagen. Ein Fehler in einem… **Stand:** Behoben, siehe [Behebung](behebung.md),
      „Einspruchserinnerung entfällt nach einem Ausfall“.
- [x] Kanzleiweite Versand-Eskalation verschwindet durch „Alle gelesen“ eines Einzelnen. Ein Test
      hält das Verhalten fest. **Stand:** Behoben, siehe [Behebung](behebung.md), „„Gelesen“ nimmt
      kanzleiweite Hinweise allen“.
- [x] `workflow-auto-resume` kann sich an 500 nicht bearbeitbaren Zeilen festfahren. Nur gemeldet,
      setzt einen Tenant mit… **Stand:** Behoben, siehe [Behebung](behebung.md), „Kontrollabgleich
      erreicht spätere Instanzen nie“.
- [x] Erschöpftes Passwortkontingent. Der Code begründet den fehlenden Hashvergleich mit Lastschutz.
      Ein Angleichen der… **Stand:** Behoben, siehe [Behebung](behebung.md), „Anmeldung ohne
      Hashvergleich bei erschöpftem Kontingent“.
- [ ] Klagefristende. Braucht die Entscheidung eines Berufsträgers zum maßgeblichen Ort. **Stand:**
      Wie Zeile 116: Entscheidung eines Berufsträgers.
- [x] Einspruchsfrist-Erinnerung an genau 14, 7 und 1 Tagen und „Alle gelesen“ bei kanzleiweiten
      Eskalationen. Tests halten… **Stand:** Behoben, siehe [Behebung](behebung.md),
      „Einspruchserinnerung entfällt nach einem Ausfall“ und „„Gelesen“ nimmt kanzleiweite Hinweise
      allen“.
- [ ] Altbestand. Die Anwendung bereinigt nicht: bereits verzweigte Audit-Ketten, früher
      geschriebene Tagesabschlüsse, positive… **Stand:** Nur am produktiven Bestand prüfbar.
      Verzweigte Ketten meldet der tägliche Prüflauf, Verfahren in
      `docs/operations/audit-kette-verzweigt.md`. Lesende Abfragen für Belege und
      Ausweis-Anforderungen stehen im
      [Bericht](../2026-12-21-vollpruefung.md#vor-dem-nächsten-release). Abgeschlossene
      Tagesabschlüsse bleiben unverändert.
- [x] „Als bezahlt markieren“ bei Korrekturbelegen. Unverändert. Regel und Tests sagen dazu nichts.
      **Stand:** Entschieden und umgesetzt bei den Rechnungsbefunden (INV-STORNO-REFERENCE-001,
      Stand 22.12.): Ein bezahlter Korrekturbeleg nimmt den Rückzahlungshinweis zurück;
      `invoices/[id]/__tests__/page.test.tsx` grün.
- [ ] Bedienproben. Keine der Korrekturen wurde im Browser oder mit Hilfstechnik geprüft. Der
      vollständige Playwright-Lauf… **Stand:** Forgejo-Lauf; lokal nicht nachstellbar. Der nächste
      vollständige CI-Lauf belegt ihn.
- [ ] Nicht gelaufen. Der Playwright-Lauf, der Compose-Test, `pnpm guard:supply-chain` und ein
      Forgejo-Lauf. Die isolierte… **Stand:** Forgejo-Lauf; lokal nicht nachstellbar. Der nächste
      vollständige CI-Lauf belegt ihn.
- [x] Sieben Jobs im Zeitlimit abgebrochen. `web`, `worker`, „Migrations, RLS, Drift“ und
      „Upgrade-Pfad“ endeten nach 20… **Stand:** Überholt: Job-Zeitlimits seither angehoben
      (daba7edb, 743580e6).
- [x] Image-Job weiter rot. Einziger blockierender Befund ist unverändert `n8nio/n8n:2.48.7`
      (CRITICAL mit Fix = 1… **Stand:** Überholt: n8n und n8nio/runners stehen auf 3.7.4 mit Digest
      `(infra/compose/docker-compose.yml`, .ci.yml, .dev.yml); der sperrende Befund entfiel damit
      (Bericht 2026-12-18-n8n-3-7-4.md).
- [ ] E2E Paranoid für `a5236cd9` (Task 5048) schlug fehl, für `9ab9b84f` bestand der Job. Das Log
      zu 5048 liegt nicht vor; die… **Stand:** Log des Laufs liegt nicht vor; Ursache nicht mehr
      feststellbar.
- [x] Unit Tests rot wegen eines Zeitlimits im Test. 746 von 755 Dateien bestanden, 6909 Tests
      bestanden, einer schlug fehl… **Stand:** kontrollbuch-seite.test.ts: eigenes Zeitlimit von 90
      s für die 150 Zufallsfälle.
- [ ] Runner-Einstellung. Beide Runner liefen zum Zeitpunkt der Prüfung noch mit `capacity: 4`
      (Start am 26. November). Host… **Stand:** Betrieb: nur auf dem Server bzw. mit den Runnern der
      Kanzlei prüfbar. runner.capacity.
- [x] Image-Job unverändert rot, allein wegen `n8nio/n8n:2.48.7`. **Stand:** Überholt: n8n und
      n8nio/runners stehen auf 3.7.4 mit Digest `(infra/compose/docker-compose.yml`, .ci.yml,
      .dev.yml); der sperrende Befund entfiel damit (Bericht 2026-12-18-n8n-3-7-4.md).

## Standprüfung am 1. Dezember 2026

[Bericht](../2026-12-01-standpruefung.md)

- [x] Kritischer Audit-Befund in `cross-spawn` 7.0.6. `pnpm audit --prod --audit-level high` meldet
      lokal einen kritischen… **Stand:** Behoben: Override cross-spawn 7.1.2 in pnpm-workspace.yaml.
- [ ] Engine-Prüfung hängt an der anonymen GitHub-API. Im Job 5019 (PR 15, Lauf 1369) antwortete…
      **Stand:** Teil im Code erledigt: scan-service-images.mjs nennt bei einer Ablehnung jetzt
      Restkontingent, Rücksetzzeit und Retry-After; damit ist belegbar, ob das Anfragelimit der
      Grund ist. Offen: authentifizierter Abruf oder Zwischenspeicher (Entscheidung, Token im
      Betrieb).
- [x] Sechs Renovate-PRs offen, keiner ist in diesem Zustand übernehmbar. Stand der letzten Läufe je
      PR: **Stand:** Überholt: PR/Vorschlag des Renovate-Bots aus dem Dezember; die Fassungen stehen
      inzwischen im Repository bzw. der Bot baut seine PRs neu.
- [x] Hersteller-Rebuild von PostgreSQL liegt vor. PR 12 enthält für `postgres:18-alpine3.23` den
      Digest… **Stand:** Erledigt durch die Einzelbewertung
      `scripts/ci/postgres-gosu-assessment.mjs` für den gepinnten Digest f3ee138d…; ein neuer Digest
      verlangt eine neue Bewertung.
- [ ] HIGH-Befunde der gepinnten Images sind gestiegen. Im Lauf 1369 standen für die unveränderten
      Digests von `main` 67… **Stand:** Laufende Nachverfolgung im täglichen Bericht
      (Release-Betrieb).
- [ ] Auswahlzeitraum beim Quantenlos und Bestandsprüfung gespeicherter Schutzfristen: Entscheidung
      der Kanzlei und Abgleich… **Stand:** Fachliche Entscheidung der Kanzlei; die Prüffrage steht
      in der Regel.
- [ ] Runner-Kapazität im Betrieb. Die heutigen Dienststartfehler sind ein weiterer Hinweis, kein
      Nachweis. CI-Bedienprüfung **Stand:** Betrieb: nur auf dem Server bzw. mit den Runnern der
      Kanzlei prüfbar.
- [ ] TCMS-Upgrade mit Zielstand und sechs Aufrufern, Umsetzung der Extraktionen, Grenze der
      TCMS-Fehlerlisten, Update im… **Stand:** Siehe 2026-11-21-tcms-integration: Konsole-Teile
      erledigt, Rest TCMS-Repository und Betrieb.
- [ ] Abgleich der laufenden Produktionsdigests, Dependency Dashboard, externer API-Pilot und
      Dokumentationskonflikt zur… **Stand:** n8n-Konflikt erledigt; Produktionsdigests und API-Pilot
      bleiben Betrieb/Entscheidung.
- [ ] Offene Entscheidungen der CVP-Nachprüfung. CVP-Nachprüfung **Stand:** Siehe Einträge zu
      2026-11-20-cvp-nachpruefung.md.
- [ ] Forgejo-Lauf nach dem Push. Der Stand ist nicht committet. Ausstehend sind der Quality-Job mit
      demselben… **Stand:** Forgejo-Lauf; lokal nicht nachstellbar. Der nächste vollständige CI-Lauf
      belegt ihn.
- [x] n8n sperrt das Release-Gate mit derselben CVE. In Task 5038 meldete Trivy für
      `n8nio/n8n:2.48.7` einen kritischen Befund… **Stand:** Überholt: n8n und n8nio/runners stehen
      auf 3.7.4 mit Digest `(infra/compose/docker-compose.yml`, .ci.yml, .dev.yml); der sperrende
      Befund entfiel damit (Bericht 2026-12-18-n8n-3-7-4.md).
- [ ] Forgejo-Lauf für die Dialogkorrektur. Die Korrektur ist lokal geprüft und noch nicht gepusht.
      Ausstehend sind Unit-Tests… **Stand:** Forgejo-Lauf; lokal nicht nachstellbar. Der nächste
      vollständige CI-Lauf belegt ihn.

## Scan-Abdeckung für `libxml2` im ClamAV-Image am 2. Dezember 2026

[Bericht](../2026-12-02-clamav-libxml2-scanpruefung.md)

- [x] PR 10, 13, 14, 15, 16 und 17 schließen (offen aus dem PR-Bericht). Laut Forgejo-API am Abend
      des 2. Dezember alle noch… **Stand:** Überholt: PR/Vorschlag des Renovate-Bots aus dem
      Dezember; die Fassungen stehen inzwischen im Repository bzw. der Bot baut seine PRs neu.
- [x] `cross-spawn` im n8n-Image, PR 11 und 12 und Trivy 0.77.0 (frühestens ab dem 8. Dezember)
      bleiben wie im Folgebericht offen. **Stand:** Überholt: n8n und n8nio/runners stehen auf 3.7.4
      mit Digest `(infra/compose/docker-compose.yml`, .ci.yml, .dev.yml); der sperrende Befund
      entfiel damit (Bericht 2026-12-18-n8n-3-7-4.md). Überholt: Trivy 0.77.0 mit Digest in
      `scripts/ci/setup-trivy.sh`.
- [x] Forgejo-Lauf für diesen Stand, insbesondere der Image-Job mit der zusätzlichen NVD-Abfrage vom
      Runner aus. Erwartet… **Stand:** Laut Nachtrag im Punkt gelaufen (Lauf 1405, 1436).
- [ ] CVEs ohne NVD-Analyse. Einträge, denen die NVD noch keine Konfiguration zugeordnet hat,
      erfasst die Prüfung nicht… **Stand:** Zweite Quelle für CVEs ohne NVD-Analyse (z. B. OSV):
      Entscheidung und Netzzugriff nötig.
- [ ] Andere Images. Ob die übrigen sechs gescannten Fremdimages Systembibliotheken ohne
      Paketeigentümer mitbringen, ist nicht… **Stand:** Inventar je Fremdimage braucht die Images;
      Auftrag des Release-Betriebs.
- [ ] Beobachtung zur Engine-Prüfung, nicht geändert: Sie fragt weiter über `cpeName` ab. Für ClamAV
      1.4.99 lieferte `cpeName…` **Stand:** Umstellung der Engine-Prüfung auf virtualMatchString
      ändert ein Sicherheitsgate und lässt sich nur gegen die NVD prüfen; Netzaufrufe waren
      untersagt.

## n8n 3.4.2, Trivy 0.76.2 und offene Renovate-PRs am 2. Dezember 2026

[Bericht](../2026-12-02-n8n-3-4-2-trivy-und-renovate-prs.md)

- [x] Sperrender `cross-spawn`-Befund im n8n-Image (offen aus dem Upgrade-Bericht und der
      Standprüfung). Auch 3.4.2 enthält… **Stand:** Überholt: n8n und n8nio/runners stehen auf 3.7.4
      mit Digest `(infra/compose/docker-compose.yml`, .ci.yml, .dev.yml); der sperrende Befund
      entfiel damit (Bericht 2026-12-18-n8n-3-7-4.md).
- [x] Renovate-PRs ohne gelesene Ursache (offen aus der Standprüfung). Die Ursachen sind jetzt aus
      den Job-Logs gelesen, siehe… **Stand:** Überholt: PR/Vorschlag des Renovate-Bots aus dem
      Dezember; die Fassungen stehen inzwischen im Repository bzw. der Bot baut seine PRs neu.
- [x] Neuer PostgreSQL-Digest `339a86bf…` (offen aus der Standprüfung). In PR 12 weiterhin sperrend;
      Rohbericht und Binär-Hash… **Stand:** Erledigt durch die Einzelbewertung
      `scripts/ci/postgres-gosu-assessment.mjs` für den gepinnten Digest f3ee138d…; ein neuer Digest
      verlangt eine neue Bewertung.
- [ ] Engine-Prüfung an der anonymen GitHub-API (offen aus der Standprüfung). Im Job 5154 (PR 12)
      erneut HTTP 403. **Stand:** Teil im Code erledigt: scan-service-images.mjs nennt bei einer
      Ablehnung jetzt Restkontingent, Rücksetzzeit und Retry-After; damit ist belegbar, ob das
      Anfragelimit der Grund ist. Offen: authentifizierter Abruf oder Zwischenspeicher
      (Entscheidung, Token im Betrieb).
- [x] Übernahme der PRs 10 und 13 bis 17 mit den genannten Ergänzungen und Prüfungen. Nachtrag vom 2. Dezember: PR 16 und 17… **Stand:** Überholt: PR/Vorschlag des Renovate-Bots aus dem
      Dezember; die Fassungen stehen inzwischen im Repository bzw. der Bot baut seine PRs neu.
- [ ] Forgejo-Lauf für diesen Stand mit dem neuen Scanner steht aus. **Stand:** Forgejo-Lauf; lokal
      nicht nachstellbar. Der nächste vollständige CI-Lauf belegt ihn.
- [x] `cross-spawn` im n8n-Image sperrt weiter den Image-Job (Entscheidung offen). Nachtrag vom 7.
      Dezember: Mit n8n 3.4.5… **Stand:** Überholt: n8n und n8nio/runners stehen auf 3.7.4 mit
      Digest `(infra/compose/docker-compose.yml`, .ci.yml, .dev.yml); der sperrende Befund entfiel
      damit (Bericht 2026-12-18-n8n-3-7-4.md).
- [x] Trivy 0.77.0 frühestens ab dem 8. Dezember, dann ebenfalls mit Signaturprüfung. **Stand:**
      Überholt: Trivy 0.77.0 mit Digest in `scripts/ci/setup-trivy.sh`.

## n8n-Upgrade von 2.48.7 auf 3.4.1 am 2. Dezember 2026

[Bericht](../2026-12-02-n8n-3-upgrade.md)

- [x] Der kritische Befund bleibt. Auch 3.4.1 enthält `cross-spawn` 7.0.6 (CVE-2026-137199, behoben
      ab 7.1.0) und sperrt den… **Stand:** Überholt: n8n und n8nio/runners stehen auf 3.7.4 mit
      Digest `(infra/compose/docker-compose.yml`, .ci.yml, .dev.yml); der sperrende Befund entfiel
      damit (Bericht 2026-12-18-n8n-3-7-4.md).
- [ ] Forgejo-Lauf. E2E, Release-Image-Smoke mit `app worker n8n --wait` und der tägliche Image-Job
      laufen erst nach dem Push.… **Stand:** Forgejo-Lauf; lokal nicht nachstellbar. Der nächste
      vollständige CI-Lauf belegt ihn.
- [ ] Oberfläche hinter dem Reverse-Proxy. Die Bedienprobe oben lief direkt gegen `127.0.0.1`. Ob
      die Content-Security-Policy… **Stand:** Betrieb: CSP der n8n-Oberfläche hinter dem Proxy der
      Kanzlei.
- [ ] Produktivbestand. Vor dem Update auf dem Server `binaryData` prüfen und `backup-full`
      erstellen. Der laufende… **Stand:** Betrieb: Bestand und laufende Digests der Produktion sind
      hier nicht einsehbar.
- [x] Renovate-PR 12. Er enthält n8n 2.50.5. Nach dem Merge dieses Stands darf sein n8n-Anteil nicht
      übernommen werden; die… **Stand:** Überholt: PR/Vorschlag des Renovate-Bots aus dem Dezember;
      die Fassungen stehen inzwischen im Repository bzw. der Bot baut seine PRs neu.
- [x] Lokale Entwicklungsumgebung. Der laufende Dienst `taxtronik-n8n` nutzt noch 2.33.7 und wurde
      nicht verändert. Er wechselt… **Stand:** Lokale Umgebung; docker-compose.dev.yml steht auf
      3.7.4, der Container wechselt beim nächsten Neuerzeugen.
- [ ] Übernommen und hier nicht bearbeitet: Dokumentationskonflikt zur n8n-Aktivierung und
      Nachverfolgung der HIGH-Befunde der… **Stand:** n8n-Dokumentation erledigt (ADR 0013);
      HIGH-Nachverfolgung bleibt Release-Betrieb.
- [ ] Forgejo-Lauf mit Release-Smoke (Runner-Pull), Ops-Job mit dem neuen Test und Image-Job mit
      acht Images steht wie oben aus. **Stand:** Forgejo-Lauf; lokal nicht nachstellbar. Der nächste
      vollständige CI-Lauf belegt ihn.
- [ ] Echter `./taxtronik update` auf einer Bestandsinstallation lief nicht; die Token-Erzeugung ist
      per `doctor`-Test und der… **Stand:** Betrieb: nur auf dem Server bzw. mit den Runnern der
      Kanzlei prüfbar.
- [ ] Weitere Härtung. n8n empfiehlt zusätzlich ein AppArmor-Profil gegen das Lesen fremder
      Prozessumgebungen. Es ist nicht… **Stand:** Zusätzliche Härtung (AppArmor-Profil):
      Entscheidung und Host nötig.
- [x] Python-Code-Nodes sind bewusst nicht freigegeben. Eine Freigabe braucht den Python-Runner im
      `command` und eine eigene… **Stand:** Bewusste Sperre, kein Fehler.

## Optimierung der n8n-Anbindung am 2. Dezember 2026

[Bericht](../2026-12-02-n8n-integration-optimierung.md)

- [ ] Nicht bearbeitet und an ihrer Quelle offen: sperrender `cross-spawn`-Befund im n8n-Image,
      Forgejo-Lauf, Produktivbestand… **Stand:** cross-spawn erledigt (n8n 3.7.4); Produktivbestand
      und Härtung bleiben Betrieb.
- [x] Datenbankprobe der Zielauswahl. Die Prisma-Filter des Probe-Jobs und der Alarmprüfung sind per
      Typprüfung und Mock-Test… **Stand:** n8n-connection-probe-db.test.ts prüft jetzt Zielauswahl
      und Betriebsalarm gegen PostgreSQL.
- [x] Oberfläche im Browser. Die neue Spalte ist per Render-Test geprüft, nicht in der laufenden
      Anwendung. **Stand:** Echte Komponente N8nWorkflowsSection mit dem Stylesheet der Anwendung in
      Chromium geöffnet (1440 und 390 px): Spalte „Vorlage“ zeigt aktuell, veraltet, Stand unbekannt
      und eigener Workflow, kein Seitenüberlauf, kein Skriptfehler. Nicht in der ganzen Anwendung
      mit echtem n8n.
- [ ] Produktentscheidung zur Aktivierung. Soll ein erfolgreicher Test vor dem Aktivieren wieder
      technisch erzwungen werden?… **Stand:** Produktentscheidung; bis dahin gilt ADR 0013.
- [ ] n8n Cloud ausgenommen. Die Ausnahme vom automatischen Test ist eine Produktentscheidung wegen
      des Ausführungskontingents… **Stand:** Produktentscheidung der Kanzlei; der neue DB-Test hält
      das heutige Verhalten fest.
- [ ] Bestehende API-Keys. Ohne `credential:update` aktualisiert TaxTronik das Signatur-Credential
      nicht; Import und Abgleich… **Stand:** Betrieb: Recht credential:update an vorhandenen Keys
      ergänzen; die Oberfläche meldet es.
- [x] Veraltete Vorlagen werden nur angezeigt, nicht aktualisiert. Ein Update ersetzt kanzleieigene
      Änderungen nicht… **Stand:** Beabsichtigt und in der Anwenderdoku beschrieben.
- [ ] Forgejo-Lauf mit Unit-, E2E- und Security-Jobs steht aus; nichts ist committet. **Stand:**
      Forgejo-Lauf; lokal nicht nachstellbar. Der nächste vollständige CI-Lauf belegt ihn.

## Renovate-PRs 10, 13, 14 und 15 am 2. Dezember 2026

[Bericht](../2026-12-02-renovate-prs-10-13-14-15.md)

- [x] PR 16 und 17 schließen (offen aus dem Security-Bericht). Am Abend des 2. Dezember noch offen;
      Renovate ist seit dem Push… **Stand:** Überholt: PR/Vorschlag des Renovate-Bots aus dem
      Dezember; die Fassungen stehen inzwischen im Repository bzw. der Bot baut seine PRs neu.
- [x] `cross-spawn` im n8n-Image sperrt weiter den Image-Job (Entscheidung offen, aus dem
      Upgrade-Bericht). **Stand:** Überholt: n8n und n8nio/runners stehen auf 3.7.4 mit Digest
      `(infra/compose/docker-compose.yml`, .ci.yml, .dev.yml); der sperrende Befund entfiel damit
      (Bericht 2026-12-18-n8n-3-7-4.md).
- [x] PR 11 und 12 bleiben offen wie im Folgebericht bewertet: PR 11 bricht einen Ops-Test, PR 12
      ist neu aufzubauen und… **Stand:** Überholt: PR/Vorschlag des Renovate-Bots aus dem Dezember;
      die Fassungen stehen inzwischen im Repository bzw. der Bot baut seine PRs neu.
- [x] Scan-Abdeckung für `libxml2` in ClamAV. Trivy sieht die mitgebaute Bibliothek nicht mehr, ein
      künftiger Befund darin… **Stand:** Erledigt: `scripts/ci/clamav-libraries.mjs` prüft die
      mitgebaute libxml2.
- [ ] Forgejo-Lauf für diesen Stand, insbesondere E2E und UI-Tests mit `@axe-core/playwright` 4.14.1
      und Playwright 1.65.1.… **Stand:** Forgejo-Lauf; lokal nicht nachstellbar. Der nächste
      vollständige CI-Lauf belegt ihn.
- [x] PR 10, 13, 14, 15, 16 und 17 schließt Renovate erst nach dem Push; nicht geprüft. **Stand:**
      Überholt: PR/Vorschlag des Renovate-Bots aus dem Dezember; die Fassungen stehen inzwischen im
      Repository bzw. der Bot baut seine PRs neu.
- [x] `cross-spawn` im n8n-Image, PR 11 und 12 und Trivy 0.77.0 (frühestens ab dem 8. Dezember)
      bleiben wie im Folgebericht offen. **Stand:** Überholt: n8n und n8nio/runners stehen auf 3.7.4
      mit Digest `(infra/compose/docker-compose.yml`, .ci.yml, .dev.yml); der sperrende Befund
      entfiel damit (Bericht 2026-12-18-n8n-3-7-4.md). Überholt: Trivy 0.77.0 mit Digest in
      `scripts/ci/setup-trivy.sh`.

## Security-PRs und Audit-Gate am 2. Dezember 2026

[Bericht](../2026-12-02-security-prs-und-audit-gate.md)

- [x] PR 10, 13, 14 und 15 bleiben offen, wie im Folgebericht bewertet. PR 15 enthält `minimatch`
      11.0.9 im Lockfile und muss… **Stand:** Überholt: PR/Vorschlag des Renovate-Bots aus dem
      Dezember; die Fassungen stehen inzwischen im Repository bzw. der Bot baut seine PRs neu.
- [x] `cross-spawn` im n8n-Image sperrt weiter den Image-Job (Entscheidung offen, aus dem
      Upgrade-Bericht). **Stand:** Überholt: n8n und n8nio/runners stehen auf 3.7.4 mit Digest
      `(infra/compose/docker-compose.yml`, .ci.yml, .dev.yml); der sperrende Befund entfiel damit
      (Bericht 2026-12-18-n8n-3-7-4.md).
- [ ] Forgejo-Lauf für diesen Stand. **Stand:** Forgejo-Lauf; lokal nicht nachstellbar. Der nächste
      vollständige CI-Lauf belegt ihn.
- [x] PR 16 und 17 schließen sich erst nach dem Push durch Renovate; nicht geprüft. **Stand:**
      Überholt: PR/Vorschlag des Renovate-Bots aus dem Dezember; die Fassungen stehen inzwischen im
      Repository bzw. der Bot baut seine PRs neu.
- [x] Künftige Advisories machen `main` jetzt rot, auch in Entwicklungswerkzeugen ab high. Das ist
      gewollt; die Behebung… **Stand:** Beabsichtigtes Verhalten des Audit-Gates.

## n8n 3.4.5 am 7. Dezember 2026

[Bericht](../2026-12-07-n8n-3-4-5.md)

- [x] Renovate-PRs. Stand der Forgejo-API am 7. Dezember: PR 10, 14, 16 und 17 hat Renovate am 3.
      Dezember geschlossen. PR 13… **Stand:** Überholt: PR/Vorschlag des Renovate-Bots aus dem
      Dezember; die Fassungen stehen inzwischen im Repository bzw. der Bot baut seine PRs neu.
- [x] PR 11 und 12 und Trivy 0.77.0 (frühestens ab dem 8. Dezember) bleiben wie im Folgebericht
      offen. **Stand:** Überholt: PR/Vorschlag des Renovate-Bots aus dem Dezember; die Fassungen
      stehen inzwischen im Repository bzw. der Bot baut seine PRs neu. Überholt: Trivy 0.77.0 mit
      Digest in `scripts/ci/setup-trivy.sh`.
- [ ] Übernommen und hier nicht bearbeitet, offen an ihrer Quelle: Oberfläche hinter dem
      Reverse-Proxy, Prüfung von… **Stand:** Betrieb: Bestand und laufende Digests der Produktion
      sind hier nicht einsehbar.
- [ ] Forgejo-Lauf für diesen Stand. Erwartet: Im Image-Job sperrt kein Image mehr, der Job ist
      damit erstmals seit dem 1.… **Stand:** Forgejo-Lauf; lokal nicht nachstellbar. Der nächste
      vollständige CI-Lauf belegt ihn.
- [ ] Renovate-PR 19 schlägt weiter 3.5.3 vor und ist nicht zu übernehmen, solange n8n die 3.5-Linie
      als Vorabversion führt. Ob… **Stand:** Entscheidung: Renovate für n8n auf stabile Releases
      begrenzen oder nicht.
- [x] Lokale Entwicklungsumgebung. Der laufende Dienst `taxtronik-n8n` nutzt weiter 2.33.7 und wurde
      nicht verändert, wie schon… **Stand:** Lokale Umgebung; docker-compose.dev.yml steht auf
      3.7.4.
- [ ] Produktivbestand. Der Wechsel 3.4.2 → 3.4.5 ist nur am Prüfstack belegt. Vor dem Update auf
      dem Server gilt weiter… **Stand:** Betrieb: Bestand und laufende Digests der Produktion sind
      hier nicht einsehbar.

## `@types/mailparser` und `minimatch` 11.0.10 am 9. Dezember 2026

[Bericht](../2026-12-09-mailparser-typen-und-minimatch-11-0-10.md)

- [ ] Übernommen und hier nicht bearbeitet, offen an ihrer Quelle: Forgejo-Lauf für `daf22c8c`, PR
      19 (n8n), Produktivbestand… **Stand:** Betrieb: Bestand und laufende Digests der Produktion
      sind hier nicht einsehbar. Übrige Teile überholt (n8n 3.7.4, Trivy 0.77.0).
- [ ] Forgejo-Lauf für diesen Stand. **Stand:** Forgejo-Lauf; lokal nicht nachstellbar. Der nächste
      vollständige CI-Lauf belegt ihn.
- [x] PR 18 schließt Renovate erst nach dem Push; nicht geprüft. **Stand:** Überholt: PR/Vorschlag
      des Renovate-Bots aus dem Dezember; die Fassungen stehen inzwischen im Repository bzw. der Bot
      baut seine PRs neu.

## Node.js 24.24.0 als Sicherheitsausnahme am 9. Dezember 2026

[Bericht](../2026-12-09-node-24-24-0-sicherheitsausnahme.md)

- [x] Basis-Image von Web und Worker (in der Bewertung als Pin-Stelle genannt): nicht umsetzbar,
      weil das offizielle Image… **Stand:** Überholt: beide Dockerfiles nutzen
      node:24.24.0-alpine3.24 mit Digest, .nvmrc 24.24.0 (Bericht
      2026-12-18-node-24-24-0-images.md).
- [x] Web und Worker bleiben auf Node 24.22.3 (`node:24-alpine3.23@3946fb78…`). Die Korrekturen
      wirken deshalb noch nicht in… **Stand:** Überholt: beide Dockerfiles nutzen
      node:24.24.0-alpine3.24 mit Digest, .nvmrc 24.24.0 (Bericht
      2026-12-18-node-24-24-0-images.md).
- [x] Nachzuholen, sobald das Image erscheint: `NODE_BASE_IMAGE` in beiden Dockerfiles auf
      `node:24-alpine3.24` mit Digest… **Stand:** Überholt: beide Dockerfiles nutzen
      node:24.24.0-alpine3.24 mit Digest, .nvmrc 24.24.0 (Bericht
      2026-12-18-node-24-24-0-images.md).
- [x] Container mit Node 24.24.0 nicht geprüft; siehe „Docker-Basis“. **Stand:** Überholt: beide
      Dockerfiles nutzen node:24.24.0-alpine3.24 mit Digest, .nvmrc 24.24.0 (Bericht
      2026-12-18-node-24-24-0-images.md).
- [x] Docker-Basis wie oben. Bis dahin bleibt der Bereich „Node-Sicherheitsrelease“ offen.
      **Stand:** Überholt: beide Dockerfiles nutzen node:24.24.0-alpine3.24 mit Digest, .nvmrc
      24.24.0 (Bericht 2026-12-18-node-24-24-0-images.md).
- [ ] Forgejo-Lauf für diesen Stand. **Stand:** Forgejo-Lauf; lokal nicht nachstellbar. Der nächste
      vollständige CI-Lauf belegt ihn.
- [x] n8n-Befunde auf `main`: Entscheidung weiter offen, siehe Umsetzungsbericht. Nicht Teil dieses
      Auftrags. **Stand:** Überholt: n8n und n8nio/runners stehen auf 3.7.4 mit Digest
      `(infra/compose/docker-compose.yml`, .ci.yml, .dev.yml); der sperrende Befund entfiel damit
      (Bericht 2026-12-18-n8n-3-7-4.md).

## Renovate 45 und Release-Age-Ausnahmen am 9. Dezember 2026

[Bericht](../2026-12-09-renovate-45-und-release-age-ausnahmen.md)

- [ ] Alles Weitere aus dem Dashboard bleibt offen wie in der Bewertung, siehe „Offene Punkte“.
      **Stand:** Laufende Renovate-Pflege und Reifezeiten; keine einzelne Änderung.
- [ ] Forgejo-Lauf für diesen Stand und der erste Renovate-Lauf mit 45.12.1. **Stand:**
      Forgejo-Lauf; lokal nicht nachstellbar. Der nächste vollständige CI-Lauf belegt ihn.
- [ ] Aus dem Dashboard weiter offen, wie in der Bewertung und im Umsetzungsbericht: Rest von PR 12
      (Reife ab 11. bis 15.… **Stand:** Laufende Renovate-Pflege und Reifezeiten; keine einzelne
      Änderung.

## Renovate-Dashboard am 9. Dezember 2026: Was ist übernehmbar?

[Bericht](../2026-12-09-renovate-dashboard-bewertung.md)

- [x] PR 11, 12 und 19 waren in den früheren Berichten nicht übernehmbar (Folgebericht, n8n 3.4.5);
      neu bewertet unten. **Stand:** Überholt: PR/Vorschlag des Renovate-Bots aus dem Dezember; die
      Fassungen stehen inzwischen im Repository bzw. der Bot baut seine PRs neu.
- [ ] Forgejo-Lauf für `e64d33fe` lief bei Abschluss dieser Bewertung noch. **Stand:** Forgejo-Lauf;
      lokal nicht nachstellbar. Der nächste vollständige CI-Lauf belegt ihn.
- [x] Betroffene Pakete stehen nur im Artefakt des Laufs; nicht eingesehen. **Stand:** Überholt: n8n
      und n8nio/runners stehen auf 3.7.4 mit Digest `(infra/compose/docker-compose.yml`, .ci.yml,
      .dev.yml); der sperrende Befund entfiel damit (Bericht 2026-12-18-n8n-3-7-4.md).
- [x] Abhilfe. PR 19 (n8n 3.6.0) hat dieselben zwei Befunde und ist eine Vorabversion. Stabil sind
      3.5.4 (7. Dezember) und… **Stand:** Überholt: n8n und n8nio/runners stehen auf 3.7.4 mit
      Digest `(infra/compose/docker-compose.yml`, .ci.yml, .dev.yml); der sperrende Befund entfiel
      damit (Bericht 2026-12-18-n8n-3-7-4.md).
- [x] Node.js. Renovate schlägt 24.23.0 vor (30. November). Am 7. Dezember erschien 24.24.0 als
      Sicherheitsrelease mit vier… **Stand:** Überholt: beide Dockerfiles nutzen
      node:24.24.0-alpine3.24 mit Digest, .nvmrc 24.24.0 (Bericht
      2026-12-18-node-24-24-0-images.md).
- [x] n8n-Befunde auf `main` (2 CRITICAL in 3.4.5): Pakete aus dem Artefakt bestimmen und 3.5.5
      prüfen. **Stand:** Überholt: n8n und n8nio/runners stehen auf 3.7.4 mit Digest
      `(infra/compose/docker-compose.yml`, .ci.yml, .dev.yml); der sperrende Befund entfiel damit
      (Bericht 2026-12-18-n8n-3-7-4.md).
- [x] Node 24.24.0: Entscheidung über Sicherheitsausnahme oder Warten bis 14. Dezember. **Stand:**
      Überholt: beide Dockerfiles nutzen node:24.24.0-alpine3.24 mit Digest, .nvmrc 24.24.0 (Bericht
      2026-12-18-node-24-24-0-images.md).
- [x] Übernahme von PR 13, 15 und 20 nach den Abhängigkeitsregeln. **Stand:** Überholt: PR/Vorschlag
      des Renovate-Bots aus dem Dezember; die Fassungen stehen inzwischen im Repository bzw. der Bot
      baut seine PRs neu.
- [x] Renovate-Regel gegen Major-Vorschläge für die Overrides `cross-spawn`, `uuid`, `js-yaml` und
      `@xmldom/xmldom`. **Stand:** Erledigt: Regeln gegen Major-Vorschläge der Overrides stehen in
      renovate.json.

## Renovate-Updates umsetzen am 9. Dezember 2026

[Bericht](../2026-12-09-renovate-updates-umsetzung.md)

- [x] n8n-Befunde auf `main` und Node 24.24.0: nicht Teil dieses Stands, siehe „Offene Punkte“.
      **Stand:** Überholt: n8n und n8nio/runners stehen auf 3.7.4 mit Digest
      `(infra/compose/docker-compose.yml`, .ci.yml, .dev.yml); der sperrende Befund entfiel damit
      (Bericht 2026-12-18-n8n-3-7-4.md). Überholt: beide Dockerfiles nutzen node:24.24.0-alpine3.24
      mit Digest, .nvmrc 24.24.0 (Bericht 2026-12-18-node-24-24-0-images.md).
- [ ] Forgejo-Lauf für diesen Stand, insbesondere UI-, E2E- und Image-Jobs. **Stand:** Forgejo-Lauf;
      lokal nicht nachstellbar. Der nächste vollständige CI-Lauf belegt ihn.
- [x] n8n auf `main`: zwei behebbare CRITICAL in 3.4.5 seit dem 9. Dezember; Pakete bestimmen und
      die stabilen 3.5.x prüfen.… **Stand:** Überholt: n8n und n8nio/runners stehen auf 3.7.4 mit
      Digest `(infra/compose/docker-compose.yml`, .ci.yml, .dev.yml); der sperrende Befund entfiel
      damit (Bericht 2026-12-18-n8n-3-7-4.md).
- [x] Node 24.24.0 (Sicherheitsrelease vom 7. Dezember): Entscheidung über Ausnahme oder Übernahme
      ab dem 14. Dezember.… **Stand:** Überholt: beide Dockerfiles nutzen node:24.24.0-alpine3.24
      mit Digest, .nvmrc 24.24.0 (Bericht 2026-12-18-node-24-24-0-images.md).
- [ ] PR 12 (Container-Digests) und PR 11 wie in der Bewertung. Scanner und Renovate-Image aus PR 12
      übernommen, der Rest… **Stand:** Rest von PR 12 siehe Zeilen 224 bis 233.
- [x] Veraltete Release-Age-Ausnahmen. `nodemailer@9.0.1`, `undici@8.9.0`, `nanoid@3.3.18`,
      `deepmerge-ts@8.0.0` und… **Stand:** Erledigt: minimumReleaseAgeExclude ist leer
      (pnpm-workspace.yaml).
- [x] Entscheidung offen. Möglich sind: warten, bis ein n8n-Release `mongodb` ab 7.8.0 mitbringt,
      und bis dahin einen roten… **Stand:** Überholt: n8n und n8nio/runners stehen auf 3.7.4 mit
      Digest `(infra/compose/docker-compose.yml`, .ci.yml, .dev.yml); der sperrende Befund entfiel
      damit (Bericht 2026-12-18-n8n-3-7-4.md).
- [ ] PostgreSQL 18 Alpine (`339a86bf…`, 21. November). Der produktive Pin trägt die
      gosu-Einzelbewertung… **Stand:** Neuer PostgreSQL-Digest braucht Binärprüfung und eigene
      Freigabeentscheidung.
- [ ] SeaweedFS 4.57, AWS-CLI, Traefik 3.8.1 und Alpine 3.25 erschienen am 7., 8., 7. und 4.
      Dezember. Mit derselben… **Stand:** Reifezeit und Minorwechsel: Renovate-Pflege.
- [x] Node-Basis 24.23.0 ist durch das Sicherheitsrelease 24.24.0 überholt; Entscheidung ab dem 14.
      Dezember, gemeinsam mit… **Stand:** Überholt: beide Dockerfiles nutzen node:24.24.0-alpine3.24
      mit Digest, .nvmrc 24.24.0 (Bericht 2026-12-18-node-24-24-0-images.md).
- [ ] PostgreSQL 18 (Debian, nur CI-Dienste) und Dockerfile-Frontend 1.29: Das Frontend
      überschneidet sich mit PR 11 und… **Stand:** Renovate-Pflege mit Image-Build.

## F5: Anbindung des Dienstes fibu an die Konsole (16. Dezember 2026)

[Bericht](../2026-12-16-fibu-anbindung.md)

- [x] Bezugsarten der Abholung (fibu, „Offen aus F4“): F3b führt die Ablageklasse ein (Migration…
      **Stand:** Laut datiertem Nachtrag im Punkt selbst erledigt oder entfallen.
- [x] Stammdaten als Systemakteur abgleichen? (fibu, „Offen aus F3a“: „entscheidet F5“): In F5 nicht
      entschieden. Der… **Stand:** Laut datiertem Nachtrag im Punkt selbst erledigt oder entfallen.
- [x] Größengrenzen an der tatsächlichen Pipeline prüfen (fibu, „Offen aus F3a“): Der Job weist
      Dateien über 25 MiB endgültig… **Stand:** Laut datiertem Nachtrag im Punkt selbst erledigt
      oder entfallen.
- [x] Vendor-Guard meldet nur lokale Änderungen, nicht neue Stände der Quelle (fibu, „Offen aus
      diesem Nachtrag“): gilt ebenso… **Stand:** Beabsichtigt: neue Stände nur über
      `scripts/fibu/sync-contract.mjs`.
- [ ] Runner-Kapazität (fibu und K0): unverändert offen; die Konsole bekommt mit F5 weitere Tests in
      bestehenden Jobs, keinen… **Stand:** Betrieb: nur auf dem Server bzw. mit den Runnern der
      Kanzlei prüfbar.
- [x] Vertragstest gegen einen echten fibu-Dienst: Es gibt noch kein api-Image und keine API auf
      fibu-`main` (F3b). Bis dahin… **Stand:** Laut datiertem Nachtrag im Punkt selbst erledigt oder
      entfallen.
- [x] api-Ziel im fibu-Dockerfile nach dem Merge von F3b (ich führe das Dockerfile), danach
      `FIBU_RELEASE_API_DIGEST`. Nachtrag… **Stand:** Laut datiertem Nachtrag im Punkt selbst
      erledigt oder entfallen.
- [x] Vendor-Sync nach F3b: Ablageklasse (14 Werte) und geänderte `ENDPUNKTE`; anzupassen sind…
      **Stand:** Laut datiertem Nachtrag im Punkt selbst erledigt oder entfallen.
- [x] `verify:schema-drift` nicht lokal gelaufen: Prisma verlangt für `migrate reset` durch
      KI-Werkzeuge die Zustimmung des… **Stand:** Laut datiertem Nachtrag im Punkt selbst erledigt
      oder entfallen.
- [x] Push, Pull-Request und Forgejo-CI: erst nach Reys Ja. Nachtrag 17.12.2026: erledigt, siehe
      Abschluss F8 (K-08). **Stand:** Laut datiertem Nachtrag im Punkt selbst erledigt oder
      entfallen.
- [x] Kein Endpunkt zum Abweisen einer Abholung im Vertrag: zurückgestellte und abgewiesene Einträge
      bleiben bei fibu gelistet… **Stand:** Laut datiertem Nachtrag im Punkt selbst erledigt oder
      entfallen.
- [x] Ablageweg doppelt: Der Worker baut den Upload-Weg der Web-App mit denselben Bausteinen nach
      (`storage-intent`, Dokument… **Stand:** Laut datiertem Nachtrag im Punkt selbst erledigt oder
      entfallen.
- [x] Prüferkonten in Personenlisten: aktive `staff_user`-Zeilen erscheinen in Listen,
      Zuständigkeiten und Empfängern; vor F6… **Stand:** Laut datiertem Nachtrag im Punkt selbst
      erledigt oder entfallen.
- [x] Windows-Checkouts: `guard:fibu-contract` wird wie `guard:tcms-contract` rot, wenn Git
      Zeilenenden umschreibt; optional… **Stand:** Vendor-Guard vergleicht den Inhalt, den Git
      führt; CRLF im Windows-Checkout ist keine Abweichung mehr.
- [x] Node-Pin der Images 24.22.3 gegen `.nvmrc` 24.24.0, gemeinsam für Konsole, Tax-CMS und fibu zu
      entscheiden… **Stand:** Überholt: beide Dockerfiles nutzen node:24.24.0-alpine3.24 mit Digest,
      .nvmrc 24.24.0 (Bericht 2026-12-18-node-24-24-0-images.md).
- [x] `verify:schema-drift`: weiter nur in der Forgejo-CI (Zustimmungsschutz von Prisma). Nachtrag
      17.12.2026: erledigt, siehe… **Stand:** Laut datiertem Nachtrag im Punkt selbst erledigt oder
      entfallen.
- [x] Push, Pull-Request und Forgejo-CI: nach dem Bericht an die Elternsitzung (AGit-PR auf `main`,
      alle Jobs; den Push nach… **Stand:** Laut datiertem Nachtrag im Punkt selbst erledigt oder
      entfallen.
- [ ] Fachfragen, Typen, Node-Pin, Windows-Checkouts, Lebenszeichen des Workers, `fibu-egress`,
      Initialsetup, Kapazität von… **Stand:** Node-Pin und Windows-Checkouts erledigt (Dockerfiles
      24.24.0); Rest fibu-Modul, Betrieb und Berufsträger.
- [x] `read_only` und Compose-Secrets (Blocker für `managed` und `external`): Docker Compose v5.8.1
      legt Secrets mit Quelle… **Stand:** Laut datiertem Nachtrag im Punkt selbst erledigt oder
      entfallen.
- [x] Anonymisierte Mandanten: Der Job überträgt sie nicht mehr; einen Mandanten, den fibu schon
      kennt, anonymisiert er dort… **Stand:** Laut datiertem Nachtrag im Punkt selbst erledigt oder
      entfallen.
- [x] CI-Job `fibu-vertrag`: eingerichtet; der erste Lauf in der Forgejo-CI steht aus (nach dem
      Push). Er klont das öffentliche… **Stand:** Laut datiertem Nachtrag im Punkt selbst erledigt
      oder entfallen.
- [ ] Port-Kollisionen in der fibu-CI: Läufe 2055 und 2057 scheiterten, weil der DB-Job parallel zu
      einem anderen Lauf… **Stand:** Betrieb: nur auf dem Server bzw. mit den Runnern der Kanzlei
      prüfbar.
- [x] Der Lauf für den Kopf mit diesem Nachtrag steht beim Schreiben aus; er wird an die
      Koordination gemeldet (CI auf `main…` **Stand:** Laut datiertem Nachtrag im Punkt selbst
      erledigt oder entfallen.
- [ ] 15 Punkte des fibu-Moduls: gehören zu dessen eigener Prüfung, hier nicht bewertet.

## K0: E-Rechnung aus taxone-core, ELSTER-Datenschutzhinweis und Platzhalternamen (16. Dezember 2026)

[Bericht](../2026-12-16-konsole-erechnung-elster-namen.md)

- [ ] Vertragsänderung nur lokal im taxone-Repository (E-Rechnungs-Bericht, offen): weiter offen und
      erweitert um… **Stand:** taxone-Repository: Branches übernehmen, danach neu vendoren.
- [ ] Runner-Kapazität (Standprüfung 1.12.): nicht lokal messbar; CI-Laufzeiten im Nachtrag.
      **Stand:** Betrieb: nur auf dem Server bzw. mit den Runnern der Kanzlei prüfbar.
- [ ] Fachliche Freigabe der geänderten `INV-*`-Regeln und der neuen Regel: offen. **Stand:**
      Freigabe durch einen Berufsträger.
- [ ] PDF/A-3 widerspricht ADR 0008 (E-Rechnungs-Bericht, Befunde): unverändert offen, datierter
      Nachtrag in ADR 0008 übernommen. **Stand:** Entscheidung, ob die PDF/A-3b-Kennzeichnung als
      Zusage gilt (ADR 0008).
- [x] BT-49 und BR-CO-26 vor dem Versand prüfen, Leitweg-ID in den Stammdaten (E-Rechnungs-Bericht):
      vorbestehend, offen… **Stand:** BT-49 und BR-CO-26: Die Detailseite nennt fehlende Angaben am
      Entwurf vor dem Versand. Offen: Leitweg-ID; braucht ein neues Stammdatenfeld samt Regel
      (Entscheidung).
- [ ] Mustang, veraPDF in der CI, UBL, Gutschrift 381/389, Einlesen zusammenführen
      (E-Rechnungs-Bericht): offen, nicht Teil… **Stand:** Funktionsumfang der E-Rechnung (Mustang,
      veraPDF in der CI, UBL, 381/389): Auftrag nötig.
- [ ] Datenabfrage auf archivierte XRechnungen mit Steuerzeichen (E-Rechnungs-Bericht): offen; die
      Anwendung schreibt… **Stand:** Nur am produktiven Archivbestand prüfbar; Archivfassungen
      werden nicht umgeschrieben.
- [ ] Wortlaut des Datenschutzhinweises prüfen (ustva-ui-Bericht, Prüffrage): offen, Prüffrage in
      ELSTER-PRIVACY-NOTICE-001. **Stand:** Wortlaut des Datenschutzhinweises: Entscheidung
      (ELSTER-PRIVACY-NOTICE-001).
- [x] Ausführung in der Forgejo-CI: Nachtrag. Nachtrag 17.12.2026: erledigt, siehe Abschluss F8
      (K-01). **Stand:** Laut datiertem Nachtrag im Punkt selbst erledigt oder entfallen.
- [ ] Prettier-Versionen weichen ab (Konflikt mit taxone-AGENTS.md). taxone formatiert mit Prettier
      3.8.3, die Konsole mit… **Stand:** taxone-Repository: Prettier-Version.
- [ ] Vertrag des Speicher-Ports wird mitkopiert, aber nicht genutzt. Er gehört zur Paketdefinition
      von `core` (wortgleich mit… **Stand:** Entscheidung des Betreibers; vendorte Kopie, hier nicht
      anzufassen.
- [x] TCMS-Demodaten tragen noch die alten Namen. Die Fixtures sind Antworten des TCMS-Dienstes;
      dessen Demo-Seed… **Stand:** Laut Nachtrag im selben Bericht (Zeile 326) erledigt.
- [x] Unveränderliche Migration mit Namensbeispiel. Der Kommentar von… **Stand:** Angewandte
      Migrationen bleiben unverändert (Prüfsumme); Demodaten-Guard am 22. Dezember grün.
- [ ] taxone-Branches `konsole-m6-store-contract`, `konsole-m5-einvoice` und
      `konsole-k0-platzhalter` übernehmen (Rey); danach… **Stand:** taxone-Repository.
- [ ] Prettier-Version in taxone angleichen oder taxone-AGENTS.md anpassen. **Stand:**
      taxone-Repository.
- [x] TCMS-Demo-Seed auf Platzhalternamen (TCMS-Repository). Nachtrag 17.12.2026: erledigt, siehe
      Abschluss F8 (K-03). **Stand:** Laut datiertem Nachtrag im Punkt selbst erledigt oder
      entfallen.
- [ ] Wortlaut des Datenschutzhinweises prüfen und auf Instanzen mit Bridge vor dem Update
      hinterlegen (Betrieb). **Stand:** Betrieb: nur auf dem Server bzw. mit den Runnern der Kanzlei
      prüfbar.
- [ ] Fachliche Freigabe von ELSTER-PRIVACY-NOTICE-001 und der geänderten `INV-*`-Regeln. **Stand:**
      Freigabe durch einen Berufsträger.
- [ ] Alle übernommenen offenen Punkte der E-Rechnung oben (PDF/A-3-Zusage, BT-49/BR-CO-26,
      Leitweg-ID, Mustang, veraPDF in der… **Stand:** BT-49/BR-CO-26 behoben; übrige Teile siehe
      Zeilen 42 bis 48.
- [x] Forgejo-CI und Merge: siehe Nachtrag; nicht gemergt. Nachtrag 17.12.2026: erledigt, siehe
      Abschluss F8 (K-02). **Stand:** Laut datiertem Nachtrag im Punkt selbst erledigt oder
      entfallen.
- [x] Vorbestehende Befunde von `security.yml` auf `main` beheben (n8n-Image, `semver`). **Stand:**
      Überholt: n8n und n8nio/runners stehen auf 3.7.4 mit Digest
      `(infra/compose/docker-compose.yml`, .ci.yml, .dev.yml); der sperrende Befund entfiel damit
      (Bericht 2026-12-18-n8n-3-7-4.md). semver-Override in pnpm-workspace.yaml.
- [x] `security.yml` (Lauf 1558): Secret Scan grün; Dependency Audit und „Produktionsimages und
      ClamAV-Engine“ rot… **Stand:** Überholt: n8n und n8nio/runners stehen auf 3.7.4 mit Digest
      `(infra/compose/docker-compose.yml`, .ci.yml, .dev.yml); der sperrende Befund entfiel damit
      (Bericht 2026-12-18-n8n-3-7-4.md).
- [x] E2E und DB-Suiten auf diesem Stand nur in der Forgejo-CI (die Vorarbeiten ändern kein
      Verhalten; lokal liefen sie auf… **Stand:** Laut datiertem Nachtrag im Punkt selbst erledigt
      oder entfallen.
- [x] Läufe auf `main` @ `b1790d7d` (Push): `build-images.yml` (1568) grün; `security.yml` (1570)
      Dependency Audit und Secret… **Stand:** Überholt: n8n 3.7.4; REPO_SCAN_TIMEOUT_MS = 60 s in
      action-result-contract.test.ts.

## semver GHSA-rfgr-cjwv-66j6 und n8n mit CVE-2026-126837 (16. Dezember 2026)

[Bericht](../2026-12-16-semver-und-n8n-mongodb.md)

- [ ] Aus dem n8n-3.4.5-Bericht: Renovate-PR 19 und eine mögliche Grenze auf stabile n8n-Releases
      bleiben offen… **Stand:** Grenze auf stabile n8n-Releases: Entscheidung; Produktivbestand:
      Betrieb.
- [x] Entscheidung offen (an die Hauptsitzung gemeldet): (A) auf ein stabiles n8n mit `mongodb` ≥
      7.8.0 warten, (B) die… **Stand:** Überholt: n8n und n8nio/runners stehen auf 3.7.4 mit Digest
      `(infra/compose/docker-compose.yml`, .ci.yml, .dev.yml); der sperrende Befund entfiel damit
      (Bericht 2026-12-18-n8n-3-7-4.md).
- [x] n8n: Entscheidung (A), (B) oder (C) durch Rey; danach eigener Branch mit Upgrade-Proben nach
      Ablauf bzw. mit Einzelbewertung. **Stand:** Überholt: n8n und n8nio/runners stehen auf 3.7.4
      mit Digest `(infra/compose/docker-compose.yml`, .ci.yml, .dev.yml); der sperrende Befund
      entfiel damit (Bericht 2026-12-18-n8n-3-7-4.md).
- [ ] Forgejo-CI für diesen Branch: Erwartet sind `ci.yml` und `build-images.yml` grün, in
      `security.yml` der Dependency Audit… **Stand:** Forgejo-Lauf; lokal nicht nachstellbar. Der
      nächste vollständige CI-Lauf belegt ihn.
- [x] Merge dieses Branches und danach von PR #22 erst, wenn `security.yml` vollständig grün ist.
      **Stand:** Überholt: n8n und n8nio/runners stehen auf 3.7.4 mit Digest
      `(infra/compose/docker-compose.yml`, .ci.yml, .dev.yml); der sperrende Befund entfiel damit
      (Bericht 2026-12-18-n8n-3-7-4.md).
- [x] Läufe auf `main` @ `b1790d7d` (Push): **Stand:** Historischer Lauf.
- [x] n8n: Wiedervorlage, sobald ein stabiles Release (Tag `stable`) `mongodb` ≥ 7.8.0 enthält; dann
      eigener Branch mit… **Stand:** Überholt: n8n und n8nio/runners stehen auf 3.7.4 mit Digest
      `(infra/compose/docker-compose.yml`, .ci.yml, .dev.yml); der sperrende Befund entfiel damit
      (Bericht 2026-12-18-n8n-3-7-4.md).
- [ ] Renovate-PR 19 und die Grenze auf stabile n8n-Releases aus dem n8n-3.4.5-Bericht bleiben
      unverändert offen. **Stand:** Entscheidung: Renovate für n8n auf stabile Releases begrenzen.
- [x] Die zwei repo-weiten Scans in `action-result-contract.test.ts` liegen in der CI mit 11 bis 17
      s nahe an der Zeitgrenze… **Stand:** Erledigt: REPO_SCAN_TIMEOUT_MS = 60 s in
      action-result-contract.test.ts.

## Abschluss der fibu-Ausgliederung (F8), Anteil der Konsole, am 17. Dezember 2026

[Bericht](../2026-12-17-fibu-abschluss.md)

- [ ] K-B01 Fachliche Freigabe der Regeln der Konsole. Stand `docs/fachkatalog/fachkatalog.json` am
      17.12.: 94 Regeln, alle… **Stand:** Freigabe durch einen Berufsträger.
- [x] K-R01 `TAXONE_ABGELEHNT` (F6, Entscheidungen für Rey, Nr. 1). Empfehlung der Koordination,
      nicht bestätigt: den… **Stand:** Laut datiertem Nachtrag im Punkt selbst erledigt oder
      entfallen.
- [x] K-R02 Abgewiesene Eingaben bei `UNGUELTIG` (ebenda Nr. 2; Befunde der Bedienprobe). Empfehlung
      der Koordination, nicht… **Stand:** Laut datiertem Nachtrag im Punkt selbst erledigt oder
      entfallen.
- [x] K-R03 Portal-Postfach für Nachrichten aus fibu (ebenda Nr. 3; F6, übernommene Punkte).
      Empfehlung der Koordination, nicht… **Stand:** Laut datiertem Nachtrag im Punkt selbst
      erledigt oder entfallen.
- [x] K-R04 Prüferseiten bei abgeschaltetem Modul (ebenda Nr. 4; F6, Konflikte, Agent D). Empfehlung
      der Koordination, nicht… **Stand:** Laut datiertem Nachtrag im Punkt selbst erledigt oder
      entfallen.
- [ ] K-R08 PDF/A-3b-Kennzeichnung gegen ADR 0008 und `FEATURES.md` (K0; fibu, „In der Konsole oder
      später in der Anbindung“)… **Stand:** Entscheidung, ob die PDF/A-3b-Kennzeichnung als Zusage
      gilt.
- [x] K-R17 `FIBU_ADMIN` legt Prüferkonten an (fibu, Fachlich offen; Ursprungsbericht, dritte
      Welle): Anmeldekonten, was sonst… **Stand:** Laut datiertem Nachtrag im Punkt selbst erledigt
      oder entfallen.
- [x] K-T01 Portal-Postfach, Thread-IDs und Nachrichten der Übernahme (Offen aus F5 und Nachzug; F6;
      F7, Offen; fibu, „Offen… **Stand:** Laut datiertem Nachtrag im Punkt selbst erledigt oder
      entfallen.
- [x] K-T02 Herkunft der Beleg-IDs als Feld an `document` (F7, Nachtrag 2; fibu, „Offen nach F7“).
      Heute nur im Prüfeintrag des… **Stand:** Laut datiertem Nachtrag im Punkt selbst erledigt oder
      entfallen.
- [x] K-T10 E-Rechnung (K0, drei Punkte; fibu, „In der Konsole oder später in der Anbindung“): BT-49
      und BR-CO-26 vor dem… **Stand:** BT-49/BR-CO-26 behoben; Leitweg-ID und Funktionsumfang
      bleiben Entscheidung.
- [x] K-T12 Vendor-Guard meldet nur lokale Änderungen (F5, übernommene Punkte): neue Stände von fibu
      kommen nur über… **Stand:** Beabsichtigt: neue Stände nur über
      `scripts/fibu/sync-contract.mjs`.
- [x] K-T13 Windows-Checkouts (Offen aus F5): `guard:fibu-contract` wird rot, wenn Git Zeilenenden
      umschreibt; optional… **Stand:** Behoben, siehe [Behebung](behebung.md), „Vendor-Guards unter
      Windows immer rot“.
- [x] K-T14 Portal: „Seite nicht gefunden“ mit Status 200 statt 404 (Ursprungsbericht, Befund 4;
      Plan, „Übernommene offene… **Stand:** Erledigt:
      `apps/web/src/app/portal/(protected)/loading.tsx` gibt es nicht mehr.
- [ ] K-T15 Runner-Kapazität (K0; F5; fibu, „Betrieb und Fremd-Repositories“ und F7). Konsole, fibu
      und Tax-CMS teilen die… **Stand:** Betrieb: nur auf dem Server bzw. mit den Runnern der
      Kanzlei prüfbar.
- [x] K-T16 Image-Scan von `security.yml` (K0; F6): rot durch `n8nio/n8n:3.4.5` (zwei behebbare
      CRITICAL), auch in Lauf 2167… **Stand:** Überholt: n8n und n8nio/runners stehen auf 3.7.4 mit
      Digest `(infra/compose/docker-compose.yml`, .ci.yml, .dev.yml); der sperrende Befund entfiel
      damit (Bericht 2026-12-18-n8n-3-7-4.md).
- [x] K-R17 (E18): Prüferkonten legt nur die Leitung an. Rey will das als Rolle, die Mitgliedern der
      Konsole zugewiesen wird.… **Stand:** Laut datiertem Nachtrag im Punkt selbst erledigt oder
      entfallen.
- [ ] 34 Punkte des fibu-Moduls: gehören zu dessen eigener Prüfung, hier nicht bewertet.

## F6: fibu-Oberflächen der Konsole gegen den Dienst (17. Dezember 2026)

[Bericht](../2026-12-17-fibu-oberflaeche.md)

- [x] Konsole-CI (`e2e-paranoid`, `fibu-vertrag`): steht aus. fibu `169a7ab` liegt inzwischen auf
      fibu `main` (Fast-Forward von… **Stand:** Laut datiertem Nachtrag im Punkt selbst erledigt
      oder entfallen.
- [x] Konsole-CI des Pull-Requests (nach dem Fast-Forward von fibu#13). Nachtrag 17.12.2026:
      erledigt, siehe Abschluss F8 (K-14). **Stand:** Laut datiertem Nachtrag im Punkt selbst
      erledigt oder entfallen.
- [x] DB-Suiten (`test:db` von Web und Worker) sind für den Endstand nicht lokal gelaufen, nur
      einzelne DB-Tests der… **Stand:** Laut datiertem Nachtrag im Punkt selbst erledigt oder
      entfallen.
- [ ] Fachliche Prüfung aller fibu-Regeln durch einen Berufsträger (alle `unreviewed`). **Stand:**
      Freigabe durch einen Berufsträger.
- [x] F7 ändert ebenfalls `fibu-nachweis-001-dokumentbindung.md` und die Katalogindizes: beim
      Zusammenführen `pnpm…` **Stand:** Laut datiertem Nachtrag im Punkt selbst erledigt oder
      entfallen.
- [x] `security.yml` → Produktionsimages und ClamAV-Engine: rot wie auf `main` (Lauf 2109,
      `d5bf96d2`): `n8nio/n8n:3.4.5` mit… **Stand:** Überholt: n8n und n8nio/runners stehen auf
      3.7.4 mit Digest `(infra/compose/docker-compose.yml`, .ci.yml, .dev.yml); der sperrende Befund
      entfiel damit (Bericht 2026-12-18-n8n-3-7-4.md).
- [ ] CI auf `c7c936e3` (Läufe 2136 `build-images.yml`, 2137 `ci.yml`): alle Jobs grün außer E2E
      Paranoid, der beim Start der… **Stand:** Betrieb: nur auf dem Server bzw. mit den Runnern der
      Kanzlei prüfbar. Kollision gleichzeitiger Läufe.
- [ ] Lauf 2144 auf `63f38ffe` (nur dieser Nachtrag dazu): E2E Paranoid 263/263 grün, alle übrigen
      Jobs grün bis auf… **Stand:** Betrieb: nur auf dem Server bzw. mit den Runnern der Kanzlei
      prüfbar. Kollision gleichzeitiger Läufe.
- [ ] 7 Punkte des fibu-Moduls: gehören zu dessen eigener Prüfung, hier nicht bewertet.

## fibu-Übernahme (F7), Anteil der Konsole, am 17. Dezember 2026

[Bericht](../2026-12-17-fibu-uebernahme-konsole.md)

- [x] Nachrichten (taxone-Fragen) aus dem Paket im Postfach der Konsole ablegen; bis dahin stehen
      die Texte nur im Paket.… **Stand:** Laut datiertem Nachtrag im Punkt selbst erledigt oder
      entfallen.
- [x] Bezeichnung der Aktion `fibu.uebernahme.ablegen` in `apps/web/src/server/audit/labels.ts` (in
      diesem Lauf nicht… **Stand:** Laut datiertem Nachtrag im Punkt selbst erledigt oder entfallen.
- [x] Formate von Liste und Quittung ohne gemeinsamen Code (fibu `paket.ts`, hier `paket.ts`);
      Vorschlag: mit dem Vertrag… **Stand:** Laut datiertem Nachtrag im Punkt selbst erledigt oder
      entfallen.
- [x] Lauf gegen einen echten Speicher mit Object Lock und ClamAV (die DB-Suite nutzt eine Attrappe
      des Object Stores); Lauf… **Stand:** Laut datiertem Nachtrag im Punkt selbst erledigt oder
      entfallen.
- [ ] 2 Punkte des fibu-Moduls: gehören zu dessen eigener Prüfung, hier nicht bewertet.

## KI-Lesedienst über AWS Bedrock: Betrieb in der Konsole (18. Dezember 2026)

[Bericht](../2026-12-18-bedrock-lesedienst-konsole.md)

- [ ] Backup→Restore (Task 7647): Der PostgreSQL-Dienst des Jobs wurde vor dem ersten Schritt nicht
      gesund; der Job lief nicht.… **Stand:** Betrieb: nur auf dem Server bzw. mit den Runnern der
      Kanzlei prüfbar.
- [ ] E2E Paranoid (Task 7649): Der Redis-Dienst des Jobs wurde vor dem ersten Schritt nicht gesund;
      die Suite lief nicht.… **Stand:** Forgejo-Lauf; lokal nicht nachstellbar. Der nächste
      vollständige CI-Lauf belegt ihn.
- [ ] Migrations, RLS, Drift (Task 7708), Backup→Restore (Task 7709) und E2E Paranoid (Task 7711)
      sind nicht gestartet: Der… **Stand:** Betrieb: nur auf dem Server bzw. mit den Runnern der
      Kanzlei prüfbar.
- [ ] 4 Punkte des fibu-Moduls: gehören zu dessen eigener Prüfung, hier nicht bewertet.

## Zeitstempel der fibu-Tagessiegel durch die Konsole (E13), Anteil der Konsole, am 18. Dezember 2026

[Bericht](../2026-12-18-e13-zeitstempel-konsole.md)

- [ ] K-B01 fachliche Freigabe (Abschluss F8): FIBU-DIENST-001 bleibt ungeprüft; Prüffragen
      unverändert. **Stand:** Freigabe durch einen Berufsträger.
- [ ] 5 Punkte des fibu-Moduls: gehören zu dessen eigener Prüfung, hier nicht bewertet.

## Behebung der Befunde E3.1 bis E3.6 aus dem Abschluss F8, am 18. Dezember 2026

[Bericht](../2026-12-18-fibu-e3-befunde.md)

- [ ] E3.4 Belegfluss im E2E (K-T03). Der Job `e2e-paranoid` startet einen Konsole-Worker;
      `27-fibu-taxone` prüft Herkunft des… **Stand:** Forgejo-Lauf; lokal nicht nachstellbar. Der
      nächste vollständige CI-Lauf belegt ihn.
- [ ] E2E-Belegfluss (E3.4): erster grüner Lauf von `e2e-paranoid` mit Konsole-Worker. **Stand:**
      Forgejo-Lauf; lokal nicht nachstellbar. Der nächste vollständige CI-Lauf belegt ihn.
- [x] Kanzleibereich: `staff/(protected)/loading.tsx` antwortet bei `notFound()` ebenfalls mit 200
      (gleiche Ursache wie K-T14… **Stand:** Bewusste Abwägung (Kommentar P-07 in
      staff/(protected)/loading.tsx): Seitenrahmen und Platzhalter streamen sofort, damit steht der
      Status 200 vor notFound() fest. Der Inhalt bleibt gesperrt; nur angemeldetes Personal sieht
      die Seite.
- [ ] Fachliche Freigabe der geänderten Regeln (alle `unreviewed`). **Stand:** Freigabe durch einen
      Berufsträger.
- [ ] 4 Punkte des fibu-Moduls: gehören zu dessen eigener Prüfung, hier nicht bewertet.

## E21: Name der Instanz statt „Kanzlei“ (erster Pull-Request) (18.12.2026)

[Bericht](../2026-12-18-instanzname-e21.md)

- [x] Zweiter PR für die unter (a) offen gelisteten Bereiche. Grund: Umfang (Staff-Bereich allein
      rund 380 Zeilen) und… **Stand:** Erledigt durch den zweiten PR (4c63c1f6).
- [ ] Entscheidung Branding-Name gegenüber `tenant.name` (Rey). Grund: zwei mögliche Namensquellen
      (siehe Auslegung).… **Stand:** Entscheidung des Betreibers: Branding-Name oder tenant.name.
- [ ] E2E (`29-instanzname.spec.ts`, erweitert um Module und Erscheinungsbild): offen bis zum
      CI-Lauf des zweiten PR. **Stand:** Forgejo-Lauf; lokal nicht nachstellbar. Der nächste
      vollständige CI-Lauf belegt ihn.
- [ ] Entscheidung Branding-Name gegenüber `tenant.name` (Rey, über die Koordination). **Stand:**
      Entscheidung des Betreibers: Branding-Name oder tenant.name.

## n8n 3.7.4 am 18. Dezember 2026

[Bericht](../2026-12-18-n8n-3-7-4.md)

- [ ] Ebenda: Der Produktivbestand ist nur am Prüfstack belegt, nicht an einer echten Instanz. Gilt
      unverändert auch für 3.7.4. **Stand:** Betrieb: Bestand und laufende Digests der Produktion
      sind hier nicht einsehbar.
- [ ] 3.7 ist bei n8n noch Vorabversion. Sobald 3.7 stabil ist, auf den stabilen Patch wechseln.
      **Stand:** Sobald n8n 3.7 stabil ist, stabilen Patch übernehmen; Netzzugriff und Zeitpunkt
      nötig.
- [ ] Produktivbestand nur am Prüfstack belegt (siehe Übernommene Punkte). **Stand:** Betrieb:
      Bestand und laufende Digests der Produktion sind hier nicht einsehbar.
- [x] Forgejo-CI dieses Pull-Requests, insbesondere der Image-Job von `security.yml`. **Stand:**
      Laut Projektstand seit ea57b9d7 grün.

## Node.js 24.24.0 in den Images am 18. Dezember 2026

[Bericht](../2026-12-18-node-24-24-0-images.md)

- [ ] Forgejo-Lauf aus dem Bericht vom 9. Dezember: Ergebnis dieses Pull-Requests siehe Nachtrag.
      **Stand:** Forgejo-Lauf; lokal nicht nachstellbar. Der nächste vollständige CI-Lauf belegt
      ihn.
- [ ] `@taxtronik/db test:migrate-deploy` braucht PostgreSQL; lokal nicht gelaufen, CI. **Stand:**
      Forgejo-Lauf; lokal nicht nachstellbar. Der nächste vollständige CI-Lauf belegt ihn.
- [ ] Behebbare HIGH-Funde der Basis (busybox, ssl_client; in fibu- und Tax-CMS-API auch
      libssl3/libcrypto3): bestanden schon… **Stand:** HIGH-Funde des Basisimages: neues Basisimage
      des Herstellers abwarten (Release-Betrieb).
- [ ] Forgejo-Lauf dieses Pull-Requests. **Stand:** Forgejo-Lauf; lokal nicht nachstellbar. Der
      nächste vollständige CI-Lauf belegt ihn.

## Prüferkonten nur mit eigenem Recht (E18, K-R17), am 18. Dezember 2026

[Bericht](../2026-12-18-pruefer-konten-recht.md)

- [ ] 1 Punkt des fibu-Moduls: gehört zu dessen eigener Prüfung, hier nicht bewertet.

## Wacklige CI-Tests der Konsole, am 19. Dezember 2026

[Bericht](../2026-12-19-wacklige-ci-tests.md)

- [x] Produktionspfad, nur gelesen: Im Server bricht Next beim Schließen der Antwort den Body selbst
      ab… **Stand:** Der Slot wird über den Cancel-Pfad frei, unabhängig von req.signal; „Abbruch
      durch den Konsumenten (Body-Cancel)“ deckt ihn ab.
- [ ] CI des Pull-Requests: Erst mehrere Läufe zeigen, ob die vier Stellen dort stabil sind. Die
      Koordination meldet die Läufe. **Stand:** Forgejo-Lauf; lokal nicht nachstellbar. Der nächste
      vollständige CI-Lauf belegt ihn.
- [ ] Feste Wartezeiten in `07-compliance.spec.ts`: Weitere `waitForTimeout` (1–3 s) vor Prüfungen,
      die selbst warten. Sie… **Stand:** 32 feste Wartezeiten verlängern den Lauf, verursachen aber
      keinen Fehler. Entfernen ist nur mit einem vollen E2E-Lauf der Anwendung belegbar; der fehlte
      hier.
- [ ] Runner und Ports (Runner-Topologie in F8 und E13): Überlappende Läufe teilen feste Host-Ports,
      die Runner teilen CPU. Das… **Stand:** Betrieb: nur auf dem Server bzw. mit den Runnern der
      Kanzlei prüfbar.
- [x] `req.signal` im laufenden Server: siehe Fall 5. Nur durch Lesen des Next-Codes bewertet.
      **Stand:** Wie Zeile 205.
- [ ] Ursache der Dauer: Der Build installiert die Abhängigkeiten im Image ohne Cache, unter
      gleichzeitiger Last 7 bis 13… **Stand:** Betrieb: nur auf dem Server bzw. mit den Runnern der
      Kanzlei prüfbar.
- [ ] Knapp, nicht geändert: Typecheck brauchte in 2342 12,6 von 15 Minuten; der DB-Job 27,4 von 35.
      Beobachten. **Stand:** Betrieb: nur auf dem Server bzw. mit den Runnern der Kanzlei prüfbar.
- [ ] Ursache der Dauer: Runner-Kapazität und gleichzeitige Jobs je Host bleiben eine Frage des
      Betriebs (Rey), wie oben. **Stand:** Betrieb: nur auf dem Server bzw. mit den Runnern der
      Kanzlei prüfbar.
