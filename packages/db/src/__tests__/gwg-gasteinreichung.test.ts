// Fachkatalog: GWG-SELF-ONBOARDING-001, GWG-ACTIVATION-GATE-001, ACCESS-TENANT-RLS-001
// Fachkatalog: GWG-IDENTIFICATION-EVIDENCE-001, DSGVO-CONSENT-SNAPSHOT-001
// Fachkatalog: ACCESS-NOTIFICATION-RECIPIENT-001
// =============================================================================
// Einreichung der GwG-Selbstauskunft als taxtronik_portal: ganz oder gar nicht, genau einmal, nur
// mit Dateien dieser Einladung, und ohne etwas zu bestätigen. Was ein Mandant im Formular sieht
// und wie es die Angaben der Kanzlei fortführt, prüft einladung-db.test.ts der Webanwendung.
// =============================================================================
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { anwendungAbgewiesen, dbAbgewiesen } from '../testing/db-fehler';
import { sitzung, wartetAufSperre } from '../testing/sperren';
import {
  alsGast,
  ansicht,
  ausweis,
  berechtigt,
  bestand,
  eingeladen,
  einreichen,
  einreichenTx,
  einreichung,
  gast,
  gemeinsam,
  hochladen,
  neueEinladung,
  neueKanzlei,
  neuePruefung,
  neuerMandant,
  owner,
  setzeToken,
  trennen,
  vertretung,
  ungeprueft,
  type Einladung,
  type Einreichung,
  type Upload,
} from './gwg-gast-testdaten';

afterAll(trennen);

const EINGEREICHT = {
  result: 'SUBMITTED',
  inviteId: expect.any(String),
  notificationError: null,
};
const einladungVon = (einladung: Pick<Einladung, 'id'>) =>
  owner.gwgOnboardingInvite.findUniqueOrThrow({ where: { id: einladung.id } });
const pruefungVon = async (einladung: Einladung) =>
  owner.gwgCheck.findUniqueOrThrow({
    where: { id: (await einladungVon(einladung)).gwgCheckId! },
    include: {
      beneficialOwners: true,
      representatives: true,
      idDocuments: { orderBy: { id: 'asc' } },
    },
  });
const hinweise = (tenantId: string) =>
  owner.notification.findMany({ where: { tenantId }, orderBy: { staffId: 'asc' } });

/** Der Fall soll scheitern und nichts hinterlassen; danach geht dieselbe Einladung durch. */
async function zurueckgenommen(
  einladung: Einladung,
  submission: Record<string, unknown>,
  code: string,
  consent?: Record<string, unknown>,
) {
  const vorher = await bestand(einladung);
  expect(await einreichen(einladung, submission, consent)).toEqual({ result: 'CONFLICT', code });
  expect(await bestand(einladung)).toEqual(vorher);
}

