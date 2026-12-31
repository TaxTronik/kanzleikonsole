// Fachkatalog: ACCESS-CLIENT-MODE-001
import { randomUUID } from 'node:crypto';
import { fall, formular, pruefeZugriff } from './pruefe';
import { withTenantContext } from '@taxtronik/db';
import {
  addBeneficialOwnerRoleAction,
  addGwgPersonAction,
  removeBeneficialOwnerAction,
  updateBeneficialOwnerAction,
  updateGwgPersonGeneralAction,
} from '@/app/staff/(protected)/clients/[id]/gwg/owner-actions';
import { changePersonLinkAction } from '@/app/staff/(protected)/gwg/actions';
import { bindGwgStructureAction } from '@/app/staff/(protected)/mandate-expansion/structure/gwg-actions';
import { canonicalPersonPair } from '@/server/gwg/control-list-model';
import { gwgBeneficialOwnerRevision, gwgPersonGeneralRevision } from '@/server/gwg/revisions';
import { saveStructureTx } from '@/server/mandate-expansion/service';
import type { Kanzlei } from './kanzlei';

const PERSON = {
  fullName: 'Erika Musterfrau',
  birthDate: '1980-01-02',
  birthPlace: 'Musterstadt',
  residence: 'Musterstraße 1, 12345 Musterstadt',
  nationality: 'deutsch',
};
const GESPEICHERT = { ...PERSON, birthDate: new Date(PERSON.birthDate), isPep: false };
/** Berichtigte Angaben zu PERSON. */
const BERICHTIGT = { ...PERSON, birthPlace: 'Beispielstadt', isPep: 'false' };

/** Neueste Prüfung des Mandanten als Entwurf. */
const entwurf = (k: Kanzlei, clientId = k.vertraulich.id) =>
  k.owner.gwgCheck.create({ data: { tenantId: k.tenantId, clientId } });

const berechtigter = (k: Kanzlei, gwgCheckId: string) =>
  k.owner.gwgBeneficialOwner.create({ data: { gwgCheckId, ...GESPEICHERT } });
const vertretung = (k: Kanzlei, gwgCheckId: string) =>
  k.owner.gwgRepresentative.create({ data: { gwgCheckId, position: 0, ...GESPEICHERT } });

type Anlegen<T> = (k: Kanzlei, gwgCheckId: string) => Promise<T>;
/** Person in einer Prüfung des vertraulichen Mandanten. */
async function mit<T>(k: Kanzlei, anlegen: Anlegen<T>) {
  const { id: checkId } = await entwurf(k);
  return { checkId, person: await anlegen(k, checkId) };
}
/** Prüfung des offenen Mandanten, dazu eine Person des vertraulichen. */
async function mitFremder<T>(k: Kanzlei, anlegen: Anlegen<T>) {
  const { person } = await mit(k, anlegen);
  return { checkId: (await entwurf(k, k.offen.id)).id, person };
}
/** Für die Gegenprobe tritt eine Person derselben Prüfung an die Stelle der fremden. */
async function eigene<T>(k: Kanzlei, v: { checkId: string; person: T }, anlegen: Anlegen<T>) {
  v.person = await anlegen(k, v.checkId);
}

const kopf = (checkId: string, clientId: string) => ({
  checkId,
  clientId,
  shownClientKind: 'JURPERS',
});
type Berechtigter = Awaited<ReturnType<typeof berechtigter>>;
type Vertretung = Awaited<ReturnType<typeof vertretung>>;
type Fall<T> = { checkId: string; person: T };

const rolle = ({ checkId, person }: Fall<Vertretung>, clientId: string) =>
  formular({ ...kopf(checkId, clientId), representativeId: person.id, ownershipPct: '100' });
const berichtigung = ({ checkId, person }: Fall<Berechtigter>, clientId: string) =>
  formular({
    ...kopf(checkId, clientId),
    ...BERICHTIGT,
    ownerId: person.id,
    ownershipPct: '100',
    expectedRevision: gwgBeneficialOwnerRevision(person),
  });
const entfernung = ({ checkId, person }: Fall<Berechtigter>, clientId: string) =>
  formular({
    ...kopf(checkId, clientId),
    ownerId: person.id,
    expectedRevision: gwgBeneficialOwnerRevision(person),
  });
const allgemein = ({ checkId, person }: Fall<Vertretung>, clientId: string) =>
  formular({
    ...kopf(checkId, clientId),
    ...BERICHTIGT,
    ownerId: '',
    representativeId: person.id,
    expectedRevision: gwgPersonGeneralRevision(person),
  });

/** Dieselbe Person als Vertretung beider Mandanten. */
async function personenpaar(k: Kanzlei) {
  const anker = async (clientId: string) =>
    (await vertretung(k, (await entwurf(k, clientId)).id)).personAnchorId!;
  return { geheim: await anker(k.vertraulich.id), offen: await anker(k.offen.id) };
}

/** Beteiligungsstruktur eines Mandanten, an dem ein zweiter beteiligt ist. */
async function struktur(k: Kanzlei, clientId: string, beteiligtId: string) {
  const [ziel, beteiligt] = [clientId, beteiligtId].map((linkedClientId, i) => ({
    key: randomUUID(),
    kind: 'CLIENT',
    label: 'Beispiel',
    linkedClientId,
    x: 10 + i * 200,
    y: 10,
  }));
  return withTenantContext(
    { tenantId: k.tenantId, actorId: k.personen.zustaendig, actorType: 'STAFF' },
    (tx) =>
      saveStructureTx(tx, k.sitzung('zustaendig'), {
        clientId,
        expectedRevision: 0,
        note: 'Beteiligung laut Gesellschaftsvertrag',
        nodes: [ziel, beteiligt],
        edges: [{ from: beteiligt!.key, to: ziel!.key, kind: 'CAPITAL', percentage: 60, note: '' }],
      }),
  );
}
const uebernahme = (checkId: string, versionId: string, clientId: string) =>
  formular({
    ...kopf(checkId, clientId),
    versionId,
    expectedBindingRevision: '0',
    note: 'Struktur mit dem Gesellschaftsvertrag abgeglichen.',
    confirmed: 'on',
  });

