import type { TxClient } from '@taxtronik/db';
import type { GwgBeneficialOwner, GwgRepresentative, GwgCheck } from '@taxtronik/db';
import type { Prisma } from '@prisma/client';
import type { StaffSession } from '@/server/auth/staff';
import { berlinYmd } from '@/lib/fmt';
import { accessibleClientsWhereFor } from '@/server/auth/rbac';
import { clampListPage } from '@/lib/list-page';
import {
  CONTROL_ROW_LIMIT,
  controlGroups,
  evidenceState,
  filterControlRows,
  groupVisibleControlRows,
  searchControlRows,
  type ControlFilters,
  type ControlRow,
  type ControlRowOutline,
  type VisiblePersonLink,
} from './control-list-model';

export const CONTROL_GROUPS_PER_PAGE = 50;

export class GwgControlListTooLargeError extends Error {
  constructor() {
    super(
      'Die Kontrollliste überschreitet 10.000 Detailzeilen. Bitte einen Mandanten auswählen. Es wurde kein unvollständiger Export erstellt.',
    );
  }
}
/** Reine Datumsspalte (`@db.Date`). */
const date = (value: Date | null | undefined) => value?.toISOString().slice(0, 10) ?? '';
/** Berliner Kalendertag eines Zeitpunkts. */
const dayOf = (value: Date | null | undefined) => (value ? berlinYmd(value) : '');
const joined = (values: Array<string | null>) => [...new Set(values.filter(Boolean))].join(' / ');

/**
 * Personen und Zuordnung der Ausweissätze: genug für Zeilen, Gruppen und Suche.
 * Personengruppen entstehen über alle sichtbaren Mandate, deshalb liest auch eine
 * einzelne Seite dieses Gerüst vollständig; die Ausweise lädt sie nur für sich.
 */
const CONTROL_CHECK_SELECT = {
  id: true,
  status: true,
  verifiedBy: true,
  verifiedAt: true,
  beneficialOwners: {
    select: { id: true, fullName: true, birthDate: true, personAnchorId: true },
  },
  representatives: {
    select: {
      id: true,
      fullName: true,
      birthDate: true,
      personAnchorId: true,
      linkedBeneficialOwnerId: true,
    },
  },
  idDocuments: {
    where: { supersededAt: null, type: { in: ['PERSONALAUSWEIS', 'REISEPASS'] } },
    select: {
      id: true,
      documentSetId: true,
      naturalClientSubjectId: true,
      beneficialOwnerSubjectId: true,
      representativeSubjectId: true,
    },
  },
} as const satisfies Prisma.GwgCheckSelect;

/** Angaben der Ausweise; nur die Felder, die Liste und Export zeigen oder prüfen. */
const CONTROL_EVIDENCE_SELECT = {
  id: true,
  documentSetId: true,
  naturalClientSubjectId: true,
  beneficialOwnerSubjectId: true,
  representativeSubjectId: true,
  type: true,
  number: true,
  issuedBy: true,
  issueDate: true,
  expiryDate: true,
  verifiedAt: true,
  identityAssignmentConfirmedAt: true,
  identityAssignmentConfirmedBy: true,
  viewports: true,
  document: {
    select: {
      clientId: true,
      classification: true,
      deletedAt: true,
      gwgDestroyedAt: true,
      gwgDestructionRequestedAt: true,
      versions: {
        orderBy: { versionNo: 'desc' },
        take: 1,
        select: { id: true, scanStatus: true, scanCompletedAt: true },
      },
    },
  },
} as const satisfies Prisma.GwgIdDocumentSelect;

type ControlRepresentative = Pick<
  GwgRepresentative,
  'id' | 'fullName' | 'birthDate' | 'personAnchorId' | 'linkedBeneficialOwnerId'
>;
type ControlOwner = Pick<GwgBeneficialOwner, 'id' | 'fullName' | 'birthDate' | 'personAnchorId'>;

interface ControlPerson {
  id: string;
  name: string;
  birthDate: Date | null;
  anchorId: string | null;
  roles: string[];
  ownerId: string | null;
  representativeId: string | null;
}

interface OpenControlRow extends ControlRowOutline {
  verifiedBy: string | null;
  /** Ausweise dieser Zeile. */
  evidenceIds: string[];
  multipleSets: boolean;
}

function controlCheckFields(client: {
  id: string;
  name: string;
  datevNo: string | null;
  gwgChecks: Array<Pick<GwgCheck, 'id' | 'status' | 'verifiedBy' | 'verifiedAt'>>;
}) {
  const check = client.gwgChecks[0];
  return {
    clientId: client.id,
    clientName: client.name,
    datevNo: client.datevNo ?? '',
    checkId: check?.id ?? null,
    checkStatus: check?.status ?? 'KEINE_PRÜFUNG',
    verifiedBy: check?.verifiedBy ?? null,
    approvedAt: dayOf(check?.verifiedAt),
    groupId: '',
  };
}

