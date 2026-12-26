import { readdirSync, readFileSync } from 'node:fs';
import { relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as ts from 'typescript';
import { describe, expect, it } from 'vitest';

const APP_ROOT = fileURLToPath(new URL('../../../app', import.meta.url));
// Seit K-08 liegen geteilte Actions auch unter server/<feature>/actions.ts
// (z. B. server/notifications/actions.ts); sie gehören zur selben Inventur.
const SERVER_ROOT = fileURLToPath(new URL('../..', import.meta.url));

interface DirectFormDataParse {
  id: string;
  exact: boolean;
}

function actionFiles(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = `${directory}/${entry.name}`;
    if (entry.isDirectory()) return actionFiles(path);
    // Suffix-Match wie im Authz-Guard: seit der Aufteilung der grossen
    // Action-Dateien heissen sie auch owner-actions.ts, norm-actions.ts, … —
    // ein Exakt-Match liesse deren formData-Parses aus der Inventur fallen.
    return entry.name.endsWith('actions.ts') ? [path] : [];
  });
}

function isExactFormDataObject(
  object: ts.ObjectLiteralExpression,
  sourceFile: ts.SourceFile,
): boolean {
  return object.properties.every((property) => {
    if (!ts.isPropertyAssignment(property) || !ts.isIdentifier(property.name)) return false;
    const value = property.initializer;
    if (
      !ts.isCallExpression(value) ||
      !ts.isPropertyAccessExpression(value.expression) ||
      value.expression.getText(sourceFile) !== 'formData.get' ||
      value.arguments.length !== 1
    ) {
      return false;
    }
    const argument = value.arguments[0];
    return (
      argument !== undefined && ts.isStringLiteral(argument) && argument.text === property.name.text
    );
  });
}

/** `Object.fromEntries(formData)` samt Datei: Umbrüche kämen als CRLF an (N64). */
function rawEntryReads(): string[] {
  return serverFiles().flatMap((file) => {
    const source = readFileSync(file, 'utf8');
    return [...source.matchAll(/Object\.fromEntries\(\s*(\w+)(?:\.entries\(\))?\s*\)/gu)]
      .filter((match) => new RegExp(`\\b${match[1]}: FormData\\b`, 'u').test(source))
      .map((match) => `${file.slice(file.indexOf('/src/') + 5)}: ${match[0]}`);
  });
}

/** Produktivdateien unter app/ und server/ (ohne Tests). */
function serverFiles(): string[] {
  return [APP_ROOT, SERVER_ROOT].flatMap((root) =>
    readdirSync(root, { recursive: true, encoding: 'utf8' })
      .map((path) => `${root}/${path}`.replaceAll('\\', '/').replaceAll(/\/{2,}/gu, '/'))
      .filter((path) => /\.tsx?$/u.test(path) && !path.includes('/__tests__/')),
  );
}

function inventory(): { direct: DirectFormDataParse[]; shared: number } {
  const direct: DirectFormDataParse[] = [];
  let shared = 0;

  const files = [
    ...actionFiles(APP_ROOT).map((file) => ({ file, id: relative(APP_ROOT, file) })),
    ...actionFiles(SERVER_ROOT).map((file) => ({
      file,
      id: `server/${relative(SERVER_ROOT, file)}`,
    })),
  ];
  for (const { file, id } of files) {
    const source = readFileSync(file, 'utf8');
    const sourceFile = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true);
    const fileId = id.replaceAll('\\', '/');

    function visit(node: ts.Node): void {
      if (ts.isCallExpression(node)) {
        if (ts.isIdentifier(node.expression) && node.expression.text === 'parseFormData') shared++;

        if (
          ts.isPropertyAccessExpression(node.expression) &&
          node.expression.name.text === 'safeParse' &&
          node.arguments[0] &&
          ts.isObjectLiteralExpression(node.arguments[0]) &&
          node.arguments[0].getText(sourceFile).includes('formData.get(')
        ) {
          const schema = node.expression.expression.getText(sourceFile).replaceAll(/\s+/g, ' ');
          direct.push({
            id: `${fileId}::${schema}`,
            exact: isExactFormDataObject(node.arguments[0], sourceFile),
          });
        }
      }
      ts.forEachChild(node, visit);
    }

    visit(sourceFile);
  }

  return { direct, shared };
}

