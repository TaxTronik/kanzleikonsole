// Fachkatalog: FIBU-NACHWEIS-001, ACCESS-TENANT-RLS-001
//
// fibu-Anbindung F5 (ADR 0016, Entscheidung 4): Datenbankseite der Bindung
// eines Konsole-Dokuments an einen Gegenstand in fibu (fibu_document_reference,
// Migration 20261216190000) sowie Systemakteur und Abholstand des Workers
// (fibu_systemakteur, fibu_abholung, Migration 20261216190100).
//   - Anlegen nur für die neueste, saubere Version mit genau diesem SHA-256
//     eines Dokuments desselben Mandanten, ohne GwG-, Personal-, Lohn-,
//     Onboarding- oder Formularbezug; Bezug genau BELEG oder ABHOLUNG.
//   - Offene Bindung sperrt Soft-Delete, neue Version, Wechsel in einen
//     ausgeschlossenen Rahmen und Mandantenwechsel – für jede Rolle (Marker
//     „in fibu verknüpft“, Einordnung FIBU_DOCUMENT_LOCKED); nach der Freigabe
//     nicht mehr.
//   - Bezug und Inhalt unveränderlich, Annahme durch fibu höchstens einmal und
//     nur offen, Freigabe nur mit Person und Grund und endgültig, nie gelöscht.
//   - FP-A9-10: Der Urheber eines Belegs ist unveränderlich; der Stand der
//     Übergabe (uebergabe_*, fibu_geprueft_am) ist frei änderbar, aber nur für
//     Belege und nur stimmig (Migration 20261222200000). „Erledigt“ gibt es nur
//     nach einer Ablehnung und mit Person, „angefordert“ nur für Belege
//     (Migration 20261222201000).
//   - FP-A7-17: Zweck, Abweisung und Hinweis laut fibu nur an einem angenommenen
//     Beleg, die Abweisung nur als fester Code und nur zu einem Kontoauszug;
//     damit lässt sich auch eine angenommene Bindung erledigen (Migration
//     20261222202000).
//   - Idempotenz: eine Bindung je Abholung und Tenant (auch nach Freigabe),
//     eine offene je Version und Zweck eines Belegs.
//   - FP-A9-15: Die gemeinsame Liste der ausgeschlossenen Klassifikationen
//     (../fibu-bindung.ts) entspricht beiden Triggern für jede Klassifikation.
//   - RLS je Tenant; die App-Rolle löscht nichts; Systemakteur und Abholstand
//     sind für sie unsichtbar; der Systemakteur ist unveränderlich; der
//     Abholstand hat feste Übergänge.
// Datenbankfehler prüft die gemeinsame Prüfhilfe (testing/db-fehler.ts).
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DocumentClassification, type Prisma as PrismaTypen } from '@prisma/client';
import { databaseErrorInfo } from '../database-error';
import { FIBU_BINDUNG_AUSGESCHLOSSEN } from '../fibu-bindung';
import { dbAbgewiesen, erwarteDbFehler } from '../testing/db-fehler';
import { PrismaClient } from '../prisma-client';
import { createPostgresAdapter, optionalDatabaseUrl } from '../prisma-adapter';
import { createVerifiedLegalEntityGwgFixture } from '../testing/gwg-fixture';

const hasDatabase = Boolean(process.env['DATABASE_URL'] && process.env['DATABASE_APP_URL']);
if (process.env['CI'] === 'true' && !hasDatabase) {
  throw new Error('fibu-Bindungstest braucht DATABASE_URL und DATABASE_APP_URL in CI.');
}
const describeWithDatabase = hasDatabase ? describe : describe.skip;

const owner = new PrismaClient({
  adapter: createPostgresAdapter(optionalDatabaseUrl(process.env['DATABASE_URL'])),
});
const app = new PrismaClient({
  adapter: createPostgresAdapter(optionalDatabaseUrl(process.env['DATABASE_APP_URL'])),
});

const SHA = Buffer.alloc(32, 0x5f);
let tenantId = '';
let fremderTenantId = '';
let staffId = '';
let clientId = '';
let andererClientId = '';

type Tx = PrismaTypen.TransactionClient;

function kontext(tx: Tx, tenant = tenantId) {
  return tx.$queryRaw`SELECT set_config('app.current_tenant_id', ${tenant}, true),
    set_config('app.current_actor_id', ${staffId}, true),
    set_config('app.current_actor_type', 'STAFF', true)`;
}

