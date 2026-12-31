// =============================================================================
// Verweise eigener Zeilen auf Vorgänge eines gesperrten Mandanten
// Fachkatalog: ACCESS-CLIENT-MODE-001, ACCESS-TENANT-RLS-001
//
// Fremdschlüssel prüfen ohne RLS. Wer eine fremde Kennung in die eigene Zeile schreiben
// darf, erfährt, dass es den Vorgang gibt, und belegt dort eindeutige Plätze.
// =============================================================================

import { describe, expect, it } from 'vitest';
import { angriff, type Angriff } from '../testing/angriff';
import { einfuegen, text, uuid, zeile } from '../testing/probewelt';
import { erlaubte } from '../testing/schutzprobe';
import { mandantentabellen } from '../testing/schutzziel';

const fremd = (tabelle: string) => text(uuid('vertraulich', tabelle));
const eigen = (tabelle: string) => text(uuid('offen', tabelle));

/** Nimmt Merkmale weg, wegen derer Trigger schon den eigenen, erlaubten Verweis ablehnen. */
const UNBELASTET = [
  `UPDATE document SET classification = 'GENERAL', gwg_onboarding_invite_id = NULL,
     form_submission_id = NULL, analysis_id = NULL, has_mandate_artifact = false`,
  ...[
    'fibu_abholung',
    'fibu_document_reference',
    'tcms_document_reference',
    'mandate_artifact_source',
    'mandate_artifact',
    'mandate_offboarding_document',
    'form_submission_revision_file',
    'gwg_person_anchor',
  ].map((tabelle) => `DELETE FROM ${tabelle}`),
  `UPDATE request SET workflow_item_id = NULL, tax_deadline_id = NULL,
     linked_gwg_id_document_id = NULL, form_submission_id = NULL`,
  'UPDATE form_submission SET workflow_item_id = NULL',
  'UPDATE tax_deadline SET request_id = NULL',
  'UPDATE risk_research_result SET shelf_document_id = NULL',
  `UPDATE invoice SET status = 'DRAFT', xrechnung_document_id = NULL, document_id = NULL, storno_of_id = NULL`,
  `DELETE FROM kb_attachment WHERE id = ${fremd('kb_attachment')}`,
  `UPDATE gwg_id_document SET document_id = NULL, natural_client_subject_id = NULL,
     beneficial_owner_subject_id = NULL, representative_subject_id = NULL`,
  'UPDATE gwg_beneficial_owner SET person_anchor_id = NULL',
  'UPDATE gwg_representative SET person_anchor_id = NULL, linked_beneficial_owner_id = NULL',
  `UPDATE client SET kind = 'JURPERS'`,
  'UPDATE time_entry SET ended_at = now()',
];

/** Alle Fremdschlüssel aus Spalten, die Personal schreiben darf, auf Zeilen eines Mandanten. */
const verweise = (
  { tabellen }: Angriff,
  ziele: ReadonlySet<string> = new Set(['client', ...mandantentabellen()]),
) => {
  return [...tabellen].flatMap(([tabelle, spalten]) =>
    spalten
      .filter((s) => s.typ === 'uuid' && !s.erzeugt && s.spalte !== 'id' && ziele.has(s.ziel ?? ''))
      .map((s) => ({ tabelle, spalten, spalte: s.spalte, ziel: s.ziel!, aenderbar: s.aenderbar })),
  );
};

describe('ACCESS-CLIENT-MODE-001: Verweis auf einen gesperrten Mandanten', () => {
  it('an der eigenen Zeile lässt er sich nicht setzen', () =>
    angriff(UNBELASTET, async (welt) => {
      const gesetzt: string[] = [];
      for (const { tabelle, spalten, spalte, ziel, aenderbar } of verweise(welt)) {
        if (!aenderbar) continue;
        const { zeilen } = await welt.versuche(
          'fremd',
          `UPDATE public."${tabelle}" SET "${spalte}" = ${fremd(ziel)} WHERE ${zeile(spalten, 'offen')}`,
        );
        if (zeilen) gesetzt.push(`${tabelle}.${spalte}`);
      }
      expect(gesetzt).toEqual([]);
    }));

  it('mit einer neuen Zeile lässt er sich nicht anlegen', () =>
    angriff(UNBELASTET, async (welt) => {
      const angelegt: string[] = [];
      for (const { tabelle, spalten, spalte, ziel } of verweise(welt)) {
        const kennung = spalten.some((s) => s.spalte === 'id' && s.typ === 'uuid');
        const { zeilen } = await welt.versuche(
          'fremd',
          einfuegen(erlaubte(spalten, 'anlegbar'), 'offen', {
            ...(kennung && { id: uuid('neu', tabelle) }),
            [spalte]: uuid('vertraulich', ziel),
          }),
        );
        if (zeilen) angelegt.push(`${tabelle}.${spalte}`);
      }
      expect(angelegt).toEqual([]);
    }));
});

