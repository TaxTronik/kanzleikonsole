# Tenancy-Modell und Tenant-Isolation

Stand: 2026-10-06

Dieses Dokument klärt die Tenant-Trennung in taxtronik — was die DB-Schicht
garantiert, was die App-Schicht beitragen muss und welche Designkompromisse
das aktuelle Multi-Tenant-Verhalten einschränken.

---

## Designentscheidung: On-Premise-Single-Tenant first

taxtronik ist primär für **On-Premise-Installationen einer einzelnen
Steuerberater-Kanzlei** konzipiert. Multi-Tenant-Hosting (SaaS, mehrere
Kanzleien auf einer Installation) ist technisch möglich, aber an mehreren
Stellen mit eingeschränktem Funktionsumfang:

| Pfad              | Verhalten                                                                                                                                                                                                                                                  | Single-Tenant                       | Multi-Tenant                                                                                                    |
| ----------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| Magic-Link-URL    | `NEXTAUTH_URL` ist global                                                                                                                                                                                                                                  | ✓                                   | ✗ Alle Kanzleien teilen sich eine URL                                                                           |
| `TaxNewsItem`     | Cache ohne `tenant_id` (S-3)                                                                                                                                                                                                                               | ✓ Geteilter Feed-Cache spart Worker | ⚠ Tenants sehen denselben Cache (jeder filtert per `source IN active_urls`, aber DB-direkt-Zugriff sieht alles) |
| Subdomain-Tenancy | `extractTenantSlug` in [`proxy.ts`](../../apps/web/src/proxy.ts) ist implementiert                                                                                                                                                                         | ungenutzt                           | aktiv                                                                                                           |
| Update-Manifest   | Eine globale Signatur, ein globaler Public-Key                                                                                                                                                                                                             | ✓                                   | ✓ — aber Update-Schritt erfordert dann Operator-Koordination                                                    |
| n8n-Callbacks v1  | Key-ID löst serverseitig genau eine `N8nConnection`/einen Tenant auf; separater Bearer-Token und minimale Scopes, übergebene `tenantId`-Werte werden abgelehnt                                                                                             | ✓                                   | ✓ — tenantgebundener Standardpfad                                                                               |
| n8n-Legacy-HMAC   | Default-off (`N8N_LEGACY_CALLBACKS_ENABLED=false`, `N8N_WEBHOOK_BASE_URL` leer); ein globales `N8N_HMAC_SECRET` ist nur beim befristeten Callback- oder Outbound-Opt-in aktiv, nicht tenantgebunden und dann produktiv mit mindestens 32 Zeichen erzwungen | ⚠ Nur dokumentierter Migrationspfad | ✓ Im Default; ausschließlich workflow-spezifische Ziele und `/api/integrations/n8n/v1/*` nutzen                 |

> **Empfehlung für Operator**: Wenn der Use-Case Multi-Tenant erfordert,
> Installation pro Kanzlei separieren (eigene Docker-Compose, eigene
> DB-Instanz). Das ist auch berufsrechtlich (§ 203 StGB Mandatsgeheimnis)
> die sauberere Trennung.

## Tenant-Trennung — drei Verteidigungslinien

### 1. Postgres Row-Level Security (RLS)

- Jede mandantenbezogene Tabelle hat eine RLS-Policy `tenant_id = (SELECT app.current_tenant_id())`.
- Die App-Rolle (`taxtronik_app`, ohne BYPASSRLS) sieht ohne gesetzten
  Session-Context **nichts**. Vergessene Tenant-Filter sind so DB-seitig
  abgefangen.
- Das Mandantenportal verbindet als `taxtronik_portal`. Für diese Rolle gibt es nur
  Mandantenkontakt oder Gast, nie Personal oder System, und Rechte nur an einzelnen
  Tabellen und Spalten ([ADR 0027](../adr/0027-portal-eigener-prozess.md)).

### 2. `withTenantContext` / `withSystemContext`

- App-Code nutzt diese Wrapper aus `@taxtronik/db`, um den RLS-Context
  innerhalb einer Transaktion zu setzen.
- Worker-Jobs mit bekanntem Tenant nutzen ebenfalls `withSystemContext` über
  die App-Rolle (S-01), für Kerne mit eigenem DB-Parameter
  `systemContextClient` aus `apps/worker/src/tenant-context.ts`.
  `withWorkerTenantContext` (Owner-Transaktion mit SYSTEM-Variablen, ohne RLS)
  bleibt begründeten Owner-Pfaden vorbehalten.

### 3. Application-Layer-Filter (`tenantId: session.user.tenantId`)

- Jede Query passt explizit `WHERE tenant_id = ?` — Defense-in-Depth.

## `prismaOwner` (BYPASSRLS) — kontrollierter Einsatz

`prismaOwner` aus `@taxtronik/db/owner-client` (T-1) hat **BYPASSRLS** und ist
für Pfade gedacht, die RLS nicht sinnvoll nutzen können. Der Barrel
`@taxtronik/db` exportiert ihn nicht; der App-Client verbindet ausschließlich
über `DATABASE_APP_URL` und fällt in keiner Umgebung auf `DATABASE_URL` zurück.

