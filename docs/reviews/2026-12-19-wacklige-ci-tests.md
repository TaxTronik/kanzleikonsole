# Wacklige CI-Tests der Konsole, am 19. Dezember 2026

Prüfcheckliste zum Auftrag der Koordination vom 19.12.2026. Am 18.12.2026 waren in der
Forgejo-CI wiederholt dieselben Tests rot, ohne Bezug zur jeweiligen Änderung. Rey hat
entschieden: „Reparieren.“ Behoben wird an der Ursache, nicht durch längere Zeitlimits. Wo eine
Frist bleibt oder wächst, steht die Begründung beim Fall.

- **Ausgangsstand:** Konsole `main` `34be6a73`, Branch `claude/elated-nash-cd1211`.
- **Gelesen:** `AGENTS.md`; die Berichte, die diese Tests bisher als Ausreißer unter Last bewertet
  hatten (unten verlinkt); die CI-Logs der genannten Läufe über die öffentliche API; der Trace aus
  dem Artefakt `playwright-report-paranoid` von Lauf 2244 (ohne Anmeldung abrufbar).
- **Regeln:** Nur Tests ändern sich, das Produktverhalten bleibt gleich. Die geänderten Tests sind
  Nachweise von REMINDER-TICKET-001, TCMS-DIENST-001 und DOC-VERSION-IMMUTABILITY-001; das geprüfte
  Verhalten ist dasselbe. `bulk-download-stream.test.ts` liegt unter einem Fachpfad; dafür steht
  die Ausnahme `FK-EXC-20261219-731` in [AENDERUNGEN.md](../fachkatalog/AENDERUNGEN.md). Kein
  `approved`, kein `reviewer`, kein `reviewed_at`, kein `reviewed_content_hash`.
- **Daten:** nur Seed- und synthetische Werte (Mustermann-Seed, `Synthetic ticket`).
- **Werkzeuge der Reproduktion:** [Nachweise](2026-12-19-wacklige-ci-tests-nachweise/README.md).

## Übernommen aus früheren Berichten

- [x] **`06-actions.spec.ts:548` als Ausreißer unter Last bewertet**
      ([Abschluss F8, Lauf 2244](2026-12-17-fibu-abschluss.md),
      [Übernahme, Lauf 2134](2026-12-17-fibu-uebernahme-konsole.md),
      [Prüferkonten, Läufe 1747/1753](2026-12-18-pruefer-konten-recht.md)). Die Bewertung war
      falsch: Der Test bricht seine eigene Server-Aktion ab (Fall 1).
- [x] **`07-compliance.spec.ts:1640` mit festem Wartewert von 2 s**
      ([Prüferkonten, Lauf 1753](2026-12-18-pruefer-konten-recht.md)). Behoben (Fall 3). Der
      dort als lokal nicht nachstellbar bezeichnete Weg über MailHog auf Port 1025 lief hier in
      einem eigenen Netz-Namensraum.
- [x] **`formular.test.tsx`, Doppelklick-Sperre, „passt zur bekannten Runner-Last“**
      ([Renovate-Bewertung](2026-12-09-renovate-dashboard-bewertung.md),
      [Renovate-Umsetzung](2026-12-09-renovate-updates-umsetzung.md)). Ursache gefunden und
      behoben (Fall 2).
- [x] **`reminder-tickets.test.ts`, „Befund: Sperr-Zeitlimit unter Last“**
      ([E13, Lauf 2310](2026-12-18-e13-zeitstempel-konsole.md)). Behoben (Fall 4).
- [x] **Gleiches Muster früher schon einmal:** Die Zeiterfassung in `06-actions.spec.ts` wartet
      seit der [Nachprüfung vom 21.11.](2026-11-21-nachpruefung-imagepflege-und-codeabbau.md) auf
      den ausgelösten POST. Der Fall von damals blieb unverändert und lief hier mit 06-actions
      vollständig grün.

## Fall 1: E2E „Add a phone note on client detail“ (`06-actions.spec.ts`)

Rot in den Läufen 2244, 2268, 2294 und 2300, jeweils mit „Telefonnotiz … muss nach dem Anlegen
sichtbar sein“ in Zeile 602. Grün in den übrigen Läufen, die der Auftrag nennt.

- [x] **Ursache:** Der Knopf heißt während der Übermittlung „Speichert…“
      (`quick-phone-note.tsx`, `isPending`). `toBeHidden()` auf „Notiz anlegen“ war deshalb schon
      beim Start der Aktion erfüllt, und der Test lud sofort neu. Der Trace von Lauf 2244 zeigt
      das: Der POST der Server-Aktion startete um 07:23:00.423 und endete nach 156 ms mit
      `net::ERR_ABORTED`; das Neuladen begann um 07:23:00.493. Danach zeigte die Seite „Keine
      Telefonzettel.“
