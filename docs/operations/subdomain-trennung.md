# Subdomain-Trennung Staff/Portal

Kanzlei und Mandantenportal laufen als zwei Prozesse mit eigenen Zugängen
([ADR 0027](../adr/0027-portal-eigener-prozess.md)) und unter zwei Adressen. In
Produktion ist das Pflicht: Ohne `PORTAL_PUBLIC_URL` oder mit demselben Host wie
`NEXTAUTH_URL` meldet `doctor` einen Fehler, und die Operator-CLI startet keinen
Dienst, der Daten schreibt. Ein anderer Port genügt nicht, weil Browser Cookies
nur nach dem Host trennen. Die Adressen lassen sich getrennt freigeben, etwa das
Portal aus dem Internet und die Kanzlei nur aus dem Kanzleinetz.

```
┌──────────────────────────────┐       ┌──────────────────────────────┐
│ staff.kanzlei.example.de     │       │ portal.kanzlei.example.de    │
│ ────────────────────────     │       │ ────────────────────────     │
│ /staff/* + /api/staff/*      │       │ /portal/* + /api/portal/*    │
│ /api/integrations/n8n/v1/*   │       │ /poa/sign, /gwg-onboarding   │
│ /api/n8n/* (Legacy-HMAC)     │       │ /payroll/employee            │
│ /audit-verify/* (alte Links) │       │ /audit-verify/* ─┐           │
└──────────────┬───────────────┘       └──────────────┬───┼───────────┘
               │                                      │   │
               ▼         Reverse-Proxy (TLS)          ▼   │
┌──────────────────────────────┐       ┌──────────────────┼───────────┐
│ app, 127.0.0.1:3000          │◀──────┼──────────────────┘           │
│ DB-Rolle taxtronik_app       │       │ portal, 127.0.0.1:3001       │
│                              │       │ DB-Rolle taxtronik_portal    │
└──────────────────────────────┘       └──────────────────────────────┘
```

Jeder Prozess kennt nur seine Wege und antwortet auf die des anderen mit 404
(`apps/web/src/lib/prozess-routen.ts`). Der Reverse-Proxy braucht deshalb keine
Pfadlisten. Einzige Ausnahme ist der Prüflink der Audit-Kette: Er nennt die
Portaladresse, gerechnet wird er im Kanzleiprozess.

## Schritte

### 1. DNS

Zwei A-Records auf den Server der Kanzlei zeigen lassen. AAAA-Records nur mit einem Proxy
auf dem Host; das verwaltete Traefik nimmt nur IPv4 an ([Grund](initial-deploy.md)):

```
staff.kanzlei.example.de.   IN A   <server-ip>
portal.kanzlei.example.de.  IN A   <server-ip>
```

### 2. Reverse-Proxy

Das verwaltete Traefik (`DEPLOYMENT_METHOD=traefik`) richtet die Operator-CLI
selbst ein. Für nginx liegt eine Vorlage mit beiden VHosts in
[`infra/nginx/taxtronik.conf.example`](../../infra/nginx/taxtronik.conf.example).
Caddy:

```caddy
staff.kanzlei.example.de {
  encode gzip
  request_body {
    max_size 26MiB
  }
  reverse_proxy 127.0.0.1:3000
}

portal.kanzlei.example.de {
  encode gzip
  request_body {
    max_size 26MiB
  }
  # Prüflinks der Audit-Kette rechnet der Kanzleiprozess.
  handle /audit-verify/* {
    reverse_proxy 127.0.0.1:3000
  }
  handle {
    reverse_proxy 127.0.0.1:3001
  }
}
```

Die Webprozesse prüfen, was eine einzelne Anfrage kostet. Für die Zahl der Anfragen und für
langsame Gegenstellen verlassen sie sich auf den Proxy. Ein eigener muss deshalb

- Anfragen vollständig entgegennehmen, bevor er sie weitergibt, und dann mit `Content-Length`,
  nicht in den Stücken des Absenders: 1 MB in Stücken zu einem Byte hielt einen Webprozess über
  eine halbe Sekunde an,
- Antworten zügig vom Webprozess abholen,
- je Absender (bei IPv6 je /64) und Adresse höchstens 30 Anfragen zugleich weitergeben,
  getrennt davon 30 unter `/api/` und 100 Skripte unter `/_next/static/`,
