// =============================================================================
// Struktur-Guardrail: Einstieg der Route Handler zu Tax-CMS und fibu.
//
//   server/<dienst>/route.ts (Kanzlei) und portal-route.ts (Portal)
//     Sitzung zuerst (staffAuth/portalAuth), dann mandantRoute bzw. portalRoute
//     mit DIESEM Dienst (<DIENST>_ROUTENDIENST aus routenabruf.ts); den Akteur bildet nur die
//     Funktion, die der Rahmen nach seinen Prüfungen aufruft.
//   server/dienstanbindung/route.ts  Modulbereich des Dienstes vor der
//     Transaktion; darin canAccessClientTx und aktivTx vor dem Akteur.
//
// Dass jeder Route Handler mit diesem Einstieg beginnt, prüfen
// tcms-route-authz.test.ts und fibu-route-authz.test.ts.
//
// Statischer Check über den TS-AST, ohne DB.
// Fachkatalog: FIBU-AKTEUR-001, ACCESS-CLIENT-MODE-001
// =============================================================================

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';

const SERVER = fileURLToPath(new URL('../server', import.meta.url));
const quelle = (...pfad: string[]) =>
  readFileSync(join(SERVER, ...pfad), 'utf8').replaceAll('\r\n', '\n');

/** Aufrufe je Funktion der obersten Ebene, in der Reihenfolge des Quelltexts. */
function aufrufeJe(text: string): Map<string, ts.CallExpression[]> {
  const datei = ts.createSourceFile('route.ts', text, ts.ScriptTarget.Latest, true);
  const je = new Map<string, ts.CallExpression[]>();
  for (const fn of datei.statements.filter(ts.isFunctionDeclaration)) {
    const aufrufe: ts.CallExpression[] = [];
    const besuche = (knoten: ts.Node): void => {
      if (ts.isCallExpression(knoten)) aufrufe.push(knoten);
      ts.forEachChild(knoten, besuche);
    };
    if (fn.body) besuche(fn.body);
    aufrufe.sort((a, b) => a.getStart() - b.getStart());
    if (fn.name) je.set(fn.name.text, aufrufe);
  }
  return je;
}

const name = (aufruf: ts.CallExpression): string =>
  (ts.isPropertyAccessExpression(aufruf.expression) ? aufruf.expression.name : aufruf.expression)
    .getText()
    .replace(/<.*/s, '');

interface Einstiegstexte {
  /** route.ts */
  kanzlei: string;
  /** portal-route.ts */
  portal: string;
  /** routenabruf.ts */
  abruf: string;
}

const einstiegstexte = (dienst: 'tcms' | 'fibu'): Einstiegstexte => ({
  kanzlei: quelle(dienst, 'route.ts'),
  portal: quelle(dienst, 'portal-route.ts'),
  abruf: quelle(dienst, 'routenabruf.ts'),
});

/** Einstiege eines Dienstes, z. B. tcmsMandantRoute und tcmsPortalRoute. */
function einstiegVerstoesse(dienst: 'tcms' | 'fibu', texte: Einstiegstexte): string[] {
  const verstoesse: string[] = [];
  const gross = dienst.toUpperCase();
  if (
    !texte.abruf.includes(
      `export const ${gross}_ROUTENDIENST = { anbindung: ${gross}, antworten };`,
    )
  ) {
    verstoesse.push(`${gross}_ROUTENDIENST ist nicht ${gross}`);
  }
  for (const [text, einstieg, sitzung, rahmen, akteur] of [
    [texte.kanzlei, `${dienst}MandantRoute`, 'staffAuth', 'mandantRoute', 'kanzleiAkteurTx'],
    [texte.portal, `${dienst}PortalRoute`, 'portalAuth', 'portalRoute', 'portalAkteurTx'],
  ] as const) {
    const aufrufe = aufrufeJe(text).get(einstieg) ?? [];
    const erster = aufrufe[0];
    if (!erster || name(erster) !== sitzung || !ts.isAwaitExpression(erster.parent)) {
      verstoesse.push(`${einstieg}: erster Aufruf ist nicht await ${sitzung}()`);
    }
    const uebergabe = aufrufe.find((a) => name(a) === rahmen);
    const [an, session] = uebergabe?.arguments ?? [];
    if (
      !uebergabe ||
      an?.getText() !== `${gross}_ROUTENDIENST` ||
      session?.getText() !== 'session'
    ) {
      verstoesse.push(
        `${einstieg}: übergibt nicht an ${rahmen}(${gross}_ROUTENDIENST, session, …)`,
      );
    }
    const bildner = uebergabe?.arguments.at(-1);
    const imRahmen = (a: ts.CallExpression) =>
      bildner !== undefined &&
      ts.isArrowFunction(bildner) &&
      a.pos >= bildner.pos &&
      a.end <= bildner.end;
    const akteure = aufrufe.filter((a) => name(a) === akteur);
    if (akteure.length !== 1 || !akteure.every(imRahmen)) {
      verstoesse.push(`${einstieg}: ${akteur} läuft nicht nur nach den Prüfungen von ${rahmen}`);
    }
  }
  return verstoesse;
}

