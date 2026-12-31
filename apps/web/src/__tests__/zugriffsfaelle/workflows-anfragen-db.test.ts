// Fachkatalog: ACCESS-CLIENT-MODE-001, REQ-LIFECYCLE-001
import { randomUUID } from 'node:crypto';
import type { RequestStatus } from '@prisma/client';
import { fall, formular, pruefeZugriff } from './pruefe';
import {
  addRequestInternalCommentAction,
  addStaffResponseAction,
  closeRequestAction,
  createQuickRequestAction,
  createRequestAction,
  reopenRequestAction,
} from '@/app/staff/(protected)/clients/[id]/requests/actions';
import { GEHEIM, type Kanzlei } from './kanzlei';

const anforderung =
  (status: RequestStatus = 'OPEN') =>
  async (k: Kanzlei) => {
    const { id: requestId } = await k.owner.request.create({
      data: {
        tenantId: k.tenantId,
        clientId: k.vertraulich.id,
        title: `Belege ${GEHEIM}`,
        description: 'Bitte Belege einreichen.',
        createdByStaff: k.personen.zustaendig,
        status,
      },
    });
    return { requestId };
  };

const neueAnforderung = (requestId: string, clientId: string) =>
  formular({
    requestId,
    clientId,
    title: 'Belege',
    description: 'Bitte Belege einreichen.',
    priority: 'NORMAL',
    dueAt: '',
  });

pruefeZugriff('Anforderungen', [
  fall(createRequestAction)({
    vorbereiten: async () => randomUUID(),
    angaben: (_k, requestId, clientId) => [null, neueAnforderung(requestId, clientId)],
  }),
  fall(createQuickRequestAction)({
    vorbereiten: async () => randomUUID(),
    angaben: (_k, requestId, clientId) => [null, neueAnforderung(requestId, clientId)],
  }),
  fall(closeRequestAction)({
    vorbereiten: anforderung(),
    angaben: (_k, v) => [null, formular(v)],
  }),
  fall(reopenRequestAction)({
    vorbereiten: anforderung('RESPONDED'),
    angaben: (_k, v) => [null, formular(v)],
  }),
  fall(addStaffResponseAction)({
    vorbereiten: anforderung(),
    angaben: (_k, v) => [formular({ ...v, message: 'Bitte noch den Kontoauszug.' })],
  }),
  fall(addRequestInternalCommentAction)({
    vorbereiten: anforderung(),
    angaben: (_k, v) => [formular({ ...v, body: 'Telefonisch nachgefragt.' })],
  }),
]);
