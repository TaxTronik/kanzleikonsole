// Fachkatalog: ACCESS-CLIENT-MODE-001, FIBU-AKTEUR-001
import { randomUUID } from 'node:crypto';
import type { StepUpAction } from '@/lib/step-up-catalog';
import type { Kanzlei } from './kanzlei';
import { fall, pruefeZugriff } from './pruefe';
import {
  arbeitspositionAuslagernAction,
  berichtigungBestaetigenAction,
  buchungErfassenAction,
  buchungLoeschenAction,
  buchungStornierenAction,
  stapelAnlegenAction,
  stapelBefuellenAction,
  stapelEinreichenAction,
  stapelFestschreibenAction,
  stapelLoeschenAction,
  stapelZurueckgebenAction,
  vorgangBuchenAction,
} from '@/app/staff/(protected)/clients/[id]/fibu/_aktionen/buchen';

/** Auch `fremd` hat sich erneut angemeldet; daran darf die Abweisung nicht liegen. */
const erneutAngemeldet = (aktion: StepUpAction) => ({
  vorbereiten: (k: Kanzlei) => k.erneutAngemeldet('fremd', aktion),
  vorGegenprobe: (k: Kanzlei) => k.erneutAngemeldet('zustaendig', aktion),
});
const amStapel = (_k: Kanzlei, _v: unknown, mandantId: string): [string, unknown] => [
  mandantId,
  { batchId: randomUUID(), body: { expectedVersion: 1 } },
];

pruefeZugriff('fibu Buchen', [
  fall(stapelAnlegenAction)({
    dienst: true,
    angaben: (_k, _v, mandantId) => [
      mandantId,
      {
        businessUnitId: randomUUID(),
        fiscalYear: 2026,
        label: 'November 2026',
        periodFrom: '2026-11-01',
        periodTo: '2026-11-30',
      },
    ],
  }),
  fall(stapelBefuellenAction)({ dienst: true, angaben: amStapel }),
  fall(stapelLoeschenAction)({ dienst: true, angaben: amStapel }),
  fall(stapelEinreichenAction)({ dienst: true, angaben: amStapel }),
  fall(stapelZurueckgebenAction)({ dienst: true, angaben: amStapel }),
  fall(stapelFestschreibenAction)({
    dienst: true,
    ...erneutAngemeldet('FIBU_BATCH_POST'),
    angaben: amStapel,
  }),
  fall(berichtigungBestaetigenAction)({
    dienst: true,
    ...erneutAngemeldet('FIBU_PERIOD_CORRECTION'),
    angaben: (_k, _v, mandantId) => [
      mandantId,
      {
        batchId: randomUUID(),
        body: {
          batchVersion: 1,
          conflictKeys: ['EUER:2025'],
          reason: 'Nachträglich eingegangener Beleg aus dem Vorjahr.',
        },
      },
    ],
  }),
  fall(arbeitspositionAuslagernAction)({
    dienst: true,
    angaben: (_k, _v, mandantId) => [
      mandantId,
      { batchId: randomUUID(), workItemId: randomUUID(), body: { expectedVersion: 1 } },
    ],
  }),
  fall(vorgangBuchenAction)({
    dienst: true,
    angaben: (_k, _v, mandantId) => [
      mandantId,
      {
        batchId: randomUUID(),
        body: {
          workItemId: randomUUID(),
          postingDate: '2026-11-05',
          reference: 'RE-1',
          description: 'Büromaterial',
          mode: 'GUIDED',
          components: [{ accountCode: '4930', grossAmount: '119.00' }],
        },
      },
    ],
  }),
  fall(buchungErfassenAction)({
    dienst: true,
    angaben: (_k, _v, mandantId) => [
      mandantId,
      {
        businessUnitId: randomUUID(),
        target: { kind: 'PERIOD' },
        reference: 'UB-1',
        postingDate: '2026-11-05',
        description: 'Umbuchung Büromaterial',
        lines: [
          { accountCode: '4930', debit: '100.00' },
          { accountCode: '1200', credit: '100.00' },
        ],
      },
    ],
  }),
  fall(buchungLoeschenAction)({
    dienst: true,
    angaben: (_k, _v, mandantId) => [
      mandantId,
      { batchId: randomUUID(), entryId: randomUUID(), body: { expectedVersion: 1 } },
    ],
  }),
  fall(buchungStornierenAction)({
    dienst: true,
    ...erneutAngemeldet('FIBU_REVERSAL'),
    angaben: (_k, _v, mandantId) => [
      mandantId,
      { batchId: randomUUID(), entryId: randomUUID(), body: { reason: 'Doppelt erfasst.' } },
    ],
  }),
]);
