// Fachkatalog: GWG-SELF-ONBOARDING-001, DOC-UPLOAD-JOURNAL-001, DOC-VERSION-IMMUTABILITY-001
// =============================================================================
// Dateien der GwG-Selbstauskunft in PostgreSQL: hochladen, verwerfen und Lesen einer Ausweisdatei,
// als taxtronik_portal mit dem Token der Einladung. Fremde Kennungen prüft auch
// gwg-gastzugang.test.ts, den Abschluss durch den Worker upload-abschluss-db.test.ts (Worker).
// =============================================================================
import { randomUUID } from 'node:crypto';
import { afterAll, describe, expect, it } from 'vitest';
import { buildAppClient } from '../app-client';
import type { Prisma } from '@prisma/client';
import { dbAbgewiesen } from '../testing/db-fehler';
import { sitzung, wartetAufSperre } from '../testing/sperren';
import type { TxClient } from '../tenant-context';
import {
  alsGast,
  eingeladen,
  fassungImSpeicher,
  gast,
  hochladen,
  neueEinladung,
  neueKanzlei,
  neuePruefung,
  neuerMandant,
  owner,
  setzeToken,
  trennen,
  ungeprueft,
  uploadAngaben,
  type Einladung,
  type Upload,
  type UploadAngaben,
} from './gwg-gast-testdaten';

const app = buildAppClient();
afterAll(() => Promise.all([trennen(), app.$disconnect()]));

const dokument = (upload: Pick<Upload, 'documentId'>) =>
  owner.document.findUnique({
    where: { id: upload.documentId },
    include: { versions: true, folder: { include: { parent: true } } },
  });
const vorhanden = async (upload: Upload) => (await dokument(upload)) !== null;
const einladungVon = (einladung: Pick<Einladung, 'id'>) =>
  owner.gwgOnboardingInvite.findUniqueOrThrow({ where: { id: einladung.id } });
const eintraege = (einladung: Pick<Einladung, 'tenantId'>) =>
  owner.auditLog.findMany({
    where: { tenantId: einladung.tenantId },
    orderBy: { id: 'asc' },
    select: { action: true, resourceId: true, before: true, after: true },
  });
const schliessen = (einladung: Einladung) =>
  owner.gwgOnboardingInvite.update({
    where: { id: einladung.id },
    data: { status: 'SUBMITTED', submittedAt: new Date() },
  });

/** Ordnet die Datei im Prüfentwurf zu, wie es die Kanzlei tut. */
const zuordnen = (
  checkId: string,
  upload: Upload,
  felder: Partial<Prisma.GwgIdDocumentUncheckedCreateInput> = {},
) =>
  owner.gwgIdDocument.create({
    data: {
      gwgCheckId: checkId,
      type: 'SONSTIGES',
      ownerName: 'Beispiel GmbH',
      documentId: upload.documentId,
      ...felder,
    },
  });

