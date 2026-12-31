#!/usr/bin/env node
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { posix } from 'node:path';
import { pathToFileURL } from 'node:url';

const DIGEST = /@sha256:[0-9a-f]{64}(?:\s|$)/;
export const REQUIRED_RECURSIVE_DOCKERIGNORE_PATTERNS = [
  '**/node_modules',
  '**/.next',
  '**/.turbo',
  '**/dist',
  '**/build',
  '**/out',
  '**/coverage',
  '**/.env',
  '**/.env.*',
  '**/.admin-credentials.txt',
  '**/licensing-private-*.pem',
  '**/backup-manifest-private.pem',
  '/apps/web/backups',
  '.taxtronik.state',
  '.taxtronik.migration-pending',
  '.taxtronik.database-restored',
  '.codex-run',
  '.claude-stage',
  '/.taxtronik/signal-llm',
];
export const REQUIRED_COMPOSE_SECRETS = [
  'AUTH_SECRET',
  'PORTAL_AUTH_SECRET',
  'SECRET_BOX_KEY',
  'N8N_ENCRYPTION_KEY',
  'N8N_RUNNERS_AUTH_TOKEN',
];

// Globale ARGs vor dem ersten FROM duerfen das Basisimage tragen
// (`ARG NODE_BASE_IMAGE=...` + `FROM ${NODE_BASE_IMAGE}`). Der Default muss
// dann selbst digest-gepinnt sein; Stage-lokale ARGs gelten in FROM nicht.
export function globalArgDefaults(source) {
  const defaults = new Map();
  for (const raw of source.split(/\r?\n/)) {
    const line = raw.trim();
    if (/^FROM\s+/i.test(line)) break;
    const match = /^ARG\s+([A-Za-z_][A-Za-z0-9_]*)(?:=(\S+))?\s*$/i.exec(line);
    if (match) defaults.set(match[1], match[2] ?? '');
  }
  return defaults;
}

function resolveFromLine(line, args) {
  return line.replace(
    /^(FROM\s+(?:--platform=\S+\s+)?)(?:\$\{([A-Za-z_][A-Za-z0-9_]*)\}|\$([A-Za-z_][A-Za-z0-9_]*))(?=\s|$)/i,
    (whole, prefix, braced, bare) => {
      const value = args.get(braced ?? bare);
      return value ? `${prefix}${value}` : whole;
    },
  );
}

export function unpinnedFromLines(source, fileName = '<Dockerfile>') {
  const args = globalArgDefaults(source);
  return source
    .split(/\r?\n/)
    .map((line, index) => ({ line: line.trim(), number: index + 1 }))
    .filter(({ line }) => /^FROM\s+/i.test(line))
    .filter(({ line }) => !/^FROM\s+scratch(?:\s|$)/i.test(line))
    .map((entry) => ({ ...entry, resolved: resolveFromLine(entry.line, args) }))
    .filter(({ resolved }) => !DIGEST.test(resolved))
    .map(
      ({ line, number, resolved }) =>
        `${fileName}:${number}: ${line}${resolved === line ? '' : ` (= ${resolved})`}`,
    );
}

// R-09: Web und Worker bauen Builder und Runtime auf exakt derselben Basis.
// Ein gemeinsamer ARG verhindert, dass die Digests wieder zufaellig
// auseinanderlaufen.
export const SHARED_BASE_ARG = 'NODE_BASE_IMAGE';

export function checkSharedNodeBase(files) {
  const bases = files.map(({ name, source }) => {
    const base = globalArgDefaults(source).get(SHARED_BASE_ARG);
    if (!base || !DIGEST.test(base)) {
      throw new Error(
        `${name}: ARG ${SHARED_BASE_ARG}=<image>@sha256:<digest> fehlt vor dem ersten FROM.`,
      );
    }
    for (const stage of ['builder', 'runner']) {
      const pattern = new RegExp(
        `^FROM\\s+\\$\\{${SHARED_BASE_ARG}\\}\\s+AS\\s+${stage}\\s*$`,
        'im',
      );
      if (!pattern.test(source)) {
        throw new Error(
          `${name}: Stage ${stage} muss FROM \${${SHARED_BASE_ARG}} AS ${stage} sein.`,
        );
      }
    }
    return { name, base };
  });
  if (new Set(bases.map(({ base }) => base)).size !== 1) {
    throw new Error(
      `Web und Worker muessen dieselbe Basis verwenden:\n${bases
        .map(({ name, base }) => `${name}: ${base}`)
        .join('\n')}`,
    );
  }
  return true;
}

