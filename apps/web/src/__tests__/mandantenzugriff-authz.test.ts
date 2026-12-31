// =============================================================================
// Bestandsprüfung zu ACCESS-CLIENT-MODE-001: Prüfungen des Mandantenzugriffs in
// Server Actions, Route-Handlern und Bausteinen.
//
// Gesperrte Mandanten verbirgt auch die Datenbank. Die verständliche Ablehnung, bevor
// etwas geschieht, liefert der Aufruf von assertClientAccessTx und Verwandten.
//   1. mandantenzugriff.bestand.txt nennt jeden solchen Aufruf je Funktion.
//      Entfällt einer oder kommt einer dazu, schlägt der Vergleich fehl.
//   2. Jeder Einstieg, der Modelle mit Mandantenbezug berührt oder zur Mandantenakte
//      gehört (clients/[id]), erreicht eine Prüfung oder steht mit Grund in
//      mandantenzugriff.ausnahmen.ts.
//   3. Prüfungen ohne `await` und verworfene Ja/Nein-Ergebnisse fallen auf.
//   4. Routen außerhalb von api/staff und api/portal: Der Bestand nennt auch ihr
//      Gate (Callback-Token, Signatur, Sitzung) und die Abbrüche des Handlers.
//   5. Jeder Einstieg der Kanzlei, der den Zugriff einer Person prüft, hat einen Fall in
//      zugriffsfaelle/: Dort ruft ihn gegen PostgreSQL eine nicht zuständige Person auf.
//   6. Aktionen auf einem Datensatz prüfen den Mandanten selbst. Wer dort OHNE_MANDANT
//      angibt, steht mit Grund in mandantenzugriff.ausnahmen.ts.
//
// Grenzen: Der Test sieht nicht, ob der richtige Mandant geprüft wird, ob die
// Prüfung vor dem Zugriff steht und ob ihr Ergebnis richtig wirkt. Das prüfen die
// Zugriffsfälle (Regel 5). Für Regel 2 genügt irgendeine Prüfung auf dem Weg, auch
// die eines Bausteins zu einem anderen Zweck oder `requireAdmin`, im Portal schon die
// Sitzung. Er sieht auch nicht: Seiten ohne Prüfung, rohes SQL, Mandantendaten über
// `include` eines anderen Modells, Namensraum- und dynamische Importe, `'use server'`
// innerhalb einer Funktion, eine Prüfung, die als lokale Variable vorliegt oder anders
// heißt als HELFER, und Pakete außer db, gwg, tax und crypto.
// =============================================================================

import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import * as ts from 'typescript';
import { describe, expect, it } from 'vitest';
import {
  aus,
  OHNE_ANMELDUNG,
  OHNE_FALL,
  OHNE_MANDANT_ERLAUBT,
  OHNE_PRUEFUNG,
  type Ausnahme,
} from './mandantenzugriff.ausnahmen';
import {
  Auswertung,
  einstiege,
  funktionen,
  Projekt,
  SRC_DIR,
  ZUGANG,
  type Datei,
  type Fundort,
  type Ruf,
} from './mandantenzugriff-projekt';
import { bezeichner } from './use-server-sources';

/** Entscheiden über den Zugriff der handelnden Person; eine davon braucht jeder Einstieg. */
const ZUGRIFF = new Set([
  ...aus(
    'server/auth/rbac.ts',
    'canAccessClientTx',
    'canWriteClientTx',
    'canStaffWriteClientTx',
    'accessibleClientsWhereFor',
  ),
  ...aus('@taxtronik/db/staff-client-access.ts', 'canStaffAccessClientTx'),
  // Strenger: Berufsträger mit Zuordnung zu diesem Mandanten.
  ...aus('server/gwg/professional-review.ts', 'lockStaffGwgReviewerTx'),
]);

