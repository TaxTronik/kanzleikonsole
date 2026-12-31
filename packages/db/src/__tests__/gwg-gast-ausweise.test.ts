// Fachkatalog: GWG-IDENTIFICATION-EVIDENCE-001, GWG-SELF-ONBOARDING-001
// =============================================================================
// Bisherige und neue Ausweise bei der Einreichung der GwG-Selbstauskunft: Wessen Ausweis ist es,
// gilt der bisherige Satz weiter, und auf welcher Seite steht welche Datei?
// =============================================================================
import { randomUUID } from 'node:crypto';
import { afterAll, describe, expect, it } from 'vitest';
import { dbAbgewiesen } from '../testing/db-fehler';
import {
  alsGast,
  ansicht,
  ausweis,
  berechtigt,
  einreichen,
  einreichenTx,
  einreichung,
  hochladen,
  neueEinladung,
  neueKanzlei,
  neuePruefung,
  neuerMandant,
  owner,
  trennen,
  type Upload,
} from './gwg-gast-testdaten';

afterAll(trennen);

type Zeile = Record<string, unknown>;

const O1 = '00000000-0000-4000-8000-0000000000a1';
const R1 = '00000000-0000-4000-8000-0000000000b1';
const nachweis = (nummer: number) => `00000000-0000-4000-8000-00000000000${nummer}`;
const [A, B, C] = [nachweis(1), nachweis(2), nachweis(3)];

describe('Frühere Ausweise einer eingereichten Person', () => {
  /** Je eingereichter Person die Kennungen ihrer früheren Ausweise. */
  async function zuordnung(
    ausweise: Zeile[],
    vorher: { owners: Zeile[]; representatives: Zeile[] },
    personen: Array<{ localIds: string[]; fullName: string }>,
    mandant: string | null = null,
  ) {
    const eingereicht = personen.map((person) => ({ ...person, localId: person.localIds[0] }));
    const zeilen = await owner.$queryRaw<Array<{ id: string; person: string }>>`
      SELECT document_row_id AS id, local_id AS person
        FROM app.gwg_guest_previous_identities(
          ARRAY(SELECT z FROM jsonb_populate_recordset(NULL::gwg_id_document,
            ${JSON.stringify(ausweise.map((zeile) => ({ type: 'PERSONALAUSWEIS', ...zeile })))}::jsonb) z),
          ARRAY(SELECT z FROM jsonb_populate_recordset(NULL::gwg_beneficial_owner,
            ${JSON.stringify(vorher.owners)}::jsonb) z),
          ARRAY(SELECT z FROM jsonb_populate_recordset(NULL::gwg_representative,
            ${JSON.stringify(vorher.representatives)}::jsonb) z),
          ${JSON.stringify(eingereicht)}::jsonb, ${mandant}::text)
       ORDER BY id`;
    return Object.fromEntries(
      eingereicht.map(({ localId }) => [
        localId,
        zeilen.filter(({ person }) => person === localId).map(({ id }) => id),
      ]),
    );
  }

  const ANNA = { id: O1, full_name: 'Anna Muster' };
  const VERTRETUNG = { id: R1, full_name: 'Anna Muster' };
  const DOPPELROLLE = {
    owners: [ANNA],
    representatives: [{ ...VERTRETUNG, linked_beneficial_owner_id: O1 }],
  };
  const person = (fullName: string, ...localIds: string[]) => ({ localIds, fullName });

  it('findet den Ausweis einer Doppelrolle unter beiden Kennungen', async () => {
    for (const zu of [{ beneficial_owner_subject_id: O1 }, { representative_subject_id: R1 }]) {
      expect(
        await zuordnung([{ id: A, ...zu }], DOPPELROLLE, [person('anna  muster', O1, 'neu')]),
      ).toEqual({ [O1]: [A] });
    }
  });

  it('behält ihn bei der Person, wenn sie nur noch eine der Rollen hat', async () => {
    expect(
      await zuordnung([{ id: A, representative_subject_id: R1 }], DOPPELROLLE, [
        person('Anna Muster', O1),
        person('Max Muster', R1),
      ]),
    ).toEqual({ [O1]: [A], [R1]: [] });
    expect(
      await zuordnung([{ id: B, beneficial_owner_subject_id: O1 }], DOPPELROLLE, [
        person('Max Muster', 'neu'),
        person('Anna Muster', R1),
      ]),
    ).toEqual({ neu: [], [R1]: [B] });
  });

  it('lässt ihn bei seiner Kennung, wenn beide Einträge getrennt weiterbestehen', async () => {
    expect(
      await zuordnung(
        [
          { id: A, representative_subject_id: R1 },
          { id: B, beneficial_owner_subject_id: O1 },
        ],
        DOPPELROLLE,
        [person('Anna Muster', O1), person('Anna Muster', R1)],
      ),
    ).toEqual({ [O1]: [B], [R1]: [A] });
  });

  it('fasst zwei bisher getrennte Einträge zusammen, die jetzt eine Person sind', async () => {
    expect(
      await zuordnung(
        [
          { id: A, beneficial_owner_subject_id: O1 },
          { id: B, representative_subject_id: R1 },
        ],
        { owners: [ANNA], representatives: [VERTRETUNG] },
        [person('Anna Muster', O1, R1)],
      ),
    ).toEqual({ [O1]: [A, B] });
  });

  it('übergeht andere Personen, andere Nachweise und nicht zugeordnete Ausweise', async () => {
    const vorher = { owners: [ANNA], representatives: [] };
    const ausweise = [
      { id: A, beneficial_owner_subject_id: O1 },
      { id: B, beneficial_owner_subject_id: O1, type: 'SONSTIGES' },
      { id: C },
    ];
    expect(await zuordnung(ausweise, vorher, [person('Erika Beispiel', O1)])).toEqual({ [O1]: [] });
    expect(await zuordnung(ausweise, vorher, [person('Anna Muster', O1)])).toEqual({ [O1]: [A] });
  });

  it('nennt auch abgelöste Ausweise und den des natürlichen Mandanten', async () => {
    const ausweise = [
      { id: A, beneficial_owner_subject_id: O1, superseded_at: '2026-01-01T00:00:00Z' },
      { id: B, natural_client_subject_id: randomUUID() },
    ];
    const vorher = { owners: [ANNA], representatives: [] };
    const personen = [person('Max Muster', 'neu'), person('Anna Muster', O1)];
    expect(await zuordnung(ausweise, vorher, personen, O1)).toEqual({ neu: [], [O1]: [A, B] });
    expect(await zuordnung(ausweise, vorher, personen)).toEqual({ neu: [], [O1]: [A] });
  });
});

