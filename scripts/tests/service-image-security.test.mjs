// Fachkatalog: ASSURANCE-RELEASE-EVIDENCE-001
import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { execFile, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { URL } from 'node:url';
import { promisify } from 'node:util';
import { applyAdvisories, nvdUrl } from '../ci/clamav-advisories.mjs';
import {
  assessLibraries,
  libraryInventoryScript,
  libxml2NvdUrl,
  libxml2Version,
  parseLibraryInventory,
} from '../ci/clamav-libraries.mjs';
import {
  checkClamavLibraries,
  checkEngine as inspectEngine,
  packageFindings,
  productionInventory,
  serviceInventory,
} from '../ci/scan-service-images.mjs';

const digest = 'sha256:' + 'a'.repeat(64);
const clamav = { image: `clamav/clamav:1.5.5@${digest}` };
const feed = ['1.5.2', '1.5.5', '1.4.7'].map((version) => ({
  tag_name: 'clamav-' + version,
  draft: false,
  prerelease: false,
  body: 'Fixes CVE-2026-76417.',
}));
const matrix = [
  '| Feature release | First Published | Latest patch version | Patch versions continue until |',
  '| 1.5 | Oct-7 2025 | 1.5.5 | 1.6 + 4 months, or 1.7 |',
  '| **1.4  LTS** | **Aug-15 2024** | **1.4.7** | **Aug-15 2027**  (3 years) |',
  '| 1.3 | Feb-7 2024 | 1.3.2 | Dec-15 2024 (1.4 + 4 months, or 1.5) |',
].join('\n');
const checkEngine = (image, version, notes, support = matrix, time = '2026-11-21') =>
  inspectEngine(image, version, notes, support, Date.parse(time));

test('Inventar erfasst neue Fremdimages, dedupliziert und erkennt fremde dynamische oder ungepinnte Ziele', () => {
  const postgres = { image: 'postgres:18-alpine@sha256:' + 'b'.repeat(64) };
  const { images } = serviceInventory({ clamav, postgres, 'tcms-db': postgres });
  assert.equal(images.length, 2);
  assert.deepEqual(images[1].services, ['postgres', 'tcms-db']);
  for (const image of ['external/tool:latest', '${FOREIGN_IMAGE}', undefined]) {
    assert.throws(() => serviceInventory({ clamav, cron: { image } }), /Digest fehlt bei cron/);
  }
  assert.throws(
    () => serviceInventory({ clamav: { image: 'other/clamav:1.5.5@' + digest } }),
    /offiziellen Versions-Tag/,
  );
  assert.throws(() => serviceInventory({ postgres }), /ClamAV/);
});

test('jeder Dienst der ausgelieferten Compose-Dateien ist als eigenes oder fremdes Image zugeordnet', () => {
  const dienste = productionInventory().images.flatMap(({ services }) => services);
  assert.ok(dienste.includes('postgres') && dienste.includes('traefik'));
  // Images dieses Repositorys prüft der Release-Job, nicht dieses Inventar.
  assert.ok(!dienste.includes('portal') && !dienste.includes('lesedienst'));
});

test('ein optionales Overlay verdrängt das im Standardbetrieb eingesetzte Image nicht aus dem Inventar', () => {
  const first = { image: 'postgres:18-alpine@sha256:' + 'b'.repeat(64) };
  const other = { image: 'postgres:18-alpine@sha256:' + 'c'.repeat(64) };
  const base = { clamav, postgres: first };
  const overlay = { clamav, postgres: other, 'tcms-db': first };
  const { images } = serviceInventory(base, overlay, overlay);
  assert.deepEqual(
    images.map(({ image, services }) => [image, services]),
    [
      [clamav.image, ['clamav']],
      [first.image, ['postgres', 'tcms-db']],
      [other.image, ['postgres']],
    ],
  );
  assert.throws(
    () =>
      serviceInventory(base, {
        ...overlay,
        clamav: { image: clamav.image.replace('1.5.5', '1.5.2') },
      }),
    /Abweichender ClamAV-Pin/,
  );
});

test('Compose, Smoke-Basis und E2E verwenden denselben ClamAV-Pin', () => {
  const refs = [
    'infra/compose/docker-compose.yml',
    'infra/compose/docker-compose.ci.yml',
    '.forgejo/workflows/ci.yml',
  ].map(
    (file) =>
      readFileSync(file, 'utf8').match(
        /^\s*(?:image:\s*|FROM\s+)(clamav\/clamav:\d+\.\d+\.\d+@sha256:[0-9a-f]{64})\s*$/m,
      )?.[1],
  );
  assert.ok(refs[0]);
  assert.deepEqual(refs, [refs[0], refs[0], refs[0]]);
});

test('Postgres, Redis, SeaweedFS und n8n laufen in den zugehörigen Prüf- und Betriebsprofilen mit identischem Digest', () => {
  const compose = 'infra/compose/docker-compose';
  const ci = '.forgejo/workflows/ci.yml';
  const sources = {
    'postgres:18-alpine': [
      compose + '.yml',
      compose + '.tcms.yml',
      compose + '.fibu.yml',
      compose + '.ci.yml',
      ci,
    ],
    'redis:7-alpine': [compose + '.yml', compose + '.ci.yml', ci],
    'chrislusf/seaweedfs:': [compose + '.yml', compose + '.ci.yml', ci],
    'n8nio/n8n:': [compose + '.app.yml', compose + '.dev.yml', compose + '.ci.yml'],
  };
  for (const [image, files] of Object.entries(sources)) {
    const pins = files.flatMap((file) => {
      // Compose image, Dockerfile FROM und eigenständiges Imageargument von docker create.
      // Redis steht je Datei zweimal: Kanzlei und Mandantenportal haben je ein eigenes.
      const refs = readFileSync(file, 'utf8')
        .split(/\r?\n/)
        .map((line) =>
          line
            .trim()
            .replace(/^(?:image:\s+|FROM\s+)/, '')
            .replace(/\s+\\$/, ''),
        )
        .filter((line) => line.startsWith(image));
      assert.ok(refs.length > 0, image + ' in ' + file);
      for (const ref of refs) assert.match(ref, /^[^\s@]+@sha256:[0-9a-f]{64}$/);
      return refs;
    });
    assert.equal(new Set(pins).size, 1, image + ': ' + pins.join(', '));
  }
});

test('AWS-CLI nutzt denselben Digest für Betrieb, Init, E2E und Wiederherstellung', () => {
  const expected = new Map([
    ['infra/compose/docker-compose.yml', 1],
    ['infra/compose/docker-compose.ci.yml', 1],
    ['.forgejo/workflows/ci.yml', 2],
    ['scripts/ops-lib.sh', 1],
    ['.env.example', 1],
    ['docs/operations/disaster-recovery.md', 1],
  ]);
  const pins = new Set();
  for (const [file, count] of expected) {
    const refs = readFileSync(file, 'utf8').match(/amazon\/aws-cli:[^\s"'\\]+/g) ?? [];
    assert.equal(refs.length, count, file);
    for (const ref of refs) {
      assert.match(ref, /^amazon\/aws-cli:[\w.-]+@sha256:[0-9a-f]{64}$/, file);
      pins.add(ref);
    }
  }
  assert.equal(pins.size, 1, [...pins].join(', '));
});

test('Engine-Gate vergleicht den Binary-Stand innerhalb seiner Herstellerlinie numerisch', () => {
  assert.equal(checkEngine(clamav.image, 'ClamAV 1.5.5/28188', feed).status, 'passed');
  const old = checkEngine(clamav.image.replace('1.5.5', '1.5.2'), 'ClamAV 1.5.2/28017', feed);
  assert.equal(old.status, 'update-required');
  assert.deepEqual(
    old.newer.map(({ version, cves }) => [version, cves]),
    [['1.5.5', ['CVE-2026-76417']]],
  );
  const withUpdates = [
    ...feed,
    { ...feed[0], tag_name: 'clamav-1.5.10', body: 'Maintenance release' },
  ];
  assert.equal(checkEngine(clamav.image, 'ClamAV 1.5.5', withUpdates).newer[0].version, '1.5.10');
  const beta = { ...withUpdates.at(-1), prerelease: true };
  assert.equal(checkEngine(clamav.image, 'ClamAV 1.5.5', [...feed, beta]).status, 'passed');
});

test('fehlender Herstellerbeleg, unlesbarer Releasehinweis und falsches Binary brechen die Engineprüfung ab', () => {
  assert.throws(() => checkEngine(clamav.image, 'ClamAV 1.5.2', feed), /Binärversion/);
  assert.throws(() => checkEngine(clamav.image, 'ClamAV 1.5.5', []), /Herstellerbestätigung/);
  assert.throws(
    () => checkEngine(clamav.image, 'ClamAV 1.5.5', [...feed, { ...feed[0], body: '' }]),
    /Herstellerhinweis/,
  );
});

test('kritischer Patchsupport folgt der Herstellerfrist der jeweiligen Linie, einschließlich älterer LTS', () => {
  const check = (v, notes, support, time) =>
    checkEngine(clamav.image.replace('1.5.5', v), 'ClamAV ' + v, notes, support, time);
  const release = (v, date) => ({ ...feed[0], tag_name: 'clamav-' + v, published_at: date });
  const notes = [...feed, release('1.3.2', '2025-01-03'), release('1.6.0', '2026-10-31T12:15:00Z')];
  assert.equal(check('1.3.2', notes).status, 'update-required');
  assert.equal(check('1.4.7', notes).status, 'passed');
  assert.equal(check('1.4.7', notes, matrix, '2027-08-15').status, 'update-required');
  assert.equal(check('1.5.5', notes, matrix, '2027-02-27').status, 'passed');
  assert.equal(check('1.5.5', notes, matrix, '2027-02-28').status, 'update-required');
  assert.equal(
    check('1.5.5', [...notes, release('1.7.0', '2026-11-01')]).status,
    'update-required',
  );
  assert.equal(
    check('1.5.5', [...feed, { ...notes.at(-1), prerelease: true }], matrix, '2028-01-01').status,
    'passed',
  );
  assert.equal(
    check('1.5.5', feed, matrix.replace('| 1.5.5 |', '| 1.5.6 |')).status,
    'update-required',
  );
  assert.throws(
    () => check('1.5.5', feed, matrix.replace('1.6 + 4 months, or 1.7', 'pending')),
    /Unbekannte/,
  );
  assert.throws(() => check('1.5.5', feed, ''), /Supportmatrix/);
  assert.throws(
    () => check('1.5.5', [...feed, release('1.6.1', '2026-11-01')]),
    /Veröffentlichungsdatum/,
  );
});

test('exakte CPE sperrt betroffene Engine auch bei aktuellem Patch und einer Meldung in einer anderen Linie', () => {
  const engine = { actual: '1.4.7', status: 'passed' };
  const source = (v, date, body) => ({
    ...feed[0],
    tag_name: 'clamav-' + v,
    published_at: date,
    body,
  });
  const notices = [
    source('1.4.0', '2024-08-15', 'Feature release'),
    source('1.4.7', '2026-11-18', 'Maintenance'),
    source('1.5.3', '2026-08-01', 'CVE-2099-1111 and CVE-2099-1112'),
  ];
  const match = {
    vulnerable: true,
    criteria: 'cpe:2.3:a:clamav:clamav:*:*:*:*:*:*:*:*',
    versionStartIncluding: '1.4.7',
    versionEndExcluding: '1.4.8',
  };
  const other = {
    vulnerable: true,
    criteria: 'cpe:2.3:a:cisco:web_security_appliance:9.1.0-070:*:*:*:*:*:*:*',
  };
  const node = (...criteria) => ({ operator: 'OR', cpeMatch: criteria });
  const rec = (id, config) => ({ cve: { id, configurations: [config] } });
  const records = [
    rec('CVE-2099-1111', { nodes: [node(match)] }),
    rec('CVE-2016-1405', { operator: 'AND', nodes: [node(match), node(other)] }),
  ];
  const response = {
    version: '2.0',
    startIndex: 0,
    totalResults: 2,
    timestamp: '2026-11-21T12:00:00Z',
    vulnerabilities: records,
  };
  const verdict = applyAdvisories(engine, notices, response);
  assert.equal(verdict.status, 'vulnerable');
  assert.deepEqual(
    verdict.nvd.affected.map(({ cve }) => cve),
    ['CVE-2099-1111'],
  );
  assert.deepEqual(
    verdict.nvd.conditional.map(({ cve }) => cve),
    ['CVE-2016-1405'],
  );
  assert.deepEqual(verdict.crossLineReview, [{ tag: 'clamav-1.5.3', cves: ['CVE-2099-1112'] }]);
  assert.equal(
    new URL(nvdUrl(engine.actual)).searchParams.get('cpeName'),
    'cpe:2.3:a:clamav:clamav:1.4.7:*:*:*:*:*:*:*',
  );
  assert.ok(new URL(nvdUrl(engine.actual)).searchParams.has('isVulnerable'));
  const latest = { ...engine, actual: '1.4.8' };
  assert.equal(applyAdvisories(latest, notices, response).status, 'passed');
  const handled = [...notices, source('1.4.8', '2026-11-21', 'CVE-2099-1112')];
  assert.deepEqual(applyAdvisories(engine, handled, response).crossLineReview, []);
  assert.throws(
    () => applyAdvisories(engine, notices, { ...response, totalResults: 3 }),
    /Unvollständige NVD-Antwort/,
  );
  assert.throws(
    () =>
      applyAdvisories(engine, notices, {
        ...response,
        vulnerabilities: [{ cve: { id: 'CVE-2099-1111' } }, records[1]],
      }),
    /NVD-Treffer/,
  );
});

// Ausgabe des Inventarskripts für clamav/clamav:1.5.5@sha256:cc5dfc09… am 2. Dezember 2026.
const libraryOutput = [
  'unowned /usr/lib/libclamav.so.12.1.0',
  'unowned /usr/lib/libclammspack.so.0.8.0',
  'unowned /usr/lib/libclamunrar.so.12.1.0',
  'unowned /usr/lib/libclamunrar_iface.so.12.1.0',
  'unowned /usr/lib/libfreshclam.so.4.0.0',
  'unowned /usr/lib/libxml2.so',
  'unowned /usr/lib/libxml2.so.16',
  'unowned /usr/lib/libxml2.so.16.1.4',
  'owned 27',
  '',
].join('\n');
const libxml2Bytes = (...markers) =>
  Buffer.from(['\x7fELF', ...markers, 'xmlParserVersion'].join('\0'), 'latin1');
const libxml2Range = (extra = {}) => ({
  vulnerable: true,
  criteria: 'cpe:2.3:a:xmlsoft:libxml2:*:*:*:*:*:*:*:*',
  versionEndExcluding: '2.15.4',
  ...extra,
});
const nvdRecord = (id, ...configurations) => ({ cve: { id, configurations } });
const nvdAnswer = (...records) => ({
  version: '2.0',
  startIndex: 0,
  totalResults: records.length,
  timestamp: '2026-12-02T22:15:39.184',
  vulnerabilities: records,
});
const libxml2Answer = nvdAnswer(
  nvdRecord('CVE-2026-86144', { nodes: [{ operator: 'OR', cpeMatch: [libxml2Range()] }] }),
  nvdRecord('CVE-2015-6838', {
    operator: 'AND',
    nodes: [
      {
        operator: 'OR',
        cpeMatch: [{ vulnerable: true, criteria: 'cpe:2.3:a:php:php:*:*:*:*:*:*:*:*' }],
      },
      { operator: 'OR', cpeMatch: [libxml2Range({ versionEndExcluding: '2.16.0' })] },
    ],
  }),
  nvdRecord('CVE-2026-0989', {
    nodes: [{ operator: 'OR', cpeMatch: [libxml2Range({ versionEndExcluding: '2.14.0' })] }],
  }),
  nvdRecord('CVE-2099-0001', {
    nodes: [
      {
        operator: 'OR',
        cpeMatch: [
          { vulnerable: true, criteria: 'cpe:2.3:o:netapp:h300s_firmware:-:*:*:*:*:*:*:*' },
        ],
      },
    ],
  }),
);

test('Bibliotheken ohne APK-Paket im ClamAV-Image werden zugeordnet', () => {
  const inventory = parseLibraryInventory(libraryOutput);
  assert.equal(inventory.owned, 27);
  assert.equal(inventory.engine.length, 5);
  assert.deepEqual(inventory.libxml2, [
    '/usr/lib/libxml2.so',
    '/usr/lib/libxml2.so.16',
    '/usr/lib/libxml2.so.16.1.4',
  ]);
  assert.deepEqual(inventory.unknown, []);
  assert.deepEqual(parseLibraryInventory('unowned /usr/lib/libjson-c.so.5.4.0\nowned 27').unknown, [
    '/usr/lib/libjson-c.so.5.4.0',
  ]);
  // Ohne lesbare Paketdatenbank hätte keine Bibliothek ein Paket.
  assert.throws(
    () => parseLibraryInventory('unowned /usr/lib/libxml2.so.16\nowned 0'),
    /Paketzuordnung/,
  );
  assert.throws(() => parseLibraryInventory(''), /Paketzuordnung/);
  assert.throws(() => parseLibraryInventory('ERROR: kaputt\nowned 3'), /Unerwartete Zeile/);
  assert.match(libraryInventoryScript, /apk info -W/);
});

test('libxml2-Version stammt eindeutig aus der Versionskennung der Bibliothek', () => {
  assert.equal(libxml2Version(libxml2Bytes('21504')), '2.15.4');
  assert.equal(libxml2Version(libxml2Bytes('21309', '21309')), '2.13.9');
  assert.equal(libxml2Version(libxml2Bytes('21504-GITv2.15.4')), '2.15.4');
  assert.throws(() => libxml2Version(libxml2Bytes('libxml2')), /nicht eindeutig/);
  assert.throws(() => libxml2Version(libxml2Bytes('21504', '21309')), /nicht eindeutig/);
  // Eine Zahl innerhalb längerer Zeichenketten zählt nicht.
  assert.throws(() => libxml2Version(libxml2Bytes('build 21504')), /nicht eindeutig/);
});

test('mitgebaute libxml2 sperrt bei passendem NVD-Bereich und unbekannte Bibliotheken machen den Scan unvollständig', () => {
  const inventory = parseLibraryInventory(libraryOutput);
  const files = (version) =>
    inventory.libxml2.map((path) => ({ path, version, sha256: 'b'.repeat(64) }));

  const current = assessLibraries(inventory, files('2.15.4'), libxml2Answer);
  assert.equal(current.status, 'passed');
  assert.equal(current.libxml2.version, '2.15.4');
  assert.equal(current.libxml2.nvd.checked, 4);
  assert.deepEqual(current.libxml2.nvd.affected, []);
  assert.deepEqual(
    current.libxml2.nvd.conditional.map(({ cve }) => cve),
    ['CVE-2015-6838'],
  );

  const older = assessLibraries(inventory, files('2.15.3'), libxml2Answer);
  assert.equal(older.status, 'vulnerable');
  assert.deepEqual(
    older.libxml2.nvd.affected.map(({ cve }) => cve),
    ['CVE-2026-86144'],
  );

  const unknown = { ...inventory, unknown: ['/usr/lib/libjson-c.so.5.4.0'] };
  assert.equal(assessLibraries(unknown, files('2.15.4'), libxml2Answer).status, 'incomplete');

  const packaged = { ...inventory, libxml2: [] };
  const withoutBundle = assessLibraries(packaged, [], null);
  assert.equal(withoutBundle.status, 'passed');
  assert.equal(withoutBundle.libxml2, null);

  const mixed = files('2.15.4');
  mixed[0] = { ...mixed[0], version: '2.13.9' };
  assert.throws(() => assessLibraries(inventory, mixed, libxml2Answer), /unterschiedliche/);
  assert.throws(
    () => assessLibraries(inventory, files('2.15.4').slice(1), libxml2Answer),
    /gelesen/,
  );
  assert.throws(
    () => assessLibraries(inventory, files('2.15.4'), { ...libxml2Answer, totalResults: 5 }),
    /Unvollständige NVD-Antwort für libxml2/,
  );
  assert.throws(
    () => assessLibraries(inventory, files('2.15.4'), nvdAnswer({ cve: { id: 'CVE-2026-1' } })),
    /NVD-Treffer/,
  );
  assert.throws(() => assessLibraries(inventory, files('2.15.4'), null), /Unvollständige NVD/);
});

test('der Scanner liest jede mitgebaute libxml2 im Image und fragt die NVD produktweit ab', () => {
  const calls = [];
  const run = (image, entrypoint, args) => {
    calls.push([entrypoint, ...args]);
    return entrypoint === '/bin/sh' ? Buffer.from(libraryOutput) : libxml2Bytes('21504');
  };
  const urls = [];
  const read = (url) => {
    urls.push(url);
    return JSON.stringify(libxml2Answer);
  };
  const result = checkClamavLibraries(clamav.image, run, read);
  assert.equal(result.status, 'passed');
  assert.equal(result.image, clamav.image);
  assert.equal(result.platform, 'linux/amd64');
  assert.deepEqual(calls[0], ['/bin/sh', '-c', libraryInventoryScript]);
  assert.deepEqual(
    calls.slice(1),
    parseLibraryInventory(libraryOutput).libxml2.map((path) => ['/bin/cat', path]),
  );
  assert.ok(result.libxml2.files.every(({ sha256 }) => /^[0-9a-f]{64}$/.test(sha256)));
  assert.deepEqual(urls, [libxml2NvdUrl()]);
  const query = new URL(libxml2NvdUrl()).searchParams;
  assert.equal(query.get('virtualMatchString'), 'cpe:2.3:a:xmlsoft:libxml2');
  assert.equal(query.get('cpeName'), null);

  const older = (image, entrypoint) =>
    entrypoint === '/bin/sh' ? Buffer.from(libraryOutput) : libxml2Bytes('21503');
  assert.equal(checkClamavLibraries(clamav.image, older, read).status, 'vulnerable');

  const packaged = () => Buffer.from('unowned /usr/lib/libclamav.so.12.1.0\nowned 29\n');
  const unused = () => assert.fail('ohne mitgebaute libxml2 keine NVD-Abfrage');
  assert.equal(checkClamavLibraries(clamav.image, packaged, unused).status, 'passed');
});

test('Gate unterscheidet CRITICAL mit Fix, ungefixte Befunde und fehlende Paketabdeckung', () => {
  const report = {
    SchemaVersion: 2,
    Results: [
      {
        Packages: [{ Name: 'libxml2' }],
        Vulnerabilities: [
          { Severity: 'HIGH', FixedVersion: '2' },
          { Severity: 'CRITICAL' },
          { Severity: 'CRITICAL', FixedVersion: '2' },
        ],
      },
    ],
  };
  assert.deepEqual(packageFindings(report), { high: 1, critical: 2, criticalWithFix: 1 });
  assert.deepEqual(packageFindings({ SchemaVersion: 2, Results: [{ Packages: [{}] }] }), {
    high: 0,
    critical: 0,
    criticalWithFix: 0,
  });
  assert.throws(() => packageFindings({ SchemaVersion: 2, Results: [] }), /Paketinventar/);
});

test('der geplante Bot-Lauf erreicht die tägliche ClamAV-Regel und das normale Montagsfenster', () => {
  const config = JSON.parse(readFileSync('renovate.json', 'utf8'));
  const workflow = readFileSync('.forgejo/workflows/renovate.yml', 'utf8');
  assert.match(workflow, /cron: '23 3 \* \* \*'/);
  assert.deepEqual(config.schedule, ['before 7am on monday']);
  const general = config.packageRules.findIndex((rule) => rule.groupName === 'Container-Images');
  const separate = config.packageRules.find(
    (rule) => rule.matchPackageNames?.includes('clamav/clamav') && rule.separateMinorPatch,
  );
  assert.deepEqual(separate?.matchDatasources, ['docker']);
  assert.equal(separate.matchUpdateTypes, undefined);
  const special = config.packageRules.findIndex((rule) => rule.groupName === 'ClamAV');
  assert.ok(general >= 0 && special > general);
  const rule = config.packageRules[special];
  assert.deepEqual(rule.matchPackageNames, ['clamav/clamav']);
  assert.deepEqual(rule.matchUpdateTypes, ['patch', 'digest']);
  assert.deepEqual(rule.schedule, ['at any time']);
  assert.deepEqual(rule.matchDatasources, ['docker']);
  assert.equal(rule.groupName, 'ClamAV');
  assert.ok(rule.prPriority > 0);
});

test('ein fehlender Docker-Zugang liefert einen technischen Fehler und einen Nachweis', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'service-image-security-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const env = Object.fromEntries(
    Object.entries(process.env).filter(([key]) => key.toLowerCase() !== 'path'),
  );
  const run = spawnSync(process.execPath, ['scripts/ci/scan-service-images.mjs', dir], {
    env: { ...env, PATH: dir },
    encoding: 'utf8',
  });
  assert.equal(run.status, 2, run.stderr);
  const report = JSON.parse(readFileSync(join(dir, 'scan-error.json'), 'utf8'));
  assert.equal(report.status, 'error');
  assert.match(report.error, /docker/i);
});

test('eine abgelehnte Herstellerabfrage nennt den Stand des Anfragelimits, eine gelungene liefert nur den Inhalt', async (t) => {
  const server = createServer((request, response) => {
    if (request.url === '/ok') return response.end('{"stand":1}');
    response.writeHead(403, { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': '1796000000' });
    response.end('rate limit exceeded');
  });
  t.after(() => server.close());
  await once(server.listen(0, '127.0.0.1'), 'listening');
  // Eigener Prozess: readSource wartet synchron auf curl, der Server läuft hier.
  const read = async (path) => {
    const url = `http://127.0.0.1:${server.address().port}${path}`;
    const script = `import { readSource } from './scripts/ci/scan-service-images.mjs';
      try { console.log(readSource(${JSON.stringify(url)})); } catch (error) { console.log(error.message); }`;
    const args = ['--input-type=module', '--eval', script];
    return promisify(execFile)(process.execPath, args, { encoding: 'utf8' });
  };

  assert.deepEqual(await read('/ok'), { stdout: '{"stand":1}\n', stderr: '' });
  const { stdout } = await read('/limit');
  assert.match(stdout, /403/);
  assert.match(stdout, /x-ratelimit-remaining=0 x-ratelimit-reset=1796000000 retry-after=/);
});