function imTenant<T>(fn: (tx: Tx) => Promise<T>, tenant = tenantId): Promise<T> {
  return app.$transaction(async (tx) => {
    await kontext(tx, tenant);
    return fn(tx);
  });
}

function alsOwner<T>(fn: (tx: Tx) => Promise<T>): Promise<T> {
  return owner.$transaction(async (tx) => {
    await kontext(tx);
    return fn(tx);
  });
}

interface Dok {
  id: string;
  versionId: string;
}

/** Dokument mit einer Version; Klassifikation, Mandant und Scan frei wählbar. */
async function dokument(
  daten: {
    classification?: DocumentClassification;
    clientId?: string;
    requiresPayrollAccess?: boolean;
    scanStatus?: 'CLEAN' | 'PENDING';
  } = {},
): Promise<Dok> {
  const doc = await alsOwner((tx) =>
    tx.document.create({
      data: {
        tenantId,
        clientId: daten.clientId ?? clientId,
        title: 'Rechnung Beispiel GmbH',
        classification: daten.classification ?? 'GOBD_INVOICE',
        requiresPayrollAccess: daten.requiresPayrollAccess ?? false,
        mimeType: 'application/pdf',
      },
    }),
  );
  const version = await owner.documentVersion.create({
    data: {
      documentId: doc.id,
      versionNo: 1,
      storageBucket: 'gobd',
      storageKey: `tenants/${tenantId}/gobd/2026/12/${doc.id}.bin`,
      storageVersionId: 'v1',
      sha256: SHA,
      sizeBytes: 812n,
      immutable: true,
      scanStatus: daten.scanStatus ?? 'CLEAN',
      scanCompletedAt: daten.scanStatus === 'PENDING' ? null : new Date(),
      createdById: staffId,
    },
  });
  return { id: doc.id, versionId: version.id };
}

function abholung(
  d: Dok,
  ueber: Partial<PrismaTypen.FibuDocumentReferenceUncheckedCreateInput> = {},
) {
  return {
    tenantId,
    clientId,
    documentId: d.id,
    documentVersionId: d.versionId,
    sha256: SHA,
    fibuSubject: 'ABHOLUNG',
    fibuAbholungId: randomUUID(),
    fibuAblageklasse: 'RECHNUNG_AUSGANG',
    fibuQuelle: 'RECHNUNG_PDF',
    fibuBezugArt: 'BELEG',
    fibuBezugId: randomUUID(),
    createdBy: staffId,
    ...ueber,
  } satisfies PrismaTypen.FibuDocumentReferenceUncheckedCreateInput;
}

function beleg(d: Dok) {
  return {
    tenantId,
    clientId,
    documentId: d.id,
    documentVersionId: d.versionId,
    sha256: SHA,
    fibuSubject: 'BELEG',
    fibuBelegZweck: 'FIBU_BELEG',
    createdBy: staffId,
  } satisfies PrismaTypen.FibuDocumentReferenceUncheckedCreateInput;
}

async function binden(
  d: Dok,
  daten: PrismaTypen.FibuDocumentReferenceUncheckedCreateInput = abholung(d),
): Promise<string> {
  return (await imTenant((tx) => tx.fibuDocumentReference.create({ data: daten }))).id;
}

async function freigeben(id: string) {
  await imTenant((tx) =>
    tx.fibuDocumentReference.update({
      where: { id },
      data: { releasedAt: new Date(), releasedBy: staffId, releaseReason: 'NICHT_ANGENOMMEN' },
    }),
  );
}

/** Sperre der Bindung: SQLSTATE 23001, Meldung der Migration und Einordnung FIBU_DOCUMENT_LOCKED. */
async function erwarteSperre(aufruf: PromiseLike<unknown>, meldung: string, hinweis: string) {
  const ausgang = await aufruf.then(
    () => ({ abgewiesen: false, fehler: undefined as unknown }),
    (fehler: unknown) => ({ abgewiesen: true, fehler }),
  );
  expect(ausgang.abgewiesen, `${hinweis}: erwartet: Ablehnung durch die Datenbank`).toBe(true);
  erwarteDbFehler(
    ausgang.fehler,
    { sqlState: '23001', meldung: new RegExp(`^${meldung}$`) },
    hinweis,
  );
  expect(databaseErrorInfo(ausgang.fehler)?.kind, `${hinweis}: Einordnung`).toBe(
    'FIBU_DOCUMENT_LOCKED',
  );
}