- [x] **Gespeichert?** Nein. Im nachgestellten Fall stand nach dem roten Lauf keine Notiz in der
      Datenbank (`count = 0`).
- [x] **Liste begrenzt oder sortiert?** `loadPhoneNotesBlockTx` liefert 20 Notizen, offene zuerst,
      neueste zuerst; eine neue Notiz steht immer oben. Umgekehrt konnte eine ältere Notiz den Test
      fälschlich grün machen: Der Teilstring „E2E Test Anruf“ traf im Prüfstack die Notiz eines
      früheren Laufs, obwohl alle drei Aktionen dieses Laufs abgebrochen waren. In der CI ist die
      Datenbank frisch, dort fiel das nicht auf.
- [x] **Progressives Laden:** Die Mandantenakte streamt jeden Block mit einem Skelett
      (`CockpitBlockSkeleton`, `aria-busy="true"`), das dieselbe Überschrift „Telefonzettel“
      trägt. Der Anker „Überschrift sichtbar“ traf damit auch das Skelett, und der nächste
      „Neu“-Knopf dahinter hätte zu einem anderen Block gehört. Nach dem Neuladen wartete der Test
      bis zu 10 s auf den Text, was das Nachladen abdeckte.
- [x] **Änderung:** Der Test wartet vor dem Klick auf „Neu“ auf `expectPageReady` (kein
      Platzhalter mehr). Den Klick auf „Notiz anlegen“ umschließt `expectServerActionResponse`.
      Danach prüft er das geschlossene Formular (Eingabefeld weg, „Neu“ wieder da), lädt mit
      `reloadReady` neu und sucht den eindeutigen Betreff `E2E Test Anruf <8 Zeichen>` exakt. Neue
      Fristen kommen nicht hinzu; die 10 s nach dem Schließen fallen auf die Vorgabe von
      `expect` (10 s).
- [x] **Nachweis** (Prüfstack `flaky-e2e`, Produktions-Build dieses Stands, Server-Aktionen
      über den Proxy um 2 s verzögert, Testnotizen vorher gelöscht):
  - alte Fassung: rot mit derselben Meldung in Zeile 602; Proxy-Log „vom Browser abgebrochen,
    nicht weitergereicht“; 0 Notizen.
  - neue Fassung: 5 Wiederholungen, 10 von 10 bestanden, 5 Notizen gespeichert, kein Abbruch.
  - neue Fassung ohne Verzögerung: `06-actions.spec.ts` vollständig 16 von 16.
  - neue Fassung unter CPU-Last (32 Rechenschleifen im Runner, Load bis 37 bei 32 CPUs):
    10 Wiederholungen, 20 von 20, 10 Notizen.
- [x] **Weitere Einstiegspunkte:** `07-compliance.spec.ts` 8.4 (Rate-Limit) navigierte nach jeder
      Anfrage nach 200 ms weg, die Antwort kommt aber erst nach dem Antwortfenster von 250–500 ms
      (`antiTimingDelay`). Mit 1 s Verzögerung vor dem Server war die alte Fassung rot („6.
      Magic-Link-Anfrage muss … blockiert werden“), weil die abgebrochenen Anfragen den Server nie
      erreichten. In der CI ist das nicht beobachtet. Neu: `openPortalLogin` und
      `expectServerActionResponse` je Anfrage wie in `04-rate-limit.spec.ts`; mit Verzögerung 3 von
      3 grün.

## Fall 2: Unit „blockiert den Doppelklick …“ (`formular.test.tsx`)

Rot in den Läufen 2234 und 2268 mit `expected 'läuft' to be 'false'` in Zeile 132. In beiden
Logs steht für genau diesen Test die React-Warnung „A component suspended inside an `act` scope,
but the `act` call was not awaited“.

- [x] **Ursache:** Der Test sendet im Layout-Effekt erneut ab, und zwar mit `fireEvent.submit`.
      Testing Library hüllt das in ein eigenes synchrones `act()`. Der Layout-Effekt läuft während
      das äußere `await act(…)` seine Warteschlange abarbeitet. Das innere `act()` gilt dann als
      oberste Ebene: Es leert die Warteschlange, warnt, weil die zweite Aktion noch läuft, und
      setzt die Warteschlange zurück. Das äußere `act()` endet damit vor dem Rendern des zweiten
      Ergebnisses. React rendert es danach über den echten Scheduler in Zeitscheiben von 5 ms.
      Dauert das Rendern länger, wie unter Runner-Last, steht nach `act` noch „läuft“.
