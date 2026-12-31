// Fachkatalog: ACCESS-CLIENT-MODE-001
//
// Die Kontrollliste steht jeder Person der Kanzlei offen, und ihr Export schreibt selbst einen
// Audit-Eintrag; pruefeZugriff verlangt dagegen, dass bei `fremd` keine Zeile entsteht. Diese
// Suite prüft deshalb: nichts geschrieben außer dem Protokoll, in Datei und Protokoll nur
// zugängliche Mandanten, auch wenn eine Person mit einer des vertraulichen verknüpft ist.
import { fall } from './pruefe';
import { strFromU8, unzipSync } from 'fflate';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { prisma } from '@taxtronik/db';
import { prismaOwner } from '@taxtronik/db/owner-client';
import { dbSuite } from '@taxtronik/db/testing/db-suite';
import { schreibprotokoll, type Schreibprotokoll } from '@taxtronik/db/testing/schreibprotokoll';
import { GET as kontrolllisteExport } from '@/app/api/staff/gwg/export/route';
import { canonicalPersonPair } from '@/server/gwg/control-list-model';
import { anfrage } from './bausteine';
import { GEHEIM, neueKanzlei, type Kanzlei, type Person } from './kanzlei';
import { welt } from './welt';

const OFFEN = 'Offen-Muster';

/** Namen der Mandanten, die `fremd` und `zustaendig` in der Datei finden. */
const FAELLE: ReadonlyArray<[string, (k: Kanzlei) => string, string[], string[]]> = [
  ['alle', () => '', [OFFEN], [OFFEN, GEHEIM]],
  ['Suchbegriff trifft nur den vertraulichen', () => `?q=${GEHEIM}`, [], [GEHEIM]],
  ['nur der vertrauliche', (k) => `?clientId=${k.vertraulich.id}`, [], [GEHEIM]],
];

/** Verknüpft die Vertretungen beider Mandanten als dieselbe Person. */
async function verknuepfen({ owner, tenantId, vertraulich, offen, personen }: Kanzlei) {
  const anker = async (clientId: string) =>
    (await owner.gwgPersonAnchor.findFirstOrThrow({ where: { clientId } })).id;
  const [fromAnchorId, toAnchorId] = canonicalPersonPair(
    await anker(vertraulich.id),
    await anker(offen.id),
  );
  await owner.gwgPersonLink.create({
    data: { tenantId, fromAnchorId, toAnchorId, createdBy: personen.zustaendig },
  });
}

dbSuite('Mandantenzugriff GwG-Kontrollliste (ACCESS-CLIENT-MODE-001)', () => {
  let k: Kanzlei;
  let protokoll: Schreibprotokoll;

  beforeAll(async () => {
    k = await neueKanzlei();
    await verknuepfen(k);
    protokoll = await schreibprotokoll(prismaOwner);
  });
  afterAll(async () => {
    try {
      await protokoll?.entfernen();
    } finally {
      await Promise.all([prismaOwner.$disconnect(), prisma.$disconnect()]);
    }
  });

  it.each(FAELLE)('gwg/export, %s', async (_, abfrage, fuerFremd, fuerZustaendig) => {
    const { aktion, angaben } = fall(kontrolllisteExport)({
      angaben: (kanzlei) => [anfrage(`/api/staff/gwg/export${abfrage(kanzlei)}`)],
    });
    const exportiert = async (person: Person) => {
      welt.sitzung = k.sitzung(person);
      welt.wirkungen.length = 0;
      await protokoll.beginnen();
      const antwort = (await aktion(...(await angaben(k, null, k.vertraulich.id)))) as Response;
      expect(antwort.status).toBe(200);
      const teile = Object.values(unzipSync(new Uint8Array(await antwort.arrayBuffer())));
      const datei = teile.map((teil) => strFromU8(teil)).join('\n');
      const eintrag = await k.owner.auditLog.findFirstOrThrow({
        where: { tenantId: k.tenantId, action: 'gwg.control.export.xlsx' },
        orderBy: { id: 'desc' },
      });
      return {
        // Der Suchbegriff steht nicht in der Datei, nur die Namen der Mandanten.
        namen: [OFFEN, GEHEIM].filter((name) => datei.includes(name)),
        geschrieben: [...new Set((await protokoll.seitBeginn()).map((z) => z.tabelle))],
        nachAussen: [...welt.wirkungen],
        eintrag: { actorId: eintrag.actorId, after: eintrag.after },
      };
    };
    const erwartet = (person: Person, namen: string[]) => ({
      namen,
      geschrieben: ['audit_log'],
      nachAussen: [],
      eintrag: {
        actorId: k.personen[person],
        // Die verknüpften Vertretungen bilden eine Gruppe.
        after: expect.objectContaining({ rows: namen.length, groups: Math.min(namen.length, 1) }),
      },
    });
    expect(await exportiert('fremd')).toEqual(erwartet('fremd', fuerFremd));
    expect(await exportiert('zustaendig')).toEqual(erwartet('zustaendig', fuerZustaendig));
  });
});