describe('parseFormData-Migrationsrest', () => {
  it('liest ein ganzes Formular über formEntries, nicht über Object.fromEntries', () => {
    expect(rawEntryReads()).toEqual([]);
  });

  it('lässt nur bewusst klassifizierte formal direkte Sonderfälle stehen', () => {
    const { direct } = inventory();
    const exact = direct
      .filter((call) => call.exact)
      .map((call) => call.id)
      .sort();

    expect(exact).toEqual(
      [
        // Kein neuer Fall: lag schon immer so vor, fiel aber aus dem früheren
        // Exakt-Match ('actions.ts') der Inventur. Die übrigen drei
        // *-actions.ts-Einträge (Briefkopf, Mail-Dispatch, Zugriffsmodell)
        // lesen seit R-12 über parseFormData.
        'portal/(protected)/profile-actions.ts::SwitchProfileSchema',
      ].sort(),
    );
  });

  it('misst den verbleibenden transformierten Rest und die gemeinsame Nutzung', () => {
    const { direct, shared } = inventory();

    // Die 0.3.0-Formularmigration hat vier weitere transformierte Direkt-Parses
    // durch den gemeinsamen, strikt schema-basierten parseFormData-Helfer
    // ersetzt. Neue Inbox- und Expansion-Actions nutzen denselben Vertrag von
    // Beginn an. Die Direkt-Restbaseline wird deshalb ausschließlich abgesenkt.
    // T-03 hat die tote addBeneficialOwner-Action (AddOwnerSchema) entfernt.
    // R-12 hat die Direkt-Parses auf parseFormData umgestellt (absentAsNull +
    // Feldschemas aus form-data.ts), zuletzt auch in den zunächst
    // ausgeschlossenen Dateien (GwG, Vollmachten, Admin-Einstellungen). Es
    // bleiben der Profilwechsel (exakter Sonderfall) und die Portal-Termine
    // (Slot-Paare mit eigener Feldfehler-Zuordnung, siehe FORM_DATA_READ_BASELINE).
    // TCMS Stufe 3: Kontaktrollen (staff/clients/[id]/tcms/kontakte/actions.ts)
    // lesen von Beginn an über parseFormData (+1).
    // TCMS Stufe 3, Bereich C: Durchführungen (+7) und Feststellungen (+10)
    // lesen von Beginn an über parseFormData (+17).
    // TCMS Stufe 3, Bereich A: Einrichtung (+1), Profil (+2), Beschreibung (+5)
    // und Kommunikation (+1) lesen von Beginn an über parseFormData (+9).
    // TCMS Stufe 3, Bereich B: Risiken (+8, davon Auswahl des Freigabeschritts),
    // Kontrollen (+5) und Länder (+1, Art der Erfassung) lesen von Beginn an
    // über parseFormData (+14).
    // TCMS Stufe 3, Bereich D: Ereigniseingang (+5), Portal-Aufgaben (+3),
    // Portal-Freigaben (+2) und Ereignismeldung im Portal (+1) lesen von Beginn
    // an über parseFormData (+11).
    // kk-tcms-s10nach: Zuordnen einer ungeklärten Meldungsanlage im
    // Ereigniseingang liest von Beginn an über parseFormData (+1).
    // kk-tcms-s11: Freigeben einer ungeklärten Meldungsanlage im
    // Ereigniseingang (Pflichtbegründung) liest von Beginn an über
    // parseFormData (+1).
    expect(direct).toHaveLength(2);
    expect(direct.filter((call) => !call.exact)).toHaveLength(1);
    // TCMS-DIENST-001: Gesehene Stände für Durchführung, Entfallen, Feststellung
    // und Ereignis werden vor dem Dienstaufruf über dieselbe Formularprüfung gelesen.
    // MAIL-INBOX-001: Neue Zugangsdaten für ein Postfach (staff/mailbox/actions.ts)
    // lesen von Beginn an über parseFormData (+1).
    // Mandantenanlage: Schnellanlage und Onboarding lesen gemeinsam über
    // server/clients/create.ts statt je einmal in ihrer Action (-2). Der erneute
    // Versand eines Login-Links liest von Beginn an über parseFormData (+1).
    // FIBU-NACHWEIS-001: „Erneut übergeben“ und „Erledigt“ der Belegübergabe
    // (staff/fibu/actions.ts) lesen von Beginn an über parseFormData (+1).
    // TCMS-DIENST-001: Gesehener Stand beim Bestätigen im Portal, Gegenzeichnen,
    // Beenden und Fortsetzen des Zeitraums, Frequenzabweichung und Ablehnen eines
    // Risikovorschlags lesen von Beginn an über parseFormData (+6).
    expect(shared).toBe(188);
  });
});
