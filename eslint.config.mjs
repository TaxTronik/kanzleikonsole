import js from '@eslint/js';
import tseslint from 'typescript-eslint';
import reactHooks from 'eslint-plugin-react-hooks';
import jsxA11y from 'eslint-plugin-jsx-a11y';
import nextPlugin from '@next/eslint-plugin-next';
import { dirname, isAbsolute, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { complexityPlugin, readBaseline } from './scripts/eslint/complexity-baseline.mjs';
import { berlinCalendarPlugin } from './scripts/eslint/berlin-calendar.mjs';

// isStaffAdmin statt Rollen-Literalen; gilt für alle TS-Dateien.
const ROLE_CHECK_SELECTORS = [
  {
    selector:
      "CallExpression[callee.property.name='some'] > ArrowFunctionExpression > LogicalExpression > BinaryExpression[right.value='ADMIN']",
    message:
      'Verwende isStaffAdmin(session) aus @/server/auth/rbac statt session.user.roles?.some(...).',
  },
  {
    selector:
      "CallExpression[callee.property.name='some'] > ArrowFunctionExpression > LogicalExpression > BinaryExpression[right.value='PARTNER']",
    message:
      'Verwende isStaffAdmin(session) aus @/server/auth/rbac statt session.user.roles?.some(...).',
  },
];

// Schichtgrenze (Review-Befund K-08): Routenordner (app/) bauen auf components/
// und server/ auf, nie umgekehrt. Geteilte UI liegt in components/<feature>,
// Server-Actions kommen als Props oder aus server/<feature>/actions. Geprüft
// werden statische Importe und Re-Exporte sowie dynamische import()-Aufrufe;
// Tests sind ausgenommen.
const APP_LAYER_MESSAGE =
  'components/ und server/ importieren nicht aus app/. Geteilte UI nach components/<feature>, Server-Actions als Props übergeben oder nach server/<feature>/actions legen (K-08).';

/**
 * Begründete Ausnahmen der Schichtgrenze: Dateien und die app-Module, die sie
 * importieren dürfen. Fällt ein Import weg, wird der Eintrag gelöscht
 * (apps/web/src/__tests__/app-layer-imports.test.ts prüft das).
 */
export const APP_LAYER_ALLOWLIST = [
  {
    // Dokumentaktionen werden parallel umgebaut (Uploads, Sammelaktionen);
    // documents/actions.ts ist zudem code_ref von DOC-PORTAL-SHARING-001 und
    // DOC-VERSION-IMMUTABILITY-001. Ziel: Actions als Props oder server/documents.
    files: [
      'apps/web/src/components/document-dialogs.tsx',
      'apps/web/src/components/document-explorer/browser-view.tsx',
      'apps/web/src/components/document-explorer/delete-dialog.tsx',
      'apps/web/src/components/document-explorer/embedded-view.tsx',
      'apps/web/src/components/document-explorer/ops.tsx',
    ],
    modules: ['staff/(protected)/documents/actions', 'staff/(protected)/documents/folder-actions'],
  },
];

// ENV-Profile (Review-Befund K-09): Worker und CLI-Skripte wählen ihr Profil
// (packages/config/src/env-schema.ts) mit dem ERSTEN Import ihres Einstiegs-
// moduls. Nur dann steht die Wahl vor jeder Auswertung von @taxtronik/config;
// sonst validiert der Prozess das Web-Profil (und die Wahl scheitert beim Start).
export const ENV_PROFILE_ENTRIES = [
  { file: 'apps/worker/src/index.ts', profile: 'worker' },
  { file: 'packages/db/scripts/rewrap-secret-box.ts', profile: 'cli-secret-box' },
  { file: 'packages/storage/scripts/deploy-readiness.ts', profile: 'cli-storage' },
  { file: 'apps/web/scripts/sicherung.ts', profile: 'cli-sicherung' },
];

// Worker-ENV (Review-Befund K-09): `env` aus @taxtronik/config trägt den Typ des
// Web-Profils. Worker-Module lesen die ENV über apps/worker/src/env.ts mit dem
// Typ des Profils „worker“, damit tsc Felder anderer Prozesse ablehnt.
const WORKER_ENV_MESSAGE =
  'Worker-Module lesen die ENV über apps/worker/src/env.ts (Typ WorkerEnv, Profil „worker“); `env` aus @taxtronik/config hat den Typ des Web-Profils (K-09).';

// Paketgrenze (Review-Befund K-01): @taxtronik/gwg enthält GwG-Regeln mit
// tx-Signatur für Web UND Worker. Next.js, React und Web-Module (`@/`, apps/)
// bleiben draußen; Autorisierung, Audit/Evidence und Storage verdrahtet der
// Web-Adapter in apps/web/src/server/gwg.
const GWG_PACKAGE_MESSAGE =
  '@taxtronik/gwg importiert weder Next.js/React noch Web-Module (@/, apps/); Autorisierung, Audit und Storage verdrahtet der Adapter in apps/web/src/server/gwg (K-01).';

const escapeRegExp = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Regelkonfiguration der Schichtgrenze, ohne die erlaubten Module (`@/app/<modul>`). */
function appLayerRules(allowed = []) {
  const ausnahme = allowed.length ? `(?!(?:${allowed.map(escapeRegExp).join('|')})$)` : '';
  // esquery-Regex dürfen keinen Schrägstrich enthalten: \u002F statt '/'.
  const dynamisch = `^@\\u002Fapp\\u002F${ausnahme.replaceAll('/', '\\u002F')}`;
  return {
    'no-restricted-imports': [
      'error',
      {
        patterns: [
          { regex: `^@/app/${ausnahme}`, message: APP_LAYER_MESSAGE },
          { regex: '^(?:\\.\\./)+app/', message: APP_LAYER_MESSAGE },
        ],
      },
    ],
    'no-restricted-syntax': [
      'error',
      ...ROLE_CHECK_SELECTORS,
      { selector: `ImportExpression > Literal[value=/${dynamisch}/]`, message: APP_LAYER_MESSAGE },
    ],
  };
}

// Oberflächengrenze (Review-Befund K-08): Staff-Seiten importieren keine Module
// aus app/portal; gemeinsame UI liegt in components/<feature>. Geprüft wird das
// Ziel statischer, Typ-, Re-Export- und dynamischer Importe, über den Alias
// und über relative Pfade; Tests sind ausgenommen.
const STAFF_PORTAL_MESSAGE =
  'Staff-Seiten importieren nicht aus app/portal. Gemeinsame UI nach components/<feature> legen (K-08).';

/**
 * Begründete Ausnahmen der Oberflächengrenze: Dateien und die Portal-Module
 * (`@/app/<modul>`), die sie importieren dürfen. Fällt ein Import weg, wird der
 * Eintrag gelöscht (apps/web/src/__tests__/app-layer-imports.test.ts prüft das).
 */
// Seit K-08 leer: der Plan-Assistent liegt in components/bwa.
/** @type {{ files: string[]; modules: string[] }[]} */
export const STAFF_PORTAL_ALLOWLIST = [];

const WEB_SRC = resolve(dirname(fileURLToPath(import.meta.url)), 'apps/web/src');

/** Dateipfad als Glob ohne Sonderzeichen: (protected) und [id] wörtlich. */
const literalGlob = (file) => file.replace(/[()[\]{}*?!+@]/g, '\\$&');

/** Ziel eines Imports relativ zu apps/web/src/<ordner>, `null` außerhalb davon. */
function importZiel(ordner, filename, specifier) {
  if (!/^(?:@\/|\.)/.test(specifier)) return null;
  const datei = specifier.startsWith('@/')
    ? resolve(WEB_SRC, specifier.slice('@/'.length))
    : resolve(dirname(filename), specifier);
  const ziel = relative(resolve(WEB_SRC, ordner), datei);
  return ziel.startsWith('..') || isAbsolute(ziel) ? null : ziel.split(sep).join('/');
}

/** Text eines Importziels, auch in Backticks; `null`, wenn es erst zur Laufzeit feststeht. */
function festesZiel(source) {
  if (source.type === 'TemplateLiteral' && source.expressions.length === 0) {
    return source.quasis[0].value.cooked;
  }
  return source.type === 'Literal' && typeof source.value === 'string' ? source.value : null;
}

/**
 * Ruft `pruefe(source, ziel)` für jeden Import aus apps/web/src/<ordner> auf und
 * `unklar(source)`, wenn das Ziel eines dynamischen Imports kein fester Text ist.
 */
function besucheImporte(context, ordner, pruefe, unklar) {
  const besuche = (source) => {
    if (!source) return;
    const text = festesZiel(source);
    if (text === null) return unklar?.(source);
    const ziel = importZiel(ordner, context.filename, text);
    if (ziel !== null) pruefe(source, ziel);
  };
  return {
    ImportDeclaration: (node) => besuche(node.source),
    ExportNamedDeclaration: (node) => besuche(node.source),
    ExportAllDeclaration: (node) => besuche(node.source),
    ImportExpression: (node) => besuche(node.source),
    TSImportType: (node) => besuche(node.source),
  };
}

const surfacePlugin = {
  rules: {
    'no-portal-import': {
      meta: {
        type: 'problem',
        schema: [{ type: 'array', items: { type: 'string' } }],
        messages: { portal: STAFF_PORTAL_MESSAGE },
      },
      create(context) {
        const erlaubt = new Set(context.options[0] ?? []);
        return besucheImporte(context, 'app', (source, ziel) => {
          if ((ziel === 'portal' || ziel.startsWith('portal/')) && !erlaubt.has(ziel)) {
            context.report({ node: source, messageId: 'portal' });
          }
        });
      },
    },
  },
};

/**
 * Schichten der Module in apps/web/src/server, von unten nach oben (W1). Ein
 * Modul importiert nur aus tieferen Schichten, auch Typen; Module derselben
 * Schicht kennen einander nicht. So entstehen keine Kreise. Neue Module stehen
 * in der tiefsten Schicht, die ihre Importe erlauben.
 *
 * `.` sind die Dateien direkt in server/. Ein Eintrag mit Schrägstrich ist ein
 * Teilbereich: Dateien, die fachlich zu ihrem Modul gehören, aber als Grundlage
 * tiefer oder als Einstieg höher liegen. Er gilt auch für `<eintrag>-*`. Wird er
 * entbehrlich, wird er gelöscht (apps/web/src/__tests__/server-schichten.test.ts).
 */
export const SERVER_SCHICHTEN = [
  // Technik. Die Teilbereiche hier sind Regeln ohne eigene Importe aus server/.
  [
    '.',
    'actions/database-error',
    'actions/types',
    'fibu/sperre',
    'http',
    'risk/delegate-notes',
    'settings/access-policy',
    'tcms/durchfuehrung/sperre',
  ],
  ['actions/action-error', 'actions/audit', 'audit-access', 'crypto', 'jobs', 'rate-limit', 'util'],
  ['actions/to-action-error', 'db', 'export', 'mail', 'notifications', 'privacy', 'storage'],
  // Anmeldung, Rechte, Einstellungen und das Gate der Server-Actions.
  ['auth', 'backup', 'demo', 'license'],
  ['audit', 'risk/rights', 'settings'],
  ['actions', 'dashboard', 'setup'],
  // Fachmodule.
  [
    'appointments',
    'binders',
    'bwa',
    'compliance',
    'dienstanbindung',
    'elster',
    'fristen',
    'gwg',
    'ical',
    'knowledge',
    'mailbox',
    'n8n',
    'onboarding',
    'portal',
    'reminders',
    'requests',
    'rss',
    'search',
    'tax-deadlines',
    'tax-master-data',
    'tax-news',
    'update',
    'work',
  ],
  ['absences', 'clients', 'documents', 'dsgvo', 'n8n-settings', 'phone-notes', 'screening'],
  ['client-assistance', 'forms', 'gwg-onboarding', 'inbox', 'invoicing', 'payroll', 'poa', 'tcms'],
  ['fibu', 'stbvv', 'workflows'],
  ['health'],
  ['risk'],
  ['staff', 'timeline'],
  // Einstiege: rufen Fachmodule auf und werden nur von außerhalb benutzt.
  [
    'auth/step-up-actions',
    'mail/resend',
    'mandate-expansion',
    'n8n/operations',
    'notifications/actions',
  ],
];

/** Eintrag der Schichtentabelle zu einem Pfad relativ zu server/. */
function serverModul(pfad, schichten) {
  const eintraege = schichten.flat();
  const datei = pfad.replace(/\.[cm]?[jt]sx?$/, '');
  const teil = eintraege.find(
    (name) => name.includes('/') && (datei === name || datei.startsWith(`${name}-`)),
  );
  if (teil) return teil;
  // Ohne Schrägstrich: Einstieg eines Moduls (`@/server/risk`) oder Wurzeldatei.
  return datei.includes('/') || eintraege.includes(datei) ? datei.split('/')[0] : '.';
}

/** Verstoß eines Imports gegen die Schichten, `null` wenn er erlaubt ist. */
export function schichtverstoss(von, nach, schichten = SERVER_SCHICHTEN) {
  const [a, b] = [von, nach].map((pfad) => serverModul(pfad, schichten));
  if (a === b) return null;
  const [ebeneA, ebeneB] = [a, b].map((modul) => schichten.findIndex((s) => s.includes(modul)));
  if (ebeneA < 0 || ebeneB < 0) return { messageId: 'fehlt', data: { modul: ebeneA < 0 ? a : b } };
  return ebeneB < ebeneA ? null : { messageId: 'aufwaerts', data: { von: a, nach: b } };
}

const schichtenPlugin = {
  rules: {
    'nur-abwaerts': {
      meta: {
        type: 'problem',
        schema: [],
        messages: {
          aufwaerts:
            'server/{{von}} darf server/{{nach}} nicht importieren: erlaubt sind nur tiefere Schichten (SERVER_SCHICHTEN, eslint.config.mjs). Gemeinsames in das tiefere Modul legen oder vom Aufrufer übergeben lassen (W1).',
          fehlt: 'server/{{modul}} steht in keiner Schicht (SERVER_SCHICHTEN, eslint.config.mjs).',
          unklar:
            'Ziel des Imports als festen Text schreiben, sonst lässt sich die Schicht nicht prüfen (W1).',
        },
      },
      create(context) {
        const datei = relative(resolve(WEB_SRC, 'server'), context.filename).split(sep).join('/');
        return besucheImporte(
          context,
          'server',
          (node, ziel) => {
            const verstoss = schichtverstoss(datei, ziel);
            if (verstoss) context.report({ node, ...verstoss });
          },
          (node) => context.report({ node, messageId: 'unklar' }),
        );
      },
    },
  },
};

// HTML-Einfügestellen (SAST-Befund XSS): dangerouslySetInnerHTML,
// innerHTML-/outerHTML-Zuweisungen und insertAdjacentHTML gibt es in der
// Web-App nur in den unten begründeten Dateien. Markdown läuft ausschließlich
// über components/markdown-content.tsx; neue Stellen schlagen im Lint fehl.
const HTML_SINK_MESSAGE =
  'Kein HTML einfügen: Markdown über <MarkdownContent source={…} /> (components/markdown-content.tsx) rendern, sonst Text als React-Kinder. Ausnahmen nur begründet in HTML_SINK_ALLOWLIST (eslint.config.mjs).';

/**
 * Begründete HTML-Einfügestellen. Fällt eine Stelle weg, wird der Eintrag
 * gelöscht (apps/web/src/__tests__/html-sinks.test.ts prüft das).
 */
export const HTML_SINK_ALLOWLIST = [
  {
    file: 'apps/web/src/components/markdown-content.tsx',
    reason:
      'Einzige Markdown-Einfügestelle; nimmt nur Quelltext an, renderMarkdown escapet jeden Textblock.',
  },
  {
    file: 'apps/web/src/app/layout.tsx',
    reason: 'Statisches Theme-Bootstrap-Skript mit CSP-Nonce, ohne Anfragedaten.',
  },
  {
    file: 'apps/web/src/app/portal/(protected)/forms/[id]/page.tsx',
    reason:
      'Formular-Einleitung über renderSafeMarkdown (@taxtronik/mail), escapet vorab und erzeugt nur p, br, strong, em, ul, li, a.',
  },
];

const htmlSinkPlugin = {
  rules: {
    'no-html-sink': {
      meta: { type: 'problem', schema: [], messages: { sink: HTML_SINK_MESSAGE } },
      create(context) {
        const report = (node) => context.report({ node, messageId: 'sink' });
        const istSchluessel = (key, computed) =>
          (!computed && key.type === 'Identifier' && key.name === 'dangerouslySetInnerHTML') ||
          (key.type === 'Literal' && key.value === 'dangerouslySetInnerHTML');
        return {
          "JSXAttribute[name.name='dangerouslySetInnerHTML']": report,
          Property: (node) => istSchluessel(node.key, node.computed) && report(node),
          'AssignmentExpression > MemberExpression.left[property.name=/^(?:inner|outer)HTML$/]':
            report,
          "CallExpression > MemberExpression.callee[property.name='insertAdjacentHTML']": report,
        };
      },
    },
  },
};

export default [
  {
    ignores: [
      '**/node_modules/**',
      '**/.next/**',
      '**/.turbo/**',
      '**/dist/**',
      '**/build/**',
      '**/out/**',
      // Reproducibly copied third-party workers/WASM loaders; source stays in node_modules.
      'apps/web/public/identity-assets/**',
      '**/*.tsbuildinfo',
      '**/coverage/**',
      '**/playwright-report/**',
      '**/test-results/**',
      '.codex-run/**',
      '.claude/**',
      '.claude-stage/**',
      '.VSCodeCounter/**',
      'DEMODATEN/**',
      'infra/compose/.volumes/**',
      // Vendorte TCMS-Pakete (Vertrag ab Stufe 2, Domain ab Stufe 3): byte-genaue
      // Kopien aus dem TCMS-Repo, dort mit dessen Lint-/Testregeln geprüft. Hier
      // sichert scripts/check-tcms-contract-vendor.mjs (pnpm lint) die
      // Unverändertheit; lokale Lint-Korrekturen würden die Kopien verfälschen.
      'packages/tcms-contract/src/**',
      'packages/tcms-domain/src/**',
      // Vendorter fibu-Vertrag (F5): byte-genaue Kopie aus dem fibu-Repo;
      // scripts/check-fibu-contract-vendor.mjs (pnpm lint) sichert die
      // Unverändertheit.
      'packages/fibu-contract/src/**',
      // Vendorter taxone-Fachkern (seit 16.12.2026, E-Rechnung): byte-genaue
      // Kopie aus dem taxone-Repository; scripts/check-taxone-vendor.mjs
      // (pnpm lint) sichert die Unverändertheit.
      'packages/taxone-core/src/**',
      // Vendorte taxone-Oberfläche (seit F6 der fibu-Anbindung, Portal): ebenso
      // byte-genau, gesichert von scripts/check-taxone-vendor.mjs.
      'packages/taxone-ui/src/**',
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  { languageOptions: { parserOptions: { tsconfigRootDir: import.meta.dirname } } },
  {
    files: ['apps/web/src/**/*.tsx'],
    ignores: ['**/__tests__/**', '**/*.test.tsx'],
    plugins: { calendar: berlinCalendarPlugin },
    rules: { 'calendar/no-utc-today-in-form': 'error' },
  },
  {
    files: ['**/*.{ts,tsx,mts}'],
    plugins: { taxtronik: complexityPlugin },
    rules: {
      // Guardrail für künftige Beiträge: `any` wird als Fehler gewertet.
      // Einzelfälle (z. B. ASN.1-Parsing) können via eslint-disable gerechtfertigt werden.
      '@typescript-eslint/no-explicit-any': 'error',
      '@typescript-eslint/no-unused-vars': [
        'warn',
        {
          argsIgnorePattern: '^_',
          varsIgnorePattern: '^_',
          caughtErrorsIgnorePattern: '^_',
        },
      ],
      // Komplexität über 20 je Funktion (B-09, Welle 15): Die Altlast steht je
      // Datei + Funktion mit ihrem erlaubten Wert in
      // eslint-complexity-baseline.json. Neue oder verschlimmerte Funktionen
      // schlagen fehl, Verbesserungen nicht; `pnpm lint:prune-complexity` senkt
      // die Einträge (scripts/eslint/complexity-baseline.mjs).
      'taxtronik/complexity': ['error', { max: 20, baseline: readBaseline() }],
      'no-restricted-syntax': ['error', ...ROLE_CHECK_SELECTORS],
    },
  },
  {
    files: ['apps/web/src/components/**/*.{ts,tsx}', 'apps/web/src/server/**/*.{ts,tsx}'],
    ignores: ['**/__tests__/**', '**/*.test.{ts,tsx}'],
    rules: appLayerRules(),
  },
  ...APP_LAYER_ALLOWLIST.map(({ files, modules }) => ({
    files: files.map(literalGlob),
    rules: appLayerRules(modules),
  })),
  {
    files: ['apps/web/src/server/**/*.{ts,tsx}'],
    ignores: ['**/__tests__/**', '**/*.test.{ts,tsx}'],
    plugins: { schichten: schichtenPlugin },
    rules: { 'schichten/nur-abwaerts': 'error' },
  },
  ...ENV_PROFILE_ENTRIES.map(({ file, profile }) => ({
    files: [file],
    rules: {
      'no-restricted-syntax': [
        'error',
        ...ROLE_CHECK_SELECTORS,
        {
          selector: `Program > :first-child:not(ImportDeclaration[source.value='@taxtronik/config/profiles/${profile}'])`,
          message: `Erster Import muss '@taxtronik/config/profiles/${profile}' sein: das ENV-Profil wirkt nur vor jeder Auswertung von @taxtronik/config (K-09).`,
        },
      ],
    },
  })),
  {
    files: ['apps/web/src/app/staff/**/*.{ts,tsx}'],
    ignores: ['**/__tests__/**', '**/*.test.{ts,tsx}'],
    plugins: { surface: surfacePlugin },
    rules: { 'surface/no-portal-import': 'error' },
  },
  ...STAFF_PORTAL_ALLOWLIST.map(({ files, modules }) => ({
    files: files.map(literalGlob),
    plugins: { surface: surfacePlugin },
    rules: { 'surface/no-portal-import': ['error', modules] },
  })),
  {
    files: ['apps/web/**/*.{ts,tsx}'],
    ignores: [
      '**/__tests__/**',
      '**/*.test.{ts,tsx}',
      ...HTML_SINK_ALLOWLIST.map(({ file }) => literalGlob(file)),
    ],
    plugins: { 'html-sink': htmlSinkPlugin },
    rules: { 'html-sink/no-html-sink': 'error' },
  },
  {
    files: ['apps/web/src/server/auth/rbac.ts'],
    rules: {
      'no-restricted-syntax': 'off',
    },
  },
  {
    files: ['apps/worker/src/**/*.ts'],
    ignores: ['apps/worker/src/env.ts', '**/__tests__/**', '**/*.test.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          paths: ['@taxtronik/config', '@taxtronik/config/env'].map((name) => ({
            name,
            importNames: ['env'],
            message: WORKER_ENV_MESSAGE,
          })),
        },
      ],
    },
  },
  {
    files: ['packages/gwg/**/*.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            { regex: '^(?:next|react|react-dom|server-only)(?:/|$)', message: GWG_PACKAGE_MESSAGE },
            { regex: '^@/', message: GWG_PACKAGE_MESSAGE },
            { regex: '^(?:\\.\\./)+apps/', message: GWG_PACKAGE_MESSAGE },
          ],
        },
      ],
    },
  },
  {
    files: ['apps/web/**/*.{ts,tsx}'],
    plugins: {
      'react-hooks': reactHooks,
      'jsx-a11y': jsxA11y,
      '@next/next': nextPlugin,
    },
    settings: {
      next: {
        rootDir: 'apps/web/',
      },
    },
    rules: {
      ...reactHooks.configs.recommended.rules,
      ...jsxA11y.configs.recommended.rules,
      ...nextPlugin.configs.recommended.rules,
      // Fokus wird in mehrstufigen Login- und Dialog-Flows bewusst gesetzt
      // und durch eigene Fokus-Rückgabe-/Fokusfallen-Tests abgesichert. Ein
      // pauschales Autofokus-Verbot würde diese Tastaturführung verschlechtern.
      'jsx-a11y/no-autofocus': 'off',
      // Scrollbare Listen ohne interaktive Kinder benötigen gemäß Axe einen
      // eigenen Tastaturfokus, damit sie insbesondere in Safari scrollbar
      // bleiben. Nur das semantische Listenelement wird dafür freigegeben.
      'jsx-a11y/no-noninteractive-tabindex': ['error', { tags: ['ul'] }],
      // React-Compiler-Regeln blockieren direkt. Die frühere Warnungs-Baseline
      // stand für jede Regel auf null; ein separates Gate ist nicht mehr nötig.
      'react-hooks/purity': 'error',
      'react-hooks/set-state-in-effect': 'error',
      'react-hooks/refs': 'error',
      'react-hooks/immutability': 'error',
      'react-hooks/preserve-manual-memoization': 'error',
      'react-hooks/static-components': 'error',
    },
  },
  {
    files: ['**/*.{js,mjs,cjs}'],
    languageOptions: {
      globals: {
        console: 'readonly',
        process: 'readonly',
      },
    },
  },
];