describe('Seiten eines gespeicherten Ausweises', () => {
  const seiten = async (zeilen: Zeile[]) => {
    const [zeile] = await owner.$queryRaw<Array<{ front: string | null; back: string | null }>>`
      SELECT front_id AS front, back_id AS back
        FROM app.gwg_identity_sides(ARRAY(
          SELECT z FROM jsonb_populate_recordset(NULL::gwg_id_document,
            ${JSON.stringify(zeilen)}::jsonb) z))`;
    return [zeile!.front, zeile!.back];
  };
  const fassung: Upload = { documentId: randomUUID(), versionId: randomUUID(), key: '' };

  it('zeigt ein PDF mit beiden Seiten auf beiden Seiten', async () => {
    const viewports = [ansicht(fassung, 'front'), ansicht(fassung, 'back', { page: 2 })];
    expect(await seiten([{ id: A }, { id: B, viewports }])).toEqual([B, B]);
  });

  it('ordnet nach Ansicht, dann nach Vermerk, zuletzt nach der Kennung', async () => {
    expect(
      await seiten([
        { id: A, viewports: [ansicht(fassung, 'back')] },
        { id: B, notes: 'x' },
      ]),
    ).toEqual([B, A]);
    expect(
      await seiten([
        { id: A, notes: 'RÜCKSEITE (Scan)' },
        { id: B, notes: 'Vorderseite' },
      ]),
    ).toEqual([B, A]);
    expect(await seiten([{ id: B }, { id: A }])).toEqual([A, B]);
    expect(await seiten([{ id: A }])).toEqual([A, null]);
  });
});