- [x] **Änderung:** Das erneute Absenden im Layout-Effekt nutzt `form.requestSubmit()` (ohne
      eigenes `act`). Die Prüfungen bleiben dieselben: Rückruf genau einmal, zweite Aktion
      angenommen, danach „false“. TCMS-DIENST-001 beschreibt weiter „Doppelklick, Abbruch und
      erneutes Absenden nach der Rückmeldung“.
- [x] **Nachweis** (Windows, Vitest 4.1.12, [Reproduktion](2026-12-19-wacklige-ci-tests-nachweise/formular-act-reproduktion.test.tsx.txt),
      je 100 Läufe; eine Komponente rechnet beim Rendern `REPRO_LAST_MS`):

  | Renderlast | alte Fassung (`fireEvent`) | neue Fassung (`requestSubmit`) |
  | ---------- | -------------------------- | ------------------------------ |
  | 0 ms       | 100 × „false“              | 100 × „false“                  |
  | 10 ms      | 100 × „läuft“              | 100 × „false“                  |
  | 30 ms      | 100 × „läuft“              | 100 × „false“                  |

  Die Warnung erscheint nur in der alten Fassung. Die geänderte Datei bestand 20 von 20 Läufen.

- [x] **Weitere Einstiegspunkte:** Gesucht wurden Testdateien mit `fireEvent` oder `userEvent`
      neben `useEffect` oder `useLayoutEffect`. `use-fibu-action.test.tsx` ruft `fireEvent`
      innerhalb des `act`-Rückrufs auf, also nicht auf oberster Ebene, und
      `modal-a11y.test.tsx` sendet im Effekt nicht ab. Beide sind nicht betroffen.

## Fall 3: E2E Magic-Link-Mail (`07-compliance.spec.ts` 8.1 und 8.2)

Rot in Lauf 2291 (8.2, Zeile 1640: „Magic-Link-Mail muss einen Token-Parameter enthalten“).

- [x] **Ursache:** Der Portal-Login wartet den Versand absichtlich nicht ab (gleiche
      Antwortzeit für alle Adressen, `requestMagicLink` ohne `awaitDelivery`). Die Erfolgsmeldung
      kommt also vor der Mail. 8.1 und 8.2 fragten MailHog genau einmal ab, nach festen 2 s.
- [x] **Änderung:** `expectMailhogMessage` fragt MailHog per `expect.poll`, bis die erwartete Mail
      da ist. Die Prüfungen sind dieselben wie vorher (Empfänger in 8.1, `token=` in 8.2). Die Frist
      von 15 s begrenzt nur den Fehlerfall und passt mit Seitenaufbau und Erfolgsmeldung in das
      Testlimit von 30 s. Vorher galten faktisch 2 s mit einer einzigen Abfrage.
- [x] **Nachweis** (Prüfstack, SMTP-Verbindung über den Proxy um 3 s verzögert, 2 Wiederholungen):
      alte Fassung 4 von 4 Fällen von 8.1/8.2 rot mit den Meldungen aus der CI, neue 8 von 8 grün.
      Ohne Verzögerung lief `07-compliance.spec.ts` vollständig mit 55 von 55. Unter CPU-Last wie
      in Fall 1 bestand „Magic Link Security“ in 5 Wiederholungen 20 von 20.
- [x] **Weitere Einstiegspunkte:** `29-instanzname.spec.ts` liest die Mail erst nach
      `loginAsMandant`, das bereits pollt. `helpers/portal-auth.ts` pollt ebenfalls. Die übrigen
      `waitForTimeout` in `07-compliance.spec.ts` stehen vor Prüfungen, die selbst warten, oder
      sind Beobachtungsfenster für Negativprüfungen. Sie machen den Lauf langsamer, sind aber kein
      einzelner Stichprobenzeitpunkt wie hier und bleiben unverändert (offen unten).

## Fall 4: DB „serializes 16 simultaneous writers …“ (`reminder-tickets.test.ts`)

Rot in Lauf 2310: `55P03 canceling statement due to lock timeout` nach 5107 ms; danach im
Folgetest `lastNumber` 4 statt 3. Grün brauchte der Test in den Läufen 2297 und 2307 539 bzw.
567 ms.

