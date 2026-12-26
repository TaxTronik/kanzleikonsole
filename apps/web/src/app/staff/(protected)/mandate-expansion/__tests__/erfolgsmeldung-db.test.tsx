// @vitest-environment jsdom
// Fachkatalog: CLIENT-OFFBOARDING-001, VDB-PREPARATION-001, MANDATE-STRUCTURE-001
//
// Schlussprüfung 2026-12-22: Formulare, die die Seite mit dem gespeicherten Stand neu
// aufbaut, zeigten ihre Meldung nie. Sie bleibt stehen, der Tastaturfokus geht auf
// sie über, und beim Abschluss des Mandats bleibt auch der Teilerfolg lesbar. Echte
// Seiten und Actions gegen PostgreSQL (Rolle taxtronik_app); ersetzt sind Sitzung,
// next/cache, Router, Navigation und Sitzungswiderruf.
import { randomUUID } from 'node:crypto';
import type { ReactElement } from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  assertLoopbackDatabase,
  createInboxClient,
  createInboxDbFixture,
  staffSessionOf,
  type InboxDbFixture,
} from '@/server/inbox/__tests__/inbox-db-fixture';

const h = vi.hoisted(() => {
  // jsdom bringt ein eigenes Uint8Array mit; Prisma prüft Bytes gegen das von Node.
  globalThis.Uint8Array = Object.getPrototypeOf(Buffer) as Uint8ArrayConstructor;
  return { session: null as unknown, widerruf: vi.fn() };
});
vi.mock('server-only', () => ({}));
vi.mock('@/server/logger', () => ({
  log: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));
vi.mock('@/server/auth/staff', () => ({ staffAuth: async () => h.session }));
vi.mock('@/server/auth/portal', () => ({ portalAuth: async () => null }));
vi.mock('@/server/auth/staff-page', () => ({ requireStaffPage: async () => h.session }));
vi.mock('@/server/auth/revocation', () => ({ revokeAllSessions: h.widerruf }));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn(), revalidateTag: vi.fn() }));
vi.mock('next/navigation', async (original) => ({
  ...(await original<typeof import('next/navigation')>()),
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }),
}));
vi.mock('../common', () => ({
  expansionPage: async () => {
    const { user } = h.session as { user: { tenantId: string; staffId: string } };
    return {
      session: h.session,
      ctx: { tenantId: user.tenantId, actorId: user.staffId, actorType: 'STAFF' },
    };
  },
  ExpansionNavigation: () => null,
  ClientSelect: () => null,
}));

import { prisma, prismaOwner as owner } from '@taxtronik/db';
import { ohneSchutztrigger } from '@taxtronik/db/testing/admin-verbindung';
import { GwgStructurePanel } from '@/components/mandate-expansion/gwg-structure-panel';
import { handoverPreparationHash } from '@/server/mandate-expansion/offboarding';
import { saveStructureAction } from '../actions';
import OffboardingPage from '../offboarding/page';
import { bindGwgStructureAction } from '../structure/gwg-actions';
import VdbPage from '../vdb/page';

const enabled = process.env['DB_TESTS'] === '1';
if (!enabled && process.env['CI'] === 'true') {
  throw new Error('DB_TESTS=1 fehlt: in CI wird keine DB-Suite übersprungen.');
}
if (enabled) assertLoopbackDatabase('DB_TESTS');