// Das Tag der gemeinsamen Basis nennt die volle Node-Version; sie muss .nvmrc
// entsprechen (wie HOST_NODE_VERSION in scripts/ops-lib.sh). Sonst laufen
// Images und Host/CI auf verschiedenen Node-Ständen (F8, fibu D-65).
export function checkNodeBaseMatchesNvmrc(files, nvmrc) {
  const expected = nvmrc.trim();
  for (const { name, source } of files) {
    const base = globalArgDefaults(source).get(SHARED_BASE_ARG) ?? '';
    const match = /^node:(\d+\.\d+\.\d+)-alpine[0-9.]*@sha256:[0-9a-f]{64}$/.exec(base);
    if (!match) {
      throw new Error(
        `${name}: ${SHARED_BASE_ARG} muss node:<Version aus .nvmrc>-alpine<Version>@sha256:<digest> sein (ist: ${base}).`,
      );
    }
    if (match[1] !== expected) {
      throw new Error(
        `${name}: ${SHARED_BASE_ARG} nutzt Node ${match[1]}, .nvmrc verlangt ${expected}.`,
      );
    }
  }
  return true;
}

// Der Pin gilt nur, solange kein Build-Aufruf den ARG per --build-arg oder
// build-args ersetzt.
export function checkSharedBaseNotOverridden(sources) {
  const offenders = sources
    .filter(({ source }) => source.includes(SHARED_BASE_ARG))
    .map(({ name }) => name);
  if (offenders.length > 0) {
    throw new Error(
      `${SHARED_BASE_ARG} darf beim Build nicht ueberschrieben werden: ${offenders.join(', ')}`,
    );
  }
  return true;
}

export function checkDockerfiles(files) {
  const findings = files.flatMap(({ name, source }) => unpinnedFromLines(source, name));
  if (findings.length > 0) {
    throw new Error(
      `Docker-Basisimages müssen unveränderlich per sha256-Digest gepinnt sein:\n${findings.join('\n')}`,
    );
  }
  return true;
}

export function checkDockerignore(source) {
  const entries = new Set(
    source
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter((line) => line && !line.startsWith('#')),
  );
  const missing = REQUIRED_RECURSIVE_DOCKERIGNORE_PATTERNS.filter(
    (pattern) => !entries.has(pattern),
  );
  if (missing.length > 0) {
    throw new Error(
      `.dockerignore muss Build-Artefakte und lokale Betriebsdaten ausschließen; fehlend: ${missing.join(', ')}`,
    );
  }
  return true;
}

export function checkRequiredComposeSecrets(source) {
  for (const secret of REQUIRED_COMPOSE_SECRETS) {
    const references = source.match(new RegExp(`\\$\\{${secret}(?::[^}]*)?\\}`, 'g')) ?? [];
    if (references.length === 0) {
      throw new Error(`Produktiv-Compose referenziert ${secret} nicht.`);
    }
    const unguarded = references.filter((reference) => !reference.startsWith(`\${${secret}:?`));
    if (unguarded.length > 0) {
      throw new Error(
        `Produktiv-Compose muss ${secret} per \${${secret}:?...} bereits bei der Interpolation erzwingen.`,
      );
    }
  }

  if (!source.includes('${N8N_LEGACY_CALLBACKS_ENABLED:-false}')) {
    throw new Error(
      'Produktiv-Compose muss N8N_LEGACY_CALLBACKS_ENABLED explizit mit Default false durchreichen.',
    );
  }
  const legacyWebhookReferences = source.match(/\$\{N8N_WEBHOOK_BASE_URL(?::[^}]*)?\}/g) ?? [];
  if (
    legacyWebhookReferences.length === 0 ||
    legacyWebhookReferences.some((reference) => reference !== '${N8N_WEBHOOK_BASE_URL:-}')
  ) {
    throw new Error(
      'Produktiv-Compose muss N8N_WEBHOOK_BASE_URL als default-leeren Legacy-Opt-in durchreichen.',
    );
  }
  const hmacReferences = source.match(/\$\{N8N_HMAC_SECRET(?::[^}]*)?\}/g) ?? [];
  if (hmacReferences.length === 0) {
    throw new Error(
      'Produktiv-Compose referenziert den optionalen N8N_HMAC_SECRET-Legacy-Fallback nicht.',
    );
  }
  if (hmacReferences.some((reference) => reference.startsWith('${N8N_HMAC_SECRET:?'))) {
    throw new Error(
      'Produktiv-Compose darf N8N_HMAC_SECRET bei default-off Legacy-Callbacks nicht global erzwingen.',
    );
  }
  return true;
}