- [x] **Ursache, Teil 1:** Alle 16 Schreiber eines Mandanten warten nacheinander auf dieselbe
      Zählerzeile (`client_reminder_counter`, Trigger `allocate_reminder_ticket_number`). Gehalten
      wird die Sperre bis zum Commit. Der letzte Schreiber wartet also so lange wie alle
      Vorgänger zusammen. Die App-Rolle hat ein Sperrbudget von 5 s je Anfrage
      (`lock_timeout`, F-06, Migration `20261007140000_app_role_lock_timeout`). Unter Last oder bei
      einem kurzen Stillstand des Runners reicht das nicht. In Lauf 2310 hatten nach über 5 s erst
      zwei Schreiber committet.
- [x] **Ursache, Teil 2 (Folgefehler):** `Promise.all` verwirft beim ersten Fehler, die übrigen 15
      Transaktionen laufen weiter. Sie committen während des Folgetests und ändern dessen Zähler.
- [x] **Kein Zyklus im Client:** `serializeTxQueryable` (`prisma-adapter.ts`) reiht nur die
      Abfragen innerhalb einer Transaktion. Transaktionen warten nicht aufeinander im Client.
- [x] **Änderung:** Der Test nutzt `Promise.allSettled` und meldet alle Fehler über `dbFehler`,
      wie der Nachbartest „allows simultaneous reciprocal references …“. Erwartet werden 16
      lückenlose Nummern ab dem Zählerstand vor dem Test, statt fest 2 bis 17. Nur die 16 Schreiber
      dieses Tests setzen `lock_timeout` lokal auf 15 s (`set_config(…, true)`).
- [x] **Warum hier ein größeres Budget richtig ist:** Geprüft wird die Serialisierung, also keine
      doppelten und keine fehlenden Nummern. Das 5‑s-Budget der App-Rolle gilt für eine einzelne
      Anfrage im Betrieb und bleibt unverändert; `app-session-limits.test.ts` („lock_timeout der
      App-Rolle (F-06)“) prüft es. 16 absichtlich gleichzeitige Schreiber auf eine Zeile sind
      kein Betriebsfall dieses Budgets. 15 s liegen unter dem Transaktionslimit von `context`
      (20 s) und dem Testlimit (30 s). So endet ein echter Stau weiterhin mit einem klaren 55P03.
      `gwg-destruction.test.ts` und `gwg-professional-lock.test.ts` setzen ebenfalls ein eigenes
      `SET LOCAL lock_timeout`.
- [x] **Nachweis** (Windows, eigener Container `postgres:18` mit dem Digest aus `ci.yml`, alle 304
      Migrationen, [Reproduktion](2026-12-19-wacklige-ci-tests-nachweise/zaehler-stillstand-reproduktion.test.ts.txt).
      Eine Fremdsitzung hält die Zählerzeile so lange wie ein eingefrorener Vorgänger):

  | Halten | Logik             | Ergebnis                     | Zähler beim Testende → später | Nachzügler |
  | ------ | ----------------- | ---------------------------- | ----------------------------- | ---------- |
  | 0 s    | alt               | 16 ok                        | 17 → 17                       | 0          |
  | 6 s    | alt               | 55P03 nach 5027 ms           | 1 → 16                        | 15         |
  | 6 s    | neu               | 16 ok nach 6491 ms           | 32 → 32                       | 0          |
  | 16 s   | neu (über Budget) | 15 ok, 1 × 55P03 nach 17,4 s | 16 → 16                       | 0          |

  Der Fall mit 6 s zeigt beide CI-Symptome der alten Logik. Die geänderte Datei bestand 30 von 30
  Läufen. Eine reine CPU-Drosselung des Containers (0,1 und 0,03 CPU) reproduzierte den Fehler
  nicht; alte und neue Fassung blieben grün.

- [x] **Weitere Einstiegspunkte:** `Promise.all` über viele Schreiber gibt es sonst nicht.
      `rls-cross-tenant.test.ts` Test 19 liest nur. In derselben Datei wartet „makes a waiting
      writer observe …“ nach der Freigabe beide Transaktionen ab.

## Fall 5 (optional): Unit „Client-Disconnect (req.signal)“ (`bulk-download-stream.test.ts`)

In der CI grün. Unter Windows scheiterte der Test hier in 5 von 6 Läufen der Datei (während
parallel ein Typecheck lief), einzeln meist grün. Die Ursache ist eindeutig, deshalb ist der Fall
behoben.

- [x] **Ursache:** `call()` legte die `NextRequest` nur im Aufruf an; danach hielt sie niemand
      mehr. Unter Node 24 hält undici den Controller hinter `req.signal` nur schwach. Nach einer
      Speicherbereinigung folgt das Signal dem Elternsignal nicht mehr, und `abort()` kommt nie am
      ZIP-Stream an. Belegt mit [request-signal-gc.mjs](2026-12-19-wacklige-ci-tests-nachweise/request-signal-gc.mjs.txt)
      (Node 24.15.0): ohne Referenz `fired: false`, mit Referenz `fired: true`.