describe('Hochladen', () => {
  it('trägt den Upload ungeprüft ein und legt alles Übrige selbst fest', async () => {
    const einladung = await eingeladen();
    const angaben = uploadAngaben(einladung, {
      personName: 'Max Muster',
      pages: 2,
      reportedMimeType: 'application/octet-stream',
    });
    const upload = await alsGast(einladung.tokenHash, (tx) => gast.gwg_guest_upload(tx, angaben));
    expect(await dokument(upload!)).toMatchObject({
      tenantId: einladung.tenantId,
      clientId: einladung.clientId,
      gwgOnboardingInviteId: einladung.id,
      classification: 'GWG_EVIDENCE',
      title: 'ausweis.png',
      retentionUntil: null,
      sharedWithClientAt: null,
      folder: { name: 'Max Muster', parent: { name: 'GwG', parentId: null } },
      versions: [
        {
          id: upload!.versionId,
          versionNo: 1,
          storageBucket: 'gwg',
          storageKey: angaben.key,
          storageVersionId: null,
          immutable: false,
          scanStatus: 'PENDING',
          scanCompletedAt: null,
          pdfPageCount: 2,
          createdById: einladung.staffId,
        },
      ],
    });
    expect(await einladungVon(einladung)).toMatchObject({
      status: 'STARTED',
      uploadedDocumentIds: [upload!.documentId],
    });
    const zusatz = await ungeprueft(einladung, { fileName: 'vertrag.png', kind: 'EXTRA' });
    expect(await eintraege(einladung)).toEqual([
      {
        action: 'gwg.onboarding.upload.id',
        resourceId: upload!.documentId,
        before: null,
        after: {
          fileName: 'ausweis.png',
          mimeType: 'application/octet-stream',
          inviteId: einladung.id,
          kind: 'ID_DOCUMENT',
        },
      },
      expect.objectContaining({
        action: 'gwg.onboarding.upload.extra',
        resourceId: zusatz.documentId,
      }),
    ]);
  });

  it('nennt dem Formular ungeprüfte, geprüfte und keine abgewiesenen Dateien', async () => {
    const einladung = await eingeladen();
    const [fertig, offen, abgewiesen] = [
      await hochladen(einladung),
      await ungeprueft(einladung),
      await ungeprueft(einladung),
    ];
    await owner.documentVersion.update({
      where: { id: abgewiesen.versionId },
      data: { scanStatus: 'INFECTED', scanCompletedAt: new Date() },
    });
    expect(await alsGast(einladung.tokenHash, (tx) => gast.gwg_guest_invite(tx))).toMatchObject({
      documentIds: [fertig.documentId],
      pendingDocumentIds: [offen.documentId],
    });
  });

  it('nimmt nach der Einreichung nichts mehr an', async () => {
    const einladung = await eingeladen();
    await schliessen(einladung);
    expect(
      await alsGast(einladung.tokenHash, (tx) =>
        gast.gwg_guest_upload(tx, uploadAngaben(einladung)),
      ),
    ).toBeNull();
    expect(await owner.document.count({ where: { clientId: einladung.clientId } })).toBe(0);
  });

  it('ordnet Personen unabhängig von Schreibweise und Sonderzeichen in einen Ordner', async () => {
    const einladung = await eingeladen();
    const ordner = async (personName: string | null) =>
      (await dokument(await ungeprueft(einladung, { personName })))!.folder!;
    const erster = await ordner('Max  Muster');
    expect(erster.name).toBe('Max Muster');
    for (const name of [' max muster ', 'Max/Muster', 'Max\tMuster']) {
      expect((await ordner(name)).id, name).toBe(erster.id);
    }
    for (const ohne of [null, '', ' \t ']) {
      expect(await ordner(ohne)).toMatchObject({ name: 'GwG', parentId: null });
    }
  });

  it.each<[string, (e: Einladung, a: UploadAngaben) => Partial<UploadAngaben>]>([
    [
      'Ablageort einer anderen Kanzlei',
      (e, a) => ({ key: a.key.replace(e.tenantId, randomUUID()) }),
    ],
    [
      'Ablageort außerhalb des GwG-Bereichs',
      (_e, a) => ({ key: a.key.replace('/gwg/', '/gobd/') }),
    ],
    ['Ablageort mit Pfadwechsel', (_e, a) => ({ key: a.key.replace('/2026/07/', '/2026/../') })],
    ['Ablageort mit Zeilenumbruch', (_e, a) => ({ key: `${a.key}\n` })],
    ['Bereich des Eingangs', (_e, a) => ({ key: `eingang/${a.key}` })],
    ['fremde Art', () => ({ kind: 'RISIKOANALYSE' })],
    ['leere Datei', () => ({ size: 0n })],
    ['mehr als 25 MiB', () => ({ size: 26_214_401n })],
    ['verkürzte Prüfsumme', () => ({ sha256: new Uint8Array(20) })],
    ['leerer Dateiname', () => ({ fileName: '' })],
    ['überlanger Dateiname', () => ({ fileName: 'a'.repeat(256) })],
    ['überlanger Personenname', () => ({ personName: 'a'.repeat(201) })],
    ['Seitenzahl null', () => ({ pages: 0 })],
  ])('weist ab: %s', async (_name, aendern) => {
    const einladung = await eingeladen();
    const angaben = uploadAngaben(einladung);
    await dbAbgewiesen(
      alsGast(einladung.tokenHash, (tx) =>
        gast.gwg_guest_upload(tx, { ...angaben, ...aendern(einladung, angaben) }),
      ),
      { sqlState: '23514', meldung: /Upload der GwG-Selbstauskunft ist nicht zulässig/ },
    );
    expect(await owner.document.count({ where: { clientId: einladung.clientId } })).toBe(0);
  });

  it('vergibt einen Ablageort nur einmal, auch nach dem Verwerfen', async () => {
    const einladung = await eingeladen();
    const { key, documentId } = await ungeprueft(einladung);
    const nochmal = () => ungeprueft(einladung, { key });
    await dbAbgewiesen(nochmal(), { sqlState: '23514', meldung: /zulässig/ });
    await alsGast(einladung.tokenHash, (tx) => gast.gwg_guest_discard(tx, documentId));
    await dbAbgewiesen(nochmal(), { sqlState: '23514', meldung: /zulässig/ });
  });
});

