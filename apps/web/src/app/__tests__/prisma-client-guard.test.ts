// =============================================================================
// DB-Guard: jede PrismaClient-Instanz im Monorepo ist bewusst freigegeben
//
// Hintergrund (Security-Review, § 203 StGB): Der App-Request-Pfad MUSS über
// den RLS-gefilterten App-Client (packages/db app-client.ts → resolveAppDatasourceUrl
// → withTenantContext) laufen. Ein frei im Code instanziierter `new PrismaClient`
// kann versehentlich die Owner-Verbindung (BYPASSRLS) nutzen oder den
// Tenant-Kontext-Wrapper umgehen — beides hebelt die Mandantentrennung aus.
//
// Dieser Test scannt apps/ und packages/ nach `new PrismaClient` und vergleicht
// die Treffer mit einer Allowlist bewusst freigegebener Stellen. Taucht eine
// NEUE Datei auf, schlägt der Test an und zwingt zur Entscheidung:
//   - Owner-/System-Client (Migration, Worker-Job, Backup, Seed, Test)?
//     → mit Begründung in ALLOWED_PRISMA_CLIENT_FILES eintragen.
//   - App-Request-Pfad? → KEIN eigener Client. prisma + withTenantContext
//     aus @taxtronik/db verwenden.
// =============================================================================

import { readdirSync, readFileSync, type Dirent } from 'node:fs';
import { join, relative, resolve, sep } from 'node:path';
import { describe, it, expect } from 'vitest';
import {
  importeure,
  importhuelle,
  importweg,
  kurz,
  laufzeitImporte,
  WEB_SRC,
} from '@/__tests__/importhuelle';
import { walkProductSources } from '@/__tests__/use-server-sources';

const REPO_ROOT = resolve(__dirname, '../../../../../');
const SCAN_DIRS = ['apps', 'packages'];
const SKIP_DIRS = new Set([
  'node_modules',
  '.next',
  '.turbo',
  'dist',
  'build',
  'out',
  'coverage',
  '.git',
]);
// Toleriert beliebigen Whitespace (`new  PrismaClient`, Zeilenumbruch) zwischen
// `new` und `PrismaClient`, damit ungewöhnliche Formatierung den Guard nicht
// aushebelt. PrismaClientCtor ist der Alias fuer den zentralen Interop-Adapter.
const NEEDLE = /\bnew\s+PrismaClient(?:Ctor)?\b/;
// Dieser Guard erwähnt NEEDLE in Kommentaren/Meldungen, instanziiert aber
// keinen Client — sich selbst nicht als Treffer werten.
const SELF = 'apps/web/src/app/__tests__/prisma-client-guard.test.ts';

