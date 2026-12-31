// Fachkatalog: ACCESS-CLIENT-MODE-001
import { fall, formular, pruefeZugriff } from './pruefe';
import type { Prisma } from '@prisma/client';
import {
  rejectCheckAction,
  saveLegalEntityDetailsAction,
  saveRiskAnswersAction,
  startNewCheckCycleAction,
  submitCheckForReviewAction,
  verifyCheckAction,
} from '@/app/staff/(protected)/clients/[id]/gwg/actions';
import { gwgProfessionalReviewSnapshotHash } from '@/server/gwg/review-snapshot';
import { gwgLegalEntityRevision, gwgRiskRevision } from '@/server/gwg/revisions';
import { computeRiskScore, DEFAULT_FACTORS } from '@/server/gwg/risk-score';
import { SCREENING_GWG_INCLUDE } from '@/server/gwg/screening-gate';
import { dokument } from './bausteine';
import type { Kanzlei } from './kanzlei';

const PERSON = {
  fullName: 'Erika Musterfrau',
  birthDate: new Date('1980-01-02'),
  birthPlace: 'Musterstadt',
  residence: 'Musterstraße 1, 12345 Musterstadt',
  nationality: 'deutsch',
  isPep: false,
};
const RECHTSTRAEGER = {
  legalForm: 'GmbH',
  registerNumber: 'HRB 4711',
  registerAuthority: 'Amtsgericht Musterstadt',
  ownershipStructureNotes: 'Eine Gesellschafterin hält alle Anteile.',
};
const ANTWORTEN = Object.fromEntries(DEFAULT_FACTORS.map(({ key }) => [key, 0]));

/** Neueste Prüfung des Mandanten als bearbeitbarer Entwurf mit einer Vertretung. */
async function entwurf(
  k: Kanzlei,
  daten: Partial<Prisma.GwgCheckUncheckedCreateInput> = {},
  clientId = k.vertraulich.id,
) {
  const { id } = await k.owner.gwgCheck.create({
    data: { tenantId: k.tenantId, clientId, representativeNames: [PERSON.fullName], ...daten },
  });
  await k.owner.gwgRepresentative.create({ data: { gwgCheckId: id, position: 0, ...PERSON } });
  return k.owner.gwgCheck.findUniqueOrThrow({
    where: { id },
    include: { representatives: true },
  });
}

/** Entwurf, dem zur Übergabe an den Berufsträger nichts fehlt. */
async function vollstaendig(k: Kanzlei) {
  const { score, level } = computeRiskScore(ANTWORTEN);
  const pruefung = await entwurf(k, {
    ...RECHTSTRAEGER,
    riskAnswers: ANTWORTEN,
    riskScore: score,
    riskLevel: level,
  });
  await k.owner.gwgBeneficialOwner.create({ data: { gwgCheckId: pruefung.id, ...PERSON } });
  const bestaetigt = {
    verifiedAt: new Date(),
    identityAssignmentConfirmedAt: new Date(),
    identityAssignmentConfirmedBy: k.personen.zustaendig,
    representativeSubjectId: pruefung.representatives[0]!.id,
    number: 'L01X00T47',
    issuedBy: 'Stadt Musterstadt',
    issueDate: new Date('2024-01-15'),
    expiryDate: new Date('2034-01-14'),
  };
  for (const [type, angaben] of [
    ['PERSONALAUSWEIS', bestaetigt],
    ['HANDELSREGISTERAUSZUG', {}],
    ['TRANSPARENZREGISTER_AUSZUG', {}],
  ] as const) {
    const beleg = await dokument(k, { classification: 'GWG_EVIDENCE' });
    await k.owner.gwgIdDocument.create({
      data: {
        gwgCheckId: pruefung.id,
        type,
        ownerName: PERSON.fullName,
        documentId: beleg.id,
        ...angaben,
      },
    });
  }
  return pruefung;
}

/** Zur Entscheidung eingereichte Prüfung; ablehnen lässt sich auch eine unvollständige. */
async function eingereicht(k: Kanzlei, { id }: { id: string }) {
  await k.owner.gwgCheck.update({
    where: { id },
    data: {
      status: 'IN_REVIEW',
      reviewSubmittedAt: new Date(),
      reviewSubmittedBy: k.personen.zustaendig,
    },
  });
  const stand = await k.owner.gwgCheck.findUniqueOrThrow({
    where: { id },
    include: SCREENING_GWG_INCLUDE,
  });
  return { id, hash: gwgProfessionalReviewSnapshotHash(stand) };
}

/**
 * Statt `fremderMandant`, das schon an der fehlenden Zuordnung scheitert: Mandant, dessen
 * Berufsträger `fremd` ist. Dazu nennt er die vertrauliche Prüfung.
 */
