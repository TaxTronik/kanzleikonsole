# Erstinstallation

Zuerst kommt der Stand des Release auf den Server. Ein frisches Debian oder Ubuntu bringt Git
meist nicht mit; als root:

```bash
apt-get update && apt-get install -y git
git clone https://git.hirschmann-koxha.de/TaxTronik/kanzleikonsole.git /opt/taxtronik
cd /opt/taxtronik
git checkout vX.Y.Z   # das veröffentlichte Release, das der Assistent gleich abfragt
```

Ohne `git checkout` liegt dort der Entwicklungsstand. `deploy` vergleicht ihn mit dem signierten
Commit des Release und bricht dann ab; den Assistenten und die Installation von Docker hat er bis
dahin schon durchlaufen. Verlangt die Registry eine Anmeldung, gehört vor den Abruf der Images ein
`docker login` ([release.md](release.md)); beim 1-Klick-Weg gibt es Docker erst nach dem
Assistenten, dort nach dem abgelehnten Abruf anmelden und denselben Befehl wiederholen.

Die produktive Erstinstallation beginnt dann immer mit:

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
verwaltete Server gedacht. TaxTronik veröffentlicht Kanzlei (Port `3000`) und
Mandantenportal (Port `3001`) nur auf `127.0.0.1`. Beide sind eigene Dienste und
brauchen je eine eigene Domain; der Proxy leitet die Portaladresse an Port `3001`
([Kanzlei- und Portaladresse trennen](subdomain-trennung.md)). Der Betreiber bindet nginx, Caddy, Traefik, einen Load-Balancer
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
Kanzlei-/Mitarbeiterportal und Mandantenportal intern an ihren jeweiligen Dienst
(`app`, `portal`) sowie die eigene n8n-Domain direkt an den n8n-Service weiter. Der Host-Port von n8n bleibt dabei
auf Loopback beschränkt. Der Proxy läuft mit schreibgeschütztem Root-Dateisystem,
reduzierten Linux-Capabilities, begrenzten Logs und einem persistenten
ACME-Volume. Dieses Volume wird im verschlüsselten `backup-full` mitgesichert.

Traefik gibt eine Anfrage erst weiter, wenn ihr Inhalt vollständig da ist, kleine aus dem
Speicher, Uploads ab 1 MB aus seinem `/tmp`. Eine Anfrage darf bis zu 360 Sekunden dauern,
25 MB brauchen also etwa 0,6 Mbit/s. Was darüber hinausgeht, beantwortet er mit `429`; ein
neuer Versuch genügt:

| Je Adresse (Kanzlei, Mandanten)           | Je Absender            |
| ----------------------------------------- | ---------------------- |
| Uploads ab 1 MB zugleich                  | 2                      |
| Seiten und Formulare zugleich             | 30                     |
| Downloads und übrige `/api/`-Aufrufe      | 30                     |
| Skripte und Stile der Oberfläche zugleich | 100                    |
| Anfragen je Sekunde                       | 200, im Stoß bis 1.000 |

Eine Kanzlei hinter einem gemeinsamen Anschluss zählt als ein Absender. Im Versuch öffneten 20
Browser hinter einer Adresse die Oberfläche innerhalb von drei Sekunden, ohne an eine Grenze zu
stoßen; bei 40 bekamen einzelne von über 900 Anfragen `429`. Die Werte stehen in
`scripts/ops/traefik.sh`. Wer eine Grenze je Absender anhebt, verlängert, wie lange ein einzelner
alle anderen warten lassen kann: Ein Webprozess bearbeitet Seiten nacheinander.

Alle Absender zusammen teilen sich den Platz in `/tmp`, 512 MB. Ist er voll, scheitern weitere
Uploads mit `500`, bis andere fertig sind. Kanzlei- und Portalprozess lesen je zwei Uploads
zugleich ein, weitere warten einige Sekunden bei Traefik.

