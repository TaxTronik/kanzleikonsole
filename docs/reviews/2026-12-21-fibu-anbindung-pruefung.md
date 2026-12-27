# Prüfung der fibu-Anbindung in der Konsole (21. Dezember 2026)

Geprüft wurde der fibu-Anteil der Konsole: `packages/fibu-client`, `packages/fibu-contract`, `packages/taxone-ui`, die Server-Aktionen und Seiten für Kanzlei, Portal und Prüfer, die Worker-Jobs `fibu-*` und `scripts/ops/fibu.sh`. Den Dienst selbst führt der [fibu-Bericht](https://git.hirschmann-koxha.de/TaxTronik/fibu/src/branch/main/docs/reviews/2026-12-21-fibu-modulpruefung.md). Es war eine reine Prüfung: Am Produktcode wurde nichts geändert, alle Befunde sind offen. Den späteren Stand nennen die Nachträge vom [25. Dezember](#nachtrag-vom-25-dezember-2026) und [26. Dezember](#nachtrag-vom-26-dezember-2026).

## Ergebnis

26 Befunde nach Zusammenführen der Doppelmeldungen: 2 hoch, 9 mittel, 15 niedrig, keiner kritisch.

- **FP-A5-02:** Die Abholung aus fibu bleibt für die ganze Kanzlei stehen, sobald 50 Dateien inaktiver Mandanten offen sind. Ein einzelner inaktiver Mandant genügt dafür nach 50 Tagen.
- **FP-A9-04:** „keine Steuer“ im klassischen Buchungsmodus bucht trotzdem die Steuer des zuvor gewählten Zwecks.
- **FP-L1-N02:** Nach einem gescheiterten Einspielen einer Sicherung hält das nächste Deployment die leere Datenbank für eine Erstinstallation und startet mit leeren Büchern. Die Vorabsicherung bleibt erhalten.

Mehrere Fehler zeigen sich in der Konsole, entstehen aber im Dienst, etwa der Ausfall der Übersicht zum Jahreswechsel (FP-S1-N01) und fehlende Verwendungszwecke in der Buchungswerkbank (FP-V2-N02). Sie stehen nur im fibu-Bericht.

## Nachtrag vom 25. Dezember 2026

Zu allen 26 Befunden gibt es Änderungen im Code. Sie liegen zusammen mit der Behebung der [Vollprüfung](2026-12-21-vollpruefung.md) auf dem lokalen Zweig `claude/pruefung-abschluss-2026-12-25`, Stand `eb1759ef`. Er führt `claude/fibu-konsole-gesamt-2026-12-22` (`6323cd93`) und `claude/fibu-konsole-betrieb-2026-12-22` (`ec9a899a`) zusammen.

Die Befunde bleiben unten offen: Am zusammengeführten Stand ist noch kein Regressionstest gelaufen. Die Tabelle ordnet nur zu. Ob jede Behebung vollständig ist, wurde dabei nicht geprüft.

| Befund    | Schwere | Commits                                           | Tests mit der Kennung                                                            |
| --------- | ------- | ------------------------------------------------- | -------------------------------------------------------------------------------- |
| FP-A5-02  | hoch    | `f5255f7a`, `dba38c2d`                            | `fibu-abholung-db.test.ts`, `fibu-rueckstand.test.ts` und 1 weitere              |
| FP-A7-16  | mittel  | `ad940d0b`, `1c7121ec`, `118e5d22` und 8 weitere  | `27-fibu-taxone.spec.ts`, `arbeitsliste.test.tsx` und 9 weitere                  |
| FP-A9-10  | mittel  | `35de6085`, `e96dc471`, `dc548661` und 9 weitere  | `actions.test.ts`, `arbeitsliste.test.tsx` und 11 weitere                        |
| FP-A9-11  | niedrig | `f5255f7a`, `869eb2ba`, `ff668abf`                | `fibu-stammdaten-db.test.ts`                                                     |
| FP-A9-12  | niedrig | `408efc3e`, `170e4d7c`                            | `fibu-zeitstempel.test.ts`                                                       |
| FP-G2-N01 | niedrig | `716c42dd`                                        | `fibu-abholung-db.test.ts`, `fibu-stammdaten-db.test.ts` und 3 weitere           |
| FP-G2-N03 | niedrig | `f5255f7a`, `4599670a`                            | `fibu-stammdaten-db.test.ts`                                                     |
| FP-A9-04  | hoch    | `15a5910e`                                        | `posting-components.test.tsx`                                                    |
| FP-A9-05  | mittel  | `f70c86bb`                                        | `aktionen-auftraege-shop.test.ts`, `seiten-einstellungen.test.tsx` und 1 weitere |
| FP-A9-06  | mittel  | `f70c86bb`, `64546f1e`                            | `seiten-einstellungen.test.tsx`, `steuern-seite.test.tsx` und 1 weitere          |
| FP-A9-13  | niedrig | `80639472`                                        | `steuern-seite.test.tsx`, `steuern-vorgaben.test.ts`                             |
| FP-L1-N05 | niedrig | `56253902`, `e3217460`                            | `werkbank-belege.test.tsx`, `werkbank-eingaben.test.tsx`                         |
| FP-L1-N06 | niedrig | `04044a95`, `ccc187ed`, `b94a1f94` und 1 weitere  | `anlagen.test.tsx`, `manuelle-buchung.test.tsx` und 1 weitere                    |
| FP-G2-N04 | niedrig | `93cc5f25`, `9017baee`                            | `feldnamen.test.ts`, `werkbank-stapel.test.tsx`                                  |
| FP-V4-N02 | niedrig | `bdacb65a`, `afd7ca7c`, `1402086a`                | `25-fibu.spec.ts`, `jahresabschluss-seite.test.tsx`                              |
| FP-L1-N01 | mittel  | `c2e563df`                                        | keiner in der Konsole                                                            |
| FP-L1-N04 | mittel  | `c2e563df`                                        | keiner in der Konsole                                                            |
| FP-L1-N07 | niedrig | `c2e563df`                                        | keiner in der Konsole                                                            |
| FP-L1-N02 | mittel  | `0be5afa3`, `70a94136`, `512f344c` und 30 weitere | `fibu-compose.test.mjs`, `fibu-restore-postgres.test.sh` und 2 weitere           |
| FP-G2-N02 | mittel  | `0be5afa3`, `70a94136`, `9a7430bb` und 15 weitere | `fibu-compose.test.mjs`, `fibu-restore-postgres.test.sh` und 1 weitere           |
| FP-L1-N09 | niedrig | `8ce023a8`, `033aa288`, `ec9a899a`                | `ops-fibu.test.sh`                                                               |
| FP-L1-N10 | niedrig | `a430c16b`, `da4c93eb`, `71bbd228` und 3 weitere  | `ops-fibu.test.sh`, `redteam-ops-fibu.test.sh`                                   |
| FP-G2-N05 | niedrig | `04822028`                                        | `fibu-compose.test.mjs`                                                          |
| FP-A5-06  | mittel  | `ddade665`, `f4b61aa1`                            | `client.test.ts`, `schutzschalter.test.ts`                                       |
| FP-A9-14  | niedrig | `c9d7ed0e`, `db7b0476`, `6e4390be` und 1 weitere  | `26-fibu-ustva.spec.ts`, `29-prueferkonten.spec.ts` und 6 weitere                |
| FP-A9-15  | niedrig | `f7b3f481`                                        | `fibu-document-reference.test.ts`                                                |

FP-L1-N01, FP-L1-N04 und FP-L1-N07 kamen mit der taxone-Fassung `0084326`. Der Code dazu steht in `document-editor.tsx` (`linesInPriceMode`), `action-call.ts` (`useActions`) und `inbound-detail.tsx` (`baseUpdatedAt`).

### Geprüft am zusammengeführten Stand

- Der einzige Konflikt lag in `packages/db/package.json`; beide Exporte bleiben. Alle Zeitstempel der Migrationen sind eindeutig.
- Gegenüber den beiden Ausgangszweigen gibt es keinen neuen Import ohne Ziel (Textsuche, kein Typecheck).
- `bash -n` läuft für alle 64 Shell-Skripte durch. Bestanden: `ops-sessions`, `migrate-deploy-recovery`, `verify-fibu-pins`, `verify-tcms-pins` sowie die Guards zu DATEV-Daten, Fokus-Markern, CI-Images und CI-Actions.

### Offen am zusammengeführten Stand

- [x] **Fachkatalog-Index veraltet** (behoben am 26. Dezember)**:** `fachkatalog.json` weicht bei sechs Regeln von den Regeldateien ab: ACCESS-NOTIFICATION-RECIPIENT-001, ACCESS-TENANT-RLS-001, FIBU-AKTEUR-001, FIBU-DIENST-001, FIBU-ELSTER-USTVA-001 und FIBU-NACHWEIS-001. Nötig sind `pnpm fachkatalog:generate`, danach `fachkatalog:check` und `fachkatalog:diff`.
- [ ] **Tests:** Lint, Typecheck, Unit-, Datenbank- und E2E-Tests sowie die übrigen Betriebs-Suiten sind nicht gelaufen. Auf dem Rechner fehlen Node und pnpm, und der Zugriff auf Docker ist gesperrt. Die grünen Läufe der Vollprüfung vom 23. Dezember gelten für einen anderen Stand.
- [x] **Strukturregel zu `router.refresh()`** (bestanden am 26. Dezember)**:** `action-form-contract.test.ts` prüft den fibu-Code aus dem Gesamtzweig hier zum ersten Mal.
- [ ] **Forgejo-Lauf** des zusammengeführten Stands.

## Nachtrag vom 26. Dezember 2026

23 der 26 Befunde sind abgehakt. Nachweis sind die Tests mit ihrer Kennung aus der Tabelle vom 25. Dezember; sie liefen am zusammengeführten Stand (Code: `e163739c`) lokal unter Linux mit Node 24.24.0 und PostgreSQL 18.7. Ausgenommen sind die E2E-Specs, die nicht liefen. FP-L1-N01, FP-L1-N04 und FP-L1-N07 bleiben offen: Der Code ist da, ihre Tests gehören zur taxone-Quelle.

| Prüfung                                                                 | Ergebnis                                                                   |
| ----------------------------------------------------------------------- | -------------------------------------------------------------------------- |
| Installation mit leerem Store, `--frozen-lockfile`, Hooks aktiv         | bestanden                                                                  |
| `pnpm lint`, Typecheck, `format:check`, `docs:check`                    | bestanden                                                                  |
| `fachkatalog:check` und `fachkatalog:diff`                              | bestanden, 97 Regeln                                                       |
| Unit-Tests aller Pakete außer `db`                                      | 13 764 bestanden, 66 ausgelassen                                           |
| Datenbanktests                                                          | RLS 1197, Web 1551, Worker 310, Evidence 105, Mail 24, Mandate 8 bestanden |
| Migrations-Ledger, Invarianten, SQL-Quellen, RLS, FK-Indizes, Prüfkette | bestanden                                                                  |
| UI in Chromium und Firefox                                              | 136 bestanden                                                              |
| Betriebs-Suiten                                                         | bestanden, außer `ci-apt` (nicht gewertet)                                 |
| fibu-Restore gegen PostgreSQL 18 (`fibu-restore-postgres`)              | 21 bestanden                                                               |
| Produktions-Build der Web-App                                           | bestanden                                                                  |

Die Läufe deckten zwei Fehler auf, beide in Tests:

- `action-form-contract.test.ts` nutzte nach der Zusammenführung einen Namen, den es im Gesamtzweig nicht mehr gab. Die Regel zu `router.refresh()` prüft jetzt auch den fibu-Code und besteht.
- `custom-fields-db.test.tsx`: Der Test zu zwei gleichzeitigen Änderungen hing davon ab, wie schnell der erste Aufruf fertig war. Beide erhalten jetzt denselben Ausgangsstand; zwölf Wiederholungen bestanden. Die Action war richtig: Sie sperrt die Mandantenzeile vor dem Vergleich.

Hinweise zu den Läufen: Die Datenbanktests liefen verteilt auf 43 eigene PostgreSQL-Instanzen mit Zeitzone UTC. Mit der Zeitzone Berlin am Server scheiterten mehrere Suiten an einer Stunde Abweichung. `ops-tcms` besteht nur mit englischer Git-Ausgabe. shellcheck 0.11.0 meldet zweimal SC2329 (Hinweis) in `scripts/ops/backup.sh` und `scripts/ops/fibu.sh`.

### Weiter offen

- [x] **Schema-Drift:** `pnpm verify:schema-drift` lief zweimal nacheinander an einer Wegwerf-Datenbank, beide Male ohne Drift.
- **Nachprüfung vom selben Tag:** [2026-12-26-nachpruefung.md](2026-12-26-nachpruefung.md) belegt FP-L1-N01 und FP-L1-N07, findet eine Lücke in FP-L1-N04 und weitere Fehler.
- [x] **Nachgeholt am 26. Dezember** auf `4f5f78b5` mit BullMQ 6: E2E-Suite (`e2e-paranoid`), Upgrade-Pfad, Restore der Konsole, `deploy-readiness`, `e-rechnung`, `fibu-vertrag` und der Bau der Images, alle grün ([Läufe](2026-12-23-bullmq-6.md#läufe-am-übertragenen-stand)).
- [ ] **Scan der Fremdimages** (`security.yml`): nicht gelaufen, der Runner hat keinen Docker-Zugriff.
- [ ] **Forgejo-Lauf** des zusammengeführten Stands.
- [ ] **Fachliche Freigabe** der geänderten Regeln durch einen Berufsträger.

## Ausgangsstand

- Konsole `main` `743580e6`, geprüft in einem eigenen Worktree; fibu `main` `8998236`.
- Die Kennung `FP-` gilt für beide Berichte. Jeder Befund wurde von einer zweiten, unabhängig arbeitenden Prüfung nachvollzogen. Alle Prüfgänge führten KI-Werkzeuge aus; eine fachliche Freigabe ist damit nicht verbunden.
- Die allgemeine Prüfung der Konsole vom selben Tag lässt den fibu-Anteil bewusst aus.

## Gelesen

- [2026-12-17-fibu-abschluss.md](2026-12-17-fibu-abschluss.md) mit den offenen Punkten K-B, K-R und K-T sowie die übrigen fibu-Berichte in diesem Ordner.
- [Bericht zum Dienst](https://git.hirschmann-koxha.de/TaxTronik/fibu/src/branch/main/docs/reviews/2026-12-16-fibu-dienst.md) mit D-29 bis D-98.

## Übernommen aus früheren Berichten

- [ ] Alle in [2026-12-17-fibu-abschluss.md](2026-12-17-fibu-abschluss.md) offenen Punkte K-B, K-R und K-T bleiben offen. Diese Prüfung hat keinen davon erledigt.
- [ ] **K-09** (Abweisen einer Abholung) gilt als erledigt. Der Weg deckt das Zurückstellen bei inaktiven Mandanten nicht ab; der neue Fall steht als FP-A5-02.

## Befunde

Änderungen an `packages/taxone-ui` gehören in die taxone-Quelle und kommen von dort in die Konsole.

### Abholung, Belege und Hintergrundläufe

- [x] **FP-A5-02 (hoch) Abholung bleibt für die ganze Kanzlei stehen, sobald 50 Dateien inaktiver Mandanten offen sind** (`apps/worker/src/jobs/fibu-abholung.ts:568`; zugleich FP-A9-02).
      Die Konsole holt je Minute die 50 ältesten offenen Dateien aus fibu. Dateien inaktiver Mandanten stellt sie zurück, fibu listet sie aber weiter an vorderster Stelle. fibu erzeugt für solche Mandanten jede Nacht ein weiteres Prüfmanifest. Sobald 50 davon offen sind, kommt keine Datei der übrigen Mandanten mehr in der Konsole an: keine Rechnungen, keine Exporte, keine Prüfunterlagen.
      **Ursache:** offeneAbholungen liefert immer die ältesten Einträge ohne Fortsetzungspunkt, und der Job liest nur eine Seite je Lauf. Das Zurückstellen vermerkt nur die Konsole; der Vertrag hat dafür weder eine Meldung noch einen Grund. fibu erfährt nicht, dass ein Mandant inaktiv ist, und plant weiter.
      **Tritt ein:** Modul fibu an und mindestens ein inaktiver Mandant (etwa nach abgelaufener GwG-Prüfung) mit Buchhaltung in fibu. Ein einzelner genügt nach 50 Tagen, fünf nach 10 Tagen, ohne dass jemand etwas tut.
      **Weitere Stellen:** fibu packages/db/src/abholung.ts:289; fibu apps/worker/src/pruefung/lauf.ts:475; fibu apps/worker/src/planer.ts:170; fibu packages/contract/src/bereiche/system.ts:182; konsole apps/worker/src/jobs/fibu-abholung.ts:536 (von fibu abgelehnte Bestätigungen belegen ebenfalls Plätze); konsole apps/worker/src/fibu/ablage.ts:154; konsole apps/worker/src/jobs/gwg-expiry-check.ts:366.
      **Vorschlag:** Im Vertrag einen Fortsetzungspunkt (Zeitpunkt und ID) ergänzen und im Job weiterblättern, bis eine Seite leer oder das Zeitbudget verbraucht ist. Zurückgestellte Einträge als Rückstand unter /staff/admin/jobs ausweisen. Zusätzlich fibu mitteilen, dass ein Mandant ruht, und für ihn keine geplanten Prüfungen anlegen.
      **Nachweis:** mit eigener Probe des Gegenprüfers wiederholt; [Einzelnachweis](2026-12-21-fibu-anbindung-pruefung-nachweise/einzelnachweise.md#fp-a5-02).
- [x] **FP-A7-16 (mittel) Hinweise des Dienstes zu Kontoauszügen erreichen weder Mandantin noch Kanzlei** (`apps/worker/src/jobs/fibu-belege.ts:413`).
      Weist fibu einen Kontoauszug ab oder überspringt Zeilen, schickt der Dienst einen erklärenden Hinweis zurück. Der Worker der Konsole übernimmt daraus nur Zahlen, sodass weder Mandantin noch Kanzlei erfährt, warum Buchungen fehlen. Vorher stand im Portal, nach dem Neuladen sei das Ergebnis zu sehen.
      **Ursache:** Die asynchrone Übergabe hat keinen Rückweg für fachliche Ergebnisse: `zaehler()` lässt den Hinweis weg, und Hinweise kommen laut Dateikopf bewusst nicht ins Protokoll.
      **Tritt ein:** Auszug des falschen Kontos, zu großer Auszug oder nicht lesbare Zeilen.
      **Weitere Stellen:** konsole apps/web/src/server/fibu/taxone/eingang.ts:328.
      **Vorschlag:** Den Hinweis am Dokument oder an der Bindung speichern und in Portal und Kanzleiansicht zeigen. Im Protokoll genügt ein Code ohne Inhalt.
      **Nachweis:** vom Gegenprüfer am Code nachvollzogen; [Einzelnachweis](2026-12-21-fibu-anbindung-pruefung-nachweise/einzelnachweise.md#fp-a7-16).
- [x] **FP-A9-10 (mittel) Belege gehen nach etwa zwei Stunden fibu-Ausfall unbemerkt nicht in die Buchhaltung** (`packages/config/src/job-queues.ts:653`).
      Lädt eine Mandantin während eines längeren fibu-Ausfalls Belege hoch, legt die Konsole sie ab und versucht die Übergabe achtmal über gut zwei Stunden. Danach reicht niemand sie nach, auch wenn fibu wieder läuft. Der Beleg ist in der Konsole gesperrt und fehlt in der Buchhaltung.
      **Ursache:** Die Wiederholung hängt allein an der BullMQ-Warteschlange. Offene Bindungen ohne Annahmezeitpunkt (fibu_document_reference.fibu_angenommen_am) gleicht kein Job später ab.
      **Tritt ein:** fibu ist länger als rund zwei Stunden nicht erreichbar, während eine Mandantin Belege in den taxone-Eingang des Portals lädt. Zweiter Fall: Wiederherstellung von fibu aus einer älteren Sicherung.
      **Weitere Stellen:** konsole apps/worker/src/jobs/fibu-belege.ts:287 (angenommene Bindung sendet nie erneut, auch nach einem Restore); konsole apps/web/src/server/fibu/belege.ts:79 (gleiche Job-ID sperrt erneutes Einreihen); konsole scripts/ops/fibu.sh:2189.
      **Vorschlag:** Einen regelmäßigen Abgleich ergänzen, der offene Bindungen ohne Annahme erneut einreicht; laut Client-Beschreibung nimmt fibu dieselbe Version mehrfach an. Offene Bindungen mit Mandant und Beleg für die Kanzlei anzeigen. Nach einem Restore auch angenommene Bindungen ab dem Sicherungszeitpunkt erneut senden.
      **Nachweis:** vom Gegenprüfer am Code nachvollzogen, nur teilweise bestätigt; [Einzelnachweis](2026-12-21-fibu-anbindung-pruefung-nachweise/einzelnachweise.md#fp-a9-10).
- [x] **FP-A9-11 (niedrig) Stammdaten-Merker liegt nur im Prozessspeicher; nach einem fibu-Restore bleiben Änderungen unversandt** (`apps/worker/src/jobs/fibu-stammdaten-abgleichen.ts:24`).
      Der Worker der Konsole merkt sich im Speicher, welche Mandantendaten er schon an fibu gesendet hat. Nach einer Wiederherstellung von fibu hält er den alten Stand für aktuell und sendet nichts. Ein inzwischen anonymisierter Mandant steht dann in fibu wieder mit vollem Namen, ein neu angelegter fehlt.
      **Vorschlag:** Im Restore-Ablauf den Worker der Konsole neu starten oder das in der Betriebsdoku verlangen. Zusätzlich einmal täglich alle Mandanten senden; fibu schreibt bei gleichem Stand nichts.
      **Nachweis:** mit eigener Probe des Gegenprüfers wiederholt; [Einzelnachweis](2026-12-21-fibu-anbindung-pruefung-nachweise/einzelnachweise.md#fp-a9-11).
- [x] **FP-A9-12 (niedrig) Ein dauerhaft abgewiesenes Siegel hält die Zeitstempel aller späteren Siegel der Kanzlei auf** (`apps/worker/src/jobs/fibu-zeitstempel.ts:190`).
      Die Konsole stempelt die Tagessiegel vom ältesten zum neuesten und bricht beim ersten Fehler ab. Lehnt fibu den Stempel eines einzelnen Siegels ab, beginnt jeder folgende Lauf wieder mit diesem, und die späteren Siegel der Kanzlei bleiben ohne Zeitstempel.
      **Vorschlag:** Bei FibuUngueltig das Siegel zählen, protokollieren und mit dem nächsten fortfahren, nach einigen Ablehnungen in Folge abbrechen. Bei Ausfall von TSA oder Dienst weiter sofort abbrechen.
      **Nachweis:** mit eigener Probe des Gegenprüfers wiederholt, nur teilweise bestätigt; [Einzelnachweis](2026-12-21-fibu-anbindung-pruefung-nachweise/einzelnachweise.md#fp-a9-12).
- [x] **FP-G2-N01 (niedrig) Drei fibu-Jobs teilen einen Lease und starten im selben Moment: Stammdaten- und Zeitstempel-Läufe fallen im Normalbetrieb oft still aus** (`apps/worker/src/jobs/fibu-stammdaten.ts:249`).
      Drei fibu-Jobs der Konsole starten auf wenige Millisekunden genau gleichzeitig und benötigen dieselbe Sperre je Kanzlei. Wer sie nicht bekommt, beendet seinen Lauf ohne Protokollzeile als erfolgreich. Im Versuch fiel rund die Hälfte der Läufe für Stammdaten und Zeitstempel aus; die Arbeit verzögert sich dadurch um ein oder mehrere Takte von 15 Minuten, verloren geht nichts.
      **Vorschlag:** Zeitpläne mit festem offset versetzen und bei belegter Sperre einige Sekunden warten und erneut versuchen. Oder je Job eine eigene Sperre führen. Übersprungene Läufe protokollieren.
      **Nachweis:** mit eigener Probe des Gegenprüfers wiederholt; [Einzelnachweis](2026-12-21-fibu-anbindung-pruefung-nachweise/einzelnachweise.md#fp-g2-n01).
- [x] **FP-G2-N03 (niedrig) fibu-stammdaten läuft bei ausgefallenem Dienst alle Mandanten ab und rückt trotz Fehlern weiter** (`apps/worker/src/jobs/fibu-stammdaten.ts:269`).
      Ist fibu nicht erreichbar, versucht der Stammdatenabgleich trotzdem jeden Mandanten des Abschnitts einzeln. Bei Kanzleien oberhalb der Grenze je Lauf rückt er danach zum nächsten Abschnitt weiter, obwohl der vorige nicht übertragen wurde; dieser kommt erst nach einem vollen Umlauf wieder an die Reihe.
      **Vorschlag:** Bei Ausfall des Dienstes den Lauf nach dem ersten Fehler beenden und die Fortsetzung nur weitersetzen, wenn der Abschnitt ohne solche Fehler durchlief.
      **Nachweis:** vom Gegenprüfer am Code nachvollzogen; [Einzelnachweis](2026-12-21-fibu-anbindung-pruefung-nachweise/einzelnachweise.md#fp-g2-n03).

### Buchungswerkbank und Einstellungen

- [x] **FP-A9-04 (hoch) Auswahl „keine Steuer“ im klassischen Modus bucht trotzdem die Steuer des alten Zwecks** (`apps/web/src/app/staff/(protected)/clients/[id]/fibu/buchungen/[batchId]/_workbench/posting-components.tsx:86`).
      Wählt jemand erst geführt einen Zweck (etwa Internetkosten), wechselt dann in den klassischen Modus und stellt „keine Steuer“ ein, wird trotzdem die Steuer des Zwecks gebucht. Aus 119,00 Euro ohne Steuer werden 100,00 Euro Aufwand und 19,00 Euro Vorsteuer.
      **Ursache:** „keine Steuer“ ist ein leerer Wert, und das Formular lässt taxRuleCode dann weg, sendet aber den alten purposeCode mit. Der Dienst setzt bei fehlender Steuerregel die Vorgabe des Zwecks ein (vorgangsbuchung.ts:478).
      **Tritt ein:** Zuerst ein Zweck mit Steuervorgabe, dann der klassische Modus mit „keine Steuer“. Das ist der naheliegende Weg bei einer Rechnung ohne Umsatzsteuerausweis, weil der geführte Modus keine Steuerauswahl hat. Freigabe und Vier-Augen-Prüfung können den Fehler noch abfangen.
      **Weitere Stellen:** fibu: packages/contract/src/anzeige/entwurf.ts:175; fibu: packages/contract/src/anzeige/entwurf.ts:298; fibu: packages/service/src (vorgangsbuchung.ts:478).
      **Vorschlag:** „keine Steuer“ ausdrücklich als NO_TAX senden oder beim Ändern der Steuer im klassischen Modus den purposeCode entfernen. Dazu einen Test für den Wechsel geführt zu klassisch.
      **Nachweis:** mit eigener Probe des Gegenprüfers wiederholt; [Einzelnachweis](2026-12-21-fibu-anbindung-pruefung-nachweise/einzelnachweise.md#fp-a9-04).
- [x] **FP-A9-05 (mittel) Sondervorauszahlung ist für neue Mandanten nicht berechenbar, weil das Formular die Vorjahressumme nicht abfragt** (`apps/web/src/app/staff/(protected)/clients/[id]/fibu/einstellungen/settings-forms.tsx:130`).
      Für Monatszahler mit Dauerfristverlängerung lässt sich im ersten Jahr in fibu keine Sondervorauszahlung berechnen. Der Dienst verlangt dafür die Vorjahressumme, aber kein Formular der Konsole fragt sie ab.
      **Ursache:** VatYearForm und die Einrichtung senden nur Zeitraum und Dauerfristverlängerung; das im Vertrag vorhandene Feld `specialPrepaymentBase` fehlt in der Oberfläche.
      **Tritt ein:** Monatszahler mit Dauerfristverlängerung ohne vollständige Vorjahresmeldungen in fibu; bei der Einführung betrifft das alle solchen Mandanten.
      **Weitere Stellen:** konsole: apps/web/src/app/staff/(protected)/clients/\[id\]/fibu/_components/setup-form.tsx.
      **Vorschlag:** Vorjahressumme und Begründung im Formular „Umsatzsteuerjahr“ ergänzen, sichtbar nur bei „Monatlich“ mit Dauerfristverlängerung.
      **Nachweis:** mit eigener Probe des Gegenprüfers wiederholt; [Einzelnachweis](2026-12-21-fibu-anbindung-pruefung-nachweise/einzelnachweise.md#fp-a9-05).
- [x] **FP-A9-06 (mittel) Formular „Umsatzsteuerjahr“ belegt vorhandene Einstellungen nicht vor und überschreibt sie mit „Nur Jahreserklärung“** (`apps/web/src/app/staff/(protected)/clients/[id]/fibu/einstellungen/settings-forms.tsx:165`).
      Das Formular „Umsatzsteuerjahr“ zeigt immer „Nur Jahreserklärung“ ohne Dauerfristverlängerung, auch wenn für das Jahr etwas anderes gespeichert ist. Wer nur speichert, stellt einen Monatszahler auf „Nur Jahreserklärung“ um, und seine Voranmeldungsfristen verschwinden aus der Übersicht.
      **Ursache:** Die Vorgabe ist fest auf ANNUAL gesetzt (settings-forms.tsx:165), das Häkchen hat keine Vorbelegung (Zeile 172), und beim Speichern wird nicht vor einer Änderung gewarnt.
      **Tritt ein:** Kanzleiadministration oder Leitung öffnet das Formular für ein schon eingerichtetes Jahr und speichert. Rückgängig machbar, in der Prüfkette mit Vorher-Stand protokolliert, und die Liste über dem Formular zeigt den neuen Stand.
      **Vorschlag:** Vorhandene Werte des gewählten Jahres vorbelegen (auch beim Wechsel des Jahres) und eine Änderung bestehender Angaben bestätigen lassen.
      **Nachweis:** mit eigener Probe des Gegenprüfers wiederholt, nur teilweise bestätigt; [Einzelnachweis](2026-12-21-fibu-anbindung-pruefung-nachweise/einzelnachweise.md#fp-a9-06).
- [x] **FP-A9-13 (niedrig) Im Januar schlägt die Steuerseite den laufenden Januar statt des letzten abgelaufenen Zeitraums vor** (`apps/web/src/app/staff/(protected)/clients/[id]/fibu/steuern/_components/vorgaben.ts:71`).
      Im Januar wählt die Seite Steuern das neue Jahr und schlägt die noch laufende Januar-Voranmeldung vor. Fällig ist zu dieser Zeit aber die Voranmeldung für Dezember des Vorjahres; dafür muss man das Jahr von Hand umstellen.
      **Vorschlag:** Ohne Jahresangabe das Jahr des letzten abgelaufenen Zeitraums öffnen und den Test an die Regel anpassen, oder die Regel ausdrücklich ändern.
      **Nachweis:** mit eigener Probe des Gegenprüfers wiederholt; [Einzelnachweis](2026-12-21-fibu-anbindung-pruefung-nachweise/einzelnachweise.md#fp-a9-13).
- [x] **FP-L1-N05 (niedrig) Ausgewählter Beleg geht still verloren, wenn vor „Buchung speichern“ nicht „Übernehmen“ gedrückt wird** (`apps/web/src/app/staff/(protected)/clients/[id]/fibu/buchungen/[batchId]/_workbench/document-picker.tsx:46`).
      Wer im Feld 'Beleg zuordnen' einen Beleg wählt und ohne 'Übernehmen' speichert, bucht ohne Beleg. Weder Hinweis noch Sperre erscheinen; nur der Text 'Noch kein Beleg zugeordnet' über dem Feld steht weiter da.
      **Vorschlag:** Beleg direkt bei der Auswahl zuordnen, oder die offene Auswahl an BookingEditor melden und das Speichern mit Hinweis anhalten.
      **Nachweis:** mit eigener Probe des Gegenprüfers wiederholt; [Einzelnachweis](2026-12-21-fibu-anbindung-pruefung-nachweise/einzelnachweise.md#fp-l1-n05).
- [x] **FP-L1-N06 (niedrig) Buchungsmaske verwirft ungespeicherte Eingaben ohne Rückfrage beim Wechsel der Transaktion und bei jeder neuen Stapelversion** (`apps/web/src/app/staff/(protected)/clients/[id]/fibu/buchungen/[batchId]/_workbench/workbench.tsx:200`).
      Ein Klick auf eine andere Transaktion verwirft die angefangene Erfassung ohne Rückfrage. Dasselbe gilt für jede Aktion im Stapel, die dessen Version erhöht, etwa das Löschen einer anderen Buchung.
      **Vorschlag:** Entwürfe in der Werkbank je Arbeitsposition halten, oder bei Änderungen vor dem Wechsel mit confirmDialog fragen.
      **Nachweis:** mit eigener Probe des Gegenprüfers wiederholt; [Einzelnachweis](2026-12-21-fibu-anbindung-pruefung-nachweise/einzelnachweise.md#fp-l1-n06).
- [x] **FP-G2-N04 (niedrig) Fehlermeldungen der fibu-Oberfläche nennen englische Vertragsfelder statt der Feldbeschriftung** (`apps/web/src/app/staff/(protected)/clients/[id]/fibu/_components/use-fibu-action.ts:47`).
      Weist fibu eine Eingabe ab, zeigt die Kanzleioberfläche den technischen englischen Feldnamen vor dem Fehlertext, etwa „reason: …“. Der Fehlertext selbst ist deutsch und verständlich, die Zuordnung zum beschrifteten Feld muss man erraten.
      **Vorschlag:** Eine gemeinsame Tabelle von Vertragsfeld zu Beschriftung führen und in actionErrorText verwenden; unbekannte Felder ohne Namen anzeigen.
      **Nachweis:** vom Gegenprüfer am Code nachvollzogen; [Einzelnachweis](2026-12-21-fibu-anbindung-pruefung-nachweise/einzelnachweise.md#fp-g2-n04).
- [x] **FP-V4-N02 (niedrig) Exportformular der Konsole kann keinen Export über alle Betriebe anfordern** (`apps/web/src/app/staff/(protected)/clients/[id]/fibu/_components/request-forms.tsx:221`).
      Das Exportformular der Konsole verlangt immer genau einen Betrieb und wählt den ersten vor. Hat ein Mandant mehrere Betriebe, muss die Kanzlei GoBD-Export und Prüfdossier je Betrieb einzeln anfordern. Einen bestimmten Prüfungsstand für das Dossier kann sie nicht wählen.
      **Vorschlag:** Fachlich klären, ob ein Export über alle Betriebe gewollt ist. Falls ja, Regel und Formular gemeinsam ergänzen (Auswahl „Alle Betriebe“, nur DATEV je Betrieb). Einen Prüfungsstand für das Dossier wählbar machen.
      **Nachweis:** vom Gegenprüfer am Code nachvollzogen, nur teilweise bestätigt; [Einzelnachweis](2026-12-21-fibu-anbindung-pruefung-nachweise/einzelnachweise.md#fp-v4-n02).

### Portalmasken (taxone-ui)

- [x] **FP-L1-N01 (mittel) Neuschrift nach Storno: Eigener Preis brutto wird als netto übernommen, wenn die Kundenart inzwischen geändert ist** (`packages/taxone-ui/src/document-editor.tsx:429`).
      Ändert sich die Kundenart (Privat/Firma) nach dem Anlegen eines Entwurfs, deutet der Beleg-Editor eigene Preise und freie Positionen beim Öffnen still im anderen Preismodus. Schon ein Speichern ohne jede Änderung macht aus 119,00 € brutto 141,61 €, in der Gegenrichtung aus 119,00 € nur noch 100,00 €. Ein Hinweis zur Umrechnung erscheint nicht.
      **Ursache:** document-editor.tsx:429 nimmt den Modus vom heutigen Kunden. Der Aufbau der Zeilen (Zeile 366 ff. und 388 ff.) übernimmt die Preise im gespeicherten existing.priceMode, ohne customPriceInMode anzuwenden. Umgerechnet wird nur in selectCustomer (Zeile 684 ff.). Auch das Zurückholen eines Browser-Stands (Zeile 579 ff.) rechnet vom heutigen Kundenmodus statt von existing.priceMode aus. Der Kern übernimmt den gesendeten Modus ungeprüft (service.ts, writeDraft).
      **Tritt ein:** Position mit eigenem Preis oder freie Position, und die Kundenart wurde nach Anlage des Entwurfs oder der kopierten Rechnung geändert. Der neue Betrag ist im Editor sichtbar, aber nicht als geändert gekennzeichnet.
      **Vorschlag:** Beim Aufbau von lines, freeLines und beim Zurückholen des Browser-Stands customPriceInMode(preis, zeile, existing.priceMode, priceMode) anwenden und priceHints setzen. Tests für beide Richtungen, eine freie Position und 'Noch einmal so'. Änderung in der taxone-Quelle, danach neu vendoren. In der taxone-Quelle zu beheben.
      **Nachweis:** mit eigener Probe des Gegenprüfers wiederholt; [Einzelnachweis](2026-12-21-fibu-anbindung-pruefung-nachweise/einzelnachweise.md#fp-l1-n01).
- [x] **FP-L1-N04 (mittel) Verbindungsabbruch in den meisten Portalmasken führt auf die Fehlerseite und verwirft alle Eingaben** (`packages/taxone-ui/src/drive-view.tsx:285`).
      Reißt beim Absenden einer der meisten taxone-Masken im Portal die Verbindung ab, erscheint die Fehlerseite des Portals statt einer Meldung. 'Erneut versuchen' baut die Maske leer neu auf, alles Eingegebene ist weg. Meldet dagegen der Dienst einen Fehler, bleiben Eingaben und Meldung stehen.
      **Ursache:** Die Masken rufen await actions.… in einer asynchronen startTransition ohne catch auf. Next 16.4.6 wirft einen gescheiterten fetch der Server Action unverändert weiter (server-action-reducer.js); der Offline-Weg greift nur mit \_\_NEXT_USE_OFFLINE, das next.config nicht einschaltet. React gibt den Fehler an die Fehlergrenze apps/web/src/app/portal/(protected)/error.tsx.
      **Tritt ein:** Verbindung fehlt genau beim Absenden, am Handy naheliegend. Bereits gespeicherte Daten gehen nicht verloren.
      **Vorschlag:** Gemeinsamen Helfer in taxone-ui einführen, der abgewiesene Aufrufe in { ok: false, error } umwandelt, und alle Aufrufe in startTransition darauf umstellen; dazu einen Strukturtest gegen Aufrufe ohne diesen Helfer. Änderung in der taxone-Quelle. In der taxone-Quelle zu beheben.
      **Nachweis:** mit eigener Probe des Gegenprüfers wiederholt; [Einzelnachweis](2026-12-21-fibu-anbindung-pruefung-nachweise/einzelnachweise.md#fp-l1-n04).
      **Nachtrag vom 27. Dezember 2026:** mit NP-28 und NP-29 auch im Belegstapel behoben, [Nachweis](2026-12-27-taxone-uebernahme.md#befunde).
- [x] **FP-L1-N07 (niedrig) Eingangsbeleg zeigt „Von taxone gelesen“ mit leeren Feldern; „Nur speichern“ löscht die gelesenen Werte** (`packages/taxone-ui/src/inbound-detail.tsx:151`).
      Wird ein Beleg geöffnet, bevor der KI-Lesedienst fertig ist, behält das Formular seine leeren Felder. 'Nur speichern' überschreibt danach den inzwischen gelesenen Lieferanten, das Datum und den Betrag mit leeren Werten, und der Beleg wird nicht erneut gelesen.
      **Vorschlag:** updatedAt des Belegs in saveInbound mitgeben und bei Abweichung ablehnen, wie beim Entwurf (baseUpdatedAt). Felder nach dem Lesen neu vorbelegen, solange nichts geändert ist, und in der Einzelansicht zeigen, dass der Beleg noch gelesen wird. In der taxone-Quelle zu beheben.
      **Nachweis:** vom Gegenprüfer am Code nachvollzogen; [Einzelnachweis](2026-12-21-fibu-anbindung-pruefung-nachweise/einzelnachweise.md#fp-l1-n07).

### Betrieb und Wiederherstellung

- [x] **FP-L1-N02 (mittel) Nach gescheitertem pg_restore gilt die leere Datenbank als Erstinstallation: deploy startet leere Bücher, der Zeitplan sichert sie als Erfolg** (`scripts/ops/fibu.sh:2222`).
      Scheitert pg_restore nach dem DROP/CREATE, bleibt eine leere fibu-Datenbank ohne Merker zurück. Das nächste deploy hält sie für den ersten Start, migriert ohne Rückfrage und startet API und Worker mit null Buchungen. Die nächtliche Sicherung legt den leeren Stand als gültige Sicherung ab und setzt den Erfolgsstempel.
      **Ursache:** cmd_fibu_restore löscht vor dem Einspielen und hinterlässt beim Abbruch nur eine Meldung. fibu_backup_before_migration (Zeile 1345 ff.) wertet fehlendes _prisma_migrations immer als Erststart, obwohl Sicherungsstempel, Siegel-Ring und Vorab-Dump das Gegenteil zeigen. Zusätzlich liefert fibu_siegel_lage bei fehlenden Tabellen rc 0; doctor meldet für die leere Datenbank deshalb FIBU_SIEGEL OK.
      **Tritt ein:** pg_restore scheitert nach dem Löschen (Platte voll, Abbruch, Schaden im Datenteil des Dumps), und vor der Wiederholung laufen deploy, update, setup oder der Cron um 01:45. Ein Dump mit beschädigtem Inhaltsverzeichnis wird vorher abgefangen: In einem ersten Lauf brach ein bei 60 % abgeschnittener Dump vor dem DROP ab, die Daten blieben.
      **Vorschlag:** In eine neue Datenbank einspielen und erst nach Erfolg umbenennen. Mindestens: vor dem DROP einen Merker schreiben, den fibu_backup_before_migration, cmd_fibu_backup und doctor als Fehler werten und nur ein gelungener Restore entfernt. Zusätzlich 'erster Start' nur annehmen, wenn kein Sicherungsstempel und kein Dump existiert.
      **Nachweis:** mit eigener Probe des Gegenprüfers wiederholt; [Einzelnachweis](2026-12-21-fibu-anbindung-pruefung-nachweise/einzelnachweise.md#fp-l1-n02).
- [x] **FP-G2-N02 (mittel) `fibu restore` verweigert die Wiederherstellung, wenn die vorhandene Datenbank beschädigt ist oder fehlt** (`scripts/ops/fibu.sh:2210`).
      `fibu restore` sichert vor dem Einspielen den bisherigen Stand und bricht ab, wenn das scheitert. Ist die Datenbank beschädigt oder fehlt sie, verweigert der Befehl deshalb gerade dann die Wiederherstellung, wenn man sie braucht; API und Worker sind da schon gestoppt. Scheitert beim Restore das Neuanlegen der Datenbank, bringt sich der Befehl selbst in diese Lage, und jede Wiederholung wird abgewiesen.
      **Ursache:** In cmd_fibu_restore (scripts/ops/fibu.sh, ab Z. 2180) überspringt nur die Antwort „f“ die Vorsicherung. Der Fehler bei fehlender Datenbank wird durch 2>/dev/null || true zu einer leeren Antwort und gilt damit als vorhandener Bestand. Für eine gescheiterte Vorsicherung gibt es keine Option und keine Anleitung.
      **Tritt ein:** Beschädigte Datenbank bei noch startendem PostgreSQL, oder fehlende Datenbank fibu nach Abbruch zwischen DROP und CREATE.
      **Vorschlag:** Fehlende Datenbank über pg_database erkennen und dann ohne Vorsicherung fortfahren. Für eine beschädigte Datenbank eine ausdrücklich zu bestätigende Option anbieten, die sie umbenennt statt löscht. Die neue Datenbank unter anderem Namen aufbauen und erst danach tauschen. Den Umweg in fibu-betrieb.md Abschnitt 11 beschreiben. cmd_tcms_restore hat dasselbe Muster (gelesen).
      **Nachweis:** mit eigener Probe des Gegenprüfers wiederholt; [Einzelnachweis](2026-12-21-fibu-anbindung-pruefung-nachweise/einzelnachweise.md#fp-g2-n02).
- [x] **FP-L1-N09 (niedrig) Abbruch während der Schlüsselanlage macht jedes weitere fibu-Setup unmöglich, bis von Hand aufgeräumt wird** (`scripts/ops/fibu.sh:1068`).
      Bricht die Ersteinrichtung zwischen privatem Schlüssel und Kennung ab, endet jedes weitere 'fibu setup' mit 'FIBU_ACTOR_KEY_ID fehlt oder ist ungueltig.' und nennt keinen Ausweg. Mit './taxtronik fibu disable' und erneutem setup kommt man ohne Handarbeit wieder heraus.
      **Vorschlag:** Bei fehlender Kennung und fehlenden öffentlichen Schlüsseln das Paar neu erzeugen, oder die Kennung zuerst schreiben. Mindestens den Weg über 'fibu disable' in der Meldung nennen.
      **Nachweis:** mit eigener Probe des Gegenprüfers wiederholt, nur teilweise bestätigt; [Einzelnachweis](2026-12-21-fibu-anbindung-pruefung-nachweise/einzelnachweise.md#fp-l1-n09).
- [x] **FP-L1-N10 (niedrig) Lokale fibu-Dumps wachsen unbegrenzt, solange der Upload der Zeitplan-Sicherung scheitert** (`scripts/ops/fibu.sh:2112`).
      Solange der Upload in den Backup-Bucket scheitert, räumt die Zeitplan-Sicherung lokal nicht auf. Jede Nacht kommt ein Dump dazu, ohne Rücksicht auf FIBU_BACKUP_KEEP. Der erste gelungene Lauf räumt alles wieder auf.
      **Vorschlag:** Nach gelungenem lokalen Dump immer rotieren und den Uploadfehler erst danach als Fehler melden.
      **Nachweis:** mit eigener Probe des Gegenprüfers wiederholt; [Einzelnachweis](2026-12-21-fibu-anbindung-pruefung-nachweise/einzelnachweise.md#fp-l1-n10).
- [x] **FP-G2-N05 (niedrig) Betriebs- und Entwicklungsdokumentation widerspricht dem Code bei Abholung nach Restore und Systemakteur-Guard** (`docs/operations/fibu-betrieb.md:626`).
      Die Betriebsdokumentation führt als offen, ob eine nach einem Restore erneut angebotene Datei als schon übernommen erkannt wird. Der Code erkennt sie an ihrer gespeicherten Bindung und bestätigt nur. Außerdem nennt die Entwicklungsdokumentation für den fibu-Systemakteur die Testdatei von TCMS.
      **Vorschlag:** Abschnitt 12 auf den tatsächlichen Stand bringen und nur den fehlenden Test als offen führen. Dateinamen in fibu-anbindung.md berichtigen.
      **Nachweis:** vom Gegenprüfer am Code nachvollzogen; [Einzelnachweis](2026-12-21-fibu-anbindung-pruefung-nachweise/einzelnachweise.md#fp-g2-n05).

### Client, Laufzeit und Redundanz

- [x] **FP-A5-06 (mittel) Fünf Fehler eines Mandanten sperren fibu in der Web-App 30 Sekunden für alle Kanzleien** (`packages/fibu-client/src/client.ts:239`).
      Antwortet fibu fünfmal hintereinander mit einem Serverfehler, sendet die Web-App 30 Sekunden lang gar keine Anfragen mehr, und zwar für alle Kanzleien. Es genügen fünf fehlerhafte Anfragen eines einzigen Portalbenutzers.
      **Ursache:** Der Schutzschalter in packages/fibu-client/src/client.ts gilt je Web-Prozess statt je Kanzlei und zählt jede Antwort mit 5xx als Ausfall, auch wenn nur die einzelne Eingabe den Fehler auslöst.
      **Tritt ein:** Fünf Serverfehler ohne Erfolg dazwischen, also wenig Verkehr, sowie eine Eingabe, die HTTP 500 auslöst (siehe FP-A8-10, FP-A8-11). Die Probe ruft den Client direkt auf, nicht die Server-Aktion der Web-App.
      **Weitere Stellen:** konsole: packages/fibu-client/src/client.ts:544.
      **Vorschlag:** Nur Verbindungsfehler, Zeitüberschreitungen und 502/503/504 zählen, nicht 500 mit Code INTERN; oder den Zähler je Kanzlei führen. Zusätzlich die Eingaben aus FP-A8-11 als 4xx abweisen.
      **Nachweis:** mit eigener Probe des Gegenprüfers wiederholt; [Einzelnachweis](2026-12-21-fibu-anbindung-pruefung-nachweise/einzelnachweise.md#fp-a5-06).
- [x] **FP-A9-14 (niedrig) Prüferseiten und Buchungsübersicht lösen vermeidbare Dienstaufrufe aus** (`apps/web/src/server/fibu/seite.ts:236`).
      Jede Seite des Prüferzugangs fragt zuerst alle Freigaben des Prüfers ab, und der Dienst schreibt dabei für jeden freigegebenen Mandanten einen Eintrag in dessen Prüfkette. Blättern im Journal eines Mandanten erzeugt so auch Einträge bei den anderen.
      **Vorschlag:** Für die Zugriffsprüfung eine Abfrage zu genau einer Freigabe anbieten, die nur diese Freigabe betrifft. Buchungsübersicht mit Promise.all laden, den Puffer beim Upload weiterreichen.
      **Nachweis:** vom Gegenprüfer am Code nachvollzogen; [Einzelnachweis](2026-12-21-fibu-anbindung-pruefung-nachweise/einzelnachweise.md#fp-a9-14).
- [x] **FP-A9-15 (niedrig) Ausgeschlossene Dokumentklassen und Stammdatenregeln stehen in Web und Worker doppelt** (`apps/worker/src/jobs/fibu-belege.ts:93`).
      Welche Dokumentklassen nicht in die Buchhaltung dürfen, steht an drei Stellen: in der Web-App, im Worker und im Datenbank-Trigger. Heute sind die Listen gleich; wird eine geändert, können sie auseinanderlaufen.
      **Vorschlag:** Liste in ein gemeinsames Paket legen und in Web und Worker verwenden; ein Datenbanktest vergleicht sie mit dem Trigger.
      **Nachweis:** vom Gegenprüfer am Code nachvollzogen, nur teilweise bestätigt; [Einzelnachweis](2026-12-21-fibu-anbindung-pruefung-nachweise/einzelnachweise.md#fp-a9-15).

## Was nachweislich stimmt

- [x] Die Kopien `fibu-contract`, `taxone-core` und `taxone-ui` entsprechen den Prüfsummen in `VENDOR.json`; der Vertrag ist inhaltlich gleich dem des Dienstes.
- [x] Alle elf Endpunkte mit erneuter Anmeldung werden mit genau der verlangten Aktion aufgerufen.
- [x] Nach dem Lesen des Codes: Schreibende Aufrufe werden nicht automatisch wiederholt, Mandant und Kanzlei stammen aus der geprüften Sitzung statt aus der Eingabe, und `fibu.sh` übergibt Geheimnisse nicht über die Prozessliste.

## Prüfläufe

| Prüfung auf `743580e6`                                                         | Ergebnis                                                                                     |
| ------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------- |
| Migrationen auf leerer PostgreSQL 18                                           | alle angewendet                                                                              |
| Unit-Tests `fibu-client`                                                       | 37 bestanden, 10 übersprungen                                                                |
| Web-Tests fibu, taxone und Prüfer                                              | 543 Tests in 43 Dateien bestanden; Exit 1, siehe unten                                       |
| Web-Datenbanktests fibu                                                        | 30 bestanden, je Datei wiederholt                                                            |
| Worker: Unit und Datenbank                                                     | 26 und 40 bestanden                                                                          |
| Typecheck `fibu-client`, `taxone-ui`, Worker                                   | Exit 0                                                                                       |
| `fachkatalog:check`                                                            | 95 Regeln gültig                                                                             |
| Linux-Container mit Node 24.24.0: Betriebsskripte, Red-Team, Pins, Vendor-Test | 37, 8, 4 und 10 bestanden                                                                    |
| Forgejo-CI für `743580e6`                                                      | nur „Unit Tests (ohne DB) (push)“ rot, wegen `quick-request-dialog.test.tsx` ohne fibu-Bezug |

- [x] **Exit 1 der Web-Tests erklärt.** `eingang-route.test.ts` scheitert nur mit dem lokalen Node 24.15, nicht mit dem festgelegten 24.24.0; drei Datenbank-Suiten liefen in diesem Aufruf ohne Datenbank und danach gesondert.
- [ ] **Absturz eines Vitest-Prozesses unter Windows.** Der erste Lauf der Web-Datenbanktests endete nach 25 von 30 Tests, die Wiederholungen waren grün. Dasselbe Bild trat in fibu auf. Die Ursache ist ungeklärt.

## Offen

- [x] FP-L1-N04: seit dem [27. Dezember](2026-12-27-taxone-uebernahme.md) auch im Belegstapel behoben, davor offen ([Nachprüfung, NP-28](2026-12-26-nachpruefung.md#offene-befunde-aus-übernommenem-code)). FP-L1-N01 und FP-L1-N07 sind dort belegt. Die übrigen Befunde sind seit dem [26. Dezember](#nachtrag-vom-26-dezember-2026) abgehakt.
- [ ] Nicht gelaufen: Browserbedienung, E2E, Web-Typecheck, Image-Bau, Restore und Deploy mit den echten Containern. Aussagen zur Oberfläche stammen aus dem Code oder aus Proben der Komponenten in jsdom.
- [ ] `packages/taxone-ui` wurde nicht vollständig gelesen; offen sind vor allem Assistent, Einrichtung, Startseite, Gestaltung, Katalog, Hilfe und die Listen für Belege und Kunden.
- [ ] Die Migration `20261218150100` (Schutz der Prüferkonten) weicht im Text von der kanonischen SQL-Datei ab. Ob sich das Verhalten unterscheidet, ist nicht geprüft.

## Nachweise

Einzelnachweise je Befund: [einzelnachweise.md](2026-12-21-fibu-anbindung-pruefung-nachweise/einzelnachweise.md). Die Proben liegen im Nachweisordner des fibu-Berichts.
