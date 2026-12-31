// Fachkatalog: GWG-SELF-ONBOARDING-001, ACCESS-TENANT-RLS-001
// =============================================================================
// Was der Portalprozess mit einem Einladungstoken der GwG-Selbstauskunft erreicht, geprüft mit
// der Anmeldung taxtronik_portal: genau die offene Einladung dieses Tokens. Kein Token, ein
// falscher, abgelaufener, widerrufener oder eingereichter öffnet nichts, ein fremder nur seine
// eigene Einladung.
// =============================================================================
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { dbAbgewiesen } from '../testing/db-fehler';
import { sitzung, wartetAufSperre } from '../testing/sperren';
import type { TxClient } from '../tenant-context';
import {
  alsGast,
  bestand,
  eingeladen,
  gast,
  hochladen,
  neueEinladung,
  neueKanzlei,
  neuePruefung,
  neuerHash,
  neuerMandant,
  owner,
  setzeToken,
  trennen,
  ungeprueft,
  uploadAngaben,
  type Einladung,
  type Mandant,
  type Upload,
  type UploadAngaben,
} from './gwg-gast-testdaten';

afterAll(trennen);

/** Geprüfte, ungeprüfte und neue Datei, auf die ein Aufruf zielt. */
interface Ziel {
  fertig: Upload;
  offen: Upload;
  neu: UploadAngaben;
}

async function zielVon(einladung: Einladung): Promise<Ziel> {
  return {
    fertig: await hochladen(einladung),
    offen: await ungeprueft(einladung),
    neu: uploadAngaben(einladung),
  };
}

/** Jede Gastfunktion, mit Kennungen aus `ziel`, in der Reihenfolge eines Ablaufs. */
const AUFRUFE: Record<keyof typeof gast, (tx: TxClient, ziel: Ziel) => Promise<unknown>> = {
  gwg_guest_open: (tx) => gast.gwg_guest_open(tx),
  gwg_guest_invite: async (tx) => [
    await gast.gwg_guest_invite(tx, false),
    await gast.gwg_guest_invite(tx, true),
    await gast.gwg_guest_invite(tx, null),
  ],
  gwg_guest_privacy: (tx) => gast.gwg_guest_privacy(tx),
  gwg_guest_draft: (tx) => gast.gwg_guest_draft(tx),
  gwg_guest_draft_save: async (tx) => [
    await gast.gwg_guest_draft_save(tx, 0, { version: 1 }),
    await gast.gwg_guest_draft_save(tx, 1, { version: 1 }),
  ],
  gwg_guest_identity_source: (tx, { fertig }) =>
    gast.gwg_guest_identity_source(tx, fertig.documentId),
  gwg_guest_upload: (tx, { neu }) => gast.gwg_guest_upload(tx, neu),
  gwg_guest_discard: async (tx, { fertig, offen }) => [
    await gast.gwg_guest_discard(tx, fertig.documentId),
    await gast.gwg_guest_discard(tx, offen.documentId),
  ],
  gwg_guest_submit: (tx) => gast.gwg_guest_submit(tx, {}),
};

async function alleAufrufe(tx: TxClient, ziel: Ziel): Promise<Record<string, unknown>> {
  const antworten: Record<string, unknown> = {};
  for (const [name, aufruf] of Object.entries(AUFRUFE)) antworten[name] = await aufruf(tx, ziel);
  return antworten;
}

const NICHTS: Record<keyof typeof gast, unknown> = {
  gwg_guest_open: null,
  gwg_guest_invite: [null, null, null],
  gwg_guest_privacy: null,
  gwg_guest_draft: null,
  gwg_guest_draft_save: [null, null],
  gwg_guest_identity_source: null,
  gwg_guest_upload: null,
  gwg_guest_discard: ['CLOSED', 'CLOSED'],
  gwg_guest_submit: { result: 'INVALID' },
};

const FREMDER_ZWISCHENSTAND = { version: 1, step: 2, geheim: 'Angaben des Opfers' };