describe('Bisheriger oder neuer Satz', () => {
  /** Prüfentwurf eines Rechtsträgers mit einer Person, deren Ausweis die Kanzlei schon hat. */
  async function mitBestand(dateien: number, felder: (dateien: Upload[]) => Zeile[] = () => []) {
    const mandant = await neuerMandant(await neueKanzlei());
    const frueher = await neueEinladung(mandant);
    const uploads: Upload[] = [];
    for (let i = 0; i < dateien; i += 1) uploads.push(await hochladen(frueher));
    const checkId = await neuePruefung(mandant);
    const person = await owner.gwgBeneficialOwner.create({
      data: { gwgCheckId: checkId, fullName: 'Max Muster' },
    });
    const satz = randomUUID();
    await owner.gwgIdDocument.createMany({
      data: uploads.map((upload, index) => ({
        gwgCheckId: checkId,
        type: 'PERSONALAUSWEIS' as const,
        ownerName: 'Max Muster',
        documentSetId: satz,
        documentId: upload.documentId,
        beneficialOwnerSubjectId: person.id,
        ...felder(uploads)[index],
      })),
    });
    const einladung = await neueEinladung(mandant, checkId);
    /** Reicht die Person mit diesem Ausweis ein und liefert ihre aktuellen Nachweise. */
    const nachEinreichung = async (vorn: Upload, hinten: Upload, angaben: Zeile = {}) => {
      const submission = await einreichung(einladung, {
        owners: [berechtigt(ausweis(vorn, hinten, angaben), { localId: person.id })],
      });
      submission.representatives[0]!['linkedOwnerLocalId'] = person.id;
      expect(await einreichen(einladung, submission)).toMatchObject({ result: 'SUBMITTED' });
      return owner.gwgIdDocument.findMany({
        where: { gwgCheckId: checkId, type: 'PERSONALAUSWEIS', supersededAt: null },
      });
    };
    return { einladung, uploads, satz, checkId, nachEinreichung };
  }

  it('führt ihn mit allen Dateien und mit einer ergänzten Rückseite weiter', async () => {
    const beide = await mitBestand(2);
    const [vorn, hinten] = beide.uploads as [Upload, Upload];
    const unveraendert = await beide.nachEinreichung(vorn, hinten);
    expect(unveraendert.map(({ documentSetId }) => documentSetId)).toEqual([
      beide.satz,
      beide.satz,
    ]);

    const eine = await mitBestand(1);
    const ergaenzt = await eine.nachEinreichung(eine.uploads[0]!, await hochladen(eine.einladung));
    expect(ergaenzt.map(({ documentSetId }) => documentSetId)).toEqual([eine.satz, eine.satz]);
    // Alle Zeilen tragen dieselben, unbestätigten Angaben.
    for (const zeile of [...unveraendert, ...ergaenzt]) {
      expect(zeile).toMatchObject({
        number: 'L01X00T47',
        issuedBy: 'Stadt Berlin',
        verifiedAt: null,
        identityAssignmentConfirmedAt: null,
      });
    }
  });

  it('legt einen neuen an, wenn eine Seite ersetzt wird, und löst die alte Datei ab', async () => {
    const { einladung, uploads, satz, checkId, nachEinreichung } = await mitBestand(2);
    const aktuelle = await nachEinreichung(uploads[0]!, await hochladen(einladung));
    expect(aktuelle).toHaveLength(2);
    expect(new Set(aktuelle.map(({ documentSetId }) => documentSetId)).size).toBe(1);
    expect(aktuelle[0]!.documentSetId).not.toBe(satz);
    expect(
      await owner.gwgIdDocument.findMany({
        where: { gwgCheckId: checkId, supersededAt: { not: null } },
      }),
    ).toMatchObject([
      {
        documentId: uploads[1]!.documentId,
        documentSetId: satz,
        supersededByDocumentSetId: aktuelle[0]!.documentSetId,
      },
    ]);
  });

  it('legt einen neuen an, wenn die Datei der anderen Seite vernichtet ist', async () => {
    const { einladung, uploads, satz, nachEinreichung } = await mitBestand(2, () => [
      {},
      { documentId: null },
    ]);
    const aktuelle = await nachEinreichung(uploads[0]!, await hochladen(einladung));
    expect(aktuelle.map(({ documentSetId }) => documentSetId)).not.toContain(satz);
  });

  it('nimmt Seiten aus zwei Sätzen und einen Wechsel der Ausweisart nicht an', async () => {
    const zweiSaetze = await mitBestand(2, () => [{}, { documentSetId: randomUUID() }]);
    const art = await mitBestand(2);
    for (const [fall, angaben] of [
      [zweiSaetze, {}],
      [art, { type: 'REISEPASS' }],
    ] as const) {
      const [vorn, hinten] = fall.uploads as [Upload, Upload];
      const submission = await einreichung(fall.einladung, {
        owners: [berechtigt(ausweis(vorn, hinten, angaben))],
      });
      expect(await einreichen(fall.einladung, submission)).toEqual({
        result: 'CONFLICT',
        code: 'IDENTITY',
      });
    }
  });

  // Die Datenbank prüft die Einheit eines Satzes sonst erst beim Commit und nur in der Kanzlei des
  // Kontexts; dort kann der Aufrufer eine andere nennen.
  it('prüft die Einheit eines Satzes noch in der Kanzlei der Einladung', async () => {
    const { einladung, uploads, checkId } = await mitBestand(2, () => [
      {},
      { supersededAt: new Date(), supersededByDocumentSetId: randomUUID() },
    ]);
    const submission = await einreichung(einladung, {
      owners: [berechtigt(ausweis(uploads[0]!, await hochladen(einladung)))],
    });
    const fremd = await neueKanzlei();
    await dbAbgewiesen(
      alsGast(einladung.tokenHash, async (tx) => {
        await tx.$queryRaw`SELECT set_config('app.current_tenant_id', ${fremd.tenantId}, true)`;
        return einreichenTx(tx, submission);
      }),
      { sqlState: '23514', meldung: /Dokumentset muss Check, Typ, Person/ },
    );
    expect(await owner.gwgIdDocument.count({ where: { gwgCheckId: checkId } })).toBe(2);
  });
});
