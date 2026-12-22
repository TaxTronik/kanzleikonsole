// =============================================================================
// Mandant anlegen: gemeinsamer Dienst für Schnellanlage (clients/new) und
// Onboarding (clients/onboarding/new). Eingaberegeln, Zuständigkeiten,
// Doppelprüfung, Anlage und Protokoll stehen nur hier.
//
// Fachkatalog: ACCESS-CLIENT-MODE-001 (die Doppelprüfung sucht kanzleiweit, nennt
// aber nur Mandanten, auf die die anlegende Person Zugriff hat).
// =============================================================================

import { z } from 'zod';
import type { TxClient } from '@taxtronik/db';
import { equalsIgnoringCase } from '@taxtronik/db/like-pattern';
import { databaseErrorInfo } from '@/server/actions/database-error';
import { ActionError, type StaffCtx } from '@/server/actions/staff-action';
import type { ActionFailure } from '@/server/actions/action-runner';
import { audit } from '@/server/actions/audit';
import { nullableCountryIso } from '@/server/actions/country-iso';
import { formDefault, formFlag, formList, parseFormData } from '@/server/actions/form-data';
import { canAccessClientTx } from '@/server/auth/rbac';
import { areProfessionalAssigneesEligibleTx } from '@/server/gwg/professional-review';
import { CLIENT_TEXT_LIMITS as LIMITS } from '@/lib/text-limits';
import { postalCodeError } from './master-data';

const optionalText = (max: number) =>
  formDefault(
    '',
    z
      .string()
      .trim()
      .max(max)
      .transform((text) => text || null),
  );

const uniqueIds = (ids: string[]) => [...new Set(ids)];

const CreateClientSchema = z
  .object({
    name: z
      .string()
      .trim()
      .min(1, 'Name ist Pflichtfeld')
      .max(LIMITS.name, `Name: Höchstens ${LIMITS.name} Zeichen.`),
    kind: z.enum(['NATPERS', 'JURPERS', 'PERSGES']),
    datevNo: optionalText(LIMITS.datevNo),
    addisonNo: optionalText(LIMITS.addisonNo),
    street: optionalText(LIMITS.street),
    postalCode: optionalText(LIMITS.postalCode),
    city: optionalText(LIMITS.city),
    countryIso: nullableCountryIso,
    invoiceEmail: formDefault(
      '',
      z
        .string()
        .trim()
        .pipe(z.email().max(LIMITS.invoiceEmail).or(z.literal('')))
        .transform((text) => text || null),
    ),
    berufstraegerIds: formList(
      z.array(z.uuid()).min(1, 'Mindestens ein Berufsträger ist Pflicht.').transform(uniqueIds),
    ),
    hauptbearbeiterIds: formList(z.array(z.uuid()).transform(uniqueIds)),
    // „Trotzdem anlegen“ nach der Doppel-Warnung.
    confirmDuplicate: formFlag('1'),
  })
  .superRefine((input, ctx) => {
    const message = postalCodeError(input.postalCode, input.countryIso);
    if (message) ctx.addIssue({ code: 'custom', path: ['postalCode'], message });
  });

export type CreateClientInput = z.infer<typeof CreateClientSchema>;

export function parseCreateClientForm(formData: FormData) {
  return parseFormData(CreateClientSchema, formData, {
    repeatable: ['berufstraegerIds', 'hauptbearbeiterIds'],
    absentAsNull: true,
    errorMessage: (issues) => issues.map((issue) => issue.message).join(', '),
  });
}

async function assertAssigneesTx(
  tx: TxClient,
  tenantId: string,
  { berufstraegerIds, hauptbearbeiterIds }: CreateClientInput,
): Promise<void> {
  const staffIds = uniqueIds([...berufstraegerIds, ...hauptbearbeiterIds]);
  const active = await tx.staffUser.count({
    where: { tenantId, id: { in: staffIds }, active: true, roles: { some: {} } },
  });
  if (active !== staffIds.length) {
    throw new ActionError(
      'Eine gewählte Zuständigkeit ist nicht mehr aktiv oder hat keine gültige Staff-Rolle.',
    );
  }
  if (!(await areProfessionalAssigneesEligibleTx(tx, tenantId, berufstraegerIds))) {
    throw new ActionError(
      'Als Berufsträger sind nur aktive, als Berufsträger qualifizierte Mitarbeiter zulässig.',
    );
  }
}

