// =============================================================================
// Nachweise einer Kontrolldurchführung ↔ Dokumente der kanzleikonsole
// (TCMS Stufe 3, Bereich C; Fachkatalog TCMS-NACHWEIS-001).
//
// Das Tax-CMS speichert zu einem Nachweis nur einen Verweis
// (`NachweisVerweisSchema`: Dokument-ID, Dateiname, MIME-Typ, Größe,
// SHA-256). Diese Datei bildet ihn ausschließlich aus der GESPEICHERTEN
// neuesten Version eines Dokuments genau dieses Mandanten – nie aus
// Formularangaben – und führt die Verknüpfung `tcms_document_reference`, die
// Löschen und neue Versionen des Dokuments sperrt, solange der Nachweis
// verweist:
//
//   anlegen   in einer Tenant-Transaktion VOR dem Dienstaufruf (Dokumentzeile
//             geteilt gesperrt; ein paralleles Soft-Delete wartet bzw. lässt
//             das Anlegen scheitern). Beim Hochladen in der Commit-Transaktion
//             des Dokuments.
//   bestätigen  nach Annahme durch den Dienst: Nachweis-ID setzen.
//   freigeben   nach eindeutiger Ablehnung („nicht angehängt“) bzw. nach
//             Entfernen im Tax-CMS („entfernt“). Bei offenem Ausgang bleibt die
//             Verknüpfung bestehen (im Zweifel schützen).
//
// Anlagen einer Ereignismeldung aus dem Portal (TCMS s7, Integration) sind im
// Tax-CMS ebenso Verweise (`AnlageVerweisSchema`: Dokument-ID, SHA-256) und
// werden genauso gebunden (`tcms_subject = 'EVENT'`):
//
//   anlegen   in der Commit-Transaktion der Ablage, bevor die Meldung den
//             Dienst erreicht (Ereignis-ID noch leer), mit dem
//             Idempotenzschlüssel des Meldevorgangs.
//   zuordnen  nach Annahme der Meldung: Ereignis-ID setzen (höchstens einmal;
//             über den Schlüssel, server/tcms/portal/meldevorgang.ts).
//   freigeben nach eindeutiger Ablehnung der Meldung bzw. wenn die Meldung
//             den Dienst nie erreicht hat („nicht angehängt“) und nach dem
//             bestätigten Verwerfen des Ereignisses („verworfen“). Bei offenem
//             Ausgang bleibt die Verknüpfung bestehen (im Zweifel schützen).
//
// Die Sperrprüfung für Ablage und Versions-Route steht in ./sperre.ts (ohne
// schwere Importe).
// =============================================================================

import type { TenantContext, TxClient } from '@taxtronik/db';
import { documentVersionMime } from '@taxtronik/db/document-version-mime';
import { withTenantContext } from '@taxtronik/db/tenant-context';
import { isContactTransaction } from '@taxtronik/db/transaction-actor';
import {
  DF_MAX_NACHWEIS_BYTES,
  gueltigerNachweisDateiname,
  NachweisVerweisSchema,
  type NachweisVerweisEingabe,
} from '@taxtronik/tcms-contract';
import { isUuid } from '@/lib/uuid';
import { ActionError } from '@/server/actions/action-error';
import {
  documentVersionReadiness,
  isDocumentVersionReady,
  type DocumentVersionReadiness,
} from '@/server/documents/delivery-readiness';
import { filenameWithExtension } from '@/server/storage/preview-mime';
import { tcmsTextBereinigen } from '@/server/tcms/zeichen';
import { NACHWEIS_AUSGESCHLOSSEN } from './sperre';

// Seit RT3B-K-01 in sperre.ts (auch die Umklassifizierung der Ablage braucht sie).
export { NACHWEIS_AUSGESCHLOSSEN };

