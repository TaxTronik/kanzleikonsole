// =============================================================================
// Quellen für mandantenzugriff-authz.test.ts: Dateien als Syntaxbaum, Importe
// bis zur Deklaration, Einstiege und Modelle mit Mandantenbezug.
//
// Ohne TypeScript-Typprüfer: Ein Programm über apps/web braucht rund eine Minute.
// Aufgelöst werden `./…`, `@/…` und die Pakete db, gwg, tax und crypto samt Re-Exporten;
// Namensraum- und dynamische Importe nicht.
// =============================================================================

import { readFileSync, statSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as ts from 'typescript';
import { hasUseServerDirective, parseSource, walkProductSources } from './use-server-sources';

export const SRC_DIR = join(dirname(fileURLToPath(import.meta.url)), '..');
const PAKETE_DIR = join(SRC_DIR, '..', '..', '..', 'packages');
/** Exportnamen, die Next.js als Route-Handler aufruft (`*` kann jeden enthalten). */
const HANDLER = /^(?:GET|HEAD|POST|PUT|PATCH|DELETE|OPTIONS|\*)$/;
const PAKET = /^@taxtronik\/(db|gwg|tax|crypto)(?:\/(.+))?$/;

export interface Datei {
  pfad: string;
  /** Pfad relativ zu apps/web/src bzw. `@taxtronik/<Paket>/…`. */
  rel: string;
  quelle: ts.SourceFile;
  /** Oberste Ebene: Name → Funktion, Klasse bzw. Wert der Variablen. */
  oben: Map<string, ts.Node>;
  /** Lokaler Name → Modul und Exportname. */
  importe: Map<string, { modul: string; name: string }>;
  /** Exportname → lokaler Name oder Re-Export. */
  exporte: Map<string, { name: string; modul?: string }>;
  /** `export * from '…'`. */
  sterne: string[];
}

/** Deklaration der obersten Ebene; `id` ist `<Datei>::<Name>`. */
export interface Fundort {
  id: string;
  datei: Datei;
  knoten: ts.Node;
}

/** Funktionen und Werte der obersten Ebene. */
export const funktionen = (datei: Datei): Fundort[] =>
  [...datei.oben].map(([name, knoten]) => ({ id: `${datei.rel}::${name}`, datei, knoten }));

const namen = (n: ts.BindingName): string[] =>
  ts.isIdentifier(n)
    ? [n.text]
    : n.elements.flatMap((e) => (ts.isBindingElement(e) ? namen(e.name) : []));

const modulVon = (s: ts.ImportDeclaration | ts.ExportDeclaration): string | undefined =>
  s.moduleSpecifier && ts.isStringLiteral(s.moduleSpecifier) ? s.moduleSpecifier.text : undefined;

function leseImport(s: ts.ImportDeclaration, { importe }: Datei): void {
  const modul = modulVon(s)!;
  const { name, namedBindings, isTypeOnly } = s.importClause ?? {};
  if (isTypeOnly) return;
  if (name) importe.set(name.text, { modul, name: 'default' });
  if (!namedBindings || !ts.isNamedImports(namedBindings)) return;
  for (const e of namedBindings.elements) {
    importe.set(e.name.text, { modul, name: (e.propertyName ?? e.name).text });
  }
}

function leseDatei(pfad: string, text?: string): Datei {
  const imPaket = relative(PAKETE_DIR, pfad).replaceAll('\\', '/');
  const datei: Datei = {
    pfad,
    rel: imPaket.startsWith('..')
      ? relative(SRC_DIR, pfad).replaceAll('\\', '/')
      : `@taxtronik/${imPaket.replace('/src/', '/')}`,
    quelle: parseSource(pfad, text),
    oben: new Map(),
    importe: new Map(),
    exporte: new Map(),
    sterne: [],
  };
  const deklariere = (s: ts.Statement, name: string, knoten: ts.Node): void => {
    datei.oben.set(name, knoten);
    const exportiert =
      ts.canHaveModifiers(s) &&
      ts.getModifiers(s)?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword);
    if (exportiert) datei.exporte.set(name, { name });
  };
  for (const s of datei.quelle.statements) {
    if (ts.isImportDeclaration(s)) {
      leseImport(s, datei);
    } else if (ts.isExportDeclaration(s) && !s.isTypeOnly) {
      const modul = modulVon(s);
      if (!s.exportClause) datei.sterne.push(modul!);
      else if (ts.isNamedExports(s.exportClause)) {
        for (const e of s.exportClause.elements) {
          datei.exporte.set(e.name.text, { name: (e.propertyName ?? e.name).text, modul });
        }
      }
    } else if (ts.isExportAssignment(s)) {
      datei.oben.set('default', s.expression);
      datei.exporte.set('default', { name: 'default' });
    } else if ((ts.isFunctionDeclaration(s) && s.body) || ts.isClassDeclaration(s)) {
      deklariere(s, s.name?.text ?? 'default', s);
    } else if (ts.isVariableStatement(s)) {
      for (const d of s.declarationList.declarations) {
        for (const name of namen(d.name)) deklariere(s, name, d.initializer ?? d);
      }
    }
  }
  return datei;
}