(enabled ? describe : describe.skip)('Erfolgsmeldung nach dem Neuaufbau (PostgreSQL)', () => {
  let f: InboxDbFixture;

  beforeAll(async () => {
    const [role] = await prisma.$queryRaw<Array<{ name: string }>>`SELECT current_user AS name`;
    expect(role?.name).toBe('taxtronik_app');
    f = await createInboxDbFixture(owner);
    await owner.tenantSetting.create({
      data: {
        tenantId: f.tenantId,
        key: 'modules',
        value: { mandateOffboarding: true, mandateStructure: true, vdbPreparation: true },
      },
    });
    h.session = staffSessionOf(f.tenantId, f.adminId, 'ADMIN');
  });
  beforeEach(() => void h.widerruf.mockReset().mockResolvedValue(undefined));
  afterEach(cleanup);
  afterAll(async () => {
    if (f) {
      const { auditFixturesEntfernen } = await import('@taxtronik/db/testing/audit-aufraeumen');
      await auditFixturesEntfernen([f.tenantId]);
    }
    await Promise.all([prisma.$disconnect(), owner.$disconnect()]);
  });

  const meldung = () => screen.queryByText('Gespeichert.');

  /** Sendet über den Knopf und baut danach die Seite aus dem gespeicherten Stand neu auf. */
  async function speichern(
    knopf: string,
    seite: () => Promise<ReactElement | null>,
    felder: ReadonlyArray<readonly [RegExp, string]>,
    bestaetigung?: RegExp,
  ) {
    const { rerender } = render(await seite());
    for (const [label, value] of felder)
      fireEvent.change(screen.getByLabelText(label), { target: { value } });
    if (bestaetigung) fireEvent.click(screen.getByLabelText(bestaetigung));
    const button = screen.getByRole('button', { name: knopf });
    button.focus();
    await act(async () => void fireEvent.click(button));
    // Nicht vi.waitFor: Dessen 1 s reicht unter Last nicht für eine Action gegen PostgreSQL.
    // Die Frist aus dom-setup.ts begrenzt nur den Fehlerfall.
    await waitFor(() => expect(button.closest('form')!.getAttribute('aria-busy')).toBeNull());
    rerender(await seite());
  }

  const offboarding = (clientId: string) => () =>
    OffboardingPage({ searchParams: Promise.resolve({ clientId }) });
  const vorbereiten = (clientId: string) =>
    speichern(
      'Freigaben und Prüfstand speichern',
      offboarding(clientId),
      [
        [/^Bestätigter Empfänger/, 'Beispiel KG, Marktplatz 1'],
        [/^Übergabe offener Fristen/, 'Fristen übernimmt die Beispiel KG.'],
        [/^Aufbewahrungsprüfung/, 'Keine individuellen Ausnahmen bekannt.'],
      ],
      /^Empfänger, jede ausgewählte Fassung/,
    );

  it('Mandatsübergabe: nach der ersten Vorbereitung', async () => {
    await vorbereiten(f.clientId);
    expect(screen.getByText(/ · Vorbereitet · /)).toBeTruthy();
    expect(meldung()).toBeTruthy();
    expect(document.activeElement).toBe(meldung());
  });

  it('VDB: nach dem Protokollieren eines Nachweises', async () => {
    await ohneSchutztrigger((tx) =>
      tx.powerOfAttorney.create({
        data: {
          tenantId: f.tenantId,
          clientId: f.clientId,
          signerEmail: 'anna.muster@example.test',
          signerName: 'Anna Muster',
          subject: 'Vollmacht Steuern',
          scope: 'Vertretung in Steuersachen',
          validFrom: new Date('2026-01-01T00:00:00.000Z'),
          status: 'SIGNED',
          signedAt: new Date(),
          createdByStaff: f.adminId,
        },
      }),
    );
    await speichern(
      'Nachweis unveränderlich protokollieren',
      () => VdbPage({ searchParams: Promise.resolve({ clientId: f.clientId }) }),
      [[/^Prüfung \/ Herkunft/, 'Vollmacht liegt unterschrieben vor.']],
    );
    expect(screen.getByText('Nachweisverlauf (1)')).toBeTruthy();
    expect(meldung()).toBeTruthy();
    expect(document.activeElement).toBe(meldung());
  });

  it('GwG-Prüfung: nach dem Binden einer Strukturversion', async () => {
    await owner.gwgCheck.create({ data: { tenantId: f.tenantId, clientId: f.clientId } });
    const struktur = new FormData();
    struktur.set(
      'structure',
      JSON.stringify({
        clientId: f.clientId,
        expectedRevision: 0,
        note: '',
        nodes: [
          {
            key: randomUUID(),
            kind: 'CLIENT',
            label: 'x',
            linkedClientId: f.clientId,
            x: 10,
            y: 10,
          },
        ],
        edges: [],
      }),
    );
    expect(await saveStructureAction(null, struktur)).toEqual({ ok: true });
    await speichern(
      'Version für diese GwG-Prüfung binden',
      () =>
        GwgStructurePanel({
          session: h.session as Parameters<typeof GwgStructurePanel>[0]['session'],
          clientId: f.clientId,
          bindAction: bindGwgStructureAction,
        }),
      [[/^Herkunft, Bedeutung/, 'Arbeitsgrundlage laut Gesellschafterliste']],
      /^Ich bestätige diese konkrete Strukturversion/,
    );
    expect(screen.getByText(/ · Übernahme 1 · Strukturversion 1$/)).toBeTruthy();
    expect(meldung()).toBeTruthy();
    // Das Formular bleibt stehen und mit ihm der Fokus.
    expect(document.activeElement).toBe(
      screen.getByRole('button', { name: 'Version für diese GwG-Prüfung binden' }),
    );
  });

  it('Mandatsabschluss: nennt einen nicht bestätigten Token-Widerruf auch nach dem Neuaufbau', async () => {
    const { clientId, contactId } = await createInboxClient(owner, f.tenantId, f.adminId);
    await vorbereiten(clientId);
    cleanup();
    const run = await owner.mandateOffboarding.findFirstOrThrow({
      where: { clientId, completedAt: null },
      include: { documents: true },
    });
    const document = await owner.document.create({
      data: {
        tenantId: f.tenantId,
        clientId,
        title: 'Prüfprotokoll',
        classification: 'GOBD_TAX',
        mimeType: 'application/pdf',
        versions: {
          create: {
            versionNo: 1,
            storageBucket: 'gobd',
            storageKey: `tenants/${f.tenantId}/${randomUUID()}.pdf`,
            sha256: Buffer.alloc(32, 1),
            sizeBytes: 8n,
            createdById: f.adminId,
            scanStatus: 'CLEAN',
            scanCompletedAt: new Date(),
          },
        },
      },
      include: { versions: true },
    });
    await ohneSchutztrigger((tx) =>
      tx.mandateArtifact.create({
        data: {
          tenantId: f.tenantId,
          clientId,
          offboardingId: run.id,
          sourceKey: `offboarding:${run.id}:PROTOCOL`,
          sourceHash: handoverPreparationHash(run),
          generatorVersion: 'mandate-artifact-test',
          manifest: {},
          kind: 'OFFBOARDING',
          groupKey: 'PROTOCOL',
          classification: 'GOBD_TAX',
          documentId: document.id,
          documentVersionId: document.versions[0]!.id,
          outputHash: '01'.repeat(32),
          status: 'READY',
          createdBy: f.adminId,
          completedAt: new Date(),
        },
      }),
    );
    h.widerruf.mockRejectedValue(new Error('Redis nicht erreichbar'));
    await speichern(
      'Mandat jetzt beenden und Portal sperren',
      offboarding(clientId),
      [],
      /^Ich habe den gespeicherten Prüfstand/,
    );
    expect(h.widerruf).toHaveBeenCalledWith('portal', contactId);
    expect(screen.getByText(/^Mandat beendet seit /)).toBeTruthy();
    expect(screen.queryByRole('button', { name: /^Mandat jetzt beenden/ })).toBeNull();
    expect(screen.getByRole('alert').textContent).toMatch(
      /Token-Widerrufe konnten nicht bestätigt werden/,
    );
  });
});