export function checkWebRuntimeDockerfile(source) {
  if (!/^\s*HOSTNAME=0\.0\.0\.0\s*\\?\s*$/m.test(source)) {
    throw new Error(
      'Web-Runtime muss HOSTNAME=0.0.0.0 setzen, damit der Loopback-HEALTHCHECK den Standalone-Server erreicht.',
    );
  }
  if (!/^HEALTHCHECK[\s\S]*127\.0\.0\.1:3000\/api\/live/m.test(source)) {
    throw new Error('Web-Runtime braucht einen lokalen Docker-HEALTHCHECK gegen /api/live.');
  }
  return true;
}

export function checkRuntimePackageManagersRemoved(source, fileName = '<Dockerfile>') {
  const lastFrom = source.toLowerCase().lastIndexOf('\nfrom ');
  const runtime = lastFrom >= 0 ? source.slice(lastFrom) : source;
  for (const path of [
    '/usr/local/lib/node_modules/npm',
    '/usr/local/lib/node_modules/corepack',
    '/opt/yarn-',
  ]) {
    if (!runtime.includes(path)) {
      throw new Error(
        `${fileName}: ungenutzter Runtime-Paketmanager wird nicht entfernt (${path})`,
      );
    }
  }
  return true;
}

// corepack install hat keine eigene Wiederholung; ein einzelner Registry-
// Timeout brach den Image-Build ab (CI-Lauf 1151). Jeder RUN mit
// `corepack install` muss es in der Drei-Versuche-Schleife ausfuehren und nach
// dem letzten Fehlschlag mit Exit 1 enden (sonst liefe pnpm --version weiter).
export function runInstructions(source) {
  return source
    .replace(/\\\r?\n/g, ' ')
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => /^RUN\s/i.test(line));
}

export function checkCorepackInstallRetried(source, fileName = '<Dockerfile>') {
  const runs = runInstructions(source).filter((run) => /\bcorepack\s+install\b/.test(run));
  for (const run of runs) {
    const retried =
      /\bfor\s+attempt\s+in\s+1\s+2\s+3\s*;\s*do\b/.test(run) &&
      /\bcorepack\s+install\s*&&\s*break\s*;/.test(run) &&
      /\[\s*"\$attempt"\s*=\s*3\s*\]\s*&&\s*exit\s+1\s*;/.test(run) &&
      /\bsleep\s/.test(run);
    if (!retried) {
      throw new Error(
        `${fileName}: corepack install muss in der Schleife "for attempt in 1 2 3" mit break, exit 1 nach dem dritten Versuch und Pause laufen.`,
      );
    }
  }
  return runs.length;
}

export function checkBuilderSourcePermissions(source, fileName = '<Dockerfile>') {
  const copyMatch = /^COPY\s+\.\s+\.\s*$/m.exec(source);
  if (!copyMatch) {
    throw new Error(`${fileName}: Builder muss den Workspace per COPY . . uebernehmen.`);
  }
  const afterCopy = copyMatch.index + copyMatch[0].length;
  const nextStageOffset = source.slice(afterCopy).search(/^FROM\s+/m);
  const builderTail = source.slice(
    afterCopy,
    nextStageOffset < 0 ? source.length : afterCopy + nextStageOffset,
  );
  if (!/^RUN\s+chmod\s+-R\s+u=rwX,go=rX\s+\/repo\s*$/m.test(builderTail)) {
    throw new Error(
      `${fileName}: Builder muss Host-Modi nach COPY . . per chmod -R u=rwX,go=rX /repo lesbar und nicht gruppen-/welt-schreibbar normalisieren.`,
    );
  }
  return true;
}

// Build-Kontext-Quellen: Ein COPY/ADD auf einen nicht (mehr) vorhandenen oder
// per .dockerignore ausgeschlossenen Pfad faellt sonst erst im Image-Build auf
// (nach T-02: `COPY patches ./patches` -> "/patches": not found). Stage-Kopien
// (--from=), Heredocs, URLs und ARG-Ausdruecke liegen nicht im Build-Kontext.
export function dockerignorePatterns(source) {
  return source
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith('#'));
}

function dockerignoreRegExp(pattern) {
  let expression = '';
  for (let index = 0; index < pattern.length; index += 1) {
    const char = pattern[index];
    if (char === '*' && pattern[index + 1] === '*') {
      const slash = pattern[index + 2] === '/';
      expression += slash ? '(?:.*/)?' : '.*';
      index += slash ? 2 : 1;
    } else if (char === '*') {
      expression += '[^/]*';
    } else if (char === '?') {
      expression += '[^/]';
    } else {
      expression += char.replace(/[.+^${}()|[\]\\]/g, '\\$&');
    }
  }
  // Ein Treffer auf ein Verzeichnis schliesst auch dessen Inhalt aus.
  return new RegExp(`^${expression}(?:/.*)?$`);
}

