// Fachkatalog: ASSURANCE-RELEASE-EVIDENCE-001
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { checkReleaseGates } from '../check-release-gates.mjs';

const workflows = {
  release: readFileSync('.forgejo/workflows/release.yml', 'utf8'),
  ci: readFileSync('.forgejo/workflows/ci.yml', 'utf8'),
  security: readFileSync('.forgejo/workflows/security.yml', 'utf8'),
  trivySetup: readFileSync('scripts/ci/setup-trivy.sh', 'utf8'),
  smoke: readFileSync('scripts/release/smoke-release-images.sh', 'utf8'),
  composeCi: readFileSync('infra/compose/docker-compose.ci.yml', 'utf8'),
};

assert.equal(checkReleaseGates(workflows), true);

assert.throws(
  () =>
    checkReleaseGates({
      ...workflows,
      trivySetup: workflows.trivySetup.replace('docker cp', 'echo'),
    }),
  /Trivy muss im Forgejo-Job nativ/,
);
assert.throws(
  () =>
    checkReleaseGates({
      ...workflows,
      security: workflows.security.replace(
        'scan-service-images.mjs security-images',
        'scan-service-images.mjs security-images || true',
      ),
    }),
  /Security muss die produktiven Service-Images/,
);
assert.throws(
  () =>
    checkReleaseGates({
      ...workflows,
      security: workflows.security.replace(
        '        run: node scripts/ci/scan-service-images',
        '        if: failure()\n        run: node scripts/ci/scan-service-images',
      ),
    }),
  /Security muss die produktiven Service-Images/,
);
// Audit-Gate (Nachbericht 2026-12-02): prod ab moderate, gesamter Graph ab high,
// beide sperrend. Jede Aufweichung muss die Release-Gates brechen.
for (const [from, to] of [
  ['pnpm audit --prod --audit-level moderate 2>&1', 'pnpm audit --prod --audit-level high 2>&1'],
  [
    'pnpm audit --audit-level high 2>&1 | tee security-audit-full-high.log',
    'pnpm audit --audit-level critical 2>&1 | tee security-audit-full-high.log',
  ],
  [
    'pnpm audit --audit-level high 2>&1 | tee security-audit-full-high.log',
    'pnpm audit --audit-level high 2>&1 | tee security-audit-full-high.log || true',
  ],
  [
    'pnpm audit --audit-level high 2>&1 | tee security-audit-full-high.log',
    'pnpm audit --audit-level high --ignore GHSA-cf2h-pxjq-68xw 2>&1 | tee security-audit-full-high.log',
  ],
  ['          set -o pipefail\n          pnpm audit --prod', '          pnpm audit --prod'],
  ['        run: sh scripts/check-pnpm-supply-chain.sh', '        run: echo guard'],
]) {
  const security = workflows.security.replace(from, to);
  assert.notEqual(security, workflows.security, `Testersetzung greift nicht: ${from}`);
  assert.throws(
    () => checkReleaseGates({ ...workflows, security }),
    /sperrend auditieren/,
    `Aufweichung nicht erkannt: ${to}`,
  );
}
assert.throws(
  () =>
    checkReleaseGates({
      ...workflows,
      security: workflows.security.replace(
        '      - name: Audit full dependency graph (ab high)\n        if: always()',
        "      - name: Audit full dependency graph (ab high)\n        if: github.event_name == 'schedule'",
      ),
    }),
  /dependencies: bedingter Schritt/,
);

assert.throws(
  () =>
    checkReleaseGates({
      ...workflows,
      smoke: workflows.smoke.replace('--project-name "$SMOKE_PROJECT_NAME"', ''),
    }),
  /eindeutigen Compose-Projektnamen/,
);

assert.throws(
  () =>
    checkReleaseGates({
      ...workflows,
      smoke: workflows.smoke.replace('-f "$CI"', ''),
    }),
  /Forgejo-Host-Daemon-Bind-Mounts/,
);

