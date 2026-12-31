// =============================================================================
// Fachkatalog: ACCESS-CLIENT-MODE-001
// Coverage-Guard: Jede Ressourcenart, die ein Audit-Ereignis nennt, hat in
// server/audit/client-scope.ts einen Mandantenbezug. Fehlt er, bliebe das Ereignis
// in „Letzte Aktivitäten“ verborgen; falsch als kanzleiweit geführt, zeigte es
// Vorgänge vertraulicher Mandanten.
//
// Statisch über den TS-AST: `resourceType` in Aufrufen von `evidenceService.record`,
// `evidence.record` und `audit` in Web, Worker und den Paketen.
// =============================================================================
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as ts from 'typescript';
import { describe, expect, it } from 'vitest';
import { RESOURCE_TYPE_LABELS } from '../server/audit/labels';
import { auditClientScopeKind } from '../server/audit/client-scope';

const REPO = join(dirname(fileURLToPath(import.meta.url)), '../../../..');
const QUELLEN = ['apps/web/src', 'apps/worker/src', 'packages/db/src', 'packages/evidence/src'];

// Über Konstanten statt Literale vergeben (statisch nicht aufgelöst).
const UEBER_KONSTANTE = [
  'elster_privacy_acknowledgement',
  'elster_uebermittlung',
  'payroll_attachment',
];

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((entry) => {
    if (['node_modules', '__tests__', 'testing'].includes(entry)) return [];
    const p = join(dir, entry);
    if (statSync(p).isDirectory()) return walk(p);
    return /\.tsx?$/.test(entry) ? [p] : [];
  });
}

function istAuditAufruf(node: ts.Node): node is ts.CallExpression {
  if (!ts.isCallExpression(node)) return false;
  const ziel = node.expression;
  if (ts.isIdentifier(ziel)) return ziel.text === 'audit';
  return ts.isPropertyAccessExpression(ziel) && ziel.name.text === 'record';
}

/** Literale eines Ausdrucks; beide Zweige einer Bedingung. */
function literale(node: ts.Expression): string[] {
  if (ts.isStringLiteralLike(node)) return [node.text];
  if (ts.isConditionalExpression(node)) {
    return [...literale(node.whenTrue), ...literale(node.whenFalse)];
  }
  return [];
}

const arten = new Map<string, string>();
for (const quelle of QUELLEN) {
  for (const file of walk(join(REPO, quelle))) {
    const text = readFileSync(file, 'utf8');
    if (!/\b(?:record|audit)\(/.test(text)) continue;
    const src = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
    const visit = (node: ts.Node) => {
      if (istAuditAufruf(node)) {
        for (const arg of node.arguments.filter(ts.isObjectLiteralExpression)) {
          for (const prop of arg.properties.filter(ts.isPropertyAssignment)) {
            if (prop.name.getText(src) !== 'resourceType') continue;
            for (const art of literale(prop.initializer)) {
              arten.set(art, relative(REPO, file).replaceAll('\\', '/'));
            }
          }
        }
      }
      node.forEachChild(visit);
    };
    visit(src);
  }
}

describe('Mandantenbezug der Audit-Ressourcen ist vollständig', () => {
  it('findet die protokollierten Ressourcenarten', () => {
    expect(arten.size).toBeGreaterThan(60);
    expect([...arten.keys()]).toEqual(
      expect.arrayContaining(['client', 'gwg_check', 'staff_user', 'workflow_item']),
    );
  });

  it('jede Ressourcenart hat eine Zuordnung', () => {
    const offen = [
      ...[...arten].map(([art, datei]) => ({ art, datei })),
      ...[...UEBER_KONSTANTE, ...Object.keys(RESOURCE_TYPE_LABELS)].map((art) => ({
        art,
        datei: 'server/audit/labels.ts',
      })),
    ].filter(({ art }) => auditClientScopeKind(art) === null);
    expect(offen, 'In server/audit/client-scope.ts eintragen').toEqual([]);
  });

  it('führt mandantenbezogene Arten nicht als kanzleiweit', () => {
    for (const art of ['client', 'client_contact', 'document', 'gwg_person', 'time_entry']) {
      expect(auditClientScopeKind(art), art).toBe('mandant');
    }
    expect(auditClientScopeKind('dsgvo_request')).toBe('nicht_feststellbar');
    expect(auditClientScopeKind('unbekannt')).toBeNull();
  });
});
