// Fachkatalog: ACCESS-CLIENT-MODE-001, FIBU-AKTEUR-001, FIBU-PORTAL-001
import { randomUUID } from 'node:crypto';
import type { CatalogInput } from '@taxone/core';
import { fall, pruefeZugriff } from './pruefe';
import { GEHEIM, type Kanzlei } from './kanzlei';
import { welt } from './welt';
import {
  answerQuestion,
  approveCatalogItem,
  assignMoneyAccount,
  saveAdvisorSettings,
  saveBankAccount,
  saveBusinessUnit,
  saveCatalogItem,
  setTaxonePortal,
} from '@/app/staff/(protected)/clients/[id]/taxone/_aktionen/taxone';

const RAHMENDATEN = {
  advisorLabel: 'Kanzlei Beispiel',
  smallBusiness: false,
  priorYearRevenueOver800k: false,
  strictApproval: true,
};
const BETRIEB = {
  kind: 'OTHER',
  name: 'Beispielbetrieb',
  shortName: 'BSP',
  fiscalYearStartMonth: 1,
} as const;
const leistung = (): CatalogInput => ({
  businessUnitId: randomUUID(),
  name: 'Beratung',
  unit: 'HUR',
  price: { cents: 9_000, mode: 'net' },
  vat: null,
});

/** Offener Verlauf im Postfach unter der ID der Frage; fibu nimmt den Antwortvermerk an. */
async function frage(k: Kanzlei): Promise<string> {
  await k.owner.tenantSetting.create({
    data: { tenantId: k.tenantId, key: 'portal.features', value: { clientInbox: true } },
  });
  const { id } = await k.owner.portalInboxThread.create({
    data: {
      tenantId: k.tenantId,
      clientId: k.vertraulich.id,
      subject: `Frage: ${GEHEIM}`,
      createdByContactId: k.vertraulich.kontaktId,
    },
  });
  welt.http = () => Response.json({ ok: true, daten: {} });
  return id;
}

pruefeZugriff('taxone', [
  fall(setTaxonePortal)({
    dienst: true,
    angaben: (_k, _v, mandantId) => [mandantId, true],
  }),
  fall(saveBankAccount)({
    dienst: true,
    angaben: (_k, _v, mandantId) => [mandantId, { label: 'Geschäftskonto' }],
  }),
  fall(assignMoneyAccount)({
    dienst: true,
    angaben: (_k, _v, mandantId) => [mandantId, randomUUID(), 'bank'],
  }),
  fall(saveCatalogItem)({
    dienst: true,
    angaben: (_k, _v, mandantId) => [mandantId, leistung()],
  }),
  fall(approveCatalogItem)({
    dienst: true,
    angaben: (_k, _v, mandantId) => [mandantId, randomUUID(), 'Max Beispiel'],
  }),
  fall(saveAdvisorSettings)({
    dienst: true,
    angaben: (_k, _v, mandantId) => [mandantId, RAHMENDATEN],
  }),
  fall(saveBusinessUnit)({
    dienst: true,
    angaben: (_k, _v, mandantId) => [mandantId, BETRIEB],
  }),
  fall(answerQuestion)({
    vorbereiten: frage,
    fremderMandant: true,
    angaben: (_k, id, mandantId) => [mandantId, id, 'Ja, das gehört zum Betrieb.'],
    abweisung:
      /^Kein Zugriff auf die Finanzbuchführung\.$|^Zu dieser Frage gibt es keinen Verlauf im Postfach\.$/,
  }),
]);