- je Absender höchstens etwa 200 Anfragen je Sekunde weitergeben, mit Vorrat für einen Stoß
  von 1.000: Wer abbricht, hat nichts mehr offen, beschäftigt den Webprozess aber weiter,
- je Absender und Adresse höchstens zwei Uploads ab 1 MB zugleich zulassen, gleich an
  welchem Pfad,
- Handschläge mit einem EC-Schlüssel (P-256) statt RSA 4096 rechnen: Sonst hält ein Absender,
  der nur Verbindungen beginnt, einen kleinen Server an.

nginx-Vorlage und verwaltetes Traefik tun das; bei nginx wählt der Betreiber den Schlüssel
seines Zertifikats, etwa mit `certbot --key-type ecdsa`. Caddy sammelt Anfragen nur mit
`request_buffers` in `reverse_proxy` und zählt ohne Zusatzmodul keine gleichzeitigen Anfragen:
Ein einzelner Absender kann ein Portal dahinter für alle anhalten. Am offenen Internet ist
deshalb eine der beiden anderen Varianten die richtige Wahl.

Die Ports setzen `APP_BIND_PORT` (Vorgabe 3000) und `PORTAL_BIND_PORT` (Vorgabe
3001). Der Proxy muss den Host-Header des VHosts weitergeben; Caddy und die
nginx-Vorlage tun das. Der Kanzleiprozess antwortet unter der Portaladresse außer
beim Prüflink immer mit 404, auch auf `/api/health`.

Deploy und Update prüfen beide Adressen: mit `TRUST_PROXY_REQUIRED=true` über
`/api/health/client-ip` ([Tag-2-Betrieb](day-2-operations.md)), sonst das Portal
über `/api/live`. Eigene Pfadlisten im Proxy sind weiter möglich, müssen aber nach
jedem Versionswechsel mit `prozess-routen.ts` verglichen werden. Fehlt etwa
`/identity-assets/*`, liest weder die GwG-Seite der Kanzlei noch die
Selbstauskunft Ausweisbilder und PDF-Dateien aus; fehlen `/api/staff/live` oder
`/api/portal/live`, aktualisieren sich offene Seiten nicht mehr von selbst.

### 3. ENV-Variablen

```env
# Adresse der Kanzlei
NEXTAUTH_URL=https://staff.kanzlei.example.de

# Nur für Hardware-Zugang: geprüfte AAGUIDs zugelassener Modellfamilien
WEBAUTHN_HARDWARE_AAGUID_ALLOWLIST=aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa

# Adresse des Mandantenportals (Pflicht, eigener Host); Basis aller Mandanten-Links
PORTAL_PUBLIC_URL=https://portal.kanzlei.example.de

# Leer lassen: Die Cookies gelten dann nur für den eigenen Host (`__Host-`).
# Gesetzt muss es genau der Host der jeweiligen Adresse sein.
STAFF_COOKIE_DOMAIN=
PORTAL_COOKIE_DOMAIN=
```

`PORTAL_AUTH_SECRET`, `TAXTRONIK_PORTAL_PASSWORD`, `S3_SECRET_KEY_PORTAL`,
`REDIS_PASSWORD_PORTAL` und `REDIS_PASSWORD_PORTAL_WORKER` erzeugen `setup`, `deploy`,
`update` und `doctor --fix` selbst.

`NEXTAUTH_URL` legt zugleich Origin und Relying Party ID der Staff-WebAuthn-
Zeremonien fest. Physische Sicherheitsschlüssel werden an diese RP ID gebunden;
eine Registrierung über eine andere Origin wird abgelehnt. Einen produktiven
Hostname- oder Protokollwechsel deshalb vorab mit einer repräsentativen
Browser-/Schlüsselmatrix testen und den Verlustfall in der Recovery-Planung
berücksichtigen. In Produktion ist HTTPS Pflicht.