// Docker-Semantik: Muster gelten relativ zur Kontextwurzel, die letzte
// passende Zeile entscheidet, `!` nimmt einen Ausschluss zurueck.
export function ignoredByDockerignore(path, patterns) {
  let ignored = false;
  for (const raw of patterns) {
    const negated = raw.startsWith('!');
    const pattern = (negated ? raw.slice(1) : raw).trim().replace(/^\/+|\/+$/g, '');
    if (pattern && dockerignoreRegExp(pattern).test(path)) ignored = !negated;
  }
  return ignored;
}

export function buildContextCopySources(source) {
  const lines = source.split(/\r?\n/);
  const sources = [];
  for (let index = 0; index < lines.length; index += 1) {
    const number = index + 1;
    let instruction = lines[index];
    while (/\\\s*$/.test(instruction) && index + 1 < lines.length) {
      index += 1;
      instruction = `${instruction.replace(/\\\s*$/, ' ')}${lines[index]}`;
    }
    const match = /^\s*(?:COPY|ADD)\s+(.*)$/i.exec(instruction);
    if (!match) continue;
    let rest = match[1].trim();
    const flags = [];
    while (rest.startsWith('--')) {
      const [flag] = rest.split(/\s+/, 1);
      flags.push(flag);
      rest = rest.slice(flag.length).trim();
    }
    if (flags.some((flag) => /^--from=/i.test(flag)) || rest.startsWith('<<')) continue;
    const args = rest.startsWith('[') ? JSON.parse(rest) : rest.split(/\s+/);
    for (const raw of args.slice(0, -1)) {
      if (raw.includes('$') || /^(?:https?:\/\/|git@)/i.test(raw)) continue;
      const path =
        raw
          .replace(/^(?:\.\/)+/, '')
          .replace(/^\/+/, '')
          .replace(/\/+$/, '') || '.';
      sources.push({ line: number, path });
    }
  }
  return sources;
}