// Bewusst freigegebene Stellen (repo-relativ, Forward-Slashes). Jede ist KEIN
// App-Request-Pfad-Client.
const ALLOWED_PRISMA_CLIENT_FILES = new Set<string>([
  // AUDIT-HASH-CHAIN-001 / ACCESS-CLIENT-MODE-001: synthetic fixtures in an
  // explicitly opted-in disposable DB; real actions use the restricted app
  // connection to prove setting/audit rollback, never a production request.
  'apps/web/src/server/settings/__tests__/settings-atomicity-db.test.ts',
  // INV-LIFECYCLE-FREEZE-001: synthetic owner fixtures and actual app actions
  // exercise payment/storno row and audit lock ordering in a disposable DB.
  'apps/web/src/server/invoicing/__tests__/invoice-concurrency-db.test.ts',
  // TCMS-SAMPLE-PROOF-001: isolated owner/app connections prove one attempt
  // reservation and exact pending-state consumption under concurrent callers.
  'packages/db/src/__tests__/los-state-consistency.test.ts',
  // RISK-ARCHIVE-SNAPSHOT-001: isolated owner fixtures and two app connections
  // exercise actual concurrent archive writers, RLS and transaction rollback.
  'packages/db/src/__tests__/risk-archive-consistency.test.ts',
  // Vertrauliche Subsumtionen: Owner legt Fixtures an, die App-Rolle prüft die
  // Dokument-Policy je Rolle und Zuweisung.
  'packages/db/src/__tests__/risk-confidential-documents.test.ts',
  // ACCESS-INTERNAL-DOCUMENT-001: Der Owner legt Personen und Dokumente an, die
  // App-Rolle prüft die Policy vertraulicher Kanzleidokumente je Rolle.
  'packages/db/src/__tests__/document-internal-confidential.test.ts',
  // ACCESS-TENANT-RLS-001: Der Owner liest den Katalog aller Funktionen mit Rechten
  // ihres Eigentümers; die Probe mit temporären Tabellen läuft als App-Rolle.
  'packages/db/src/__tests__/definer-suchpfad.test.ts',
  // DOC-UPLOAD-JOURNAL-001 (K-06): owner journals synthetic upload intents; app
  // transactions settle them per actor context and race a worker-style claim.
  'packages/db/src/__tests__/storage-upload-intent.test.ts',
  // TAX-DEADLINE-AUTOREQUEST-001: isolated owner fixtures plus competing app
  // transactions prove materialization/configuration ordering against PostgreSQL.
  'packages/db/src/__tests__/tax-deadline-materialize-consistency.test.ts',
  // TAX-DEADLINE-AUTOREQUEST-001 (P-14): Owner-Fixtures in einem frischen Tenant; die
  // App-Rolle führt den mandantenbezogenen Web-Lauf unter RLS aus und vergleicht ihn.
  'packages/db/src/__tests__/tax-deadline-materialize-client-scope.test.ts',
  // ACCESS-CLIENT-MODE-001: Owner erzeugt isolierte Mandantenfixtures; die
  // separate App-Rolle prüft echte Seitenabfrage, OPEN/RESTRICTED und RLS.
  'apps/web/src/server/auth/__tests__/invoice-selection-db.test.tsx',
  // ACCESS-CLIENT-MODE-001: Owner-Fixtures in einem frischen Tenant; die App-Rolle
  // vergleicht Relationsfilter und frühere NOT-IN-Liste unter echter RLS (P-09).
  'apps/web/src/server/auth/__tests__/client-access-filter-db.test.ts',
  // TCMS-NACHWEIS-001 / MAIL-OUTBOX-001: Superuser-Fixtures in frischen
  // Tenants; jede Schutzregel der Tax-CMS-Tabellen einzeln, Trigger nur in
  // zurückgerollten Transaktionen abgeschaltet, die App-Rolle unter echter RLS.
  'packages/db/src/__tests__/tcms-db-regeln.test.ts',
  // ACCESS-TENANT-RLS-001: Prüfhilfen für Datenbankfehler gegen echte
  // Fehler des Owner-Clients; ein Tenant nur in einer zurückgerollten Transaktion.
  'packages/db/src/__tests__/db-fehler.test.ts',
  // Prüfhilfe für Sperrtests: Zwei Owner-Verbindungen warten aufeinander über eine
  // Advisory-Sperre; keine Tabelle, kein Tenant.
  'packages/db/src/__tests__/sperren.test.ts',
  // ACCESS-CLIENT-MODE-001 (TCMS Stufe 2): Owner-Fixtures in frischen Tenants; die
  // App-Rolle bildet Sitzungen unter echter RLS auf TCMS-Akteure ab.
  'apps/web/src/server/tcms/__tests__/akteur-db.test.ts',
  // TCMS-AKTEUR-001 (TCMS Stufe 3): Owner-Fixtures in frischen Tenants; die App-Rolle
  // löst Namen und prüft Personen und Mandantenanker unter echter RLS (Opt-in).
  'apps/web/src/server/tcms/__tests__/namen-personen-db.test.ts',
  // TCMS-AKTEUR-001 (TCMS Stufe 3): Opt-in-Lauf gegen einen laufenden TCMS-Dienst; der
  // Owner legt einen Tenant mit den Demo-UUIDs an und löscht ihn wieder, die Seiten
  // lesen über withTenantContext der App.
  'apps/web/src/server/tcms/__tests__/oberflaechen-live.test.tsx',
  // YEAR-END-CAMPAIGN-001 (P-19): Owner-Fixtures in einem frischen Tenant; die App-Rolle
  // führt Rollout-Action und Übersichtsabfragen unter Triggern und RLS aus.
  'apps/web/src/server/workflows/__tests__/year-end-db.test.ts',
  // ACCESS-CLIENT-MODE-001 (P-20): Owner-Fixtures in einem frischen Tenant; die App-Rolle
  // vergleicht Monats-groupBy und frühere Zählung über findMany unter echter RLS.
  'apps/web/src/server/tax-deadlines/__tests__/day-groups-db.test.ts',
  // TAX-CONTROL-STATUS-001: Owner-Fixtures in einem frischen Tenant; ein eigener App-Client
  // mit Query-Log zählt die Abfragen des Kontrollbuchs unter RLS und liest ihren Plan.
  'apps/web/src/server/fristen/__tests__/kontrollbuch-zaehlung-db.test.ts',
  // DOC-PORTAL-SHARING-001 (P-18): Owner-Fixtures in einem frischen Tenant; die App-Rolle
  // führt die Dokument-Bulk-Actions unter RLS, Triggern und Audit-Lock aus.
  'apps/web/src/app/staff/(protected)/documents/__tests__/bulk-actions-db.test.ts',
  // DOC-VERSION-IMMUTABILITY-001 (K-03): Owner-Fixtures und Upload-Journal in einem frischen
  // Tenant; die App-Rolle führt den Retag-Service unter RLS, Triggern und Audit-Lock aus.
  'apps/web/src/server/documents/__tests__/retag-db.test.ts',
  // POA-LIFECYCLE-001 (K-03): Owner-Fixtures in einem frischen Tenant; die App-Rolle führt
  // Anlage, Versand und Widerruf der Vollmachten-Services unter RLS und PoA-Triggern aus.
  'apps/web/src/server/poa/__tests__/poa-services-db.test.ts',
  // AUDIT-HASH-CHAIN-001 (K-03): Owner-Fixtures in einem frischen Tenant; die App-Rolle führt
  // Routen-, Zustellungs- und Reset-Services der n8n-Einstellungen unter RLS aus.
  'apps/web/src/server/n8n-settings/__tests__/n8n-settings-db.test.ts',
  // GWG-IDENTIFICATION-EVIDENCE-001 / GWG-RISK-REVIEW-001 (K-03): Owner-Fixtures in einem
  // frischen Tenant; die App-Rolle führt die GwG-Services unter RLS, Triggern und Lock aus.
  'apps/web/src/server/gwg/__tests__/services-db.test.ts',
  // ACCESS-TENANT-RLS-001: Owner legt Zeilen eigener Kanzleien an und belegt, dass der
  // Aufräumhelfer der Suiten nur diese löscht. Kein Request-Pfad.
  'packages/db/src/__tests__/audit-aufraeumen.test.ts',
  // Fachkatalog: REMINDER-TICKET-001. Isolierte Owner-Fixtures und eine
  // separate App-Verbindung belegen Nummernvergabe, RLS, FK- und Archivrennen.
  'packages/db/src/__tests__/reminder-tickets.test.ts',
  // ACCESS-TENANT-RLS-001 / AUDIT-HASH-CHAIN-001: isolated restore-target
  // probes and deliberately unsafe privilege fixtures that always roll back.
  'packages/db/src/__tests__/restore-security.test.ts',
  // BACKUP-DRILL-INTEGRITY-001: Jede Dienstrolle versucht, sich an der Wegwerf-DB des Drills
  // anzumelden; Daten liest keine.
  'apps/worker/src/jobs/__tests__/backup-drill-wegwerfdb-db.test.ts',
  // ACCESS-TENANT-RLS-001: Superuser-Verbindung in eine eigene Wegwerf-DB; die
  // Restore-Abnahme prüft dort jeden älteren Migrationsstand.
  'packages/db/src/__tests__/restore-security-altstand.test.ts',
  // ACCESS-TENANT-RLS-001: Verwaltungsverbindung für das Ersetzen einer gefüllten
  // DB beim Restore, nur gegen eigene Wegwerf-Datenbanken.
  'packages/db/src/__tests__/restore-target.test.ts',
  // New workflow/notice/campaign policies are exercised with isolated owner
  // fixtures and a separate non-owner application connection.
  'packages/db/src/__tests__/workflow-expansion.test.ts',
  // WORKFLOW-DEPENDENCY-001: isolated owner fixtures and real application-role notification/period checks.
  'packages/db/src/__tests__/workflow-dependencies.test.ts',
  // WORKFLOW-LIFECYCLE-001: isolierte Owner-Fixtures und separate App-Rolle
  // beweisen konkurrierende Abschlüsse, Portaltrigger und Feedback-Atomarität.
  'packages/db/src/__tests__/workflow-lifecycle.test.ts',
  // Bestandskorrektur an n8n-Verbindung und -Routen: Der Owner legt Fixtures an und
  // führt das SQL der Migration erneut aus. Kein App-Request-Pfad.
  'packages/db/src/__tests__/n8n-bestand-migration.test.ts',
  // ACCESS-TENANT-RLS-001: Der Owner legt Ordner im alten Zustand an und führt das SQL der
  // Migration in einer zurückgerollten Transaktion erneut aus. Kein App-Request-Pfad.
  'packages/db/src/__tests__/document-folder-area-migration.test.ts',
  // Explicitly isolated expansion database: owner fixture, unchanged production services on the app role.
  'apps/web/src/server/mandate-expansion/__tests__/service-db.test.ts',
  // MAIL-INBOX-001: owner creates synthetic fixtures, app connection proves RLS.
  'packages/db/src/__tests__/mailbox-rls.test.ts',
  // AUDIT-VERIFY-ALERT-001: Owner legt Prüf-Checkpoints an; die App-Verbindung
  // belegt SELECT-only-Rechte und Mandantentrennung der Tabelle.
  'packages/db/src/__tests__/audit-verify-checkpoint.test.ts',
  // AUDIT-RFC3161-ANCHOR-001: Owner prüft nur Rechte, RLS und Policy des
  // owner-only Anchor-Leases.
  'packages/db/src/__tests__/audit-anchor-lease.test.ts',
  // AUDIT-VERIFY-ALERT-001: ausdrücklich zugeschaltete Owner-Verbindung; alle
  // Audit-/Checkpoint-Fixtures und Manipulationen werden zurückgerollt.
  'packages/evidence/src/__tests__/verify-checkpoint-db.test.ts',
  // AUDIT-RFC3161-ANCHOR-001: zugeschaltete Owner-Verbindungen belegen
  // Anker-Takt und Tenant-Sperre parallel; alle Fixtures werden zurückgerollt.
  'packages/evidence/src/__tests__/anchor-schedule-db.test.ts',
  // AUDIT-HASH-CHAIN-001: zweiter Schreiber und Kettenprüfung als Owner neben
  // der Transaktion mit festem Snapshot; Aufräumen über die Admin-Verbindung.
  'packages/evidence/src/__tests__/record-isolation-db.test.ts',
  // AUDIT-VERIFY-ALERT-001: Admin-Verbindung der DB-Suiten; legt Altbestände an und
  // entfernt committete Audit-Fixtures in einer lokalen Wegwerf-Datenbank. Kein
  // App-Request-Pfad.
  'packages/db/src/testing/admin-verbindung.ts',
  // AUDIT-VERIFY-ALERT-001: Owner legt Ketten und manipulierte Anker in frischen
  // Tenants an; die Prüfseite selbst liest als App-Rolle unter RLS.
  'apps/web/src/app/audit-verify/[token]/__tests__/page-db.test.tsx',
  // AUDIT-ARCHIVE-001: Owner legt Einträge und Archivsegmente zweier frischer
  // Tenants an; die Archivübersicht selbst liest als App-Rolle unter RLS.
  'apps/web/src/app/staff/(protected)/admin/archive/__tests__/page-db.test.tsx',
  // GOBD-VERFAHRENSDOKU-001: Owner legt Einstellungen und Sicherungsläufe in
  // frischen Tenants an; der Collector liest als App-Rolle unter RLS.
  'apps/web/src/server/compliance/__tests__/verfahrensdoku-db.test.ts',
  // AUDIT-RFC3161-ANCHOR-001: Owner legt Ketten mit gültigen und fremden Token in
  // frischen Tenants an; geprüft wird der CLI-Prozess verify:chain.
  'packages/evidence/src/__tests__/cli-verify-db.test.ts',
  // AUDIT-HASH-CHAIN-001: Verwaltungsverbindung für Manipulationsversuche an
  // Kette, Siegeln und Ankern; jeder Fall läuft in einer zurückgerollten Transaktion.
  'packages/evidence/src/__tests__/chain-tampering-db.test.ts',
  // ACCESS-CLIENT-MODE-001: Fixtures (Mandanten, Zeiteinträge, fremder Tenant)
  // für die zugriffsgefilterte Stundenauswertung.
  'apps/web/src/app/staff/(protected)/reports/__tests__/top-clients-db.test.ts',
  // MAIL-INBOX-001: Owner legt synthetische Dokumenttypen in einer stets
  // zurückgerollten Transaktion an; der echte Web-Reader belegt SQL-NULL- und
  // Typfilter. Kein App-Request-Client und kein Ersatz für den RLS-Nachweis.
  'packages/db/src/__tests__/mailbox-document-types.test.ts',
  // PORTAL-INBOX-SUBMISSION-001: Owner erzeugt isolierte Fixtures; die
  // separate App-Verbindung beweist Kontakt-, Staff-, RLS- und Write-only-Grenzen.
  'packages/db/src/__tests__/portal-inbox-rls.test.ts',
  // ACCESS-SEARCH-SCOPE-001 (P-10): Owner-Fixtures in eigenen Tenants; die App-Rolle
  // vergleicht die Kandidatenfunktion der Posteingangssuche mit der Prisma-Suche unter RLS.
  'packages/db/src/__tests__/portal-inbox-staff-search-candidates.test.ts',
  // MAIL-INBOX-001: isolated owner fixtures, real app transaction proves OAuth role/module revocation.
  'packages/db/src/__tests__/mailbox-oauth-cache.test.ts',
  // ACCESS-CLIENT-MODE-001: Owner-Fixtures in eigenen Tenants vergleichen den
  // gebündelten Zugriffsfilter (P-15) mit der Einzelprüfung; kein App-Request-Pfad.
  'packages/db/src/__tests__/staff-client-access-batch.test.ts',
  // ACCESS-NOTIFICATION-RECIPIENT-001: Owner-Fixtures in eigenen Tenants vergleichen
  // den gebündelten Worker-Notification-Pfad (R-11) mit dem Einzel-Upsert.
  'packages/db/src/__tests__/notification-batch.test.ts',
  // Isolated synthetic fixtures; assertions use the restricted App connection.
  'packages/db/src/__tests__/mandate-assistance-expansion.test.ts',
  // CLIENT-OFFBOARDING-001: Grunddaten ohne Trigger und veraltete Statistik in einer
  // stets zurückgerollten Transaktion; geprüft wird darin als Rolle taxtronik_app.
  'packages/db/src/__tests__/mandate-handover-checks.test.ts',
  'packages/db/src/__tests__/payroll-intake.test.ts',
  'packages/db/src/__tests__/payroll-part-guards.test.ts',
  'packages/db/src/__tests__/screening-fees-rls.test.ts',
  // Der App-Client selbst — fail-closed via resolveAppDatasourceUrl.
  'packages/db/src/app-client.ts',
  // Owner-Verbindung (BYPASSRLS) ausschließlich für Migrationen/Verifikation.
  'packages/db/src/owner-client.ts',
  // Dev-Seed (NODE_ENV!=production erzwungen), Owner-Verbindung.
  'packages/db/seeds/dev.ts',
  // Production-Provisionierung (Tenant + Admin, keine Demodaten) — läuft als
  // Operator-CLI VOR dem ersten Login, Owner-Verbindung ist hier der Zweck.
  'packages/db/seeds/provision.ts',
  // Betriebsbefehl, nur lesend: die Zugriffsregel der Anwendung über alle Personen
  // einer Kanzlei, daher ohne RLS. Die Sicht der Personen liest er über die App-Rolle.
  'packages/db/scripts/verify-client-access.ts',
  // Legt dafür in einer eigenen Kopie der Datenbank den Bestand der Probewelt an.
  'packages/db/src/__tests__/client-access-comparison.test.ts',
  // Idempotente n8n-ACP-Provisionierung im Deploy — läuft als Operator-CLI
  // außerhalb jedes App-Requests und benötigt die systemweite Verbindung.
  'packages/db/seeds/provision-n8n.ts',
  // Production-Recovery-CLI: setzt ein bestehendes Admin-Passwort außerhalb
  // des App-Request-Pfads zurück; Owner-Verbindung ist hier bewusst nötig.
  'apps/web/scripts/reset-admin-password.ts',
  // RLS-Integrationstest konstruiert bewusst Owner- + App-Client.
  'packages/db/src/__tests__/rls-cross-tenant.test.ts',
  // GwG-Schranken-Test konstruiert einen Owner-Client fürs Setup.
  'packages/db/src/__tests__/gwg-allow-active.test.ts',
  // Dev-Seed-Regression: Owner-Client stellt ein altes unvollständiges
  // VERIFIED-Fragment her und beweist die fail-closed Reparaturreihenfolge.
  'packages/db/src/__tests__/dev-seed-gwg.test.ts',
  // Festschreibungs-Test (iter85): Owner-Client, um die Rechnungs-Trigger
  // GEGEN den privilegierten Pfad zu beweisen (Schutz gilt auch für Owner).
  'packages/db/src/__tests__/invoice-festschreibung.test.ts',
  // PoA-Signaturintegrität (iter108): Owner-Client beweist, dass Snapshot- und
  // Status-Trigger auch den privilegierten BYPASSRLS-Pfad schützen.
  'packages/db/src/__tests__/poa-signing-integrity.test.ts',
  // DB-Evidence-Regressionen: Owner-Clients prüfen Constraints/Trigger bewusst
  // auch gegen den privilegierten BYPASSRLS-Pfad.
  'packages/db/src/__tests__/dsgvo-evidence.test.ts',
  'packages/db/src/__tests__/gwg-destruction.test.ts',
  // Verweise auf Dokumentversionen: Owner-Client für Fixtures und Gegenlesen, die
  // Vernichtung selbst läuft als taxtronik_app.
  'packages/db/src/__tests__/gwg-vernichtung-verweise.test.ts',
  // Selbstauskunft im Token-Kontext (GWG-SELF-ONBOARDING-001, ACCESS-TENANT-RLS-001):
  // Owner für Fixtures und Gegenlesen, Portalrolle für alle geprüften Aufrufe.
  'packages/db/src/__tests__/gwg-gast-testdaten.ts',
  // GWG-SELF-ONBOARDING-001: Owner für Fixtures und App-Rolle für den Nachweis
  // von RLS, CHECKs und Lösch-Trigger des Zwischenstands auf einer Test-DB.
  'packages/db/src/__tests__/gwg-onboarding-draft.test.ts',
  // GwG-Zuordnungsinvarianten: eigener Owner-Client gegen eine isolierte
  // Test-DB, damit auch direkte SQL-Umgehungsversuche geprüft werden.
  'packages/db/src/__tests__/gwg-identity-assignment.test.ts',
  // ACCESS-TENANT-RLS-001: isolierter Owner für Fixtures und separate App-
  // Verbindung zum Nachweis der WebAuthn-RLS- und Mindestschlüssel-Invarianten.
  'packages/db/src/__tests__/staff-webauthn-rls.test.ts',
  // ACCESS-TENANT-RLS-001 (P-23): Owner prüft Ablage und Lesezugriff des globalen,
  // owner-only FIDO-MDS-Snapshots; die App-Verbindung belegt fehlende Rechte.
  'packages/db/src/__tests__/fido-mds-snapshot.test.ts',
  // ACCESS-TENANT-RLS-001: Owner legt Kanzleien und Konten an; die App-Verbindung ruft
  // die Funktionen vor dem Kanzleikontext mit richtigem und missbräuchlichem Kontext auf.
  'packages/db/src/__tests__/vor-dem-kanzleikontext.test.ts',
  'packages/db/src/__tests__/tax-notice-evidence.test.ts',
  // TAX-MASTER-DATA-001: isolierte DB-Fixtures plus echte App-RLS-Grenzen.
  'packages/db/src/__tests__/tax-master-data.test.ts',
  // ELSTER-PRIVACY-NOTICE-001: Owner legt Kanzleien und Personen als Fixture an und prüft
  // den Unveränderlichkeits-Trigger; die App-Verbindung belegt RLS, Spaltenrechte und
  // die Bindung der Kenntnisnahme an Person und Fassung. Kein App-Request-Pfad.
  'packages/db/src/__tests__/elster-privacy-acknowledgement.test.ts',
  // GWG-RISK-REVIEW-001: echte PostgreSQL-Reviewer-Locks mit isolierten Fixtures.
  'packages/db/src/__tests__/gwg-professional-lock.test.ts',
  // GWG-PERSON-LINKS-001: Owner-Fixtures beweisen Anchor-Constraints und Retention.
  'packages/db/src/__tests__/gwg-person-links.test.ts',
  // Neue Migrations-/RLS-Regressionen laufen gegen isolierte Wegwerf-DBs:
  // Owner legt die gezielten Race-/Legacy-Fixtures an, die App-Rolle beweist
  // anschließend die tatsächlichen CLIENT_CONTACT-/STAFF-Grenzen.
  'packages/db/src/__tests__/form-upload-discard-rls.test.ts',
  'packages/db/src/__tests__/gwg-id-document-request-lifecycle.test.ts',
  'packages/db/src/__tests__/gwg-open-first-check-retention.test.ts',
  // GWG-RETENTION-DESTRUCTION-001 (P-21): Owner-Fixtures je Fristzweig; die App-Rolle
  // vergleicht COUNT-Filter und JS-Fristlogik der Löschqueue unter RLS.
  'packages/db/src/__tests__/gwg-retention-count.test.ts',
  // GWG-IDENTIFICATION-EVIDENCE-001 (P-13): Owner-Fixtures; die App-Rolle schreibt die
  // Upload-Seitenzahl unter RLS, CHECK und GwG-Zuordnung halten sie gültig.
  'packages/db/src/__tests__/document-version-pdf-page-count.test.ts',
  'packages/db/src/__tests__/invoice-xrechnung-document-link.test.ts',
  // Integrationsbeweis fuer die deferrable TaxDeadline/Request-Pointer-Trigger:
  // Owner legt gezielt inkonsistente Mutationen vor; die App-Rolle prueft
  // separat die STAFF-/CLIENT_CONTACT-RLS auf internen Kommentaren.
  'packages/db/src/__tests__/tax-deadline-request-consistency.test.ts',
  // Tagesabschluss-Integration: Owner erzeugt isolierte Fixtures; App-Client
  // beweist RLS, Append-only-Snapshot, Datumskonsistenz und Tenant-Trennung.
  'packages/db/src/__tests__/deadline-daily-review.test.ts',
  // Notification-Client-Scope-RLS: Owner legt isolierte Fixtures an; die
  // App-Rolle beweist die CLIENT_CONTACT-/STAFF-Grenzen der neuen Scopes.
  'packages/db/src/__tests__/notification-client-scope-rls.test.ts',
  // APPT-CLIENT-VISIBILITY-001: Owner legt Termine jeder Kategorie an; die App-Rolle
  // belegt, welche ein Kontakt lesen und dass er keinen ändern kann.
  'packages/db/src/__tests__/appointment-contact-rls.test.ts',
  // ACCESS-TENANT-RLS-001: Owner legt Terminanfragen zweier Mandanten an; die App-Rolle
  // belegt, dass ein Kontakt nur die eigenen liest, stellt und zurücknimmt.
  'packages/db/src/__tests__/appointment-request-contact-rls.test.ts',
  // ACCESS-NOTIFICATION-RECIPIENT-001: Owner legt Fixtures an und liest alle Hinweise;
  // die App-Rolle legt sie als Person, Kontakt und System an und schließt sie.
  'packages/db/src/__tests__/notification-staff-write-path.test.ts',
  // Reminders-Daily-Source-Lock: Owner fuer Fixtures, App-Rolle als Beweis —
  // selbes Muster wie die uebrigen RLS-Regressionstests.
  'packages/db/src/__tests__/reminders-daily-source-lock.test.ts',
  // RLS-Ressourcensuche per UUID: Owner legt Fixtures an und liest die
  // aktuellen Funktionsdefinitionen; die App-Rolle prüft die Treffer.
  'packages/db/src/__tests__/rls-resource-uuid-lookup.test.ts',
  // S-01 / ACCESS-TENANT-RLS-001: echte Anmeldungen als taxtronik_owner,
  // taxtronik_drill und App-Rolle belegen Rollenattribute, Rechte und Sperren.
  'packages/db/src/__tests__/owner-role-privileges.test.ts',
  // ACCESS-TENANT-RLS-001: liest die Rechte der Portalrolle aus dem Katalog, ohne Daten.
  'packages/db/src/__tests__/portalrolle-rechte.test.ts',
  // F-03: echte Trigger-/Constraint-Fehler in einem frischen Tenant belegen die Fehlerklassen.
  'packages/db/src/__tests__/database-error-classification.test.ts',
  // TCMS-NACHWEIS-001 (RT3B-K-01): Superuser stellt Altbestand im Replikationsmodus her
  // (gebundener GwG-Beleg); die App-Rolle belegt Claim, DB-Vernichtung und Scope-Trigger.
  'packages/db/src/__tests__/tcms-document-reference-guards.test.ts',
  // FIBU-NACHWEIS-001 (fibu-Anbindung F5): Owner legt Dokumente, Systemakteur und
  // Abholstand als Fixture an und prüft die Sperren für jede Rolle; die App-Rolle
  // belegt Guard, RLS und fehlende DELETE-Rechte der Bindung an fibu.
  'packages/db/src/__tests__/fibu-document-reference.test.ts',
  // FIBU-NACHWEIS-001 (E3, K-T02): Owner legt Kanzlei, Person und Mandant als
  // Fixture an und prüft den Unveränderlichkeits-Trigger der Herkunft auch für
  // die Owner-Rolle; die App-Verbindung belegt CHECKs und Trigger unter RLS.
  // Kein App-Request-Pfad.
  'packages/db/src/__tests__/document-origin.test.ts',
  // FIBU-ELSTER-USTVA-001 (fibu-Anbindung F5): Owner legt Kanzleien, Personen und
  // Steuerverbindungen als Fixture an und prüft die Unveränderlichkeits-Trigger;
  // die App-Verbindung belegt RLS, fehlende UPDATE-/DELETE-Rechte und den
  // Prüfeintrag in derselben Transaktion. Kein App-Request-Pfad.
  'packages/db/src/__tests__/elster-uebermittlung.test.ts',
  // TCMS-NACHWEIS-001 / GWG-RETENTION-DESTRUCTION-001 (RT3D-K-01): Angriff des
  // Red-Teams 3d gegen die Steuerfrist gebundener GwG-Belege – Superuser stellt
  // Altbestand im Replikationsmodus her, die App-Rolle greift unter RLS an.
  'packages/db/src/__tests__/redteam-gwg-retention-rt3d-db.test.ts',
  // TCMS-NACHWEIS-001 / GWG-RETENTION-DESTRUCTION-001 (RT3D-K-01):
  // Superuser-Fixtures in frischen Tenants; jede Fristsperre für App-Rolle,
  // Owner-Rolle (SET ROLE) und Superuser, Tabelle gwg_object_lock_extension.
  'packages/db/src/__tests__/tcms-gwg-aufbewahrung.test.ts',
  // F-08 / ACCESS-TENANT-RLS-001: Owner-Fixtures in zwei frischen Tenants; die App-Rolle
  // belegt Isolation, Mandantenpaar und fehlende UPDATE/DELETE-Rechte der Mail-Outbox.
  'packages/db/src/__tests__/mail-outbox-rls.test.ts',
  // ACCESS-SEARCH-SCOPE-001 / ACCESS-TENANT-RLS-001: Owner-Fixtures in zwei frischen
  // Tenants; die App-Rolle prüft Tenantgrenze und Indexnutzung der Kandidatensuche (P-10).
  'packages/db/src/__tests__/staff-search-candidates.test.ts',
  // ACCESS-SEARCH-SCOPE-001 (P-10, Welle 15): Owner-Fixtures in eigenen Tenants; die App-Rolle
  // vergleicht die v2-Kandidatenfunktion mit der bisherigen Staff-Liste unter RLS.
  'packages/db/src/__tests__/portal-inbox-staff-search-candidates-v2.test.ts',
  // ACCESS-SEARCH-SCOPE-001 (P-10, Welle 15): Owner legt über 12.000 Threads an; die App-Rolle
  // führt die Staff-Posteingangssuche mit Zeitgrenze unter RLS aus.
  'apps/web/src/server/inbox/__tests__/staff-search-db.test.ts',
  // ACCESS-TENANT-RLS-001 (P-10, Welle 15): Superuser-Fixtures in einer zurückgerollten
  // Transaktion; die App-Rolle vergleicht die Titel-Kandidatenfunktion mit der Seite unter RLS.
  'packages/db/src/__tests__/document-title-search-candidates.test.ts',
  // ACCESS-TENANT-RLS-001 (P-10, Welle 15): Owner-Fixtures in frischen Tenants; die App-Rolle
  // vergleicht den Lader der Dokumentenseite mit der bisherigen Abfrage unter RLS.
  'apps/web/src/server/documents/__tests__/title-search-db.test.ts',
  // ACCESS-SEARCH-SCOPE-001 (P-10, Welle 15): Owner-Fixtures in eigenen Tenants; die App-Rolle
  // als Portalkontakt vergleicht die Kandidatenfunktion mit der Portalliste unter RLS.
  'packages/db/src/__tests__/portal-inbox-contact-search-candidates.test.ts',
  // ACCESS-SEARCH-SCOPE-001 (P-10, Welle 15): Owner legt 30.000 Threads an; die App-Rolle
  // führt die Portalsuche mit Zeitgrenze und Mandantentrennung unter RLS aus.
  'apps/web/src/server/inbox/__tests__/portal-search-db.test.ts',
  // AUDIT-HASH-CHAIN-001: Owner liest nur Katalogdaten (pg_indexes, pg_proc) zu den
  // audit_log-Leserindizes (P-11); keine Fixtures, kein Request-Pfad.
  'packages/db/src/__tests__/audit-log-reader-indexes.test.ts',
  // ACCESS-TENANT-RLS-001: Owner-Fixtures in einem frischen Tenant; die App-Rolle prüft
  // die sechs Policies mit leerem/fehlendem Kontext und im parallelen Worker (D-04).
  'packages/db/src/__tests__/rls-current-tenant-helper.test.ts',
  // D-05: Owner liest nur Katalogdaten (pg_constraint, pg_index) für das FK-Index-Gate.
  'packages/db/src/__tests__/fk-index-gate.test.ts',
  // D-06: Owner liest nur Katalogdaten (pg_index) gegen redundante Indizes.
  'packages/db/src/__tests__/redundant-indexes.test.ts',
  // D-07: Owner legt Zeilen an und belegt die Status-CHECKs per Roh-UPDATE.
  'packages/db/src/__tests__/status-text-checks.test.ts',
  // Session-Limits: eigene Clients mit und ohne Grenzen beweisen, dass nur der
  // App-Client statement_timeout und idle_in_transaction_session_timeout setzt.
  'packages/db/src/__tests__/app-session-limits.test.ts',
  // ACCESS-TENANT-RLS-001: zwei Owner-Verbindungen halten einen Kind-Insert offen und
  // beweisen, welche parallelen Zugriffe auf den Mandanten warten; dazu Löschregeln.
  'packages/db/src/__tests__/tenant-client-pair-lock.test.ts',
  // ACCESS-TENANT-RLS-001 / GWG-ACTIVATION-GATE-001: Superuser-Fixtures in frischen Tenants;
  // zwei App-Verbindungen legen an, während der Mandant gesperrt ist und anonymisiert wird.
  'packages/db/src/__tests__/mandantensperre.test.ts',
  // B7: Owner-Fixtures in zwei Wegwerf-Tenants; Setzen, Auflisten und Compare-and-Set-
  // Löschen der Widerrufsmarker laufen wie im Worker als Rolle taxtronik_owner.
  // P-01: Superuser-Fixtures in einer zurückgerollten Transaktion; bisherige und
  // aktuelle Dokument-Policy werden ausgewertet und mit der RLS der App-Rolle verglichen.
  'packages/db/src/__tests__/document-mandate-artifact-flag.test.ts',
  // Welle 15: Superuser-Fixtures für offene DSGVO-Anträge; Paketaufbau, Guard und
  // RLS von dsgvo_export werden mit der App-Rolle gegen den alten Aufbau verglichen.
  'packages/db/src/__tests__/dsgvo-contact-export.test.ts',
  // Welle 15: Owner-Fixtures (Wegwerf-Tenants) und Vergleich der GwG-Löschzählung
  // ohne RLS mit der Sicht der App-Rolle im Kontext von Betrachter und SYSTEM.
  'packages/db/src/__tests__/gwg-retention-visibility.test.ts',
  // Welle 15: Superuser-, App- und Owner-Clients belegen RLS, Unveränderlichkeit
  // und Audit-Bindung von risk_los_ziehung sowie den Backfill der Migration.
  'packages/db/src/__tests__/risk-los-ziehung.test.ts',
  // Welle 15: Migrationsrolle setzt Rolleneinstellungen in einer Wegwerf-DB wie
  // nach einem Restore; eine App-Verbindung prüft den wirksamen lock_timeout.
  'packages/db/src/__tests__/role-settings.test.ts',
  // Backup-Restore-Probe — Admin-Operation gegen die Ziel-DB.
  'apps/web/src/server/backup/restore.ts',
  // Restore-Drill: eigene Clients der Drill-Rolle (S-01) für CREATE/DROP der
  // WEGWERF-DB und die Chain-Verifikation auf dem wiederhergestellten Stand —
  // bewusst kein App-/Owner-Client, die zeigen auf die Produktiv-DB.
  'apps/worker/src/jobs/backup-drill.ts',
  // RLS-Drift-Gate: introspectiert pg_catalog für ENABLE/FORCE RLS + Policies.
  // Owner-Verbindung (BYPASSRLS), bewusst kein App-Request-Pfad.
  'packages/db/scripts/verify-rls.ts',
  // D-05: CI-Gate „FK ohne führenden Index“ liest nur Katalogdaten der migrierten DB.
  'packages/db/scripts/verify-fk-indexes.ts',
  // FIBU-AKTEUR-001 (F5): Owner legt Bestätigungen in frischen Tenants an; die App-Rolle
  // belegt einmaliges Einlösen, Ablauf, Bindung, RLS und die Schranken von staff_step_up_grant.
  'packages/db/src/__tests__/staff-step-up-grant.test.ts',
  // FIBU-AKTEUR-001 (F5): Owner und App-Rolle prüfen die unveränderliche Kontoart und
  // die Trigger gegen Rollen und Einzelrechte an Prüferkonten in einem frischen Tenant.
  'packages/db/src/__tests__/staff-account-kind.test.ts',
  // FIBU-AKTEUR-001 (E18): Owner-Fixtures in frischen Tenants; die App-Rolle prüft mit
  // Staff-, System- und Portal-Kontext den Trigger staff_user_auditor_account_guard.
  'packages/db/src/__tests__/staff-auditor-account-guard.test.ts',
  // MANDATE-STRUCTURE-001: Migrationsrolle legt Struktur und Personen in frischen Tenants an;
  // die App-Rolle fragt app.mandate_structure_accessible als Leitung, Person, SYSTEM und Portal.
  'packages/db/src/__tests__/mandatsstruktur-zugriff.test.ts',
  // INV-TIME-ENTRY-CLAIM-001: Spaltenabbau an time_entry; Migrationstext und Fixtures
  // laufen als Superuser nur in zurückgerollten Transaktionen. Kein Request-Pfad.
  // FIBU-AKTEUR-001 (F5): Owner-Fixtures in frischen Tenants; die App-Rolle bildet unter
  // RLS Kanzlei-, Prüfer- und Portal-Akteure ab und löst erneute Anmeldungen ein.
  'apps/web/src/server/fibu/__tests__/akteur-db.test.ts',
  // FIBU-ELSTER-USTVA-001 (F6): Owner legt Kanzlei, Personen, Mandant, Steuerverbindung
  // und Rechnungsstellerdaten an; die App-Rolle belegt RLS, Guard und Prüfeinträge der
  // Übermittlung.
  'apps/web/src/server/fibu/__tests__/elster-db.test.ts',
  // FIBU-NACHWEIS-001 (FP-A9-10): Owner legt Mandanten und Dokumente in einem frischen
  // Tenant an; die App-Rolle bindet und liest nicht übergebene Belege unter RLS.
  'apps/web/src/server/fibu/__tests__/uebergabe-db.test.ts',
  // FIBU-NACHWEIS-001 (NP-09): Owner legt Mandanten, Dokumente, Bindungen und Prüferkonto in
  // frischen Tenants an; Titel und Download der Prüferansicht laufen als App-Rolle unter RLS.
  'apps/web/src/app/staff/pruefer/__tests__/datei-db.test.ts',
  // ACCESS-TENANT-RLS-001: Anmeldungen der einzelnen Datenbankrollen (Portal, Drill, App) an
  // einer Wegwerfdatenbank, um ihre Rechte zu messen; jede Änderung wird zurückgenommen.
  'packages/db/src/__tests__/angriff-portal-rolle.test.ts',
  'packages/db/src/__tests__/zusammenfuehrung-drill-rolle.test.ts',
  'packages/db/src/__tests__/zusammenfuehrung-vertrauliche-analyse.test.ts',
]);

