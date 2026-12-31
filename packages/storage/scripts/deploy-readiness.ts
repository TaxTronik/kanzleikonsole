// =============================================================================
// pnpm verify:deploy  (Root: pnpm verify:deploy-readiness)
//
// Prod-Konfigurations-Gate NACH dem Deploy: prüft, dass die deployte
// Infrastruktur nicht nur erreichbar, sondern korrekt KONFIGURIERT ist
// (S3-Buckets + Object-Lock, ClamAV-Größe + Signaturen, Storage-Roundtrip).
// Läuft auf dem Host gegen die veröffentlichten Ports (S3_ENDPOINT/CLAMAV_HOST
// aus der .env) — komplementär zu `/api/health` (das die interne Erreichbarkeit
// aus dem Container prüft). Exit 1 bei einem harten Fehler, 2 bei Lauf-Fehler.
//
// In CI läuft derselbe Check gegen die echte docker-compose.app.yml-Topologie
// (Job `deploy-readiness`) und fängt so Prod-Konfig-Regressionen VOR dem Kunden.
// =============================================================================

// K-09: validiert nur Object-Store und Virenscanner (ENV-Profil „cli-storage“),
// nicht die Werte von App und Worker. Muss der erste Import bleiben.
import '@taxtronik/config/profiles/cli-storage';
import { storageConfig } from '../src/config';
import { checkDeployReadiness } from '../src/deploy-readiness';

// @taxtronik/storage liest seine Konfiguration erst beim ersten Zugriff. Das
// Gate validiert sie wie bisher beim Start, vor der ersten Prüfung: eine
// fehlende oder ungültige Angabe bricht hier mit dem Fehler der
// ENV-Validierung ab, statt in jeder Einzelprüfung zu erscheinen.
storageConfig();

const ICON: Record<string, string> = { ok: '✅', warn: '⚠️ ', fail: '❌' };

async function main() {
  // Optionaler schnellerer Größen-Scan via ENV (CI/lokal), Default = 25 MiB.
  const overrideMib = process.env['DEPLOY_READINESS_CLAMAV_MIB'];
  const clamavScanBytes = overrideMib ? Math.max(1, Number(overrideMib)) * 1024 * 1024 : undefined;

  process.stdout.write(
    '[verify:deploy] Prüfe Prod-Konfiguration (S3/Object-Lock/ClamAV/Roundtrip)…\n',
  );
  // Das Argument gibt nur der Rollback auf einen Stand ohne `staff-private` (scripts/ops/rollback.sh).
  const generalAusgesetzt = process.argv.includes('--general-ausgesetzt');
  const report = await checkDeployReadiness({ clamavScanBytes, generalAusgesetzt });

  for (const c of report.checks) {
    process.stdout.write(
      `  ${ICON[c.status] ?? '  '} ${c.name}: ${c.detail} (${c.durationMs} ms)\n`,
    );
  }

  const fails = report.checks.filter((c) => c.status === 'fail');
  const warns = report.checks.filter((c) => c.status === 'warn');

  if (report.ok) {
    process.stdout.write(
      `[verify:deploy] ✅ Deploy-Readiness OK — ${report.checks.length} Prüfungen` +
        (warns.length ? `, ${warns.length} Warnung(en)` : '') +
        '.\n',
    );
    process.exit(0);
  }

  process.stderr.write(
    `\n[verify:deploy] ❌ ${fails.length} Prüfung(en) fehlgeschlagen — Deployment ist nicht bereit:\n`,
  );
  for (const f of fails) process.stderr.write(`  ❌ ${f.name}: ${f.detail}\n`);
  process.exit(1);
}

main().catch((err) => {
  process.stderr.write(`[verify:deploy] Unerwarteter Fehler: ${(err as Error).message}\n`);
  process.exit(2);
});
