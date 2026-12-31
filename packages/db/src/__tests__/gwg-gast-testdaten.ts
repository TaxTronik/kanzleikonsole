// Testdaten für die GwG-Selbstauskunft als Gast der Datenbank (GWG-SELF-ONBOARDING-001): Kanzlei,
// Mandant, Prüfentwurf und Einladung. Der Gast selbst ist die Anmeldung taxtronik_portal mit dem
// Hash seines Tokens. Die Kanzleien bleiben in der Wegwerf-Datenbank, das Protokoll ist
// append-only.
import { randomBytes, randomUUID } from 'node:crypto';
import type { Prisma as PrismaTypes } from '@prisma/client';
import { Prisma, PrismaClient } from '../prisma-client';
import { createPostgresAdapter, optionalDatabaseUrl } from '../prisma-adapter';
import { buildAppClient } from '../app-client';
import { portalClient, rollenUrl } from '../testing/portalanmeldung';
import type { TxClient } from '../tenant-context';

export const owner = new PrismaClient({
  adapter: createPostgresAdapter(optionalDatabaseUrl(process.env['DATABASE_URL'])),
});
export const portal = portalClient();
/** Anmeldung, solange ein Prozess Kanzlei und Portal bedient (`TAXTRONIK_PROZESS=alle`). */
export const gemeinsam = buildAppClient({ DATABASE_APP_URL: rollenUrl('taxtronik_app') });

export const trennen = () =>
  Promise.all([owner, portal, gemeinsam].map((client) => client.$disconnect()));

/** Hash eines Tokens; die Datenbank kennt nur ihn. */
export const neuerHash = () => randomBytes(32).toString('hex');

export const setzeToken = (tx: TxClient, tokenHash: string) =>
  tx.$queryRaw`SELECT set_config('app.current_gwg_token_hash', ${tokenHash}, true)`;

/** Eine Transaktion des Portalprozesses; ohne Hash ganz ohne Kontext. */
export function alsGast<T>(
  tokenHash: string | null,
  work: (tx: TxClient) => Promise<T>,
  anmeldung = portal,
): Promise<T> {
  return anmeldung.$transaction(async (tx) => {
    if (tokenHash !== null) await setzeToken(tx, tokenHash);
    return work(tx);
  });
}

async function wert<T>(tx: TxClient, ausdruck: PrismaTypes.Sql): Promise<T> {
  const [zeile] = await tx.$queryRaw<Array<{ wert: T }>>`SELECT ${ausdruck} AS wert`;
  return zeile!.wert;
}

export interface Upload {
  documentId: string;
  versionId: string;
  key: string;
}

export interface UploadAngaben {
  fileName: string;
  mimeType: string;
  reportedMimeType: string;
  kind: string;
  personName: string | null;
  key: string;
  sha256: Uint8Array<ArrayBuffer>;
  size: bigint;
  pages: number | null;
}

type Json = Record<string, unknown>;

/** Alle Funktionen, die der Portalprozess mit einem Einladungstoken aufrufen kann. */
export const gast = {
  gwg_guest_open: (tx: TxClient) => wert<Json | null>(tx, Prisma.sql`app.gwg_guest_open()`),
  gwg_guest_invite: (tx: TxClient, checkBinding: boolean | null = true) =>
    wert<Json | null>(tx, Prisma.sql`app.gwg_guest_invite(${checkBinding}::boolean)`),
  gwg_guest_privacy: (tx: TxClient) => wert<Json | null>(tx, Prisma.sql`app.gwg_guest_privacy()`),
  gwg_guest_draft: (tx: TxClient) => wert<Json | null>(tx, Prisma.sql`app.gwg_guest_draft()`),
  gwg_guest_draft_save: (tx: TxClient, expected: number, payload: Json) =>
    wert<Json | null>(
      tx,
      Prisma.sql`app.gwg_guest_draft_save(${expected}::integer, ${JSON.stringify(payload)}::jsonb)`,
    ),
  gwg_guest_identity_source: (tx: TxClient, documentId: string, view = true) =>
    wert<Json | null>(
      tx,
      Prisma.sql`app.gwg_guest_identity_source(${documentId}::uuid, ${view}::boolean)`,
    ),
  gwg_guest_upload: (tx: TxClient, u: UploadAngaben) =>
    wert<{ documentId: string; versionId: string } | null>(
      tx,
      Prisma.sql`app.gwg_guest_upload(${u.fileName}::text, ${u.mimeType}::text,
        ${u.reportedMimeType}::text, ${u.kind}::text, ${u.personName}::text, ${u.key}::text,
        ${u.sha256}::bytea, ${u.size}::bigint, ${u.pages}::integer)`,
    ),
  gwg_guest_discard: (tx: TxClient, documentId: string) =>
    wert<string>(tx, Prisma.sql`app.gwg_guest_discard(${documentId}::uuid)`),
  gwg_guest_submit: (tx: TxClient, submission: Json) =>
    wert<Json>(
      tx,
      Prisma.sql`app.gwg_guest_submit(${JSON.stringify(submission)}::jsonb, '192.0.2.1'::inet,
        'Testbrowser')`,
    ),
};

