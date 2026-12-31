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
   (`infra/scripts/redis-users.template.acl`). Der Standardnutzer ist abgeschaltet.
   Tax-CMS, fibu, Signal und n8n nutzen kein Redis.
2. Rechte nach gemessenem Bedarf (`MONITOR` in einem Testlauf mit allen
   Warteschlangen): Schlüssel nach Präfix, `@read`, `@write`, Transaktionen und
   Skripte; ohne `@dangerous`, dazu nur `INFO` und wenige `CLIENT`-Befehle.
3. `web` darf an `bull:*` schreiben. BullMQ führt auch Statusabfragen als `EVALSHA`
   aus, dafür verlangt Redis das Schreibrecht. Die Web-App kann also Aufträge
   verändern. Widerrufe schreibt sie selbst, das ist ihre Aufgabe.
4. `betrieb` erreicht nur `revoke:all`.

### Ausgehender Verkehr

1. Die Netze `daten`, `n8n` und `dienste` sind `internal`. Datenbank, Redis,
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

## Alternativen verworfen

- **Filternder Ausgangs-Proxy (Squid, Envoy)**: eine weitere Fremdkomponente im
  Betrieb. SMTP und IMAP laufen nicht über einen HTTP-Proxy, und n8n braucht je nach
  Workflow andere Ziele.
- **Ein Redis-Passwort für alle**: trennt App und Worker nicht und gibt dem Betrieb
  alle Rechte.
- **Zweites Redis für Sitzungen**: ein weiterer Dienst mit eigener Sicherung; die
  Trennung nach Präfix genügt.
