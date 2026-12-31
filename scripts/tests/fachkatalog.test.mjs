// Fachkatalog: ASSURANCE-PROFESSIONAL-REVIEW-001
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import {
  collectExceptions,
  EXCEPTION_DIR,
  EXCEPTION_LOG,
  loadExceptions,
  parseExceptionFile,
  parseExceptionLedger,
  splitExceptions,
} from '../fachkatalog/ausnahmen.mjs';
import {
  assertScopeCoverage,
  checkIndexes,
  extractSection,
  IMPLEMENTATION_STATUSES,
  latestPlausibleCalendarDate,
  loadCatalog,
  parseRuleSource,
  REVIEW_STATUSES,
  reviewContentHash,
  RULE_TYPES,
  renderFullJsonExport,
  renderJsonIndex,
  SOURCE_KINDS,
  writeIndexes,
} from '../fachkatalog/lib.mjs';
import {
  evaluateCatalogDiff,
  isFachPath,
  newExceptions,
  parseNameStatus,
} from '../fachkatalog/diff-guard.mjs';

const HEADINGS = [
  ['Kurzfassung', 'Diese Regel beschreibt einen eindeutig prüfbaren Normalfall.'],
  ['Wann gilt die Regel?', 'Sie gilt für den abgegrenzten Testfall.'],
  ['Benötigte Angaben', '- Eingabe A\n- Eingabe B'],
  ['Entscheidungslogik', '| Wenn | Dann |\n| --- | --- |\n| A | B |'],
  ['Ausnahmen und Grenzfälle', 'Sonderfälle werden manuell geprüft.'],
  ['Beispiele', '### Normalfall\n\nAus A folgt B.'],
  ['Umsetzung in TaxTronik', 'Die Anwendung setzt den beschriebenen Fall um.'],
  [
    'Bekannte Abweichungen und Grenzen',
    'Keine bekannten Abweichungen innerhalb des engen Test-Scopes.',
  ],
  ['Fachliche Prüffragen', '- Ist die Abgrenzung fachlich richtig?'],
  ['Technische Nachweise', 'Die Fixture-Dateien belegen Code und Test.'],
];

function scopeSource({
  activeIds = ['TEST-RULE-001'],
  reservedIds = ['RESERVED-RULE-001'],
  expectedActive = activeIds.length,
  expectedReserved = reservedIds.length,
} = {}) {
  return `# Test-Scope

<!-- fachkatalog-scope: version=1; active=${expectedActive}; reserved=${expectedReserved} -->

${activeIds.map((id) => `\`${id}\``).join('\n')}

## 8. Ausschlüsse

${reservedIds.map((id) => `\`${id}\``).join('\n')}

## 9. Ausbau
`;
}

function makeRoot() {
  const root = mkdtempSync(join(tmpdir(), 'taxtronik-fachkatalog-'));
  mkdirSync(join(root, 'docs', 'fachkatalog', 'regeln', 'testbereich'), { recursive: true });
  mkdirSync(join(root, 'packages', 'example', 'src', '__tests__'), { recursive: true });
  writeFileSync(join(root, 'FEATURES.md'), '# Features\n', 'utf8');
  writeFileSync(join(root, 'docs', 'fachkatalog', 'SCOPE.md'), scopeSource(), 'utf8');
  writeFileSync(
    join(root, 'packages', 'example', 'src', 'rule.ts'),
    'export const rule = true;\n',
    'utf8',
  );
  writeFileSync(
    join(root, 'packages', 'example', 'src', '__tests__', 'rule.test.ts'),
    '// Fachkatalog: TEST-RULE-001\nvoid 0;\n',
    'utf8',
  );
  return root;
}

function ruleSource({
  id = 'TEST-RULE-001',
  review = 'unreviewed',
  reviewer = 'null',
  reviewedAt = 'null',
  codeRef = 'packages/example/src/rule.ts',
  testRef = 'packages/example/src/__tests__/rule.test.ts',
} = {}) {
  const body = HEADINGS.map(([heading, content]) => `## ${heading}\n\n${content}`).join('\n\n');
  return `---
id: ${id}
title: Prüffähige Testregel
domain: testbereich
rule_type: product_rule
jurisdiction: DE
validity:
  valid_from: null
  valid_until: null
professional_owner_role: Berufsträger Test
professional_review:
  status: ${review}
  reviewer: ${reviewer}
  reviewed_at: ${reviewedAt}
  reviewed_content_hash: null
implementation:
  status: implemented
  summary: Die Testimplementierung entspricht dem beschriebenen Scope.
sources:
  - kind: product_documentation
    citation: Interne Feature-Dokumentation
    path: FEATURES.md
    checked_at: '2026-08-23'
    primary: true
code_refs:
  - ${codeRef}
test_refs:
  - ${testRef}
feature_refs:
  - FEATURES.md
related_rules: []
tags:
  - test
---
# ${id} — Prüffähige Testregel

${body}
`;
}

function writeRule(root, source, fileName = 'test-rule-001-test.md') {
  writeFileSync(
    join(root, 'docs', 'fachkatalog', 'regeln', 'testbereich', fileName),
    source,
    'utf8',
  );
}