Der Hardware-Zugang setzt außerdem eine nichtleere Modell-AAGUID-Allowlist und
HTTPS-Egress des Workers zum FIDO Metadata Service voraus (Job
`fido-mds-refresh`). Enrollment fordert direkte
vollständige `packed`-Attestation; jede Assertion prüft Allowlist und aktuelles
MDS-Statement fail-closed. DNS-, TLS-, Zeit- oder MDS-Ausfälle blockieren den
Hardware-Pfad ohne Passwort-/TOTP-Fallback. Details stehen im
[FIDO-MDS-Runbook](fido-mds.md).

> **Wichtig:** Die übergeordnete Domain (z. B. `.kanzlei.example.de`) lehnen CLI
> und App ab: Beide Adressen bekämen sonst beide Cookies, und die Trennung wäre
> aufgehoben.

### 4. Versandte und kopierte Links

Magic-Links für Portal-Login, GwG-Onboarding-Einladungen, PoA-Signatur etc.
nutzen `PORTAL_PUBLIC_URL` als Basis. `NEXTAUTH_URL` bleibt die Staff-/App-Basis
für Server-Callbacks und das Kanzlei-UI:

| Link                         | Empfänger    | Basis-URL           |
| ---------------------------- | ------------ | ------------------- |
| Magic-Link Portal-Login      | Mandant      | `PORTAL_PUBLIC_URL` |
| GwG-Onboarding               | Mandant      | `PORTAL_PUBLIC_URL` |
| PoA-Sign                     | Mandant      | `PORTAL_PUBLIC_URL` |
| Personalfragebogen (kopiert) | Beschäftigte | `PORTAL_PUBLIC_URL` |
| Audit-Prüfseite (kopiert)    | Prüfende     | `PORTAL_PUBLIC_URL` |
| Staff-Reset-Link (zukünftig) | Mitarbeiter  | Staff-Subdomain     |

Auch der Prüfer-Link nennt die Portaladresse: Prüfende arbeiten außerhalb der
Kanzlei und erreichen eine nur intern freigegebene Staff-Subdomain nicht. Früher
kopierte Links beginnen noch mit der Staff-Adresse und gelten 14 Tage; der
Kanzleiprozess bedient sie unter beiden Adressen.

### 4.1 n8n

n8n kann als lokaler Compose-Service laufen oder separat betrieben werden. In
Produktion erhält die UI/API immer einen eigenen VHost. Dabei vier Adressen
getrennt behandeln:

| Adresse             | Beispiel                                                    | Sichtbarkeit                                     |
| ------------------- | ----------------------------------------------------------- | ------------------------------------------------ |
| Instanz-UI          | `https://n8n.kanzlei.example.de`                            | Browserzugriff für berechtigte Workflow-Admins   |
| Management-API      | `https://n8n.kanzlei.example.de/api/v1`                     | App → n8n über den bekannten öffentlichen VHost  |
| Webhook-Präfix      | `https://n8n.kanzlei.example.de/webhook`                    | öffentlicher technischer Präfix/Legacy           |
| Exakte Workflow-URL | `https://n8n.kanzlei.example.de/webhook/taxtronik-anfragen` | App/Worker → genau ein veröffentlichter Workflow |

Für neue Konfigurationen werden die exakten Production-URLs in TaxTronik pro
Workflow gespeichert. Der globale Wert ist nur ein Legacy-Fallback und bleibt
bei neuen Installationen leer:

```env
# Nur befristet für Outbound-Bestandsmigrationen:
N8N_WEBHOOK_BASE_URL=https://n8n.kanzlei.example.de/webhook
# Globaler Callback-Migrationspfad bleibt standardmäßig unsichtbar:
N8N_LEGACY_CALLBACKS_ENABLED=false
# Pflicht, sobald die Legacy-URL oder das Callback-Flag aktiv ist (mind. 32 Zeichen):
N8N_HMAC_SECRET=<starkes zufälliges Secret>
```