async function mitZwischenstand(gebunden = false) {
  const einladung = await eingeladen(gebunden);
  await alsGast(einladung.tokenHash, (tx) =>
    gast.gwg_guest_draft_save(tx, 0, FREMDER_ZWISCHENSTAND),
  );
  return { einladung, ziel: await zielVon(einladung) };
}

const einladungVon = (einladung: Pick<Einladung, 'id'>) =>
  owner.gwgOnboardingInvite.findUniqueOrThrow({ where: { id: einladung.id } });
const eintraege = (mandant: Pick<Mandant, 'tenantId'>) =>
  owner.auditLog.findMany({
    where: { tenantId: mandant.tenantId },
    orderBy: { id: 'asc' },
    select: { action: true, resourceId: true, actorType: true, actorId: true, after: true },
  });

const widerrufen = { status: 'CANCELLED', tokenHash: '' } as const;
const eingereicht = { status: 'SUBMITTED', submittedAt: new Date() } as const;

describe('Funktionen des Gastes', () => {
  it('kennt hier alle, die der Portalprozess ausführen darf', async () => {
    const zeilen = await owner.$queryRaw<Array<{ name: string }>>`
      SELECT proname::text AS name FROM pg_proc
       WHERE pronamespace = 'app'::regnamespace AND proname LIKE 'gwg\\_guest\\_%'
         AND has_function_privilege('taxtronik_portal', oid, 'EXECUTE')
       ORDER BY 1`;
    expect(zeilen.map(({ name }) => name)).toEqual(Object.keys(gast).sort());
  });

  it('verweigert die inneren Schritte und die Prüfkette', async () => {
    const zeilen = await owner.$queryRaw<Array<{ name: string; offen: boolean }>>`
      SELECT proname::text AS name,
             has_function_privilege('taxtronik_portal', oid, 'EXECUTE')
               OR has_function_privilege('taxtronik_app', oid, 'EXECUTE') AS offen
        FROM pg_proc
       WHERE pronamespace = 'app'::regnamespace
         AND (proname LIKE 'gwg\\_guest\\_%' OR proname IN ('audit_append_guest', 'gwg_ensure_folder'))
         AND NOT proname = ANY (${Object.keys(gast)})`;
    expect(zeilen.length).toBeGreaterThan(15);
    expect(zeilen.filter(({ offen }) => offen)).toEqual([]);
    const einladung = await eingeladen();
    await dbAbgewiesen(
      alsGast(einladung.tokenHash, (tx) => tx.$queryRaw`SELECT app.gwg_guest_locked_invite()`),
      { sqlState: '42501', meldung: /permission denied for function gwg_guest_locked_invite/ },
    );
  });

  // Merker öffnen Schutztrigger für eine bestimmte Funktion, und jeder kann sie setzen. Ein neuer
  // gehört deshalb nach app.clear_guard_markers.
  it('löscht vor jeder Änderung alle Merker der Schutztrigger, die der Aufrufer setzte', async () => {
    const [stand] = await owner.$queryRaw<Array<{ merker: string[]; schreibend: string[] }>>`
      SELECT ARRAY(
               SELECT DISTINCT treffer[1]
                 FROM pg_proc, regexp_matches(prosrc, 'current_setting\\(\\s*''(app\\.[a-z0-9_]+)''', 'g') treffer
                WHERE pronamespace = 'app'::regnamespace
                  AND treffer[1] NOT IN ('app.current_tenant_id', 'app.current_actor_id',
                                         'app.current_actor_type', 'app.current_gwg_token_hash',
                                         'app.portal_session')
             ) AS merker,
             ARRAY(SELECT proname::text FROM pg_proc
                    WHERE pronamespace = 'app'::regnamespace AND proname = ANY (${Object.keys(gast)})
                      AND provolatile = 'v') AS schreibend`;
    const { merker, schreibend } = stand!;
    expect(merker).toEqual(expect.arrayContaining(['app.gwg_destroy_document_id']));
    expect(schreibend).toContain('gwg_guest_discard');
    const { einladung, ziel } = await mitZwischenstand();
    const uebrig = await alsGast(einladung.tokenHash, async (tx) => {
      const gefunden: string[] = [];
      for (const [name, aufruf] of Object.entries(AUFRUFE)) {
        await tx.$queryRaw`SELECT set_config(name, 'probe', true) FROM unnest(${merker}::text[]) name`;
        await aufruf(tx, ziel);
        const danach = await tx.$queryRaw<Array<{ name: string }>>`
          SELECT name FROM unnest(${merker}::text[]) name WHERE current_setting(name) = 'probe'`;
        if (schreibend.includes(name)) gefunden.push(...danach.map((m) => `${name} ${m.name}`));
      }
      return gefunden;
    });
    expect(uebrig).toEqual([]);
  });
});