describe('Einreichung', () => {
  it('geht mit der Anmeldung taxtronik_app ebenso', async () => {
    const einladung = await eingeladen();
    const angaben = await einreichung(einladung);
    const formular = await alsGast(einladung.tokenHash, gast.gwg_guest_open, gemeinsam);
    expect(formular).toMatchObject({ inviteId: einladung.id });
    expect(
      await alsGast(einladung.tokenHash, (tx) => einreichenTx(tx, angaben), gemeinsam),
    ).toEqual(EINGEREICHT);
  });

  it('schreibt Angaben, Nachweise, Protokoll, Hinweis und Einwilligung in einem Schritt', async () => {
    const einladung = await eingeladen();
    await alsGast(einladung.tokenHash, (tx) => gast.gwg_guest_draft_save(tx, 0, { version: 1 }));
    const angaben = await einreichung(einladung, { draftRevision: 1 });
    expect(await einreichen(einladung, angaben)).toEqual({
      ...EINGEREICHT,
      inviteId: einladung.id,
    });

    expect(await einladungVon(einladung)).toMatchObject({
      status: 'SUBMITTED',
      submittedAt: expect.any(Date),
      submittedIp: '192.0.2.1',
      submittedUa: 'Testbrowser',
      gwgCheckId: expect.any(String),
    });
    expect(await owner.gwgOnboardingDraft.count({ where: { inviteId: einladung.id } })).toBe(0);
    const pruefung = await pruefungVon(einladung);
    expect(pruefung).toMatchObject({
      clientId: einladung.clientId,
      status: 'DRAFT',
      changeScope: 'INITIAL',
      noRegisterEntry: true,
      representativeNames: ['Max Muster'],
      beneficialOwners: [{ fullName: 'Max Muster', isPep: false, birthPlace: 'Berlin' }],
      representatives: [
        { fullName: 'Max Muster', linkedBeneficialOwnerId: pruefung.beneficialOwners[0]!.id },
      ],
    });
    // Beide Ausweisseiten bilden einen Satz und gehören zur Vertretung der Doppelrolle.
    const seiten = pruefung.idDocuments.filter(({ type }) => type === 'PERSONALAUSWEIS');
    expect(seiten.map(({ notes }) => notes).sort()).toEqual([
      'Rückseite (durch Mandant hochgeladen)',
      'Vorderseite (durch Mandant hochgeladen)',
    ]);
    expect(new Set(seiten.map(({ documentSetId }) => documentSetId)).size).toBe(1);
    for (const seite of seiten) {
      expect(seite).toMatchObject({
        representativeSubjectId: pruefung.representatives[0]!.id,
        beneficialOwnerSubjectId: null,
        number: 'L01X00T47',
      });
    }

    const protokoll = await owner.auditLog.findMany({
      where: { tenantId: einladung.tenantId },
      orderBy: { id: 'asc' },
    });
    expect(protokoll.map(({ action }) => action)).toEqual([
      'gwg.onboarding.upload.id',
      'gwg.onboarding.upload.id',
      'gwg.onboarding.upload.extra',
      'gwg.onboarding.submit',
      'client.update.gwg_relevant',
      'privacy.consent.grant',
    ]);
    protokoll.slice(1).forEach((eintrag, index) => {
      expect(Buffer.from(eintrag.prevHash!).equals(protokoll[index]!.thisHash)).toBe(true);
    });
    expect(protokoll[3]).toMatchObject({
      actorId: null,
      ip: '192.0.2.1',
      userAgent: 'Testbrowser',
    });
    expect(await hinweise(einladung.tenantId)).toMatchObject([
      {
        staffId: einladung.staffId,
        kind: 'GWG_ONBOARDING_SUBMITTED',
        href: `/staff/clients/${einladung.clientId}/gwg`,
        resourceId: einladung.id,
        readAt: null,
      },
    ]);
    expect(
      await owner.clientConsent.findMany({ where: { clientId: einladung.clientId } }),
    ).toMatchObject([
      {
        source: 'PORTAL',
        noticeVersion: 1,
        noticeSnapshot: 'Hinweis der Musterkanzlei',
        signedByName: 'Anna Muster',
      },
    ]);
  });

  it('bestätigt und aktiviert nichts, auch nicht über zusätzliche Angaben', async () => {
    const mandant = await neuerMandant(await neueKanzlei());
    const checkId = await neuePruefung(mandant, {
      riskLevel: 'LOW',
      riskScore: 3,
      riskAnswers: { frage: 1 },
    });
    const einladung = await neueEinladung(mandant, checkId);
    const freigabe = {
      id: randomUUID(),
      status: 'VERIFIED',
      verifiedAt: '2026-01-01',
      verified_at: '2026-01-01',
      verifiedBy: mandant.staffId,
      identityAssignmentConfirmedAt: '2026-01-01',
      identityAssignmentConfirmedBy: mandant.staffId,
      riskLevel: 'LOW',
      allowActive: true,
      allow_active: true,
      personAnchorId: randomUUID(),
      notes: 'von der Kanzlei bestätigt',
      gwgCheckId: checkId,
    };
    const angaben = await einreichung(einladung);
    const mitFreigabe = {
      ...angaben,
      ...freigabe,
      master: { ...(angaben['master'] as object), ...freigabe },
      owners: angaben.owners.map((person) => ({
        ...person,
        ...freigabe,
        identity: { ...(person['identity'] as object), ...freigabe },
      })),
      representatives: angaben.representatives.map((person) => ({
        ...person,
        ...freigabe,
        ownerId: randomUUID(),
      })),
      extraDocuments: angaben.extraDocuments.map((datei) => ({ ...datei, ...freigabe })),
    };
    expect(await einreichen(einladung, mitFreigabe)).toEqual(EINGEREICHT);

    const pruefung = await pruefungVon(einladung);
    expect(pruefung).toMatchObject({
      id: checkId,
      status: 'DRAFT',
      verifiedAt: null,
      verifiedBy: null,
      reviewSubmittedAt: null,
      riskLevel: null,
      riskScore: null,
      riskAnswers: null,
      riskBreakdown: null,
      notes: null,
    });
    expect(pruefung.idDocuments).toHaveLength(3);
    for (const nachweis of pruefung.idDocuments) {
      expect(nachweis).toMatchObject({
        verifiedAt: null,
        identityAssignmentConfirmedAt: null,
        identityAssignmentConfirmedBy: null,
      });
    }
    for (const person of [...pruefung.beneficialOwners, ...pruefung.representatives]) {
      expect(person.personAnchorId).not.toBe(freigabe.personAnchorId);
      expect(person.id).not.toBe(freigabe.id);
    }
    expect(pruefung.beneficialOwners[0]!.notes).toBeNull();
    expect(await owner.client.findUniqueOrThrow({ where: { id: mandant.clientId } })).toMatchObject(
      { allowActive: false, internalNotes: null },
    );
  });

  it('nennt Personen anderer Prüfungen nicht bei ihrer Kennung', async () => {
    const fremd = await eingeladen(true);
    const person = await owner.gwgBeneficialOwner.create({
      data: { gwgCheckId: fremd.checkId!, fullName: 'Max Muster', notes: 'Vermerk' },
    });
    const vorher = await bestand(fremd);
    const einladung = await eingeladen(true);
    const angaben = await einreichung(einladung);
    angaben.owners[0]!['localId'] = person.id;
    angaben.representatives[0]!['linkedOwnerLocalId'] = person.id;
    expect(await einreichen(einladung, angaben)).toEqual(EINGEREICHT);
    const [neu] = (await pruefungVon(einladung)).beneficialOwners;
    expect(neu).toMatchObject({ fullName: 'Max Muster', notes: null });
    expect(neu!.id).not.toBe(person.id);
    expect(await bestand(fremd)).toEqual(vorher);
  });

  it('nimmt eine natürliche Person ohne Vertretung und Registerangabe an', async () => {
    const mandant = await neuerMandant(await neueKanzlei(), {
      kind: 'NATPERS',
      name: 'Max Muster',
    });
    const einladung = await neueEinladung(mandant);
    const angaben = await einreichung(einladung, {
      representatives: [],
      extraDocuments: [],
      noRegisterEntry: null,
    });
    await zurueckgenommen(einladung, { ...angaben, noRegisterEntry: true }, 'REFERENCES');
    await zurueckgenommen(einladung, { ...angaben, representatives: [vertretung()] }, 'REFERENCES');
    expect(await einreichen(einladung, angaben)).toEqual(EINGEREICHT);
  });
});