beforeAll(async () => {
  if (!hasDatabase) return;
  const seed = randomUUID();
  tenantId = (
    await owner.tenant.create({ data: { slug: `fibu-ref-${seed}`, name: 'fibu Bindung' } })
  ).id;
  fremderTenantId = (
    await owner.tenant.create({ data: { slug: `fibu-ref-b-${seed}`, name: 'fibu Bindung B' } })
  ).id;
  staffId = (
    await owner.staffUser.create({
      data: {
        tenantId,
        email: `fibu-ref-${seed}@example.test`,
        fullName: 'Anna Muster',
        passwordHash: 'synthetic',
        roles: { create: { role: 'ADMIN' } },
      },
    })
  ).id;
  for (const [name, register] of [
    ['Beispiel GmbH', `HRB-FIBU-A-${seed}`],
    ['Muster KG', `HRB-FIBU-B-${seed}`],
  ] as const) {
    const id = (
      await owner.client.create({ data: { tenantId, kind: 'JURPERS', name, allowActive: false } })
    ).id;
    await createVerifiedLegalEntityGwgFixture(owner, {
      tenantId,
      clientId: id,
      verifiedBy: staffId,
      registerNumber: register,
    });
    await owner.client.update({ where: { id }, data: { allowActive: true } });
    if (!clientId) clientId = id;
    else andererClientId = id;
  }
});

// Die Tenants bleiben wie in den übrigen Suiten bestehen.
afterAll(async () => {
  await Promise.all([owner.$disconnect(), app.$disconnect()]);
});

