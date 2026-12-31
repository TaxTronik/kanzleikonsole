// DOC-PORTAL-SHARING-001: Keine Antwort eines Route Handlers verlässt den Prozess ohne CSP, und die
// eigene CSP eines Handlers kommt an. Entweder setzt sie der Proxy, oder der Weg passt auf
// ROUTEN_MIT_EIGENER_CSP und jede Antwort des Handlers geht durch `mitDateiCsp`. Den
// Übertragungsschritt von Next prüft route-csp-erreicht-browser.test.ts.
import { dirname, join, posix, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import * as ts from 'typescript';
import { mitDateiCsp, ROUTEN_MIT_EIGENER_CSP, setztEigeneCsp } from '../lib/datei-csp';
import { pfadZuEintrag, prozessFuer } from '../lib/prozess-routen';
import { bezeichner, parseSource, walkProductSources } from './use-server-sources';

const SRC = join(dirname(fileURLToPath(import.meta.url)), '..');
const ORIGINAL_ENV = { ...process.env };

interface Funktion {
  name: string;
  /** Aufgerufene Funktionen als `datei#name`, soweit sie aus diesem Projekt stammen. */
  ruft: string[];
  setztCsp: boolean;
  knoten: ts.Node;
}

/** Importierte Namen mit ihrer Herkunft: `mitDateiCsp` → `lib/datei-csp#mitDateiCsp`. */
function importe(quelle: ts.SourceFile, datei: string): Map<string, string> {
  const namen = new Map<string, string>();
  for (const anweisung of quelle.statements) {
    if (!ts.isImportDeclaration(anweisung) || !ts.isStringLiteral(anweisung.moduleSpecifier))
      continue;
    const ziel = anweisung.moduleSpecifier.text;
    const modul = ziel.startsWith('@/') ? ziel.slice(2) : posix.join(posix.dirname(datei), ziel);
    const gebunden = anweisung.importClause?.namedBindings;
    if (!gebunden || !ts.isNamedImports(gebunden)) continue;
    for (const { name, propertyName } of gebunden.elements) {
      namen.set(name.text, `${modul}#${(propertyName ?? name).text}`);
    }
  }
  return namen;
}

/** Funktionen auf oberster Ebene, auch als Konstante. */
function funktionen(quelle: ts.SourceFile, datei: string): Funktion[] {
  const importiert = importe(quelle, datei);
  return quelle.statements
    .flatMap((anweisung): ts.Node[] =>
      ts.isVariableStatement(anweisung) ? [...anweisung.declarationList.declarations] : [anweisung],
    )
    .filter((knoten) => ts.isFunctionDeclaration(knoten) || ts.isVariableDeclaration(knoten))
    .map((knoten) => ({
      name: knoten.name?.getText(quelle) ?? '',
      ruft: bezeichner(knoten)
        .split(' ')
        .filter((wort) => wort.endsWith('('))
        .map((wort) => wort.slice(0, -1))
        .map((name) => importiert.get(name) ?? `${datei}#${name}`),
      setztCsp: /['"]content-security-policy['"]\s*:/iu.test(knoten.getText(quelle)),
      knoten,
    }));
}

const quellen = walkProductSources(SRC).map((pfad) => {
  const datei = relative(SRC, pfad)
    .replaceAll('\\', '/')
    .replace(/\.tsx?$/u, '');
  return { datei, funktionen: funktionen(parseSource(pfad), datei) };
});
const routen = quellen
  .filter(({ datei }) => /^app\/(?:.*\/)?route$/u.test(datei))
  .map((quelle) => ({ ...quelle, pfad: pfadZuEintrag(quelle.datei.slice('app'.length)) }));

/** Alle Funktionen, die eine CSP setzen, auch über andere, als `datei#name`. */
function setzende(): Set<string> {
  const alle = quellen.flatMap(({ datei, funktionen: liste }) =>
    liste.map((f) => ({ ...f, kennung: `${datei}#${f.name}` })),
  );
  const gefunden = new Set(alle.filter((f) => f.setztCsp).map((f) => f.kennung));
  for (let vorher = -1; vorher !== gefunden.size;) {
    vorher = gefunden.size;
    for (const f of alle) if (f.ruft.some((name) => gefunden.has(name))) gefunden.add(f.kennung);
  }
  return gefunden;
}

/** Jede Rückgabe der Funktion ist ein Aufruf von `mitDateiCsp`. */
function nurMitDateiCsp({ knoten }: Funktion): boolean {
  const rueckgaben: boolean[] = [];
  const suche = (kind: ts.Node) => {
    if (ts.isReturnStatement(kind)) {
      const wert = kind.expression;
      rueckgaben.push(
        wert !== undefined &&
          ts.isCallExpression(wert) &&
          ts.isIdentifier(wert.expression) &&
          wert.expression.text === 'mitDateiCsp',
      );
    }
    ts.forEachChild(kind, suche);
  };
  suche(knoten);
  return rueckgaben.length > 0 && rueckgaben.every(Boolean);
}

afterAll(() => {
  process.env = { ...ORIGINAL_ENV };
  vi.resetModules();
});

describe('CSP der Route Handler', () => {
  it('kennt alle Route Handler, und jeder Weg der Liste ist einer', () => {
    const pfade = routen.map(({ pfad }) => pfad);
    expect(pfade.length).toBeGreaterThan(70);
    expect(ROUTEN_MIT_EIGENER_CSP.filter((pfad) => !pfade.includes(pfad))).toEqual([]);
  });

  it('führt jeden Handler, der eine eigene CSP setzt, in der Liste', () => {
    const gefunden = setzende();
    // Gegenprobe: auch die Hilfsfunktionen, die sie nur weiterreichen.
    expect([...gefunden]).toEqual(
      expect.arrayContaining([
        'server/storage/preview-mime#previewSecurityHeaders',
        'server/documents/delivery#documentPreviewResponse',
        'server/fibu/taxone/dateien#konsoleDokumentAntwort',
      ]),
    );
    const eigene = routen.filter(({ datei, funktionen: liste }) =>
      liste.some(({ name }) => gefunden.has(`${datei}#${name}`)),
    );
    expect(eigene.length).toBeGreaterThan(8);
    expect(
      eigene.map(({ pfad }) => pfad).filter((pfad) => !ROUTEN_MIT_EIGENER_CSP.includes(pfad)),
    ).toEqual([]);
  });

  it('gibt auf diesen Wegen jede Antwort durch mitDateiCsp', () => {
    const METHODEN = /^(?:GET|HEAD|POST|PUT|PATCH|DELETE|OPTIONS)$/u;
    const offen = routen
      .filter(({ pfad }) => setztEigeneCsp(pfad))
      .filter(({ funktionen: alle }) => {
        const handler = alle.filter(({ name }) => METHODEN.test(name));
        return handler.length === 0 || !handler.every(nurMitDateiCsp);
      });
    expect(offen.map(({ pfad }) => pfad)).toEqual([]);
  });

  it.each(['kanzlei', 'portal'] as const)(
    'setzt sie im Prozess %s auf allen anderen Wegen im Proxy',
    async (prozess) => {
      process.env = { ...ORIGINAL_ENV, NODE_ENV: 'production', TAXTRONIK_PROZESS: prozess };
      vi.resetModules();
      const { proxy } = await import('../proxy');
      const hier = routen.filter(({ pfad }) =>
        [prozess, 'beide'].includes(prozessFuer(pfad) ?? ''),
      );
      expect(hier.length).toBeGreaterThan(15);
      const ohne = hier.filter(({ pfad }) => {
        const adresse = `https://kanzlei.example.test${pfad.replace(/\[\w+\]/gu, 'probe')}`;
        return !proxy(new NextRequest(adresse)).headers.has('content-security-policy');
      });
      expect(ohne.length).toBeGreaterThan(3);
      // Auch ein Weg, der nur auf einen Platzhalter passt, muss seine CSP selbst setzen.
      expect(
        ohne.map(({ pfad }) => pfad).filter((pfad) => !ROUTEN_MIT_EIGENER_CSP.includes(pfad)),
      ).toEqual([]);
    },
  );
});

describe('datei-csp', () => {
  it('trifft nur den ganzen Weg', () => {
    expect(setztEigeneCsp('/api/staff/documents/probe/preview-url')).toBe(true);
    expect(setztEigeneCsp('/api/staff/documents/probe/preview-url/')).toBe(true);
    expect(setztEigeneCsp('/api/staff/documents/probe/download')).toBe(false);
    expect(setztEigeneCsp('/api/staff/documents/probe/preview-url/mehr')).toBe(false);
    expect(setztEigeneCsp('/poa/sign')).toBe(false);
  });

  it('lässt die eigene CSP stehen und ergänzt sonst eine ohne Skripte', () => {
    const eigene = new Response(null, { headers: { 'content-security-policy': 'sandbox' } });
    expect(mitDateiCsp(eigene).headers.get('content-security-policy')).toBe('sandbox');
    const ohne = mitDateiCsp(new Response(null, { status: 404 }));
    expect(ohne.status).toBe(404);
    expect(ohne.headers.get('content-security-policy')).toMatch(/^default-src 'none';/u);
    expect(ohne.headers.get('content-security-policy')).toContain("frame-ancestors 'self'");
  });
});