describe('Upload verwerfen', () => {
  const verwerfen = (einladung: Einladung, upload: Upload) =>
    alsGast(einladung.tokenHash, (tx) => gast.gwg_guest_discard(tx, upload.documentId));
  const vorgemerkt = (upload: Upload) =>
    owner.storageOrphan.findMany({
      where: { storageKey: upload.key },
      select: { storageBucket: true, storageVersionId: true, intent: true, source: true },
    });

  it('entfernt Datei, Listeneintrag und Zuordnung und übergibt die Datei dem Worker', async () => {
    const einladung = await eingeladen();
    const [upload, bleibt] = [await hochladen(einladung), await hochladen(einladung)];
    await owner.gwgOnboardingInvite.update({
      where: { id: einladung.id },
      data: { updatedAt: new Date('2020-01-01T00:00:00.000Z') },
    });
    expect(await verwerfen(einladung, upload)).toBe('DISCARDED');
    expect(await vorgemerkt(upload)).toEqual([
      {
        storageBucket: 'gwg',
        storageVersionId: fassungImSpeicher(upload),
        intent: false,
        source: 'portal.gwg.discard',
      },
    ]);
    expect([await vorhanden(upload), await vorhanden(bleibt)]).toEqual([false, true]);
    const danach = await einladungVon(einladung);
    expect(danach.uploadedDocumentIds).toEqual([bleibt.documentId]);
    // Der Zeitstempel geht weiter in den GwG-Fristbeginn nie etablierter Beziehungen ein.
    expect(danach.updatedAt.getFullYear()).toBeGreaterThan(2020);
    expect((await eintraege(einladung)).at(-1)).toEqual({
      action: 'gwg.onboarding.upload.discard',
      resourceId: upload.documentId,
      before: { title: 'ausweis.png', inviteId: einladung.id },
      after: { discarded: true },
    });
    expect(await verwerfen(einladung, upload)).toBe('GONE');
  });

  it('verwirft auch eine ungeprüfte oder abgewiesene Datei', async () => {
    const einladung = await eingeladen();
    const [offen, abgewiesen] = [await ungeprueft(einladung), await ungeprueft(einladung)];
    await owner.documentVersion.update({
      where: { id: abgewiesen.versionId },
      data: { scanStatus: 'INFECTED', scanCompletedAt: new Date() },
    });
    for (const upload of [offen, abgewiesen]) {
      expect(await verwerfen(einladung, upload)).toBe('DISCARDED');
      // Der Worker kann sie gerade ablegen; unter welcher Fassung, steht noch nicht fest.
      expect(await vorgemerkt(upload)).toMatchObject([{ storageVersionId: '', intent: true }]);
    }
  });

  // D-08: Ob der Upload zur Einladung gehört, entscheidet der Fremdschlüssel des Dokuments.
  it.each([
    ['leeren', [] as string[], []],
    ['abweichenden', { alt: true }, { alt: true }],
  ])('hängt nicht an der %s Liste der Einladung', async (_name, uploadedDocumentIds, danach) => {
    const einladung = await eingeladen();
    const upload = await hochladen(einladung);
    await owner.gwgOnboardingInvite.update({
      where: { id: einladung.id },
      data: { uploadedDocumentIds },
    });
    expect(await verwerfen(einladung, upload)).toBe('DISCARDED');
    expect((await einladungVon(einladung)).uploadedDocumentIds).toEqual(danach);
  });

  it('gewährt über die Liste einer Einladung keinen Zugriff auf fremde Uploads', async () => {
    const [einladung, fremde] = [await eingeladen(), await eingeladen()];
    const upload = await hochladen(fremde);
    await owner.gwgOnboardingInvite.update({
      where: { id: einladung.id },
      data: { uploadedDocumentIds: [upload.documentId] },
    });
    expect(await verwerfen(einladung, upload)).toBe('GONE');
    expect(await vorhanden(upload)).toBe(true);
  });

  it('verweigert einen zugeordneten oder zur Vernichtung vorgesehenen Beleg', async () => {
    const mandant = await neuerMandant(await neueKanzlei());
    const checkId = await neuePruefung(mandant);
    const einladung = await neueEinladung(mandant, checkId);
    const [zugeordnet, vernichtung] = [await hochladen(einladung), await hochladen(einladung)];
    await zuordnen(checkId, zugeordnet);
    await owner.document.update({
      where: { id: vernichtung.documentId },
      data: { gwgDestructionRequestedAt: new Date() },
    });
    // Die Zuordnung ändert den Entwurf; die Einladung gilt für den neuen Stand.
    await owner.$executeRaw`
      UPDATE gwg_onboarding_invite
         SET bound_check_revision = app.gwg_invite_check_revision(gwg_check_id)
       WHERE id = ${einladung.id}::uuid`;
    for (const upload of [zugeordnet, vernichtung]) {
      expect(await verwerfen(einladung, upload)).toBe('BLOCKED');
      expect(await vorhanden(upload)).toBe(true);
      expect(await vorgemerkt(upload)).toEqual([]);
    }
  });

  it('hält eine gleichzeitige Verwendung der Datei bis zum Ende auf', async () => {
    const einladung = await eingeladen();
    const upload = await hochladen(einladung);
    let zweiter: Promise<unknown> | undefined;
    await alsGast(einladung.tokenHash, async (tx) => {
      await gast.gwg_guest_discard(tx, upload.documentId);
      zweiter = alsGast(einladung.tokenHash, (andere) =>
        gast.gwg_guest_identity_source(andere, upload.documentId),
      );
      await wartetAufSperre(owner, await sitzung(tx), zweiter);
    });
    expect(await zweiter).toBeNull();
  });
});