describeWithDatabase('fibu_document_reference: Anlegen (FIBU-NACHWEIS-001)', () => {
  it('bindet die neueste saubere Version (Abholung und Beleg)', async () => {
    const d = await dokument();
    const id = await binden(d);
    const zeile = await owner.fibuDocumentReference.findUniqueOrThrow({ where: { id } });
    expect(zeile).toMatchObject({
      fibuSubject: 'ABHOLUNG',
      releasedAt: null,
      fibuAngenommenAm: null,
    });
    const b = await dokument();
    expect(await binden(b, beleg(b))).toMatch(/^[0-9a-f-]{36}$/);
  });

  it('weist Bindungen außerhalb des zulässigen Rahmens ab', async () => {
    const nichtVerfuegbar = 'fibu_document_reference: Dokument dieses Mandanten nicht verfügbar';
    const version = 'fibu_document_reference: nur die neueste, saubere Version mit diesem SHA-256';
    const gwg = await dokument({ classification: 'GWG_EVIDENCE' });
    await dbAbgewiesen(binden(gwg), { sqlState: '23514', meldung: nichtVerfuegbar }, 'GwG-Beleg');
    const personal = await dokument({ classification: 'PERSONNEL' });
    await dbAbgewiesen(
      binden(personal),
      { sqlState: '23514', meldung: nichtVerfuegbar },
      'Personal',
    );
    const lohn = await dokument({ requiresPayrollAccess: true });
    await dbAbgewiesen(binden(lohn), { sqlState: '23514', meldung: nichtVerfuegbar }, 'Lohn');
    const fremd = await dokument({ clientId: andererClientId });
    await dbAbgewiesen(binden(fremd), { sqlState: '23514', meldung: nichtVerfuegbar }, 'Mandant');
    const pending = await dokument({ scanStatus: 'PENDING' });
    await dbAbgewiesen(binden(pending), { sqlState: '23514', meldung: version }, 'ungescannt');
    const d = await dokument();
    await dbAbgewiesen(
      binden(d, { ...abholung(d), sha256: Buffer.alloc(32, 0x01) }),
      { sqlState: '23514', meldung: version },
      'anderer SHA-256',
    );
    await dbAbgewiesen(
      binden(d, { ...abholung(d), fibuAngenommenAm: new Date() }),
      {
        sqlState: '23514',
        meldung: 'fibu_document_reference: eine neue Bindung ist weder angenommen noch freigegeben',
      },
      'schon angenommen',
    );
    await dbAbgewiesen(
      binden(d, { ...abholung(d), fibuAbholungId: null }),
      {
        sqlState: '23514',
        meldung: /violates check constraint "fibu_document_reference_subject_check"/,
      },
      'Abholung ohne Abhol-ID',
    );
    await dbAbgewiesen(
      binden(d, { ...beleg(d), fibuQuelle: 'EXPORT' }),
      {
        sqlState: '23514',
        meldung: /violates check constraint "fibu_document_reference_subject_check"/,
      },
      'Beleg mit Quelle',
    );
    await dbAbgewiesen(
      binden(d, { ...abholung(d), fibuAblageklasse: 'rechnung' }),
      {
        sqlState: '23514',
        meldung: /violates check constraint "fibu_document_reference_code_check"/,
      },
      'Ablageklasse nicht als Code',
    );
  });

  it('FP-A9-15: die gemeinsame Liste der ausgeschlossenen Klassifikationen entspricht beiden Triggern', async () => {
    const klassen = Object.values(DocumentClassification);
    const nichtBindbar: string[] = [];
    const gesperrt: string[] = [];
    const abgewiesen = (aufruf: PromiseLike<unknown>, sqlState: string, meldung: string) =>
      aufruf.then(
        () => false,
        (fehler: unknown) => {
          erwarteDbFehler(fehler, { sqlState, meldung });
          return true;
        },
      );
    for (const classification of klassen) {
      const d = await dokument({ classification });
      if (await abgewiesen(binden(d), '23514', 'Dokument dieses Mandanten nicht verfügbar')) {
        nichtBindbar.push(classification);
      }
      // Wechsel aus einer zulässigen Klassifikation in diese.
      const g = await dokument({ classification: 'GENERAL' });
      await binden(g);
      const wechsel = alsOwner((tx) =>
        tx.document.update({ where: { id: g.id }, data: { classification } }),
      );
      if (await abgewiesen(wechsel, '23001', 'in fibu verknüpft, Umklassifizieren gesperrt')) {
        gesperrt.push(classification);
      }
    }
    expect(nichtBindbar.sort()).toEqual([...FIBU_BINDUNG_AUSGESCHLOSSEN].sort());
    expect(gesperrt.sort()).toEqual([...FIBU_BINDUNG_AUSGESCHLOSSEN].sort());
  });

  it('weist ein Paar aus Tenant und fremdem Mandanten ab', async () => {
    const d = await dokument();
    const data = { ...abholung(d), tenantId: fremderTenantId };
    await dbAbgewiesen(
      alsOwner((tx) => tx.fibuDocumentReference.create({ data })),
      { sqlState: '23514', meldung: 'Dokument dieses Mandanten nicht verfügbar' },
      'Wächter',
    );
    await dbAbgewiesen(
      alsOwner(async (tx) => {
        await tx.$executeRaw`ALTER TABLE public.fibu_document_reference DISABLE TRIGGER USER`;
        await tx.fibuDocumentReference.create({ data });
      }),
      { sqlState: '23503', constraint: 'fibu_document_reference_client_id_fkey' },
      'Fremdschlüssel allein',
    );
  });

  it('eine Bindung je Abholung und Tenant, auch nach der Freigabe; ein offener Beleg je Version', async () => {
    const d = await dokument();
    const daten = abholung(d);
    const id = await binden(d, daten);
    await freigeben(id);
    const e = await dokument();
    await dbAbgewiesen(
      binden(e, { ...abholung(e), fibuAbholungId: daten.fibuAbholungId }),
      { sqlState: '23505' },
      'zweite Bindung derselben Abholung',
    );
    const b = await dokument();
    await binden(b, beleg(b));
    await dbAbgewiesen(binden(b, beleg(b)), { sqlState: '23505' }, 'zweiter offener Beleg');
  });
});