describe('Bezüge der Einreichung', () => {
  let einladung: Einladung;
  let gueltig: Einreichung;
  let weitere: Upload;
  let offen: Upload;
  let fremd: Upload;
  beforeAll(async () => {
    einladung = await eingeladen();
    gueltig = await einreichung(einladung);
    weitere = await hochladen(einladung);
    offen = await ungeprueft(einladung);
    fremd = await hochladen(await neueEinladung(await neuerMandant(einladung)));
  });

  const mitAusweis = (aendern: (seiten: Record<'front' | 'back', Upload>) => object) => {
    const identity = gueltig.owners[0]!['identity'] as Record<string, unknown>;
    return {
      ...gueltig,
      owners: [
        {
          ...gueltig.owners[0],
          identity: { ...identity, ...aendern({ front: weitere, back: weitere }) },
        },
      ],
    };
  };
  const vorn = (upload: Upload, felder = {}) => ({
    front: { documentId: upload.documentId, view: ansicht(upload, 'front', felder) },
  });
  const zusatz = (...dateien: Array<{ documentId: unknown; type: string }>) => ({
    ...gueltig,
    extraDocuments: dateien,
  });
  const vertragsdatei = () => gueltig.extraDocuments[0] as { documentId: string; type: string };
  const eigenerAusweis = () => gueltig.owners[0]!['identity'] as Record<string, never>;

  it.each<[string, () => Record<string, unknown>]>([
    ['Ausweisdatei eines anderen Mandanten', () => mitAusweis(() => vorn(fremd))],
    ['Zusatznachweis eines anderen Mandanten', () => zusatz({ ...vertragsdatei(), ...fremd })],
    [
      'unbekanntes Dokument',
      () => mitAusweis(() => vorn({ ...weitere, documentId: randomUUID() })),
    ],
    ['Upload ohne Ergebnis der Virenprüfung', () => mitAusweis(() => vorn(offen))],
    [
      'eine Datei als Ausweis und Zusatznachweis',
      () =>
        zusatz(
          vertragsdatei(),
          { ...weitere, type: 'SONSTIGES' },
          { ...weitere, type: 'VOLLMACHT' },
        ),
    ],
    [
      'eine Datei für zwei Personen',
      () => ({
        ...gueltig,
        representatives: [vertretung({ linkedOwnerLocalId: null, identity: eigenerAusweis() })],
      }),
    ],
    ['kein Berechtigter', () => ({ ...gueltig, owners: [], representatives: [] })],
    ['keine Vertretung', () => ({ ...gueltig, representatives: [] })],
    [
      'Vertretung ohne Ausweis',
      () => ({ ...gueltig, representatives: [vertretung({ linkedOwnerLocalId: null })] }),
    ],
    [
      'Rolle zu unbekannter Person',
      () => ({ ...gueltig, representatives: [vertretung({ linkedOwnerLocalId: 'x' })] }),
    ],
    [
      'zwei Rollen zur selben Person',
      () => ({ ...gueltig, representatives: [vertretung(), vertretung({ localId: 'neu-3' })] }),
    ],
    ['doppelte Kennung', () => ({ ...gueltig, owners: [gueltig.owners[0], gueltig.owners[0]] })],
    [
      'Person ohne Kennung',
      () => ({ ...gueltig, owners: [{ ...gueltig.owners[0], localId: null }] }),
    ],
    ['kein Registernachweis', () => zusatz({ ...vertragsdatei(), type: 'SONSTIGES' })],
    ['keine Angabe zum Register', () => ({ ...gueltig, noRegisterEntry: null })],
    [
      'Ausweis als Zusatznachweis',
      () => zusatz(vertragsdatei(), { ...weitere, type: 'REISEPASS' }),
    ],
    ['andere Ausweisart', () => mitAusweis(() => ({ type: 'SONSTIGES' }))],
    ['fehlende Ansicht', () => mitAusweis(() => ({ front: { documentId: weitere.documentId } }))],
    ['Ansicht der falschen Seite', () => mitAusweis(() => vorn(weitere, { side: 'back' }))],
    ['Ansicht über den Rand', () => mitAusweis(() => vorn(weitere, { x: 0.5 }))],
    [
      'beide Seiten derselbe Ausschnitt',
      () =>
        mitAusweis(() => ({
          ...vorn(weitere),
          back: {
            documentId: weitere.documentId,
            view: ansicht(weitere, 'back', { rotation: 90 }),
          },
        })),
    ],
    ['Kennung im falschen Format', () => zusatz({ ...vertragsdatei(), documentId: 'keine' })],
  ])('%s: nichts wird übernommen', async (_name, angaben) => {
    await zurueckgenommen(einladung, angaben(), 'REFERENCES');
  });

  it('nimmt danach die unveränderten Angaben an', async () => {
    expect(await einreichen(einladung, gueltig)).toEqual(EINGEREICHT);
  });

  it('nimmt eine Datei des Prüfentwurfs an, aber keine abgelöste', async () => {
    const mandant = await neuerMandant(await neueKanzlei());
    const frueher = await neueEinladung(mandant);
    const [aktuell, abgeloest] = [await hochladen(frueher), await hochladen(frueher)];
    const checkId = await neuePruefung(mandant);
    const nachweis = {
      gwgCheckId: checkId,
      ownerName: 'Beispiel GmbH',
      type: 'GESELLSCHAFTSVERTRAG' as const,
    };
    await owner.gwgIdDocument.create({ data: { ...nachweis, documentId: aktuell.documentId } });
    await owner.gwgIdDocument.create({
      data: {
        ...nachweis,
        documentId: abgeloest.documentId,
        supersededAt: new Date(),
        supersededByDocumentSetId: randomUUID(),
      },
    });
    const neu = await neueEinladung(mandant, checkId);
    const mitDatei = async (upload: Upload) =>
      einreichung(neu, { extraDocuments: [{ ...upload, type: 'GESELLSCHAFTSVERTRAG' }] });
    await zurueckgenommen(neu, await mitDatei(abgeloest), 'REFERENCES');
    expect(await einreichen(neu, await mitDatei(aktuell))).toEqual(EINGEREICHT);
  });
});

