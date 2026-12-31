# ADR 0019 — Redis-Zugang je Dienst, Netze ohne Internet, Prozessgrenzen

**Status**: Vorschlag, von der Produktverantwortung noch zu bestätigen
**Datum**: 2026-12-28

**Kontext**: Redis lief ohne Anmeldung. Wer das Datennetz erreichte, konnte
Warteschlangen, Sitzungswiderrufe und Anmeldezähler lesen und löschen. Jeder Container
kam ins Internet, auch Datenbank und Object-Store. Ein übernommener Dienst konnte Daten
also ohne Umweg hinausschicken. Eine Grenze für Prozesse fehlte.

## Entscheidung

### Redis

1. Drei Zugänge mit eigenem Passwort: `web`, `worker` und `betrieb`
   (`infra/scripts/redis-users.template.acl`). Der Standardnutzer ist abgeschaltet und hat
   kein Passwort. Am Redis der Kanzlei behält er alle Rechte: Redis liest die AOF beim
   Start in seinem Namen ein und verwirft sonst jede Transaktion und jedes Skript.
   Tax-CMS, fibu, Signal und n8n nutzen kein Redis.
2. Rechte nach gemessenem Bedarf (`MONITOR` in einem Testlauf mit allen
   Warteschlangen): Schlüssel nach Präfix, `@read`, `@write`, Transaktionen und
   Skripte; ohne `@dangerous`, dazu nur `INFO` und wenige `CLIENT`-Befehle.
3. `web` darf an `bull:*` schreiben. BullMQ führt auch Statusabfragen als `EVALSHA`
   aus, dafür verlangt Redis das Schreibrecht. Die Web-App kann also Aufträge
   verändern. Widerrufe schreibt sie selbst, das ist ihre Aufgabe.
4. `betrieb` erreicht nur `revoke:all`.
5. Voll lehnt Redis Schreibzugriffe ab (`maxmemory` drei Viertel des Containerlimits,
   `noeviction`): Verdrängte Schlüssel wären verlorene Aufträge, Limits oder Widerrufe. Ein
   Skript, das länger als fünf Sekunden läuft, beendet der Healthcheck
   (`infra/scripts/redis-health.sh`). Beide Redis laufen unter einem Init-Prozess (`init: true`):
   Bricht Docker einen Healthcheck ab, blieben dessen Prozesse sonst liegen, bis die Prozessgrenze
   erreicht ist und Redis dauerhaft als krank gilt.

### Ausgehender Verkehr

1. Die Netze `daten`, `intern-n8n` und `intern-dienste` sind `internal`. Datenbank, Redis,
   Object-Store, Signal und die Einmal-Container kommen nicht ins Internet.