/**
 * P2-22: überspringbare Warnung bei gleichem Namen und gleicher PLZ oder gleicher
 * Rechnungs-E-Mail. Einen Treffer ohne Mandantenzugriff nennt sie nicht beim Namen.
 */
async function assertNoDuplicateTx(
  tx: TxClient,
  g: StaffCtx,
  { name, postalCode, invoiceEmail }: CreateClientInput,
): Promise<void> {
  const criteria = [
    ...(postalCode ? [{ name: equalsIgnoringCase(name), postalCode }] : []),
    ...(invoiceEmail ? [{ invoiceEmail: equalsIgnoringCase(invoiceEmail) }] : []),
  ];
  if (criteria.length === 0) return;
  const matches = await tx.client.findMany({
    where: { tenantId: g.tenantId, OR: criteria },
    select: { id: true, name: true },
    orderBy: { createdAt: 'desc' },
    take: 20,
  });
  if (matches.length === 0) return;
  for (const match of matches) {
    if (await canAccessClientTx(tx, g.session, match.id)) {
      throw new ActionError(
        `Möglicher Doppel-Mandant („${match.name}“). Bitte prüfen und zum Anlegen „Trotzdem anlegen“ bestätigen.`,
      );
    }
  }
  throw new ActionError(
    'Möglicher Doppel-Mandant. Bitte bei der Kanzleileitung nachfragen oder zum Anlegen „Trotzdem anlegen“ bestätigen.',
  );
}

/** Legt den Mandanten mit geschlossener GwG-Schranke (`allowActive: false`) an. */
export async function createClientTx(
  tx: TxClient,
  g: StaffCtx,
  input: CreateClientInput,
  auditExtra: Record<string, unknown> = {},
): Promise<string> {
  const { tenantId } = g;
  const { berufstraegerIds, hauptbearbeiterIds, confirmDuplicate, ...fields } = input;
  await assertAssigneesTx(tx, tenantId, input);
  if (!confirmDuplicate) await assertNoDuplicateTx(tx, g, input);

  const client = await tx.client.create({ data: { tenantId, ...fields, allowActive: false } });
  const responsibilities = [
    ...berufstraegerIds.map((staffId) => ({ staffId, role: 'BERUFSTRAEGER' as const })),
    ...hauptbearbeiterIds.map((staffId) => ({ staffId, role: 'HAUPTBEARBEITER' as const })),
  ];
  for (const { staffId, role } of responsibilities) {
    await tx.clientResponsibility.create({
      data: { tenantId, clientId: client.id, staffId, role },
    });
  }
  await audit(tx, g, {
    action: 'client.created',
    resourceType: 'client',
    resourceId: client.id,
    after: {
      name: fields.name,
      kind: fields.kind,
      datevNo: fields.datevNo,
      addisonNo: fields.addisonNo,
      hasAddress: Boolean(fields.street && fields.city),
      berufstraegerIds,
      hauptbearbeiterIds,
      ...auditExtra,
    },
  });
  return client.id;
}

/** Vergebene Mandantennummer (eindeutig je Kanzlei) am betroffenen Feld melden. */
export function clientNumberConflict(error: unknown): ActionFailure | undefined {
  const info = databaseErrorInfo(error);
  if (info?.kind !== 'UNIQUE_VIOLATION') return undefined;
  const constraint = [info.constraint].flat().join(' ');
  const taken = (field: string, message: string): ActionFailure => ({
    ok: false,
    error: message,
    errorCode: 'CONFLICT',
    fieldErrors: { [field]: [message] },
  });
  if (/addison/i.test(constraint)) return taken('addisonNo', 'Addison-Nr. ist bereits vergeben.');
  if (/datev/i.test(constraint)) return taken('datevNo', 'DATEV-Nr. ist bereits vergeben.');
  return undefined;
}
