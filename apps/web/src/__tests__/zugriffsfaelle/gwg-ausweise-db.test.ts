// Fachkatalog: ACCESS-CLIENT-MODE-001
import { fall, formular, nenntDenMandanten, pruefeZugriff } from './pruefe';
import type { GwgIdDocument, Prisma } from '@prisma/client';
import {
  addIdDocumentAction,
  extendIdentityDocumentSetAction,
  removeGwgEvidenceLinkAction,
  searchUnlinkedGwgDocumentsAction,
  selectCurrentIdentityDocumentSetAction,
  updateIdDocumentsAction,
} from '@/app/staff/(protected)/clients/[id]/gwg/id-document-actions';
import { storedPersonState } from '@/server/gwg/__tests__/stored-person-state';
import { gwgIdentityDocumentSetRevision } from '@/server/gwg/revisions';
import { dokument } from './bausteine';
import type { Kanzlei } from './kanzlei';

const ANGABEN = {
  type: 'PERSONALAUSWEIS',
  number: 'L01X00T47',
  issuedBy: 'Stadt Musterstadt',
  issueDate: '2024-01-15',
  expiryDate: '2034-01-14',
} as const;

const beleg = (k: Kanzlei, clientId = k.vertraulich.id) =>
  dokument(k, { clientId, classification: 'GWG_EVIDENCE' });

/** Neueste Prüfung des Mandanten als Entwurf mit einer vollständig erfassten Vertretung. */
async function entwurf(k: Kanzlei, clientId = k.vertraulich.id) {
  const fullName = 'Erika Musterfrau';
  const { id } = await k.owner.gwgCheck.create({
    data: { tenantId: k.tenantId, clientId, representativeNames: [fullName] },
  });
  const vertretung = await k.owner.gwgRepresentative.create({
    data: {
      gwgCheckId: id,
      fullName,
      position: 0,
      birthDate: new Date('1980-01-02'),
      birthPlace: 'Musterstadt',
      residence: 'Musterstraße 1, 12345 Musterstadt',
      nationality: 'deutsch',
      isPep: false,
    },
  });
  return { id, clientId, vertretungId: vertretung.id };
}
type Entwurf = Awaited<ReturnType<typeof entwurf>>;

/** Unbestätigter Ausweis der Vertretung mit einer Datei. */
async function ausweis(
  k: Kanzlei,
  pruefung: Entwurf,
  daten: Partial<Prisma.GwgIdDocumentUncheckedCreateInput> = {},
): Promise<GwgIdDocument> {
  return k.owner.gwgIdDocument.create({
    data: {
      gwgCheckId: pruefung.id,
      ownerName: 'Erika Musterfrau',
      documentId: (await beleg(k, pruefung.clientId)).id,
      representativeSubjectId: pruefung.vertretungId,
      ...ANGABEN,
      issueDate: new Date(ANGABEN.issueDate),
      expiryDate: new Date(ANGABEN.expiryDate),
      ...daten,
    },
  });
}
const mitAusweis = async (k: Kanzlei, clientId?: string) => {
  const pruefung = await entwurf(k, clientId);
  return { pruefung, satz: await ausweis(k, pruefung) };
};

const gezeigt = (...saetze: GwgIdDocument[]) =>
  JSON.stringify(
    Object.fromEntries(
      saetze.map((satz) => [satz.documentSetId, gwgIdentityDocumentSetRevision([satz])]),
    ),
  );
const kopf = (checkId: string, clientId: string) => ({
  checkId,
  clientId,
  shownClientKind: 'JURPERS',
});
const neuerAusweis = (pruefung: Entwurf, documentId: string, clientId: string) =>
  formular({
    ...kopf(pruefung.id, clientId),
    ...ANGABEN,
    subjectKey: `representative:${pruefung.vertretungId}`,
    replacementMode: 'none',
    shownIdentitySets: '{}',
    viewports: '[]',
    documentIds: [documentId],
  });
const ergaenzung = (
  { pruefung, satz }: Awaited<ReturnType<typeof mitAusweis>>,
  documentId: string,
  clientId: string,
) =>
  formular({
    ...kopf(pruefung.id, clientId),
    targetDocumentSetId: satz.documentSetId,
    documentIds: [documentId],
    shownIdentitySets: gezeigt(satz),
  });

/** Beleg des vertraulichen Mandanten; für die Gegenprobe tritt ein eigener an seine Stelle. */
const fremderBeleg = async (k: Kanzlei) => ({ belegId: (await beleg(k)).id });
const eigenerBeleg = async (k: Kanzlei, v: { belegId: string }) => {
  v.belegId = (await beleg(k, k.offen.id)).id;
};
const ANDERER_MANDANT = /müssen verfügbare GwG-Belege .* desselben Mandanten sein/;