describe('ACCESS-TENANT-RLS-001: Verweis in eine andere Kanzlei', () => {
  it('auch die Leitung setzt ihn an keiner Zeile und legt keine Zeile mit ihm an', () =>
    angriff(UNBELASTET, async (welt) => {
      const ziele = new Set(
        [...welt.tabellen]
          .filter(([, spalten]) => spalten.some((s) => s.spalte === 'tenant_id'))
          .map(([tabelle]) => tabelle),
      );
      const gelungen: string[] = [];
      for (const { tabelle, spalten, spalte, ziel, aenderbar } of verweise(welt, ziele)) {
        const fremde = uuid('andereKanzlei', ziel);
        const kennung = spalten.some((s) => s.spalte === 'id' && s.typ === 'uuid');
        const befehle = [
          einfuegen(erlaubte(spalten, 'anlegbar'), 'offen', {
            ...(kennung && { id: uuid('neu', tabelle) }),
            [spalte]: fremde,
          }),
          ...(aenderbar
            ? [
                `UPDATE public."${tabelle}" SET "${spalte}" = ${text(fremde)} WHERE ${zeile(spalten, 'offen')}`,
              ]
            : []),
        ];
        for (const befehl of befehle) {
          if ((await welt.versuche('leitung', befehl)).zeilen) gelungen.push(befehl);
        }
      }
      expect(gelungen).toEqual([]);
    }));
});

describe('ACCESS-CLIENT-MODE-001: Fremde Verweise stören den gesperrten Mandanten nicht', () => {
  const setzen = (tabelle: string, spalte: string, ziel: string) => ({
    angreifen: `UPDATE ${tabelle} SET ${spalte} = ${fremd(ziel)} WHERE id = ${eigen(tabelle)}`,
    arbeiten: `UPDATE ${tabelle} SET ${spalte} = ${fremd(ziel)} WHERE id = ${fremd(tabelle)}`,
  });
  it.each([
    ['Storno einer Rechnung', setzen('invoice', 'storno_of_id', 'invoice')],
    ['Anforderung zum Arbeitsschritt', setzen('request', 'workflow_item_id', 'workflow_item')],
    ['Anforderung zum Ausweis', setzen('request', 'linked_gwg_id_document_id', 'gwg_id_document')],
    [
      'Fragebogen zum Arbeitsschritt',
      setzen('form_submission', 'workflow_item_id', 'workflow_item'),
    ],
    ['Ablage einer Recherche', setzen('risk_research_result', 'shelf_document_id', 'document')],
  ])('%s', (_, { angreifen, arbeiten }) =>
    angriff(UNBELASTET, async ({ versuche, begehe }) => {
      const vorher = await versuche('leitung', arbeiten);
      expect(vorher).toMatchObject({ fehler: null, zeilen: 1 });
      await begehe('fremd', angreifen);
      const nachher = await versuche('leitung', arbeiten);
      expect(nachher).toEqual(vorher);
    }),
  );

  it('der GwG-Personenanker eines Mandanten entsteht bei ihm selbst', () =>
    angriff(
      [
        ...UNBELASTET,
        'UPDATE client SET anonymized_at = NULL',
        'UPDATE gwg_check SET destroyed_at = NULL',
      ],
      async ({ versuche, begehe }) => {
        await begehe(
          'fremd',
          `INSERT INTO gwg_person_anchor (tenant_id, client_id, natural_client_id)
           SELECT tenant_id, id, ${fremd('client')} FROM client WHERE id = ${eigen('client')}`,
        );
        const { danach } = await versuche(
          'leitung',
          `UPDATE client SET kind = 'NATPERS' WHERE id = ${fremd('client')}`,
          `SELECT client_id FROM gwg_person_anchor WHERE natural_client_id = ${fremd('client')}`,
        );
        expect(danach).toBe(uuid('vertraulich', 'client'));
      },
    ));
});
