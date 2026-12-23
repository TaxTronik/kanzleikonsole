// Ein Formular mit dem gespeicherten Stand im `key` baut die Seite nach dem Speichern
// neu auf. Steht seine Erfolgsmeldung im Formular selbst, verschwindet sie dabei,
// bevor sie jemand lesen kann (Schlussprüfung 2026-12-22: Mandatsübergabe, VDB,
// GwG-Struktur). `ActionForm` mit `successMessage` gehört dann in `SavedMessageScope`
// (components/saved-message.tsx). Ein `key` aus Kennungen ist unbedenklich: Er
// wechselt nur mit dem Datensatz. Eigene Formularbausteine mit `useSavedMessage`
// prüfen die Tests ihrer Seiten.
import { readFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as ts from 'typescript';
import { describe, expect, it } from 'vitest';
import { parseSource, walkProductSources } from './use-server-sources';

const SRC_DIR = join(dirname(fileURLToPath(import.meta.url)), '..');

function attribute(tag: ts.JsxOpeningLikeElement, name: string): ts.JsxAttribute | undefined {
  return tag.attributes.properties.find(
    (property): property is ts.JsxAttribute =>
      ts.isJsxAttribute(property) && property.name.getText() === name,
  );
}

/** Kennung eines Datensatzes (`id`, `clientId`), nicht die einer Fassung (`versionId`). */
const isRecordId = (name: string) =>
  /(?:^id|Id)$/u.test(name) && !/stand|version|revision/iu.test(name);

/** Besteht der Ausdruck nur aus festem Text und Kennungen (`id`, `clientId`, `row.id`)? */
function onlyIds(node: ts.Expression): boolean {
  if (ts.isStringLiteralLike(node)) return true;
  if (ts.isIdentifier(node)) return isRecordId(node.text);
  if (ts.isPropertyAccessExpression(node)) return isRecordId(node.name.text);
  if (ts.isNonNullExpression(node) || ts.isParenthesizedExpression(node)) {
    return onlyIds(node.expression);
  }
  if (ts.isBinaryExpression(node)) return onlyIds(node.left) && onlyIds(node.right);
  return (
    ts.isTemplateExpression(node) && node.templateSpans.every((span) => onlyIds(span.expression))
  );
}

function rebuildsWithState(tag: ts.JsxOpeningLikeElement): boolean {
  const key = attribute(tag, 'key')?.initializer;
  if (!key || !ts.isJsxExpression(key)) return false;
  return key.expression !== undefined && !onlyIds(key.expression);
}

/** Die Meldung gilt nur der gezeigten Fassung und soll mit ihr verschwinden (`datei::action`). */
const MESSAGE_ENDS_WITH_STATE: Readonly<Record<string, string>> = {
  'app/staff/(protected)/mandate-expansion/offboarding/page.tsx::archiveOffboardingAction':
    'Ablegen ändert den Freigabestand nicht. Nach einer neuen Vorbereitung ist nichts abgelegt.',
};

/** Formulare mit Erfolgsmeldung und, je Formular, ob diese den Neuaufbau übersteht. */
interface MessageForm {
  action: string;
  line: number;
  lost: boolean;
}
function formsWithMessage(source: ts.SourceFile): MessageForm[] {
  const found: MessageForm[] = [];
  // `scopeRebuilt`: Entsteht die nächste Hülle selbst neu? `undefined` ohne Hülle.
  const visit = (node: ts.Node, rebuilt: boolean, scopeRebuilt?: boolean): void => {
    let [inRebuilt, inScopeRebuilt] = [rebuilt, scopeRebuilt];
    const tag = ts.isJsxElement(node)
      ? node.openingElement
      : ts.isJsxSelfClosingElement(node)
        ? node
        : null;
    if (tag) {
      const name = tag.tagName.getText();
      inRebuilt = rebuilt || rebuildsWithState(tag);
      if (name === 'SavedMessageScope') inScopeRebuilt = inRebuilt;
      if (name === 'ActionForm' && attribute(tag, 'successMessage')) {
        const line = source.getLineAndCharacterOfPosition(tag.getStart()).line + 1;
        const action = attribute(tag, 'action')?.initializer?.getText().slice(1, -1) ?? '';
        found.push({ action, line, lost: inScopeRebuilt ?? inRebuilt });
      }
    }
    ts.forEachChild(node, (child) => visit(child, inRebuilt, inScopeRebuilt));
  };
  visit(source, false);
  return found;
}

describe('Erfolgsmeldung in Formularen mit Stand im key', () => {
  const lost = (jsx: string) =>
    formsWithMessage(parseSource('beispiel.tsx', `const x = ${jsx};`)).map((form) => form.lost);

  it('erkennt den Stand am Formular und an umgebenden Elementen', () => {
    expect(
      lost('<ActionForm key={`${p.id}:${latest?.revision ?? 0}`} successMessage="Gespeichert." />'),
    ).toEqual([true]);
    expect(lost('<ActionForm key={draft?.sourceHash ?? clientId} successMessage="Ja" />')).toEqual([
      true,
    ]);
    expect(
      lost('<div key={row.updatedAt}><ActionForm successMessage="Gespeichert." /></div>'),
    ).toEqual([true]);
    // Eine Fassung bekommt mit jedem Speichern eine neue Kennung.
    expect(lost('<ActionForm key={current.versionId} successMessage="Ja" />')).toEqual([true]);
  });

  it('erkennt eine Hülle, die selbst mit dem Stand neu entsteht', () => {
    const form = '<ActionForm successMessage="Gespeichert." />';
    expect(lost(`<SavedMessageScope key={row.revision}>${form}</SavedMessageScope>`)).toEqual([
      true,
    ]);
    expect(
      lost(`<div key={row.revision}><SavedMessageScope>${form}</SavedMessageScope></div>`),
    ).toEqual([true]);
    expect(lost(`<SavedMessageScope key={row.id}>${form}</SavedMessageScope>`)).toEqual([false]);
  });

  it('lässt Kennungen, die Hülle und Formulare ohne Meldung zu', () => {
    expect(lost('<ActionForm key={row.id} successMessage="Gespeichert." />')).toEqual([false]);
    expect(lost('<ActionForm key={`${row.id}:${clientId}`} successMessage="Ja" />')).toEqual([
      false,
    ]);
    expect(
      lost(
        '<SavedMessageScope><ActionForm key={row.revision} successMessage="Ja" /></SavedMessageScope>',
      ),
    ).toEqual([false]);
    expect(lost('<ActionForm key={row.revision} />')).toEqual([]);
  });

  it('jede Erfolgsmeldung übersteht den Neuaufbau ihres Formulars', () => {
    const forms = walkProductSources(SRC_DIR)
      .filter((file) => file.endsWith('.tsx'))
      .flatMap((file) => {
        const text = readFileSync(file, 'utf8');
        if (!text.includes('successMessage')) return [];
        const path = relative(SRC_DIR, file).replaceAll('\\', '/');
        return formsWithMessage(parseSource(file, text)).map((form) => ({ path, ...form }));
      });
    expect(forms.length).toBeGreaterThan(0);
    const lostForms = forms.filter((form) => form.lost);
    const allowed = ({ path, action }: { path: string; action: string }) =>
      Object.hasOwn(MESSAGE_ENDS_WITH_STATE, `${path}::${action}`);
    expect(lostForms.filter((form) => !allowed(form)).map((f) => `${f.path}:${f.line}`)).toEqual(
      [],
    );
    expect(lostForms.filter(allowed)).toHaveLength(Object.keys(MESSAGE_ENDS_WITH_STATE).length);
  });
});
