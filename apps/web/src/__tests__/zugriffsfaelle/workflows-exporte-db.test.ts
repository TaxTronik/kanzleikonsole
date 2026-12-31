// Fachkatalog: ACCESS-CLIENT-MODE-001
//
// Der CSV-Export steht jeder Person der Kanzlei offen und schreibt dabei selbst einen
// Audit-Eintrag. pruefeZugriff verlangt dagegen, dass bei `fremd` keine Zeile entsteht.
// Diese Suite prüft deshalb, dass außer dem Protokoll nichts geschrieben wird und die
// Datei nur Zeilen zugänglicher Mandanten enthält.
import { fall, type Zugriffsfall } from './pruefe';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { prisma } from '@taxtronik/db';
import { prismaOwner } from '@taxtronik/db/owner-client';
import { dbSuite } from '@taxtronik/db/testing/db-suite';
import { schreibprotokoll, type Schreibprotokoll } from '@taxtronik/db/testing/schreibprotokoll';
import { GET as fristenExport } from '@/app/api/staff/fristen/export/route';
import { GET as anforderungenExport } from '@/app/api/staff/requests/export/route';
import { anfrage } from './bausteine';
import { GEHEIM, neueKanzlei, type Kanzlei, type Person } from './kanzlei';
import { welt } from './welt';

const OFFEN = 'Offen-Muster';

/** Je Mandant ein Steuertermin, eine Anforderung, eine Wiedervorlage und ein Bescheid. */
async function fristen(k: Kanzlei) {
  for (const { id: clientId } of [k.offen, k.vertraulich]) {
    const gemeinsam = { tenantId: k.tenantId, clientId };
    const createdByStaff = k.personen.zustaendig;
    const faellig = new Date('2026-06-10');
    await k.owner.taxDeadline.create({
      data: { ...gemeinsam, kind: 'USTA_MONATLICH', period: '2026-05', dueDate: faellig },
    });
    await k.owner.request.create({
      data: {
        ...gemeinsam,
        createdByStaff,
        title: 'Belege',
        description: 'Bitte einreichen.',
        dueAt: faellig,
      },
    });
    await k.owner.clientReminder.create({
      data: {
        ...gemeinsam,
        createdByStaff,
        subject: 'Nachfassen',
        dueDate: faellig,
        assignees: { create: { staffId: createdByStaff } },
      },
    });
    await k.owner.taxNotice.create({
      data: {
        ...gemeinsam,
        createdByStaff,
        kind: 'EST',
        period: '2025',
        noticeDate: faellig,
      },
    });
  }
}

const EXPORTE: ReadonlyArray<{ fall: Zugriffsfall; zeilen: number }> = [
  {
    zeilen: 4,
    fall: fall(fristenExport)({
      variante: 'fristen/export',
      angaben: () => [anfrage('/api/staff/fristen/export?tage=90')],
    }),
  },
  {
    zeilen: 1,
    fall: fall(anforderungenExport)({
      variante: 'requests/export',
      angaben: () => [anfrage('/api/staff/requests/export')],
    }),
  },
];

dbSuite('Mandantenzugriff CSV-Exporte (ACCESS-CLIENT-MODE-001)', () => {
  let k: Kanzlei;
  let protokoll: Schreibprotokoll;

  beforeAll(async () => {
    k = await neueKanzlei();
    await fristen(k);
    protokoll = await schreibprotokoll(prismaOwner);
  });
  afterAll(async () => {
    try {
      await protokoll?.entfernen();
    } finally {
      await Promise.all([prismaOwner.$disconnect(), prisma.$disconnect()]);
    }
  });

  it.each(EXPORTE.map((e) => [e.fall.variante, e] as const))('%s', async (_, e) => {
    const exportiert = async (person: Person) => {
      welt.sitzung = k.sitzung(person);
      welt.wirkungen.length = 0;
      await protokoll.beginnen();
      const antwort = (await e.fall.aktion(
        ...(await e.fall.angaben(k, undefined, k.vertraulich.id)),
      )) as Response;
      expect(antwort.status).toBe(200);
      const zeilen = (await antwort.text()).split('\n');
      return {
        vertraulich: zeilen.filter((z) => z.includes(GEHEIM)).length,
        offen: zeilen.filter((z) => z.includes(OFFEN)).length,
        geschrieben: [...new Set((await protokoll.seitBeginn()).map((z) => z.tabelle))],
        nachAussen: [...welt.wirkungen],
      };
    };

    const nurProtokoll = { offen: e.zeilen, geschrieben: ['audit_log'], nachAussen: [] };
    expect(await exportiert('fremd')).toEqual({ ...nurProtokoll, vertraulich: 0 });
    expect(await exportiert('zustaendig')).toEqual({ ...nurProtokoll, vertraulich: e.zeilen });
  });
});
