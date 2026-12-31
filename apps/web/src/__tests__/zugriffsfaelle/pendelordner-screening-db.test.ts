// Fachkatalog: ACCESS-CLIENT-MODE-001
import { fall, formular, pruefeZugriff } from './pruefe';
import {
  createHandoverAction,
  deleteHandoverAction,
  updateHandoverStatusAction,
} from '@/app/staff/(protected)/clients/[id]/handovers/actions';
import {
  recordPepResearchAction,
  reviewScreeningAction,
  runEuScreeningAction,
} from '@/app/staff/(protected)/clients/[id]/screening/actions';
import type { Kanzlei } from './kanzlei';

const anlieferung = (k: Kanzlei) =>
  k.owner.clientHandover.create({
    data: {
      tenantId: k.tenantId,
      clientId: k.vertraulich.id,
      label: 'Belege',
      createdByStaff: k.personen.zustaendig,
    },
  });
const PERSON = { name: 'Erika Musterfrau', role: 'Geschäftsführung' };
const EINTRAG = {
  id: 'EU.1',
  euReference: 'EU.1',
  type: 'E',
  names: [{ name: 'Beispiel', strong: true }],
  birthDates: [],
  countries: [],
  regulations: [],
};
const ERGEBNIS = {
  note: 'Recherche ohne Treffer dokumentiert.',
  sources: ['https://example.test/quelle'],
  outcome: 'PEP_NOT_FOUND',
};

pruefeZugriff('Anlieferungen und Screening', [
  fall(createHandoverAction)({
    angaben: (_k, _v, clientId) => [null, formular({ clientId, label: 'Belege', contents: '' })],
  }),
  fall(updateHandoverStatusAction)({
    vorbereiten: anlieferung,
    angaben: (_k, { id }) => [{ id, status: 'READY' }],
  }),
  fall(deleteHandoverAction)({
    vorbereiten: anlieferung,
    angaben: (_k, { id }) => [{ id }],
  }),
  fall(recordPepResearchAction)({
    angaben: (_k, _v, clientId) => [clientId, PERSON, ERGEBNIS],
  }),
  fall(runEuScreeningAction)({
    vorbereiten: async ({ owner, tenantId }) => {
      const { id: snapshotId } = await owner.sanctionsSnapshot.create({
        data: {
          tenantId,
          sha256: 'a'.repeat(64),
          sourceUrl: 'https://example.test/eu.xml',
          sourceVersion: '1',
          publishedAt: new Date(),
          entries: [EINTRAG],
          entryCount: 1,
        },
      });
      const geprueft = { snapshotId, checkedAt: new Date(), attemptedAt: new Date() };
      await owner.sanctionsSourceState.create({ data: { tenantId, ...geprueft } });
    },
    angaben: (_k, _v, clientId) => [clientId, PERSON],
  }),
  fall(reviewScreeningAction)({
    vorbereiten: (k) =>
      k.owner.screeningRun.create({
        data: {
          tenantId: k.tenantId,
          clientId: k.vertraulich.id,
          kind: 'PEP',
          subject: PERSON,
          result: { method: 'MANUAL_RESEARCH' },
          createdBy: k.personen.zustaendig,
        },
      }),
    fremderMandant: true,
    angaben: (_k, { id }, clientId) => [clientId, id, ERGEBNIS],
  }),
]);