/** Collapse only an explicit local double role, never people with similar names. */
function controlPeople(client: {
  id: string;
  name: string;
  kind: string;
  gwgNaturalPersonAnchor: { id: string } | null;
  gwgChecks: Array<{
    representatives: ControlRepresentative[];
    beneficialOwners: ControlOwner[];
  }>;
}): ControlPerson[] {
  if (client.kind === 'NATPERS')
    return [
      {
        id: client.id,
        name: client.name,
        birthDate: null,
        anchorId: client.gwgNaturalPersonAnchor?.id ?? null,
        roles: ['Mandant'],
        ownerId: null,
        representativeId: null,
      },
    ];
  const check = client.gwgChecks[0];
  const representatives = check?.representatives ?? [];
  const owners = check?.beneficialOwners ?? [];
  const people: ControlPerson[] = representatives.map((rep) => {
    const owner = owners.find((owner) => owner.id === rep.linkedBeneficialOwnerId);
    return {
      id: rep.id,
      name: owner?.fullName ?? rep.fullName,
      birthDate: owner?.birthDate ?? rep.birthDate,
      anchorId: rep.personAnchorId ?? owner?.personAnchorId ?? null,
      roles: owner ? ['Vertreter', 'Wirtschaftlich berechtigt'] : ['Vertreter'],
      ownerId: owner?.id ?? null,
      representativeId: rep.id,
    };
  });
  for (const owner of owners) {
    if (representatives.some((rep) => rep.linkedBeneficialOwnerId === owner.id)) continue;
    people.push({
      id: owner.id,
      name: owner.fullName,
      birthDate: owner.birthDate,
      anchorId: owner.personAnchorId,
      roles: ['Wirtschaftlich berechtigt'],
      ownerId: owner.id,
      representativeId: null,
    });
  }
  return people.length
    ? people
    : [
        {
          id: `missing-${client.id}`,
          name: 'Keine Person erfasst',
          birthDate: null,
          anchorId: null,
          roles: [],
          ownerId: null,
          representativeId: null,
        },
      ];
}

/** Zeilen, Gruppen und Personen aller sichtbaren Mandate, noch ohne Ausweisangaben. */
async function loadControlOutlineTx(tx: TxClient, session: StaffSession, filters: ControlFilters) {
  const access = await accessibleClientsWhereFor(tx, session);
  const clients = await tx.client.findMany({
    where: {
      AND: [
        access,
        { anonymizedAt: null },
        ...(filters.clientId ? [{ id: filters.clientId }] : []),
      ],
    },
    orderBy: [{ name: 'asc' }, { id: 'asc' }],
    take: CONTROL_ROW_LIMIT + 1,
    select: {
      id: true,
      name: true,
      datevNo: true,
      kind: true,
      gwgNaturalPersonAnchor: { select: { id: true } },
      gwgChecks: {
        where: { destroyedAt: null },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        take: 1,
        select: CONTROL_CHECK_SELECT,
      },
    },
  });
  if (clients.length > CONTROL_ROW_LIMIT) throw new GwgControlListTooLargeError();
  const rows: OpenControlRow[] = [];
  for (const client of clients) {
    const check = client.gwgChecks[0];
    const base = controlCheckFields(client);
    for (const person of controlPeople(client)) {
      const documents = (check?.idDocuments ?? []).filter((doc) =>
        client.kind === 'NATPERS'
          ? doc.naturalClientSubjectId === client.id
          : (person.ownerId !== null && doc.beneficialOwnerSubjectId === person.ownerId) ||
            (person.representativeId !== null &&
              doc.representativeSubjectId === person.representativeId),
      );
      const sets = [...new Set(documents.map((doc) => doc.documentSetId))];
      for (const setId of sets.length ? sets : [null]) {
        rows.push({
          ...base,
          rowId: `${client.id}:${person.id}:${setId ?? 'missing'}`,
          anchorId: person.anchorId,
          personName: person.name,
          birthDate: date(person.birthDate),
          roles: person.roles,
          documentSetId: setId,
          evidenceIds: documents.filter((doc) => doc.documentSetId === setId).map((doc) => doc.id),
          multipleSets: sets.length > 1,
          missingPerson: person.roles.length === 0,
        });
        if (rows.length > CONTROL_ROW_LIMIT) throw new GwgControlListTooLargeError();
      }
    }
  }
  // Both endpoints are taken exclusively from the authorized current rows.
  const ids = [...new Set(rows.flatMap((row) => (row.anchorId ? [row.anchorId] : [])))];
  const foundLinks: VisiblePersonLink[] = ids.length
    ? await tx.gwgPersonLink.findMany({
        where: { fromAnchorId: { in: ids }, toAnchorId: { in: ids } },
        select: { id: true, fromAnchorId: true, toAnchorId: true },
      })
    : [];
  const visibleIds = new Set(ids);
  const links = foundLinks.filter(
    (link) => visibleIds.has(link.fromAnchorId) && visibleIds.has(link.toAnchorId),
  );
  return {
    rows: searchControlRows(groupVisibleControlRows(rows, links), filters),
    links,
    people: [
      ...new Map(
        rows
          .filter((row) => row.anchorId)
          .map((row) => [
            row.anchorId!,
            {
              id: row.anchorId!,
              name: row.personName,
              clientId: row.clientId,
              clientName: row.clientName,
            },
          ]),
      ).values(),
    ],
  };
}