/** Stehen im Bestand, genügen allein aber nicht (Kanzlei, dritte Personen, Schreibsperre). */
const BEGLEITEND = new Set([
  ...aus('server/auth/client-access-filter.ts', 'clientAccessFilter', 'optionalClientAccessFilter'),
  ...aus('server/db/assert-tenant.ts', 'assertClientInTenant'),
  ...aus(
    '@taxtronik/db/staff-client-access.ts',
    'filterStaffAccessClientTx',
    'filterStaffAccessClientsTx',
  ),
  ...aus('@taxtronik/db/risk-analysis.ts', 'requireWritableRiskAnalysisTx'),
  // Prüfen den Zugriff der Personen in der Datenbank.
  ...aus('server/portal/staff.ts', 'portalStaffOptionsTx'),
  ...aus('@taxtronik/db/client-notification-recipients.ts', 'resolveClientEventRecipientsTx'),
]);

/** Funktionen dieser Namen zählen als Prüfung, wenn sie eine der obigen erreichen. */
const HELFER =
  /^(?:accessible|assert|can|check|deny|filter|guard|require)(?:[A-Z]|$)|(?:Access|Akteur|Where)(?:Check|Tx)?$|Mandant(?:Route|Seite)$/;
/** Dürfen ohne Verwendung ihres Ergebnisses stehen, weil sie werfen. */
const WIRFT = /^(?:assert|check|guard|require)/;

const STAFF = 'server/auth/staff.ts::staffAuth';
const PORTAL = 'server/auth/portal.ts::portalAuth';
/** Gates der Routen außerhalb von api/staff und api/portal. */
const GATES = new Set([
  STAFF,
  ...aus('server/auth/rbac.ts', 'isStaffAdmin'),
  ...aus('server/n8n/callback-auth.ts', 'authenticateN8nCallback', 'runReservedN8nCallback'),
  ...aus('server/n8n/legacy-access.ts', 'legacyN8nCallbackDisabledResponse'),
  ...aus('server/n8n/verify.ts', 'verifyN8nSignature', 'runReservedN8nRequest'),
  ...aus('@taxtronik/crypto/token-hash.ts', 'hashToken'),
  ...aus('server/rate-limit/index.ts', 'checkIpOrGlobalLimit'),
  ...aus('app/staff/(auth)/login/actions.ts', 'checkPasswordAction'),
  ...aus('server/auth/staff-login.ts', 'completeStaffLogin'),
  ...aus('server/payroll/download.ts', 'payrollDownload'),
  ...aus('app/staff/pruefer/_lib/datei.ts', 'prueferDateiAntwort'),
]);

const istGrund = (id: string): boolean => ZUGRIFF.has(id) || BEGLEITEND.has(id);
/** Nicht betreten: Prüfungen selbst sowie Konto, Einstellungen und Hinweise ohne Mandantenakte. */
const endet = (id: string): boolean =>
  istGrund(id) ||
  /^(?:server\/(?:auth\/(?!rbac|client-|staff-gate)|settings\/)|@taxtronik\/db\/notification\.ts)/.test(
    id,
  );

const HINWEIS = `Der Bestand der Prüfungen des Mandantenzugriffs (ACCESS-CLIENT-MODE-001) hat sich geändert.
Je Zeile Datei::Funktion und Prüfung; "-" ist entfallen, "+" ist neu.
  Unbeabsichtigt: Prüfung wiederherstellen.
  Beabsichtigt: Bestand mit "pnpm --filter @taxtronik/web exec vitest run mandantenzugriff -u"
  aktualisieren. Eine entfallene Prüfung braucht eine Begründung im PR.
`;

/**
 * Einstiege ohne Kanzleiperson: Im Portal und bei den Links an Mandanten und
 * Arbeitnehmer bestimmt die Sitzung oder der Token den Mandanten; n8n ist ein Dienst.
 */
const OHNE_PERSON = /^app\/(?:api\/)?(?:portal|payroll|poa|gwg-onboarding|integrations|n8n)\//;

const nameVon = (id: string): string => id.slice(id.indexOf('::') + 2);
/** Route außerhalb von api/staff und api/portal. */
const istSonstigeRoute = (id: string): boolean =>
  /^app\/(?!api\/(?:staff|portal)\/).*\/route\.tsx?::/.test(id);

