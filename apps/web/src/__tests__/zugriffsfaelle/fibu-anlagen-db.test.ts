// Fachkatalog: ACCESS-CLIENT-MODE-001, FIBU-AKTEUR-001
import { randomUUID } from 'node:crypto';
import { fall, pruefeZugriff } from './pruefe';
import {
  anlageAbgangErfassenAction,
  anlageAbgangWiderrufenAction,
  anlageAendernAction,
  anlageAnlegenAction,
  anlageLoeschenAction,
} from '@/app/staff/(protected)/clients/[id]/fibu/_aktionen/anlagen';

const GRUND = 'Irrtümlich erfasst, Beleg gehört nicht dazu.';
const ANLAGE = {
  inventoryNumber: 'INV-1',
  name: 'Schreibtisch',
  acquisitionDate: '2026-03-02',
  acquisitionCost: '1200.00',
  usefulLifeMonths: 156,
  evidence: 'AfA-Tabelle, Büromöbel',
  depreciation: { method: 'LINEAR' },
};

pruefeZugriff('fibu Anlagen', [
  fall(anlageAnlegenAction)({
    dienst: true,
    angaben: (_k, _v, mandantId) => [mandantId, { businessUnitId: randomUUID(), ...ANLAGE }],
  }),
  fall(anlageAendernAction)({
    dienst: true,
    angaben: (_k, _v, mandantId) => [
      mandantId,
      { anlageId: randomUUID(), stand: '{}', body: ANLAGE },
    ],
  }),
  fall(anlageLoeschenAction)({
    dienst: true,
    angaben: (_k, _v, mandantId) => [
      mandantId,
      { anlageId: randomUUID(), body: { reason: GRUND } },
    ],
  }),
  fall(anlageLoeschenAction)({
    variante: 'Berichtigung mit erneuter Anmeldung',
    dienst: true,
    vorbereiten: (k) => k.erneutAngemeldet('fremd', 'FIBU_PERIOD_CORRECTION'),
    vorGegenprobe: (k) => k.erneutAngemeldet('leitung', 'FIBU_PERIOD_CORRECTION'),
    berechtigt: 'leitung',
    angaben: (_k, _v, mandantId) => [
      mandantId,
      { anlageId: randomUUID(), body: { reason: GRUND, correctionReason: GRUND } },
    ],
  }),
  fall(anlageAbgangErfassenAction)({
    dienst: true,
    angaben: (_k, _v, mandantId) => [
      mandantId,
      {
        anlageId: randomUUID(),
        body: { disposedOn: '2026-11-30', kind: 'SCRAPPING', evidence: 'Entsorgungsbeleg' },
      },
    ],
  }),
  fall(anlageAbgangWiderrufenAction)({
    dienst: true,
    angaben: (_k, _v, mandantId) => [
      mandantId,
      { anlageId: randomUUID(), body: { reason: GRUND } },
    ],
  }),
]);
