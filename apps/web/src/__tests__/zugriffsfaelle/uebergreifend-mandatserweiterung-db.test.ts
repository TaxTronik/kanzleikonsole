// Fachkatalog: ACCESS-CLIENT-MODE-001, MANDATE-STRUCTURE-001, WORKFLOW-DEPENDENCY-001, VDB-PREPARATION-001
import { randomUUID } from 'node:crypto';
import { fall, formular, liefertDatei, pruefeZugriff } from './pruefe';
import { withTenantContext } from '@taxtronik/db';
import { GET as ausgabeLaden } from '@/app/api/staff/mandate-expansion/export/route';
import {
  archiveStructureAction,
  assignWorkflowYearAction,
  changeDependencyAction,
  recordVdbStateAction,
  saveStructureAction,
} from '@/app/staff/(protected)/mandate-expansion/actions';
import { archiveStructure } from '@/server/mandate-expansion/artifacts';
import { saveStructureTx } from '@/server/mandate-expansion/service';
import { anfrage, dokument } from './bausteine';
import { GEHEIM, type Kanzlei } from './kanzlei';
import { welt } from './welt';

/** Struktur eines Mandanten; der verknüpfte Mandant ist daran beteiligt. */
const struktur = (clientId: string, verknuepft?: string, expectedRevision = 0) => {
  const knoten = [clientId, ...(verknuepft ? [verknuepft] : [])].map((linkedClientId, i) => ({
    key: randomUUID(),
    kind: 'CLIENT',
    label: 'Beispiel',
    linkedClientId,
    x: 10 + i * 200,
    y: 10,
  }));
  const [ziel, beteiligt] = knoten;
  return {
    clientId,
    expectedRevision,
    note: 'Beteiligung laut Gesellschaftsvertrag',
    nodes: knoten,
    edges: beteiligt
      ? [{ from: beteiligt.key, to: ziel!.key, kind: 'CAPITAL', percentage: 60, note: '' }]
      : [],
  };
};
const strukturFormular = (...angaben: Parameters<typeof struktur>) =>
  formular({ structure: JSON.stringify(struktur(...angaben)) });

const gespeichert = async (k: Kanzlei, clientId: string, verknuepft?: string) => {
  const ctx = { tenantId: k.tenantId, actorId: k.personen.zustaendig, actorType: 'STAFF' } as const;
  const stand = await k.owner.mandateStructureVersion.count({ where: { clientId } });
  const versionId = await withTenantContext(ctx, (tx) =>
    saveStructureTx(tx, k.sitzung('zustaendig'), struktur(clientId, verknuepft, stand)),
  );
  return { clientId, versionId };
};
/** Der Mandant ist für alle zugänglich, der daran beteiligte nicht. */
const strukturVerknuepft = async (k: Kanzlei) =>
  gespeichert(k, (await k.neuerMandant(false)).id, k.vertraulich.id);

const abgelegt = async (k: Kanzlei, angaben: { clientId: string; versionId: string }) => {
  welt.sitzung = k.sitzung('zustaendig');
  return { artifactId: await archiveStructure(angaben) };
};
const ausgabe = (artifactId: string) =>
  anfrage(`/api/staff/mandate-expansion/export?artifactId=${artifactId}`);

const vorgang = async (k: Kanzlei, clientId: string, assessmentYear: number | null) => {
  const { id, items } = await k.owner.workflowInstance.create({
    data: {
      tenantId: k.tenantId,
      clientId,
      name: 'Steuererklärung',
      assessmentYear,
      startedByStaff: k.personen.zustaendig,
      items: { create: { position: 1, title: 'Feststellung' } },
    },
    include: { items: true },
  });
  return { id, schrittId: items[0]!.id };
};
const zweiSchritte = async (k: Kanzlei) => ({
  geheim: (await vorgang(k, k.vertraulich.id, 2025)).schrittId,
  offen: (await vorgang(k, k.offen.id, 2025)).schrittId,
});

/** Vollmacht, deren Meldung an die Vollmachtsdatenbank vorbereitet ist. */
const vollmacht = async (k: Kanzlei, clientId: string) => {
  const basis = { tenantId: k.tenantId, clientId };
  const { id } = await k.owner.powerOfAttorney.create({
    data: {
      ...basis,
      signerName: 'Erika Musterfrau',
      signerEmail: 'musterfrau@example.test',
      subject: 'Vollmacht',
      scope: 'Vertretung',
      validFrom: new Date('2026-01-01'),
      createdByStaff: k.personen.zustaendig,
    },
  });
  await k.owner.vdbRecord.create({
    data: {
      ...basis,
      poaId: id,
      status: 'PREPARED',
      revision: 1,
      note: `Meldung ${GEHEIM} vorbereitet`,
      recordedAt: new Date('2026-01-02'),
      createdBy: k.personen.zustaendig,
    },
  });
  return id;
};