describe('Schutz der gespeicherten Fassungen', () => {
  it('kennt die früheren Löschfunktionen der Anwendung nicht mehr', async () => {
    const [zeile] = await owner.$queryRaw<Array<{ alt: string | null }>>`
      SELECT concat(to_regprocedure('app.discard_open_gwg_onboarding_document(uuid,uuid)'),
                    to_regprocedure('app.discard_failed_gwg_onboarding_upload(uuid,uuid)')) AS alt`;
    expect(zeile!.alt).toBe('');
  });

  it.each(['STAFF', 'SYSTEM'])(
    'öffnet als %s weder über Merker noch über die Gastfunktionen ein Löschen',
    async (akteur) => {
      const einladung = await eingeladen();
      const [fertig, offen] = [await hochladen(einladung), await ungeprueft(einladung)];
      const inKanzlei = <T>(work: (tx: TxClient) => Promise<T>) =>
        app.$transaction(async (tx) => {
          await tx.$queryRaw`
            SELECT set_config('app.current_tenant_id', ${einladung.tenantId}, true),
                   set_config('app.current_actor_id', ${einladung.staffId}, true),
                   set_config('app.current_actor_type', ${akteur}, true),
                   set_config('app.gwg_discard_document_id', ${fertig.documentId}, true)`;
          return work(tx);
        });
      await dbAbgewiesen(
        inKanzlei((tx) => tx.document.deleteMany({ where: { id: fertig.documentId } })),
        { sqlState: '23001', meldung: /immutable und darf nicht geloescht werden/ },
      );
      expect(
        await inKanzlei(async (tx) => [
          await gast.gwg_guest_discard(tx, fertig.documentId),
          await gast.gwg_guest_discard(tx, offen.documentId),
          await gast.gwg_guest_identity_source(tx, fertig.documentId),
        ]),
      ).toEqual(['CLOSED', 'CLOSED', null]);
      expect([await vorhanden(fertig), await vorhanden(offen)]).toEqual([true, true]);
    },
  );
});

