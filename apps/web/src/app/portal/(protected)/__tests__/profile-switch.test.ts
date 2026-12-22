// Fachkatalog: ACCESS-TENANT-RLS-001
// Profilwechsel in einem zweiten Tab: Jede Aktion, die etwas ohne Bezug auf einen
// vorhandenen Vorgang anlegt oder umstellt, vergleicht den angezeigten Mandanten
// mit der Sitzung. Den Upload prüft api/portal/documents/__tests__/commit-journal.test.ts.
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join, relative } from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { PROFILE_SWITCHED, SHOWN_CLIENT_FIELD, SHOWN_CONTACT_FIELD } from '@/lib/shown-client';

const h = vi.hoisted(() => ({ withTenantContext: vi.fn(), rateLimit: vi.fn() }));

vi.mock('server-only', () => ({}));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));
vi.mock('next/headers', () => ({ headers: async () => new Headers() }));
vi.mock('@/server/auth/portal', () => ({
  portalAuth: async () => ({
    user: { tenantId: 'tenant', contactId: 'kontakt-b', clientId: 'mandant-b' },
  }),
}));
vi.mock('@/server/auth/staff', () => ({ staffAuth: async () => null }));
vi.mock('@/server/logger', () => ({ log: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));
vi.mock('@taxtronik/db', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@taxtronik/db')>()),
  withTenantContext: h.withTenantContext,
}));
vi.mock('@taxtronik/db/tenant-context', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@taxtronik/db/tenant-context')>()),
  withTenantContext: h.withTenantContext,
}));
vi.mock('@/server/rate-limit', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/server/rate-limit')>()),
  checkRateLimit: h.rateLimit,
  checkPortalWriteLimit: h.rateLimit,
  checkPortalInboxThreadLimit: h.rateLimit,
}));
vi.mock('@/server/settings/modules', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/server/settings/modules')>()),
  assertModuleEnabled: async () => undefined,
}));
vi.mock('@/server/settings/portal-features', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/server/settings/portal-features')>()),
  assertPortalFeature: async () => undefined,
}));

import { createAppointmentRequestAction } from '../appointments/actions';
import { createPlanAction } from '../bwa/plan/actions';
import { createInboxThreadAction, createInboxUploadBatchAction } from '../inbox/actions';
import { revokeOwnConsentAction, saveNotificationSettingAction } from '../settings/actions';
import { portalEreignisMeldenAction } from '../tcms/ereignis/actions';

function form(shown: string | null, fields: Record<string, string>): FormData {
  const data = new FormData();
  for (const [name, value] of Object.entries(fields)) data.set(name, value);
  if (shown !== null) data.set(SHOWN_CLIENT_FIELD, shown);
  return data;
}

// Angaben, die zur Person gehören: Die Seite nennt zusätzlich ihren Kontakt.
const PERSONAL: Record<string, (shown: string | null, contact?: string) => Promise<unknown>> = {
  saveNotificationSettingAction: (shown, contact = 'kontakt-b') =>
    saveNotificationSettingAction(
      null,
      form(shown, { enabled: 'on', [SHOWN_CONTACT_FIELD]: contact }),
    ),
  revokeOwnConsentAction: (shown, contact = 'kontakt-b') =>
    revokeOwnConsentAction(null, form(shown, { [SHOWN_CONTACT_FIELD]: contact })),
};

const ACTIONS: Record<string, (shown: string | null) => Promise<unknown>> = {
  ...PERSONAL,
  createAppointmentRequestAction: (shown) =>
    createAppointmentRequestAction(
      null,
      form(shown, {
        subject: 'Beratung',
        slot0_starts: '2099-01-13T10:00',
        slot0_ends: '2099-01-13T11:00',
      }),
    ),
  createPlanAction: (shown) =>
    createPlanAction(shown, {
      name: 'Plan',
      year: 2027,
      status: 'DRAFT',
      lines: [{ axis: 'REVENUE', amount: 1000 }],
    }),
  createInboxUploadBatchAction: (shown) =>
    createInboxUploadBatchAction(form(shown, { purpose: 'NEW_THREAD' })),
  createInboxThreadAction: (shown) =>
    createInboxThreadAction(
      form(shown, {
        subject: 'Eine Frage',
        topic: 'GENERAL',
        body: 'Guten Tag',
        clientMutationId: '00000000-0000-4000-8000-000000000001',
      }),
    ),
  portalEreignisMeldenAction: (shown) =>
    portalEreignisMeldenAction(
      null,
      form(shown, {
        typ: 'T-01',
        titel: 'Start im Onlinehandel',
        beschreibung: 'Ab Dezember verkaufen wir zusätzlich über eine Plattform.',
        datum: '2026-12-01',
      }),
    ),
};

