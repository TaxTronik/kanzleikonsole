// Fachkatalog: ACCESS-CLIENT-MODE-001
//
// Eigener Ablauf statt pruefeZugriff: addDashboardWidgetAction speichert bei jeder Person
// deren eigenes Layout und antwortet mit Erfolg; eine Abweisung ohne Schreibzugriff gibt es
// nicht. Geprüft wird, dass neue Vorgänge am vertraulichen Mandanten die Kachel von `fremd`
// nicht verändern, auch nicht als Zahl, die von `zustaendig` dagegen schon.
import { fall } from './pruefe';
import { renderToStaticMarkup } from 'react-dom/server';
import type { ReactNode } from 'react';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { prisma } from '@taxtronik/db';
import { prismaOwner } from '@taxtronik/db/owner-client';
import { dbSuite } from '@taxtronik/db/testing/db-suite';
import { createVerifiedLegalEntityGwgFixture } from '@taxtronik/db/testing/gwg-fixture';
import { schreibprotokoll, type Schreibprotokoll } from '@taxtronik/db/testing/schreibprotokoll';
import { addDashboardWidgetAction } from '@/app/staff/(protected)/dashboard/actions';
import { acknowledgeDocumentAction } from '@/app/staff/(protected)/documents/acknowledge-actions';
import { resetDocumentCountCache } from '@/server/dashboard/document-count';
import type { WidgetType } from '@/server/dashboard/widgets';
import { dokument } from './bausteine';
import { GEHEIM, neueKanzlei, type Kanzlei } from './kanzlei';
import { welt } from './welt';

vi.mock('next/navigation', async (original) => ({
  ...(await original<object>()),
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }),
}));

const KACHELN = [
  'kpi_clients',
  'kpi_open_requests',
  'kpi_documents',
  'kpi_unread_notes',
  'kpi_pending_change_requests',
  'kpi_open_workflows',
  'recent_activity',
  'upcoming_requests',
  'gwg_expiring',
  'unreviewed_notices',
  'my_tax_deadlines',
  'calendar',
  'phone_notes',
  'my_workflow_items',
  'my_work_basket',
  'my_workflows',
  'my_reminders',
  'latest_notifications',
] satisfies WidgetType[];

const einstieg = fall(addDashboardWidgetAction)({
  angaben: (_k, type: WidgetType) => [
    { version: 2, widgets: [{ id: 'w-1', type, x: 0, y: 0, w: 4, h: 6 }] },
    'w-1',
  ],
});

/** Je Kachel ein Vorgang; persönliche Vorgänge sind `fremd` und `zustaendig` zugewiesen. */
async function vorgaenge(k: Kanzlei): Promise<void> {
  const { owner, tenantId, personen } = k;
  const { id: clientId, kontaktId } = k.vertraulich;
  const beide = [personen.fremd, personen.zustaendig];
  const bald = new Date(Date.now() + 86_400_000);
  const createdByStaff = personen.leitung;
  await k.neuerMandant(true);
  await createVerifiedLegalEntityGwgFixture(owner, {
    tenantId,
    clientId,
    verifiedBy: personen.leitung,
    validUntil: bald,
  });
  await owner.request.create({
    data: { tenantId, clientId, title: GEHEIM, description: 'Belege', dueAt: bald, createdByStaff },
  });
  await owner.taxNotice.create({
    data: { tenantId, clientId, kind: 'EST', period: '2024', noticeDate: bald, createdByStaff },
  });
  await owner.taxDeadline.create({
    data: { tenantId, clientId, kind: 'USTA_MONATLICH', period: '2026-01', dueDate: bald },
  });
  await owner.clientMasterChangeRequest.create({
    data: { tenantId, clientId, contactId: kontaktId, fields: { city: 'Musterstadt' } },
  });
  const { id: documentId } = await dokument(k);
  await owner.notification.create({
    data: {
      tenantId,
      kind: 'SCREENING_REVIEW',
      title: `Hinweis ${GEHEIM}`,
      resourceType: 'document',
      resourceId: documentId,
    },
  });
  for (const staffId of beide) {
    await owner.phoneNote.create({
      data: {
        tenantId,
        clientId,
        callerName: `Erika ${GEHEIM}`,
        subject: 'Rückruf',
        body: 'Bitte zurückrufen',
        forwardToStaff: staffId,
        takenByStaff: personen.leitung,
      },
    });
    await owner.workflowInstance.create({
      data: {
        tenantId,
        clientId,
        name: `Abschluss ${GEHEIM}`,
        startedByStaff: staffId,
        items: {
          create: { position: 1, title: GEHEIM, assigneeStaffId: staffId, dueDate: new Date() },
        },
      },
    });
    await owner.clientReminder.create({
      data: {
        tenantId,
        clientId,
        dueDate: new Date(),
        subject: `Aufgabe ${GEHEIM}`,
        createdByStaff,
        assignees: { create: { staffId } },
      },
    });
    await owner.appointment.create({
      data: {
        tenantId,
        clientId,
        ownerStaffId: staffId,
        createdByStaff,
        title: `Termin ${GEHEIM}`,
        startsAt: bald,
        endsAt: new Date(bald.getTime() + 3_600_000),
      },
    });
  }
  welt.sitzung = k.sitzung('zustaendig');
  expect(await acknowledgeDocumentAction({ documentId, acknowledged: true })).toMatchObject({
    ok: true,
  });
}

dbSuite('Mandantenzugriff Dashboard (ACCESS-CLIENT-MODE-001)', () => {
  let k: Kanzlei;
  let protokoll: Schreibprotokoll;
  const vorher = new Map<string, string>();

  const kachel = async (person: 'fremd' | 'zustaendig', type: WidgetType) => {
    welt.sitzung = k.sitzung(person);
    resetDocumentCountCache();
    const angaben = await einstieg.angaben(k, type, k.vertraulich.id);
    welt.wirkungen.length = 0;
    await protokoll.beginnen();
    const antwort = (await einstieg.aktion(...angaben)) as {
      ok: boolean;
      rendered: { node: ReactNode };
    };
    expect(antwort).toMatchObject({ ok: true });
    expect(await protokoll.seitBeginn()).toEqual([{ tabelle: 'staff_user', art: 'UPDATE' }]);
    expect(welt.wirkungen).toEqual([]);
    return renderToStaticMarkup(antwort.rendered.node);
  };

  beforeAll(async () => {
    k = await neueKanzlei();
    protokoll = await schreibprotokoll(prismaOwner);
    for (const type of KACHELN) {
      vorher.set(`fremd ${type}`, await kachel('fremd', type));
      vorher.set(`zustaendig ${type}`, await kachel('zustaendig', type));
    }
    await vorgaenge(k);
  });
  afterAll(async () => {
    try {
      await protokoll?.entfernen();
    } finally {
      await Promise.all([prismaOwner.$disconnect(), prisma.$disconnect()]);
    }
  });

  it.each(KACHELN)('addDashboardWidgetAction (%s)', async (type) => {
    const fremd = await kachel('fremd', type);
    expect(fremd).not.toContain(GEHEIM);
    expect(fremd).toBe(vorher.get(`fremd ${type}`));
    expect(await kachel('zustaendig', type)).not.toBe(vorher.get(`zustaendig ${type}`));
  });
});