/** Kennung, die der Objektspeicher dem Worker zu einem Upload meldet. */
export const fassungImSpeicher = (upload: Pick<Upload, 'versionId'>) =>
  `fassung-${upload.versionId}`;

export interface Mandant {
  tenantId: string;
  staffId: string;
  clientId: string;
}

export async function neueKanzlei(): Promise<Omit<Mandant, 'clientId'>> {
  const { id: tenantId } = await owner.tenant.create({
    data: { slug: `gwg-gast-${randomUUID()}`, name: 'Musterkanzlei' },
  });
  const { id: staffId } = await owner.staffUser.create({
    data: {
      tenantId,
      email: `${randomUUID()}@example.test`,
      fullName: 'Erika Beispiel',
      passwordHash: 'synthetic',
      isProfessional: true,
    },
  });
  return { tenantId, staffId };
}

export async function neuerMandant(
  kanzlei: Omit<Mandant, 'clientId'>,
  felder: Partial<PrismaTypes.ClientUncheckedCreateInput> = {},
): Promise<Mandant> {
  const { tenantId, staffId } = kanzlei;
  const { id: clientId } = await owner.client.create({
    data: {
      tenantId,
      kind: 'JURPERS',
      name: 'Beispiel GmbH',
      responsibilities: { create: { staffId, role: 'BERUFSTRAEGER' } },
      ...felder,
    },
  });
  return { tenantId, staffId, clientId };
}

export async function neuePruefung(
  mandant: Mandant,
  felder: Partial<PrismaTypes.GwgCheckUncheckedCreateInput> = {},
): Promise<string> {
  const { tenantId, clientId } = mandant;
  return (await owner.gwgCheck.create({ data: { tenantId, clientId, ...felder } })).id;
}

export interface Einladung extends Mandant {
  id: string;
  tokenHash: string;
  checkId: string | null;
}

/** Offene Einladung, gebunden an den Prüfentwurf oder, ohne ihn, an den Stand des Mandanten. */
export async function neueEinladung(
  mandant: Mandant,
  checkId: string | null = null,
  felder: Partial<PrismaTypes.GwgOnboardingInviteUncheckedCreateInput> = {},
): Promise<Einladung> {
  const { tenantId, clientId, staffId } = mandant;
  const tokenHash = neuerHash();
  const [bindung] = await owner.$queryRaw<
    Array<{ mandant: string | null; pruefung: string | null }>
  >`
    SELECT CASE WHEN ${checkId}::uuid IS NULL
                THEN app.gwg_invite_client_revision(${clientId}::uuid) END AS mandant,
           app.gwg_invite_check_revision(${checkId}::uuid) AS pruefung`;
  const { id } = await owner.gwgOnboardingInvite.create({
    data: {
      tenantId,
      clientId,
      inviteEmail: `${randomUUID()}@example.test`,
      inviteName: 'Anna Muster',
      tokenHash,
      expiresAt: new Date('2099-01-01T00:00:00.000Z'),
      gwgCheckId: checkId,
      boundCheckRevision: bindung!.pruefung,
      boundClientRevision: bindung!.mandant,
      createdByStaff: staffId,
      ...felder,
    },
  });
  return { ...mandant, id, tokenHash, checkId };
}

