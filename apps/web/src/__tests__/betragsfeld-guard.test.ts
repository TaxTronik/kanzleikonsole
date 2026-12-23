// Beträge haben ein Eingabefeld (components/ui/betragsfeld.tsx) und einen Parser
// (lib/betrag.ts). `type="number"` liest „1.500“ als 1,5, mit und ohne `step`; ein
// selbst gebautes `replace(',', '.')` macht aus „1,234.56“ einen falschen Betrag.
import { readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';
import { walkProductSources } from './use-server-sources';

const SRC = join(process.cwd(), 'src');
const quellen = walkProductSources(SRC).map((datei) => ({
  datei: relative(SRC, datei).replaceAll('\\', '/'),
  text: readFileSync(datei, 'utf8'),
}));

/** `type="number"` als Attribut oder Eigenschaft; nicht in Backticks (Kommentare). */
const ZAHLENFELD = /(?<![\w`])type(?:=\{?|:)\s*["']number["']/g;
/** Komma durch Punkt ersetzen, `parseFloat` oder der Zahlenwert des Browsers. */
const EIGENER_PARSER =
  /\.replace(?:All)?\(\s*(?:["']\s*,\s*["']|\/\[?,\]?\/g?)\s*,\s*["']\.["']\s*\)|\.split\(\s*["'],["']\s*\)\s*\.join\(\s*["']\.["']\s*\)|\bparseFloat\(|\bvalueAsNumber\b/g;

const treffer = (muster: RegExp) =>
  Object.fromEntries(
    quellen
      .map(({ datei, text }) => [datei, text.match(muster)?.length ?? 0] as const)
      .filter(([, anzahl]) => anzahl > 0),
  );

const STAFF = 'app/staff/(protected)';
const CLIENT = `${STAFF}/clients/[id]`;

describe('Beträge laufen über das gemeinsame Feld und den gemeinsamen Parser', () => {
  it('Zahlenfelder des Browsers erfassen keine Beträge', () => {
    // Je Datei die Anzahl der Felder. Ein neues Feld hier nur eintragen, wenn es
    // weder einen Betrag noch eine Menge mit Tausenderpunkten erfasst.
    expect(treffer(ZAHLENFELD)).toEqual({
      [`${STAFF}/admin/quantenlos/quantenlos-panel.tsx`]: 1, // Anzahl
      [`${STAFF}/admin/request-templates/editor.tsx`]: 1, // Tage
      [`${STAFF}/admin/settings/portal-features-form.tsx`]: 1, // Tage
      [`${STAFF}/admin/settings/smtp-form.tsx`]: 1, // Port
      [`${STAFF}/mailbox/page.tsx`]: 1, // Port
      [`${STAFF}/mandate-expansion/dependencies/page.tsx`]: 1, // Jahr
      [`${STAFF}/mandate-expansion/structure/editor.tsx`]: 3, // Beteiligung in Prozent, Position
      [`${STAFF}/workflows/templates/[id]/editor.tsx`]: 2, // Tage
      [`${STAFF}/year-end/page.tsx`]: 1, // Jahr
      [`${CLIENT}/bwa/[periodId]/tax-estimator-card.tsx`]: 1, // Hebesatz
      [`${CLIENT}/fibu/_components/fiscal-year-forms.tsx`]: 1, // Jahr
      [`${CLIENT}/fibu/_components/request-forms.tsx`]: 2, // Jahr
      [`${CLIENT}/fibu/_components/setup-form.tsx`]: 2, // Jahr, Länge der Kontonummern
      [`${CLIENT}/fibu/_components/vat-year-form.tsx`]: 1, // Jahr
      [`${CLIENT}/fibu/anlagen/anlage-form.tsx`]: 1, // Nutzungsdauer in Monaten
      [`${CLIENT}/fibu/einstellungen/settings-forms.tsx`]: 2, // Jahr, Länge der Kontonummern
      [`${CLIENT}/fibu/einstellungen/shop-forms.tsx`]: 1, // Bestellungen je Abruf
      [`${CLIENT}/fibu/steuern/page.tsx`]: 1, // Jahr
      [`${CLIENT}/gwg/add-beneficial-owner-role-form.tsx`]: 1, // Beteiligung in Prozent
      [`${CLIENT}/gwg/beneficial-owner-form.tsx`]: 1, // Beteiligung in Prozent
      [`${CLIENT}/gwg/new-gwg-person-form.tsx`]: 1, // Beteiligung in Prozent
      [`${CLIENT}/subsumtion/marking-panel.tsx`]: 1, // Reichweite
      [`${CLIENT}/tax-schedule/tax-schedule-form.tsx`]: 2, // Tage
      'components/bwa/plan-wizard.tsx': 1, // Jahr
      'components/gwg/identity-capture.tsx': 1, // Prozent
      'components/tcms/programm/profil-formular.tsx': 1, // Prozent
      'components/ui/grid-layout-controls.tsx': 1, // Raster
    });
  });

  it('das Dezimalkomma wandelt nur der gemeinsame Parser um', () => {
    expect(Object.keys(treffer(EIGENER_PARSER)).sort()).toEqual([
      'lib/betrag.ts',
      'server/gwg-onboarding/ownership-share.ts', // Beteiligung in Prozent
    ]);
  });

  it.each([
    [ZAHLENFELD, `<input type="number" />`],
    [ZAHLENFELD, `<input type={'number'} step={1} />`],
    [ZAHLENFELD, `const feld = { type: 'number' };`],
    [EIGENER_PARSER, `Number(text.replace(',', '.'))`],
    [EIGENER_PARSER, `Number(text.replaceAll(",", "."))`],
    [EIGENER_PARSER, `Number(text.replace(/,/g, '.'))`],
    [EIGENER_PARSER, `Number(text.replace(/[,]/, '.'))`],
    [EIGENER_PARSER, `Number(text.split(',').join('.'))`],
    [EIGENER_PARSER, `Number.parseFloat(text)`],
    [EIGENER_PARSER, `e.target.valueAsNumber`],
  ])('%s erkennt %s', (muster, quelltext) => {
    expect(quelltext.match(muster)).toHaveLength(1);
  });
});