Beim Import materialisiert TaxTronik das separat gespeicherte Feld
**TaxTronik-Adresse aus n8n** als App-Basis
(`__TAXTRONIK_API_URL__`) und die tenantgebundene Callback-Key-ID
(`__TAXTRONIK_CALLBACK_KEY_ID__`) automatisch in den ausgewählten
Workflow-Vorlagen. Die App-Basis muss aus dem n8n-Container erreichbar sein;
für den Betriebsmodus `BUNDLED` ist in Produktion `http://app:3000` der
Standard. Im lokalen Dev-Stack, in dem die App auf dem Host läuft, ist es
`http://host.docker.internal:3000`. Externe oder Cloud-Instanzen verwenden die
aus ihrer Laufzeit erreichbare Staff-/API-Subdomain. Das Feld ist bewusst
unabhängig von `NEXTAUTH_URL` und der n8n-Browser-URL. Neue n8n-Callbacks gehen
nur auf
`/api/integrations/n8n/v1/*` und verwenden das tenantgebundene
Callback-Credential aus Key-ID, Bearer-Token und minimalen Scopes. Die
Legacy-HMAC-Endpunkte `/api/n8n/*` antworten default-off mit `404`. Nur für eine
befristete Bestandsmigration dürfen sie mit
`N8N_LEGACY_CALLBACKS_ENABLED=true` und starkem HMAC-Secret aktiviert werden.
Beide Pfade bedient nur der Kanzleiprozess; das Mandantenportal hat auch keinen
Netzweg zu n8n.

Das Bearer-Token selbst gehört als
`Authorization: Bearer <token>` in ein n8n-Credential vom Typ
**Generic Header Auth**, nicht in Importfelder oder Workflow-JSON. Der
mitgelieferte Container blockiert `$env`-Zugriffe aus Nodes; die
Vorlagen benötigen auch keine editionsabhängigen `$vars` und bleiben
damit Community-kompatibel.

