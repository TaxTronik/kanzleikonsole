# Vertragsanpassung an fibu und Tax-CMS (26. Dezember 2026)

- Anlass: fibu (`4dfb2b3`) und Tax-CMS (`84fc031`) standen auf neuen Verträgen, die Konsole noch auf
  älteren. Die Antwortschemas sind streng, schreibende Aufrufe verlangen den gesehenen Stand: Mit dem alten
  Stand wären Bestätigen, Gegenzeichnen und mehrere Leseansichten gescheitert.
- Geprüfter Stand: `packages/fibu-contract` aus fibu `4dfb2b340466`, `packages/tcms-contract` und
  `packages/tcms-domain` aus Tax-CMS `84fc03151af5`, dazu der Commit, der diese Datei anlegt.
- Herkunft offener Punkte: [Nachprüfung vom 26. Dezember 2026](2026-12-26-nachpruefung.md) (NP-23 bis
  NP-30), [CI-Fehler vom 26. Dezember 2026](2026-12-26-ci-fehler.md).
- Regeln: TCMS-DIENST-001, MAIL-OUTBOX-001, FIBU-DIENST-001, FIBU-AKTEUR-001, FIBU-ELSTER-USTVA-001,
  weiter ungeprüfte Entwürfe.
- Vorgehen: drei Bereiche umgesetzt, jeder unabhängig gegengeprüft, elf Befunde daraus behoben.

## Befunde

- [x] **Gesehener Stand fehlte beim Bestätigen im Portal, Gegenzeichnen, bei Beschreibung, Würdigung und
      Frequenzabweichung.** Ursache: Der Dienst verlangt ihn seit dem neuen Vertrag. Er kommt jetzt als
      verstecktes Feld aus der geladenen Seite. Nachweis: Aktions- und Seitentests, Formularstand Kanzlei
      und Portal in `bereich-c-live` und `bereich-d-live` gegen den echten Dienst.
- [x] **Vorschlag ablehnen und Wirksamkeitszeitraum fortsetzen hatten keine Oberfläche.** Nachweis:
      `profil/__tests__`, `tcms/__tests__/actions.test.ts`. Eine Bedienprobe steht aus.
- [x] **Verworfene Feststellung zählte beim Gegenzeichnen als erfasst.** Ursache: Die Konsole zählte
      anders als der Dienst. Nachweis: `durchfuehrungen/__tests__/seiten.test.tsx`.
- [x] **Offene Mitteilungen ohne Rückmeldung verdeckten neuere.** Der Worker blättert, begrenzt auf 20
      Seiten und 60 Sekunden Rückmeldung je Kanzlei. Nachweis: `tcms-nachrichten-blaettern.test.ts`, die
      Worker-DB-Suiten.
- [x] **Ländererfassung nach dem Jahreswechsel, Hinweis der Schwellenkarte, §-153-Frist.** Nachweis:
      Tests der Bereiche Länder und Feststellungen.
- [x] **NP-30: Neubuchung übernahm einen Teil der Stornobegründung.** Behoben im Vertrag von fibu.
      Nachweis: Regressionstest mit „ – “ in Text und Grund.
- [x] **Prüferansicht verwechselte ein leeres Kontoblatt mit einem Konto außerhalb des Umfangs.**
      Nachweis: `vertrag-pruefer.test.ts` gegen den echten Dienst; `pruefer-antworten.json` ist neu
      aufgezeichnet.
- [x] **Live-Tests waren veraltet.** Zwei Suiten scheiterten am Prüfaufbau: Der Test der Beschreibung
      sendete keinen gesehenen Stand, der Portal-Test setzte den angezeigten Mandanten nicht.
      Diese Suiten laufen nicht in der CI. Sie brauchen Demodaten mit `TCMS_DEMO_TODAY=2026-10-16`.

## Nachweise

Ausgeführt auf einem lokalen Rechner mit Node 24.24 und PostgreSQL 18, Umgebung wie im CI-Workflow. Die
Dienste liefen als gebaute bzw. direkt gestartete Node-Prozesse aus den genannten Commits, nicht als Images.

| Prüfung                                            | Ergebnis            |
| -------------------------------------------------- | ------------------- |
| Vertragstests fibu und Tax-CMS gegen echte Dienste | 17 und 17 bestanden |
| Live-Suiten Tax-CMS (sechs Dateien)                | 44 bestanden        |
| DB-Suiten Web, Worker, Evidence, Mail              | 1567, 318, 105, 24  |
| `packages/db`, RLS-, FK- und SQL-Quellenprüfung    | 1197 bestanden      |

## Offen

- [x] **taxone in der Konsole.** fibu führt den Kern aus taxone `592dee7`, die Konsole Kern und Oberfläche
      aus `0084326`. NP-23 bis NP-29 fehlen damit in den Kopien der Konsole. Die Vertragstests bestehen; ein Lauf der
      taxone-Oberfläche gegen fibu fehlt.
      **Nachtrag vom 27. Dezember 2026:** Kern und Oberfläche sind [übernommen](2026-12-27-taxone-uebernahme.md), der Kern ist gleich
      mit dem in fibu. Die neue Oberfläche besteht `27-fibu-taxone` gegen fibu `4dfb2b3`.
- [ ] **Gemeinsam ausrollen:** Konsole, fibu ab `4dfb2b3` und Tax-CMS ab `84fc031`. Ein älterer fibu-Stand
      zeigte in der Prüferansicht Nummer und Namen von Konten außerhalb des Umfangs.
- [x] **E2E-Suite, Image-Bau und Upgrade-Pfad:** am 26. Dezember lokal nachgeholt, alle grün, ebenso der
      Vertragstest gegen fibu ([Läufe](2026-12-23-bullmq-6.md#läufe-am-übertragenen-stand)). In der CI fehlt dem
      Runner weiter der Zugriff auf Docker.
- [ ] **Bedienprobe im Browser** für die neuen Dialoge.
- [ ] **Keine Masken** für Gestattungen der Ist-Versteuerung und das Nachtragen von DATEV-Nummern; die
      Hinweise von fibu zum Bankkonto erscheinen in taxone nicht.
- [ ] **Fachliche Freigabe** der geänderten Regeln durch einen Berufsträger.
