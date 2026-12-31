// Fachkatalog: ACCESS-CLIENT-MODE-001
import { randomBytes } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fall, formular, pruefeZugriff } from './pruefe';
import { afterAll } from 'vitest';
import type { Prisma } from '@prisma/client';
import { withTenantContext } from '@taxtronik/db';
import { insertElsterPrivacyAcknowledgement } from '@taxtronik/db/elster-privacy';
import { kontoabfrageAction } from '@/app/staff/(protected)/clients/[id]/elster/actions';
import {
  revokeAllConsentAction,
  saveConsentAction,
} from '@/app/staff/(protected)/clients/[id]/privacy/actions';
import { noticeSha256 } from '@/server/elster/privacy-notice';
import { emptyConsent } from '@/server/privacy/consent';
import type { Kanzlei } from './kanzlei';
import { welt } from './welt';

// Bridge und Hinweis der Finanzverwaltung; die Bridge selbst antwortet über `welt.http`.
const HINWEIS = 'Testfassung des Datenschutzhinweises';
const ordner = mkdtempSync(join(tmpdir(), 'elster-hinweis-'));
writeFileSync(join(ordner, 'hinweis.txt'), HINWEIS);
process.env.ELSTER_PRIVACY_NOTICE_FILE = join(ordner, 'hinweis.txt');
process.env.ELSTER_BRIDGE_URL = 'http://elster-bridge:8080';
process.env.ELSTER_BRIDGE_TOKEN = randomBytes(32).toString('hex');
afterAll(() => rmSync(ordner, { recursive: true }));

/** Beide Personen haben den Hinweis zur Kenntnis genommen, und die Bridge antwortet. */
async function elsterBereit({ tenantId, personen }: Kanzlei) {
  for (const staffUserId of [personen.zustaendig, personen.fremd]) {
    await withTenantContext({ tenantId, actorId: staffUserId, actorType: 'STAFF' }, (tx) =>
      insertElsterPrivacyAcknowledgement(tx, {
        tenantId,
        staffUserId,
        noticeSha256: noticeSha256(HINWEIS),
      }),
    );
  }
  welt.http = () =>
    Response.json({
      ok: true,
      returnCode: 0,
      result: null,
      errorText: null,
      nutzdatenTicket: 'T1',
    });
}
const steuerverbindung = (k: Kanzlei, clientId: string, numberElster: string) =>
  k.owner.clientTaxRegistration.create({
    data: {
      tenantId: k.tenantId,
      clientId,
      label: 'Einkommensteuer',
      stateCode: 'BY',
      numberElster,
      taxOfficeCode: numberElster.slice(0, 4),
    },
  });
const abfrage = (taxRegistrationId: string, clientId: string) =>
  formular({ clientId, taxRegistrationId, art: 'O', pin: 'test-pin', testmerker: '700000004' });

/** Der Hinweis der Kanzlei ist vollständig, sonst lässt sich keine Einwilligung erfassen. */
const datenschutzangaben = ({ owner, tenantId }: Kanzlei) => {
  const value = {
    responsibleBody: 'Kanzlei Beispiel',
    supervisoryAuthority: 'Aufsicht Musterland',
    privacyContact: 'datenschutz@example.test',
  };
  return owner.tenantSetting.upsert({
    where: { tenantId_key: { tenantId, key: 'privacy.notice' } },
    create: { tenantId, key: 'privacy.notice', value },
    update: {},
  });
};
const TELEFON = emptyConsent();
TELEFON.communication.phone = true;

const einwilligung = (clientId: string, signedByContact = '') =>
  formular({
    clientId,
    signedByContact,
    basedOnConsentId: '',
    consentsJson: JSON.stringify(TELEFON),
    signedByName: 'Erika Musterfrau',
  });

pruefeZugriff('ELSTER-Abfrage und Einwilligungen', [
  fall(kontoabfrageAction)({
    vorbereiten: async (k) => {
      await elsterBereit(k);
      return steuerverbindung(k, k.vertraulich.id, '9181081508155');
    },
    // Enger als üblich: „nicht gefunden“ käme auch ohne Zugriffsprüfung, von der RLS.
    abweisung: /^Kein Zugriff/,
    angaben: (_k, { id }, clientId) => [null, abfrage(id, clientId)],
  }),
  fall(kontoabfrageAction)({
    variante: 'Steuerverbindung eines anderen Mandanten',
    vorbereiten: async (k) => {
      await elsterBereit(k);
      return { id: (await steuerverbindung(k, k.vertraulich.id, '9181081508156')).id };
    },
    vorGegenprobe: async (k, v) => {
      v.id = (await steuerverbindung(k, k.offen.id, '9181081508155')).id;
    },
    angaben: (k, { id }) => [null, abfrage(id, k.offen.id)],
  }),
  fall(saveConsentAction)({
    vorbereiten: datenschutzangaben,
    angaben: (_k, _v, clientId) => [null, einwilligung(clientId)],
  }),
  fall(saveConsentAction)({
    variante: 'Kontakt eines anderen Mandanten',
    vorbereiten: async (k) => {
      await datenschutzangaben(k);
      return { kontaktId: k.vertraulich.kontaktId };
    },
    vorGegenprobe: async (k, v) => {
      v.kontaktId = k.offen.kontaktId;
    },
    abweisung: /Kontaktperson gehört nicht zu diesem Mandanten/,
    angaben: (k, { kontaktId }) => [null, einwilligung(k.offen.id, kontaktId)],
  }),
  fall(revokeAllConsentAction)({
    vorbereiten: async (k) => {
      await datenschutzangaben(k);
      await k.owner.clientConsent.create({
        data: {
          tenantId: k.tenantId,
          clientId: k.vertraulich.id,
          noticeVersion: 1,
          noticeSnapshot: HINWEIS,
          consents: TELEFON as unknown as Prisma.InputJsonObject,
          source: 'STAFF',
          signedByName: 'Erika Musterfrau',
        },
      });
    },
    angaben: (_k, _v, clientId) => [null, formular({ clientId, signedByName: 'Erika Musterfrau' })],
  }),
]);
