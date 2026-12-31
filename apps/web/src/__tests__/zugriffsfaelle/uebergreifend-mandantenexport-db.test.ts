// Fachkatalog: ACCESS-CLIENT-MODE-001
//
// Der Export steht jeder Person der Kanzlei offen und schreibt selbst einen Audit-Eintrag;
// pruefeZugriff verlangt dagegen, dass bei `fremd` keine Zeile entsteht. Diese Suite prüft
// deshalb: nichts geschrieben außer dem Protokoll, in Datei und Protokoll nur zugängliche
// Mandanten.
import { fall } from './pruefe';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { prisma } from '@taxtronik/db';
import { prismaOwner } from '@taxtronik/db/owner-client';
import { dbSuite } from '@taxtronik/db/testing/db-suite';
import { schreibprotokoll, type Schreibprotokoll } from '@taxtronik/db/testing/schreibprotokoll';
import { GET as mandantenExport } from '@/app/api/staff/clients/export/route';
import { anfrage } from './bausteine';
import { GEHEIM, neueKanzlei, type Kanzlei, type Person } from './kanzlei';
import { welt } from './welt';

const OFFEN = 'Offen-Muster';
const EXPORT = '/api/staff/clients/export';

/** Namen der Mandanten, die `fremd` und `zustaendig` in der Datei finden. */
const FAELLE = [
  ['alle', '', [OFFEN], [OFFEN, GEHEIM]],
  ['Suchbegriff trifft nur den vertraulichen', `?q=${GEHEIM}`, [], [GEHEIM]],
  // `fremd` ist fachlich zugeordnet; das begründet eine Zuständigkeit, aber keinen Zugriff.
  ['eigene Zuständigkeiten', '?mine=1', [], [OFFEN, GEHEIM]],
] as const;

dbSuite('Mandantenzugriff Mandantenexport (ACCESS-CLIENT-MODE-001)', () => {
  let k: Kanzlei;
  let protokoll: Schreibprotokoll;

  beforeAll(async () => {
    k = await neueKanzlei();
    const { tenantId, vertraulich, personen } = k;
    await k.owner.clientResponsibility.create({
      data: { tenantId, clientId: vertraulich.id, staffId: personen.fremd, role: 'FACHLICH' },
    });
    protokoll = await schreibprotokoll(prismaOwner);
  });
  afterAll(async () => {
    try {
      await protokoll?.entfernen();
    } finally {
      await Promise.all([prismaOwner.$disconnect(), prisma.$disconnect()]);
    }
  });

  it.each(FAELLE)('clients/export, %s', async (_, abfrage, fuerFremd, fuerZustaendig) => {
    const { aktion, angaben } = fall(mandantenExport)({
      angaben: () => [anfrage(EXPORT + abfrage)],
    });
    const exportiert = async (person: Person) => {
      welt.sitzung = k.sitzung(person);
      welt.wirkungen.length = 0;
      await protokoll.beginnen();
      const antwort = (await aktion(...(await angaben(k, null, k.vertraulich.id)))) as Response;
      expect(antwort.status).toBe(200);
      const datei = await antwort.text();
      const eintrag = await k.owner.auditLog.findFirstOrThrow({
        where: { tenantId: k.tenantId, action: 'clients.export.csv' },
        orderBy: { id: 'desc' },
      });
      return {
        namen: [OFFEN, GEHEIM].filter((name) => datei.includes(name)),
        geschrieben: [...new Set((await protokoll.seitBeginn()).map((z) => z.tabelle))],
        nachAussen: [...welt.wirkungen],
        eintrag: { actorId: eintrag.actorId, after: eintrag.after },
      };
    };
    const erwartet = (person: Person, namen: readonly string[]) => ({
      namen,
      geschrieben: ['audit_log'],
      nachAussen: [],
      eintrag: {
        actorId: k.personen[person],
        after: expect.objectContaining({ rows: namen.length }),
      },
    });
    expect(await exportiert('fremd')).toEqual(erwartet('fremd', fuerFremd));
    expect(await exportiert('zustaendig')).toEqual(erwartet('zustaendig', fuerZustaendig));
  });
});