export function checkBuildContextCopySources(files, { exists, dockerignore }) {
  const patterns = dockerignorePatterns(dockerignore);
  const findings = [];
  for (const { name, source } of files) {
    for (const { line, path } of buildContextCopySources(source)) {
      if (path === '.') continue;
      // Bei Glob-Quellen muss mindestens das feste Verzeichnis-Praefix existieren.
      const fixed = path
        .split('/')
        .filter((_, i, parts) => !/[*?[]/.test(parts.slice(0, i + 1).join('/')));
      const probe = fixed.join('/') || '.';
      if (!exists(probe)) {
        findings.push(`${name}:${line}: ${path} fehlt im Repository`);
      } else if (ignoredByDockerignore(path, patterns)) {
        findings.push(`${name}:${line}: ${path} ist per .dockerignore ausgeschlossen`);
      }
    }
  }
  if (findings.length > 0) {
    throw new Error(
      `COPY/ADD-Quellen muessen im Docker-Build-Kontext vorhanden sein:\n${findings.join('\n')}`,
    );
  }
  return true;
}

// Build-Kontext-Importe: `next build` prueft per TypeScript jede .ts/.tsx-Datei
// unter apps/web, die im Build-Kontext liegt (Abbild von include/exclude in
// apps/web/tsconfig.json). Ein relativer Import auf einen per .dockerignore
// ausgeschlossenen Pfad faellt sonst erst im Image-Build nach dem
// Turbopack-Lauf auf (vitest.db.config.ts -> ../../scripts/ci/db-suites.mjs:
// TS2307 "Cannot find module").
const RELATIVE_IMPORT = /(?:\bfrom|\bimport|\brequire)\s*\(?\s*(['"])(\.{1,2}\/[^'"\r\n]*)\1/g;
const TS_RESOLUTION_SUFFIXES = ['.ts', '.tsx', '.d.ts', '/index.ts', '/index.tsx'];
const WEB_TYPECHECK_EXCLUDED_DIRS = new Set(['node_modules', '.next', 'dist']);
// next-env.d.ts referenziert die Routentypen, die `next build` im Image selbst
// unter apps/web/.next/types erzeugt.
const GENERATED_IN_IMAGE_BUILD = /^apps\/web\/\.next\/types\//;

export function relativeImportSpecifiers(source) {
  return [...source.matchAll(RELATIVE_IMPORT)].map((match) => match[2]);
}

export function checkBuildContextImports(files, { exists, dockerignore }) {
  const patterns = dockerignorePatterns(dockerignore);
  const findings = [];
  for (const { name, source } of files) {
    if (ignoredByDockerignore(name, patterns)) continue;
    for (const specifier of relativeImportSpecifiers(source)) {
      const target = posix.normalize(posix.join(posix.dirname(name), specifier));
      const resolved =
        [target, ...TS_RESOLUTION_SUFFIXES.map((suffix) => `${target}${suffix}`)].find((path) =>
          exists(path),
        ) ?? target;
      if (GENERATED_IN_IMAGE_BUILD.test(resolved)) continue;
      if (resolved.startsWith('../') || ignoredByDockerignore(resolved, patterns)) {
        findings.push(`${name}: ${specifier} -> ${resolved}`);
      }
    }
  }
  if (findings.length > 0) {
    throw new Error(
      `Typgepruefte Dateien im Docker-Build-Kontext importieren ausgeschlossene Pfade:\n${findings.join('\n')}`,
    );
  }
  return true;
}

function webTypecheckSources(directory = 'apps/web') {
  const files = [];
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const path = `${directory}/${entry.name}`;
    if (entry.isDirectory()) {
      if (!WEB_TYPECHECK_EXCLUDED_DIRS.has(entry.name)) files.push(...webTypecheckSources(path));
    } else if (/\.tsx?$/.test(entry.name)) {
      files.push({ name: path, source: readFileSync(path, 'utf8') });
    }
  }
  return files;
}

function main() {
  try {
    const directory = 'infra/docker';
    const names = readdirSync(directory)
      .filter((name) => name.startsWith('Dockerfile'))
      .sort();
    if (names.length === 0) throw new Error(`Keine Dockerfiles unter ${directory} gefunden.`);
    const files = names.map((name) => ({
      name: `${directory}/${name}`,
      source: readFileSync(`${directory}/${name}`, 'utf8'),
    }));
    checkDockerfiles(files);
    const sharedBaseFiles = files.filter(({ name }) => /\/Dockerfile\.(?:web|worker)$/.test(name));
    checkSharedNodeBase(sharedBaseFiles);
    checkNodeBaseMatchesNvmrc(sharedBaseFiles, readFileSync('.nvmrc', 'utf8'));
    checkSharedBaseNotOverridden(
      [
        ...readdirSync('.forgejo/workflows').map((name) => `.forgejo/workflows/${name}`),
        ...readdirSync('infra/compose').map((name) => `infra/compose/${name}`),
        ...readdirSync('scripts/release').map((name) => `scripts/release/${name}`),
        'scripts/ops-lib.sh',
        ...readdirSync('scripts/ops').map((name) => `scripts/ops/${name}`),
      ]
        .filter((name) => /\.(?:ya?ml|sh)$/.test(name))
        .map((name) => ({ name, source: readFileSync(name, 'utf8') })),
    );
    for (const file of files) {
      checkRuntimePackageManagersRemoved(file.source, file.name);
      checkBuilderSourcePermissions(file.source, file.name);
      checkCorepackInstallRetried(file.source, file.name);
    }
    checkWebRuntimeDockerfile(readFileSync(`${directory}/Dockerfile.web`, 'utf8'));
    const dockerignore = readFileSync('.dockerignore', 'utf8');
    checkDockerignore(dockerignore);
    checkBuildContextCopySources(files, { exists: (path) => existsSync(path), dockerignore });
    checkBuildContextImports(webTypecheckSources(), {
      exists: (path) => existsSync(path),
      dockerignore,
    });
    checkRequiredComposeSecrets(readFileSync('infra/compose/docker-compose.app.yml', 'utf8'));
    process.stdout.write(
      `OK: ${names.length} Dockerfiles verwenden nur digest-gepinnte Bases (Web und Worker gemeinsam ueber ${SHARED_BASE_ARG}), kopieren nur vorhandene Build-Kontext-Quellen, Web-Quellen importieren nichts Ausgeschlossenes, normalisieren Builder-Quellmodi, wiederholen corepack install bei Registry-Fehlern und entfernen Runtime-Paketmanager; Web-Liveness ist erreichbar, lokale Betriebsdaten sind ignoriert und produktive Compose-Secrets sind fail-closed.\n`,
    );
  } catch (error) {
    process.stderr.write(`FEHLER: ${error.message}\n`);
    process.exitCode = 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