/** Ergänzt Ausweisangaben, Kontrollstatus und Namen der Prüfenden. */
async function completeControlRowsTx(
  tx: TxClient,
  outline: OpenControlRow[],
  now: Date,
): Promise<ControlRow[]> {
  const evidenceIds = outline.flatMap((row) => row.evidenceIds);
  const evidence = evidenceIds.length
    ? await tx.gwgIdDocument.findMany({
        where: { id: { in: evidenceIds } },
        select: CONTROL_EVIDENCE_SELECT,
      })
    : [];
  const evidenceById = new Map(evidence.map((file) => [file.id, file]));
  const staffIds = [
    ...new Set([
      ...outline.map((row) => row.verifiedBy),
      ...evidence.map((file) => file.identityAssignmentConfirmedBy),
    ]),
  ].filter((id): id is string => Boolean(id));
  const staff = staffIds.length
    ? await tx.staffUser.findMany({
        where: { id: { in: staffIds } },
        select: { id: true, fullName: true },
      })
    : [];
  const names = new Map(staff.map((person) => [person.id, person.fullName]));
  const nameOf = (id: string | null) => (id ? (names.get(id) ?? 'Unbekannter Mitarbeiter') : '');
  const today = berlinYmd(now);
  return outline.map(({ evidenceIds: ids, multipleSets, verifiedBy, ...row }) => {
    const files = ids.flatMap((id) => evidenceById.get(id) ?? []);
    return {
      ...row,
      approvedBy: nameOf(verifiedBy),
      documentType: joined(files.map((file) => file.type)),
      number: joined(files.map((file) => file.number)),
      expiryDate: joined(files.map((file) => date(file.expiryDate))),
      identityReviewedBy: joined(files.map((file) => nameOf(file.identityAssignmentConfirmedBy))),
      identityReviewedAt: joined(files.map((file) => dayOf(file.identityAssignmentConfirmedAt))),
      state: evidenceState(files, row.clientId, today, multipleSets),
    };
  });
}

/** GWG-CONTROL-EXPORT-001: a current working list, not a full compliance dossier. */
export async function loadGwgControlListTx(
  tx: TxClient,
  session: StaffSession,
  filters: ControlFilters,
  now = new Date(),
) {
  const outline = await loadControlOutlineTx(tx, session, filters);
  const rows = await completeControlRowsTx(tx, outline.rows, now);
  return { ...outline, rows: filterControlRows(rows, filters) };
}

/**
 * Eine Seite mit denselben Gruppennummern wie der Export. Nur ein Filter nach dem
 * Kontrollstatus braucht die Ausweise aller Treffer: Diesen Status leitet
 * `evidenceState` ab, nicht die Datenbank.
 */
export async function loadGwgControlPageTx(
  tx: TxClient,
  session: StaffSession,
  filters: ControlFilters,
  requestedPage: number,
  now = new Date(),
) {
  const { rows: outline, links, people } = await loadControlOutlineTx(tx, session, filters);
  const complete =
    filters.state === 'ALL'
      ? null
      : filterControlRows(await completeControlRowsTx(tx, outline, now), filters);
  const groups = [...controlGroups<ControlRowOutline>(complete ?? outline).keys()];
  const page = clampListPage(requestedPage, groups.length, CONTROL_GROUPS_PER_PAGE);
  const shown = new Set(
    groups.slice((page - 1) * CONTROL_GROUPS_PER_PAGE, page * CONTROL_GROUPS_PER_PAGE),
  );
  const onPage = (row: ControlRowOutline) => shown.has(row.groupId);
  return {
    groups: controlGroups(
      complete?.filter(onPage) ?? (await completeControlRowsTx(tx, outline.filter(onPage), now)),
    ),
    groupCount: groups.length,
    rowCount: (complete ?? outline).length,
    page,
    links,
    people,
  };
}
