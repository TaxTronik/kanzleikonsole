# Portkonflikt bei gleichzeitigen CI-Läufen (27. Dezember 2026)

- Anlass: offener Punkt „Fester Port je Job“ aus dem [Bericht zu Lauf 1859](2026-12-27-ci-lauf-1859.md#offen).
- Entscheidung von Rey am 27. Dezember 2026: Läufe nacheinander. Verworfen wurden eigene Ports je Lauf (Umbau an
  sechs Jobs, Läufe teilen sich weiter CPU und Platte) und getrennte Runner (Arbeit auf der VM).
- Geändert: die Gruppe in `ci.yml` und `release.yml`, ihre Prüfungen, das Aufräumen der fibu-Container vor dem Start
  und die Betriebsdoku. Neu ist ein Prüfschritt im Job `quality`; alle bisherigen Schritte, Tests und Zeitgrenzen bleiben.
- Regel: ASSURANCE-RELEASE-EVIDENCE-001, Ausnahme `FK-EXC-20261227-002`. Keine fachliche Freigabe.
- Übernommen: der Punkt „Runner-Kapazität“ aus [CI-Bedienprüfung](2026-11-21-ci-bedienpruefung.md#nachtrag-zum-ersten-forgejo-lauf),
  [Standprüfung](2026-12-01-standpruefung.md) und [fibu-Abschluss](2026-12-17-fibu-abschluss.md) (K-T15) sowie der
  Konflikt aus [Lesedienst](2026-12-18-bedrock-lesedienst-konsole.md) (Lauf 1729) und K-T18 (Reste nach Abbruch) aus
  dem fibu-Abschluss.

## Ursache

Der Runner startet die Dienste der Jobs im Netz des Hosts, und jeder Job hat feste Ports. Läuft derselbe Job in zwei
Läufen gleichzeitig, findet der zweite Dienst seinen Port belegt und beendet sich. Im Protokoll steht dann nur
„container health check … is not healthy“. Das Verfahren verlangte bisher `runner.capacity: 1`; der Runner arbeitet
aber mit mehreren Jobs gleichzeitig.

- **Protokolle:** Von 62 Läufen zwischen dem 18. und 27. Dezember starteten 15, während ein anderer noch lief. Alle 15
  waren rot, in elf davon kam mindestens ein Dienst nicht hoch. Lief derselbe Job (`db` oder `e2e-paranoid`) schon auf
  demselben Runner, startete der zweite Dienst in 13 von 13 Fällen nicht; auf einem anderen Runner in 7 von 7 doch.
- **Andere Ursache im Job `restore`:** Am 18. Dezember startete dessen Dienst in acht Läufen nicht, ohne dass ein anderer
  `restore` der Konsole lief. Sehr wahrscheinlich war es fibu: Dessen CI nutzte denselben Port 15434, seit dem 19.
  Dezember nutzt sie 15444 (fibu `8998236`). In den 25 Läufen danach trat der Fehler nicht mehr auf.
- **Lokal:** Zwei PostgreSQL-Container im selben Netz mit Port 15433: Der zweite endet mit „could not bind … Address
  already in use“ und ist „unhealthy“.

## Befunde

- [x] **Alle Jobs mit festen Ports:** `db`, `restore`, `upgrade-path`, `e2e-paranoid`, `deploy-readiness`,
      `fibu-vertrag` und der Smoke-Test in `release.yml`. `e2e-paranoid` und `deploy-readiness` löschen beim Aufräumen
      zudem Container mit festem Namen und träfen damit einen zweiten Lauf. Beide Workflows teilen sich jetzt die Gruppe
      `ci-dienste` mit `cancel-in-progress: false`. `security.yml`, `build-images.yml` und `renovate.yml` belegen keine
      festen Ports und laufen weiter daneben.
      **Nachweis:** Nachbau unten. Vorher Konflikt, nachher höchstens ein Lauf gleichzeitig und kein Konflikt.
- [x] **Release neben Quality:** Ein Aufruf von `ci.yml` aus `release.yml` beachtet nur die Gruppe von `release.yml`.
      Deshalb steht dieselbe Gruppe in beiden Dateien.
      **Nachweis:** Nachbau mit `main` und Release: vorher zwei Dienste ohne Port, nachher keiner.
- [x] **Reste nach einem Abbruch (K-T18):** Bricht jemand einen Lauf ab, läuft der Aufräumschritt nicht. Die Container
      des fibu-Dienstes blieben stehen, und der nächste Lauf scheiterte an Netz oder Port. `dienst-lib.sh` entfernt sie
      jetzt vor jedem Start. Dafür hat auch `fibu-vertrag` einen festen Namen statt der Laufnummer.
      **Nachweis:** Drei Container, Netz und Volume als Reste angelegt: Das Netz ließ sich nicht neu anlegen, nach
      `fibu_vorbereiten` war alles weg und das Netz wieder anlegbar. Ohne die neue Zeile ist der Skripttest rot.
- [x] **Absicherung:** `ci-laeufe.test.mjs` verlangt die Gruppe für jeden Workflow mit `services:` und für jeden, der
      `ci.yml` oder `release.yml` aufruft. Das Release-Gate prüft sie in beiden Dateien.
      **Nachweis:** Sechs falsche Einstellungen je Workflow werden gemeldet. Ebenso ein anderer Workflow, der dieselbe
      Gruppe abbräche, auch in anderer Schreibweise oder über einen Ausdruck, und `concurrency` an einem Job, die Forgejo
      ohne Meldung ignoriert. Ports aus `docker run` in einem neuen Workflow erkennt der Test nicht.
- [x] **Runner-Kapazität:** Die Vorgabe `runner.capacity: 1` entfällt. Der Runner darf mehrere Jobs annehmen, weil die
      Jobs eines Laufs verschiedene Ports nutzen.
      **Nachweis:** Im Nachbau laufen vier Jobs eines Laufs gleichzeitig; `check-release-gates.mjs` prüft die Ports.

## Nachbau

Kein echtes Forgejo; dafür wären neue Images nötig gewesen. Nachgebaut ist die Vergabe der Jobs aus dem Quelltext von Forgejo 17.0.5 (`models/actions/task.go`, `run_job.go`, `services/actions/workflows.go`, `schedule_tasks.go`) mit
derselben Bedingung als SQL. Gruppen, Ports und Image kommen aus den Workflows. Die vier PostgreSQL-Dienste je Lauf sind
echte Container im selben Netz; statt der Schritte eines Jobs wartet der Nachbau drei Sekunden.

| Fall                                                    | Stand   | Gleichzeitige Läufe | Dienste ohne Port |
| ------------------------------------------------------- | ------- | ------------------- | ----------------- |
| `main` und ein Pull Request                             | vorher  | 2                   | 1                 |
| `main` und ein Release                                  | vorher  | 2                   | 2                 |
| `main` und ein Pull Request                             | nachher | 1                   | 0                 |
| dazu ein neuer Push auf den Pull Request, ein Release   | nachher | 1                   | 0                 |
| Lauf 1 hat früh einen roten Job                         | nachher | 1                   | 0                 |
| Lauf 1 wird neu gestartet, während Lauf 2 noch arbeitet | nachher | 1                   | 0                 |
| zwei Plätze, wartender Lauf abgebrochen, ein Job erneut | nachher | 1                   | 0                 |

Außer dem abgebrochenen lief jeder Lauf zu Ende. Ein Lauf, der auf Freigabe wartet, hält spätere auf (nur an der
Datenbank geprüft). Nicht nachgebaut sind der Abbruch eines laufenden Laufs und die Grenze von 24 Stunden.

## Folgen

- Ein zweiter Lauf wartet, bis der erste fertig ist. Seit Lauf 1831 vom 26. Dezember dauerten Läufe 24 bis 44 Minuten.
- Mit 35 Minuten je Lauf hätten vom 18. bis 27. Dezember 46 von 62 Läufen gewartet, die Hälfte davon länger als 66
  Minuten. Am 18. Dezember mit 38 Läufen wären es bis zu viereinhalb Stunden gewesen.
- Überholte Läufe von Hand abbrechen, möglichst solange sie warten. Nach dem Abbruch eines laufenden Laufs gibt Forgejo den
  nächsten sofort frei, während der Runner noch aufräumt (Quelltext von Server und Runner). Der nächste Lauf kann dann
  einen Port belegt finden und muss neu gestartet werden.
- Forgejo bricht Läufe ab, die 24 Stunden gewartet haben (`ABANDONED_JOB_TIMEOUT`).
- Der Ablauf steht im [Entwicklungsverfahren](../development/entwicklungsverfahren.md).

## Prüfung

Im Linux-Container mit Node 24.24.0, auf dem Stand dieses Commits:

- `ci-laeufe.test.mjs`, die Release-Gates mit ihren Gegenproben, `guard:selbsttest` und die Skripttests zu Datenbank-Suiten,
  Caches und Turbo: grün.
- `pnpm lint`, `format:check`, `docs:check`, `guard:supply-chain`, `fachkatalog:check` und `fachkatalog:diff` gegen den
  Vorgänger und gegen `main`: grün.
- Eine unabhängige Gegenprüfung am Quelltext von Forgejo und Runner fand die Grenzen beim Abbruch und nach 24 Stunden,
  Lücken im Skripttest und zwei ungenaue Zahlen. Alles ist eingearbeitet.

## Offen

- [ ] **CI-Lauf** mit dieser Änderung, darin `fibu-vertrag` und `e2e-paranoid` mit dem Aufräumen vor dem Start.
- [ ] **Warteschlange auf dem Server:** Zwei Läufe kurz nacheinander auslösen; der zweite muss auf „wartend“ stehen, bis
      der erste fertig ist. Sonst steht `CONCURRENCY_GROUP_QUEUE_ENABLED` in der `app.ini` auf `false`.
- [ ] **Ältere Zweige:** Offene Pull Requests, darunter die von Renovate, nutzen noch die alte Gruppe und können kollidieren,
      bis sie `main` übernommen haben.
- [ ] **`release.yml`:** `full-ci` und `security-gate` haben `runs-on` und `uses`. Nach dem Quelltext von Forgejo läuft
      die ganze CI eines Release dann als ein Auftrag mit parallelen Jobs, an der Kapazität des Runners vorbei. Nicht Teil
      dieser Änderung und nicht ausgeführt.