describe('Ausweisansichten', () => {
  const PDF = { mimeType: 'application/pdf', fileName: 'ausweis.pdf' };
  /** Einreichung mit einem PDF, das Vorder- und Rückseite enthält. */
  async function mitPdf(pages: number | null, rueckseite: number, pageCounts: object = {}) {
    const einladung = await eingeladen();
    const sha256 = new Uint8Array(32).fill(5);
    const pdf = await hochladen(einladung, { ...PDF, pages, sha256 });
    const identity = {
      ...ausweis(pdf, pdf),
      back: { documentId: pdf.documentId, view: ansicht(pdf, 'back', { page: rueckseite }) },
    };
    const angaben = await einreichung(einladung, { owners: [berechtigt(identity)] });
    return {
      einladung,
      pdf,
      angaben: {
        ...angaben,
        pageCounts: Object.fromEntries(
          Object.entries(pageCounts).map(([summe, seiten]) => [
            pdf.versionId,
            { sha256: summe, pages: seiten },
          ]),
        ),
      },
    };
  }

  it('speichert ein PDF mit beiden Seiten als einen Nachweis mit zwei Ansichten', async () => {
    const { einladung, pdf, angaben } = await mitPdf(2, 2);
    expect(await einreichen(einladung, angaben)).toEqual(EINGEREICHT);
    const seiten = (await pruefungVon(einladung)).idDocuments.filter(
      ({ documentId }) => documentId === pdf.documentId,
    );
    expect(seiten).toMatchObject([
      {
        viewports: [ansicht(pdf, 'front'), ansicht(pdf, 'back', { page: 2 })],
        notes: 'Vorderseite (durch Mandant hochgeladen)',
        verifiedAt: null,
      },
    ]);
  });

  it.each<[string, number | null, number, object, string]>([
    ['Seite hinter dem Ende', 1, 2, {}, 'IDENTITY'],
    ['unbekannte Seitenzahl', null, 2, {}, 'PAGE_COUNT'],
    ['Seitenzahl einer anderen Datei', null, 2, { ['06'.repeat(32)]: 9 }, 'PAGE_COUNT'],
    ['zu kleine gezählte Seitenzahl', null, 3, { ['05'.repeat(32)]: 2 }, 'IDENTITY'],
  ])('P-13: %s nimmt alles zurück', async (_name, seiten, rueckseite, gezaehlt, code) => {
    const { einladung, angaben } = await mitPdf(seiten, rueckseite, gezaehlt);
    await zurueckgenommen(einladung, angaben, code);
  });

  it('P-13: nimmt die Zählung des Portalprozesses zu genau dieser Datei an', async () => {
    const { einladung, angaben } = await mitPdf(null, 2, { ['05'.repeat(32)]: 2 });
    expect(await einreichen(einladung, angaben)).toEqual(EINGEREICHT);
  });

  it.each<[string, (vorn: Upload, andere: Upload) => object]>([
    ['Ansicht einer anderen Fassung', (_v, andere) => ({ versionId: andere.versionId })],
    ['zweite Seite eines Bildes', () => ({ page: 2 })],
  ])('%s nimmt alles zurück', async (_name, felder) => {
    const einladung = await eingeladen();
    const [vorn, hinten] = [await hochladen(einladung), await hochladen(einladung)];
    const angaben = await einreichung(einladung, {
      owners: [
        berechtigt({
          ...ausweis(vorn, hinten),
          front: {
            documentId: vorn.documentId,
            view: ansicht(vorn, 'front', felder(vorn, hinten) as Record<string, unknown>),
          },
        }),
      ],
    });
    await zurueckgenommen(einladung, angaben, 'IDENTITY');
  });

  it('nimmt als Ausweis weder andere Dateiarten noch eine seither ersetzte Datei an', async () => {
    const einladung = await eingeladen();
    const [vorn, hinten] = [
      await hochladen(einladung, { mimeType: 'image/tiff' }),
      await hochladen(einladung),
    ];
    const angaben = await einreichung(einladung, { owners: [berechtigt(ausweis(vorn, hinten))] });
    await zurueckgenommen(einladung, angaben, 'IDENTITY');
    const gut = await hochladen(einladung);
    const ersetzt = { ...angaben, owners: [berechtigt(ausweis(gut, hinten))] };
    await owner.documentVersion.create({
      data: {
        documentId: gut.documentId,
        versionNo: 2,
        storageBucket: 'gwg',
        storageKey: `tenants/${einladung.tenantId}/gwg/${randomUUID()}.bin`,
        sha256: Buffer.alloc(32, 1),
        sizeBytes: 8n,
        createdById: einladung.staffId,
      },
    });
    await zurueckgenommen(einladung, ersetzt, 'IDENTITY');
  });
});