describe('Token ohne offene Einladung', () => {
  let opfer: Awaited<ReturnType<typeof mitZwischenstand>>;
  beforeAll(async () => {
    opfer = await mitZwischenstand();
  });

  it.each<[string, () => string | null]>([
    ['kein Token', () => null],
    ['leerer Token, wie ihn widerrufene Einladungen tragen', () => ''],
    ['unbekannter Token', neuerHash],
    ['Muster', () => '%'],
    ['Hash in anderer Schreibweise', () => opfer.einladung.tokenHash.toUpperCase()],
    ['Hash mit Zusatz', () => `${opfer.einladung.tokenHash} `],
    ['Kennung der Einladung', () => opfer.einladung.id],
  ])('%s: nichts, und nichts ändert sich', async (_name, token) => {
    // Eine widerrufene Einladung derselben Kanzlei: ihr Hash ist der leere Text.
    const weitere = await neuerMandant(opfer.einladung);
    await neueEinladung(weitere, null, widerrufen);
    const vorher = await bestand(opfer.einladung);
    expect(await alsGast(token(), (tx) => alleAufrufe(tx, opfer.ziel))).toEqual(NICHTS);
    expect(await bestand(opfer.einladung)).toEqual(vorher);
  });

  it.each([
    ['widerrufene', widerrufen, 'CANCELLED'],
    ['eingereichte', eingereicht, 'SUBMITTED'],
    ['abgelaufene', { expiresAt: new Date('2020-01-01T00:00:00.000Z') }, 'EXPIRED'],
    ['schon als abgelaufen vermerkte', { status: 'EXPIRED' as const }, 'EXPIRED'],
  ])('%s Einladung: Ihr früherer Token öffnet auch die eigenen Angaben nicht', async (...fall) => {
    const [, felder, status] = fall;
    const { einladung, ziel } = await mitZwischenstand();
    await owner.gwgOnboardingInvite.update({ where: { id: einladung.id }, data: felder });
    const vorher = await bestand(einladung);
    const ergebnis = await alsGast(einladung.tokenHash, (tx) => alleAufrufe(tx, ziel));
    expect(ergebnis).toEqual(NICHTS);
    expect((await einladungVon(einladung)).status).toBe(status);
    const ohneEinladung = (stand: unknown) => ({ ...(stand as object), einladungen: null });
    expect(ohneEinladung(await bestand(einladung))).toEqual(ohneEinladung(vorher));
  });

  it('überschreibt beim Ablauf keine gleichzeitige Einreichung', async () => {
    const einladung = await eingeladen();
    await owner.gwgOnboardingInvite.update({
      where: { id: einladung.id },
      data: { expiresAt: new Date('2020-01-01T00:00:00.000Z') },
    });
    let oeffnen: Promise<unknown> | undefined;
    await owner.$transaction(async (tx) => {
      await tx.gwgOnboardingInvite.update({ where: { id: einladung.id }, data: eingereicht });
      oeffnen = alsGast(einladung.tokenHash, (gastTx) => gast.gwg_guest_open(gastTx));
      await wartetAufSperre(owner, await sitzung(tx), oeffnen);
    });
    expect(await oeffnen).toBeNull();
    expect((await einladungVon(einladung)).status).toBe('SUBMITTED');
  });
});