const MIME = /^[a-z0-9][a-z0-9!#$&^_.+-]*\/[a-z0-9][a-z0-9!#$&^_.+-]*$/;

/** Das Dokument ist als Nachweis nicht verwendbar (fremd, gelöscht, ungescannt, ausgeschlossen). */
export class NachweisDokumentUnzulaessig extends ActionError {
  constructor() {
    super(
      'Dieses Dokument kann nicht als Nachweis verwendet werden. Möglich sind gescannte Dokumente dieses Mandanten ohne GwG-, Personal- oder Lohnbezug.',
    );
    this.name = 'NachweisDokumentUnzulaessig';
  }
}

export interface NachweisBezug {
  tenantId: string;
  mandantId: string;
  staffId: string;
}

/**
 * Wer eine Verknüpfung anlegt (`created_by`): die Kanzleiperson
 * (`staffId`) oder – für Anlagen einer Kontrollaufgabe aus dem Portal – der
 * Kontakt der Portal-Sitzung (`kontaktId`, Integration TCMS Stufe 3).
 */
export type NachweisVerknuepfer =
  NachweisBezug | (Pick<NachweisBezug, 'tenantId' | 'mandantId'> & { kontaktId: string });

/** Filter der wählbaren Dokumente eines Mandanten (ohne Versionsprüfung). */
export function nachweisDokumentFilter(tenantId: string, mandantId: string) {
  return {
    tenantId,
    clientId: mandantId,
    deletedAt: null,
    gwgDestroyedAt: null,
    gwgOnboardingInviteId: null,
    formSubmissionId: null,
    requiresPayrollAccess: false,
    classification: { notIn: [...NACHWEIS_AUSGESCHLOSSEN] },
  };
}

/** Dateiname des Verweises aus dem Titel der Ablage (mit Endung, ohne verbotene Zeichen). */
export function nachweisDateiname(titel: string, mime: string): string {
  // Zeichenregel des Vertrags, still (Dateiname aus der Ablage; TCMS s8).
  const sauber = tcmsTextBereinigen(filenameWithExtension(titel, mime), 'DATEINAME', 255);
  return gueltigerNachweisDateiname(sauber) ? sauber : 'Nachweis';
}

/** MIME-Typ des Verweises aus dem geprüften Typ des Dokuments. */
export function nachweisMime(mime: string): string {
  const klein = mime.trim().toLowerCase();
  return klein.length <= 127 && MIME.test(klein) ? klein : 'application/octet-stream';
}

export interface NachweisQuelle {
  verweis: NachweisVerweisEingabe;
  versionId: string;
  sha256: Uint8Array;
}

/**
 * Verweis aus der gespeicherten neuesten Version eines Dokuments genau dieses
 * Mandanten. Sperrt die Dokumentzeile geteilt (Soft-Delete serialisiert).
 */
export async function nachweisQuelleTx(
  tx: TxClient,
  bezug: Pick<NachweisBezug, 'tenantId' | 'mandantId'>,
  dokumentId: string,
): Promise<NachweisQuelle> {
  if (isContactTransaction(tx)) {
    // Ein Kontakt darf die Zeile nicht ändern und deshalb nicht selbst sperren.
    await tx.$queryRaw`SELECT app.portal_lock_document(${dokumentId}::uuid)::text`;
  } else {
    const gesperrt = await tx.$queryRaw<Array<{ id: string }>>`
      SELECT d.id
        FROM document d
       WHERE d.id = ${dokumentId}::uuid
         AND d.tenant_id = ${bezug.tenantId}::uuid
         AND d.client_id = ${bezug.mandantId}::uuid
         AND d.deleted_at IS NULL
       FOR SHARE OF d
    `;
    if (gesperrt.length !== 1) throw new NachweisDokumentUnzulaessig();
  }
  const dokument = await tx.document.findFirst({
    where: { id: dokumentId, ...nachweisDokumentFilter(bezug.tenantId, bezug.mandantId) },
    select: {
      id: true,
      title: true,
      mimeType: true,
      versions: {
        orderBy: { versionNo: 'desc' },
        take: 1,
        select: {
          id: true,
          mimeType: true,
          sha256: true,
          sizeBytes: true,
          scanStatus: true,
          scanCompletedAt: true,
        },
      },
    },
  });
  const version = dokument?.versions[0];
  if (!dokument || !version) throw new NachweisDokumentUnzulaessig();
  // Ein Kontakt bindet nur, was er eben hochgeladen hat; die Prüfung des Workers folgt.
  const stand = documentVersionReadiness(version);
  if (stand !== 'ready' && !(stand === 'scan_pending' && isContactTransaction(tx))) {
    throw new NachweisDokumentUnzulaessig();
  }
  const mime = documentVersionMime(dokument, version);
  const groesse = Number(version.sizeBytes);
  const verweis = NachweisVerweisSchema.safeParse({
    dokumentId: dokument.id.toLowerCase(),
    dateiname: nachweisDateiname(dokument.title, mime),
    mime: nachweisMime(mime),
    groesse: groesse >= 1 && groesse <= DF_MAX_NACHWEIS_BYTES ? groesse : 0,
    sha256: Buffer.from(version.sha256).toString('hex'),
  });
  if (!verweis.success) throw new NachweisDokumentUnzulaessig();
  return { verweis: verweis.data, versionId: version.id, sha256: version.sha256 };
}

/**
 * Legt die offene Verknüpfung VOR dem Dienstaufruf an und liefert den Verweis
 * für `nachweisAnhaengen`. Der Datenbank-Trigger prüft erneut (neueste
 * Version, Virenprüfung, Mandant, SHA-256).
 */
export async function nachweisVerknuepfenTx(
  tx: TxClient,
  bezug: NachweisVerknuepfer,
  dokumentId: string,
  durchfuehrungId: string,
): Promise<{ verknuepfungId: string; verweis: NachweisVerweisEingabe }> {
  const quelle = await nachweisQuelleTx(tx, bezug, dokumentId);
  const { id } = await tx.tcmsDocumentReference.create({
    data: {
      tenantId: bezug.tenantId,
      clientId: bezug.mandantId,
      documentId: quelle.verweis.dokumentId,
      documentVersionId: quelle.versionId,
      sha256: Buffer.from(quelle.sha256),
      tcmsSubject: 'EXECUTION',
      tcmsExecutionId: durchfuehrungId,
      createdBy: 'kontaktId' in bezug ? bezug.kontaktId : bezug.staffId,
    },
    select: { id: true },
  });
  return { verknuepfungId: id, verweis: quelle.verweis };
}

/**
 * Kontext für das, was das Tax-CMS bereits angenommen, abgelehnt oder entfernt hat. Die
 * Aktion hat den Zugriff auf den Mandanten vor dem Dienstaufruf geprüft. Wird er der
 * Person währenddessen entzogen, träfe ihr eigener Kontext keine Zeile, und das Dokument
 * bliebe gesperrt bzw. ohne Nachweis-ID, bis jemand die Durchführung öffnet (abgleich.ts).
 * Die handelnde Person steht weiter als Akteur im Kontext. Kontakte schreiben im eigenen.
 */
function nachfuehrKontext(ctx: TenantContext): TenantContext {
  return ctx.actorType === 'STAFF' ? { ...ctx, actorType: 'SYSTEM' } : ctx;
}

/** Annahme durch den Dienst: Nachweis-ID an der offenen Verknüpfung setzen (eigene Transaktion). */
export async function nachweisVerknuepfungBestaetigen(
  ctx: TenantContext,
  verknuepfungId: string,
  nachweisId: string,
): Promise<boolean> {
  const { count } = await withTenantContext(nachfuehrKontext(ctx), (tx) =>
    tx.tcmsDocumentReference.updateMany({
      where: {
        id: verknuepfungId,
        tcmsSubject: 'EXECUTION',
        releasedAt: null,
        tcmsEvidenceId: null,
      },
      data: { tcmsEvidenceId: nachweisId },
    }),
  );
  return count === 1;
}

export type NachweisFreigabeGrund = 'REMOVED' | 'NOT_ATTACHED';

/**
 * Gibt offene Verknüpfungen frei (eigene Transaktion): nach eindeutiger
 * Ablehnung des Anhängens (`verknuepfungId`) bzw. nach dem Entfernen im
 * Tax-CMS (`nachweisId` einer Durchführung dieses Mandanten).
 */
export async function nachweisVerknuepfungFreigeben(
  ctx: TenantContext,
  ziel:
    { verknuepfungId: string } | { mandantId: string; durchfuehrungId: string; nachweisId: string },
  grund: NachweisFreigabeGrund,
): Promise<number> {
  const filter =
    'verknuepfungId' in ziel
      ? { id: ziel.verknuepfungId }
      : {
          clientId: ziel.mandantId,
          tcmsExecutionId: ziel.durchfuehrungId,
          tcmsEvidenceId: ziel.nachweisId,
        };
  const { count } = await withTenantContext(nachfuehrKontext(ctx), (tx) =>
    tx.tcmsDocumentReference.updateMany({
      where: { tenantId: ctx.tenantId, tcmsSubject: 'EXECUTION', releasedAt: null, ...filter },
      data: { releasedAt: new Date(), releasedBy: ctx.actorId, releaseReason: grund },
    }),
  );
  return count;
}

// ---------------------------------------------------------------------------
// Anlagen einer Ereignismeldung (Portal, TCMS s7)
// ---------------------------------------------------------------------------

/**
 * Bindet ein soeben abgelegtes Dokument als Anlage einer Ereignismeldung
 * (`created_by` = Kontakt der Sitzung). Aufruf in der Commit-Transaktion der
 * Ablage; Version und SHA-256 aus der gespeicherten neuesten Version, der
 * Trigger prüft erneut. `schluessel`: Idempotenzschlüssel des Meldevorgangs
 * (server/tcms/portal/meldevorgang.ts), unveränderlich.
 */
export async function meldungsAnlageVerknuepfenTx(
  tx: TxClient,
  bezug: Pick<NachweisBezug, 'tenantId' | 'mandantId'> & { kontaktId: string },
  dokumentId: string,
  schluessel: string | null = null,
): Promise<string> {
  const quelle = await nachweisQuelleTx(tx, bezug, dokumentId);
  const { id } = await tx.tcmsDocumentReference.create({
    data: {
      tenantId: bezug.tenantId,
      clientId: bezug.mandantId,
      documentId: quelle.verweis.dokumentId,
      documentVersionId: quelle.versionId,
      sha256: Buffer.from(quelle.sha256),
      tcmsSubject: 'EVENT',
      tcmsReportKey: schluessel,
      createdBy: bezug.kontaktId,
    },
    select: { id: true },
  });
  return id;
}

/** NOT_ATTACHED: Meldung abgewiesen bzw. nie gesendet; DISCARDED: Ereignis verworfen. */
export type MeldungsAnlageFreigabeGrund = 'NOT_ATTACHED' | 'DISCARDED';

/**
 * Gibt offene Verknüpfungen von Meldungsanlagen frei (eigene Transaktion):
 * bestimmte Verknüpfungen (`verknuepfungIds`, Meldung nicht angenommen) bzw.
 * alle Anlagen eines Ereignisses dieses Mandanten (nach dem Verwerfen).
 */
export async function meldungsAnlagenFreigeben(
  ctx: TenantContext,
  ziel: { verknuepfungIds: readonly string[] } | { mandantId: string; ereignisId: string },
  grund: MeldungsAnlageFreigabeGrund,
): Promise<number> {
  if ('verknuepfungIds' in ziel && ziel.verknuepfungIds.length === 0) return 0;
  const filter =
    'verknuepfungIds' in ziel
      ? { id: { in: [...ziel.verknuepfungIds] } }
      : { clientId: ziel.mandantId, tcmsEventId: ziel.ereignisId };
  const { count } = await withTenantContext(nachfuehrKontext(ctx), (tx) =>
    tx.tcmsDocumentReference.updateMany({
      where: { tenantId: ctx.tenantId, tcmsSubject: 'EVENT', releasedAt: null, ...filter },
      data: { releasedAt: new Date(), releasedBy: ctx.actorId, releaseReason: grund },
    }),
  );
  return count;
}

/** Wählbares Dokument für die Auswahl „vorhandenes Dokument“ (nur Anzeige). */
export interface NachweisDokumentWahl {
  id: string;
  titel: string;
  mime: string;
  groesse: number;
  erstelltAm: string;
}

/**
 * Wählbare Dokumente dieses Mandanten (neueste Version sauber gescannt),
 * neueste zuerst, ohne Grenze: Die Auswahl hat keine Suche. Die Aktion prüft sie erneut.
 */
export async function nachweisDokumenteTx(
  tx: TxClient,
  bezug: Pick<NachweisBezug, 'tenantId' | 'mandantId'>,
): Promise<NachweisDokumentWahl[]> {
  const dokumente = await tx.document.findMany({
    where: nachweisDokumentFilter(bezug.tenantId, bezug.mandantId),
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    select: {
      id: true,
      title: true,
      mimeType: true,
      createdAt: true,
      versions: {
        orderBy: { versionNo: 'desc' },
        take: 1,
        select: { mimeType: true, sizeBytes: true, scanStatus: true, scanCompletedAt: true },
      },
    },
  });
  return dokumente.flatMap((d) => {
    const version = d.versions[0];
    if (!version || !isDocumentVersionReady(version)) return [];
    return [
      {
        id: d.id,
        titel: d.title,
        mime: documentVersionMime(d, version),
        groesse: Number(version.sizeBytes),
        erstelltAm: d.createdAt.toISOString(),
      },
    ];
  });
}

/** Abgleich eines Nachweises mit der Ablage (nur Anzeige; die Route prüft selbst). */
export type NachweisAbgleich =
  'OK' | 'ABWEICHUNG' | 'FEHLT' | Exclude<DocumentVersionReadiness, 'ready'>;

/** Stand der Nachweise in der eigenen Ablage: Abgleich und Dateiname je Nachweis-ID. */
export interface NachweisAblageStand {
  abgleich: Map<string, NachweisAbgleich>;
  /**
   * RT3B-K-04: Dateiname aus der eigenen Ablage (Titel und Typ des Dokuments,
   * wie beim Bilden des Verweises bereinigt) – nur für Nachweise, deren
   * Dokument gefunden wurde. Die Anzeige nimmt ihn statt des Dateinamens aus
   * der Antwort des Dienstes.
   */
  dateinamen: Map<string, string>;
}

/**
 * Abgleich je Nachweis: Dokument dieses Mandanten vorhanden (nicht gelöscht,
 * neueste Version sauber) und SHA-256/Größe gleich dem Verweis, mit
 * `mitDateinamen` dazu der Dateiname aus der Ablage. `nurFreigegeben`
 * (Portal): nur für den Mandanten freigegebene Dokumente, wie bei der
 * Auslieferung im Portal (DOC-PORTAL-SHARING-001). Nur für die Anzeige; die
 * Auslieferung prüft selbst (server/tcms/abruf/auslieferung.ts).
 */
export async function nachweisAblageStandTx(
  tx: TxClient,
  bezug: Pick<NachweisBezug, 'tenantId' | 'mandantId'>,
  nachweise: ReadonlyArray<{ id: string; dokumentId: string; sha256: string; groesse: number }>,
  optionen: { nurFreigegeben?: boolean; mitDateinamen?: boolean } = {},
): Promise<NachweisAblageStand> {
  const ids = [...new Set(nachweise.map((n) => n.dokumentId).filter(isUuid))];
  const dokumente =
    ids.length === 0
      ? []
      : await tx.document.findMany({
          where: {
            id: { in: ids.map((id) => id.toLowerCase()) },
            tenantId: bezug.tenantId,
            clientId: bezug.mandantId,
            deletedAt: null,
            ...(optionen.nurFreigegeben ? { sharedWithClientAt: { not: null } } : {}),
          },
          select: {
            id: true,
            title: optionen.mitDateinamen === true,
            mimeType: optionen.mitDateinamen === true,
            versions: {
              orderBy: { versionNo: 'desc' },
              take: 1,
              select: {
                mimeType: true,
                sha256: true,
                sizeBytes: true,
                scanStatus: true,
                scanCompletedAt: true,
              },
            },
          },
        });
  const je = new Map(dokumente.map((d) => [d.id.toLowerCase(), d]));
  const abgleich = new Map<string, NachweisAbgleich>();
  const dateinamen = new Map<string, string>();
  for (const n of nachweise) {
    const dokument = isUuid(n.dokumentId) ? je.get(n.dokumentId.toLowerCase()) : undefined;
    if (dokument && optionen.mitDateinamen) {
      dateinamen.set(
        n.id,
        nachweisDateiname(dokument.title, documentVersionMime(dokument, dokument.versions[0])),
      );
    }
    const version = dokument?.versions[0];
    const stand = version && documentVersionReadiness(version);
    if (!version || !stand) abgleich.set(n.id, 'FEHLT');
    else if (stand !== 'ready') abgleich.set(n.id, stand);
    else if (
      Buffer.from(version.sha256).toString('hex') !== n.sha256.toLowerCase() ||
      Number(version.sizeBytes) !== n.groesse
    ) {
      abgleich.set(n.id, 'ABWEICHUNG');
    } else abgleich.set(n.id, 'OK');
  }
  return { abgleich, dateinamen };
}