function walk(dir: string, acc: string[]): void {
  let entries: Dirent[];
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    if (entry.isDirectory()) {
      if (SKIP_DIRS.has(entry.name)) continue;
      walk(resolve(dir, entry.name), acc);
    } else if (entry.isFile() && /\.tsx?$/.test(entry.name)) {
      acc.push(resolve(dir, entry.name));
    }
  }
}

describe('PrismaClient-Guard — keine ungeprüften DB-Clients', () => {
  it('jede `new PrismaClient`-Stelle steht auf der Allowlist', () => {
    const files: string[] = [];
    for (const d of SCAN_DIRS) walk(resolve(REPO_ROOT, d), files);

    const offenders: string[] = [];
    for (const file of files) {
      const content = readFileSync(file, 'utf-8');
      if (!NEEDLE.test(content)) continue;
      const rel = relative(REPO_ROOT, file).split(sep).join('/');
      if (rel === SELF) continue;
      if (!ALLOWED_PRISMA_CLIENT_FILES.has(rel)) offenders.push(rel);
    }

    expect(
      offenders,
      `Neue \`new PrismaClient\`-Instanz(en) gefunden:\n  ${offenders.join('\n  ')}\n\n` +
        'App-Request-Pfad? → KEIN eigener Client, sondern prisma + withTenantContext ' +
        'aus @taxtronik/db. Owner-/System-Client? → mit Begründung in ' +
        'ALLOWED_PRISMA_CLIENT_FILES eintragen.',
    ).toEqual([]);
  });

  it('Allowlist ist nicht verwaist (jede Datei existiert noch und nutzt PrismaClient)', () => {
    const stale: string[] = [];
    for (const rel of ALLOWED_PRISMA_CLIENT_FILES) {
      try {
        const content = readFileSync(resolve(REPO_ROOT, rel), 'utf-8');
        if (!NEEDLE.test(content)) stale.push(rel);
      } catch {
        stale.push(rel);
      }
    }
    expect(
      stale,
      `Allowlist-Einträge ohne \`new PrismaClient\` (umbenannt/gelöscht?) — bitte ` +
        `aus ALLOWED_PRISMA_CLIENT_FILES entfernen:\n  ${stale.join('\n  ')}`,
    ).toEqual([]);
  });
});