describeWithDatabase('fibu_document_reference: Sperren am Dokument', () => {
  it('sperrt Soft-Delete, neue Version, Umklassifizieren und Mandantenwechsel, solange offen', async () => {
    const d = await dokument();
    const id = await binden(d);
    await erwarteSperre(
      imTenant((tx) =>
        tx.document.update({ where: { id: d.id }, data: { deletedAt: new Date() } }),
      ),
      'document: in fibu verknüpft, Löschen gesperrt',
      'Soft-Delete (App-Rolle)',
    );
    await erwarteSperre(
      owner.documentVersion.create({
        data: {
          documentId: d.id,
          versionNo: 2,
          storageBucket: 'gobd',
          storageKey: `tenants/${tenantId}/gobd/2026/12/${d.id}-2.bin`,
          storageVersionId: 'v2',
          sha256: Buffer.alloc(32, 0x02),
          sizeBytes: 9n,
          immutable: true,
          scanStatus: 'CLEAN',
          scanCompletedAt: new Date(),
          createdById: staffId,
        },
      }),
      'document_version: in fibu verknüpft, neue Version gesperrt',
      'neue Version (Owner)',
    );
    await erwarteSperre(
      alsOwner((tx) =>
        tx.document.update({ where: { id: d.id }, data: { classification: 'GWG_EVIDENCE' } }),
      ),
      'document: in fibu verknüpft, Umklassifizieren gesperrt',
      'GwG-Beleg (Owner)',
    );
    await erwarteSperre(
      alsOwner((tx) =>
        tx.document.update({ where: { id: d.id }, data: { requiresPayrollAccess: true } }),
      ),
      'document: in fibu verknüpft, Umklassifizieren gesperrt',
      'Lohnbezug (Owner)',
    );
    await erwarteSperre(
      alsOwner((tx) =>
        tx.document.update({ where: { id: d.id }, data: { clientId: andererClientId } }),
      ),
      'document: in fibu verknüpft, Mandantenwechsel gesperrt',
      'Mandantenwechsel (Owner)',
    );
    // Andere Umklassifizierungen (etwa innerhalb der GoBD-Stufe) bleiben möglich.
    await imTenant((tx) =>
      tx.document.update({ where: { id: d.id }, data: { classification: 'GOBD_TAX' } }),
    );
    // Nach der Freigabe gilt die Sperre nicht mehr.
    await freigeben(id);
    await imTenant((tx) =>
      tx.document.update({ where: { id: d.id }, data: { deletedAt: new Date() } }),
    );
  });
});

