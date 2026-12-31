# Nacharbeit zu den beiden Erstinstallationen (31. Dezember 2026)

- Anlass: offene Punkte aus [verwalteter Traefik](2026-12-31-erstinstallation-traefik.md) und
  [eigener nginx](2026-12-31-erstinstallation-nginx.md). Beide Stände sind hier zusammengeführt.
- Commit-Kennungen: Arbeitsstände von vor dem Zusammenfassen, im Repository nicht zu finden.
  Reihenfolge und Endstand stehen am Anfang des [Abschlussberichts](2026-12-30-umbau-abschluss.md).
- Die Prüfung lief durch KI-Werkzeuge mit Platzhalterdaten und ist keine fachliche Freigabe.

## GwG-Schranke beim Hochladen (GWG-ACTIVATION-GATE-001)

- [x] **Behoben: Ablehnung erst nach dem Speichern.** Ursache: Nur der Trigger beim Anlegen des Dokuments prüfte die
      Freigabe; davor lagen Virenscan und Object-Write, bei Rechnung, Steuer und Vertrag mit Löschsperre. Die Route übersetzte
      den Fehler nicht und antwortete mit 500. Der Trigger ist unverändert.
      **Nachweis:** `gwg-schranke-db.test.ts`, vor der Änderung 6 von 7 Fällen rot.

| Einstieg                                                                                                | Ergebnis ohne GwG-Freigabe                                                                     |
| ------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| Upload der Kanzlei, auch in Ordner, Aufgaben und Sachverhalte und mehrere Dateien zugleich (eine Route) | 409 mit Hinweis auf die GwG-Prüfung, nichts gespeichert                                        |
| GwG-Nachweis                                                                                            | nur mit offener Einladung oder Prüfung, wie bisher in der Datenbank                            |
| Steuererklärung mit PDF, Fremdrechnung, Nachweis des Tax-CMS                                            | lagen vorher schon im Speicher; jetzt vorab abgewiesen. Eine Steuererklärung ohne PDF geht     |
| Vollmacht mit PDF                                                                                       | wurde vorher gescannt, nicht gespeichert; jetzt vorab abgewiesen                               |
| Neue Fassung                                                                                            | geht: Die Regel sperrt neue Dokumente, nicht Fassungen vorhandener                             |
| Anhang aus Postfach und Mandantenpost, Rechercheergebnis, Abholung aus fibu                             | prüften die Freigabe schon vor dem Speichern (gelesen)                                         |
| Portal: Dokumente, Anforderung, Formular, Belegeingang                                                  | ohne Freigabe endet die Portalsitzung (`app.portal_session_open`, gelesen); 401 vor dem Upload |
| „Buchhaltung einrichten“                                                                                | nennt die GwG-Prüfung statt „Stammdaten … können nicht … übergeben werden“                     |

- [ ] Ausgaben der Mandatsstruktur und Mandatsübergabe: Ohne Freigabe entsteht kein Objekt, die Meldung nennt aber
      „Dateigröße, Scanner und Speicher“ statt der GwG-Prüfung (gelesen, nicht geändert).

## n8n ohne Eigentümer

- [x] **Behoben:** `doctor` prüfte nicht, ob n8n schon jemandem gehört. Jetzt fragt er n8n über den Loopback-Port und warnt mit dem
      nächsten Schritt. Antwortet n8n nicht, steht „nicht geprueft“ da, ohne Fehler und ohne Entwarnung. **Nachweis:** „doctor warns
      while n8n has no owner“, vorher rot. Das gelesene Feld wechselt bei n8n 3.7.4 und 2.33.7 (`v0.2.1`) mit der Anlage des
      Kontos von `true` auf `false`, an eigenen Containern geprüft.
- [x] Die Vorbereitung des Updates und der Rückweg auf `v0.2.1` nennen die Prüfung, wem das Konto gehört, und die Sperre am
      eigenen Proxy. Die Abfrage lief gegen n8n 2.33.7 auf PostgreSQL 18.
- [ ] `doctor` erkennt nicht, ob ein vorhandenes Konto der Kanzlei gehört und ob ein eigener Proxy sperrt. Beides bleibt Handarbeit.

## Einladung zur GwG-Selbstauskunft (GWG-SELF-ONBOARDING-001)