async function eigenerMandant(k: Kanzlei) {
  const eigener = await k.neuerMandant(false);
  await k.owner.clientResponsibility.create({
    data: {
      tenantId: k.tenantId,
      clientId: eigener.id,
      staffId: k.personen.fremd,
      role: 'BERUFSTRAEGER',
    },
  });
  return { clientId: eigener.id };
}
const zumVertraulichen = async (k: Kanzlei, v: { clientId: string }) => {
  v.clientId = k.vertraulich.id;
};

/** Freigabe ohne EU-Prüfläufe: Das Screening ist für den Zugriff ohne Bedeutung. */
async function ohneScreening({ owner, tenantId }: Kanzlei) {
  const wo = { tenantId_key: { tenantId, key: 'modules' } };
  const { value } = await owner.tenantSetting.findUniqueOrThrow({ where: wo });
  await owner.tenantSetting.update({
    where: wo,
    data: { value: { ...(value as Prisma.JsonObject), sanctionsScreening: false } },
  });
}

const entscheidung = (checkId: string, clientId: string) => ({
  checkId,
  clientId,
  shownClientKind: 'JURPERS',
});
const freigabe = (v: { id: string; hash: string }, clientId: string) =>
  formular({
    ...entscheidung(v.id, clientId),
    reviewSnapshotVersion: '3',
    reviewSnapshotHash: v.hash,
    professionalAttestation: 'confirmed',
  });
const ablehnung = (v: { id: string }, clientId: string) =>
  formular({ ...entscheidung(v.id, clientId), reason: 'Unterlagen unvollständig.' });

pruefeZugriff('GwG-Prüfung', [
  fall(startNewCheckCycleAction)({
    vorbereiten: async (k) => {
      const { id: clientId } = await k.neuerMandant(true);
      return k.owner.gwgCheck.findFirstOrThrow({ where: { clientId } });
    },
    angaben: (_k, { id, clientId }) => [
      null,
      formular({ clientId, expectedLatestCheckId: id, changeScope: 'ROUTINE' }),
    ],
  }),
  fall(saveRiskAnswersAction)({
    vorbereiten: (k) => entwurf(k),
    fremderMandant: true,
    angaben: (_k, pruefung, clientId) => [
      {
        checkId: pruefung.id,
        clientId,
        shownClientKind: 'JURPERS',
        answers: ANTWORTEN,
        expectedRevision: gwgRiskRevision(pruefung),
      },
    ],
  }),
  fall(saveLegalEntityDetailsAction)({
    vorbereiten: (k) => entwurf(k),
    fremderMandant: true,
    angaben: (_k, pruefung, clientId) => [
      null,
      formular({
        ...entscheidung(pruefung.id, clientId),
        ...RECHTSTRAEGER,
        representativesJson: JSON.stringify(
          pruefung.representatives.map(({ id, fullName }) => ({ id, fullName })),
        ),
        expectedRevision: gwgLegalEntityRevision(pruefung),
      }),
    ],
  }),
  fall(submitCheckForReviewAction)({
    vorbereiten: vollstaendig,
    fremderMandant: true,
    angaben: (_k, { id }, clientId) => [null, formular(entscheidung(id, clientId))],
  }),
  fall(verifyCheckAction)({
    vorbereiten: async (k) => {
      await ohneScreening(k);
      return eingereicht(k, await vollstaendig(k));
    },
    abweisung: /zugeordnete Berufsträger/,
    angaben: (_k, v, clientId) => [null, freigabe(v, clientId)],
  }),
  fall(verifyCheckAction)({
    variante: 'Prüfung eines anderen Mandanten',
    vorbereiten: async (k) => {
      await ohneScreening(k);
      const pruefung = await eingereicht(k, await vollstaendig(k));
      return { ...pruefung, ...(await eigenerMandant(k)) };
    },
    vorGegenprobe: zumVertraulichen,
    angaben: (_k, v) => [null, freigabe(v, v.clientId)],
  }),
  // Zuletzt: Eine Ablehnung sperrt den Mandanten.
  fall(rejectCheckAction)({
    vorbereiten: async (k) => eingereicht(k, await entwurf(k)),
    angaben: (_k, v, clientId) => [null, ablehnung(v, clientId)],
  }),
  fall(rejectCheckAction)({
    variante: 'Prüfung eines anderen Mandanten',
    vorbereiten: async (k) => ({
      ...(await eingereicht(k, await entwurf(k))),
      ...(await eigenerMandant(k)),
    }),
    vorGegenprobe: zumVertraulichen,
    // Der genannte Mandant hat eine andere neueste Prüfung.
    abweisung: /existiert bereits eine neuere GwG-Prüfung/,
    angaben: (_k, v) => [null, ablehnung(v, v.clientId)],
  }),
]);