Traefik spricht nur HTTP/1.1 und beantwortet je Verbindung höchstens 30 Anfragen. Über HTTP/2
kann ein Absender seinen Speicher füllen. Der erste Aufruf einer Seite dauert dadurch im Versuch
20 bis 50 ms länger, bei 50 ms Laufzeit zum Server 60 bis 150 ms; danach gibt es keinen
Unterschied. Zertifikate holt er mit einem EC-Schlüssel (P-256). Beim ersten Start nach einem
Update von einem älteren Stand fordert er deshalb neue an; dafür muss Port 80 erreichbar sein.

Der Arbeitsspeicher von Traefik reicht: Ein Absender mit 1.000 Verbindungen und 10 MB/s belegte im
Versuch höchstens 240 MB. Andere aussperren kann er trotzdem, solange die Firewall ihn nicht bremst.

### Verbindungen je Adresse in der Firewall begrenzen

Wie viele Verbindungen eine Adresse aufbaut, begrenzt weder die App noch Traefik. Baut ein einzelner
Absender laufend Verbindungen auf und legt sofort auf, kommt Traefik mit dem Annehmen nicht nach, und
der Kernel verwirft neue Verbindungen aller. So lange warteten andere im Versuch höchstens (ein
Absender, 1.000 Verbindungen zugleich, unter 10 MB/s):

| Kerne | ohne Grenze | mit Grenze   |
| ----- | ----------- | ------------ |
| 4     | 37 Sekunden | 0,1 Sekunden |
| 8     | 36 Sekunden | 0,1 Sekunden |
| 16    | 5 Sekunden  | 0,1 Sekunden |

Die Grenze gehört deshalb in die Firewall jedes Servers, der aus dem Internet erreichbar ist. Der
Assistent setzt sie nicht, und `./taxtronik doctor` prüft sie nicht. Für den verwalteten Traefik das
Skript als `/usr/local/sbin/verbindungsgrenze.sh` ablegen, Eigentümer `root`, Rechte `755`:

```sh
#!/bin/sh
# Grenzen je Adresse für die von Docker veröffentlichten Ports 80 und 443: höchstens 100 neue
# Verbindungen je Sekunde, im Stoß 300, und 500 offene. Darf mehrfach laufen.
set -eu
regel() { # <Programm> <Regel …>
  programm=$1
  shift
  "$programm" -C DOCKER-USER "$@" 2>/dev/null || "$programm" -I DOCKER-USER "$@"
}
grenzen() { # <Programm> <Präfixlänge einer Adresse>
  for port in 80 443; do
    regel "$1" -p tcp --syn -m conntrack --ctstate DNAT --ctorigdstport "$port" \
      -m connlimit --connlimit-above 500 --connlimit-mask "$2" -j REJECT --reject-with tcp-reset
    regel "$1" -p tcp --syn -m conntrack --ctstate DNAT --ctorigdstport "$port" \
      -m hashlimit --hashlimit-name "neu-$port" --hashlimit-mode srcip --hashlimit-srcmask "$2" \
      --hashlimit-above 100/second --hashlimit-burst 300 -j DROP
  done
}
grenzen iptables 32
if ip6tables -n -L DOCKER-USER >/dev/null 2>&1; then grenzen ip6tables 64; fi
```

Startet nur der Docker-Dienst neu, bleiben die Regeln erhalten, bei einem Neustart des Rechners nicht.
Deshalb setzt sie danach eine Einheit für systemd neu, abgelegt als
`/etc/systemd/system/taxtronik-verbindungsgrenze.service`:

```ini
[Unit]
Description=Verbindungen je Adresse begrenzen
Requires=docker.service
After=docker.service

[Service]
Type=oneshot
RemainAfterExit=yes
ExecStart=/usr/local/sbin/verbindungsgrenze.sh

[Install]
WantedBy=multi-user.target
```

```bash
systemctl daemon-reload
systemctl enable --now taxtronik-verbindungsgrenze.service
iptables -vnL DOCKER-USER
```