pruefeZugriff('Mandatserweiterung', [
  fall(assignWorkflowYearAction)({
    vorbereiten: (k) => vorgang(k, k.vertraulich.id, null),
    angaben: (_k, { id }) => [null, formular({ instanceId: id, year: '2025', expectedYear: '' })],
  }),
  fall(saveStructureAction)({
    angaben: (_k, _v, clientId) => [null, strukturFormular(clientId)],
  }),
  fall(saveStructureAction)({
    variante: 'verknüpfter Mandant vertraulich',
    vorbereiten: (k) => k.neuerMandant(false),
    angaben: (k, { id }) => [null, strukturFormular(id, k.vertraulich.id)],
  }),
  fall(saveStructureAction)({
    variante: 'bisheriger Stand nennt vertraulichen Mandanten',
    vorbereiten: strukturVerknuepft,
    angaben: (_k, { clientId }) => [null, strukturFormular(clientId, undefined, 1)],
  }),
  fall(changeDependencyAction)({
    variante: 'Vorgänger vertraulich',
    vorbereiten: zweiSchritte,
    angaben: (_k, { geheim, offen }) => [null, formular({ from: geheim, to: offen })],
  }),
  fall(changeDependencyAction)({
    variante: 'Nachfolger vertraulich',
    vorbereiten: zweiSchritte,
    angaben: (_k, { geheim, offen }) => [null, formular({ from: offen, to: geheim })],
  }),
  fall(changeDependencyAction)({
    variante: 'Verbindung lösen',
    vorbereiten: async (k) => {
      const schritte = await zweiSchritte(k);
      await k.owner.workflowDependency.create({
        data: {
          tenantId: k.tenantId,
          predecessorItemId: schritte.geheim,
          successorItemId: schritte.offen,
          createdBy: k.personen.zustaendig,
        },
      });
      return schritte;
    },
    angaben: (_k, { geheim, offen }) => [
      null,
      formular({ from: geheim, to: offen, remove: 'true' }),
    ],
  }),
  // Mit der ID des offenen Mandanten: dessen Vollmacht, Nachweis des vertraulichen.
  fall(recordVdbStateAction)({
    vorbereiten: async (k) => ({
      vollmachten: {
        [k.vertraulich.id]: await vollmacht(k, k.vertraulich.id),
        [k.offen.id]: await vollmacht(k, k.offen.id),
      },
      nachweisId: (await dokument(k)).fassungId,
    }),
    fremderMandant: true,
    angaben: (_k, { vollmachten, nachweisId }, mandantId) => [
      null,
      formular({
        poaId: vollmachten[mandantId]!,
        expectedRevision: '1',
        status: 'WITHDRAWN',
        recordedAt: '2026-01-05',
        evidenceVersionId: nachweisId,
        note: 'Rücknahme laut Nachweis dokumentiert.',
      }),
    ],
  }),
  fall(archiveStructureAction)({
    vorbereiten: (k) => gespeichert(k, k.vertraulich.id),
    fremderMandant: true,
    angaben: (_k, { versionId }, clientId) => [null, formular({ clientId, versionId })],
  }),
  fall(archiveStructureAction)({
    variante: 'verknüpfter Mandant vertraulich',
    vorbereiten: strukturVerknuepft,
    angaben: (_k, angaben) => [null, formular(angaben)],
  }),
  fall(ausgabeLaden)({
    variante: 'mandate-expansion/export, Struktur',
    vorbereiten: async (k) => abgelegt(k, await gespeichert(k, k.vertraulich.id)),
    angaben: (_k, { artifactId }) => [ausgabe(artifactId)],
    liest: liefertDatei,
  }),
  fall(ausgabeLaden)({
    variante: 'mandate-expansion/export, verknüpfter Mandant vertraulich',
    vorbereiten: async (k) => abgelegt(k, await strukturVerknuepft(k)),
    angaben: (_k, { artifactId }) => [ausgabe(artifactId)],
    liest: liefertDatei,
  }),
]);
