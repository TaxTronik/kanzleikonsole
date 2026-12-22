// @vitest-environment jsdom
// Filterformulare der Listen folgen den Suchparametern (GET-Formular mit
// Vorgabewerten). Der Guard hält fest, dass jedes GET-Formular FilterForm benutzt
// und unter `werte` alle Werte nennt, aus denen die Felder ihre Vorgaben beziehen.
import { readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { act, fireEvent, render, screen } from '@testing-library/react';
import * as ts from 'typescript';
import { describe, expect, it, vi } from 'vitest';

// Die TCMS-Filter lesen Query-Werte über bereich-b/seite (Texte aus server/tcms/zustand).
vi.mock('server-only', () => ({}));
vi.mock('@/server/auth/staff', () => ({ staffAuth: async () => null }));
vi.mock('@/server/auth/portal', () => ({ portalAuth: async () => null }));

import { parseSource, walkProductSources } from '@/__tests__/use-server-sources';
import { AuditFilters } from '@/app/staff/(protected)/admin/audit/audit-filters';
import { parseAuditPageQuery } from '@/app/staff/(protected)/admin/audit/audit-page-state';
import { ZeitraumFilter } from '@/app/staff/pruefer/_components/pruefer-frame';
import { risikoFilterAus } from '../tcms/risiken/filter';
import { RisikoFilterFormular } from '../tcms/risiken/filter-formular';
import { FilterForm } from '../filter-form';

const gesendet = (container: HTMLElement) =>
  Object.fromEntries(new FormData(container.querySelector('form')!));

describe('FilterForm', () => {
  const formular = (werte: { q: string; status: string; mine: boolean }) => (
    <FilterForm werte={werte} aria-label="Filter">
      <input name="q" defaultValue={werte.q} aria-label="Suche" />
      <select name="status" defaultValue={werte.status}>
        <option value="">Alle</option>
        <option value="active">Nur aktive</option>
      </select>
      <input type="checkbox" name="mine" value="1" defaultChecked={werte.mine} />
    </FilterForm>
  );

  it('zeigt nach geänderten Suchparametern deren Werte', () => {
    const { container, rerender } = render(formular({ q: 'x', status: 'active', mine: true }));
    expect(gesendet(container)).toEqual({ q: 'x', status: 'active', mine: '1' });
    rerender(formular({ q: '', status: '', mine: false }));
    expect(gesendet(container)).toEqual({ q: '', status: '' });
    expect(container.querySelector('form')!.getAttribute('method')).toBe('get');
  });

  it('behält Eingaben, solange sich die Suchparameter nicht ändern', () => {
    const { container, rerender } = render(formular({ q: '', status: '', mine: false }));
    fireEvent.change(screen.getByRole('textbox', { name: 'Suche' }), {
      target: { value: 'Muster' },
    });
    rerender(formular({ q: '', status: '', mine: false }));
    expect(gesendet(container)).toEqual({ q: 'Muster', status: '' });
  });

  // Der Verlauf selbst steht im Browsertest (apps/e2e/tests/ui/filterformular-zurueck.spec.ts).
  it('verwirft nach „Zurück“ die abgesendeten Eingaben', () => {
    const { container } = render(formular({ q: '', status: '', mine: false }));
    // Neu geladenes Dokument: Der Browser setzt frühere Eingaben nicht wieder ein.
    expect(container.querySelector('form')!.getAttribute('autocomplete')).toBe('off');
    const zeige = (persisted: boolean) =>
      act(() => {
        const event = new Event('pageshow');
        Object.assign(event, { persisted });
        window.dispatchEvent(event);
      });
    fireEvent.change(screen.getByRole('textbox', { name: 'Suche' }), {
      target: { value: 'Muster' },
    });
    zeige(false);
    expect(gesendet(container)).toEqual({ q: 'Muster', status: '' });
    zeige(true);
    expect(gesendet(container)).toEqual({ q: '', status: '' });
  });
});

describe('Filter mit Auswahl und Häkchen nach „Zurücksetzen“', () => {
  it('Risikofilter des Tax-CMS', () => {
    const formular = (suche: Record<string, string>) => (
      <RisikoFilterFormular
        pfad="/risiken"
        filter={risikoFilterAus(suche)}
        stand={null}
        ansicht="liste"
        anzahlNeu={0}
        ohneHeatmapHref="?"
        zuruecksetzenHref="?"
      />
    );
    const alt = { gruppe: 'A', gt: 'G1', klasse: 'HOCH', appetit: '1', kern: '1' };
    const { container, rerender } = render(formular(alt));
    const vorher = gesendet(container);
    expect(vorher).toMatchObject({ appetit: '1', kern: '1' });
    rerender(formular({}));
    expect(gesendet(container)).toEqual({ gruppe: '', gt: '', klasse: '' });
  });

  it('Zeitraum der Prüferansicht, auch nach einer nicht abgesendeten Eingabe', () => {
    const formular = (von?: string, bis?: string) => (
      <ZeitraumFilter action="/staff/pruefer/f1/journal" von={von} bis={bis} />
    );
    const { container, rerender } = render(formular('2026-01-01', '2026-03-31'));
    fireEvent.change(screen.getByLabelText('bis'), { target: { value: '2026-12-31' } });
    rerender(formular());
    expect(gesendet(container)).toEqual({ von: '', bis: '' });
  });

  it('Audit-Protokoll', () => {
    const formular = (sp: Record<string, string>) => (
      <AuditFilters
        sp={sp}
        filters={parseAuditPageQuery(sp)}
        resourceTypeRows={[{ resourceType: 'client' }]}
      />
    );
    const alt = { category: '', sort: 'oldest', actorType: 'STAFF', resourceType: 'client' };
    const { container, rerender } = render(formular(alt));
    expect(gesendet(container)).toMatchObject(alt);
    rerender(formular({}));
    expect(gesendet(container)).toMatchObject({
      sort: 'newest',
      actorType: '',
      resourceType: '',
    });
  });
});

const SRC = join(process.cwd(), 'src');

function attribut(tag: ts.JsxOpeningLikeElement, name: string): ts.JsxAttribute | undefined {
  return tag.attributes.properties.find(
    (p): p is ts.JsxAttribute => ts.isJsxAttribute(p) && p.name.getText() === name,
  );
}

const wertVon = (a: ts.JsxAttribute | undefined) =>
  a?.initializer && ts.isJsxExpression(a.initializer) ? a.initializer.expression : undefined;

/** Vorgabe ohne Rückfallwert: `sp.q ?? ''` → `sp.q`. */
function quelle(expr: ts.Expression): string {
  return ts.isBinaryExpression(expr) &&
    expr.operatorToken.kind === ts.SyntaxKind.QuestionQuestionToken
    ? quelle(expr.left)
    : expr.getText();
}

function pruefeQuelle(source: ts.SourceFile): string[] {
  const funde: string[] = [];
  const visit = (node: ts.Node) => {
    if (ts.isJsxElement(node)) {
      const tag = node.openingElement;
      const name = tag.tagName.getText();
      const methode = attribut(tag, 'method')?.initializer;
      if (
        name === 'form' &&
        methode &&
        ts.isStringLiteral(methode) &&
        methode.text.toLowerCase() === 'get'
      ) {
        funde.push('GET-Formular ohne FilterForm');
      }
      if (name === 'FilterForm') {
        const werte = wertVon(attribut(tag, 'werte'))!.getText();
        const genannt = new Set(werte.match(/[\w$]+(?:\.[\w$]+)*/g));
        const felder = (kind: ts.Node) => {
          if (ts.isJsxOpeningElement(kind) || ts.isJsxSelfClosingElement(kind)) {
            for (const feld of ['defaultValue', 'defaultChecked']) {
              const expr = wertVon(attribut(kind, feld));
              if (!expr) continue;
              const pfad = quelle(expr);
              const abgedeckt = pfad
                .split('.')
                .some((_, i, teile) => genannt.has(teile.slice(0, i + 1).join('.')));
              if (!abgedeckt) funde.push(`Vorgabe ${pfad} fehlt in werte`);
            }
          }
          ts.forEachChild(kind, felder);
        };
        node.children.forEach(felder);
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return funde;
}

describe('GET-Formulare', () => {
  it('erkennt fehlende Verwendung und unvollständige Werte', () => {
    const datei = (jsx: string) => parseSource('beispiel.tsx', `const x = ${jsx};`);
    expect(pruefeQuelle(datei('<form method="get"><input name="q" /></form>'))).toEqual([
      'GET-Formular ohne FilterForm',
    ]);
    expect(
      pruefeQuelle(
        datei(
          `<FilterForm werte={{ q: sp.q }}><input defaultValue={sp.q ?? ''} /><input defaultChecked={mine} /></FilterForm>`,
        ),
      ),
    ).toEqual(['Vorgabe mine fehlt in werte']);
  });

  it('benutzen FilterForm und nennen jede Vorgabe', () => {
    const funde = walkProductSources(SRC).flatMap((datei) => {
      const text = readFileSync(datei, 'utf8');
      if (!/<form\b|<FilterForm\b/.test(text)) return [];
      return pruefeQuelle(parseSource(datei, text)).map((fund) => ({
        datei: relative(SRC, datei).replaceAll('\\', '/'),
        fund,
      }));
    });
    expect(funde).toEqual([]);
  });
});