- [x] **Behoben:** Das Formular prüft die Datenschutzangaben der Kanzlei beim Öffnen, der Versand tat es nicht. Jetzt gilt dieselbe
      Bedingung für beide Einstiege (GwG-Seite und Mandatsanlage, auch „Erneut senden“): Die Seiten zeigen statt des
      Formulars den Grund und den Weg zur Einstellung, der Server weist ab. Eine frühere Einladung bleibt unverändert, es geht
      keine Mail hinaus. **Nachweis:** `gwg-einladung-db.test.tsx`, „lädt nicht ein, solange die Datenschutzangaben …“ (fehlend
      und unvollständig), vorher rot.
- [x] Die Sperre des Formulars selbst ist unverändert. Schon verschickte Einladungen öffnen sich, sobald die Angaben ergänzt sind.

## Dialoge höher als das Fenster

Herkunft: Tempoprüfung des Kalenders vom selben Tag, Tagesdialog mit 55 Terminen.

- [x] **Behoben:** Ursache war die gemeinsame Komponente `Modal`: Ihr Hintergrund rollte nicht und zentrierte über den oberen
      Rand hinaus. Betroffen war jeder Dialog ohne eigene Höchsthöhe, nicht nur der Kalender. Ein Klick auf die Bildlaufleiste
      schließt den Dialog nicht.
      **Nachweis:** `apps/e2e/tests/ui/dialog-hoehe.spec.ts` in Chromium und Firefox, breit und schmal, vorher rot.
      Im Tagesdialog rollt zusätzlich die Terminliste selbst, damit Titel und Schließen sichtbar bleiben
      ([Kalender](2026-12-31-tempo-kalender-fristen-arbeitskorb.md)); beides zusammen prüft `kalender-tagesdialog.spec.ts`.

## Kleine Meldungen der Betriebs-CLI

Herkunft: Bericht zur [Erstinstallation mit eigenem nginx](2026-12-31-erstinstallation-nginx.md). Je Punkt gab es zuerst einen roten Fall.

- [x] `deploy` ohne `.env` und ohne Terminal nannte den Kanalwechsel per `update`, weil der Kanal ohne `.env` auf den Vorgabewert
      fällt. Jetzt verweist es auf `./taxtronik config`; ist schon eine Installation da, auf das Backup. **Nachweis:** „deploy without
      terminal and .env names the initial setup“.
- [x] Die Einrichtung nannte einen Pfad unter `.taxtronik/zugang.*`, aus dem die CLI die Datei danach verschiebt. **Nachweis:**
      `zugangsdaten-ablage.test.ts`, „admin credentials reach the checkout …“ und ein Lauf von `provision` gegen PostgreSQL.
- [x] `AUTH_SECRET` stand in `doctor` doppelt. **Nachweis:** „doctor names each secret once“.
- [x] „fibu-Lesedienst: aus“ stand bei jedem Compose-Aufruf, weil der Merker in dessen Subshell verloren ging. **Nachweis:**
      „lesedienst is on only with complete configuration …“, dort mit fünf Aufrufen in einem Lauf.
- [ ] Hintergrundjobs gelten direkt nach der Installation als „veraltet“, bis sie zum ersten Mal gelaufen sind. Nicht geändert.

## Abschließende Läufe

Web und statische Läufe an `1c6fd9d01`, Betrieb und Browser an `2aefcd57d`; dazwischen änderten sich nur zwei Testdateien. Danach
kamen `.gitignore` mit seinem Testfall (einzeln gelaufen) und diese Berichte hinzu.

- [x] Web: 250 Datenbank-Suiten mit 2.716 Tests, 1.024 Dateien mit 11.695 Unit-Tests.
- [x] Betrieb: alle Teile von `ops.sh`, darin `ops-lib`, `ops-tcms`, `ops-fibu`, die redteam-Suiten und shellcheck.
- [x] Browser: `tests/ui` in vier Profilen, 152 Tests.
- [x] `pnpm lint`, `docs:check`, `fachkatalog:check`; Diff-Gate gegen `319ffb6df`, `4df31e9af` und `23e17691b`.
- [x] E2E am laufenden Stack (`e2e-paranoid`) und eine neue Installation mit diesen Korrekturen: hier nicht gelaufen.
      **Nachtrag 31. Dezember:** beide grün am Stand `e8a397f36` ([Läufe](2026-12-31-umstieg-und-rueckweg.md#endstand)).