beforeEach(() => {
  vi.clearAllMocks();
  h.rateLimit.mockResolvedValue({ ok: true });
  h.withTenantContext.mockRejectedValue(new Error('Transaktion erreicht'));
});

describe.each(Object.entries(ACTIONS))('%s', (_name, run) => {
  it.each([
    ['einen anderen Mandanten zeigt', 'mandant-a'],
    ['keinen Mandanten mitsendet', null],
  ])('schreibt nichts, wenn die Seite %s', async (_situation, shown) => {
    await expect(run(shown)).resolves.toMatchObject({ ok: false, error: PROFILE_SWITCHED });
    expect(h.withTenantContext).not.toHaveBeenCalled();
    expect(h.rateLimit).not.toHaveBeenCalled();
  });

  it('arbeitet für den angezeigten Mandanten der Sitzung', async () => {
    await run('mandant-b');
    expect(h.withTenantContext).toHaveBeenCalled();
  });
});

it.each(Object.entries(PERSONAL))(
  '%s schreibt nichts, wenn die Seite eine andere Person desselben Mandanten zeigt',
  async (_name, run) => {
    await expect(run('mandant-b', 'kontakt-x')).resolves.toMatchObject({
      ok: false,
      error: PROFILE_SWITCHED,
    });
    expect(h.withTenantContext).not.toHaveBeenCalled();
  },
);

// Diese Aktionen brauchen den Abgleich nicht: Sie hängen an der ID eines Vorgangs,
// die nur für den Mandanten der Sitzung gefunden wird, oder vergleichen selbst.
const BOUND = new Map([
  ['cancelAppointmentRequestAction', 'Terminanfrage'],
  ['updatePlanAction', 'Planung'],
  ['deletePlanAction', 'Planung'],
  ['discardInboxUploadBatchAction', 'Uploadentwurf'],
  ['addInboxMessageAction', 'Verlauf'],
  ['markInboxThreadReadAction', 'Verlauf'],
  ['saveSubmissionDraftAction', 'Formular'],
  ['submitSubmissionAction', 'Formular'],
  ['uploadFormFileAction', 'Formular'],
  ['discardFormFileAction', 'Formular'],
  ['addPortalResponseAction', 'Anforderung'],
  ['submitMasterChangeAction', 'vergleicht clientId'],
  ['submitTaxChangeAction', 'vergleicht clientId'],
  ['saveAction', 'Hilfestellung vergleicht clientId'],
  ['archiveAction', 'Hilfestellung vergleicht clientId'],
  ['reimportAction', 'Hilfestellung vergleicht clientId'],
  ['respondInteractionAction', 'Rückmeldung'],
  ['saveEmployerAction', 'Lohnvorgang'],
  ['issueEmployeeInviteAction', 'Lohnvorgang'],
  ['uploadEmployerPayrollAction', 'Lohnvorgang'],
  ['portalAufgabeSpeichernAction', 'Kontrollaufgabe'],
  ['portalAnlagenHochladenAction', 'Kontrollaufgabe'],
  ['portalAnlageEntfernenAction', 'Kontrollaufgabe'],
  ['portalAufgabeZurueckgebenAction', 'Kontrollaufgabe'],
  ['portalAufgabeBestaetigenAction', 'Kontrollaufgabe'],
  ['portalFreigabeCodeAnfordernAction', 'Freigabe'],
  ['portalFreigebenAction', 'Freigabe'],
  ['portalKenntnisnahmeAction', 'Freigabe'],
  ['switchPortalProfileAction', 'wechselt das Profil'],
  ['portalMeldungenKlaerenAction', 'wiederholt gespeicherte Meldungen'],
]);

it('verlangt für jede neue Portal-Aktion eine Entscheidung', () => {
  const root = fileURLToPath(new URL('..', import.meta.url));
  const found: string[] = [];
  for (const entry of readdirSync(root, { recursive: true, withFileTypes: true })) {
    const path = relative(root, join(entry.parentPath, entry.name)).replaceAll('\\', '/');
    if (!entry.isFile() || !/actions\.ts$/.test(path) || path.includes('__tests__')) continue;
    const source = readFileSync(join(root, path), 'utf8');
    if (!source.includes("'use server'")) continue;
    for (const [, name] of source.matchAll(/^export async function (\w+Action)\b/gm)) {
      found.push(name!);
    }
  }
  const undecided = found.filter((name) => !(name in ACTIONS) && !BOUND.has(name));
  expect(undecided).toEqual([]);
  expect(
    [...Object.keys(ACTIONS), ...BOUND.keys()].filter((name) => !found.includes(name)),
  ).toEqual([]);
});
