# Erstinstallation

Die produktive Erstinstallation beginnt immer mit:

```bash
./taxtronik deploy
```

Wer Konfiguration und Aktivierung bewusst trennen möchte, verwendet zuerst
`./taxtronik config` und danach `./taxtronik deploy`. Der historische Befehl
`bootstrap` ist nur noch ein Kompatibilitätsalias für `deploy`.

Solange noch keine `.env` existiert, fragt der Assistent zuerst nach dem
Betriebsweg. Er schreibt bis zur abschließenden, wörtlichen Bestätigung keine
Konfiguration. Danach entsteht die `.env` mit allen Antworten ganz oder gar nicht:
Scheitert das Schreiben, etwa auf voller Platte, beginnt der Assistent beim
nächsten Aufruf neu.

## Betriebswege

### Standard (empfohlen)

Die Standardmethode ist für bestehende, gehärtete oder bereits anderweitig
verwaltete Server gedacht. TaxTronik veröffentlicht die Anwendung nur auf
`127.0.0.1`; der Betreiber bindet nginx, Caddy, Traefik, einen Load-Balancer
oder ein vorhandenes Ingress-System selbst an. Bestehende Container, Dienste,
Firewallregeln und Zertifikate werden nicht übernommen oder verändert.

Diese Variante ist die richtige Wahl, sobald die Maschine nicht zweifelsfrei
leer ist.