/** Auch in einer Hülle: `cache(async () => …)`. */
const istAsync = (n: ts.Node): boolean =>
  ts.isCallExpression(n)
    ? n.arguments.some(istAsync)
    : ts.canHaveModifiers(n) &&
      !!ts.getModifiers(n)?.some((m) => m.kind === ts.SyntaxKind.AsyncKeyword);

function brichtAb(s: ts.Statement): boolean {
  if (ts.isBlock(s)) return s.statements.length > 0 && brichtAb(s.statements.at(-1)!);
  return ts.isReturnStatement(s) || ts.isThrowStatement(s);
}

/** Bedingungen, bei denen ein Handler auf seiner obersten Ebene abbricht. */
function abbrueche(n: ts.Node): string[] {
  const rumpf = ts.isFunctionDeclaration(n) || ts.isArrowFunction(n) ? n.body : undefined;
  if (!rumpf || !ts.isBlock(rumpf)) return [];
  return rumpf.statements
    .filter(ts.isIfStatement)
    .filter((s) => brichtAb(s.thenStatement))
    .map((s) => `Abbruch bei ${s.expression.getText().replace(/\s+/g, ' ')}`);
}

/** Name der Prüfung mit festen Angaben (Scope, Art des Zugriffs). */
function beschreibe({ ziel, ruf }: Ruf): string {
  const fest = ruf.arguments
    .filter((a) => ts.isStringLiteral(a) || a.kind === ts.SyntaxKind.NullKeyword)
    .map((a) => a.getText());
  return fest.length > 0 ? `${nameVon(ziel.id)}(${fest.join(', ')})` : nameVon(ziel.id);
}

/** `n` reicht das Promise `kind` nur weiter: `Promise.all(ids.map((id) => …))`, `a ? b : c`. */
const reichtWeiter = (n: ts.Node, kind: ts.Node): boolean =>
  ts.isParenthesizedExpression(n) ||
  ts.isArrayLiteralExpression(n) ||
  (ts.isConditionalExpression(n) && n.condition !== kind) ||
  (ts.isArrowFunction(n) && ts.isCallExpression(n.parent) && SAMMELT.test(rufname(n.parent))) ||
  (ts.isCallExpression(n) && SAMMELT.test(rufname(n)));
const SAMMELT = /^Promise\.all$|\.(?:forEach|map)$/;
const rufname = (n: ts.CallExpression): string => n.expression.getText();

/** `asynchron`: Die gerufene Prüfung liefert ein Promise. */
function fehlgebrauch(ruf: ts.CallExpression, name: string, asynchron: boolean): string[] {
  let n: ts.Node = ruf.parent;
  for (let kind: ts.Node = ruf; reichtWeiter(n, kind); n = n.parent) kind = n;
  const gewartet = ts.isAwaitExpression(n) || ts.isReturnStatement(n) || ts.isArrowFunction(n);
  if (asynchron && !gewartet) return ['ohne await'];
  while (ts.isAwaitExpression(n) || ts.isParenthesizedExpression(n)) n = n.parent;
  const verworfen = ts.isExpressionStatement(n) && !WIRFT.test(name);
  return verworfen ? ['Ergebnis verworfen'] : [];
}