1. **Cross-Tenant-Verifikation** — z. B. `pnpm verify:chain`.
2. **System-Wartung** — Backup-Runner, Reconcile-Worker.

Über die App-Rolle laufen seit Ende Dezember 2026 Anmeldung und Sitzung des
Personals, Anmeldung per Link, Kalenderabo, Vollmachtssignatur, Anmeldeseite,
Audit-Prüflink, n8n-Rückrufe, n8n-Outbox,
Upload-Journal und der Backup-Knopf. Was vor dem Tenant-Kontext nötig ist,
liefern einzelne SECURITY-DEFINER-Funktionen, die nur ohne Kanzlei und Person
im Kontext antworten (`withEmptyContext`, `app.assert_empty_context`); alles
Weitere läuft im Kontext des Kontos oder als SYSTEM der Kanzlei. Die
GwG-Selbstauskunft nennt der Datenbank nur den Hash ihres Tokens
(`withGwgInviteContext`); Kanzlei und Mandant bestimmen die Funktionen
`app.gwg_guest_*` (GWG-SELF-ONBOARDING-001).

**Aktuelle Verwendung** (Stand 2026-12-29): Seiten, Routen und Actions des Webs
erreichen den Owner-Client nicht, auch nicht über Zwischenmodule und Pakete
(`apps/web/src/app/__tests__/prisma-client-guard.test.ts`). Ihn nutzen vier
Kommandozeilenprogramme in `apps/web` (Backup, Restore, Auditmigration, Demodaten)
und 44 Dateien in `apps/worker`. Jede ist ein expliziter Code-Pfad ohne RLS-Schutz
und muss eigenverantwortlich tenantId-filtern. In den Worker-Jobs mit
Mandantendaten liest der Owner-Client seit der S-01-Folgearbeit nur noch die
mandantenübergreifende Tenant- beziehungsweise Kandidatenliste; die
verbleibenden Owner-Pfade nennt das Threat Model
(`docs/assurance/threat-model.md`, Datenbankrollen).

**Datenbankrolle** (S-01, [ADR 0002](../adr/0002-rls-und-app-level-tenancy.md)):
Im Worker verbindet `prismaOwner` als `taxtronik_owner` — BYPASSRLS,
aber kein Superuser. Kanzlei (`app`) und Portal haben diese Verbindung nicht; ihr
Start bricht ab, wenn `DATABASE_URL` gesetzt ist. Die Rolle darf nur Daten lesen und schreiben; DDL,
TRUNCATE, `COPY … PROGRAM`, Rollenverwaltung und das Abschalten von Triggern
sind ihr verwehrt, die Hash-Chain-Tabellen sind für sie append-only. Den
Superuser `taxtronik` nutzen nur der `migrate`-Container und die
Einmal-Container der Operator-CLI (Backup vor Migrationen, Restore). Braucht ein
neuer Owner-Pfad mehr als DML, gehört das Recht als gezielter Grant oder als
SECURITY-DEFINER-Funktion in eine Migration; der Rechtetest
`packages/db/src/__tests__/owner-role-privileges.test.ts` hält die Grenzen
fest.

### Code-Review-Checkliste für neue prismaOwner-Nutzung

- [ ] Gibt es einen handfesten Grund, nicht `withTenantContext` zu nehmen?
      (Login-Pfad, System-Job, expliziter Cross-Tenant-Use-Case)
- [ ] Falls Tenant-Scope: ist `tenantId` explizit in der `where`-Klausel?
      Mehrere `findMany`-Aufrufe in derselben Funktion sollten alle den
      gleichen Tenant filtern.
- [ ] Ist der Pfad in [`audit_log`](../../packages/db/prisma/schema.prisma)
      erkennbar (`actor_type=SYSTEM` oder `actor_id` gesetzt)?

### Geplante Härtung (Roadmap, nicht im MVP)

- **Tenant-Context-Required-Type**: `prismaOwner` returnt einen Typ, der
  nur über `assertCrossTenantUseCase('reason')`-Wrapper aufrufbar ist —
  zwingt Begründung im Code.

## Code-Duplikations-Ausgangspunkt SSRF/Crypto/Fetcher

Vorher gab es zwei parallele Kopien von SSRF-Guard, safeFetch und Crypto
in Web + Worker. Konsolidiert (Round 12):

- `@taxtronik/http-utils` — assertPublicHost, safeFetch (von H1/N1/N6)
- `@taxtronik/crypto` — secret-box v3 mit Schlüsselbund und Kontextbindung
  (S-08; v1/v2 nur lesend, M-1)
- `@taxtronik/db` — prismaOwner-Singleton (Unterpfad `owner-client`) + tenant-context (T-1)

Der RSS-Fetcher ist inzwischen ebenfalls in `@taxtronik/rss` konsolidiert.
Web und Worker verwenden damit dieselbe URL-Prüfung, DNS-Pinning-,
Größenlimit- und Parser-Implementierung. Für tenantkonfigurierbare Feed-URLs
gilt die strikte Public-URL-Policy; die globale Infrastruktur-Allowlist kann
sie nicht auf interne Ziele umlenken.