/** Neue Kanzlei mit einem Mandanten und einer offenen Einladung; `gebunden` mit Prüfentwurf. */
export async function eingeladen(gebunden = false): Promise<Einladung> {
  const mandant = await neuerMandant(await neueKanzlei());
  return neueEinladung(mandant, gebunden ? await neuePruefung(mandant) : null);
}

export const uploadAngaben = (
  einladung: Pick<Einladung, 'tenantId'>,
  felder: Partial<UploadAngaben> = {},
): UploadAngaben => ({
  fileName: 'ausweis.png',
  mimeType: 'image/png',
  reportedMimeType: 'image/png',
  kind: 'ID_DOCUMENT',
  personName: null,
  key: `tenants/${einladung.tenantId}/gwg/2026/07/${randomUUID()}.bin`,
  sha256: randomBytes(32),
  size: 8n,
  pages: null,
  ...felder,
});

/** Eingetragener Upload, dessen Virenprüfung noch läuft. */
export async function ungeprueft(
  einladung: Einladung,
  felder: Partial<UploadAngaben> = {},
): Promise<Upload> {
  const angaben = uploadAngaben(einladung, felder);
  const upload = await alsGast(einladung.tokenHash, (tx) => gast.gwg_guest_upload(tx, angaben));
  if (!upload) throw new Error('Die Einladung ist nicht offen.');
  return { ...upload, key: angaben.key };
}

/** Upload, den der Worker geprüft und mit seiner Frist abgelegt hat. */
export async function hochladen(
  einladung: Einladung,
  felder: Partial<UploadAngaben> = {},
): Promise<Upload> {
  const upload = await ungeprueft(einladung, felder);
  await owner.$executeRaw`
    WITH fassung AS (
      UPDATE document_version
         SET scan_status = 'CLEAN', scan_completed_at = clock_timestamp() AT TIME ZONE 'UTC',
             storage_version_id = ${fassungImSpeicher(upload)}, immutable = TRUE
       WHERE id = ${upload.versionId}::uuid
      RETURNING document_id)
    UPDATE document
       SET retention_until = app.retention_until_from_utc(clock_timestamp() AT TIME ZONE 'UTC', 5)
      FROM fassung WHERE document.id = fassung.document_id`;
  return upload;
}

/** Alles, was ein Gast an einem Mandanten verändern könnte. */
export async function bestand(mandant: Pick<Mandant, 'tenantId' | 'clientId'>): Promise<unknown> {
  const { tenantId, clientId } = mandant;
  const [zeile] = await owner.$queryRaw<Array<{ bestand: unknown }>>`
    SELECT jsonb_build_object(
      'mandant', (SELECT to_jsonb(m) FROM client m WHERE m.id = ${clientId}::uuid),
      'einladungen', (SELECT jsonb_agg(to_jsonb(e) ORDER BY e.id) FROM gwg_onboarding_invite e
                       WHERE e.client_id = ${clientId}::uuid),
      'zwischenstaende', (SELECT jsonb_agg(to_jsonb(z) ORDER BY z.invite_id)
                            FROM gwg_onboarding_draft z WHERE z.tenant_id = ${tenantId}::uuid),
      'dokumente', (SELECT jsonb_agg(to_jsonb(d) ORDER BY d.id) FROM document d
                     WHERE d.client_id = ${clientId}::uuid),
      'fassungen', (SELECT jsonb_agg(to_jsonb(v) ORDER BY v.id) FROM document_version v
                      JOIN document d ON d.id = v.document_id WHERE d.client_id = ${clientId}::uuid),
      'ordner', (SELECT count(*) FROM document_folder o WHERE o.client_id = ${clientId}::uuid),
      'pruefungen', (SELECT jsonb_agg(to_jsonb(p) ORDER BY p.id) FROM gwg_check p
                      WHERE p.client_id = ${clientId}::uuid),
      'personen', (SELECT jsonb_agg(to_jsonb(b) ORDER BY b.id) FROM gwg_beneficial_owner b
                     JOIN gwg_check p ON p.id = b.gwg_check_id WHERE p.client_id = ${clientId}::uuid),
      'nachweise', (SELECT jsonb_agg(to_jsonb(n) ORDER BY n.id) FROM gwg_id_document n
                      JOIN gwg_check p ON p.id = n.gwg_check_id WHERE p.client_id = ${clientId}::uuid),
      'einwilligungen', (SELECT count(*) FROM client_consent c WHERE c.client_id = ${clientId}::uuid),
      'hinweise', (SELECT count(*) FROM notification h WHERE h.tenant_id = ${tenantId}::uuid),
      'protokoll', (SELECT count(*) FROM audit_log a WHERE a.tenant_id = ${tenantId}::uuid)
    ) AS bestand`;
  return zeile!.bestand;
}

