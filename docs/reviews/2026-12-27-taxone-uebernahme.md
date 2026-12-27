# Übernahme von taxone in die Konsole (27. Dezember 2026)

- Anlass: NP-23 bis NP-29 galten in fibu als behoben, in den Kopien der Konsole waren sie offen
  ([Nachprüfung vom 26. Dezember 2026](2026-12-26-nachpruefung.md#offene-befunde-aus-übernommenem-code)).
  Die Commits, aus denen fibu den Kern übernommen hatte (taxone `592dee7`), sind in keinem erreichbaren
  Repository mehr vorhanden. NP-28 und NP-29 betreffen die Oberfläche; fibu führt keine.
- Geprüfter Stand: `packages/taxone-core` und `packages/taxone-ui` aus taxone `c7e6848`, vorher
  `0084326`; fibu `4dfb2b340466`; dazu der Commit, der diese Datei anlegt.
- Regeln: FIBU-AKTEUR-001, FIBU-PORTAL-001 der Konsole; TX1-BNK-001, TX1-EIN-010, TX1-MON-002, TX1-MON-003
  und TX1-MON-004 in taxone. Alle bleiben ungeprüfte Entwürfe.
- Vorgehen: Umsetzung und Gegenprüfung durch KI-Werkzeuge. Drei unabhängige Prüfgänge haben nur gelesen; ihre
  Befunde stehen unten. Eine fachliche Freigabe ist damit nicht verbunden.

## Gelesen

- [Nachprüfung vom 26. Dezember 2026](2026-12-26-nachpruefung.md): NP-23 bis NP-29, FP-L1-N04.
- [Vertragsanpassung vom 26. Dezember 2026](2026-12-26-vertragsanpassung.md): „taxone in der Konsole“.
- [Prüfung der fibu-Anbindung](2026-12-21-fibu-anbindung-pruefung.md): FP-L1-N04.

## Befunde

Der Kern (NP-23 bis NP-27) stammt Byte für Byte aus der Kopie in fibu `main`. Die Tests und Regeltexte dazu
sind in taxone neu geschrieben, weil fibu beides nicht mitführt. NP-28 und NP-29 sind neu umgesetzt.

- [x] **NP-23: Bankabgleich vermerkte den falschen Beleg als bezahlt.** Ursache: Eine Rechnungsnummer galt
      auch als genannt, wenn sie nur der Anfang einer längeren war. Nachweis: `bank.test.ts`.
- [x] **NP-24: Teilweise bezahlte Rechnung fehlte unter „Was noch fehlt“.** Ursache: Der Filter verglich den
      Anzeigetext. Nachweis: `bank-parts.test.ts`.
- [x] **NP-25: Versand-Mail forderte nach einer Teilzahlung den ganzen Betrag.** Sie nennt jetzt Gezahltes und
      Rest. Nachweis: `bank-parts.test.ts`.
- [x] **NP-26: Nach „Nein“ zur Doppelfrage legte dieselbe Datei die Buchung erneut an.** Das Nein bleibt an der
      Buchung vermerkt. Nachweis: `bank-duplicates.test.ts`.
- [x] **NP-27: Beleg mit Teilzahlung im Monat fehlte in der Belegtabelle des Monatspakets.** Nachweis:
      `bank-parts.test.ts`. Ob der Tag einer Teilzahlung als Zahlungstag gilt, steht als Entwurf in TX1-MON-004.
- [x] **NP-28 und FP-L1-N04: Belegstapel verlor Eingaben nach einem Verbindungsabbruch.** Ursache: Die Eingaben
      lagen in der Frage, die mit der Antwort sofort verschwindet. Sie liegen jetzt je Beleg im Stapel. Nachweis:
      `pile-draft.test.ts`, „Belegstapel“ in `kontofragen.test.tsx`, Bedienprobe.
- [x] **NP-29: Ansichten luden ohne Serverantwort neu, die Meldung ging verloren.** Alle Ansichten nutzen
      `refreshAfterAnswer`; ein Test liest den Quelltext aller Ansichten und meldet neue Stellen. Nachweis:
      `refresh-after-failure.test.ts`, `inbound-upload.test.ts`, Bedienprobe.

Aus den drei Gegenprüfungen:

- [x] **Abgelaufene oder anderswo beendete Anmeldung im Portal.** Die Ansicht lud danach neu und landete auf der
      Anmeldeseite, Meldung und Eingaben waren weg. Ursache: Die Hülle des Portals nannte nur den Grund, und eine
      beendete Sitzung beantwortet die Aktion selbst, ohne Weiterleitung. Nachweis: `ansicht.test.tsx`.
- [x] **Inzwischen gelesener Beleg verdrängte ihre Eingabe still.** Weicht sie vom Gelesenen ab, liegt sie ihr
      wieder vor. Nachweis: `pile-draft.test.ts`.
- [x] **Meldungen, die nicht stimmten:** „Ihre Eingaben stehen noch da“ nach einem bloßen Tipp; „liegt oben auf
      dem Stapel“, obwohl die Seite nicht neu lädt. Nachweis: `pile-draft.test.ts`, `inbound-upload.test.ts`.
- [x] **Bezahlter Beleg fragte endlos nach Angaben.** Hatte der Kontoauszug den Beleg inzwischen bezahlt, kam die
      Frage nach jeder Ablehnung wieder, auch mitten im Ändern. Nachweis: `pile-draft.test.ts`.
- [x] **Zwei Ladungen nacheinander im Portal:** Scheiterte die zweite, nannte die Meldung nur die erste. Zweimal
      zwei Dateien zählten als zwei, fehlende Dateien blieben ohne Namen. Nachweis: `inbound-upload.test.ts`.
- [x] **Leseabfrage führte bei abgelaufener Anmeldung zur Anmeldeseite.** Nachweis: `refresh-after-failure.test.ts`.
- [x] **Meldung des Belegstapels außerhalb des Bildschirms.** Sie steht über dem Beleg, „Fertig“ oft weit darunter.
      Sie rollt jetzt ins Bild, außer die Person tippt gerade woanders. Gefunden in der Probe im Portal. Nachweis:
      `kontofragen.test.tsx`, dieselbe Probe.
- [x] **Seite eines Belegs:** „taxone liest den Beleg gerade“ blieb stehen, auch wenn sie längst nicht mehr
      nachfragte. Nachweis: `kontofragen.test.tsx`.
- [x] **Quelltextprüfung zu NP-29 zu weich.** Sie ließ eigene Abfragen von `lost` und die Rückrufe beim
      Hochladen durch. Nachweis: Gegenbeispiele in `refresh-after-failure.test.ts`.

## Was die Kopie außerdem mitbringt

Zwischen `0084326` und `c7e6848` liegen weitere Änderungen aus taxone:

- Kontoauszug: Euro-Zeichen in ISO-8859-15, Abgleich liest nur die Rechnungen, die gemeint sein können.
- E-Rechnung: Fehlende Angaben führen zu einer Rückfrage statt zu Euro oder Null.
- Storno: keine zweite Frage nach dem Geld einer stornierten Rechnung.
- PDF: Buchstaben mit getrennt gespeicherten Akzenten.
- Oberfläche: Zeilen, Namen und Sätze brechen auf schmalen Bildschirmen um, bessere Kontraste, „Fragen“ und
  „Hilfe“ in der Bereichsleiste, gespeicherte Projekte bleiben beim Leeren des Namens erhalten.

## Prüfläufe

Linux-Container mit Node 24.24.0, Dienste ebenfalls in eigenen Containern.

| Prüfung                                                                                         | Ergebnis                                                        |
| ----------------------------------------------------------------------------------------------- | --------------------------------------------------------------- |
| taxone `c7e6848`: Lieferkette, `format:check`, Typecheck, `lint`, Bau, `sample`, `audit --prod` | bestanden                                                       |
| taxone `c7e6848`: Tests                                                                         | Kern 1049, Oberfläche 153, App 119, `push` 6, `ai` 27 bestanden |
| Kern gegen fibu `4dfb2b340466`                                                                  | 67 Dateien, alle gleich                                         |
| Frische Installation mit `--frozen-lockfile` und leerem Speicher                                | bestanden                                                       |
| `pnpm lint`, Typecheck, `format:check`, `docs:check`                                            | bestanden                                                       |
| `fachkatalog:check` und `fachkatalog:diff`                                                      | bestanden, 97 Regeln                                            |
| Web-Suite ohne Datenbank                                                                        | 11 469 bestanden, 50 ausgelassen                                |
| Suiten mit PostgreSQL                                                                           | Web 1567, Worker 318, `evidence` 105, `mail` 24 bestanden       |
| Produktionsbau der Web-App                                                                      | bestanden                                                       |
| E2E `27-fibu-taxone` gegen fibu `4dfb2b340466`                                                  | 5 bestanden                                                     |
| Übrige E2E-Suite                                                                                | 315 bestanden                                                   |

Gegenproben: Am Quelltext vor NP-23 bis NP-29 scheitern 16 Tests des Kerns und 13 der Oberfläche. Für die Befunde
der Gegenprüfungen wurde am Endstand jede Behebung einzeln ausgeschaltet, 15 Stellen in taxone und Konsole; jedes
Mal scheiterte der zugehörige Test.

Bedienproben im Browser:

- Eigenständige App, Stand `e6d2649`, Verbindung gekappt: Belegstapel, Hochladen und Monatslauf behielten Meldung
  und Eingaben, nach der Wiederherstellung wurde gespeichert.
- Portal der Konsole gegen fibu, Endstand: Verbindung gekappt, auf einem anderen Gerät abgemeldet, Cookie
  gelöscht. Jedes Mal blieben Seite und Eingaben stehen, die Meldung war im Bild. Nach neuer Anmeldung in einem
  anderen Tab wurde mit „Fertig“ gespeichert.

Der Test `bild-grenzen` in taxone (`ai`) stieß einmal an seine Grenze von fünf Sekunden, als vier Suiten gleichzeitig
liefen. Allein braucht er knapp drei Sekunden und besteht.

## Offen

- [ ] **Mandantenakte der Kanzlei:** Läuft dort die Anmeldung ab, nennt taxone eine abgebrochene Verbindung als
      Grund. Meldung und Eingaben bleiben stehen. Die Hülle, die den richtigen Grund einsetzt, gibt es nur im Portal.
- [ ] **CI auf Forgejo:** Der Lauf für diesen Stand steht aus, bis der Zweig hochgeladen ist.
- [ ] **Fachliche Freigabe** der Regeln in taxone und der Konsole durch einen Berufsträger, darunter der Zahlungstag
      bei Teilzahlungen (TX1-MON-004) und die Mail nach einer Teilzahlung (TX1-MON-002).
