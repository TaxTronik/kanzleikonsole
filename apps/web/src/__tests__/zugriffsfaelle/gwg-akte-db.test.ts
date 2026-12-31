// Fachkatalog: ACCESS-CLIENT-MODE-001
import { fall, formular, pruefeZugriff } from './pruefe';
import type { Prisma } from '@prisma/client';
import { withTenantContext } from '@taxtronik/db';
import { saveCustomFieldValuesAction } from '@/app/staff/(protected)/admin/custom-fields/actions';
import {
  createBinderAction,
  deleteBinderAction,
  updateBinderStatusAction,
} from '@/app/staff/(protected)/clients/[id]/binders/actions';
import { decideChangeRequestAction } from '@/app/staff/(protected)/clients/[id]/change-requests/actions';
import {
  saveAdminFieldsAction,
  saveGwgFieldsAction,
  setMandateEndAction,
  setResponsibilitiesAction,
} from '@/app/staff/(protected)/clients/[id]/edit/actions';
import {
  adminFields,
  gwgFields,
  responsibilityIds,
} from '@/app/staff/(protected)/clients/[id]/edit/stammdaten-stand';
import { saveTaxMasterDataAction } from '@/app/staff/(protected)/clients/[id]/edit/tax-actions';
import { formRevision } from '@/server/actions/form-revision';
import { loadTaxMasterDataTx } from '@/server/tax-master-data/service';
import type { Kanzlei } from './kanzlei';

const ordner = (k: Kanzlei) =>
  k.owner.pendingBinder.create({
    data: {
      tenantId: k.tenantId,
      clientId: k.vertraulich.id,
      label: 'Belege',
      createdByStaff: k.personen.zustaendig,
    },
  });

const STEUERDATEN = {
  vatId: '',
  registrations: [
    {
      label: 'Einkommensteuer',
      stateCode: 'BY',
      number: '181/815/08155',
      taxOfficeName: 'Finanzamt Musterstadt',
      isPrimary: true,
    },
  ],
};
/** Neue Steuerdaten auf dem heutigen Stand des Mandanten. */
async function steuerdaten(k: Kanzlei, clientId = k.vertraulich.id) {
  const ctx = { tenantId: k.tenantId, actorId: k.personen.zustaendig, actorType: 'STAFF' } as const;
  const { revision } = await withTenantContext(ctx, (tx) =>
    loadTaxMasterDataTx(tx, k.tenantId, clientId),
  );
  return { expectedRevision: revision, draft: STEUERDATEN };
}

const antrag = (
  k: Kanzlei,
  fields: Prisma.InputJsonObject,
  { id: clientId, kontaktId: contactId } = k.vertraulich,
) =>
  k.owner.clientMasterChangeRequest.create({
    data: { tenantId: k.tenantId, clientId, contactId, fields },
  });
const NEUE_ADRESSE = { invoiceEmail: 'rechnung@example.test' };
/** Der Antrag eines anderen Mandanten fällt schon vor der Zugriffsprüfung auf. */
const ANTRAG_ABGEWIESEN = /Kein Zugriff|Anfrage nicht gefunden/;

const stand = (k: Kanzlei, id: string) => k.owner.client.findUniqueOrThrow({ where: { id } });

pruefeZugriff('Mandantenakte', [
  fall(saveCustomFieldValuesAction)({
    vorbereiten: ({ owner, tenantId }) =>
      owner.clientCustomFieldDef.create({
        data: { tenantId, key: 'branche', label: 'Branche', type: 'TEXT' },
      }),
    angaben: (_k, { id }, clientId) => [
      { clientId, values: { [id]: 'Handel' }, loaded: { [id]: null } },
    ],
  }),
  fall(createBinderAction)({
    angaben: (_k, _v, clientId) => [null, formular({ clientId, label: 'Belege' })],
  }),
  fall(updateBinderStatusAction)({
    vorbereiten: ordner,
    angaben: (_k, { id }) => [{ id, status: 'WITH_CLIENT' }],
  }),
  fall(deleteBinderAction)({
    vorbereiten: ordner,
    angaben: (_k, { id }) => [{ id }],
  }),
  fall(decideChangeRequestAction)({
    variante: 'Übernehmen',
    vorbereiten: (k) => antrag(k, NEUE_ADRESSE),
    fremderMandant: true,
    abweisung: ANTRAG_ABGEWIESEN,
    angaben: (_k, { id }, clientId) => [{ requestId: id, clientId, approve: true }],
  }),
  fall(decideChangeRequestAction)({
    variante: 'Steuerdaten übernehmen',
    vorbereiten: async (k) => {
      const mandant = await k.neuerMandant(true);
      const taxData = { version: 1, ...(await steuerdaten(k, mandant.id)) };
      return antrag(k, { taxData }, mandant);
    },
    angaben: (_k, { id, clientId }) => [{ requestId: id, clientId, approve: true }],
  }),
  fall(decideChangeRequestAction)({
    variante: 'Ablehnen',
    vorbereiten: (k) => antrag(k, NEUE_ADRESSE),
    fremderMandant: true,
    abweisung: ANTRAG_ABGEWIESEN,
    angaben: (_k, { id }, clientId) => [{ requestId: id, clientId, approve: false }],
  }),
  fall(saveAdminFieldsAction)({
    angaben: async (k, _v, clientId) => [
      null,
      formular({
        clientId,
        expectedRevision: formRevision(adminFields(await stand(k, clientId))),
        priority: 'A',
      }),
    ],
  }),
  fall(saveGwgFieldsAction)({
    vorbereiten: (k) => k.neuerMandant(true),
    angaben: async (k, { id: clientId }) => {
      const mandant = await stand(k, clientId);
      return [
        null,
        formular({
          clientId,
          expectedRevision: formRevision(gwgFields(mandant)),
          name: mandant.name,
          kind: mandant.kind,
          street: 'Musterstraße 1',
          postalCode: '12345',
          city: 'Musterstadt',
          countryIso: 'DE',
        }),
      ];
    },
  }),
  fall(setMandateEndAction)({
    vorbereiten: (k) => k.neuerMandant(true),
    berechtigt: 'leitung',
    angaben: (_k, { id: clientId }) => [null, formular({ clientId, ended: 'on' })],
  }),
  fall(setResponsibilitiesAction)({
    vorbereiten: (k) => k.neuerMandant(true),
    berechtigt: 'leitung',
    angaben: async (k, { id: clientId }) => {
      const bisher = await k.owner.clientResponsibility.findMany({ where: { clientId } });
      return [
        null,
        formular({
          clientId,
          expectedRevision: formRevision(responsibilityIds(bisher)),
          berufstraegerIds: [k.personen.zustaendig, k.personen.fremd],
          hauptbearbeiterIds: [k.personen.zustaendig],
        }),
      ];
    },
  }),
  fall(saveTaxMasterDataAction)({
    vorbereiten: (k) => steuerdaten(k),
    angaben: (_k, v, clientId) => [{ clientId, ...v }],
  }),
]);