Die letzte Zeile zeigt je Port eine Regel mit `limit: above 100/sec` und eine mit `#conn src/32 > 500`,
links davon, wie viele Pakete sie abwiesen. Leert jemand die Kette oder lädt die Firewall des Hosts neu,
setzt `systemctl restart taxtronik-verbindungsgrenze.service` sie wieder. Eine Kanzlei hinter einem
gemeinsamen Anschluss zählt auch hier als ein Absender; 250 Verbindungen auf einmal gehen durch.

Bei nginx ohne Container laufen die Verbindungen nicht durch `DOCKER-USER`. Dort im Skript jedes
`DOCKER-USER` durch `INPUT` und jedes `DNAT` durch `NEW` ersetzen; in der Einheit entfallen `Requires`
und `After`, und die Kontrolle heißt `iptables -vnL INPUT`, für IPv6 `ip6tables -vnL INPUT`.

Traefik nimmt nur IPv4 an. Die Docker-Netze haben kein IPv6; Docker zeigte ihm für jede
solche Verbindung dieselbe Adresse, und alle Absender mit IPv6 teilten sich Uploads und
Anmeldesperren. Wer IPv6 anbieten will, betreibt nginx nach der Vorlage auf dem Host.
`./taxtronik doctor` warnt, wenn eine der beiden Adressen einen AAAA-Record hat.

## Voraussetzungen

