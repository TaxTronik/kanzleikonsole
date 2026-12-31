// Fachkatalog: ACCESS-CLIENT-MODE-001
import { createHash } from 'node:crypto';
import {
  fall,
  formular,
  liefertDatei,
  nenntDenMandanten,
  pruefeZugriff,
  type Zugriffsfall,
} from './pruefe';
import { POST as neueFassung } from '@/app/api/staff/documents/[id]/new-version/commit/route';
import { GET as download } from '@/app/api/staff/documents/[id]/download/route';
import { GET as vorschau } from '@/app/api/staff/documents/[id]/preview-url/route';
import { POST as hochladen } from '@/app/api/staff/documents/commit/route';
import { GET as sammelDownload } from '@/app/api/staff/documents/download/route';
import { anfrage, dokument, PDF, pfad } from './bausteine';
import { GEHEIM, type Kanzlei } from './kanzlei';

const DOKUMENTE = '/api/staff/documents';
const upload = (ziel: string, werte: Record<string, string> = {}) =>
  anfrage(`${DOKUMENTE}/${ziel}`, {
    method: 'POST',
    headers: { origin: 'http://localhost:3000' },
    body: formular({ file: new Blob([PDF], { type: 'application/pdf' }), ...werte }),
  });
const amMandanten = (k: Kanzlei) => ({ tenantId: k.tenantId, clientId: k.vertraulich.id });

/** Upload mit Bezug zu einem Vorgang; Mandant und Vorgang kommen getrennt. */
const mitVorgang = (
  feld: 'analysisId' | 'reminderId' | 'workflowItemId',
  vorbereiten: (k: Kanzlei) => Promise<{ id: string }>,
  abweisung?: RegExp,
): Zugriffsfall =>
  fall(hochladen)({
    variante: `documents/commit mit ${feld}`,
    vorbereiten,
    fremderMandant: true,
    abweisung,
    angaben: (_k, { id }, clientId) => [
      upload('commit', { title: 'Beleg', classification: 'GENERAL', clientId, [feld]: id }),
    ],
  });

pruefeZugriff('Dokument-Routen', [
  fall(download)({
    variante: 'documents/[id]/download',
    vorbereiten: (k) => dokument(k),
    angaben: (_k, { id }) => [anfrage(`${DOKUMENTE}/${id}/download`), pfad({ id })],
    liest: liefertDatei,
  }),
  fall(sammelDownload)({
    variante: 'documents/download',
    vorbereiten: (k) => dokument(k),
    angaben: (_k, { id }) => [anfrage(`${DOKUMENTE}/download?ids=${id}`)],
    liest: liefertDatei,
  }),
  fall(vorschau)({
    variante: 'documents/[id]/preview-url',
    vorbereiten: (k) => dokument(k),
    angaben: (_k, { id }) => [anfrage(`${DOKUMENTE}/${id}/preview-url`), pfad({ id })],
    liest: nenntDenMandanten,
  }),
  fall(vorschau)({
    variante: 'documents/[id]/preview-url?stream=1',
    vorbereiten: (k) => dokument(k),
    angaben: (_k, { id }) => [anfrage(`${DOKUMENTE}/${id}/preview-url?stream=1`), pfad({ id })],
    liest: liefertDatei,
  }),
  fall(neueFassung)({
    variante: 'documents/[id]/new-version/commit',
    vorbereiten: (k) => dokument(k),
    angaben: (_k, { id }) => [upload(`${id}/new-version/commit`), pfad({ id })],
  }),
  fall(hochladen)({
    variante: 'documents/commit',
    angaben: (_k, _v, clientId) => [
      upload('commit', { title: 'Beleg', classification: 'GENERAL', clientId }),
    ],
  }),
  mitVorgang('analysisId', (k) =>
    k.owner.riskAnalysis.create({
      data: {
        ...amMandanten(k),
        sourceText: `Sachverhalt ${GEHEIM}`,
        title: `Sachverhalt ${GEHEIM}`,
        textHash: createHash('sha256').update(GEHEIM).digest('hex'),
        katalogVersion: 'test',
        engineVersion: 'test',
        createdById: k.personen.zustaendig,
      },
    }),
  ),
  mitVorgang('reminderId', (k) =>
    k.owner.clientReminder.create({
      data: {
        ...amMandanten(k),
        subject: `Unterlagen ${GEHEIM}`,
        dueDate: new Date('2027-01-15'),
        createdByStaff: k.personen.zustaendig,
        assignees: { create: { staffId: k.personen.zustaendig } },
      },
    }),
  ),
  mitVorgang(
    'workflowItemId',
    async (k) => {
      const { id: instanceId } = await k.owner.workflowInstance.create({
        data: {
          ...amMandanten(k),
          name: `Jahresabschluss ${GEHEIM}`,
          startedByStaff: k.personen.zustaendig,
        },
      });
      return k.owner.workflowItem.create({
        data: { instanceId, position: 1, title: `Unterlagen ${GEHEIM}` },
      });
    },
    /Mandant nicht gefunden|Workflow-Schritt gehört zu einem anderen Mandanten/,
  ),
]);