- [x] **Änderung:** Der Test hält seine Anfrage bis nach dem Abbruch und prüft zusätzlich
      `req.signal.aborted`. Route, ZIP-Stream und Slot bleiben unverändert (FK-EXC-20261219-731).
- [x] **Nachweis:** Mit erzwungener GC vor dem Abbruch (`NODE_OPTIONS=--expose-gc`, Kopie des
      Tests) scheiterte die alte Fassung 5 von 5, die neue bestand 10 von 10. Die Datei bestand
      danach 20 von 20 Läufen.
- [ ] **Produktionspfad, nur gelesen:** Im Server bricht Next beim Schließen der Antwort den Body
      selbst ab (`next/dist/server/pipe-readable.js`, `pipeToNodeResponse` →
      `readable.pipeTo(writer, { signal })`). Der Slot wird dann über den Cancel-Pfad frei, den
      „Abbruch durch den Konsumenten (Body-Cancel)“ prüft. Ob `req.signal` im laufenden Server
      ebenso verloren gehen kann, ist nicht getestet.

## Prüfläufe

- [x] Vitest der geänderten Unit- und DB-Dateien unter Windows (oben je Fall). Typecheck
      `apps/e2e`, `packages/db` und `apps/web` (8 GB Heap) ohne Fehler. ESLint und Prettier der
      geänderten Dateien ohne Befund.
- [x] `pnpm fachkatalog:check`: gültig, 95 Regeln.
      `FACHKATALOG_PR_BASE=34be6a73 pnpm fachkatalog:diff`: „1 Fachpfad-Änderungen konkret
      zugeordnet“. Die PR-Basis ist zugleich die Branch-Basis.