describe('Token einer anderen offenen Einladung', () => {
  it.each(['anderer Kanzlei', 'derselben Kanzlei', 'desselben Mandanten'])(
    'öffnet nur die eigene (%s)',
    async (naehe) => {
      const opfer = await mitZwischenstand(naehe === 'desselben Mandanten');
      const eigene =
        naehe === 'desselben Mandanten'
          ? await neueEinladung(opfer.einladung, opfer.einladung.checkId)
          : naehe === 'derselben Kanzlei'
            ? await neueEinladung(await neuerMandant(opfer.einladung, { name: 'Muster KG' }))
            : await eingeladen();
      const vorher = await bestand(opfer.einladung);
      const { rest, eigeneAngaben } = await alsGast(eigene.tokenHash, async (tx) => ({
        eigeneAngaben: await gast.gwg_guest_invite(tx),
        rest: {
          zwischenstand: await gast.gwg_guest_draft(tx),
          quelle: await gast.gwg_guest_identity_source(tx, opfer.ziel.fertig.documentId),
          verwerfen: [
            await gast.gwg_guest_discard(tx, opfer.ziel.fertig.documentId),
            await gast.gwg_guest_discard(tx, opfer.ziel.offen.documentId),
          ],
        },
      }));
      expect(eigeneAngaben).toEqual({
        inviteId: eigene.id,
        tenantId: eigene.tenantId,
        clientId: eigene.clientId,
        clientKind: 'JURPERS',
        documentIds: [],
        pendingDocumentIds: [],
      });
      expect(rest).toEqual({
        zwischenstand: null,
        quelle: null,
        verwerfen: ['GONE', 'GONE'],
      });
      expect(await bestand(opfer.einladung)).toEqual(vorher);
    },
  );
});