export class Projekt {
  private readonly dateien = new Map<string, Datei | null>();

  /** `ersatz`: Pfad → Quelltext statt der Datei (Gegenproben). */
  constructor(private readonly ersatz: Record<string, string> = {}) {}

  datei(pfad: string): Datei | null {
    let datei = this.dateien.get(pfad);
    if (datei === undefined) {
      const text = this.ersatz[pfad];
      const da = text !== undefined || statSync(pfad, { throwIfNoEntry: false })?.isFile();
      datei = da ? leseDatei(pfad, text) : null;
      this.dateien.set(pfad, datei);
    }
    return datei;
  }

  /** Quellen unter apps/web/src ohne Client Components. */
  quellen(): Datei[] {
    return walkProductSources(SRC_DIR)
      .filter((pfad) => !/^['"]use client['"]/m.test(readFileSync(pfad, 'utf8')))
      .map((pfad) => this.datei(pfad)!);
  }

  /** Löst einen Namen der obersten Ebene auf (Deklaration oder Import). */
  lokal(datei: Datei, name: string): Fundort | null {
    const knoten = datei.oben.get(name);
    if (knoten) return { id: `${datei.rel}::${name}`, datei, knoten };
    const einfuhr = datei.importe.get(name);
    const ziel = einfuhr && this.modul(datei, einfuhr.modul);
    return ziel ? this.exportiert(ziel, einfuhr.name) : null;
  }

  /** Folgt einem Exportnamen über Re-Exporte bis zur Deklaration. */
  exportiert(datei: Datei, name: string): Fundort | null {
    const ziel = datei.exporte.get(name);
    if (ziel && ziel.modul === undefined) return this.lokal(datei, ziel.name);
    for (const angabe of ziel ? [ziel.modul!] : datei.sterne) {
      const weiter = this.modul(datei, angabe);
      const fund = weiter && this.exportiert(weiter, ziel?.name ?? name);
      if (fund) return fund;
    }
    return null;
  }

  private modul(von: Datei, angabe: string): Datei | null {
    const paket = PAKET.exec(angabe);
    let basis: string;
    if (paket) basis = join(PAKETE_DIR, paket[1]!, 'src', paket[2] ?? 'index');
    else if (angabe.startsWith('.')) basis = join(dirname(von.pfad), angabe);
    else if (angabe.startsWith('@/')) basis = join(SRC_DIR, angabe.slice(2));
    else return null;
    for (const pfad of [`${basis}.ts`, `${basis}.tsx`, join(basis, 'index.ts')]) {
      const datei = this.datei(pfad);
      if (datei) return datei;
    }
    return null;
  }
}

export interface Einstieg {
  /** `<exportierende Datei>::<Name>`; `*` steht für `export * from '…'`. */
  id: string;
  /** Deklaration; `null`, wenn sie nicht aufzulösen ist. */
  ziel: Fundort | null;
}

/** Exportierte Server Actions und Route-Handler. */
export function einstiege(projekt: Projekt, dateien: readonly Datei[]): Einstieg[] {
  return dateien.flatMap((datei) => {
    const istRoute = /^app\/(?:.+\/)?route\.tsx?$/.test(datei.rel);
    if (!istRoute && !hasUseServerDirective(datei.quelle)) return [];
    return [...datei.exporte.keys(), ...datei.sterne.map(() => '*')]
      .filter((name) => !istRoute || HANDLER.test(name))
      .map((name) => ({ id: `${datei.rel}::${name}`, ziel: projekt.exportiert(datei, name) }));
  });
}

/**
 * Prisma-Zugriffsnamen (`riskAnalysis`) mit Mandantenbezug: `Client`, Modelle mit
 * Feld `clientId` und Modelle, deren Fremdschlüssel auf ein solches zeigt
 * (Schritt → Workflow, Version → Dokument).
 */
function modelleMitMandant(): ReadonlySet<string> {
  const schema = readFileSync(join(PAKETE_DIR, 'db', 'prisma', 'schema.prisma'), 'utf8');
  const mit = new Set(['Client']);
  const eltern = new Map<string, string[]>();
  for (const [, name, rumpf] of schema.matchAll(/^model (\w+) \{\r?\n([\s\S]*?)^\}/gm)) {
    if (/^\s*clientId\s+String/m.test(rumpf!)) mit.add(name!);
    const ziele = rumpf!.matchAll(/^\s*\w+\s+(\w+)\??\s+@relation\(.*fields:/gm);
    eltern.set(
      name!,
      [...ziele].map((z) => z[1]!),
    );
  }
  for (let davor = -1; davor !== mit.size;) {
    davor = mit.size;
    for (const [name, ziele] of eltern) if (ziele.some((z) => mit.has(z))) mit.add(name);
  }
  return new Set([...mit].map((m) => m[0]!.toLowerCase() + m.slice(1)));
}

/** Aufruf einer Funktion der obersten Ebene, auch einer importierten. */
export interface Ruf {
  ruf: ts.CallExpression;
  ziel: Fundort;
}

interface Merkmale {
  rufe: Ruf[];
  /** Aufrufe `x.assertClientTx(…)` am Zugang der Oberfläche (SurfaceSession). */
  zugaenge: ts.CallExpression[];
  /** Alle Namen im Rumpf: Aufgerufenes und als Wert Weitergereichtes. */
  namen: Set<string>;
  /** Modelle mit Mandantenbezug aus `x.<modell>.<zugriff>(…)`. */
  modelle: Set<string>;
  /** Anzahl `requireAdmin: true` (Gate für ADMIN/PARTNER). */
  leitung: number;
}

// Vitest reicht `ts` über einen Proxy; direkt gebunden läuft der Durchlauf dreimal so schnell.
const {
  forEachChild,
  isCallExpression,
  isIdentifier,
  isPropertyAccessExpression,
  isPropertyAssignment,
  isTypeNode,
} = ts;
/** Prüft den Mandanten in Abläufen beider Oberflächen (server/actions/surface-access.ts). */
export const ZUGANG = 'assertClientTx';
const DATENZUGRIFF = /^(?:find|count|aggregate|groupBy|create|update|upsert|delete)/;

/** Merkmale je Funktion und was sie über aufgelöste Namen erreicht. */
export class Auswertung {
  private readonly speicher = new Map<string, Merkmale>();
  private readonly modelle = modelleMitMandant();

  constructor(
    private readonly projekt: Projekt,
    /** Funktionen, deren Rumpf nicht betreten wird. */
    private readonly endet: (id: string) => boolean,
  ) {}

  merkmale(f: Fundort): Merkmale {
    let m = this.speicher.get(f.id);
    if (!m) {
      m = { rufe: [], zugaenge: [], namen: new Set(), modelle: new Set(), leitung: 0 };
      this.speicher.set(f.id, m);
      this.lies(f, f.knoten, m);
    }
    return m;
  }

  private lies(f: Fundort, n: ts.Node, m: Merkmale): void {
    if (isTypeNode(n)) return;
    if (isIdentifier(n)) {
      m.namen.add(n.text);
      if (!isCallExpression(n.parent) || n.parent.expression !== n) return;
      const ziel = this.projekt.lokal(f.datei, n.text);
      if (ziel) m.rufe.push({ ruf: n.parent, ziel });
    } else if (isPropertyAccessExpression(n)) {
      const { expression: davor } = n;
      if (DATENZUGRIFF.test(n.name.text) && isPropertyAccessExpression(davor)) {
        if (this.modelle.has(davor.name.text)) m.modelle.add(davor.name.text);
      }
      if (n.name.text === ZUGANG && isCallExpression(n.parent) && n.parent.expression === n) {
        m.zugaenge.push(n.parent);
      }
      this.lies(f, davor, m);
    } else if (isPropertyAssignment(n)) {
      const wahr = n.initializer.kind === ts.SyntaxKind.TrueKeyword;
      if (wahr && n.name.getText() === 'requireAdmin') m.leitung++;
      this.lies(f, n.initializer, m);
    } else {
      forEachChild(n, (k) => this.lies(f, k, m));
    }
  }

  /** Alles von `f` aus Erreichbare, `f` eingeschlossen. */
  erreicht(f: Fundort, gesehen = new Map<string, Fundort>()): Map<string, Fundort> {
    if (gesehen.has(f.id)) return gesehen;
    gesehen.set(f.id, f);
    for (const name of this.endet(f.id) ? [] : this.merkmale(f).namen) {
      const ziel = this.projekt.lokal(f.datei, name);
      if (ziel) this.erreicht(ziel, gesehen);
    }
    return gesehen;
  }
}