assert.throws(
  () =>
    checkReleaseGates({
      ...workflows,
      composeCi: workflows.composeCi.replace(
        'COPY postgres-init.sh /docker-entrypoint-initdb.d/01-init.sh',
        'RUN true',
      ),
    }),
  /Postgres-Init und n8n-Workflows/,
);

assert.throws(
  () =>
    checkReleaseGates({
      ...workflows,
      composeCi: workflows.composeCi.replace('\nvolumes:\n  n8n_data:\n', '\n'),
    }),
  /Postgres-Init und n8n-Workflows/,
);

assert.throws(
  () =>
    checkReleaseGates({
      ...workflows,
      release: workflows.release.replace(
        'needs: [preflight, full-ci, security-gate]',
        'needs: preflight',
      ),
    }),
  /release muss preflight, full-ci und security-gate benötigen/,
);

assert.throws(
  () =>
    checkReleaseGates({
      ...workflows,
      release: workflows.release.replace(
        '    needs: release\n    runs-on: ubuntu-latest',
        "    needs: release\n    if: vars.UPDATE_MANIFEST_REPO != ''\n    runs-on: ubuntu-latest",
      ),
    }),
  /manifest: job-weites if ist als Gate-Bypass verboten/,
);

assert.throws(
  () =>
    checkReleaseGates({
      ...workflows,
      ci: workflows.ci.replace('  workflow_call:\n', ''),
    }),
  /ci\.yml: on\.workflow_call fehlt/,
);

assert.throws(
  () =>
    checkReleaseGates({
      ...workflows,
      release: workflows.release.replace('push --dry-run', 'status'),
    }),
  /preflight prüft das Manifest-Schreibrecht nicht/,
);

assert.throws(
  () =>
    checkReleaseGates({
      ...workflows,
      release: workflows.release.replace('--worker-image-digest', '--legacy-worker-digest'),
    }),
  /Manifest-Aufruf ohne --worker-image-digest/,
);

// Quality und Release teilen sich eine Gruppe ohne Ref und ohne Abbruch.
for (const name of ['release', 'ci']) {
  for (const [from, to] of [
    ['  group: ci-dienste', '  group: ci-dienste-${{ github.ref }}'],
    ['  cancel-in-progress: false', '  cancel-in-progress: true'],
  ]) {
    assert.ok(workflows[name].includes(from), `${name}: ${from}`);
    assert.throws(
      () => checkReleaseGates({ ...workflows, [name]: workflows[name].replace(from, to) }),
      new RegExp(`${name}\\.yml: gemeinsame, nicht-abbrechende Serialisierung`),
    );
  }
}

assert.throws(
  () =>
    checkReleaseGates({
      ...workflows,
      release: workflows.release.replace('docker manifest inspect', 'docker image inspect'),
    }),
  /schützt vorhandene SemVer-Image-Tags nicht fail-closed vor Überschreiben/,
);

assert.throws(
  () =>
    checkReleaseGates({
      ...workflows,
      release: workflows.release.replace(
        'Registry-Status fuer $ref ist nicht eindeutig',
        'Registry-Fehler wird ignoriert',
      ),
    }),
  /schützt vorhandene SemVer-Image-Tags nicht fail-closed vor Überschreiben/,
);

assert.throws(
  () =>
    checkReleaseGates({
      ...workflows,
      release: workflows.release.replace(
        '${{ steps.meta.outputs.prefix }}/web:${{ steps.meta.outputs.version }}',
        '${{ steps.meta.outputs.prefix }}/web:latest',
      ),
    }),
  /keinen veraenderlichen latest-Tag/,
);

assert.throws(
  () =>
    checkReleaseGates({
      ...workflows,
      release: workflows.release.replace('GIT_ASKPASS_REQUIRE=force', 'GIT_ASKPASS_REQUIRE=never'),
    }),
  /preflight: Manifest-Git-Zugriff muss Askpass erzwingen/,
);