describe('Genau einmal', () => {
  it('lässt von zwei gleichzeitigen Einreichungen nur die erste gelten', async () => {
    const einladung = await eingeladen();
    const angaben = await einreichung(einladung);
    let zweite: Promise<unknown> | undefined;
    const erste = await alsGast(einladung.tokenHash, async (tx) => {
      const ergebnis = await einreichenTx(tx, angaben);
      zweite = einreichen(einladung, angaben);
      await wartetAufSperre(owner, await sitzung(tx), zweite);
      return ergebnis;
    });
    expect(erste).toEqual(EINGEREICHT);
    expect(await zweite).toEqual({ result: 'INVALID' });
    expect(await einreichen(einladung, angaben)).toEqual({ result: 'INVALID' });
    expect(await owner.gwgCheck.count({ where: { clientId: einladung.clientId } })).toBe(1);
    expect(await owner.clientConsent.count({ where: { clientId: einladung.clientId } })).toBe(1);
    expect(await hinweise(einladung.tenantId)).toHaveLength(1);
  });

  it('gibt die Einladung nach einer zurückgenommenen Transaktion wieder frei', async () => {
    const einladung = await eingeladen();
    const angaben = await einreichung(einladung);
    let zweite: Promise<unknown> | undefined;
    await anwendungAbgewiesen(
      alsGast(einladung.tokenHash, async (tx) => {
        await einreichenTx(tx, angaben);
        zweite = einreichen(einladung, angaben);
        await wartetAufSperre(owner, await sitzung(tx), zweite);
        expect(await owner.gwgCheck.count({ where: { clientId: einladung.clientId } })).toBe(0);
        throw new Error('Portalprozess abgebrochen');
      }),
      { meldung: 'Portalprozess abgebrochen' },
    );
    expect(await zweite).toEqual(EINGEREICHT);
  });

  it('wartet auf einen gleichzeitigen Widerruf der Kanzlei und verliert gegen ihn', async () => {
    const einladung = await eingeladen();
    const angaben = await einreichung(einladung);
    let einreichend: Promise<unknown> | undefined;
    await owner.$transaction(async (tx) => {
      await tx.gwgOnboardingInvite.update({
        where: { id: einladung.id },
        data: { status: 'CANCELLED', tokenHash: '' },
      });
      einreichend = einreichen(einladung, angaben);
      await wartetAufSperre(owner, await sitzung(tx), einreichend);
    });
    expect(await einreichend).toEqual({ result: 'INVALID' });
    expect(await owner.gwgCheck.count({ where: { clientId: einladung.clientId } })).toBe(0);
  });

  it('weist den älteren Link ab und entwertet ihn mit der Einreichung des neueren', async () => {
    const alt = await eingeladen();
    const angabenAlt = await einreichung(alt);
    const neu = await neueEinladung(alt, null, { createdAt: new Date(Date.now() + 60_000) });
    const vorher = await bestand(alt);
    expect(await einreichen(alt, angabenAlt)).toEqual({ result: 'SUPERSEDED' });
    expect(await bestand(alt)).toEqual(vorher);

    expect(await einreichen(neu, await einreichung(neu))).toEqual(EINGEREICHT);
    expect(await einladungVon(alt)).toMatchObject({
      status: 'CANCELLED',
      tokenHash: '',
      cancelledByStaff: null,
    });
    expect(await einreichen(alt, angabenAlt)).toEqual({ result: 'INVALID' });
    const [eintrag] = await owner.auditLog.findMany({
      where: { tenantId: alt.tenantId, action: 'gwg.onboarding.submit' },
    });
    expect(eintrag!.after).toMatchObject({ supersededInviteCount: 1 });
  });

  it('entwertet einen Link mit veraltetem Stand und behält die Entwertung', async () => {
    const einladung = await eingeladen();
    const angaben = await einreichung(einladung);
    await owner.client.update({ where: { id: einladung.clientId }, data: { city: 'Hamburg' } });
    expect(await einreichen(einladung, angaben)).toEqual({ result: 'STALE' });
    expect(await einladungVon(einladung)).toMatchObject({ status: 'CANCELLED', tokenHash: '' });
    expect(await owner.gwgCheck.count({ where: { clientId: einladung.clientId } })).toBe(0);
  });

  it('reicht nach einem Wechsel des Tokens nur zur neuen Einladung ein', async () => {
    const [a, b] = [await eingeladen(), await eingeladen()];
    const [angabenA, angabenB] = [await einreichung(a), await einreichung(b)];
    const ergebnis = await alsGast(a.tokenHash, async (tx) => {
      await gast.gwg_guest_open(tx);
      await setzeToken(tx, b.tokenHash);
      return [await einreichenTx(tx, angabenA), await einreichenTx(tx, angabenB)];
    });
    expect(ergebnis).toEqual([
      { result: 'CONFLICT', code: 'REFERENCES' },
      { ...EINGEREICHT, inviteId: b.id },
    ]);
    expect(await owner.gwgCheck.count({ where: { clientId: a.clientId } })).toBe(0);
    expect((await einladungVon(a)).status).toBe('STARTED');
  });
});