pruefeZugriff('GwG-Ausweise und Nachweise', [
  fall(addIdDocumentAction)({
    vorbereiten: async (k) => ({ pruefung: await entwurf(k), belegId: (await beleg(k)).id }),
    fremderMandant: true,
    angaben: (_k, v, clientId) => [null, neuerAusweis(v.pruefung, v.belegId, clientId)],
  }),
  fall(addIdDocumentAction)({
    variante: 'Beleg eines anderen Mandanten',
    vorbereiten: async (k) => ({
      pruefung: await entwurf(k, k.offen.id),
      ...(await fremderBeleg(k)),
    }),
    vorGegenprobe: eigenerBeleg,
    abweisung: ANDERER_MANDANT,
    angaben: (k, v) => [null, neuerAusweis(v.pruefung, v.belegId, k.offen.id)],
  }),
  fall(extendIdentityDocumentSetAction)({
    vorbereiten: async (k) => ({ ...(await mitAusweis(k)), belegId: (await beleg(k)).id }),
    fremderMandant: true,
    angaben: (_k, v, clientId) => [null, ergaenzung(v, v.belegId, clientId)],
  }),
  fall(extendIdentityDocumentSetAction)({
    variante: 'Beleg eines anderen Mandanten',
    vorbereiten: async (k) => ({
      ...(await mitAusweis(k, k.offen.id)),
      ...(await fremderBeleg(k)),
    }),
    vorGegenprobe: eigenerBeleg,
    abweisung: ANDERER_MANDANT,
    angaben: (k, v) => [null, ergaenzung(v, v.belegId, k.offen.id)],
  }),
  fall(removeGwgEvidenceLinkAction)({
    vorbereiten: (k) => mitAusweis(k),
    fremderMandant: true,
    angaben: (_k, { pruefung, satz }, clientId) => [
      null,
      formular({
        ...kopf(pruefung.id, clientId),
        gwgIdDocumentId: satz.id,
        shownIdentitySets: gezeigt(satz),
      }),
    ],
  }),
  fall(removeGwgEvidenceLinkAction)({
    variante: 'Nachweis eines anderen Mandanten',
    vorbereiten: async (k) => ({
      pruefung: await entwurf(k, k.offen.id),
      satz: (await mitAusweis(k)).satz,
    }),
    vorGegenprobe: async (k, v) => {
      v.satz = await ausweis(k, v.pruefung);
    },
    abweisung: /Der aktive Nachweis ist nicht mehr vorhanden/,
    angaben: (k, { pruefung, satz }) => [
      null,
      formular({
        ...kopf(pruefung.id, k.offen.id),
        gwgIdDocumentId: satz.id,
        shownIdentitySets: gezeigt(satz),
      }),
    ],
  }),
  fall(searchUnlinkedGwgDocumentsAction)({
    vorbereiten: async (k) => {
      await beleg(k);
      return entwurf(k);
    },
    fremderMandant: true,
    angaben: (_k, { id }, clientId) => [{ checkId: id, clientId, query: 'Beleg' }],
    liest: nenntDenMandanten,
  }),
  fall(selectCurrentIdentityDocumentSetAction)({
    vorbereiten: async (k) => {
      const v = await mitAusweis(k);
      return { ...v, weiterer: await ausweis(k, v.pruefung, { number: 'L01X00T48' }) };
    },
    fremderMandant: true,
    angaben: (_k, { pruefung, satz, weiterer }, clientId) => [
      null,
      formular({
        ...kopf(pruefung.id, clientId),
        documentSetId: weiterer.documentSetId,
        shownIdentitySets: gezeigt(satz, weiterer),
      }),
    ],
  }),
  ...(['save', 'confirm'] as const).map((intent) =>
    fall(updateIdDocumentsAction)({
      variante: intent === 'save' ? 'Speichern' : 'Bestätigen',
      vorbereiten: (k) => mitAusweis(k),
      fremderMandant: true,
      angaben: async (k, { pruefung, satz }, clientId) => {
        const subjectKey = `representative:${pruefung.vertretungId}`;
        const stand = await storedPersonState(k.owner, pruefung.id, subjectKey);
        return [
          null,
          formular({
            ...kopf(pruefung.id, clientId),
            ...ANGABEN,
            intent,
            subjectKey,
            documentSetId: satz.documentSetId,
            // Bestätigen lässt sich nur, was schon gespeichert ist.
            number: intent === 'save' ? 'L01X00T49' : ANGABEN.number,
            expectedRevision: gwgIdentityDocumentSetRevision([satz]),
            expectedPersonState: stand ?? '',
          }),
        ];
      },
    }),
  ),
]);