/** So meldet die Prüfung auch eine Person, die nicht zu ihr gehört. */
const NICHT_IN_DIESER_PRUEFUNG = /Die Person oder ihre Rollen wurden zwischenzeitlich geändert/;

pruefeZugriff('GwG-Personen', [
  fall(addGwgPersonAction)({
    vorbereiten: (k) => entwurf(k),
    fremderMandant: true,
    angaben: (_k, { id }, clientId) => [
      null,
      formular({
        ...kopf(id, clientId),
        ...PERSON,
        isBeneficialOwner: 'on',
        ownershipPct: '100',
        isPep: 'false',
      }),
    ],
  }),
  fall(addBeneficialOwnerRoleAction)({
    vorbereiten: (k) => mit(k, vertretung),
    fremderMandant: true,
    angaben: (_k, v, clientId) => [null, rolle(v, clientId)],
  }),
  fall(addBeneficialOwnerRoleAction)({
    variante: 'Person eines anderen Mandanten',
    vorbereiten: (k) => mitFremder(k, vertretung),
    vorGegenprobe: (k, v) => eigene(k, v, vertretung),
    abweisung: NICHT_IN_DIESER_PRUEFUNG,
    angaben: (k, v) => [null, rolle(v, k.offen.id)],
  }),
  fall(updateBeneficialOwnerAction)({
    vorbereiten: (k) => mit(k, berechtigter),
    fremderMandant: true,
    angaben: (_k, v, clientId) => [null, berichtigung(v, clientId)],
  }),
  fall(updateBeneficialOwnerAction)({
    variante: 'Person eines anderen Mandanten',
    vorbereiten: (k) => mitFremder(k, berechtigter),
    vorGegenprobe: (k, v) => eigene(k, v, berechtigter),
    abweisung: NICHT_IN_DIESER_PRUEFUNG,
    angaben: (k, v) => [null, berichtigung(v, k.offen.id)],
  }),
  fall(removeBeneficialOwnerAction)({
    vorbereiten: (k) => mit(k, berechtigter),
    fremderMandant: true,
    angaben: (_k, v, clientId) => [null, entfernung(v, clientId)],
  }),
  fall(removeBeneficialOwnerAction)({
    variante: 'Person eines anderen Mandanten',
    vorbereiten: (k) => mitFremder(k, berechtigter),
    vorGegenprobe: (k, v) => eigene(k, v, berechtigter),
    abweisung: NICHT_IN_DIESER_PRUEFUNG,
    angaben: (k, v) => [null, entfernung(v, k.offen.id)],
  }),
  fall(updateGwgPersonGeneralAction)({
    vorbereiten: (k) => mit(k, vertretung),
    fremderMandant: true,
    angaben: (_k, v, clientId) => [null, allgemein(v, clientId)],
  }),
  fall(updateGwgPersonGeneralAction)({
    variante: 'Person eines anderen Mandanten',
    vorbereiten: (k) => mitFremder(k, vertretung),
    vorGegenprobe: (k, v) => eigene(k, v, vertretung),
    abweisung: NICHT_IN_DIESER_PRUEFUNG,
    angaben: (k, v) => [null, allgemein(v, k.offen.id)],
  }),
  fall(changePersonLinkAction)({
    variante: 'erste Person vertraulich',
    vorbereiten: personenpaar,
    angaben: (_k, { geheim, offen }) => [
      null,
      formular({ left: geheim, right: offen, confirmed: 'on' }),
    ],
  }),
  fall(changePersonLinkAction)({
    variante: 'zweite Person vertraulich',
    vorbereiten: personenpaar,
    angaben: (_k, { geheim, offen }) => [
      null,
      formular({ left: offen, right: geheim, confirmed: 'on' }),
    ],
  }),
  fall(changePersonLinkAction)({
    variante: 'Lösen',
    vorbereiten: async (k) => {
      const paar = await personenpaar(k);
      const [fromAnchorId, toAnchorId] = canonicalPersonPair(paar.geheim, paar.offen);
      const createdBy = k.personen.zustaendig;
      await k.owner.gwgPersonLink.create({
        data: { tenantId: k.tenantId, fromAnchorId, toAnchorId, createdBy },
      });
      return paar;
    },
    angaben: (_k, { geheim, offen }) => [
      null,
      formular({ left: offen, right: geheim, confirmed: 'on', remove: 'true' }),
    ],
  }),
  fall(bindGwgStructureAction)({
    vorbereiten: async (k) => ({
      checkId: (await entwurf(k)).id,
      versionId: await struktur(k, k.vertraulich.id, k.offen.id),
    }),
    fremderMandant: true,
    abweisung: /Kein Zugriff|Nur die neueste offene GwG-Prüfung/,
    angaben: (_k, v, clientId) => [null, uebernahme(v.checkId, v.versionId, clientId)],
  }),
  fall(bindGwgStructureAction)({
    variante: 'beteiligter Mandant vertraulich',
    vorbereiten: async (k) => {
      const { id: clientId } = await k.neuerMandant(false);
      const versionId = await struktur(k, clientId, k.vertraulich.id);
      return { clientId, versionId, checkId: (await entwurf(k, clientId)).id };
    },
    angaben: (_k, v) => [null, uebernahme(v.checkId, v.versionId, v.clientId)],
  }),
]);