assert.throws(
  () =>
    checkReleaseGates({
      ...workflows,
      release: workflows.release.replace('$GITHUB_ACTOR', 'x'),
    }),
  /preflight: Manifest-Git-Zugriff muss den Forgejo-Akteur als Benutzernamen verwenden/,
);

// Parallele servicebasierte Jobs: eindeutige Host-Ports, PGPORT/DATABASE_URL
// passend zum Service; kein CI-Job wartet per needs auf einen anderen.
assert.throws(
  () =>
    checkReleaseGates({
      ...workflows,
      ci: workflows.ci.replaceAll('15434', '15433'),
    }),
  /Host-Port 15433 wird von db und restore belegt/,
);

assert.throws(
  () =>
    checkReleaseGates({
      ...workflows,
      ci: workflows.ci.replace(
        'DATABASE_URL: postgresql://taxtronik:taxtronik@localhost:15435/',
        'DATABASE_URL: postgresql://taxtronik:taxtronik@localhost:5432/',
      ),
    }),
  /upgrade-path muss PostgreSQL per PGPORT auf einem eigenen Host-Port betreiben/,
);

assert.throws(
  () =>
    checkReleaseGates({
      ...workflows,
      ci: workflows.ci.replace(
        '    timeout-minutes: 60\n',
        '    needs: quality\n    timeout-minutes: 60\n',
      ),
    }),
  /CI-Jobs duerfen nicht per needs aufeinander warten/,
);

// Die frueher in quality gebuendelten Pruefungen bleiben Pflichtjobs.
for (const job of ['lint', 'typecheck', 'unit-tests', 'ops']) {
  assert.throws(
    () =>
      checkReleaseGates({
        ...workflows,
        ci: workflows.ci.replace(`\n  ${job}:\n`, `\n  ${job}-entfernt:\n`),
      }),
    new RegExp(`Job ${job} fehlt`),
  );
}

assert.throws(
  () =>
    checkReleaseGates({
      ...workflows,
      release: workflows.release.replace(
        '"https://x@${REPO_NOSCHEME}"',
        '"https://x:${UPDATE_MANIFEST_TOKEN}@${REPO_NOSCHEME}"',
      ),
    }),
  /preflight: Manifest-Token darf nicht in einer Git-URL stehen/,
);

assert.throws(
  () =>
    checkReleaseGates({
      ...workflows,
      release: workflows.release.replace('bash scripts/release/smoke-release-images.sh', 'true'),
    }),
  /nicht vor dem Registry-Push als Stack getestet/,
);

assert.throws(
  () =>
    checkReleaseGates({
      ...workflows,
      release: workflows.release.replace('--format cyclonedx', '--format table'),
    }),
  /keine CycloneDX-SBOMs/,
);

assert.throws(
  () =>
    checkReleaseGates({
      ...workflows,
      release: workflows.release.replaceAll(
        '--docker-host "$TRIVY_DOCKER_HOST"',
        '--docker-host unix:///var/run/docker.sock',
      ),
    }),
  /Trivy muss im Forgejo-Job nativ/,
);

// ACCESS-TENANT-RLS-001: Kanzlei und Portal gehen nur zusammen und getrennt in einen Release.
for (const smoke of [
  workflows.smoke.replace(' app portal worker lesedienst n8n', ' app worker lesedienst n8n'),
  workflows.smoke.replace(/^node "\$ROOT\/scripts\/ci\/check-prozesstrennung\.mjs".*$/m, 'true'),
]) {
  assert.throws(() => checkReleaseGates({ ...workflows, smoke }), /Kanzlei(?:,| und) Portal/);
}

// DOC-OBJECT-LOCK-001: Ein laufendes S3-Gateway allein bestätigt keine Schutz-Buckets.
assert.throws(
  () =>
    checkReleaseGates({
      ...workflows,
      smoke: workflows.smoke.replace('run --rm --no-deps seaweedfs-init', 'ps seaweedfs-init'),
    }),
  /Object Store vor Kanzlei, Portal und Worker initialisieren/,
);

process.stdout.write('Release-gate structure tests passed.\n');
