# DATEV-Belegexport bei gestörtem Object Store (31. Dezember 2026)

- Anlass: Fund einer Nachprüfung am Stand `38bb2c935`. Stockte der Object Store wenige Sekunden, lieferte der Export ein
  gültiges Archiv, in dem vorhandene Belege als `FEHLT` standen.
- Geprüfter Stand: `03625002a`.
- Commit-Kennungen: Außer `32b33fb1` sind es Arbeitsstände von vor dem Zusammenfassen, im Repository nicht zu finden.
  Reihenfolge und Endstand stehen am Anfang des [Abschlussberichts](2026-12-30-umbau-abschluss.md).
- Regeln: DOC-VERSION-IMMUTABILITY-001, DOC-UPLOAD-JOURNAL-001. Beide bleiben ungeprüfte Entwürfe.
- Gelesen: [Belegexport und Verbindungen zu anonymisierten Mandanten](2026-12-30-belegexport-und-anonymisierte-verbindungen.md).
  Seine offenen Punkte (Tag eines Angriffs, vier gleichzeitige Exporte bei 0,6 CPU) bleiben dort offen.

**Ursache:** Der Export wertete jeden Lesefehler als fehlenden Beleg. Das ist auch in `main` (`32b33fb1`) so. Neu im Umbau sind 5 statt 30
Sekunden Zeitlimit und eine Pause für den ganzen Prozess: Eine abgelaufene Anfrage, auch die einer anderen Person, ließ alle
Lesezugriffe der nächsten Sekunden scheitern.

## Behoben

- [x] **`FEHLT` heißt nur noch, dass der Speicher geantwortet hat und der Beleg nicht da oder beschädigt ist.** Jede andere
      Störung sagt nichts über den Beleg: Der Export liest alle fünf Sekunden erneut, beginnt nach insgesamt zwei Minuten
      keinen weiteren Versuch und bricht dann ab. **Nachweis:** „DATEV-Belegexport bei gestörtem Object Store“ in
      `route.test.ts` und die Läufe unten.
- [x] **Eine hängende Anfrage anderer Personen** stört den Export nicht mehr. Er liest über einen eigenen Client mit 30 Sekunden
      Zeitlimit und ohne gemeinsame Pause. **Nachweis:** `fremde-anfrage-db.test.ts`, vorher rot (343 von 600 `FEHLT`).
- [x] **Ein verlorenes Volume verhindert den Export nicht.** SeaweedFS antwortet dann mit 500 oder bricht eine begonnene
      Übertragung ab. So sieht auch ein Speicher aus, der eben herunterfährt; `FEHLT` gilt deshalb erst beim zweiten Mal
      nacheinander, bei 404 oder abweichenden Bytes sofort. 403 und 503 gelten immer als Störung. **Nachweis:** „verlorenes Volume …“ in `route.test.ts` und der Lauf unten.
- [x] **Abrufnachweis:** Der erste Beleg ist gelesen, bevor Antwort und Nachweis entstehen. Ist der Speicher schon zu Beginn
      gestört, kommt eine lesbare 503 ohne Nachweis. Bricht ein begonnener Export ab, bleibt `client.belege.export` bestehen, weil
      Belege das Haus schon verlassen haben können; `client.belege.export.aborted` hält Ausgang und Anzahl fest.
      **Nachweis:** dieselbe Testgruppe.
- [x] **Drei Tests in `route.test.ts` hielten das alte Verhalten fest** (abgerissene Verbindung ergibt `FEHLT`; Nachweis vor dem
      ersten Lesezugriff; Trennung beim ersten Beleg). Sie prüfen jetzt die Regel. Die Option `onReadError` des ZIP-Writers
      hatte danach keinen Aufrufer und ist samt ihren zwei Tests entfernt.

## Läufe an einem echten SeaweedFS 4.54

Echte Route und Datenbank, 300 Belege, jeder zehnte mit 9 MB; beim verlorenen Volume jeder sechste. Die Störung beginnt nach
4 MB, wo nicht anders genannt. „Vorher“ stammt aus der Nachprüfung an `38bb2c935` mit 2.000 oder 600 kleinen Belegen.

| Störung                            | vorher                                | jetzt                                                  |
| ---------------------------------- | ------------------------------------- | ------------------------------------------------------ |
| 7 s angehalten (600 kleine Belege) | 1.799 von 2.000 `FEHLT`               | 0 `FEHLT`, 11 s                                        |
| Neustart                           | 1.799 von 2.000 `FEHLT`               | 0 `FEHLT`, 31 s                                        |
| Absturz und Start                  | nicht gemessen                        | 0 `FEHLT`, 23 s                                        |
| Ein Volume verloren                | 600 von 600 `FEHLT`, davon 500 lesbar | 62 `FEHLT`, davon 0 lesbar, 81 s                       |
| Bleibt aus                         | nicht gemessen                        | Archiv bricht nach 136 s ab, beide Einträge, 4 Belege  |
| Bleibt angehalten                  | nicht gemessen                        | Archiv bricht nach 205 s ab, beide Einträge, 11 Belege |
| Schon zu Beginn aus                | nicht gemessen                        | 503 nach 117 s, kein Nachweis                          |

Der Lauf mit sieben Sekunden Stillstand lief vor der Unterscheidung des verlorenen Volumes, alle anderen danach.

## Andere Leser des Object Stores

Durchgesehen, ob eine Störung als „fehlt“ endet. Kein weiterer Leser tut das. Abgehakt ist, was ein Test mit gestörtem
Speicher belegt:

- [x] **Dokumente, Rechnungen, Signaturlink, Posteingang, Wissensanlagen, frühere Formularstände, Lohnanlagen und
      Auskunftspaket:** 503 mit Meldung; der Sammel-Download bricht ab. **Nachweis:** `storage-failure-downloads.test.ts`,
      `bulk-download-stream.test.ts` und die Routentests, 275 Tests grün. Das Auskunftspaket nennt Dokumente nur, der
      Pendelordner liest keine Dateien.
- [x] **Nachtrag der Seitenzahlen und Sicherungsprüfung:** Speicherfehler bleiben offen oder machen den Lauf rot.
      **Nachweis:** `pdf-page-count-backfill.test.ts`, `backup-drill-integrity.test.ts`.
- [ ] **Mandatsende-Paket, Lohnexport, GwG-Ausweise, Belegübergabe an fibu, Mailversand, Umzug interner Dateien und
      `evidence verify`:** nur gelesen. Störungen enden als 503, Wiederholung oder rote Prüfung. Es fehlt je ein Lauf mit
      gestörtem Speicher.

## Offen

- [ ] Der Sammel-Download bricht bei einer Störung wie bisher sofort ab und schreibt dazu keinen zweiten Eintrag.
- [ ] Ein abgebrochenes Archiv enthält weder `index.csv` noch `manifest.txt`, weil beide am Ende stehen. Manche Programme öffnen es
      trotzdem und zeigen die bis dahin gelieferten Belege.