- [x] Linux-Container: Ergebnisse im Abschnitt [Linux-Lauf](#linux-lauf).
- [x] CI des Pull-Requests: [erste CI](#nachtrag-19-dezember-2026-erste-ci-von-44) und
      [zweite CI](#nachtrag-19-dezember-2026-zweite-ci-von-44-und-zeitlimit-der-image-jobs) in
      den Nachträgen.

## Linux-Lauf

Container `node:24.24.0-bookworm` (Runner des Prüfstacks), LF-Export des Baums `2daec0b1`. Das
ist dieser Commit ohne den Text dieses Abschnitts. Abhängigkeiten frisch mit
`bash scripts/ci/setup.sh install prisma` in einen leeren Baum installiert („node_modules
leer“, kein Schalter gegen Installations-Skripte), Abhängigkeiten unverändert.

- [x] `pnpm format:check`: „All matched files use Prettier code style!“
- [x] `pnpm lint`: Exit 0. Der Guard meldet „267 Tests in 40 Specs, zusätzlich 36
      UI-Prüfungen in 4 Profilen“. ESLint hat 2 Warnungen in nicht berührten Dateien
      (`fibu-abholung-db.test.ts`, `packages/tax/src/materialize.ts`). Die Browser des
      Prüfstacks lagen dafür außerhalb des Baums; unter `/work/.cache` hätten sie Prettier und
      ESLint mit fremden Dateien gefüllt.
- [x] `pnpm fachkatalog:check` (95 Regeln) und `pnpm docs:check` („Dokumentationslinks
      gültig.“).
- [x] Vitest `formular.test.tsx` und `bulk-download-stream.test.ts`: 14 von 14.
      `reminder-tickets.test.ts` und `app-session-limits.test.ts` gegen PostgreSQL 18 Alpine
      des Prüfstacks: 27 von 27.
- [x] E2E im selben Prüfstack: Fälle 1 und 3 oben; `06-actions.spec.ts` 16 von 16,
      `07-compliance.spec.ts` 55 von 55. Die übrigen Specs liefen lokal nicht (fibu, ELSTER-Stub
      und Identity-Fixture fehlen im Prüfstack); sie laufen in der CI.

## Offen

- [ ] **CI des Pull-Requests:** Erst mehrere Läufe zeigen, ob die vier Stellen dort stabil sind.
      Die Koordination meldet die Läufe.
- [ ] **Feste Wartezeiten in `07-compliance.spec.ts`:** Weitere `waitForTimeout` (1–3 s) vor
      Prüfungen, die selbst warten. Sie verlängern den Lauf, sind aber keine Ursache dieser
      Fehler. Nicht Teil des Auftrags.
- [ ] **Runner und Ports** ([Runner-Topologie in F8 und E13](2026-12-18-e13-zeitstempel-konsole.md)):
      Überlappende Läufe teilen feste Host-Ports, die Runner teilen CPU. Das bleibt eine Frage des
      Betriebs (Rey).
- [ ] **`req.signal` im laufenden Server:** siehe Fall 5. Nur durch Lesen des Next-Codes bewertet.

## Nachtrag 19. Dezember 2026: erste CI von #44

Läufe auf `a77ed8b7` ([kanzleikonsole#44](https://git.hirschmann-koxha.de/TaxTronik/kanzleikonsole/pulls/44)),
gestartet gegen 06:08 Uhr; vorher lief in keinem der beiden Repositories ein Lauf.

- **Build Images 2332 (1790):** grün (web, worker).
- **Security 2334 (1792):** grün (Secret-Scan, Abhängigkeitsprüfung, Produktionsimages und
  ClamAV-Engine).
- **CI 2333 (1791):** 14 von 15 Jobs grün.
  - E2E Paranoid: 267 von 267. Die Telefonnotiz (`06-actions.spec.ts:553`) bestand in 5,1 s.
    8.1 und 8.2 brauchten 987 und 954 ms statt fester 2 s Wartezeit, 8.4 4,2 s.
  - Migrations, RLS, Drift: 1060 von 1060, `reminder-tickets.test.ts` in 2864 ms.
  - Unit: `formular.test.tsx` und `bulk-download-stream.test.ts` grün.
  - Rot war „Unit Tests (ohne DB)“, und zwar durch den Guard `db-fehlerabgleich.test.ts`
    (kk-tcms-qual) mit `reminder-tickets.test.ts:106 [fehler-text] String(result.reason)`. Das
    ist ein Fehler dieses Pull-Requests: DB-Suiten dürfen Ablehnungen nicht über den Fehlertext
    prüfen. Lokal hatte ich nur die geänderten Dateien laufen lassen, nicht die Web-Suite mit dem
    Guard.
- [x] **Korrektur:** Für Fehler ohne Datenbankangaben steht jetzt `'Fehler der Anwendung'` wie im
      Nachbartest. Nachweis im Linux-Container (Baum `8fc2ae66`): `turbo run test` wie im Job,
      17 von 17 Tasks, Web 802 Dateien mit 7765 Tests, darunter der Guard.
      `reminder-tickets.test.ts` 20 von 20, `format:check` ohne Befund, `pnpm lint` Exit 0.
- [x] **CI des Korrektur-Commits:** siehe [nächsten Nachtrag](#nachtrag-19-dezember-2026-zweite-ci-von-44-und-zeitlimit-der-image-jobs).

## Nachtrag 19. Dezember 2026: zweite CI von #44 und Zeitlimit der Image-Jobs

Läufe auf `4e96c130`, gestartet gegen 06:43 Uhr. Vorher lief in keinem der beiden
Repositories ein Lauf. #44 ist danach per Fast-Forward auf `main` `4e96c130` (Koordination).

- **CI 2336 (1794):** 15 von 15 grün, darunter „Unit Tests (ohne DB)“ mit dem Guard, E2E Paranoid
  und „Migrations, RLS, Drift“.
- **Security 2337 (1795):** grün.
- **Build Images 2335 (1793):** worker grün; web rot nach 20,0 Minuten gegen
  `docker-in-docker` mit `context deadline exceeded`. Die Installation im Image dauerte
  7 min 23 s, der Abbruch kam in „Running TypeScript“. Das ist kein Fehler dieses Pull-Requests: Auf `a77ed8b7` war web
  grün (2332).

**Zeitlimit der Image-Jobs (eigener Pull-Request, Auftrag der Koordination):** Die Jobs `web` und
`worker` in `build-images.yml` hatten 20 Minuten.

- [x] **Befund:** Grün lagen beide zuletzt knapp darunter (web 16 bis 19,8 Minuten, Lauf 2320 mit
      19,8). Rot waren 2309 (web und worker), 2323, 2326 und 2335 (je web), jeweils nach 20,0
      Minuten mit `context deadline exceeded`, während der Build noch lief: `pnpm install` im Image
      brauchte 9 min 6 s (2323), 11 min 48 s (2326) und 7 min 23 s (2335), danach stand der Build in
      „Running TypeScript“.
- [x] **Änderung:** beide Jobs 35 Minuten wie der DB-Job (`4c42aa09`), mit Kommentar und Läufen. Ein
      hängender Build scheitert weiterhin, nach 35 statt 20 Minuten.
- [x] **Festgeschriebene Werte:** `check-release-gates.mjs` liest nur `ci.yml`, sein Test nutzt
      dort `timeout-minutes: 45` als Anker. Kein Skript und kein Guard liest `build-images.yml`
      auf Zeitlimits; `next-build-typecheck.test.ts` prüft dort nur den Typecheck-Schalter.
- [x] **Nebenbefund, Release-Gate-Test seit dem 17.12. rot:** `check-release-gates.test.mjs`
      fügt für seinen Negativfall `needs: quality` vor `    timeout-minutes: 45` ein. Diesen Wert
      hat seit `2264b761` (E2E-Job 60 Minuten) kein Job mehr, die Ersetzung lief ins Leere, und
      der Test scheiterte mit „Missing expected exception“. Er läuft nur in `release.yml`; die
      nächste Freigabe wäre an diesem Schritt gescheitert. Der Anker zeigt jetzt auf den einzigen
      Job mit 60 Minuten; die Datei ist ein Fachpfad, dafür steht FK-EXC-20261219-742. Im
      Linux-Container: `check-release-gates.mjs` („Release-Gate-Struktur
      verifiziert.“), der Test („Release-gate structure tests passed.“),
      `smoke-preflight.test.mjs` (2 von 2) und `verify-release-config.test.mjs` (5 von 5).
- [x] **Fachkatalog:** `build-images.yml` steht weder in `pfade.json` noch in einer Regel. Die
      Regeln nennen `ci.yml`, `release.yml` und `security.yml`, deshalb brauchte der DB-Job die
      Ausnahme FK-EXC-20261218-401. Das Diff-Gate meldet hier „keine Fachpfad-Änderungen“, eine
      FK-EXC entfällt.
- [ ] **Ursache der Dauer:** Der Build installiert die Abhängigkeiten im Image ohne Cache, unter
      gleichzeitiger Last 7 bis 13 Minuten. Ein Cache für den Image-Build oder weniger parallele
      Jobs je Runner wären die Ursachenbehebung; das ist eine Frage des Betriebs (Rey). Offen.

## Nachtrag 19. Dezember 2026: Hook-Limit der DB-Suiten außerhalb von packages/db

Auftrag der Koordination nach der Push-CI auf `main` `4e96c130` (Nummer 1797): Rot war
„Migrations, RLS, Drift“ im Schritt der Worker-DB-Suiten. Der `beforeAll`-Hook von
`apps/worker/src/jobs/__tests__/invoice-overdue-check-db.test.ts` riss die Vitest-Vorgabe von
10 s („Hook timed out in 10000ms“, beide Tests übersprungen); die Suiten von `packages/db` waren
grün (1060 von 1060).

- [x] **Ursache:** Der Hook legt zwei Mandanten mit Personal, aktiver Mandantenakte (GwG-Kette in
      einer Transaktion) und sechs Rechnungen an, rund 30 Abfragen nacheinander. Der Import ist
      es nicht: `vi.importActual('@taxtronik/db')` liefert das schon geladene Modul in 3 ms; die
      62,8 s „import“ im Log sind die Summe über alle 34 Dateien. Gemessen (Windows, eigener
      Container `postgres:18`, Zeitmarken in einer Kopie des Tests): Verbindung der App-Rolle
      rund 140 ms, ganzer Hook rund 430 ms. In grünen CI-Läufen braucht die Datei 1,7 bis 4,5 s
      (2297, 2307, 2313, 2333), im roten Lauf mindestens 10 s, während die Nachbardateien normal
      schnell waren (2,0 bis 2,7 s wie grün). Eine Sperre kann der Hook nicht abgewartet haben: In
      seinem Schritt laufen die Dateien nacheinander (`fileParallelism: false`), andere Sitzungen
      gab es nicht. Wahrscheinlich war es eine kurze Lastspitze auf dem Runner-Host; belegt ist
      nur, dass zur selben Zeit `build-images` web (1796) in „Running TypeScript“ stand (06:36:25 bis
      zum Abbruch um 06:39:40).
- [x] **Weitere Einstiegspunkte:** DB-Suiten haben `apps/web`, `apps/worker`,
      `packages/evidence` und `packages/mail` (`scripts/ci/db-suites.mjs`); alle vier setzten nur
      `testTimeout: 20_000`, ein eigenes Hook-Limit hatte nur `packages/db` (60 s, `b182ba03`). Der
      isolierte Mandats-Schritt startet `service-db.test.ts` mit der Basiskonfiguration von
      `apps/web`, nicht mit `vitest.db.config.ts`.
- [x] **Änderung:** `hookTimeout: 60_000` in den Basiskonfigurationen der vier Pakete. Die
      DB-Konfigurationen erben den Wert per `mergeConfig`, ebenso der isolierte Schritt. Ein Weg an
      der Ursache, der schneller wäre, fehlt: Weniger Abfragen im Hook machten ihn kürzer, aber
      nicht unabhängig von der Last. Ein hängender Hook scheitert weiterhin, nach 60 statt 10 s.
- [x] **Nachweis:** PostgreSQL für 16 s angehalten (`docker pause`), während die Suite startet
      (Nachbildung eines Stillstands). Mit der alten Worker-Konfiguration „Hook timed out in
      10000ms“ und „2 skipped“ wie in der CI, mit der neuen grün nach 13 s Wartezeit. Gegenprobe
      `apps/web` mit einem Hook von 12 s: alt Abbruch nach 10 s, neu grün. Unit-Suiten
      `packages/evidence` 21 von 21 und `packages/mail` 23 von 23 Dateien.

## Nachtrag 19. Dezember 2026: CI von #45 und weitere Job-Limits

Läufe auf `742a6430` (#45, Zeitlimit der Image-Jobs und Release-Gate-Test), gestartet gegen 07:55
Uhr, nachdem in beiden Repositories nichts mehr lief.

- **Build Images 2341 (1799):** grün; web brauchte 23,8 Minuten und wäre am alten Limit von 20
  Minuten gescheitert.
- **Security 2343 (1801):** grün.
- **CI 2342 (1800):** 14 von 15 grün. Rot war „Unit Tests (ohne DB)“ nach 15,2 Minuten mit
  `context deadline exceeded`. Das ist kein Testfehler; der Job lief mitten in der Web-Suite in sein
  Limit von 15 Minuten.
- [x] **Befund:** Der Unit-Job brauchte bis Lauf 1785 7 bis 10 Minuten, in 2336 und 2339 14,9 und
      13,2 Minuten. Die Web-Suite hat dieselben 802 Dateien; ihre Phasen Transform, Import, Setup
      und Umgebung, die nur von der CPU abhängen, brauchten in 2336 und 2339 das 1,6-Fache von 1785.
      Beide Runner-IDs kommen in schnellen und langsamen Läufen vor. Der Upgrade-Pfad lag grün schon
      bei 18,9 bis 20,0 Minuten (2336, 2339, 2342) und hat ebenfalls 20 Minuten.
- [x] **Änderung:** Unit Tests 25 statt 15 Minuten, Upgrade-Pfad 35 statt 20 Minuten (wie der
      DB-Job), mit Kommentar und Läufen in `ci.yml`; Ausnahme FK-EXC-20261219-753 wie
      FK-EXC-20261218-401.
- [ ] **Knapp, nicht geändert:** Typecheck brauchte in 2342 12,6 von 15 Minuten; der DB-Job 27,4 von 35. Beobachten.
- [ ] **Ursache der Dauer:** Runner-Kapazität und gleichzeitige Jobs je Host bleiben eine Frage
      des Betriebs (Rey), wie oben.
      Nachtrag 27.12.2026: Läufe der Konsole warten jetzt aufeinander, siehe
      [Portkonflikt bei gleichzeitigen CI-Läufen](2026-12-27-ci-portkonflikt.md).

**Nachtrag vom 22. Dezember 2026:** Was von den offenen Punkten dieses Berichts inzwischen erledigt
ist, steht im [Abgleich früherer Berichte](2026-12-21-vollpruefung-nachweise/fruehere-berichte.md).

## Nachtrag 30. Dezember 2026: Redis-Test des Portals

`angriff-portal-redis.test.ts` brach `e2e-paranoid` zweimal vor dem ersten Browsertest ab: „Reached the max retries per
request limit“ statt `WRONGPASS`. Ein dritter Lauf ohne Änderung war grün.

- [x] **Ursache:** Redis lehnt die Anmeldung ab, danach trennt `ioredis` die Verbindung. Ein Befehl zwischen beidem scheitert
      mit der Meldung des Clients statt der des Servers. Das traf 15 von 1.600 `PING` zu beliebigen Zeitpunkten.
- [x] **Änderung:** Der Test wertet die Antwort auf die Anmeldung selbst aus, keinen Befehl danach. Wiederholt wird nichts.
      **Nachweis:** 2.000 Anmeldungen, jede mit `WRONGPASS`; der Test 50-mal nacheinander grün, ebenso 50-mal auf vier Kernen
      neben 16 Rechenschleifen.
- [x] **Weitere Stellen:** Kein anderer Test wertet die Meldung einer abgelehnten Anmeldung über einen Befehl aus.