test('liest und validiert eine vollständige Regel', async () => {
  const root = makeRoot();
  try {
    writeRule(root, ruleSource());
    const rules = loadCatalog(root);
    assert.equal(rules.length, 1);
    assert.equal(rules[0].summary, 'Diese Regel beschreibt einen eindeutig prüfbaren Normalfall.');
    assert.match(await renderJsonIndex(rules), /"professional_review"/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('verhindert eine behauptete Freigabe ohne Reviewer und Prüfdatum', () => {
  const root = makeRoot();
  try {
    writeRule(root, ruleSource({ review: 'approved' }));
    assert.throws(
      () => loadCatalog(root),
      /Freigabe.*reviewer, reviewed_at und reviewed_content_hash/,
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('bindet eine Freigabe an den tatsächlich geprüften Regelinhalt', () => {
  const root = makeRoot();
  try {
    const draft = ruleSource();
    const parsed = parseRuleSource(draft);
    const hash = reviewContentHash(parsed.metadata, parsed.body);
    const approved = draft
      .replace('status: unreviewed', 'status: approved')
      .replace('reviewer: null', 'reviewer: Dr. Fachlich')
      .replace('reviewed_at: null', "reviewed_at: '2026-08-23'")
      .replace('reviewed_content_hash: null', `reviewed_content_hash: ${hash}`);
    writeRule(root, approved);
    assert.equal(loadCatalog(root).length, 1);

    writeRule(
      root,
      approved.replace('eindeutig prüfbaren Normalfall', 'nachträglich veränderten Fall'),
    );
    assert.throws(() => loadCatalog(root), /nach der Freigabe verändert/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('verhindert tote oder falsch geschriebene lokale Nachweise', () => {
  const root = makeRoot();
  try {
    writeRule(root, ruleSource({ codeRef: 'src/Rule.ts' }));
    assert.throws(() => loadCatalog(root), /exakter Groß-\/Kleinschreibung/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('erkennt doppelte Regel-IDs', () => {
  const root = makeRoot();
  try {
    writeRule(root, ruleSource());
    writeRule(root, ruleSource(), 'test-rule-001-zweite.md');
    assert.throws(() => loadCatalog(root), /Regel-ID ist doppelt/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('erzeugt deterministische Indizes und erkennt Drift', async () => {
  const root = makeRoot();
  try {
    writeRule(root, ruleSource());
    const rules = loadCatalog(root);
    await writeIndexes(root, rules);
    assert.equal(await checkIndexes(root, rules), true);
    const index = readFileSync(join(root, 'docs', 'fachkatalog', 'INDEX.md'), 'utf8');
    assert.match(index, /Aktive Regeln insgesamt: 1/);
    assert.match(index, /Aktive Regeln im Fachbereich: 1/);
    const fullPath = join(root, 'docs', 'fachkatalog', 'fachkatalog-voll.json');
    assert.equal(existsSync(fullPath), false);
    const fullSource = await renderFullJsonExport(rules, assertScopeCoverage(root, rules));
    const fullExport = JSON.parse(fullSource);
    assert.equal(fullExport.scope.definition_path, 'docs/fachkatalog/SCOPE.md');
    assert.equal(fullExport.scope.expected_active_rule_count, 1);
    assert.deepEqual(fullExport.scope.active_rule_ids, ['TEST-RULE-001']);
    assert.deepEqual(fullExport.scope.reserved_rule_ids, ['RESERVED-RULE-001']);
    assert.match(fullExport.scope.definition_markdown, /## 8\. Ausschlüsse/);
    const compactExport = JSON.parse(
      readFileSync(join(root, 'docs', 'fachkatalog', 'fachkatalog.json'), 'utf8'),
    );
    assert.equal(compactExport.scope.definition_markdown, undefined);
    assert.equal(fullExport.rule_count, fullExport.rules.length);
    assert.equal(fullExport.active_rule_count, 1);
    assert.equal(fullExport.historical_rule_count, 0);
    assert.match(fullExport.rules[0].body, /## Entscheidungslogik/);
    writeFileSync(fullPath, fullSource, 'utf8');
    await assert.rejects(() => checkIndexes(root, rules), /wird nicht mehr eingecheckt/);
    rmSync(fullPath);
    writeFileSync(join(root, 'docs', 'fachkatalog', 'INDEX.md'), '# veraltet\n', 'utf8');
    await assert.rejects(() => checkIndexes(root, rules), /INDEX.md ist nicht aktuell/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('normalisiert Zeilenenden im Volltext-Export plattformunabhängig', async () => {
  const exported = JSON.parse(
    await renderFullJsonExport([{ id: 'TEST-RULE-001', body: 'A\r\nB\rC' }]),
  );
  assert.equal(exported.rules[0].body, 'A\nB\nC');
});

test('sortiert direkte Renderer-Aufrufe und weist aktive sowie historische Regeln aus', async () => {
  const exported = JSON.parse(
    await renderJsonIndex([
      { id: 'TEST-RULE-002', professional_review: { status: 'superseded' } },
      { id: 'TEST-RULE-001', professional_review: { status: 'unreviewed' } },
    ]),
  );
  assert.deepEqual(
    exported.rules.map((rule) => rule.id),
    ['TEST-RULE-001', 'TEST-RULE-002'],
  );
  assert.equal(exported.rule_count, 2);
  assert.equal(exported.active_rule_count, 1);
  assert.equal(exported.historical_rule_count, 1);
});

test('verhindert unvollständige oder gegenüber dem Scope überzählige Exporte', () => {
  const root = makeRoot();
  try {
    writeRule(root, ruleSource());
    const rules = loadCatalog(root);
    assert.deepEqual(assertScopeCoverage(root, rules).active_rule_ids, ['TEST-RULE-001']);
    assert.throws(
      () =>
        assertScopeCoverage(
          root,
          rules.map((rule) => ({
            ...rule,
            professional_review: { ...rule.professional_review, status: 'superseded' },
          })),
        ),
      /aktive Regeldateien.*TEST-RULE-001/s,
    );

    writeFileSync(
      join(root, 'docs', 'fachkatalog', 'SCOPE.md'),
      scopeSource({ activeIds: ['TEST-RULE-001', 'TEST-RULE-002'] }),
      'utf8',
    );
    assert.throws(() => assertScopeCoverage(root, rules), /TEST-RULE-002/);

    writeFileSync(
      join(root, 'docs', 'fachkatalog', 'SCOPE.md'),
      scopeSource({ activeIds: ['TEST-RULE-002'] }),
      'utf8',
    );
    assert.throws(() => assertScopeCoverage(root, rules), /nicht im Produkt-Scope.*TEST-RULE-001/s);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('verhindert doppelte Scope-IDs und eine fehlende Ausschlussgrenze', () => {
  const root = makeRoot();
  try {
    writeRule(root, ruleSource());
    const rules = loadCatalog(root);
    writeFileSync(
      join(root, 'docs', 'fachkatalog', 'SCOPE.md'),
      scopeSource({ activeIds: ['TEST-RULE-001', 'TEST-RULE-001'], expectedActive: 1 }),
      'utf8',
    );
    assert.throws(() => assertScopeCoverage(root, rules), /mehrfach.*TEST-RULE-001/s);

    writeFileSync(
      join(root, 'docs', 'fachkatalog', 'SCOPE.md'),
      '# Test-Scope\n\n<!-- fachkatalog-scope: version=1; active=1; reserved=1 -->\n\n`TEST-RULE-001`\n',
      'utf8',
    );
    assert.throws(() => assertScopeCoverage(root, rules), /Abschnitte „## 8\.“.*„## 9\.“/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('bindet Sollzahlen und reservierte IDs maschinell', () => {
  const root = makeRoot();
  try {
    writeRule(root, ruleSource());
    const rules = loadCatalog(root);

    writeFileSync(
      join(root, 'docs', 'fachkatalog', 'SCOPE.md'),
      scopeSource({ expectedActive: 2 }),
      'utf8',
    );
    assert.throws(() => assertScopeCoverage(root, rules), /erwartet 2 aktive IDs/);

    writeFileSync(
      join(root, 'docs', 'fachkatalog', 'SCOPE.md'),
      scopeSource({ reservedIds: ['TEST-RULE-001'] }),
      'utf8',
    );
    assert.throws(() => assertScopeCoverage(root, rules), /reservierte IDs.*TEST-RULE-001/s);

    writeFileSync(join(root, 'docs', 'fachkatalog', 'SCOPE.md'), scopeSource(), 'utf8');
    assert.throws(
      () =>
        assertScopeCoverage(root, [
          ...rules,
          { id: 'RESERVED-RULE-001', professional_review: { status: 'superseded' } },
        ]),
      /reservierte IDs.*RESERVED-RULE-001/s,
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('meldet ungültiges Frontmatter verständlich', () => {
  assert.throws(() => parseRuleSource('kein Frontmatter', 'regel.md'), /YAML-Frontmatter/);
});

test('akzeptiert Pflichtüberschriften nur als exakte Ebene-2-Abschnitte', () => {
  const root = makeRoot();
  try {
    writeRule(root, ruleSource().replace('## Kurzfassung', '## Kurzfassung mit Zusatz'));
    assert.throws(() => loadCatalog(root), /Pflichtabschnitt „## Kurzfassung“ fehlt/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('ignoriert vorgetäuschte Pflichtüberschriften in Markdown-Codeblöcken', () => {
  const fenced = '```markdown\n## Kurzfassung\nNur ein Beispiel, kein Abschnitt.\n```\n';
  assert.equal(extractSection(fenced, 'Kurzfassung'), '');
});

test('verhindert Prüf- und Quelldaten in der Zukunft', () => {
  const root = makeRoot();
  try {
    writeRule(root, ruleSource().replace("checked_at: '2026-08-23'", "checked_at: '2999-01-01'"));
    assert.throws(() => loadCatalog(root), /darf nicht in der Zukunft liegen/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('verwendet den deutschen Kalendertag an UTC-Tagesgrenzen', () => {
  assert.equal(latestPlausibleCalendarDate(new Date('2026-08-23T22:30:00.000Z')), '2026-08-24');
  assert.equal(latestPlausibleCalendarDate(new Date('2026-08-24T10:00:00.000Z')), '2026-08-24');
});

test('verhindert interne Dateien als angeblich amtliche Quelle', () => {
  const root = makeRoot();
  try {
    writeRule(root, ruleSource().replace('kind: product_documentation', 'kind: official_law'));
    assert.throws(() => loadCatalog(root), /kind official_law braucht url/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('akzeptiert amtliche Quellen nur von freigegebenen Domains', () => {
  const root = makeRoot();
  try {
    const source = ruleSource()
      .replace('rule_type: product_rule', 'rule_type: statute')
      .replace('kind: product_documentation', 'kind: official_law')
      .replace('path: FEATURES.md', 'url: https://evil.example/ao');
    writeRule(root, source);
    assert.throws(() => loadCatalog(root), /keine freigegebene amtliche Domain/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('akzeptiert amtliche Landesverwaltungsvorschriften vom freigegebenen Host', () => {
  const root = makeRoot();
  try {
    const source = ruleSource()
      .replace('kind: product_documentation', 'kind: official_guidance')
      .replace(
        'path: FEATURES.md',
        'url: https://bravors.brandenburg.de/verwaltungsvorschriften/feiertagsrecht',
      );
    writeRule(root, source);
    assert.doesNotThrow(() => loadCatalog(root));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('TAX-DEADLINE-WORKDAY-001 trennt Landesgesetzblatt, Verwaltungsauskunft und fremden Host', () => {
  const root = makeRoot();
  try {
    const law = ruleSource()
      .replace('kind: product_documentation', 'kind: official_law')
      .replace('path: FEATURES.md', 'url: https://www.gesetzblatt.bremen.de/gesetz');
    writeRule(root, law);
    assert.doesNotThrow(() => loadCatalog(root));
    for (const host of ['www.mi.niedersachsen.de', 'www.gesetzblatt.bremen.de.example.org']) {
      writeRule(root, law.replace('www.gesetzblatt.bremen.de', host));
      assert.throws(() => loadCatalog(root), /keine freigegebene amtliche Domain/);
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('TAX-MASTER-DATA-001 akzeptiert die amtliche ELSTER-Hilfe, aber keine ähnlich benannte Fremddomain', () => {
  const root = makeRoot();
  try {
    const source = ruleSource()
      .replace('kind: product_documentation', 'kind: official_guidance')
      .replace(
        'path: FEATURES.md',
        'url: https://www.elster.de/eportal/helpGlobal?themaGlobal=wo_ist_meine_steuernummer',
      );
    writeRule(root, source);
    assert.doesNotThrow(() => loadCatalog(root));
    writeRule(root, source.replace('www.elster.de', 'elster.de.evil.example'));
    assert.throws(() => loadCatalog(root), /keine freigegebene amtliche Domain/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('verlangt bei Freigabe eine zum Regeltyp passende Primärquelle', () => {
  const root = makeRoot();
  try {
    const draft = ruleSource()
      .replace('rule_type: product_rule', 'rule_type: statute')
      .replace(
        `sources:
  - kind: product_documentation
    citation: Interne Feature-Dokumentation
    path: FEATURES.md
    checked_at: '2026-08-23'
    primary: true`,
        `sources:
  - kind: official_law
    citation: Testgesetz
    url: https://www.gesetze-im-internet.de/ao_1977/__108.html
    checked_at: '2026-08-23'
    primary: false
  - kind: product_documentation
    citation: Interne Feature-Dokumentation
    path: FEATURES.md
    checked_at: '2026-08-23'
    primary: true`,
      );
    const parsed = parseRuleSource(draft);
    const hash = reviewContentHash(parsed.metadata, parsed.body);
    const approved = draft
      .replace('status: unreviewed', 'status: approved')
      .replace('reviewer: null', 'reviewer: Dr. Fachlich')
      .replace('reviewed_at: null', "reviewed_at: '2026-08-23'")
      .replace('reviewed_content_hash: null', `reviewed_content_hash: ${hash}`);
    writeRule(root, approved);
    assert.throws(() => loadCatalog(root), /Primärquelle official_law/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('GWG-SCREENING-001 akzeptiert den amtlichen EU-Datenkatalog ohne ähnlich benannte Fremddomains', () => {
  const root = makeRoot();
  try {
    const source = ruleSource()
      .replace('kind: product_documentation', 'kind: official_guidance')
      .replace(
        'path: FEATURES.md',
        'url: https://data.europa.eu/data/datasets/consolidated-list-of-persons-groups-and-entities-subject-to-eu-financial-sanctions',
      );
    writeRule(root, source);
    assert.doesNotThrow(() => loadCatalog(root));
    writeRule(root, source.replace('data.europa.eu', 'data.europa.eu.evil.example'));
    assert.throws(() => loadCatalog(root), /keine freigegebene amtliche Domain/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('INV-STORNO-REFERENCE-001 akzeptiert die BeschA-FAQ und verwirft ähnlich benannte Fremddomains', () => {
  const root = makeRoot();
  try {
    const source = ruleSource()
      .replace('kind: product_documentation', 'kind: official_guidance')
      .replace(
        'path: FEATURES.md',
        'url: https://e-rechnung-bund.de/faq/wie-sind-gutschriften-und-rechnungskorrekturen-anzugeben/',
      );
    writeRule(root, source);
    assert.doesNotThrow(() => loadCatalog(root));
    writeRule(root, source.replace('e-rechnung-bund.de', 'e-rechnung-bund.de.evil.example'));
    assert.throws(() => loadCatalog(root), /keine freigegebene amtliche Domain/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('weist Dokumente als Code- oder Testnachweis zurück', () => {
  const root = makeRoot();
  try {
    mkdirSync(join(root, 'docs', '__tests__'), { recursive: true });
    writeFileSync(
      join(root, 'docs', '__tests__', 'beleg.md'),
      '// Fachkatalog: TEST-RULE-001\n',
      'utf8',
    );
    writeRule(root, ruleSource({ codeRef: 'FEATURES.md', testRef: 'docs/__tests__/beleg.md' }));
    assert.throws(() => loadCatalog(root), /ausführungsnahe Software.*ausführbare Testdatei/s);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('akzeptiert ausführbare Skripte, Skripttests und Forgejo-Workflows als Nachweise', () => {
  const root = makeRoot();
  try {
    mkdirSync(join(root, 'scripts', 'release', 'tests'), { recursive: true });
    mkdirSync(join(root, '.forgejo', 'workflows'), { recursive: true });
    writeFileSync(join(root, 'scripts', 'release', 'gate.mjs'), 'export const gate = true;\n');
    writeFileSync(
      join(root, 'scripts', 'release', 'tests', 'gate.test.mjs'),
      '// Fachkatalog: TEST-RULE-001\nvoid 0;\n',
    );
    writeFileSync(join(root, '.forgejo', 'workflows', 'release.yml'), 'name: release\n');

    writeRule(
      root,
      ruleSource({
        codeRef: 'scripts/release/gate.mjs',
        testRef: 'scripts/release/tests/gate.test.mjs',
      }),
    );
    assert.doesNotThrow(() => loadCatalog(root));

    writeRule(
      root,
      ruleSource({
        codeRef: '.forgejo/workflows/release.yml',
        testRef: 'scripts/release/tests/gate.test.mjs',
      }),
    );
    assert.doesNotThrow(() => loadCatalog(root));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('STBVV-CALCULATION-001 akzeptiert die konkrete Laufzeittabelle und Paketkonfiguration, keine beliebigen JSON-Nachweise', () => {
  const root = makeRoot();
  try {
    for (const ref of [
      'packages/tax/package.json',
      'packages/tax/src/stbvv/tables.json',
      'packages/tax/src/stbvv/unreviewed.json',
    ]) {
      mkdirSync(join(root, ref, '..'), { recursive: true });
      writeFileSync(join(root, ref), '{}');
      writeRule(root, ruleSource({ codeRef: ref }));
      if (ref.endsWith('unreviewed.json'))
        assert.throws(() => loadCatalog(root), /ausführungsnahe Software/);
      else assert.doesNotThrow(() => loadCatalog(root));
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('trennt Implementierungs- und Testnachweise', () => {
  const root = makeRoot();
  try {
    const testPath = 'packages/example/src/__tests__/rule.test.ts';
    writeRule(root, ruleSource({ codeRef: testPath, testRef: testPath }));
    assert.throws(() => loadCatalog(root), /code_refs und test_refs müssen getrennte Dateien/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('hält Schema und Validator-Enums synchron', () => {
  const schema = JSON.parse(
    readFileSync(join(process.cwd(), 'docs', 'fachkatalog', 'schema', 'regel.schema.json'), 'utf8'),
  );
  assert.deepEqual(schema.properties.rule_type.enum, RULE_TYPES);
  assert.deepEqual(schema.properties.professional_review.properties.status.enum, REVIEW_STATUSES);
  assert.deepEqual(
    schema.properties.implementation.properties.status.enum,
    IMPLEMENTATION_STATUSES,
  );
  assert.deepEqual(schema.$defs.source.properties.kind.enum, SOURCE_KINDS);
});

test('fordert für Änderungen an Fachpfaden eine Regel oder dokumentierte Ausnahme', () => {
  const fachPath = 'packages/tax/src/engine.ts';
  assert.equal(isFachPath(fachPath), true);
  assert.equal(isFachPath('packages/db/prisma/schema.prisma'), true);
  assert.equal(isFachPath('packages/db/prisma/migrations/neutraler-name/migration.sql'), true);
  assert.equal(isFachPath('apps/web/src/server/gwg/verification.ts'), true);
  assert.equal(isFachPath('packages/gwg/src/check-lifecycle.ts'), true);
  assert.equal(isFachPath('apps/web/src/server/dsgvo/client-retention.ts'), true);
  assert.equal(isFachPath('packages/storage/src/service.ts'), true);
  assert.equal(isFachPath('packages/evidence/src/chain.ts'), true);
  assert.equal(isFachPath('apps/web/src/server/poa/signing-snapshot.ts'), true);
  assert.equal(isFachPath('apps/web/src/server/auth/rbac.ts'), true);
  assert.equal(isFachPath('apps/web/src/server/settings/access-policy.ts'), true);
  assert.equal(isFachPath('apps/web/src/server/bwa/tax-estimator.ts'), true);
  assert.equal(isFachPath('apps/web/src/server/risk/los.ts'), true);
  assert.equal(isFachPath('packages/db/src/staff-client-access.ts'), true);
  assert.equal(isFachPath('apps/web/src/app/portal/(protected)/forms/[id]/actions.ts'), true);
  assert.equal(isFachPath('.forgejo/workflows/release.yml'), true);
  assert.match(evaluateCatalogDiff([{ status: 'M', path: fachPath }]).findings[0], /Fachpfade/);
  assert.deepEqual(
    evaluateCatalogDiff(
      [
        { status: 'M', path: fachPath },
        {
          status: 'M',
          path: 'docs/fachkatalog/regeln/fristen-und-bescheide/tax-rule-001-test.md',
        },
      ],
      { documentedFachPaths: [fachPath] },
    ).findings,
    [],
  );
  assert.deepEqual(
    evaluateCatalogDiff(
      [
        { status: 'M', path: fachPath },
        { status: 'A', path: 'docs/fachkatalog/ausnahmen/FK-EXC-20260823-001.yml' },
      ],
      { newExceptionPaths: [fachPath] },
    ).findings,
    [],
  );
});

test('eine beliebige Katalogänderung schaltet fremde Fachpfade nicht frei', () => {
  const result = evaluateCatalogDiff([
    { status: 'M', path: 'packages/tax/src/engine.ts' },
    {
      status: 'M',
      path: 'docs/fachkatalog/regeln/rechnungen/inv-rule-001-test.md',
    },
  ]);
  assert.match(result.findings[0], /keiner geänderten Regel/);
});

test('überwacht jeden katalogisierten Codepfad auch außerhalb statischer Präfixe', () => {
  const catalogPath = 'apps/web/src/app/staff/(protected)/beispiel/fach-action.ts';
  const result = evaluateCatalogDiff([{ status: 'M', path: catalogPath }], {
    catalogFachPaths: [catalogPath],
  });
  assert.deepEqual(result.fachChanges, [catalogPath]);
  assert.match(result.findings[0], /keiner geänderten Regel/);
});

const NEUTRAL = 'Technische Korrektur ohne Änderung der fachlichen Entscheidungslogik.';

function exceptionSource({ id = 'FK-EXC-20260823-001', path = 'packages/tax/src/engine.ts' } = {}) {
  return `id: ${id}
date: '2026-08-23'
paths:
  - '${path}'
rule_ids:
  - TEST-RULE-001
reason: >-
  ${NEUTRAL}
tests:
  - packages/example/src/__tests__/rule.test.ts
reviewer: Technischer Test
`;
}

/** Früheres Format: dieselben Datensätze im YAML-Kopf von AENDERUNGEN.md. */
function ledgerSource(...sources) {
  const entries = sources.map((source) => `  - ${source.trimEnd().replaceAll('\n', '\n    ')}\n`);
  return `---\nexceptions:\n${entries.join('')}---\n\n# Ausnahmen\n`;
}

const exceptionPath = (id) => `${EXCEPTION_DIR}${id}.yml`;

test('verlangt strukturierte und plausible Ausnahmedatensätze', () => {
  const valid = exceptionSource();
  const path = exceptionPath('FK-EXC-20260823-001');
  assert.equal(parseExceptionFile(valid, path).reason, NEUTRAL);
  assert.equal(parseExceptionLedger(ledgerSource(valid)).length, 1);
  for (const [from, to, message] of [
    ['packages/tax/src/engine.ts', '../README.md', /kanonische relative Repository-Pfade/],
    ["'2026-08-23'", "'2999-01-01'", /heutiges oder früheres ISO-Datum/],
    ['TEST-RULE-001', 'Regel', /keine gültige Regel-ID/],
    ['rule.test.ts', 'fixtures/rule.json', /nur ausführbare Repository-Testdateien/],
    [NEUTRAL, 'Neutral.', /Verhaltensneutralität konkret begründen/],
    ['reviewer: Technischer Test', 'zusatz: 1', /fehlend: reviewer; unbekannt: zusatz/],
    ['paths:', 'paths: [', /ungültiges YAML/],
  ]) {
    const invalid = valid.replace(from, to);
    assert.throws(() => parseExceptionFile(invalid, path), message);
    assert.throws(() => parseExceptionLedger(ledgerSource(invalid)), message);
  }
});

test('bindet den Dateinamen an die Ausnahme-ID und lehnt fremde und doppelte Einträge ab', () => {
  const source = exceptionSource();
  const path = exceptionPath('FK-EXC-20260823-001');
  for (const wrong of [
    exceptionPath('FK-EXC-20260823-002'),
    `${EXCEPTION_DIR}2026/FK-EXC-20260823-001.yml`,
    `${EXCEPTION_DIR}FK-EXC-20260823-001.yaml`,
  ]) {
    assert.throws(() => parseExceptionFile(source, wrong), /Dateiname muss FK-EXC-20260823-001/);
  }
  assert.throws(
    () =>
      collectExceptions([
        { path, source },
        { path: EXCEPTION_LOG, source: ledgerSource(source) },
      ]),
    /FK-EXC-20260823-001 ist doppelt; zuerst in docs\/fachkatalog\/ausnahmen/,
  );
  assert.throws(
    () => collectExceptions([{ path: EXCEPTION_LOG, source: ledgerSource(source, source) }]),
    /doppelt/,
  );

  const root = makeRoot();
  try {
    assert.deepEqual(loadExceptions(root), []);
    mkdirSync(join(root, EXCEPTION_DIR, '2026'), { recursive: true });
    assert.throws(() => loadExceptions(root), /nur Dateien FK-EXC/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('überführt den früheren YAML-Kopf unverändert in einzelne Dateien', () => {
  const root = makeRoot();
  try {
    const log = join(root, EXCEPTION_LOG);
    const first = exceptionSource();
    const second = exceptionSource({ id: 'FK-EXC-20260823-002' });
    const text = (id) => readFileSync(join(root, exceptionPath(id)), 'utf8');
    writeFileSync(log, ledgerSource(second, first), 'utf8');
    const before = loadExceptions(root);
    assert.equal(splitExceptions(root), 2);
    assert.equal(text('FK-EXC-20260823-001'), first);
    assert.equal(text('FK-EXC-20260823-002'), second);
    assert.equal(readFileSync(log, 'utf8'), '# Ausnahmen\n');
    assert.deepEqual(
      new Map(loadExceptions(root).map((entry) => [entry.id, entry])),
      new Map(before.map((entry) => [entry.id, entry])),
    );

    // Ein anderer Zweig hat noch im alten Kopf ergänzt: nur Neues kommt hinzu.
    const other = join(root, 'anderer-zweig.md');
    const third = exceptionSource({ id: 'FK-EXC-20260823-003' });
    writeFileSync(other, ledgerSource(third, second, first).replaceAll('\n', '\r\n'), 'utf8');
    assert.equal(splitExceptions(root, other), 1);
    assert.equal(text('FK-EXC-20260823-003'), third);

    const fourth = exceptionSource({ id: 'FK-EXC-20260823-004' });
    writeFileSync(
      other,
      ledgerSource(fourth, exceptionSource({ path: 'packages/tax/src/anders.ts' })),
      'utf8',
    );
    assert.throws(() => splitExceptions(root, other), /neu nummerieren: FK-EXC-20260823-001/);
    assert.equal(existsSync(join(root, exceptionPath('FK-EXC-20260823-004'))), false);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('Ausnahmen überwachen auch Katalogpfade und erhalten unveränderliche Historie', () => {
  const entries = (path) => [
    {
      ...parseExceptionFile(exceptionSource({ path }), exceptionPath('FK-EXC-20260823-001')),
      rule_ids: ['ASSURANCE-PROFESSIONAL-REVIEW-001'],
      tests: ['scripts/tests/fachkatalog.test.mjs'],
    },
  ];
  const ids = ['ASSURANCE-PROFESSIONAL-REVIEW-001'];
  const path = 'apps/web/next.config.mjs';
  assert.equal(isFachPath(path), false);
  assert.deepEqual(newExceptions([], entries(path), ids, [path]).findings, []);
  assert.match(newExceptions([], entries(path), ids).findings[0], /nur überwachte Fachpfade/);
  assert.match(
    newExceptions([], entries('README.md'), ids, [path]).findings[0],
    /nur überwachte Fachpfade/,
  );
  assert.deepEqual(newExceptions(entries(path), entries(path), ids).findings, []);
  assert.match(
    newExceptions(entries(path), entries('README.md'), ids).findings[0],
    /nicht gelöscht oder verändert/,
  );
  assert.match(newExceptions(entries(path), [], ids).findings[0], /nicht gelöscht oder verändert/);
  const exception = newExceptions([], entries(path), ids, [path]);
  assert.deepEqual(
    evaluateCatalogDiff([{ status: 'M', path }], {
      catalogFachPaths: [path],
      newExceptionPaths: exception.paths,
      extraFindings: exception.findings,
    }).findings,
    [],
  );
});

test('stellt nur reine Teständerungen ohne Regelverweis von der Ausnahmepflicht frei', () => {
  const unit = 'packages/tax/src/__tests__/frei.test.ts';
  const evidence = 'packages/tax/src/__tests__/nachweis.test.ts';
  const findings = (paths, ruleEvidencePaths = [evidence]) =>
    evaluateCatalogDiff(
      paths.map((path) => ({ status: 'M', path })),
      { ruleEvidencePaths },
    ).findings;
  assert.deepEqual(findings([unit, 'README.md']), []);
  for (const paths of [
    [evidence],
    [unit, evidence],
    [unit, 'packages/tax/src/engine.ts'],
    ['packages/evidence/src/__tests__/fixtures/pruefkette-format.json'],
    ['scripts/release/tests/verify-tag-checkout.test.sh'],
  ]) {
    assert.match(findings(paths)[0], /keiner geänderten Regel/, paths.join(', '));
  }
  // Auch ein Nachweis außerhalb der Fachpfade verhindert die Freistellung.
  assert.match(
    findings([unit, 'apps/e2e/tests/x.spec.ts'], ['apps/e2e/tests/x.spec.ts'])[0],
    /frei/,
  );
  // Ohne Angabe der Nachweise bleibt es bei der Pflicht.
  assert.match(findings([unit], null)[0], /keiner geänderten Regel/);
  const moved = evaluateCatalogDiff(
    [{ status: 'R100', oldPath: 'packages/tax/src/engine.ts', path: unit }],
    { ruleEvidencePaths: [] },
  );
  assert.match(moved.findings[0], /packages\/tax\/src\/engine\.ts/);
});

test('vergleicht Commits mit altem und neuem Ausnahmeformat in beiden Richtungen', () => {
  const root = makeRoot();
  const git = (...args) =>
    execFileSync(
      'git',
      ['-c', 'user.name=Muster', '-c', 'user.email=muster@example.test', ...args],
      {
        cwd: root,
        encoding: 'utf8',
      },
    ).trim();
  const write = (path, source) => {
    mkdirSync(join(root, path, '..'), { recursive: true });
    writeFileSync(join(root, path), source, 'utf8');
  };
  const commit = () => {
    git('add', '-A');
    git('commit', '-q', '--no-gpg-sign', '-m', 'Stand');
    return git('rev-parse', 'HEAD');
  };
  const guard = (base, head) => {
    git('checkout', '-q', head);
    const { status, stdout, stderr } = spawnSync(
      process.execPath,
      [join(process.cwd(), 'scripts', 'fachkatalog', 'diff-guard.mjs')],
      {
        cwd: root,
        encoding: 'utf8',
        env: { ...process.env, FACHKATALOG_PR_BASE: '', FACHKATALOG_PUSH_BASE: base },
      },
    );
    return { status, output: stdout + stderr };
  };
  const expectOk = (base, head) => {
    const result = guard(base, head);
    assert.equal(result.status, 0, result.output);
  };
  const expectFinding = (base, head, message) => {
    const result = guard(base, head);
    assert.equal(result.status, 1);
    assert.match(result.output, message);
  };
  const fullExport = 'docs/fachkatalog/fachkatalog-voll.json';
  const added = exceptionSource({ id: 'FK-EXC-20260823-002' });
  try {
    git('init', '-q');
    writeRule(root, ruleSource());
    write('packages/tax/src/engine.ts', 'export const alt = 1;\n');
    write(EXCEPTION_LOG, ledgerSource(exceptionSource()));
    write(fullExport, '{}\n');
    const old = commit();
    splitExceptions(root);
    rmSync(join(root, fullExport));
    const current = commit();
    expectOk(old, current);
    expectOk(current, old);

    // Neue Ausnahme im Ordner, im alten Kopf und gar nicht.
    git('checkout', '-q', current);
    write('packages/tax/src/engine.ts', 'export const neu = 1;\n');
    const undocumented = commit();
    write(exceptionPath('FK-EXC-20260823-002'), added);
    const inFolder = commit();
    git('checkout', '-q', undocumented);
    write(EXCEPTION_LOG, ledgerSource(added));
    const inLedger = commit();
    git('checkout', '-q', old);
    write('packages/tax/src/engine.ts', 'export const neu = 1;\n');
    write(EXCEPTION_LOG, ledgerSource(added, exceptionSource()));
    const oldBranch = commit();
    for (const base of [old, current]) {
      expectFinding(base, undocumented, /keiner geänderten Regel/);
      for (const head of [inFolder, inLedger, oldBranch]) expectOk(base, head);
    }

    git('checkout', '-q', current);
    write(exceptionPath('FK-EXC-20260823-001'), exceptionSource().replace('Korrektur', 'Änderung'));
    const changed = commit();
    for (const base of [old, current]) {
      expectFinding(base, changed, /nicht gelöscht oder verändert werden: FK-EXC-20260823-001/);
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('verbietet das Löschen historischer Fachregeln und versteht Git-Renames', () => {
  const deleted = evaluateCatalogDiff([
    {
      status: 'D',
      path: 'docs/fachkatalog/regeln/rechnungen/inv-rule-001-alt.md',
    },
  ]);
  assert.match(deleted.findings[0], /nicht gelöscht/);
  assert.deepEqual(parseNameStatus('R100\0alt.ts\0neu.ts\0'), [
    { status: 'R100', oldPath: 'alt.ts', path: 'neu.ts' },
  ]);
  assert.deepEqual(parseNameStatus('M\0packages/tax/src/prüfung.ts\0'), [
    { status: 'M', path: 'packages/tax/src/prüfung.ts' },
  ]);

  const movedOutsideCatalog = evaluateCatalogDiff([
    {
      status: 'R100',
      oldPath: 'docs/fachkatalog/regeln/rechnungen/inv-rule-001-alt.md',
      path: 'docs/archiv/inv-rule-001-alt.md',
    },
  ]);
  assert.match(movedOutsideCatalog.findings[0], /nicht gelöscht/);

  const movedOutsideFachPath = evaluateCatalogDiff([
    {
      status: 'R100',
      oldPath: 'packages/tax/src/engine.ts',
      path: 'packages/shared/src/engine.ts',
    },
  ]);
  assert.match(movedOutsideFachPath.findings[0], /Fachpfade/);

  const replacedId = evaluateCatalogDiff(
    [
      {
        status: 'M',
        path: 'docs/fachkatalog/regeln/rechnungen/inv-rule-001-alt.md',
      },
    ],
    { baseRuleIds: ['INV-RULE-001'], headRuleIds: ['INV-RULE-002'] },
  );
  assert.match(replacedId.findings[0], /Historische Regel-IDs/);
});
