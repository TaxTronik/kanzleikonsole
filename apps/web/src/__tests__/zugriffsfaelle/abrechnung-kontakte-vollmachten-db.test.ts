// Fachkatalog: ACCESS-CLIENT-MODE-001
import { randomUUID } from 'node:crypto';
import { fall, formular, nenntDenMandanten, pruefeZugriff } from './pruefe';
import {
  deactivateContactAction,
  inviteContactAction,
  rotateIcalTokenAction,
  sendLoginLinkAction,
  updateContactAction,
} from '@/app/staff/(protected)/clients/[id]/contacts/actions';
import {
  createPoaAction,
  loadPoaSignerContactsAction,
  revokePoaAction,
  sendForSignatureAction,
} from '@/app/staff/(protected)/poa/actions';
import { GEHEIM, type Kanzlei } from './kanzlei';

const KONTAKT_ABWEISUNG = /Kein Zugriff auf diesen Mandanten|Ansprechpartner nicht gefunden/;
const NUR_LEITUNG = /^Vollmachten dürfen nur von ADMIN\/PARTNER/;

/** Weiterer Ansprechpartner des vertraulichen Mandanten. */
const kontakt = (k: Kanzlei) =>
  k.owner.clientContact.create({
    data: {
      tenantId: k.tenantId,
      clientId: k.vertraulich.id,
      fullName: `Max ${GEHEIM}`,
      email: `kontakt-${randomUUID()}@example.test`,
    },
  });
const vollmacht = (k: Kanzlei) =>
  k.owner.powerOfAttorney.create({
    data: {
      tenantId: k.tenantId,
      clientId: k.vertraulich.id,
      signerContactId: k.vertraulich.kontaktId,
      signerEmail: 'unterzeichner@example.test',
      signerName: `Erika ${GEHEIM}`,
      subject: `Vollmacht ${GEHEIM}`,
      scope: 'Vertretung in Steuersachen',
      validFrom: new Date('2026-01-01'),
      createdByStaff: k.personen.leitung,
    },
  });

pruefeZugriff('Ansprechpartner und Vollmachten', [
  fall(inviteContactAction)({
    angaben: (_k, _v, clientId) => [
      null,
      formular({
        clientId,
        email: 'neu@example.test',
        fullName: 'Erika Musterfrau',
        sendInvite: '1',
      }),
    ],
  }),
  fall(inviteContactAction)({
    variante: 'vorhandener Ansprechpartner',
    vorbereiten: kontakt,
    angaben: (_k, { id, email }, clientId) => [
      null,
      formular({ clientId, email, fullName: 'Erika Musterfrau', confirmedContactId: id }),
    ],
  }),
  fall(sendLoginLinkAction)({
    vorbereiten: kontakt,
    fremderMandant: true,
    abweisung: KONTAKT_ABWEISUNG,
    angaben: (_k, { id }, clientId) => [{ contactId: id, clientId }],
  }),
  fall(updateContactAction)({
    vorbereiten: kontakt,
    fremderMandant: true,
    abweisung: KONTAKT_ABWEISUNG,
    angaben: (_k, { id, fullName, email }, clientId) => [
      {
        contactId: id,
        clientId,
        fullName: 'Erika Musterfrau',
        email: 'geaendert@example.test',
        loaded: { fullName, email, phone: null, role: null },
      },
    ],
  }),
  fall(rotateIcalTokenAction)({
    vorbereiten: kontakt,
    fremderMandant: true,
    abweisung: KONTAKT_ABWEISUNG,
    angaben: (_k, { id }, clientId) => [{ contactId: id, clientId }],
  }),
  fall(deactivateContactAction)({
    vorbereiten: kontakt,
    fremderMandant: true,
    abweisung: KONTAKT_ABWEISUNG,
    angaben: (_k, { id }, clientId) => [null, formular({ contactId: id, clientId })],
  }),
  fall(loadPoaSignerContactsAction)({
    berechtigt: 'leitung',
    angaben: (_k, _v, clientId) => [clientId],
    liest: nenntDenMandanten,
  }),
  fall(createPoaAction)({
    berechtigt: 'leitung',
    abweisung: NUR_LEITUNG,
    angaben: (k, _v, clientId) => [
      null,
      formular({
        clientId,
        signerContactId: k.vertraulich.kontaktId,
        signerEmail: 'unterzeichner@example.test',
        signerName: 'Erika Musterfrau',
        subject: 'Vollmacht',
        scope: 'Vertretung in Steuersachen',
        validFrom: '2026-01-01',
      }),
    ],
  }),
  fall(sendForSignatureAction)({
    vorbereiten: vollmacht,
    berechtigt: 'leitung',
    abweisung: NUR_LEITUNG,
    angaben: (_k, { id, updatedAt }) => [
      formular({ poaId: id, expectedUpdatedAt: updatedAt.toISOString() }),
    ],
  }),
  fall(revokePoaAction)({
    vorbereiten: vollmacht,
    berechtigt: 'leitung',
    abweisung: NUR_LEITUNG,
    angaben: (_k, { id }) => [null, formular({ poaId: id, reason: 'Mandat beendet' })],
  }),
]);