const OWNER_CLIENT = join(REPO_ROOT, 'packages/db/src/owner-client.ts');
const OWNER_IMPORT =
  /import\s*\{[^}]*\bprismaOwner\b[^}]*\}\s*from\s*['"]@taxtronik\/db\/owner-client['"]/;

// Werkzeuge der Betriebs-CLI und der Entwicklung, nie im Web-Prozess.
const OWNER_IN_WERKZEUGEN = [
  // Backup und Restore sind Wartung ueber alle Tenants (installationsweite
  // Backup-Historie, pg_dump).
  'apps/web/src/server/backup/restore.ts',
  'apps/web/src/server/backup/runner.ts',
  // Dev-only Retention/Object-Lock-Fixtures; verweigert NODE_ENV=production.
  'apps/web/src/server/demo/retention-fixtures.ts',
  // Einmaliger Operator-Cutover: SQL-Migrationsmarker tenantübergreifend lesen
  // und idempotent auditieren. Kein Request-Import, keine externen Nachrichten.
  'apps/web/src/server/gwg-onboarding/migrate-invite-v2-audit.ts',
];

// Testdateien, die den Owner-Client importieren. Neue Treffer landen hier mit
// Begründung, damit die geprüften Wege selbst über App- oder Portalrolle laufen.
const OWNER_IN_TESTS = new Set<string>([
  // DB-Suiten der Mandantenpost (PORTAL-INBOX-SUBMISSION-001), auch die Rückfragen aus
  // taxone, die dort ankommen (K-T01): Der Owner legt nur
  // Fixtures in frischen Tenants an und liest Ergebnisse gegen; die geprüften Wege
  // laufen im Kontaktkontext als Portalrolle, im Kanzleikontext als App-Rolle. Kein
  // App-Request-Pfad.
  'apps/web/src/server/inbox/__tests__/accept-attachment-db.test.ts',
  'apps/web/src/server/inbox/__tests__/angriff-portal-fremde-datei-db.test.ts',
  'apps/web/src/server/inbox/__tests__/client-notification-db.test.ts',
  'apps/web/src/server/inbox/__tests__/portal-flow-db.test.ts',
  'apps/web/src/server/inbox/__tests__/staff-assignment-db.test.ts',
  'apps/web/src/server/fibu/taxone/__tests__/rueckfragen-db.test.ts',
  // PAYROLL-INTAKE-001, CLIENT-ASSISTANCE-001, POA-SIGNING-SNAPSHOT-001: Owner nur für
  // synthetische Fixtures und Nachweise; Seiten und Actions laufen als taxtronik_app.
  'apps/web/src/components/client-assistance/__tests__/assistance-page-db.test.tsx',
  'apps/web/src/server/payroll/__tests__/payroll-flow-db.test.tsx',
  'apps/web/src/server/poa/__tests__/poa-resend-db.test.ts',
  // POA-SIGNING-CONFIRMATION-001: Der Owner versendet Vollmachten und gibt Codes aus wie der
  // Worker; der Signaturlink läuft als Portalrolle.
  'apps/web/src/server/poa/__tests__/signaturprobe.ts',
  'apps/web/src/server/poa/__tests__/signing-link-db.test.ts',
  // TAX-CONTROL-STATUS-001: Der Owner legt eine Kanzlei mit 32.768 Fristen an; gelesen wird
  // als App-Rolle im Kanzleikontext.
  'apps/web/src/server/fristen/__tests__/kontrollbuch-grosser-bestand-db.test.ts',
  // AUDIT-HASH-CHAIN-001: Der Owner legt eine Kanzlei an; Einträge schreibt die Portalrolle,
  // exportiert wird als App-Rolle im Kanzleikontext.
  'apps/web/src/app/api/staff/admin/audit/export/__tests__/export-lange-eintraege-db.test.ts',
  // ACCESS-TENANT-RLS-001: Der Owner legt Kanzleien, Kontakte und Dokumente an und liest
  // Ergebnisse und Sperren gegen; Anmeldung per Link, Einstellungen, Profilwechsel,
  // Portalfunktionen und Ablage des Assistenten laufen als Portalrolle.
  'apps/web/src/server/auth/__tests__/portal-anmeldung-db.test.ts',
  'apps/web/src/app/portal/(protected)/settings/__tests__/einstellungen-db.test.ts',
  'apps/web/src/server/auth/__tests__/portal-profiles-db.test.ts',
  'apps/web/src/server/client-assistance/__tests__/portal-ablage-db.test.ts',
  'apps/web/src/server/__tests__/portal-schreibwege-db.test.ts',
  'apps/web/src/server/portal/__tests__/enge-funktionen-db.test.ts',
  // ACCESS-TENANT-RLS-001, DOC-UPLOAD-JOURNAL-001: Der Owner legt Kontakte und Vorgänge an und
  // liest Journal und Ereignisse gegen; Uploads und Funktionen laufen als Portalrolle.
  'apps/web/src/server/n8n/__tests__/portal-events-db.test.ts',
  'apps/web/src/server/portal/__tests__/portal-kontakte.ts',
  'apps/web/src/server/portal/__tests__/portal-uploads-db.test.ts',
  // DB-Suite der GwG-Freigabesperre (GWG-SCREENING-001): Der Owner legt nur Fixtures in
  // frischen Tenants an und liest Sperren aus pg_stat_activity; die Prüfung läuft als
  // App-Rolle im Kanzleikontext. Kein App-Request-Pfad.
  'apps/web/src/server/gwg/__tests__/screening-gate-db.test.ts',
  // DB-Suiten der GwG-Freigabe und der GwG-Einladung (GWG-ACTIVATION-GATE-001,
  // GWG-SELF-ONBOARDING-001): Der Owner legt nur Fixtures in frischen Tenants an und liest
  // Ergebnisse gegen; Services, Actions und Datenbankfunktionen laufen als App-Rolle.
  'apps/web/src/server/gwg/__tests__/freigabe-gleichstand-db.test.ts',
  'apps/web/src/app/gwg-onboarding/__tests__/einladung-db.test.ts',
  'apps/web/src/server/gwg-onboarding/__tests__/einladung-bindung-db.test.ts',
  'apps/web/src/server/gwg-onboarding/__tests__/gast-gleichstand-db.test.ts',
  // TAX-DEADLINE-AUTOREQUEST-001, TAX-CONTROL-STATUS-001: Der Owner legt Mandanten, Termine
  // und Anforderungen in frischen Tenants an und liest das Ergebnis gegen; Terminplan-Action
  // und Auswertung laufen als App-Rolle unter RLS. Kein App-Request-Pfad. Beim Erledigen
  // spielt der Owner außerdem die gleichzeitige Änderung des Termins.
  'apps/web/src/app/staff/(protected)/clients/[id]/tax-schedule/__tests__/actions-db.test.ts',
  'apps/web/src/app/staff/(protected)/tax-deadlines/__tests__/erledigen-db.test.ts',
  'apps/web/src/app/staff/(protected)/tax-deadlines/__tests__/list-data-db.test.ts',
  'apps/web/src/app/staff/(protected)/reports/__tests__/ueberfaellige-anforderungen-db.test.ts',
  // DB-Suiten zu Zugangsdaten von Mailversand, n8n und Postfach (AUDIT-HASH-CHAIN-001,
  // MAIL-INBOX-001): Der Owner legt nur Fixtures in frischen Tenants an und liest die
  // gespeicherten Geheimtexte gegen; Seiten und Actions laufen als App-Rolle unter RLS.
  'apps/web/src/app/staff/(protected)/admin/settings/__tests__/n8n-unlesbar-db.test.ts',
  'apps/web/src/server/n8n-settings/__tests__/rueckkanal-db.test.ts',
  // n8n-Routen und Rückruf-Eingänge (AUDIT-HASH-CHAIN-001, ACCESS-TENANT-RLS-001): Der
  // Owner legt Fixtures an und liest gegen; Actions und Routen laufen als App-Rolle.
  'apps/web/src/app/staff/(protected)/admin/settings/__tests__/n8n-routen-db.test.ts',
  'apps/web/src/server/n8n/__tests__/rueckruf-eingang-db.test.ts',
  // Anmeldung, Lizenz, Upload-Journal und Outbox (ACCESS-TENANT-RLS-001, DOC-UPLOAD-JOURNAL-001):
  // Der Owner legt Fixtures an und liest gegen; die Dienste laufen als App-Rolle.
  'apps/web/src/server/auth/__tests__/anmeldung-personal-db.test.ts',
  'apps/web/src/server/documents/__tests__/journal-eigene-transaktion-db.test.ts',
  'apps/web/src/server/documents/__tests__/gwg-schranke-db.test.ts',
  'apps/web/src/server/n8n/__tests__/outbox-je-kanzlei-db.test.ts',
  'apps/web/src/server/license/__tests__/state-db.test.ts',
  'apps/web/src/app/staff/(protected)/admin/settings/__tests__/smtp-passwort-db.test.ts',
  'apps/web/src/app/staff/(protected)/mailbox/__tests__/zugangsdaten-db.test.ts',
  // DOC-VERSION-IMMUTABILITY-001, DOC-RETENTION-CLASS-001: Der Owner legt nur Fixtures in
  // frischen Tenants an und liest Ergebnisse gegen; Routen und Actions laufen als App-Rolle.
  'apps/web/src/app/api/staff/clients/[id]/datev-belege-export/__tests__/fremde-anfrage-db.test.ts',
  'apps/web/src/app/api/staff/clients/[id]/datev-belege-export/__tests__/route-db.test.ts',
  'apps/web/src/app/staff/(protected)/documents/__tests__/folder-concurrency-db.test.ts',
  'apps/web/src/app/staff/(protected)/documents/__tests__/folder-hidden-documents-db.test.ts',
  // TAX-CONTROL-STATUS-001: ebenso; der zweite Protokollschreiber läuft als Owner.
  'apps/web/src/app/staff/(protected)/fristen/__tests__/tagesabschluss-ueberholt-db.test.ts',
  // ACCESS-INTERNAL-DOCUMENT-001: ebenso für vertrauliche Dokumente ohne Mandant.
  'apps/web/src/app/staff/(protected)/documents/__tests__/vertraulich-db.test.ts',
  'apps/web/src/app/staff/(protected)/mailbox/__tests__/import-db.test.ts',
  'apps/web/src/app/staff/(protected)/mailbox/__tests__/page-db.test.tsx',
  'apps/web/src/server/documents/__tests__/version-mime-db.test.ts',
  // Speichermeldungen und offene Eingaben über den Neuaufbau der Seite (Mandantenhilfe, GwG,
  // Mandatsorganisation, Einwilligungskatalog): Der Owner legt nur Fixtures an und liest
  // gegen; Seiten und Actions laufen als App-Rolle.
  'apps/web/src/components/__tests__/speichermeldung-db.test.tsx',
  'apps/web/src/app/staff/(protected)/admin/privacy/__tests__/consent-options-db.test.tsx',
  'apps/web/src/app/staff/(protected)/clients/[id]/gwg/__tests__/rollenbereich-db.test.tsx',
  'apps/web/src/app/staff/(protected)/clients/[id]/gwg/__tests__/zwei-bearbeiter-db.test.tsx',
  // GWG-BENEFICIAL-OWNERS-001 (Gegenprüfung 2026-12-23): Owner legt Kanzlei, Mandant und
  // Prüfungen an und liest sie; GwG-Seite und Actions laufen mit der App-Rolle.
  'apps/web/src/app/staff/(protected)/clients/[id]/gwg/__tests__/mandantenart-db.test.tsx',
  // GWG-SELF-ONBOARDING-001 (Gegenprüfung 2026-12-23): Owner legt Kanzlei, Mandant und
  // Prüfungen an; die Seite der Mandatsanlage und ihre Actions laufen mit der App-Rolle.
  'apps/web/src/app/staff/(protected)/clients/onboarding/__tests__/gwg-einladung-db.test.tsx',
  // GWG-RETENTION-DESTRUCTION-001 (Gegenprüfung 2026-12-23): Owner stellt vernichtete
  // Prüfungen her; die App-Rolle beginnt unter RLS und Triggern eine neue.
  'apps/web/src/server/gwg/__tests__/vernichtete-pruefung-db.test.ts',
  'apps/web/src/app/staff/(protected)/mandate-expansion/__tests__/erfolgsmeldung-db.test.tsx',
  // WORKFLOW-DEPENDENCY-001: Owner legt Mandanten, Schritte und Verbindungen an; Seite und
  // Action laufen als App-Rolle.
  'apps/web/src/app/staff/(protected)/mandate-expansion/__tests__/abhaengigkeit-gesperrt-db.test.tsx',
  // INV-NUMBER-ALLOCATION-001 und FIBU-AKTEUR-001: Owner legt Kanzlei, Rechnungen und
  // Bindungen an; Vergabe, Ansicht und Download laufen als App-Rolle.
  'apps/web/src/server/invoicing/__tests__/rechnungsnummern-db.test.ts',
  'apps/web/src/app/staff/pruefer/__tests__/ansicht-db.test.tsx',
  // TCMS-AKTEUR-001: Der Owner legt Kanzleien, Personen und Mandanten an; Personenauswahl,
  // Zuständigkeit und Programmseiten laufen als App-Rolle.
  'apps/web/src/server/tcms/programm/__tests__/programm-live.test.tsx',
  'apps/web/src/server/tcms/programm/__tests__/zustaendigkeit-db.test.ts',
  // ACCESS-TENANT-RLS-001: Der Owner legt Kanzlei, Kontakt und Termine an; der Kalenderfeed
  // läuft als Portalrolle.
  'apps/web/src/app/api/portal/ical/[token]/__tests__/route-db.test.ts',
  // Zugriffsfälle (Testcode): legen Kanzlei und Mandanten an, lesen das
  // Schreibprotokoll aller Tabellen und schließen beide Clients am Ende.
  ...[
    'kanzlei.ts',
    'pruefe.ts',
    'gwg-export-db.test.ts',
    'subsumtion-dashboard-db.test.ts',
    'uebergreifend-mandantenexport-db.test.ts',
    'workflows-exporte-db.test.ts',
  ].map((name) => `apps/web/src/__tests__/zugriffsfaelle/${name}`),
]);

describe('prismaOwner-Guard - BYPASSRLS-Importe bleiben explizit', () => {
  const webProzess = importhuelle([
    ...walkProductSources(join(WEB_SRC, 'app')),
    join(WEB_SRC, 'proxy.ts'),
    join(WEB_SRC, 'instrumentation.ts'),
  ]);

  it('erreicht den Owner-Client aus der Weblaufzeit nicht', () => {
    expect(
      importeure(webProzess, OWNER_CLIENT).map((datei) => importweg(webProzess, datei)),
      'Neuer Weg vom Web-Prozess zum Owner-Client (BYPASSRLS). Mandantenbezogene Pfade nutzen ' +
        'prisma + withTenantContext; anderes gehört in eine Datenbankfunktion oder den Worker.',
    ).toEqual([]);
  });

  it('kennt jedes Werkzeug mit Owner-Client', () => {
    const werkzeuge = walkProductSources(WEB_SRC).filter(
      (datei) => !webProzess.has(datei) && laufzeitImporte(datei).includes(OWNER_CLIENT),
    );
    expect(werkzeuge.map(kurz).sort()).toEqual([...OWNER_IN_WERKZEUGEN].sort());
  });

  it('jeder prismaOwner-Import einer Testdatei steht auf der Allowlist', () => {
    const files: string[] = [];
    walk(WEB_SRC, files);
    const offenders = files
      .map(kurz)
      .filter((datei) => /__tests__\/|\.test\./.test(datei) && !OWNER_IN_TESTS.has(datei))
      .filter((datei) => OWNER_IMPORT.test(readFileSync(join(REPO_ROOT, datei), 'utf-8')));
    expect(
      offenders,
      `Neue prismaOwner-Importe gefunden:\n  ${offenders.join('\n  ')}\n\n` +
        'Der Owner legt nur Fixtures an und liest gegen; mit Begründung in OWNER_IN_TESTS aufnehmen.',
    ).toEqual([]);
  });
});