Die Standardmethode setzt Docker Engine mit Compose-Plugin ab 2.24.4, Git, Node.js
`>=24.11.0 <25` und `curl` als bewusst betreiberverwaltete Host-Werkzeuge voraus.
Node.js prüft auf dem Host nur signierte Manifeste und die `.env`; pnpm,
`node_modules` und ein Prisma-Client sind dort nicht nötig. Sicherung, Restore und
Prüfungen laufen in einem Einmal-Container aus dem Worker-Image
([ADR 0018](../adr/0018-betriebswerkzeuge-im-container.md)). Ältere Compose-Versionen
kennen `!override` nicht, mit dem `deploy`, `update` und `doctor` die Konfiguration im
Ziel-Image prüfen; eingeführt hat es
[compose-go 2.0.0-rc.3](https://github.com/compose-spec/compose-go/releases/tag/v2.0.0-rc.3),
enthalten ab [Compose 2.24.4](https://github.com/docker/compose/releases/tag/v2.24.4).

Der Benutzer, der `./taxtronik` aufruft, muss Docker bedienen dürfen (Gruppe `docker`) und
das Verzeichnis des Checkouts besitzen. Verwaltetes Tax-CMS und fibu brauchen `cron` für ihre
tägliche Sicherung: Ohne `cron` läuft die Einrichtung durch und meldet nur `crontab fehlt`.

### Eigener Proxy: vor dem ersten `deploy`

Wer die Frage nach dem eigenen Proxy mit Ja beantwortet, braucht ihn schon beim ersten
`deploy`: Der Lauf ruft am Ende beide öffentlichen Adressen über HTTPS auf, und zwar vom
Server selbst. Vorher müssen deshalb stehen:

1. die DNS-Einträge; auch der Server selbst muss die Adressen auflösen und erreichen,
2. Zertifikate, denen der Server vertraut. Bei einer eigenen Zertifizierungsstelle gehört
   deren Zertifikat in seinen Zertifikatsspeicher (Debian/Ubuntu:
   `/usr/local/share/ca-certificates/`, dann `update-ca-certificates`),
3. der laufende Proxy. Das [nginx-Beispiel](../../infra/nginx/taxtronik.conf.example)
   startet erst, wenn die darin genannten Zertifikatsdateien vorhanden sind; die ersten
   Zertifikate also vorher ausstellen.

Bis die Anwendung läuft, antwortet der Proxy mit 502; das stört den `deploy` nicht.
Bricht er erst an dieser Prüfung ab (`Client-IP-Smoke`), sind Datenbank und Dienste
bereits eingerichtet: Ursache beheben und `./taxtronik deploy` wiederholen.

Beim 1-Klick-Weg reicht ein ausgecheckter, freigegebener TaxTronik-Release auf
einem unterstützten Debian-/Ubuntu-Host. Erst nach der wörtlichen Bestätigung
installiert der Assistent fehlende Basispakete, Docker Engine samt Buildx und
Compose aus dem offiziellen Docker-Repository sowie ein SHA-256-verifiziertes,
fest versioniertes Node.js 24. Zusätzlich braucht dieser Weg:

- einen Linux-Host mit leerem Docker-Daemon,
- freie, aus dem Internet erreichbare TCP-Ports 80 und 443,
- direkte A-Records für Kanzleiportal, Mandantenportal und n8n auf den Server,
  keine AAAA-Records, sowie
- eine beim Provider geöffnete Host-/Netzwerk-Firewall.

Beide Wege brauchen einen Mailserver, der Anmeldelinks und Einladungen verschickt: Port 587 mit
STARTTLS oder Port 465 mit SSL/TLS und ein Zertifikat, dessen Aussteller öffentlich anerkannt ist.
Bietet der Server auf Port 587 kein STARTTLS an, verschickt TaxTronik nichts; nur auf Port 25
liefert es auch unverschlüsselt ein.

Der Assistent verändert weder die Host- noch die Provider-Firewall.
Vorgeschaltete CDN-/Proxy-DNS-Modi müssen für die initiale ACME-Ausstellung
deaktiviert sein. Andere Linux-Distributionen verwenden die Standardmethode
und provisionieren ihre Host-Werkzeuge selbst.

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
  (zum Beispiel `kanzlei.taxtronik.de`), Mandantenportal
  (zum Beispiel `mandanten.taxtronik.de`) und n8n-Administration
  (zum Beispiel `n8n.taxtronik.de`); Kanzlei und Portal dürfen nicht denselben Host
  haben,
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
```

Danach in dieser Reihenfolge:

1. **n8n:** Wer die n8n-Seite zuerst öffnet, wird ihr Eigentümer. Das Konto deshalb sofort anlegen,
   über einen Tunnel vom eigenen Rechner: `ssh -L 5678:127.0.0.1:5678 <server>`, dann
   <http://localhost:5678/setup>. Steht in der `.env` eine andere Adresse als `N8N_BIND`, gehört sie
   an die Stelle von `127.0.0.1`. Der verwaltete Traefik nimmt den ersten Eigentümer über die
   öffentliche Adresse nicht an, die nginx-Vorlage ebenso. Ein anderer eigener Proxy sperrt
   `/rest/owner/setup` oder gibt die n8n-Domain erst danach frei.
2. **Anmelden:** Kanzleiadresse mit `/staff/login`, Zugang aus `.admin-credentials.txt`. Die Datei
   nach der Einrichtung des zweiten Faktors löschen.
3. **Testmail:** Weder `deploy` noch `doctor` verschickt eine Mail. Administration → Einstellungen →
   E-Mail-Versand sendet eine; das Formular prüft die dort eingetragenen Werte, die Angaben aus dem
   Assistenten also noch einmal eintragen.
4. **Leitung:** Administration → Benutzer. Mandanten lassen sich erst anlegen, wenn jemand die
   Berufsträgerqualifikation hat; das Admin-Konto hat sie nicht.
5. **Datenschutzangaben:** Administration → Datenschutz. Solange sie fehlen, verschickt die Kanzleikonsole
   keine Einladung zur GwG-Selbstauskunft.
6. **Sicherung:** `backup-full` braucht eigene Schlüssel und verweigert sonst den Lauf. Erst
   [einrichten](day-2-operations.md#full-backup-einrichten), dann `./taxtronik backup-full`.

Das Portal lädt einen Mandanten erst ein, wenn seine GwG-Prüfung abgeschlossen ist.

Beim 1-Klick-Weg prüft der Deploy zusätzlich beide öffentlichen HTTPS-Health-
Endpoints. Updates und Rollbacks verwenden danach automatisch denselben
Betriebsweg. `DEPLOYMENT_METHOD` ist kein beiläufiger Umschalter: Ein späterer
Wechsel zwischen vorhandenem Proxy und verwaltetem Traefik erfordert einen
kontrollierten Betriebswechsel einschließlich Port-, DNS-, Zertifikats- und
Containerprüfung.