describe('Ausweisdatei lesen', () => {
  const lesen = (einladung: Einladung, upload: Upload, view = true) =>
    alsGast(einladung.tokenHash, (tx) =>
      gast.gwg_guest_identity_source(tx, upload.documentId, view),
    );

  it('nennt den Speicherort und vermerkt nur die Ansicht im Protokoll', async () => {
    const einladung = await eingeladen();
    const sha256 = new Uint8Array(32).fill(7);
    const upload = await hochladen(einladung, { sha256, pages: 3, mimeType: 'application/pdf' });
    const erwartet = {
      documentId: upload.documentId,
      versionId: upload.versionId,
      title: 'ausweis.png',
      mimeType: 'application/pdf',
      bucket: 'gwg',
      key: upload.key,
      storageVersionId: fassungImSpeicher(upload),
      sha256: '07'.repeat(32),
      sizeBytes: '8',
      pdfPageCount: 3,
    };
    expect(await lesen(einladung, upload, false)).toEqual(erwartet);
    expect(await eintraege(einladung)).toHaveLength(1);
    expect(await lesen(einladung, upload)).toEqual(erwartet);
    expect((await eintraege(einladung)).at(-1)).toEqual({
      action: 'gwg.identity.source.view',
      resourceId: upload.documentId,
      before: null,
      after: {
        clientId: einladung.clientId,
        inviteId: einladung.id,
        versionId: upload.versionId,
      },
    });
  });

  it('liest den aktuellen Nachweis des Prüfentwurfs, aber keinen abgelösten', async () => {
    const mandant = await neuerMandant(await neueKanzlei());
    const frueher = await neueEinladung(mandant);
    const [aktuell, abgeloest, unverbunden] = [
      await hochladen(frueher),
      await hochladen(frueher),
      await hochladen(frueher),
    ];
    await schliessen(frueher);
    const checkId = await neuePruefung(mandant);
    await zuordnen(checkId, aktuell);
    await zuordnen(checkId, abgeloest, {
      type: 'REISEPASS',
      supersededAt: new Date(),
      supersededByDocumentSetId: randomUUID(),
    });
    const einladung = await neueEinladung(mandant, checkId);
    expect(await lesen(einladung, aktuell)).toMatchObject({ documentId: aktuell.documentId });
    expect(await lesen(einladung, abgeloest)).toBeNull();
    expect(await lesen(einladung, unverbunden)).toBeNull();
  });

  it('gibt nur eine geprüfte, nicht zu vernichtende Datei frei', async () => {
    const einladung = await eingeladen();
    expect(await lesen(einladung, await ungeprueft(einladung))).toBeNull();
    const vernichtung = await hochladen(einladung);
    await owner.document.update({
      where: { id: vernichtung.documentId },
      data: { gwgDestructionRequestedAt: new Date() },
    });
    expect(await lesen(einladung, vernichtung)).toBeNull();
    const ersetzt = await hochladen(einladung);
    await owner.documentVersion.create({
      data: {
        documentId: ersetzt.documentId,
        versionNo: 2,
        storageBucket: 'gwg',
        storageKey: uploadAngaben(einladung).key,
        sha256: Buffer.alloc(32, 1),
        sizeBytes: 8n,
        createdById: einladung.staffId,
      },
    });
    expect(await lesen(einladung, ersetzt)).toBeNull();
  });

  it('folgt einem gewechselten Token', async () => {
    const [eine, andere] = [await eingeladen(), await eingeladen()];
    const upload = await hochladen(eine);
    const ergebnis = await alsGast(andere.tokenHash, async (tx) => {
      const fremd = await gast.gwg_guest_identity_source(tx, upload.documentId);
      await setzeToken(tx, eine.tokenHash);
      return [fremd, await gast.gwg_guest_identity_source(tx, upload.documentId)];
    });
    expect(ergebnis).toEqual([null, expect.objectContaining({ documentId: upload.documentId })]);
  });
});