describe('Kontext des Aufrufers', () => {
  it('folgt jedem Wechsel des Tokens in derselben Transaktion', async () => {
    const [a, b] = [await mitZwischenstand(), await mitZwischenstand()];
    const probe = async (tx: TxClient) => ({
      einladung: (await gast.gwg_guest_invite(tx))?.['inviteId'],
      zwischenstand: (await gast.gwg_guest_draft(tx))?.['payload'],
      vonA: await gast.gwg_guest_identity_source(tx, a.ziel.fertig.documentId, false),
      vonB: await gast.gwg_guest_identity_source(tx, b.ziel.fertig.documentId, false),
    });
    const ergebnis = await alsGast(a.einladung.tokenHash, async (tx) => {
      const mitA = await probe(tx);
      await setzeToken(tx, b.einladung.tokenHash);
      const mitB = await probe(tx);
      const fremd = await gast.gwg_guest_discard(tx, a.ziel.fertig.documentId);
      await setzeToken(tx, '');
      return { mitA, mitB, fremd, ohne: await probe(tx) };
    });
    expect(ergebnis).toMatchObject({
      mitA: {
        einladung: a.einladung.id,
        zwischenstand: FREMDER_ZWISCHENSTAND,
        vonA: { documentId: a.ziel.fertig.documentId },
        vonB: null,
      },
      mitB: {
        einladung: b.einladung.id,
        vonA: null,
        vonB: { documentId: b.ziel.fertig.documentId },
      },
      fremd: 'GONE',
      ohne: { einladung: undefined, zwischenstand: undefined, vonA: null, vonB: null },
    });
  });

  it('übernimmt weder Kanzlei noch Akteur noch Merker des Aufrufers', async () => {
    const opfer = await mitZwischenstand();
    const eigene = await mitZwischenstand();
    const ergebnis = await alsGast(eigene.einladung.tokenHash, async (tx) => {
      await tx.$queryRaw`
        SELECT set_config('app.current_tenant_id', ${opfer.einladung.tenantId}, true),
               set_config('app.current_actor_id', ${opfer.einladung.staffId}, true),
               set_config('app.current_actor_type', 'STAFF', true),
               set_config('app.gwg_destroy_document_id', ${opfer.ziel.fertig.documentId}, true),
               set_config('app.gwg_discard_document_id', ${opfer.ziel.fertig.documentId}, true)`;
      return {
        einladung: await gast.gwg_guest_invite(tx),
        fremd: await gast.gwg_guest_discard(tx, opfer.ziel.fertig.documentId),
        eigene: await gast.gwg_guest_discard(tx, eigene.ziel.fertig.documentId),
        danach: await tx.$queryRaw`SELECT current_setting('app.current_tenant_id') AS kanzlei,
          current_setting('app.current_actor_type') AS akteur, app.current_actor_type() AS gilt`,
      };
    });
    expect(ergebnis).toEqual({
      einladung: expect.objectContaining({ tenantId: eigene.einladung.tenantId }),
      fremd: 'GONE',
      eigene: 'DISCARDED',
      danach: [{ kanzlei: eigene.einladung.tenantId, akteur: 'PORTAL_GAST', gilt: 'PORTAL_GAST' }],
    });
    // Der Eintrag gehört zur Kanzlei der Einladung und nennt keinen Mitarbeitenden.
    expect((await eintraege(eigene.einladung)).at(-1)).toMatchObject({
      action: 'gwg.onboarding.upload.discard',
      actorId: null,
      actorType: 'CLIENT_CONTACT',
    });
    expect(await eintraege(opfer.einladung)).toHaveLength(2);
  });

  it('öffnet mit gültigem Token keine Tabelle für direktes SQL', async () => {
    const { einladung, ziel } = await mitZwischenstand(true);
    const mitKanzlei = <T>(work: (tx: TxClient) => Promise<T>) =>
      alsGast(einladung.tokenHash, async (tx) => {
        await tx.$queryRaw`
          SELECT set_config('app.current_tenant_id', ${einladung.tenantId}, true),
                 set_config('app.current_actor_type', 'PORTAL_GAST', true)`;
        await gast.gwg_guest_invite(tx);
        return work(tx);
      });
    for (const tabelle of [
      'gwg_onboarding_invite',
      'gwg_onboarding_draft',
      'gwg_check',
      'gwg_beneficial_owner',
      'gwg_representative',
      'gwg_id_document',
      'tenant_setting',
      'service_provider',
      'document_folder',
    ]) {
      await dbAbgewiesen(
        mitKanzlei((tx) => tx.$queryRawUnsafe(`SELECT count(*) FROM ${tabelle}`)),
        { sqlState: '42501', meldung: new RegExp(`permission denied for table ${tabelle}`) },
      );
    }
    expect(
      await mitKanzlei(
        (tx) => tx.$queryRaw`
          SELECT (SELECT count(*)::int FROM client) AS mandanten,
                 (SELECT count(*)::int FROM document) AS dokumente,
                 (SELECT count(*)::int FROM document_version) AS fassungen`,
      ),
    ).toEqual([{ mandanten: 0, dokumente: 0, fassungen: 0 }]);
    await dbAbgewiesen(
      mitKanzlei(
        (tx) =>
          tx.$executeRaw`DELETE FROM public.document WHERE id = ${ziel.offen.documentId}::uuid`,
      ),
      { sqlState: '42501', meldung: 'permission denied for table document' },
    );
  });
});

