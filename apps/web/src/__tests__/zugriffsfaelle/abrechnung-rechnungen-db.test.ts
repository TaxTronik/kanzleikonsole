// Fachkatalog: ACCESS-CLIENT-MODE-001
import { randomUUID } from 'node:crypto';
import {
  fall,
  formular,
  liefertDatei,
  nenntDenMandanten,
  ohneDenMandanten,
  pruefeZugriff,
} from './pruefe';
import { vi } from 'vitest';
import type { Prisma } from '@prisma/client';
import { GET as rechnungsexport } from '@/app/api/staff/invoices/export/route';
import { GET as xrechnung } from '@/app/api/staff/invoices/[id]/xrechnung/route';
import { GET as zugferd } from '@/app/api/staff/invoices/[id]/zugferd/route';
import { createInvoiceFromTimeEntriesAction } from '@/app/staff/(protected)/clients/[id]/billing/actions';
import {
  cancelInvoiceAction,
  createInvoiceAction,
  markPaidAction,
  markSentAction,
  uploadExternalInvoiceAction,
} from '@/app/staff/(protected)/invoices/actions';
import { deleteTimeEntryAction, startTimerAction } from '@/app/staff/(protected)/time/actions';
import { evidenceService } from '@/server/container';
import { anfrage, PDF, pfad } from './bausteine';
import { GEHEIM, type Kanzlei } from './kanzlei';

const RECHNUNGEN = '/api/staff/invoices';
const tag = (versatz: number) =>
  new Date(Date.now() + versatz * 86_400_000).toISOString().slice(0, 10);
const TERMINE = { issueDate: tag(0), dueDate: tag(14) };
const ANSCHRIFT = { street: 'Musterweg 1', postalCode: '12345', city: 'Musterstadt' };
const KANZLEI = {
  ...ANSCHRIFT,
  name: 'Kanzlei Beispiel',
  countryIso: 'DE',
  vatId: 'DE123456789',
  email: 'kanzlei@example.test',
  phone: '+49 30 1234567',
  iban: 'DE02120300000000202051',
};

// Der Export protokolliert jeden Abruf, auch den ohne Zeile des vertraulichen Mandanten. Nur
// dieser Eintrag gilt hier nicht als Wirkung.
const protokolliere = evidenceService.record.bind(evidenceService);
const LEER = {
  id: 0n,
  occurredAt: new Date(),
  prevHash: Buffer.alloc(0),
  thisHash: Buffer.alloc(0),
};
vi.spyOn(evidenceService, 'record').mockImplementation((tx, ereignis) =>
  ereignis.action === 'invoices.export.csv' ? Promise.resolve(LEER) : protokolliere(tx, ereignis),
);

/** Rechnung mit allen Stammdaten, die Archiv und Versand verlangen. */
async function rechnung(k: Kanzlei, versendet = false) {
  const { owner, tenantId } = k;
  const clientId = k.vertraulich.id;
  await owner.client.update({ where: { id: clientId }, data: ANSCHRIFT });
  const key = 'invoicing.seller';
  await owner.tenantSetting.upsert({
    where: { tenantId_key: { tenantId, key } },
    create: { tenantId, key, value: KANZLEI },
    update: {},
  });
  const { id } = await owner.invoice.create({
    data: {
      tenantId,
      clientId,
      number: `T-${randomUUID().slice(0, 8)}`,
      subject: `Beratung ${GEHEIM}`,
      issueDate: new Date(TERMINE.issueDate),
      dueDate: new Date(TERMINE.dueDate),
      format: 'ZUGFERD',
      netAmount: 100,
      vatAmount: 19,
      totalAmount: 119,
      vatRate: 19,
      createdByStaff: k.personen.zustaendig,
      positions: {
        create: {
          position: 1,
          description: 'Beratung',
          quantity: 1,
          unitPrice: 100,
          netAmount: 100,
          vatRate: 19,
        },
      },
    },
  });
  if (versendet) {
    await owner.invoice.update({ where: { id }, data: { status: 'SENT', sentAt: new Date() } });
  }
  return { id };
}
const entwurf = (k: Kanzlei) => rechnung(k);
const ausgestellt = (k: Kanzlei) => rechnung(k, true);

