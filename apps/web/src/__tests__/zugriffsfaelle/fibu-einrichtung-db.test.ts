// Fachkatalog: ACCESS-CLIENT-MODE-001, FIBU-AKTEUR-001
import { randomUUID } from 'node:crypto';
import type { Kanzlei } from './kanzlei';
import { fall, pruefeZugriff } from './pruefe';
import {
  betriebAnlegenAction,
  einrichtenAction,
  kontenstammAbgleichenAction,
  umsatzsteuerjahrSetzenAction,
  wirtschaftsjahrAnlegenAction,
  wirtschaftsjahrSperrenAction,
} from '@/app/staff/(protected)/clients/[id]/fibu/_aktionen/einrichtung';
import {
  gesellschafterAendernAction,
  gesellschafterAnlegenAction,
  gesellschafterAustragenAction,
} from '@/app/staff/(protected)/clients/[id]/fibu/_aktionen/gesellschafter';
import {
  shopAbrufAnfordernAction,
  shopAnbindungSetzenAction,
  shopEntsperrenAction,
} from '@/app/staff/(protected)/clients/[id]/fibu/_aktionen/shop';

/** Auch `fremd` hat sich erneut angemeldet; daran darf die Abweisung nicht liegen. */
const EINSTELLUNGEN = {
  vorbereiten: (k: Kanzlei) => k.erneutAngemeldet('fremd', 'FIBU_SETTINGS'),
  vorGegenprobe: (k: Kanzlei) => k.erneutAngemeldet('zustaendig', 'FIBU_SETTINGS'),
};
const BETRIEB = { name: 'Beispielbetrieb', fiscalYearStartMonth: 1 };
const DATEV = { datevConsultantNumber: '1001', datevClientNumber: '1' };
const EINRICHTUNG = {
  firstYear: 2026,
  businessUnit: BETRIEB,
  vatFilingMode: 'MONTHLY',
  vatDurationExtension: false,
};
const PERSON = { code: '01', displayName: 'Erika Musterfrau', validFrom: '2026-01-01' };

pruefeZugriff('fibu Einrichtung, Gesellschafter und Shop', [
  fall(einrichtenAction)({
    dienst: true,
    angaben: (_k, _v, mandantId) => [mandantId, EINRICHTUNG],
  }),
  fall(einrichtenAction)({
    variante: 'DATEV-Nummern mit erneuter Anmeldung',
    dienst: true,
    ...EINSTELLUNGEN,
    angaben: (_k, _v, mandantId) => [
      mandantId,
      { ...EINRICHTUNG, businessUnit: { ...BETRIEB, ...DATEV } },
    ],
  }),
  fall(betriebAnlegenAction)({
    dienst: true,
    ...EINSTELLUNGEN,
    angaben: (_k, _v, mandantId) => [mandantId, { ...BETRIEB, ...DATEV }],
  }),
  fall(wirtschaftsjahrAnlegenAction)({
    dienst: true,
    angaben: (_k, _v, mandantId) => [mandantId, { businessUnitId: randomUUID(), year: 2027 }],
  }),
  fall(wirtschaftsjahrSperrenAction)({
    dienst: true,
    angaben: (_k, _v, mandantId) => [
      mandantId,
      { wirtschaftsjahrId: randomUUID(), sperre: { reason: 'Jahresabschluss festgestellt.' } },
    ],
  }),
  fall(umsatzsteuerjahrSetzenAction)({
    dienst: true,
    angaben: (_k, _v, mandantId) => [
      mandantId,
      { jahr: '2027', angaben: { filingMode: 'QUARTERLY', durationExtension: false } },
    ],
  }),
  fall(kontenstammAbgleichenAction)({
    dienst: true,
    angaben: (_k, _v, mandantId) => [mandantId, { validFromYear: 2027 }],
  }),
  fall(gesellschafterAnlegenAction)({
    dienst: true,
    angaben: (_k, _v, mandantId) => [mandantId, PERSON],
  }),
  fall(gesellschafterAendernAction)({
    dienst: true,
    angaben: (_k, _v, mandantId) => [mandantId, { gesellschafterId: randomUUID(), body: PERSON }],
  }),
  fall(gesellschafterAustragenAction)({
    dienst: true,
    angaben: (_k, _v, mandantId) => [
      mandantId,
      { gesellschafterId: randomUUID(), body: { validTo: '2026-12-31' } },
    ],
  }),
  fall(shopAnbindungSetzenAction)({
    dienst: true,
    ...EINSTELLUNGEN,
    angaben: (_k, _v, mandantId) => [
      mandantId,
      {
        baseUrl: 'https://shop.example.test',
        clientCertSha256: 'a'.repeat(64),
        hmacKeyIds: ['probe-1'],
        feedKeys: [
          {
            keyId: '0123456789abcdef',
            publicKeyPem: 'PROBE',
            validFrom: '2026-01-01T00:00:00Z',
            validUntil: null,
          },
        ],
      },
    ],
  }),
  fall(shopEntsperrenAction)({
    dienst: true,
    ...EINSTELLUNGEN,
    angaben: (_k, _v, mandantId) => [mandantId, { reason: 'Ursache im Shop behoben.' }],
  }),
  fall(shopAbrufAnfordernAction)({
    dienst: true,
    angaben: (_k, _v, mandantId) => [mandantId, { mode: 'PULL' }],
  }),
]);
