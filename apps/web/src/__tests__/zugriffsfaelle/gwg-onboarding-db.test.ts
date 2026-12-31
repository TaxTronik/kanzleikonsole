// Fachkatalog: ACCESS-CLIENT-MODE-001
import { randomUUID } from 'node:crypto';
import { fall, formular, pruefeZugriff } from './pruefe';
import { createVerifiedLegalEntityGwgFixture } from '@taxtronik/db/testing/gwg-fixture';
import {
  cancelInviteAction,
  sendInviteAction,
} from '@/app/staff/(protected)/clients/[id]/gwg/invite-actions';
import { createClientAction } from '@/app/staff/(protected)/clients/new/actions';
import {
  onboardingAddContactAction,
  onboardingCaptureGwgInOfficeAction,
  onboardingCompleteAction,
  onboardingSendGwgAction,
} from '@/app/staff/(protected)/clients/onboarding/[id]/actions';
import { createOnboardingClientAction } from '@/app/staff/(protected)/clients/onboarding/new/actions';
import type { Kanzlei } from './kanzlei';

const EMPFAENGER = { inviteName: 'Erika Musterfrau', inviteEmail: 'musterfrau@example.test' };

const entwurf = (k: Kanzlei, clientId = k.vertraulich.id) =>
  k.owner.gwgCheck.create({ data: { tenantId: k.tenantId, clientId } });

/** Der vertrauliche Mandant hat schon die Rechnungsadresse, mit der ein neuer angelegt wird. */
async function doppelterMandant(k: Kanzlei) {
  const invoiceEmail = `rechnung-${randomUUID()}@example.test`;
  await k.owner.client.update({ where: { id: k.vertraulich.id }, data: { invoiceEmail } });
  return { invoiceEmail, confirmDuplicate: '' };
}
const neuerMandant = (
  { personen }: Kanzlei,
  doppelt: Awaited<ReturnType<typeof doppelterMandant>>,
) =>
  formular({
    ...doppelt,
    name: 'Neu-Muster GmbH',
    kind: 'JURPERS',
    berufstraegerIds: [personen.zustaendig],
    hauptbearbeiterIds: [personen.zustaendig],
  });
/** Dieselbe Rückfrage bekommt auch `zustaendig`, nur mit dem Namen; erst die Bestätigung legt an. */
const trotzdemAnlegen = async (_k: Kanzlei, v: { confirmDuplicate: string }) => {
  v.confirmDuplicate = '1';
};
const OHNE_NAMEN = /^Möglicher Doppel-Mandant\. Bitte bei der Kanzleileitung nachfragen/;

pruefeZugriff('Mandatsanlage und GwG-Einladung', [
  fall(createClientAction)({
    vorbereiten: doppelterMandant,
    vorGegenprobe: trotzdemAnlegen,
    abweisung: OHNE_NAMEN,
    angaben: (k, v) => [null, neuerMandant(k, v)],
  }),
  fall(createOnboardingClientAction)({
    vorbereiten: doppelterMandant,
    vorGegenprobe: trotzdemAnlegen,
    abweisung: OHNE_NAMEN,
    angaben: (k, v) => [null, neuerMandant(k, v)],
  }),
  fall(onboardingAddContactAction)({
    angaben: (_k, _v, clientId) => [
      null,
      formular({
        clientId,
        email: 'neuer-kontakt@example.test',
        fullName: 'Erika Musterfrau',
        sendPortalInvite: 'on',
      }),
    ],
  }),
  fall(onboardingCaptureGwgInOfficeAction)({
    vorbereiten: (k) => k.neuerMandant(true),
    angaben: (_k, { id: clientId }) => [null, formular({ clientId })],
  }),
  fall(onboardingSendGwgAction)({
    vorbereiten: async (k) => {
      const { id } = await k.neuerMandant(true);
      return entwurf(k, id);
    },
    angaben: (_k, { clientId }) => [
      null,
      formular({ clientId, ...EMPFAENGER, expectedLatestInviteId: '' }),
    ],
  }),
  fall(onboardingCompleteAction)({
    vorbereiten: async (k) => {
      const mandant = await k.neuerMandant(true);
      await createVerifiedLegalEntityGwgFixture(k.owner, {
        tenantId: k.tenantId,
        clientId: mandant.id,
        verifiedBy: k.personen.leitung,
        reviewSubmittedBy: k.personen.zustaendig,
      });
      return mandant;
    },
    angaben: (_k, { id: clientId }) => [null, formular({ clientId })],
  }),
  fall(sendInviteAction)({
    vorbereiten: (k) => entwurf(k),
    fremderMandant: true,
    abweisung: /Kein Zugriff|keinen aktuellen bearbeitbaren GwG-Entwurf/,
    angaben: (_k, { id }, clientId) => [{ clientId, ...EMPFAENGER, gwgCheckId: id }],
  }),
  fall(cancelInviteAction)({
    vorbereiten: ({ owner, tenantId, vertraulich, personen }) =>
      owner.gwgOnboardingInvite.create({
        data: {
          tenantId,
          clientId: vertraulich.id,
          ...EMPFAENGER,
          tokenHash: randomUUID(),
          boundClientRevision: 'a'.repeat(64),
          expiresAt: new Date(Date.now() + 86_400_000),
          createdByStaff: personen.zustaendig,
        },
      }),
    angaben: (_k, { id }) => [{ id }],
  }),
]);