describeWithDatabase('fibu_document_reference: Unveränderlichkeit, Freigabe, Löschen, RLS', () => {
  it('Bezug und Inhalt unveränderlich, Annahme einmal und nur offen, Freigabe endgültig und mit Grund', async () => {
    const d = await dokument();
    const id = await binden(d);
    const aendern = (data: PrismaTypen.FibuDocumentReferenceUncheckedUpdateInput) =>
      imTenant((tx) => tx.fibuDocumentReference.update({ where: { id }, data }));
    await dbAbgewiesen(aendern({ fibuAblageklasse: 'EXPORT_DATEV' }), {
      sqlState: '23514',
      meldung: 'fibu_document_reference: Bezug und Inhalt sind unveränderlich',
    });
    await aendern({ fibuAngenommenAm: new Date() });
    await dbAbgewiesen(aendern({ fibuAngenommenAm: new Date(Date.now() + 1000) }), {
      sqlState: '23514',
      meldung:
        'fibu_document_reference: die Annahme durch fibu wird nur einmal und nur offen gesetzt',
    });
    await dbAbgewiesen(aendern({ releasedAt: new Date(), releasedBy: staffId }), {
      sqlState: '23514',
      meldung: /violates check constraint "fibu_document_reference_release_check"/,
    });
    await dbAbgewiesen(
      aendern({ releasedAt: new Date(), releasedBy: staffId, releaseReason: 'VERWORFEN' }),
      {
        sqlState: '23514',
        meldung: /violates check constraint "fibu_document_reference_release_check"/,
      },
    );
    await aendern({ releasedAt: new Date(), releasedBy: staffId, releaseReason: 'ENTFERNT' });
    await dbAbgewiesen(aendern({ releaseReason: 'NICHT_ANGENOMMEN' }), {
      sqlState: '23514',
      meldung: 'fibu_document_reference: eine Freigabe ist endgültig',
    });
    const e = await dokument();
    const offen = await binden(e);
    await freigeben(offen);
    await dbAbgewiesen(
      imTenant((tx) =>
        tx.fibuDocumentReference.update({
          where: { id: offen },
          data: { fibuAngenommenAm: new Date() },
        }),
      ),
      {
        sqlState: '23514',
        meldung:
          'fibu_document_reference: die Annahme durch fibu wird nur einmal und nur offen gesetzt',
      },
      'Annahme nach Freigabe',
    );
  });

  it('FP-A9-10: Urheber unveränderlich; Stand der Übergabe nur für Belege und nur stimmig', async () => {
    const d = await dokument();
    const id = await binden(d, { ...beleg(d), vonArt: 'MANDANT', vonId: randomUUID() });
    const aendern = (data: PrismaTypen.FibuDocumentReferenceUncheckedUpdateInput, ziel = id) =>
      imTenant((tx) => tx.fibuDocumentReference.update({ where: { id: ziel }, data }));
    for (const data of [{ vonArt: 'KANZLEI' }, { vonId: randomUUID() }]) {
      await dbAbgewiesen(aendern(data), {
        sqlState: '23514',
        meldung: 'fibu_document_reference: Bezug und Inhalt sind unveränderlich',
      });
    }
    const stand = {
      uebergabeGrund: 'DIENST',
      uebergabeVersuche: 2,
      uebergabeVersuchtAm: new Date(),
    };
    const uebergabe = {
      sqlState: '23514',
      meldung: /violates check constraint "fibu_document_reference_uebergabe_check"/,
    };
    const geprueft = {
      sqlState: '23514',
      meldung: /violates check constraint "fibu_document_reference_geprueft_check"/,
    };
    await dbAbgewiesen(aendern({ ...stand, uebergabeVersuche: 0 }), uebergabe);
    await dbAbgewiesen(aendern({ ...stand, uebergabeVersuchtAm: null }), uebergabe);
    await dbAbgewiesen(aendern({ uebergabeVersuche: 1 }), uebergabe);
    // Nur ein fester Code, nie ein Text (Meldungen können Inhalte tragen).
    await dbAbgewiesen(aendern({ ...stand, uebergabeGrund: 'fibu antwortet nicht' }), uebergabe);
    await dbAbgewiesen(aendern({ fibuGeprueftAm: new Date() }), geprueft);
    await aendern(stand);
    await aendern({ fibuAngenommenAm: new Date(), uebergabeGrund: null, uebergabeVersuche: 0 });
    await aendern({ fibuGeprueftAm: new Date() });
    await aendern({ fibuGeprueftAm: null });

    const e = await dokument();
    const abgeholt = await binden(e);
    await dbAbgewiesen(aendern(stand, abgeholt), uebergabe);
    const f = await dokument();
    await dbAbgewiesen(
      binden(f, { ...abholung(f), vonArt: 'MANDANT', vonId: randomUUID() }),
      {
        sqlState: '23514',
        meldung: /violates check constraint "fibu_document_reference_urheber_check"/,
      },
      'Urheber an einer Abholung',
    );
  });

  it('FP-A9-10: erledigt nur nach einer Ablehnung und mit Person, angefordert nur für Belege', async () => {
    const d = await dokument();
    const id = await binden(d, { ...beleg(d), vonArt: 'MANDANT', vonId: randomUUID() });
    const aendern = (data: PrismaTypen.FibuDocumentReferenceUncheckedUpdateInput, ziel = id) =>
      imTenant((tx) => tx.fibuDocumentReference.update({ where: { id: ziel }, data }));
    const erledigt = {
      sqlState: '23514',
      meldung: /violates check constraint "fibu_document_reference_erledigt_check"/,
    };
    const vermerk = { erledigtAm: new Date(), erledigtVon: staffId };
    await dbAbgewiesen(aendern(vermerk), erledigt, 'offene Bindung');
    await aendern({ uebergabeAngefordertAm: new Date() });
    await aendern({
      releasedAt: new Date(),
      releasedBy: staffId,
      releaseReason: 'NICHT_ANGENOMMEN',
    });
    await dbAbgewiesen(aendern({ ...vermerk, erledigtVon: null }), erledigt, 'ohne Person');
    await aendern(vermerk);

    const e = await dokument();
    const abgeholt = await binden(e);
    await dbAbgewiesen(aendern({ uebergabeAngefordertAm: new Date() }, abgeholt), {
      sqlState: '23514',
      meldung: /violates check constraint "fibu_document_reference_angefordert_check"/,
    });
  });

  it('FP-A7-17: Ergebnis laut fibu nur nach der Annahme und nur stimmig; damit auch erledigt möglich', async () => {
    const d = await dokument();
    const id = await binden(d, { ...beleg(d), vonArt: 'MANDANT', vonId: randomUUID() });
    const aendern = (data: PrismaTypen.FibuDocumentReferenceUncheckedUpdateInput, ziel = id) =>
      imTenant((tx) => tx.fibuDocumentReference.update({ where: { id: ziel }, data }));
    const ergebnis = {
      sqlState: '23514',
      meldung: /violates check constraint "fibu_document_reference_ergebnis_check"/,
    };
    const erledigt = {
      sqlState: '23514',
      meldung: /violates check constraint "fibu_document_reference_erledigt_check"/,
    };
    const vermerk = { erledigtAm: new Date(), erledigtVon: staffId };
    const auszug = { uebergabeZweck: 'KONTOAUSZUG', uebergabeAbgewiesen: 'MEHRERE_KONTEN' };
    await dbAbgewiesen(aendern(auszug), ergebnis, 'vor der Annahme');
    await aendern({ fibuAngenommenAm: new Date(), uebergabeZweck: 'TAXONE_EINGANG' });
    await dbAbgewiesen(aendern(vermerk), erledigt, 'angenommen, nichts zu erledigen');
    await dbAbgewiesen(aendern({ uebergabeAbgewiesen: 'UNLESBAR' }), ergebnis, 'kein Kontoauszug');
    await dbAbgewiesen(aendern({ ...auszug, uebergabeAbgewiesen: 'zu groß' }), ergebnis, 'Text');
    await dbAbgewiesen(aendern({ uebergabeZweck: 'RECHNUNG' }), ergebnis, 'unbekannter Zweck');
    await dbAbgewiesen(
      aendern({ uebergabeZweck: null, uebergabeHinweis: 'x' }),
      ergebnis,
      'Hinweis ohne Zweck',
    );
    for (const text of ['', 'x'.repeat(501)]) {
      await dbAbgewiesen(aendern({ uebergabeHinweis: text }), ergebnis, 'Länge des Hinweises');
    }
    await aendern({ ...auszug, uebergabeHinweis: 'ä'.repeat(500) });
    await dbAbgewiesen(aendern({ ...vermerk, erledigtVon: null }), erledigt, 'ohne Person');
    await aendern(vermerk);
    await dbAbgewiesen(
      aendern({ uebergabeAbgewiesen: null, uebergabeHinweis: null }),
      erledigt,
      'Vermerk ohne Anlass',
    );
    await aendern({ uebergabeAbgewiesen: null });

    const e = await dokument();
    const abgeholt = await binden(e);
    await aendern({ fibuAngenommenAm: new Date() }, abgeholt);
    await dbAbgewiesen(aendern({ uebergabeZweck: 'KONTOAUSZUG' }, abgeholt), ergebnis, 'Abholung');
  });

  it('nie gelöscht: App-Rolle ohne Recht, Owner per Trigger', async () => {
    const d = await dokument();
    const id = await binden(d);
    await dbAbgewiesen(
      imTenant((tx) => tx.$executeRaw`DELETE FROM fibu_document_reference WHERE id = ${id}::uuid`),
      { sqlState: '42501' },
      'App-Rolle',
    );
    await dbAbgewiesen(
      owner.$executeRaw`DELETE FROM fibu_document_reference WHERE id = ${id}::uuid`,
      {
        sqlState: '23001',
        meldung: 'fibu_document_reference: eine Bindung wird nie gelöscht, nur freigegeben',
      },
      'Owner',
    );
  });

  it('RLS: ein anderer Tenant sieht und bindet nichts', async () => {
    const d = await dokument();
    const id = await binden(d);
    const fremd = await imTenant(
      (tx) => tx.fibuDocumentReference.findMany({ where: { id } }),
      fremderTenantId,
    );
    expect(fremd).toEqual([]);
    await dbAbgewiesen(
      imTenant((tx) => tx.fibuDocumentReference.create({ data: abholung(d) }), fremderTenantId),
      {
        sqlState: '23503',
        meldung: 'Verweis fibu_document_reference.document_id nicht vorhanden oder ohne Zugriff.',
      },
      'Anlegen für einen anderen Tenant',
    );
  });
});