2. `worker`, `clamav` und `eric-bridge` haben je ein eigenes Ausgangsnetz mit festem
   Bridge-Namen. Die Host-Firewall kann damit je Dienst Regeln setzen
   ([Beispiel](../operations/day-2-operations.md#ausgehender-verkehr)).
3. `app` und `n8n` kommen über das Netz `proxy` hinaus. Ihr Host-Port braucht ein
   offenes Netz, und beide haben Ziele draußen: n8n die der Workflows, die App
   - Zeitstempel während einer Freigabe oder Signatur,
   - den Code-Tausch bei der Microsoft-Anmeldung eines Postfachs,
   - Testmail und Mail aus einem Workflow-Schritt,
   - den Abruf der Steuernachrichten von Hand,
   - Tax-CMS und fibu im Modus `external`.

   Der Nutzer wartet jeweils auf das Ergebnis. Über den Worker bräuchte jeder Weg
   einen Auftrag mit Rückkanal; das Ausgangsnetz der App fiele erst weg, wenn alle
   verlagert sind und der Host-Port an einem Proxy im Container hängt.

4. Postgres, SeaweedFS und ClamAV haben nur im Dev-Stack Host-Ports.

### Prozesse

Jeder Container darf 256 Prozesse und Threads haben (`pids_limit`), Postgres 512, weil
es je Verbindung einen Prozess startet. Spitzenwerte (`pids.peak`) auf einem Host mit
72 Kernen, Installation, Betrieb und Last zusammen:

| Container          | Spitze | Last                                |
| ------------------ | ------ | ----------------------------------- |
| `postgres`         | 121    | 88 Verbindungen gleichzeitig        |
| `seaweedfs`        | 38     | Threads folgen der Zahl der Kerne   |
| `clamav`           | 21     | 24 Prüfungen zu 24 MiB gleichzeitig |
| `n8n`              | 20     | ohne Workflows                      |
| `worker`           | 19     | wiederkehrende Aufträge             |
| `app`              | 17     | 200 gleichzeitige Anfragen          |
| `n8n-runner`       | 17     | ohne Code-Nodes                     |
| Werkzeug-Container | 14     | Sicherung, Restore und Selbsttest   |
| `redis`            | 13     |                                     |

Traefik, Signal, eric-bridge, Tax-CMS und fibu sind nicht gemessen; für sie gilt
dieselbe Grenze. Eine einheitliche Zahl reicht: Sie soll den Host vor einem Dienst
schützen, der Prozesse ohne Ende startet, und nicht den Verbrauch steuern.

## Konsequenzen

- Ein übernommener Dienst ohne Ausgangsnetz kann keine Verbindung nach außen aufbauen.
  Über `app`, `worker` oder n8n bleibt ein Weg.
- **Kein Filter nach Zieladresse.** Compose-Netze kennen keine Domains. Den Rest
  übernimmt die Host-Firewall, wenn der Betreiber sie einrichtet.
- Der Host selbst bleibt aus einem internen Netz über die Adresse der Bridge
  erreichbar. Dienste, die dort auf allen Adressen lauschen, gehören hinter die
  Host-Firewall.
- Ein eigener Reverse-Proxy im Container muss in das Netz `taxtronik-proxy`.
- Wer von Hand mit `redis-cli` arbeitet, meldet sich als `betrieb` an und sieht keine
  Warteschlangen.

## Nachtrag 2026-12-29: Mandantenportal

Das Portal läuft als eigener Dienst ([ADR 0027](0027-portal-eigener-prozess.md)).

- **Netze:** `app` und `n8n` bleiben im Netz `proxy`. Das Portal hat ein eigenes Netz zum
  Reverse-Proxy (`taxtronik-portal-proxy`) und steht mit n8n in keinem gemeinsamen Netz.
- **Prozesse:** dieselbe Grenze von 256, nicht eigens gemessen.

## Nachtrag 2026-12-30: Eigenes Redis für das Portal

**Befund.** Einen Tag lang teilten sich Kanzlei und Portal ein Redis, getrennt nur durch Zugänge
nach Präfix. Das reicht gegen einen übernommenen Portalprozess nicht. Mit `eval` hielt er Redis
für alle an, füllte den Speicher und setzte Anmeldezähler der Kanzlei zurück. Ein gefälschter
Elternauftrag in einer erlaubten Warteschlange ließ die Skripte von BullMQ im Worker fremde
Warteschlangen und Zeitpläne löschen. `SCAN` nennt jedem Zugang alle Schlüsselnamen.

**Entscheidung.**

1. Das Portal hat ein eigenes Redis (`redis-portal`) im Netz `taxtronik-portal-redis`, das nur
   Portal und Worker erreichen. Zum Redis der Kanzlei hat es weder Zugang noch Weg.
2. Darin liegen nur die Limits des Portals, Schalter und das Lebenszeichen des Workers. Es
   speichert nichts auf Platte und gehört nicht in die Sicherung. Nach einem Neustart zählen
   die Limits von vorn; Grenzen, die das überdauern müssen (Versuche je Unterschriftscode,
   Anmeldelinks je Adresse), zählt die Datenbank.
3. **Schalter statt Warteschlange.** Das Portal legt keine Aufträge an. Es setzt
   `taxtronik:anstoss:<job>`; der Worker fragt die Schalter alle 500 ms ab, löscht sie und
   startet den Job. Ein Schalter trägt keine Daten, was zu tun ist, liest der Job aus der
   Datenbank. Geht einer verloren, holt der Zeitplan den Lauf nach. Die Kanzlei benutzt für
   dieselben Jobs denselben Weg in ihrem Redis.
4. Der Worker darf dort nur löschen und schreiben, nicht lesen. Seine Verbindung ist eigen und
   hat kurze Zeitlimits: Hängt dieses Redis, laufen die Jobs nach Zeitplan weiter.
5. Portalsitzungen und ihr Widerruf stehen in der Datenbank
   ([ADR 0010](0010-session-strategie-und-cookie-scope.md)).
6. **Netze:** Das Portal steht nur noch in eigenen Netzen zu Datenbank und Object-Store,
   Redis, Lesedienst, fibu, Tax-CMS und Reverse-Proxy. Kanzlei, ClamAV, Risk-Layer und
   ELSTER-Bridge erreicht es nicht mehr.
7. **ClamAV:** clamd kennt keine Anmeldung und keine Grenze je Absender. Mit 430 Verbindungen aus
   dem Portal scheiterten Uploads der Kanzlei nach 30 Sekunden. Uploads aus dem Portal prüft
   deshalb allein der Worker
   ([ADR 0005](0005-storage-seaweedfs-objectlock-clamav.md#addendum-2026-12-30-das-portal-liest-und-legt-im-eingang-ab)).
   `SHUTDOWN`, `RELOAD` und `STATS` sind abgeschaltet (`infra/clamav/clamd.conf`); neue
   Signaturen lädt es über `SelfCheck`.
8. **Lesedienst:** Er liest drei Dateien zugleich, aus einem Netz höchstens zwei, und führt je
   Netz eine eigene Warteschlange. Das Portal belegt damit nie den letzten Platz.

**Was bleibt.** Ein übernommenes Portal kann sein eigenes Redis füllen oder anhalten. Dann nimmt
das Portal keine Anmeldung an, und Jobs starten nach Zeitplan statt sofort. Belegt es
den Lesedienst, bleibt der Kanzlei ein Platz statt zweier.

## Alternativen verworfen

- **Zweites ClamAV für das Portal**: hielte 2 bis 3 GB Signaturen ein zweites Mal im Speicher.
- **Vermittler vor ClamAV, der Verbindungen des Portals zählt**: ein weiterer Dienst für eine
  Prüfung, die der Worker ohnehin macht.
- **Filternder Ausgangs-Proxy (Squid, Envoy)**: eine weitere Fremdkomponente im
  Betrieb. SMTP und IMAP laufen nicht über einen HTTP-Proxy, und n8n braucht je nach
  Workflow andere Ziele.
- **Ein Redis-Passwort für alle**: trennt App und Worker nicht und gibt dem Betrieb
  alle Rechte.
- **BullMQ im Redis des Portals**: Der Worker führte Skripte auf Aufträgen aus, die das Portal
  frei gestaltet. Ein Schalter ohne Inhalt braucht weder Prüfung noch zweiten Consumer.