const zeiteintrag = (k: Kanzlei, daten: Partial<Prisma.TimeEntryUncheckedCreateInput> = {}) =>
  k.owner.timeEntry.create({
    data: {
      tenantId: k.tenantId,
      clientId: k.vertraulich.id,
      staffId: k.personen.zustaendig,
      description: `Beratung ${GEHEIM}`,
      startedAt: new Date(Date.now() - 7_200_000),
      endedAt: new Date(Date.now() - 3_600_000),
      ...daten,
    },
  });

pruefeZugriff('Rechnungen', [
  fall(xrechnung)({
    variante: 'invoices/[id]/xrechnung',
    vorbereiten: entwurf,
    angaben: (_k, { id }) => [anfrage(`${RECHNUNGEN}/${id}/xrechnung`), pfad({ id })],
    liest: nenntDenMandanten,
  }),
  fall(zugferd)({
    variante: 'invoices/[id]/zugferd',
    vorbereiten: ausgestellt,
    angaben: (_k, { id }) => [anfrage(`${RECHNUNGEN}/${id}/zugferd`), pfad({ id })],
    liest: liefertDatei,
  }),
  fall(rechnungsexport)({
    variante: 'invoices/export',
    vorbereiten: entwurf,
    angaben: () => [anfrage(`${RECHNUNGEN}/export`)],
    abweisung: ohneDenMandanten,
    liest: nenntDenMandanten,
  }),
  fall(createInvoiceAction)({
    angaben: (_k, _v, clientId) => [
      {
        clientId,
        subject: 'Beratung',
        ...TERMINE,
        format: 'ZUGFERD',
        positions: [
          { description: 'Beratung', quantity: 1, unitPrice: 100, unit: 'Stück', vatRate: 19 },
        ],
      },
    ],
  }),
  fall(markSentAction)({
    vorbereiten: entwurf,
    angaben: (_k, { id }) => [null, formular({ invoiceId: id })],
  }),
  fall(markPaidAction)({
    vorbereiten: ausgestellt,
    angaben: (_k, { id }) => [null, formular({ invoiceId: id })],
  }),
  fall(cancelInvoiceAction)({
    variante: 'Entwurf',
    vorbereiten: entwurf,
    angaben: (_k, { id }) => [null, formular({ invoiceId: id })],
  }),
  fall(cancelInvoiceAction)({
    variante: 'ausgestellt, mit Korrekturbeleg',
    vorbereiten: ausgestellt,
    angaben: (_k, { id }) => [null, formular({ invoiceId: id })],
  }),
  fall(createInvoiceFromTimeEntriesAction)({
    vorbereiten: (k) => zeiteintrag(k),
    fremderMandant: true,
    abweisung: /Kein Zugriff auf diesen|Keine abrechenbaren Stunden für diesen/,
    angaben: (_k, { id }, clientId) => [
      { clientId, subject: 'Beratung', ...TERMINE, entryIds: [id] },
    ],
  }),
  fall(startTimerAction)({
    angaben: (_k, _v, clientId) => [null, formular({ clientId, description: 'Beratung' })],
  }),
  fall(deleteTimeEntryAction)({
    // Eigener Eintrag aus der Zeit, als die Person den Mandanten noch sehen durfte.
    vorbereiten: (k) => zeiteintrag(k, { staffId: k.personen.fremd }),
    vorGegenprobe: async (k, { id }) => {
      await k.owner.timeEntry.update({
        where: { id },
        data: { staffId: k.personen.zustaendig },
      });
    },
    angaben: (_k, { id }) => [null, formular({ id })],
  }),
  // Zuletzt: stellt die Kanzlei auf den Rechnungsmodus EXTERNAL um.
  fall(uploadExternalInvoiceAction)({
    vorbereiten: async ({ owner, tenantId }) => {
      const wo = { tenantId_key: { tenantId, key: 'modules' } };
      const { value } = await owner.tenantSetting.findUniqueOrThrow({ where: wo });
      await owner.tenantSetting.update({
        where: wo,
        data: { value: { ...(value as Prisma.JsonObject), invoiceMode: 'EXTERNAL' } },
      });
    },
    angaben: (_k, _v, clientId) => [
      {
        clientId,
        number: 'EXT-1',
        subject: 'Beratung',
        ...TERMINE,
        totalAmount: 119,
        vatRatePct: 19,
      },
      formular({ pdf: new File([PDF], 'rechnung.pdf', { type: 'application/pdf' }) }),
    ],
  }),
]);