describe('Bindung an den Stand der Kanzlei', () => {
  const pruefe = (einladung: Einladung) =>
    alsGast(einladung.tokenHash, (tx) => gast.gwg_guest_invite(tx));
  const gebunden = async (felder: Parameters<typeof neuePruefung>[1] = {}) => {
    const mandant = await neuerMandant(await neueKanzlei());
    return neueEinladung(mandant, await neuePruefung(mandant, felder));
  };

  it('gilt für den unveränderten neuesten Entwurf und die unveränderte Ersteinladung', async () => {
    for (const einladung of [await gebunden(), await eingeladen()]) {
      expect(await pruefe(einladung)).toMatchObject({ inviteId: einladung.id });
      expect(await pruefe(einladung)).toMatchObject({ inviteId: einladung.id });
    }
  });

  it('gilt auch für eine Einladung mit der vorigen Fassung der Revision', async () => {
    const einladung = await gebunden();
    await owner.$executeRaw`
      UPDATE gwg_onboarding_invite
         SET bound_check_revision = app.gwg_invite_check_revision(gwg_check_id, 'v2')
       WHERE id = ${einladung.id}::uuid`;
    expect(await pruefe(einladung)).toMatchObject({ inviteId: einladung.id });
  });

  it.each<[string, () => Promise<Einladung>, (e: Einladung) => Promise<unknown>]>([
    [
      'die Kanzlei ändert den Entwurf',
      gebunden,
      (e) =>
        owner.gwgBeneficialOwner.create({
          data: { gwgCheckId: e.checkId!, fullName: 'Max Muster' },
        }),
    ],
    [
      'der Entwurf ist zur Freigabe eingereicht',
      gebunden,
      (e) => owner.gwgCheck.update({ where: { id: e.checkId! }, data: { status: 'IN_REVIEW' } }),
    ],
    ['es gibt eine neuere Prüfung', gebunden, (e) => neuePruefung(e)],
    ['zur Ersteinladung entsteht eine Prüfung', () => eingeladen(), (e) => neuePruefung(e)],
    [
      'die Kanzlei ändert die Stammdaten zur Ersteinladung',
      () => eingeladen(),
      (e) => owner.client.update({ where: { id: e.clientId }, data: { city: 'Hamburg' } }),
    ],
    [
      'das Mandat endet (CLIENT-MANDATE-LIFECYCLE-001)',
      gebunden,
      (e) =>
        owner.$executeRaw`
          UPDATE client SET mandate_ended_at = now() WHERE id = ${e.clientId}::uuid`,
    ],
  ])('entwertet den Link dauerhaft: %s', async (_name, anlegen, aendern) => {
    const einladung = await anlegen();
    const ziel = await zielVon(einladung);
    await aendern(einladung);
    // Das Mandatsende widerruft offene Links schon selbst; hier zählt die Prüfung des Gastes.
    await owner.gwgOnboardingInvite.update({
      where: { id: einladung.id },
      data: { status: 'STARTED', tokenHash: einladung.tokenHash },
    });
    expect(await alsGast(einladung.tokenHash, (tx) => gast.gwg_guest_open(tx))).toBeNull();
    expect(await einladungVon(einladung)).toMatchObject({
      status: 'CANCELLED',
      tokenHash: '',
      cancelledByStaff: null,
      cancelledAt: expect.any(Date),
    });
    expect(
      await alsGast(einladung.tokenHash, (tx) =>
        gast.gwg_guest_identity_source(tx, ziel.fertig.documentId),
      ),
    ).toBeNull();
  });

  it('prüft sie bei jedem schreibenden Schritt und beim Lesen einer Datei', async () => {
    const schritte: Record<string, (tx: TxClient, ziel: Ziel) => Promise<unknown>> = {
      zwischenstand: (tx) => gast.gwg_guest_draft_save(tx, 1, { version: 1 }),
      hochladen: (tx, ziel) => gast.gwg_guest_upload(tx, ziel.neu),
      verwerfen: (tx, ziel) => gast.gwg_guest_discard(tx, ziel.fertig.documentId),
      lesen: (tx, ziel) => gast.gwg_guest_identity_source(tx, ziel.fertig.documentId),
      einreichen: (tx) => gast.gwg_guest_submit(tx, {}),
    };
    const ergebnisse: Record<string, unknown> = {};
    for (const [name, schritt] of Object.entries(schritte)) {
      const { einladung, ziel } = await mitZwischenstand();
      await owner.client.update({ where: { id: einladung.clientId }, data: { city: 'Hamburg' } });
      ergebnisse[name] = await alsGast(einladung.tokenHash, (tx) => schritt(tx, ziel));
      expect((await einladungVon(einladung)).status, name).toBe('CANCELLED');
    }
    expect(ergebnisse).toEqual({
      zwischenstand: null,
      hochladen: null,
      verwerfen: 'CLOSED',
      lesen: null,
      einreichen: { result: 'STALE' },
    });
  });
});