describe('Zwischenstand, Einwilligung und Grenzen', () => {
  it('nimmt nur Angaben auf dem aktuellen Zwischenstand an', async () => {
    const einladung = await eingeladen();
    const angaben = await einreichung(einladung);
    await zurueckgenommen(einladung, { ...angaben, draftRevision: 1 }, 'DRAFT');
    await alsGast(einladung.tokenHash, (tx) => gast.gwg_guest_draft_save(tx, 0, { version: 1 }));
    await zurueckgenommen(einladung, angaben, 'DRAFT');
    await zurueckgenommen(einladung, { ...angaben, ignoredDraftRevision: 2 }, 'DRAFT');
    // Einen unlesbaren Stand hat niemand geladen; die Anwendung nennt seine Revision.
    expect(await einreichen(einladung, { ...angaben, ignoredDraftRevision: 1 })).toEqual(
      EINGEREICHT,
    );
  });

  it('bindet die Einwilligung an die gezeigte Fassung', async () => {
    const einladung = await eingeladen();
    const angaben = await einreichung(einladung);
    const alt = await alsGast(einladung.tokenHash, (tx) => gast.gwg_guest_privacy(tx));
    await owner.tenantSetting.create({
      data: {
        tenantId: einladung.tenantId,
        key: 'privacy.notice',
        value: { responsibleBody: 'Neue Musterkanzlei' },
      },
    });
    await zurueckgenommen(einladung, angaben, 'CONSENT_DISPLAY', {
      sourceRevision: alt!['revision'],
    });
    await zurueckgenommen(einladung, angaben, 'CONSENT_DISPLAY', { sourceRevision: null });
    for (const fehlt of [
      { signedByName: ' ' },
      { noticeSnapshot: '' },
      { displayRevision: 'x' },
      { selections: null },
      { grantedCount: null },
    ]) {
      await zurueckgenommen(einladung, angaben, 'REFERENCES', fehlt);
    }
    expect(await einreichen(einladung, angaben)).toEqual(EINGEREICHT);
  });

  it('nimmt mit einem Datenbankfehler alles zurück', async () => {
    const einladung = await eingeladen();
    const angaben = await einreichung(einladung);
    const vorher = await bestand(einladung);
    await dbAbgewiesen(
      einreichen(einladung, { ...angaben, owners: [{ ...angaben.owners[0], fullName: null }] }),
      { sqlState: '23502' },
    );
    await dbAbgewiesen(einreichen(einladung, { ...angaben, text: 'x'.repeat(2_100_000) }), {
      sqlState: '23514',
      meldung: /Einreichung ist zu groß/,
    });
    expect(await bestand(einladung)).toEqual(vorher);
  });
});