Das Setup fragt hier, ob jeder Request die App nur über den eigenen Proxy
erreicht und dieser `X-Forwarded-For` wie das
[nginx-Beispiel](../../infra/nginx/taxtronik.conf.example) setzt (überschreiben
oder die eigene Gegenstelle anhängen), und wie viele Proxys davor anhängen
(`TRUST_PROXY_HOPS`, meist `1`; CDN plus eigener Proxy: `2`). Mit Zusage
schreibt es `TRUST_PROXY_REQUIRED=true` und die Hop-Zahl. `./taxtronik deploy`
und `update` prüfen die Zusage anschließend über den öffentlichen Pfad: Ist die
ermittelte Client-IP leer oder die Adresse des Proxys bzw. Docker-Netzes,
bricht der Lauf vor dem Abschluss ab
([day-2-operations.md](day-2-operations.md#updates)).

Ohne Zusage (Standardantwort) bleibt `TRUST_PROXY_REQUIRED=false`. Die App
sieht dann keine Client-IP: Login-Limits greifen nur pro Konto bzw. E-Mail plus
einer großzügigen globalen Obergrenze, Fehlversuche sperren Konten nicht, und
Audit-Einträge tragen keine IP; `./taxtronik doctor` warnt. Nicht interaktive
Läufe und bestehende Installationen behalten ihre Werte; ein späterer Wechsel
auf `true` erfolgt bewusst in der `.env`.

### 1-Klick mit Traefik

Der 1-Klick-Pfad richtet zusätzlich einen gehärteten Traefik mit automatischen
Let's-Encrypt-Zertifikaten ein. Er ist **ausschließlich für eine komplett leere
Linux-/Docker-Maschine** bestimmt. Der Assistent verweigert diesen Weg, wenn

- bereits Docker-Container vorhanden sind,
- Port 80 oder 443 belegt ist oder
- TaxTronik-, Migrations- oder Restore-State erkannt wird.

Traefik erhält keinen Docker-Socket. Drei statisch gerenderte TLS-Routen leiten
Kanzlei-/Mitarbeiterportal und Mandantenportal intern an die App sowie die eigene
n8n-Domain direkt an den n8n-Service weiter. Der Host-Port von n8n bleibt dabei
auf Loopback beschränkt. Der Proxy läuft mit schreibgeschütztem Root-Dateisystem,
reduzierten Linux-Capabilities, begrenzten Logs und einem persistenten
ACME-Volume. Dieses Volume wird im verschlüsselten `backup-full` mitgesichert.

Traefik puffert Uploads ab 1 MB, bevor er sie an die App gibt. Je Portal
(Kanzlei und Mandanten) nimmt er höchstens sechs solcher Uploads gleichzeitig an
und beantwortet weitere mit `429`; der Upload lässt sich danach wiederholen. Eine
Anfrage darf bis zu 300 Sekunden dauern, 25 MB brauchen also etwa 0,7 Mbit/s.
Downloads und Seiten zählen nicht mit.

## Voraussetzungen

Die Standardmethode setzt Docker Engine mit Compose-v2-Plugin, Git, Node.js
`>=24.11.0 <25`, pnpm 12 (Version aus `package.json`) und `curl` als bewusst betreiberverwaltete
Host-Werkzeuge voraus.

Beim 1-Klick-Weg reicht ein ausgecheckter, freigegebener TaxTronik-Release auf
einem unterstützten Debian-/Ubuntu-Host. Erst nach der wörtlichen Bestätigung
installiert der Assistent fehlende Basispakete, Docker Engine samt Buildx und
Compose aus dem offiziellen Docker-Repository sowie ein SHA-256-verifiziertes,
fest versioniertes Node.js 24 mit dem im Repository gepinnten pnpm. Zusätzlich
braucht dieser Weg:

- einen Linux-Host mit leerem Docker-Daemon,
- freie, aus dem Internet erreichbare TCP-Ports 80 und 443,
- direkte A- oder AAAA-Records für Kanzleiportal, Mandantenportal und n8n auf
  den Server sowie
- eine beim Provider geöffnete Host-/Netzwerk-Firewall.

Der Assistent verändert weder die Host- noch die Provider-Firewall.
Vorgeschaltete CDN-/Proxy-DNS-Modi müssen für die initiale ACME-Ausstellung
deaktiviert sein. Andere Linux-Distributionen verwenden die Standardmethode
und provisionieren ihre Host-Werkzeuge selbst.

### Abbruch mit `ERR_PNPM_IGNORED_BUILDS`

Dieser Fehler bedeutet, dass für ein Installationsskript einer Abhängigkeit
noch keine ausdrückliche Entscheidung in `allowBuilds` vorliegt. Langsame
Registry-Anfragen mit `[WARN] Request took ...` sind davon unabhängig.

Für `tesseract.js@7.0.0` ist der reine OpenCollective-Spendenhinweis im
Repository ausdrücklich deaktiviert; OCR braucht diesen Installations-Hook
nicht. Den korrigierten Release auschecken und `./taxtronik deploy` erneut
starten. Konfiguration und Wiederaufnahme-Marker dabei behalten.

Bei anderen Paketen muss zuerst der konkrete Hook geprüft und die Entscheidung
zusammen mit dem Supply-Chain-Guard im Repository ergänzt werden. Eine lokale
pauschale Freigabe per `pnpm approve-builds` oder `--ignore-scripts` beim
Deployment ersetzt diese Korrektur nicht. Das Quality-Gate prüft eine frische
Linux-Installation mit leerem pnpm-Store und aktivierten, geprüften Hooks.

Der empfohlene verwaltete Signal-Pfad funktioniert ohne GPU: Er installiert den
deterministischen Signal-Kern, die CPU-fähige BGE-M3-Embedding-Runtime und die
Quantenextras **sowie** die generative KI-Vertiefung. Der Deploy lädt das auf
eine unveränderliche Repository-Revision und SHA-256 gepinnte Granite-4.1-8B-
GGUF (etwa 6,25 GB) und die hash-gepinnte CPU-Ausgabe von `llama-server` einmal
nach `.taxtronik/signal-llm`. Beide werden read-only in Signal eingebunden und
bei unveränderten Updates wiederverwendet. Binary und Modell werden bereits vor
dem Containerwechsel vollständig verifiziert. Der Docker-Healthcheck prüft
danach ausschließlich die API-Liveness: Embedding und LLM bleiben getrennt
beobachtbare Fähigkeiten, damit eine degradierte Zusatzschicht weder den
deterministischen Kern noch die Wiederherstellung des vorherigen Images als
`unhealthy` blockiert.

Damit ist die Funktion auch auf einem Server ohne GPU vollständig vorhanden.
CPU-Inferenz bleibt jedoch ein deutlicher **Performance-Bottleneck**: Der erste
Start lädt das Modell, und eine Vertiefung kann je nach CPU und Text mehrere
Minuten dauern. Unter 16 GiB Host-RAM beziehungsweise unter vier logischen CPUs
warnt der Installer ausdrücklich. GPU-Beschleunigung erfordert weiterhin eine
separat betriebene Signal-Instanz.

Nach der ausdrücklichen Leerhost-Bestätigung merkt sich der Installer das noch
nicht abgeschlossene 1-Klick-Deployment. Bricht ein Build, Download oder Dienst
ab, kann derselbe Befehl `./taxtronik deploy` sicher fortgesetzt werden. Dabei
werden nur Container mit den fest erwarteten TaxTronik-Namen und dem passenden
Compose-Eigentumslabel akzeptiert; ein fremder Container oder eine fremde
Belegung von Port 80/443 stoppt den Wiederanlauf weiterhin. Der Marker wird erst
nach erfolgreicher Migration und bestandenem Readiness-Gate entfernt.

## Abgefragte Konfiguration

Der Assistent validiert und fasst vor der Anwendung zusammen:

- Bezugsweg: in Produktion ausschließlich ein veröffentlichtes Release; der
  aktuelle Git-Stand (Source-Kanal) wird nur außerhalb von Produktion angeboten,
- beim veröffentlichten Release die automatisch gesetzte, signierte
  Update-Manifest-Quelle samt fest eingebautem Ed25519-Public-Key,
- die drei tatsächlich verwendeten vollständigen Domains: Kanzlei-/Mitarbeiterportal
  (zum Beispiel `portal.taxtronik.de`), Mandantenportal
  (zum Beispiel `mandanten.taxtronik.de`) und n8n-Administration
  (zum Beispiel `n8n.taxtronik.de`),
- Kanzleiname und Admin-E-Mail,
- SMTP-Ziel und optionale Zugangsdaten,
- Signal als verwalteter Docker-Dienst, externe/native API oder deaktiviert;
  beim verwalteten Dienst zusätzlich Git-Quellstand oder Registry-Image,
- das Tax-CMS als verwalteter Dienst, externes HTTPS-Tax-CMS (URL und
  verdeckt eingegebenes Dienst-Token) oder deaktiviert (Standard; später
  `./taxtronik tcms setup`, siehe [Tax-CMS-Betrieb](tcms-betrieb.md)),
- beim 1-Klick-Weg die ACME-E-Mail.

Secrets werden nicht in der Zusammenfassung ausgegeben. Für die Standardmethode
muss exakt `KONFIGURATION UEBERNEHMEN`, für den 1-Klick-Weg bewusst
`LEERE MASCHINE INSTALLIEREN` bestätigt werden. Erst danach entsteht die auf
`0600` gesetzte `.env`; fehlende Secrets werden getrennt generiert.

Der Deploy legt die verwaltete n8n-Instanz außerdem create-only im ACP des
provisionierten Tenants an: öffentliche Oberfläche, interne API-/Webhook-URL,
Rückweg und Betriebsart sind damit bereits vorbelegt. Eine vorhandene ACP- oder
Legacy-Konfiguration wird nie überschrieben. n8n-Owner-Anmeldung, Public-API-Key
und die einmalige Übergabe eines im ACP erzeugten Workflow-HMAC-Secrets bleiben
bewusste Schritte, weil TaxTronik weder Owner-Zugangsdaten noch Workflow-Secrets
über undokumentierte n8n-Interna einschleust.

Beim Signal-Git-Weg wird der gewählte Ref erst nach dieser Bestätigung in einen
eigenen Checkout geladen. Der erste Build lädt die gelockte CPU-Runtime und das
manifestierte lokale BGE-M3-Modell und kann deshalb länger dauern. Anschließend
folgt einmalig das etwa 6,25 GB große LLM-Artefakt. Der Image-Build ist auf zwei
CPUs und 3 GiB RAM begrenzt und berechnet ausdrücklich noch keinen
Embedding-Index; das LLM wird ebenfalls noch nicht in den RAM geladen.

Produktion wird nur aus einem veröffentlichten Release installiert: Der
Assistent fragt dann den exakten, bereits publizierten Tag `X.Y.Z` ab und
verwendet signierte Registry-Artefakte statt lokaler Builds. `./taxtronik
deploy` und `update` verweigern den Source-Kanal in Produktion vor jeder
Änderung ([release.md, Abschnitt 2.2](release.md#22-source-kanal-signierte-updates)).
Nur außerhalb von Produktion bietet der Assistent weiterhin den Git-/Source-Weg
an; die CLI leitet die Identität dann automatisch als
`source-<12-stelliger Commit>` aus dem ausgecheckten Stand ab.

## Signal und Embeddings

`managed` lässt TaxTronik ein mit dem Release getestetes, self-contained
CPU-Image von Signal sowie das gepinnte CPU-LLM installieren und bei
TaxTronik-Updates mitziehen beziehungsweise unverändert wiederverwenden.
`external` bindet eine native, ROCm-/CUDA- oder separat betriebene Installation
nur per API an; TaxTronik startet, stoppt oder aktualisiert sie niemals.

Das Initialsetup startet **keinen Embedding-Aufbau** und aktiviert **keinen
Zeitplan**. Ein Administrator muss einen manuellen Aufbau nach einer deutlichen
Ressourcenwarnung bestätigen oder den Wochenplan später ausdrücklich in
Administration → Einstellungen → Integrationen einschalten. Ein laufender
Aufbau kann dort kooperativ abgebrochen werden.

## Nach der Installation

```bash
./taxtronik doctor
./taxtronik ps
./taxtronik backup-full
```

Beim 1-Klick-Weg prüft der Deploy zusätzlich beide öffentlichen HTTPS-Health-
Endpoints. Updates und Rollbacks verwenden danach automatisch denselben
Betriebsweg. `DEPLOYMENT_METHOD` ist kein beiläufiger Umschalter: Ein späterer
Wechsel zwischen vorhandenem Proxy und verwaltetem Traefik erfordert einen
kontrollierten Betriebswechsel einschließlich Port-, DNS-, Zertifikats- und
Containerprüfung.