describe('Ausgabe an den Gast', () => {
  it('nennt nur, was das Formular zeigt', async () => {
    const kanzlei = await neueKanzlei();
    const mandant = await neuerMandant(kanzlei, {
      street: 'Musterstraße 1',
      internalNotes: 'GEHEIM intern',
      steuernummer: 'GEHEIM Steuernummer',
      vatId: 'GEHEIM Ust',
      datevNo: 'GEHEIM Datev',
      addisonNo: 'GEHEIM Addison',
      vertraulich: true,
    });
    const checkId = await neuePruefung(mandant, {
      notes: 'GEHEIM Prüfung',
      ownershipStructureNotes: 'GEHEIM Struktur',
      riskLevel: 'HIGH',
      riskScore: 87,
      riskAnswers: { frage: 'GEHEIM Antwort' },
      rejectedReason: 'GEHEIM Ablehnung',
    });
    const person = await owner.gwgBeneficialOwner.create({
      data: {
        gwgCheckId: checkId,
        fullName: 'Max Muster',
        ownershipPct: '60.5',
        notes: 'GEHEIM Vermerk\nAnteil: 6.050 EUR\nGEHEIM danach',
        isPep: true,
      },
    });
    const vertretung = await owner.gwgRepresentative.create({
      data: {
        gwgCheckId: checkId,
        position: 0,
        fullName: 'Anna Muster',
        residence: 'GEHEIM Wohnort der Vertretung',
      },
    });
    const frueher = await neueEinladung(mandant);
    const abgeloest = await owner.document.create({
      data: {
        tenantId: mandant.tenantId,
        clientId: mandant.clientId,
        gwgOnboardingInviteId: frueher.id,
        title: 'GEHEIM alter Ausweis',
        classification: 'GWG_EVIDENCE',
        mimeType: 'image/png',
      },
    });
    await owner.gwgOnboardingInvite.update({ where: { id: frueher.id }, data: widerrufen });
    await owner.gwgIdDocument.createMany({
      data: [
        {
          gwgCheckId: checkId,
          type: 'PERSONALAUSWEIS',
          ownerName: 'Max Muster',
          number: 'L01X00T47',
          notes: 'GEHEIM Vermerk am Nachweis',
          beneficialOwnerSubjectId: person.id,
        },
        {
          gwgCheckId: checkId,
          type: 'PERSONALAUSWEIS',
          ownerName: 'GEHEIM früherer Name',
          documentId: abgeloest.id,
          beneficialOwnerSubjectId: person.id,
          supersededAt: new Date(),
          supersededByDocumentSetId: randomUUID(),
        },
      ],
    });
    await owner.tenantSetting.createMany({
      data: [
        { key: 'branding', value: { displayName: 'Kanzlei am Markt', logo: 'GEHEIM Logo' } },
        { key: 'privacy.notice', value: { responsibleBody: 'Musterkanzlei' } },
        { key: 'smtp', value: { password: 'GEHEIM Passwort' } },
      ].map((zeile) => ({ ...zeile, tenantId: mandant.tenantId })),
    });
    await owner.serviceProvider.createMany({
      data: [
        { name: 'Rechenzentrum Beispiel', hasDataAccess: true, notes: 'GEHEIM Vertrag' },
        { name: 'GEHEIM Reinigung', hasDataAccess: false },
      ].map((zeile) => ({ ...zeile, tenantId: mandant.tenantId, category: 'IT' })),
    });
    const einladung = await neueEinladung(mandant, checkId);
    const ausgabe = await alsGast(einladung.tokenHash, async (tx) => ({
      formular: await gast.gwg_guest_open(tx),
      kennungen: await gast.gwg_guest_invite(tx),
      hinweis: await gast.gwg_guest_privacy(tx),
      quelle: await gast.gwg_guest_identity_source(tx, abgeloest.id),
    }));

    expect(JSON.stringify(ausgabe)).not.toMatch(/GEHEIM|HIGH|risk/i);
    expect(ausgabe.quelle).toBeNull();
    expect(ausgabe.kennungen).toMatchObject({ documentIds: [] });
    expect(ausgabe.formular).toEqual({
      inviteId: einladung.id,
      inviteName: 'Anna Muster',
      client: {
        id: mandant.clientId,
        name: 'Beispiel GmbH',
        kind: 'JURPERS',
        street: 'Musterstraße 1',
        postalCode: null,
        city: null,
        countryIso: null,
      },
      uploadIds: [],
      form: {
        checkId,
        noRegisterEntry: false,
        owners: [
          {
            id: person.id,
            fullName: 'Max Muster',
            birthDate: null,
            birthPlace: null,
            nationality: null,
            residence: null,
            ownershipPct: '60.50',
            shareNote: ' 6.050 EUR',
            isPep: true,
            identity: {
              problem: null,
              type: 'PERSONALAUSWEIS',
              number: 'L01X00T47',
              issuedBy: null,
              issueDate: null,
              expiryDate: null,
            },
          },
        ],
        representatives: [
          {
            id: vertretung.id,
            fullName: 'Anna Muster',
            linkedOwnerId: null,
            identity: { problem: null },
          },
        ],
        extraDocuments: [],
      },
    });
    expect(ausgabe.hinweis).toEqual({
      tenantName: 'Musterkanzlei',
      settings: {
        branding: { displayName: 'Kanzlei am Markt' },
        'privacy.notice': { responsibleBody: 'Musterkanzlei' },
      },
      recipients: [{ name: 'Rechenzentrum Beispiel', category: 'IT' }],
      optionProviders: [],
      revision: expect.stringMatching(/^[a-f0-9]{64}$/),
    });
  });

  it('nennt den Dienstleister einer Einwilligung, auch ohne Datenzugriff, aber keinen anderen', async () => {
    const einladung = await eingeladen();
    const daten = { tenantId: einladung.tenantId, category: 'IT', hasDataAccess: false };
    const genannt = await owner.serviceProvider.create({
      data: { ...daten, name: 'Versand Beispiel' },
    });
    await owner.serviceProvider.create({ data: { ...daten, name: 'Anderer Beispiel' } });
    await owner.tenantSetting.create({
      data: {
        tenantId: einladung.tenantId,
        key: 'privacy.consent_options',
        value: { options: [{ key: 'versand', serviceProviderId: genannt.id }] },
      },
    });
    const hinweis = await alsGast(einladung.tokenHash, (tx) => gast.gwg_guest_privacy(tx));
    expect(hinweis).toMatchObject({
      recipients: [],
      optionProviders: [{ id: genannt.id, name: 'Versand Beispiel' }],
    });
  });

  it('zeigt bei mehreren aktuellen Ausweisen einer Person kein Formular', async () => {
    const mandant = await neuerMandant(await neueKanzlei());
    const checkId = await neuePruefung(mandant);
    const person = await owner.gwgBeneficialOwner.create({
      data: { gwgCheckId: checkId, fullName: 'Max Muster' },
    });
    const satz = randomUUID();
    const nachweis = (documentSetId: string) => ({
      gwgCheckId: checkId,
      type: 'PERSONALAUSWEIS' as const,
      ownerName: 'Max Muster',
      documentSetId,
      beneficialOwnerSubjectId: person.id,
    });
    await owner.gwgIdDocument.createMany({ data: [nachweis(satz), nachweis(randomUUID())] });
    const mehrere = await neueEinladung(mandant, checkId);
    expect(await alsGast(mehrere.tokenHash, (tx) => gast.gwg_guest_open(tx))).toEqual({
      inviteId: mehrere.id,
      problem: 'MULTIPLE_SETS',
    });
    expect((await einladungVon(mehrere)).status).toBe('PENDING');

    await owner.gwgIdDocument.deleteMany({ where: { gwgCheckId: checkId } });
    await owner.gwgIdDocument.createMany({ data: [satz, satz, satz].map(nachweis) });
    const zuViele = await neueEinladung(mandant, checkId);
    expect(await alsGast(zuViele.tokenHash, (tx) => gast.gwg_guest_open(tx))).toEqual({
      inviteId: zuViele.id,
      problem: 'TOO_MANY_FILES',
    });
  });
});