describe('Hinweis an die Kanzlei', () => {
  const mitarbeiter = async (tenantId: string, rolle: 'PARTNER' | 'EMPLOYEE') =>
    (
      await owner.staffUser.create({
        data: {
          tenantId,
          email: `${randomUUID()}@example.test`,
          fullName: 'Ada Probe',
          passwordHash: 'synthetic',
          roles: { create: { role: rolle } },
        },
      })
    ).id;

  it('geht an aktive Betreuende, sonst an die Leitung', async () => {
    const einladung = await eingeladen();
    const leitung = await mitarbeiter(einladung.tenantId, 'PARTNER');
    await mitarbeiter(einladung.tenantId, 'EMPLOYEE');
    const angaben = await einreichung(einladung);
    await owner.staffUser.update({
      where: { id: einladung.staffId },
      data: { active: false },
    });
    expect(await einreichen(einladung, angaben)).toEqual(EINGEREICHT);
    expect((await hinweise(einladung.tenantId)).map(({ staffId }) => staffId)).toEqual([leitung]);
  });

  it('geht ohne beide an alle Berechtigten und zeigt den Namen ohne Steuerzeichen', async () => {
    const einladung = await eingeladen();
    await owner.clientResponsibility.deleteMany({ where: { clientId: einladung.clientId } });
    const angaben = await einreichung(einladung);
    (angaben['master'] as Record<string, unknown>)['name'] = 'Beispiel\u202e <b> GmbH';
    expect(await einreichen(einladung, angaben)).toEqual(EINGEREICHT);
    expect(await hinweise(einladung.tenantId)).toMatchObject([
      {
        staffId: null,
        body: 'Beispiel ‹b> GmbH hat GwG-Angaben und Unterlagen übermittelt.',
      },
    ]);
  });
});