/** Gewählter Ausschnitt einer Ausweisseite; ohne Angaben das ganze Bild auf Seite 1. */
export const ansicht = (upload: Upload, side: 'front' | 'back', felder: Json = {}): Json => ({
  side,
  versionId: upload.versionId,
  page: 1,
  x: 0,
  y: 0,
  width: 1,
  height: 1,
  rotation: 0,
  ...felder,
});

export const ausweis = (vorn: Upload, hinten: Upload, felder: Json = {}): Json => ({
  type: 'PERSONALAUSWEIS',
  number: 'L01X00T47',
  issuedBy: 'Stadt Berlin',
  issueDate: '2024-01-15',
  expiryDate: '2034-01-14',
  front: { documentId: vorn.documentId, view: ansicht(vorn, 'front') },
  back: { documentId: hinten.documentId, view: ansicht(hinten, 'back') },
  ...felder,
});

export const berechtigt = (identity: Json, felder: Json = {}): Json => ({
  localId: 'neu-1',
  fullName: 'Max Muster',
  birthDate: '1980-01-02',
  birthPlace: 'Berlin',
  nationality: 'deutsch',
  residence: 'Musterstraße 1, 10115 Berlin, DE',
  ownershipPct: '100',
  shareNote: null,
  isPep: false,
  identityAssistedFields: [],
  identity,
  ...felder,
});

export const vertretung = (felder: Json = {}): Json => ({
  localId: 'neu-2',
  fullName: 'Max Muster',
  linkedOwnerLocalId: 'neu-1',
  identityAssistedFields: [],
  identity: null,
  ...felder,
});

export interface Einreichung extends Json {
  owners: Json[];
  representatives: Json[];
  extraDocuments: Json[];
}

/** Vollständige Einreichung eines Rechtsträgers mit einer Person in beiden Rollen. */
export async function einreichung(
  einladung: Einladung,
  felder: Partial<Einreichung> = {},
): Promise<Einreichung> {
  const owners = felder.owners ?? [
    berechtigt(ausweis(await hochladen(einladung), await hochladen(einladung))),
  ];
  const extraDocuments = felder.extraDocuments ?? [
    {
      documentId: (await hochladen(einladung, { kind: 'EXTRA' })).documentId,
      type: 'GESELLSCHAFTSVERTRAG',
    },
  ];
  return {
    draftRevision: 0,
    ignoredDraftRevision: null,
    master: {
      name: 'Beispiel GmbH',
      street: 'Musterstraße 1',
      postalCode: '10115',
      city: 'Berlin',
      countryIso: 'DE',
    },
    noRegisterEntry: true,
    representatives: [vertretung()],
    pageCounts: {},
    ...felder,
    owners,
    extraDocuments,
  };
}

/** Wie der Portalprozess: Einwilligung zur eben gelesenen Fassung, dann die Einreichung. */
export async function einreichenTx(
  tx: TxClient,
  submission: Json,
  consent: Json = {},
): Promise<Json> {
  const hinweis = await gast.gwg_guest_privacy(tx);
  return gast.gwg_guest_submit(tx, {
    ...submission,
    consent: {
      noticeVersion: 1,
      noticeSnapshot: 'Hinweis der Musterkanzlei',
      selections: { newsletter: false },
      grantedCount: 0,
      signedByName: 'Anna Muster',
      displayRevision: '0'.repeat(64),
      sourceRevision: hinweis?.['revision'] ?? null,
      ...consent,
    },
  });
}

export const einreichen = (
  einladung: Pick<Einladung, 'tokenHash'>,
  submission: Json,
  consent?: Json,
) => alsGast(einladung.tokenHash, (tx) => einreichenTx(tx, submission, consent));
