# ADR 0002 — Doppelte Verteidigung: RLS + App-Level-Tenancy

**Status**: Akzeptiert; Rollenmodell am 2026-10-06 präzisiert (Review-Befund S-01); Nachtrag 2026-12-29 zu Kanzlei und Portal als Vorschlag
**Datum**: 2026-05-10 · aktualisiert 2026-12-29

## Kontext

taxtronik verarbeitet Mandantendaten unter § 203 StGB (Steuergeheimnis).
Eine vergessene `where { tenantId }`-Klausel in einer Prisma-Query wäre
ein Strafbestand, nicht „nur" ein Bug. Reine App-Level-Filter sind
fragil gegenüber Refactorings, Copy-Paste-Fehlern und vergessenen Joins.

Reine Postgres-RLS ist robuster, aber:

- Prisma kennt RLS-Kontext nicht nativ.
- Pagination/Joins/Performance sind ohne explizite App-Filter unbequem.
- Lese-Pfade ohne RLS-Kontext (z. B. CLI, Worker-System-Jobs) müssen
  möglich sein.

## Entscheidung

**Beide Schichten gleichzeitig**:

1. **App-Level**: jede Domain-Operation läuft durch `withTenantContext(ctx, tx => ...)`
   (`packages/db/src/tenant-context.ts`). Der Wrapper
   - öffnet eine Prisma-Transaktion,
   - setzt `app.current_tenant_id`, `app.current_actor_id`, `app.current_actor_type`
     via `set_config(_, _, true)`,
   - übergibt einen Tx-Client an den Callback.

2. **Postgres-RLS**: jede tenant-scoped Tabelle hat `ENABLE ROW LEVEL SECURITY`
   plus eine Policy `tenant_id = (SELECT app.current_tenant_id())`. Die Funktion
   liegt im Schema `app` und liest die Session-Variable; als Unterabfrage läuft sie
   einmal je Anweisung (seit 2026-12-28).

3. **Rollenmodell** (präzisiert 2026-10-06, Review-Befund S-01):
   - `taxtronik` ist Superuser und Eigentümer aller Objekte. Ihn nutzen nur
     die Postgres-Initialisierung, der `migrate`-Container (DDL, Grants) und
     die Einmal-Container der Operator-CLI (Backup vor Migrationen, Restore,
     `psql`).
   - `taxtronik_app` (`DATABASE_APP_URL`, ohne BYPASSRLS) bedient den
     App-Client: `withTenantContext`/`withSystemContext`, RLS greift.
   - `taxtronik_owner` (`DATABASE_URL` von app und worker) bedient den
     Owner-Client `prismaOwner`: BYPASSRLS für Pfade ohne Tenant-Kontext, aber
     ohne SUPERUSER, CREATEDB, CREATEROLE und REPLICATION. Die Rolle darf Daten
     lesen und schreiben (SELECT/INSERT/UPDATE/DELETE, Sequenzen, dieselben
     EXECUTE-Rechte wie die App-Rolle), aber keine DDL, kein TRUNCATE, kein
     `COPY … PROGRAM` und keine Trigger abschalten. `audit_log`, `audit_seal`
     und `audit_anchor` darf sie nur lesen und anfügen, `audit_archive` nicht
     löschen, `_prisma_migrations` nur lesen. Was bisher stillschweigend am
     Superuser hing, kapselt eine SECURITY-DEFINER-Funktion mit festem
     `search_path` (`app.purge_tax_deadline_request_links`).
   - `taxtronik_drill` (`DATABASE_DRILL_URL`, nur worker) legt für den
     monatlichen Restore-Drill Wegwerf-Datenbanken an (CREATEDB + BYPASSRLS)
     und hat in der Produktiv-DB keine Tabellenrechte.

   Rechte und Default-Privilegien vergibt die Migration
   `20261006160000_owner_role_least_privilege`; LOGIN und Passwörter setzt die
   Operator-CLI aus `.env` (`TAXTRONIK_OWNER_PASSWORD`,
   `TAXTRONIK_DRILL_PASSWORD`). `./taxtronik doctor` meldet eine fehlende oder
   falsch konfigurierte Rolle und einen Superuser in der Verbindung von app
   oder worker als Fehler.

### Nachtrag 2026-12-29: Kanzlei und Portal (Vorschlag)

Kanzlei (`app`) und Mandantenportal (`portal`) sind zwei Prozesse aus einem Image
([ADR 0027](0027-portal-eigener-prozess.md)). Das ändert das Rollenmodell:

- `taxtronik_portal` (`DATABASE_APP_URL` des Portals) bedient Mandanten und Gäste. Die
  Datenbank erkennt sie an der Anmeldung: Personal und Systemprozess kann sie nicht sein,
  gleich welchen Kontext sie setzt. Rechte bekommt sie einzeln je Tabelle, Spalte und
  Funktion (`packages/db/src/testing/portalrechte.ts`), Default-Privilegien nicht; Neues ist
  für das Portal zu. Schritte, für die sonst Systemrechte nötig wären, sind Funktionen für
  genau einen Schritt. LOGIN und Passwort setzt die Operator-CLI
  (`TAXTRONIK_PORTAL_PASSWORD`).
- `taxtronik_owner` (`DATABASE_URL`) nutzt nur noch der Worker. Weder Kanzlei noch Portal
  haben eine Verbindung mit BYPASSRLS; das Umgebungsprofil bricht ihren Start ab, wenn
  `DATABASE_URL` gesetzt ist. Was vor dem Tenant-Kontext nötig ist, liefern einzelne
  Datenbankfunktionen.