Die n8n-UI/API benötigt einen eigenen VHost; sie darf nicht unter der
Portal-Subdomain veröffentlicht werden. Für den Compose-Service setzt
`N8N_HOST=n8n.kanzlei.example.de` und
`N8N_WEBHOOK_URL=https://n8n.kanzlei.example.de/` die von n8n
angezeigte externe Webhook-Basis. Hinter einem Proxy zusätzlich die
vertrauenswürdigen Proxy-Hops und `X-Forwarded-For`,
`X-Forwarded-Host` sowie `X-Forwarded-Proto` korrekt
konfigurieren. Anleitung:
[n8n Webhook URL hinter Reverse Proxy](https://docs.n8n.io/hosting/configuration/configuration-examples/webhook-url/).

Auch wenn App und n8n dasselbe Compose-Netz nutzen, speichert TaxTronik die von
n8n angezeigte öffentliche Production-URL. `http://n8n:5678` bleibt der interne
Upstream des Reverse-Proxys und wird nicht als Public API, Webhook-Präfix oder
Workflow-Ziel in das ACP übernommen. Pfad und Workflow müssen identisch sein;
HMAC verschlüsselt den Payload nicht.

Der optionale n8n-API-Key dient nur der Workflow-Verwaltung. Er ist weder das
Outbound-`N8N_HMAC_SECRET` noch das tenantgebundene Callback-Token.
API-Zugriff bevorzugt intern halten und auf minimale Workflow-Scopes
begrenzen.

### 5. Firewall (optional)

Bei einem Setup mit Staff-Surface nur intern:

```
staff.kanzlei.example.de   → nur aus 192.168.x.x erreichbar
portal.kanzlei.example.de  → öffentlich erreichbar (über Reverse-Proxy)
```

Realisierung am Reverse-Proxy oder in der Firewall — taxtronik selbst
hat keine IP-basierte Zugriffssteuerung (bewusst, weil das Reverse-Proxy-
Verantwortung ist).

## Umstieg von einem Webdienst

Frühere Versionen bedienten beide Oberflächen mit einem Prozess, auch unter einer
gemeinsamen Adresse. `./taxtronik update` legt den zweiten an. Was das Update außer der
Portaladresse verlangt, steht in
[release.md, Abschnitt 2.4](release.md#24-einmaliger-umstieg-von-v021). Fehlt die eigene
Adresse, fragt das Update im Terminal danach. Ohne Terminal oder bei belegtem Port bricht
es vor Migration und Containerwechsel ab, der laufende Stand bleibt in Betrieb. Dann `.env`
berichtigen und `./taxtronik update` wiederholen.

1. Eigenen DNS-Namen und ein Zertifikat für das Portal einrichten,
   `PORTAL_PUBLIC_URL` in `.env` eintragen. `PORTAL_COOKIE_DOMAIN` leeren oder auf
   genau diesen Host setzen. Lief beides unter einer Adresse, bleibt sie die der
   Kanzlei (`NEXTAUTH_URL`), sonst gelten registrierte Sicherheitsschlüssel nicht
   mehr.
2. Port 3001 auf dem Server frei halten oder `PORTAL_BIND_PORT` setzen. Belegt ist er auch,
   wenn die Kanzlei dort lauscht: Die Compose-Datei von `v0.2.1` nannte `APP_BIND_PORT=3001`
   als Ausweichport.
3. Nur mit eigenem Reverse-Proxy: den VHost des Portals **vor** dem Update auf
   Port 3001 stellen und Port 3000 als Ersatz eintragen. Der alte Prozess bedient
   das Portal, bis der neue läuft. In nginx ist es die auskommentierte
   `backup`-Zeile der Vorlage, in Caddy:

   ```caddy
   reverse_proxy 127.0.0.1:3001 127.0.0.1:3000 {
     lb_policy first
     fail_duration 10s
   }
   ```

   `nginx -t` prüft nur die Datei. Ob der laufende nginx sie beim Neuladen übernommen
   hat, zeigt sein Fehlerprotokoll: Bei `[emerg]` gilt weiter die alte Konfiguration.

   Zeigt der Portal-VHost nach dem Update weiter nur auf Port 3000, sehen Mandanten
   eine 404-Seite. Mit `TRUST_PROXY_REQUIRED=true` gilt dann auch das Update als
   fehlgeschlagen; ohne diese Angabe warnt es nur.

4. Bei Images aus der Registry die neue Version in `.env` als `TAXTRONIK_VERSION`
   eintragen, dann `./taxtronik update` ausführen. Fehlende Schlüssel erzeugt es
   selbst. Kanzlei, Portal, Worker und n8n stehen still, solange die Migrationen
   laufen; danach wechseln beide Prozesse gemeinsam.
5. Den Ersatz auf Port 3000 wieder entfernen.

Danach melden sich Mandanten neu an, weil das Portal einen eigenen
Sitzungsschlüssel hat, und abonnieren ihren Kalender neu.

Auch die Kanzlei meldet sich einmal neu an, wenn das Update zu Beginn nach
`STAFF_COOKIE_DOMAIN` fragt. Das tut noch die alte CLI, im Terminal und nur bei leerem
Wert; Enter übernimmt den Host, und damit heißt das Sitzungscookie anders
([Cookies](#cookies)). Ohne diese Frage bleiben die Sitzungen gültig. Wer während des
Updates eine Seite öffnet, meldet sich gegebenenfalls ebenfalls neu an: Ohne Datenbank
gilt keine Sitzung. Die neue CLI setzt die beiden Cookie-Domains nicht mehr.

**Rollback:** Das Update enthält Migrationen. Der Rückweg führt deshalb über das
Backup von vor dem Update
([Rollback über Migrationen hinweg](disaster-recovery.md#92-rollback-über-migrationen-hinweg-letzte-option)).
`./taxtronik rollback` auf eine Version mit nur einem Webdienst entfernt dabei den
Container `taxtronik-portal`. Das verwaltete Traefik stellt seine
Routen selbst um. Der eigene Proxy muss die Portaladresse wieder an Port 3000
leiten; mit dem Ersatz aus Schritt 3 geschieht das von allein.

## Cookies

Die Sitzungscookies heißen je Oberfläche verschieden und gelten nur für den
eigenen Host.

**Cookie-Präfix-Logik** (`apps/web/src/server/auth/session-cookie.ts`): In
Production ohne Cookie-Domain tragen die Session-Cookies das `__Host-`-Präfix
(Browser erzwingen Secure + `Path=/` + kein Domain-Attribut — kein
Überschreiben durch Subdomains). Mit gesetzter `STAFF_COOKIE_DOMAIN` /
`PORTAL_COOKIE_DOMAIN` heißen sie
`__Secure-taxtronik_*_session`, weil `__Host-` kein Domain-Attribut erlaubt.
Im Dev (HTTP) bleibt der unpräfixte Name `__taxtronik_*_session`.