describeWithDatabase('fibu_systemakteur und fibu_abholung (Owner-only)', () => {
  it('Systemakteur: feste ID, unveränderlich, für die App-Rolle unsichtbar', async () => {
    const zeile = await owner.fibuSystemakteur.create({ data: { tenantId } });
    await dbAbgewiesen(
      owner.fibuSystemakteur.update({ where: { tenantId }, data: { akteurId: randomUUID() } }),
      {
        sqlState: '23001',
        meldung:
          'FIBU_SYSTEMAKTEUR_UNVERAENDERLICH: Der Systemakteur eines Tenants ist unveränderlich.',
      },
    );
    await owner.fibuSystemakteur.update({
      where: { tenantId },
      data: { laufHalter: randomUUID(), laufBis: new Date(Date.now() + 60_000) },
    });
    await dbAbgewiesen(
      owner.fibuSystemakteur.update({ where: { tenantId }, data: { laufHalter: null } }),
      { sqlState: '23514', meldung: /violates check constraint "fibu_systemakteur_lauf_check"/ },
    );
    await dbAbgewiesen(
      imTenant((tx) => tx.fibuSystemakteur.findMany()),
      { sqlState: '42501' },
      'App-Rolle',
    );
    expect(zeile.akteurId).not.toBe(tenantId);
  });

  it('Abholstand: Gründe, Bindung einmal, Endzustände, keine Rechte der App-Rolle', async () => {
    const d = await dokument();
    const referenz = await binden(d);
    const abholungId = randomUUID();
    const zeile = await owner.fibuAbholung.create({
      data: {
        tenantId,
        abholungId,
        art: 'DATEI',
        status: 'ZURUECKGESTELLT',
        grund: 'MANDANT_UNBEKANNT',
      },
    });
    // Eine unbekannte Ablageklasse ist eine endgültige Abweisung (an fibu
    // gemeldet), kein Zurückstellen mehr.
    await dbAbgewiesen(
      owner.fibuAbholung.create({
        data: {
          tenantId,
          abholungId: randomUUID(),
          art: 'DATEI',
          status: 'ZURUECKGESTELLT',
          grund: 'ABLAGEKLASSE_UNBEKANNT',
        },
      }),
      { sqlState: '23514', meldung: /violates check constraint "fibu_abholung_grund_check"/ },
      'unbekannte Klasse nur abgewiesen',
    );
    await dbAbgewiesen(
      owner.fibuAbholung.create({
        data: {
          tenantId,
          abholungId,
          art: 'DATEI',
          status: 'ZURUECKGESTELLT',
          grund: 'MANDANT_INAKTIV',
        },
      }),
      { sqlState: '23505' },
      'zweite Zeile derselben Abholung',
    );
    await dbAbgewiesen(
      owner.fibuAbholung.update({ where: { id: zeile.id }, data: { grund: 'VIRUS' } }),
      { sqlState: '23514', meldung: /violates check constraint "fibu_abholung_grund_check"/ },
      'Grund passt nicht zum Status',
    );
    await dbAbgewiesen(
      owner.fibuAbholung.update({
        where: { id: zeile.id },
        data: { status: 'ABGELEGT', grund: null },
      }),
      { sqlState: '23514', meldung: /violates check constraint "fibu_abholung_bindung_check"/ },
      'abgelegt ohne Bindung',
    );
    await owner.fibuAbholung.update({
      where: { id: zeile.id },
      data: { status: 'ABGELEGT', grund: null, documentReferenceId: referenz },
    });
    await dbAbgewiesen(
      owner.fibuAbholung.update({
        where: { id: zeile.id },
        data: { status: 'ZURUECKGESTELLT', grund: 'MANDANT_INAKTIV', documentReferenceId: null },
      }),
      { sqlState: '23001', meldung: /^FIBU_ABHOLUNG_BINDUNG: / },
      'Bindung zurücknehmen',
    );
    await dbAbgewiesen(
      owner.fibuAbholung.update({
        where: { id: zeile.id },
        data: { status: 'ABGEWIESEN', grund: 'VIRUS' },
      }),
      { sqlState: '23001', meldung: /^FIBU_ABHOLUNG_ABGELEGT: / },
      'abgelegt endet nur mit der Antwort von fibu',
    );
    await owner.fibuAbholung.update({
      where: { id: zeile.id },
      data: { status: 'BESTAETIGT', bestaetigtAm: new Date() },
    });
    await dbAbgewiesen(
      owner.fibuAbholung.update({
        where: { id: zeile.id },
        data: { status: 'ABGEWIESEN', grund: 'BESTAETIGUNG_ABGELEHNT', bestaetigtAm: null },
      }),
      { sqlState: '23001', meldung: /^FIBU_ABHOLUNG_ABGESCHLOSSEN: / },
      'Endzustand',
    );
    await dbAbgewiesen(
      owner.fibuAbholung.update({ where: { id: zeile.id }, data: { abholungId: randomUUID() } }),
      { sqlState: '23001', meldung: /^FIBU_ABHOLUNG_UNVERAENDERLICH: / },
      'Abhol-ID',
    );
    await dbAbgewiesen(
      imTenant((tx) => tx.fibuAbholung.findMany()),
      { sqlState: '42501' },
      'App-Rolle',
    );
  });
});