function werteAus(projekt: Projekt, dateien: readonly Datei[]) {
  const auswertung = new Auswertung(projekt, endet);
  const erreicht = (f: Fundort): Fundort[] => [...auswertung.erreicht(f).values()];
  const amZugang = (f: Fundort): boolean =>
    !endet(f.id) && auswertung.merkmale(f).zugaenge.length > 0;
  const istPruefung = (ziel: Fundort, stelle: string): boolean =>
    istGrund(ziel.id) ||
    (istSonstigeRoute(stelle) && GATES.has(ziel.id)) ||
    (HELFER.test(nameVon(ziel.id)) && erreicht(ziel).some((f) => istGrund(f.id) || amZugang(f)));

  const anzahl = new Map<string, number>();
  const falsch: string[] = [];
  for (const f of dateien.flatMap(funktionen)) {
    const { rufe, zugaenge, leitung } = auswertung.merkmale(f);
    const pruefungen = rufe.filter(({ ziel }) => istPruefung(ziel, f.id));
    for (const zeile of [
      ...pruefungen.map(beschreibe),
      ...zugaenge.map(() => ZUGANG),
      ...Array.from({ length: leitung }, () => 'requireAdmin'),
      ...(istSonstigeRoute(f.id) ? abbrueche(f.knoten) : []),
    ]) {
      anzahl.set(`${f.id} ${zeile}`, (anzahl.get(`${f.id} ${zeile}`) ?? 0) + 1);
    }
    for (const [ruf, name, asynchron] of [
      ...pruefungen.map((p) => [p.ruf, nameVon(p.ziel.id), istAsync(p.ziel.knoten)] as const),
      ...zugaenge.map((ruf) => [ruf, ZUGANG, true] as const),
    ]) {
      falsch.push(...fehlgebrauch(ruf, name, asynchron).map((was) => `${f.id} ${name}: ${was}`));
    }
  }

  const alle = einstiege(projekt, dateien);
  const ohne = (genuegt: (id: string, funde: Fundort[]) => boolean): string[] =>
    alle.filter(({ id, ziel }) => !ziel || !genuegt(id, erreicht(ziel))).map(({ id }) => id);
  const trifft = (funde: Fundort[], ...ids: string[]): boolean =>
    funde.some((f) => ids.includes(f.id));

  return {
    bestand: [...anzahl].map(([zeile, n]) => (n > 1 ? `${zeile} (${n}x)` : zeile)).sort(),
    falsch,
    ohnePruefung: ohne((id, funde) => {
      const merkmale = funde.filter((f) => !endet(f.id)).map((f) => auswertung.merkmale(f));
      return (
        // fibu und taxone schreiben über den Dienst fibu, nicht über Modelle.
        (merkmale.every((m) => m.modelle.size === 0) && !id.includes('/clients/[id]/')) ||
        // ADMIN und PARTNER haben immer Zugriff.
        merkmale.some((m) => m.leitung > 0) ||
        trifft(funde, ...ZUGRIFF) ||
        // Im Portal legt die Sitzung den Mandanten fest.
        (trifft(funde, PORTAL) && !/^app\/(?:api\/)?staff\//.test(id))
      );
    }),
    /** Einstiege der Kanzlei mit Prüfung einer Person: id → Deklaration. */
    mitPruefung: new Map(
      alle
        .filter(
          ({ id, ziel }) => !!ziel && !OHNE_PERSON.test(id) && trifft(erreicht(ziel), ...ZUGRIFF),
        )
        .map(({ id, ziel }) => [id, ziel!.id]),
    ),
    ohneAnmeldung: ohne((id, funde) => {
      if (!/\/route\.tsx?::/.test(id)) return true;
      if (istSonstigeRoute(id)) return trifft(funde, ...GATES);
      return trifft(funde, id.startsWith('app/api/staff/') ? STAFF : PORTAL);
    }),
  };
}

function vergleiche(ist: string[], ausnahmen: readonly Ausnahme[], hinweis: string): void {
  const erlaubt = ausnahmen.flatMap((a) => a.einstiege);
  const neu = ist.filter((id) => !erlaubt.includes(id));
  expect(neu, hinweis).toEqual([]);
  const unnoetig = erlaubt.filter((id) => !ist.includes(id));
  expect(unnoetig, 'Ausnahme nicht mehr nötig: Eintrag streichen').toEqual([]);
}

/** Deklarationen, die OHNE_MANDANT des Datensatz-Bausteins verwenden. */
const ohneMandant = (dateien: readonly Datei[]): string[] =>
  dateien.flatMap(({ rel, quelle, importe }) => {
    const lokal = [...importe].find(
      ([, { modul, name }]) => name === 'OHNE_MANDANT' && modul.endsWith('/datensatz-aktion'),
    )?.[0];
    if (!lokal) return [];
    return quelle.statements
      .filter((s) => !ts.isImportDeclaration(s))
      .filter((s) => new RegExp(`\\b${lokal}\\b`).test(bezeichner(s)))
      .map((s) => {
        const d = ts.isVariableStatement(s) ? s.declarationList.declarations[0]! : s;
        return `${rel}::${(d as ts.FunctionDeclaration).name?.getText()}`;
      });
  });

/** Deklarationen, für die ein `fall(<aktion>)` in `datei` steht. */
function faelleIn(projekt: Projekt, datei: Datei): string[] {
  const ids: string[] = [];
  const lies = (n: ts.Node): void => {
    const aktion = ts.isCallExpression(n) && rufname(n) === 'fall' ? n.arguments[0] : undefined;
    const ziel = aktion && ts.isIdentifier(aktion) && projekt.lokal(datei, aktion.text);
    if (ziel) ids.push(ziel.id);
    ts.forEachChild(n, lies);
  };
  lies(datei.quelle);
  return ids;
}

const FAELLE_DIR = join(SRC_DIR, '__tests__', 'zugriffsfaelle');
const projekt = new Projekt();
const ergebnis = werteAus(projekt, projekt.quellen());

describe('Mandantenzugriff in Server Actions, Route-Handlern und Bausteinen', () => {
  it('Bestand der Prüfungen ist unverändert', async () => {
    const text = `${ergebnis.bestand.join('\n')}\n`;
    await expect(text, HINWEIS).toMatchFileSnapshot('mandantenzugriff.bestand.txt');
  });

  it('jeder Einstieg mit Mandantenbezug erreicht eine Prüfung', () => {
    vergleiche(
      ergebnis.ohnePruefung,
      OHNE_PRUEFUNG,
      'Mandantenzugriff prüfen (assertClientAccessTx, accessibleClientsWhereFor); nur wenn es keinen gibt: mit Grund in mandantenzugriff.ausnahmen.ts',
    );
  });

  it('jeder Einstieg der Kanzlei mit Prüfung einer Person hat einen Zugriffsfall', () => {
    const faelle = new Set(
      readdirSync(FAELLE_DIR)
        .filter((name) => name.endsWith('-db.test.ts'))
        .flatMap((name) => faelleIn(projekt, projekt.datei(join(FAELLE_DIR, name))!)),
    );
    vergleiche(
      [...ergebnis.mitPruefung].filter(([, ziel]) => !faelle.has(ziel)).map(([id]) => id),
      OHNE_FALL,
      'Zugriffsfall in __tests__/zugriffsfaelle ergänzen (Aufbau: pruefe.ts)',
    );
  });

  it('Aktionen ohne Mandant sind begründet', () => {
    vergleiche(
      ohneMandant(projekt.quellen()),
      OHNE_MANDANT_ERLAUBT,
      'Mandant des Datensatzes angeben; nur wenn er keinen hat: mit Grund in mandantenzugriff.ausnahmen.ts',
    );
    const pfad = join(SRC_DIR, 'server/probe/bearbeiten.ts');
    const mitProbe = new Projekt({
      [pfad]: `import { OHNE_MANDANT as intern } from '@/server/actions/datensatz-aktion';
        export const PROBE = { mandant: () => intern };`,
    });
    expect(ohneMandant([mitProbe.datei(pfad)!])).toEqual(['server/probe/bearbeiten.ts::PROBE']);
  });

  it('jede Datei mit Zugriffsfällen lädt die ersetzte Umgebung zuerst', () => {
    // Ein früher geladenes Modul behielte den echten Object Store oder Virenscan. Der
    // Prozesswechsel muss selbst vor @taxtronik/db stehen und lädt nur dieses.
    const VORWEG = /^(node:|vitest$|@taxtronik\/db\/testing\/zwei-prozesse$)/;
    const zuSpaet = readdirSync(FAELLE_DIR)
      .filter((name) => name.endsWith('-db.test.ts'))
      .filter((name) => {
        const importe = projekt
          .datei(join(FAELLE_DIR, name))!
          .quelle.statements.filter(ts.isImportDeclaration)
          .filter((i) => i.importClause?.phaseModifier !== ts.SyntaxKind.TypeKeyword)
          .map((i) => (i.moduleSpecifier as ts.StringLiteral).text);
        return importe.find((quelle) => !VORWEG.test(quelle)) !== './pruefe';
      });
    expect(zuSpaet).toEqual([]);
  });

  it('jeder Route-Handler erreicht das Gate seines Bereichs', () => {
    vergleiche(ergebnis.ohneAnmeldung, OHNE_ANMELDUNG, 'Sitzung, Token oder Signatur prüfen');
  });

  it('jede Prüfung wird abgewartet, kein Ja/Nein-Ergebnis verworfen', () => {
    expect(ergebnis.falsch).toEqual([
      // Merkt sich das Promise je Mandant; der Aufrufer wartet.
      'server/documents/document-bulk.ts::memoizedClientAccess assertClientAccessTx: ohne await',
    ]);
  });

  const probe = (rel: string, text: string) => {
    const pfad = join(SRC_DIR, rel);
    const mitProbe = new Projekt({ [pfad]: text });
    return werteAus(mitProbe, [mitProbe.datei(pfad)!]);
  };

  it('Gegenprobe Action: Kommentar, String, Alias, fehlendes await, verworfenes Ergebnis', () => {
    const { bestand, falsch, ohnePruefung } = probe(
      'app/staff/probe/actions.ts',
      `'use server';
      import { assertClientAccessTx as pruefe, canAccessClientTx } from '@/server/auth/rbac';
      export async function ohne(tx) {
        // await pruefe(tx, s, id);
        await tx.document.findMany({ where: { title: 'pruefe(tx)' } });
      }
      export const mit = async (tx, s, id) => { await pruefe(tx, s, id); return tx.document.count(); };
      export async function falsch(tx, s, id) {
        pruefe(tx, s, id);
        await canAccessClientTx(tx, s, id);
        return canAccessClientTx(tx, s, id) ? 1 : 0;
      }
      export async function je(tx, s, ids) {
        await Promise.all(ids.map((id) => pruefe(tx, s, id)));
        ids.forEach((id) => canAccessClientTx(tx, s, id));
      }`,
    );
    const datei = 'app/staff/probe/actions.ts';
    expect(ohnePruefung).toEqual([`${datei}::ohne`]);
    expect(bestand).toEqual([
      `${datei}::falsch assertClientAccessTx`,
      `${datei}::falsch canAccessClientTx (2x)`,
      `${datei}::je assertClientAccessTx`,
      `${datei}::je canAccessClientTx`,
      `${datei}::mit assertClientAccessTx`,
    ]);
    expect(falsch).toEqual([
      `${datei}::falsch assertClientAccessTx: ohne await`,
      `${datei}::falsch canAccessClientTx: Ergebnis verworfen`,
      `${datei}::falsch canAccessClientTx: ohne await`,
      `${datei}::je canAccessClientTx: ohne await`,
    ]);
  });

  it('Gegenprobe Ablauf beider Oberflächen: Prüfung am übergebenen Zugang', () => {
    const { bestand, falsch } = probe(
      'server/probe/service.ts',
      `export async function lesen(access, tx, id) {
        const g = await access.guard({ module: 'forms' });
        // await g.assertClientTx(tx, id);
        await g.assertClientTx(tx, id);
        g.assertClientTx(tx, id);
        return g.assertClientTx;
      }`,
    );
    const stelle = 'server/probe/service.ts::lesen';
    expect(bestand).toEqual([`${stelle} assertClientTx (2x)`]);
    expect(falsch).toEqual([`${stelle} assertClientTx: ohne await`]);
  });

  it('Gegenprobe Route: neuer Handler ohne Gate, auch ohne Funktionsdeklaration', () => {
    const text = `import { staffAuth } from '@/server/auth/staff';
      export async function GET() { if (!(await staffAuth())) return null; }
      export const POST = async () => 'staffAuth()';
      export * from './weitere';`;
    for (const rel of ['app/api/staff/probe/route.ts', 'app/api/probe/route.tsx']) {
      expect(probe(rel, text).ohneAnmeldung).toEqual([`${rel}::POST`, `${rel}::*`]);
    }
  });
});