/** Reihenfolge im gemeinsamen Rahmen. */
function rahmenVerstoesse(text: string): string[] {
  const verstoesse: string[] = [];
  const je = aufrufeJe(text);
  const stelle = (fn: string, aufruf: string) =>
    (je.get(fn) ?? []).findIndex((a) => name(a) === aufruf);
  const modul = (je.get('einstieg') ?? []).find((a) => name(a) === 'isModuleAreaEnabled');
  if (modul?.arguments[1]?.getText() !== 'anbindung.modul') {
    verstoesse.push('einstieg: prüft den Modulbereich des Dienstes nicht');
  }
  const vor = (fn: string, frueher: string, spaeter: string) => {
    const [a, b] = [stelle(fn, frueher), stelle(fn, spaeter)];
    if (a < 0 || b < 0 || a > b) verstoesse.push(`${fn}: ${frueher} nicht vor ${spaeter}`);
  };
  vor('einstieg', 'isModuleAreaEnabled', 'withTenantContext');
  vor('einstieg', 'konfiguriert', 'withTenantContext');
  vor('mandantRoute', 'einstieg', 'canAccessClientTx');
  vor('mandantRoute', 'canAccessClientTx', 'akteurTx');
  vor('mandantRoute', 'aktivTx', 'akteurTx');
  vor('portalRoute', 'einstieg', 'aktivTx');
  vor('portalRoute', 'aktivTx', 'akteurTx');
  return verstoesse;
}

describe('Einstieg der Route Handler zu den angebundenen Diensten', () => {
  it.each(['tcms', 'fibu'] as const)('%s: Sitzung zuerst, Akteur nur im Rahmen', (dienst) => {
    expect(einstiegVerstoesse(dienst, einstiegstexte(dienst))).toEqual([]);
    expect(quelle(dienst, 'anbindung.ts')).toContain(`modul: '${dienst}',`);
  });

  it('Rahmen: Modul vor der Transaktion, Mandantenzugriff vor dem Akteur', () => {
    expect(rahmenVerstoesse(quelle('dienstanbindung', 'route.ts'))).toEqual([]);
  });
});

describe('Guard erkennt Verstöße (Selbsttest)', () => {
  /** Text mit genau einer Änderung; ohne Fundstelle scheitert der Selbsttest. */
  function statt(text: string, alt: string, neu: string): string {
    expect(text).toContain(alt);
    return text.replace(alt, neu);
  }

  it.each(['tcms', 'fibu'] as const)('%s: Einstieg', (dienst) => {
    const gut = einstiegstexte(dienst);
    const gross = dienst.toUpperCase();
    const auth = 'const session = await staffAuth();';
    const pruefe = (teil: keyof Einstiegstexte, alt: string, neu: string) =>
      einstiegVerstoesse(dienst, { ...gut, [teil]: statt(gut[teil], alt, neu) });
    expect(pruefe('kanzlei', auth, `await lies();\n  ${auth}`)).toEqual([
      `${dienst}MandantRoute: erster Aufruf ist nicht await staffAuth()`,
    ]);
    expect(pruefe('kanzlei', auth, `${auth}\n  await kanzleiAkteurTx(tx, session, {});`)).toEqual([
      `${dienst}MandantRoute: kanzleiAkteurTx läuft nicht nur nach den Prüfungen von mandantRoute`,
    ]);
    expect(
      pruefe(
        'portal',
        `portalRoute(${gross}_ROUTENDIENST, session,`,
        'portalRoute(ANDERER, fremd,',
      ),
    ).toEqual([
      `${dienst}PortalRoute: übergibt nicht an portalRoute(${gross}_ROUTENDIENST, session, …)`,
    ]);
    expect(pruefe('abruf', `anbindung: ${gross},`, 'anbindung: ANDERER,')).toEqual([
      `${gross}_ROUTENDIENST ist nicht ${gross}`,
    ]);
  });

  it('Rahmen', () => {
    const gut = quelle('dienstanbindung', 'route.ts');
    const pruefe = (alt: string, neu: string) => rahmenVerstoesse(statt(gut, alt, neu));
    expect(
      pruefe('if (!(await canAccessClientTx(tx, session, mandantId))) return null;', ''),
    ).toEqual([
      'mandantRoute: einstieg nicht vor canAccessClientTx',
      'mandantRoute: canAccessClientTx nicht vor akteurTx',
    ]);
    expect(pruefe('kontext), anbindung.modul)', "kontext), 'risk')")).toEqual([
      'einstieg: prüft den Modulbereich des Dienstes nicht',
    ]);
    expect(pruefe('if (!(await dienst.anbindung.aktivTx(tx, tenantId))) return null;', '')).toEqual(
      ['portalRoute: einstieg nicht vor aktivTx', 'portalRoute: aktivTx nicht vor akteurTx'],
    );
  });
});