- Vor der Anmeldung sucht das Portal kein Konto. Es legt für jede Adresse denselben Auftrag
  ab; Kontensuche, Token und Versand gehören dem Worker. Links, Sitzungen und Kalenderabos
  öffnet die Datenbank über Funktionen, die nur einen vollständigen Hash oder Kontakt und
  Version annehmen.
- An Vollmachten hat das Portal kein Recht. Es nennt den Hash des Linktokens und bekommt
  Inhalt oder Dokument genau dieser Vollmacht. Den Code erzeugt und versendet der Worker;
  hinterlegen darf ihn keine Webrolle. Zählen und Vergleichen sind zwei Transaktionen, damit
  ein Prozess nicht vergleichen und zurückrollen kann.
- Bei fibu und Tax-CMS haben Kanzlei und Portal je eigenes Token und eigenen Schlüssel. Der
  des Portals bestätigt nur Mandantenkontakte, das prüft der Dienst; an einen Mandanten
  gebunden ist er nicht.

Verworfen:

- weitere Policies nach Akteurart, weil der Prozess die Akteurart selbst setzt;
- Rechte auf ganze Tabellen, weil sie Vermerke und Prüfwerte öffnen;
- eine Funktion, die dem Portal die Kontodaten zu einer Adresse gibt, weil sie Konten verrät;
- den Code im Portal zu erzeugen, weil ihn dann kennt, wer den Prozess übernimmt.

## Konsequenzen

**Positiv**

- Vergessener App-Filter wird durch RLS abgefangen — App-Role sieht NICHTS,
  wenn Tenant-Kontext fehlt (statt fremder Daten zu leaken).
- Vergessene RLS-Policy auf neuer Tabelle wird durch CI-Cross-Tenant-Test
  erkannt (siehe Verifikation).
- System-Pfade mit bekanntem Tenant können `withSystemContext(tenantId, ...)`
  nutzen — derselbe Mechanismus über die App-Rolle (z. B. GwG-Onboarding,
  Worker-Job `expansion`).
- Codeausführung oder SQL-Injection auf einem Owner-Pfad führt nicht mehr zur
  Kontrolle über den Datenbankcluster: keine Schemaänderung, keine
  Rechteausweitung, keine Shell auf dem DB-Server (`COPY … PROGRAM`), keine
  Abschaltung der Audit-Trigger.

**Negativ**

- Mandantenübergreifende Tenant-Listen, die Zustellung der Mail-Outbox und die
  Wartungsjobs des Workers laufen weiter über den Owner-Client. Über diese Pfade
  erreicht ein Angreifer weiterhin alle Mandantendaten (BYPASSRLS); vor
  fehlenden Tenant-Filtern schützt hier nur der Code. Seit der S-01-Folgearbeit
  laufen die mandantenbezogenen Worker-Jobs über die App-Rolle
  (`withSystemContext`), seit dem Nachtrag vom 2026-12-29 auch alle Webpfade
  über App- oder Portalrolle; die verbleibenden Owner-Pfade und das Restrisiko
  führt das Threat Model
  (`docs/assurance/threat-model.md`, Datenbankrollen).

- Jede DB-Operation MUSS durch den Wrapper. Direkter `prisma.x.findMany()`
  ohne Wrapper liefert leeres Ergebnis (für die App-Role) — anfangs irritierend,
  langfristig sicher.
- Pro DB-Aufruf eine Transaktion (auch lesend). Performance-Overhead messbar
  bei Hot-Paths — Mitigation: Batching im Server-Code, nicht Aufgabe der DB.

## Alternativen

- **Nur App-Level**: verworfen — zu fragil, § 203 StGB.
- **Nur RLS**: verworfen — Pagination/Joins zu unbequem, kein expliziter
  Schutz vor falschem Cross-Tenant-Lookup.
- **Schema pro Mandant**: verworfen — Migrations-Hölle, skaliert nicht;
  unsere Multi-Tenancy ist ohnehin meist 1:1 (On-Prem pro Kanzlei).
- **Owner-Verbindung als Superuser** (Stand bis 2026-10-06): verworfen nach
  Review-Befund S-01 — eine Lücke auf einem Owner-Pfad bedeutete volle
  Kontrolle über den Cluster.
- **Alle Owner-Pfade sofort auf die App-Rolle**: nicht in einem Schritt
  möglich (Login vor dem Tenant-Kontext, mandantenübergreifende Wartung);
  mandantenbezogene Worker-Jobs und Callbacks schrittweise auf
  `withSystemContext` umzustellen bleibt ein Folgepunkt.
- **Eigene Backup-Rolle für `pg_dump`**: verworfen — `pg_dump` braucht nur
  SELECT und BYPASSRLS, beides hat `taxtronik_owner`; der Dump ist mit dem des
  Superusers identisch.
- **CREATEDB für die Owner-Rolle** (Restore-Drill): verworfen — die eigene
  Rolle `taxtronik_drill` hat keine Rechte in der Produktiv-DB.

## Verifikation

Pflicht-Test in CI (`packages/db/src/__tests__/rls-cross-tenant.test.ts`,
folgt in Iter. 1):

> Öffne zwei Sessions mit unterschiedlichen `tenant_id`. Versuche aus Session A
> auf Daten von Tenant B zuzugreifen (`SELECT`, `INSERT`, `UPDATE`). Erwartung:
> SELECT liefert leer, INSERT/UPDATE liefert Constraint-Violation.

Test MUSS rot werden, wenn auf einer neuen Tabelle die RLS-Policy vergessen wurde.
