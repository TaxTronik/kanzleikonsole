// @vitest-environment jsdom
// Fachkatalog: DSGVO-REQUEST-EVIDENCE-001
//
// Bearbeitung einer Auskunftsanfrage vom Formular bis in PostgreSQL: Seite,
// Server-Action, Trigger und Constraints laufen echt, geschrieben wird als Rolle
// taxtronik_app unter RLS. Ersetzt sind nur Anmeldung, next/cache, Router und
// Log. Gesendet wird, was das gerenderte Formular enthält; ein vorbelegter Haken
// käme also mit.
//
// Belegt: Den Prüfvermerk setzt nur eine ausdrückliche neue Bestätigung. Ein
// ausgetauschtes oder entferntes Ergebnisdokument setzt ihn zurück, eine
// ergänzte Notiz lässt ihn stehen. Geleerte Felder und Versandangaben im offenen
// Status werden übernommen, ein überholtes Formular überschreibt nichts.
import { randomUUID } from 'node:crypto';
import { cleanup, render, screen } from '@testing-library/react';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PrismaClient } from '@taxtronik/db';

const m = vi.hoisted(() => ({ session: null as unknown }));

vi.mock('server-only', () => ({}));
vi.mock('@/server/logger', () => ({
  log: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));
vi.mock('@/server/auth/staff', () => ({ staffAuth: async () => m.session }));
vi.mock('@/server/auth/staff-page', () => ({ requireStaffPage: async () => m.session }));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn(), revalidateTag: vi.fn() }));
vi.mock('next/navigation', async (original) => ({
  ...(await original<typeof import('next/navigation')>()),
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }),
}));

import { updateStatusAction } from '../actions';
import DsgvoDetailPage from '../[id]/page';

const enabled = process.env['DSGVO_REQUEST_DB_TEST'] === '1' || process.env['DB_TESTS'] === '1';
if (!enabled && process.env['CI'] === 'true') {
  throw new Error(
    'DSGVO_REQUEST_DB_TEST=1 oder DB_TESTS=1 fehlt: in CI wird keine DB-Suite übersprungen.',
  );
}

const day = (value: string) => new Date(`${value}T00:00:00.000Z`);
const REVIEWED_AT = new Date('2026-12-10T09:00:00.000Z');
// 21.12.2026, 00:30 Uhr in Berlin, noch 20.12.2026 in UTC.
const NOW = new Date('2026-12-20T23:30:00.000Z');

(enabled ? describe : describe.skip)('Status einer DSGVO-Anfrage (PostgreSQL)', () => {
  let db!: typeof import('@taxtronik/db');
  let owner!: PrismaClient;
  let tenantId = '';
  let editorId = '';
  let reviewerId = '';
  let documentIds: string[] = [];

  beforeAll(async () => {
    db = await import('@taxtronik/db');
    owner = db.prismaOwner;
    tenantId = (
      await owner.tenant.create({
        data: { slug: `dsgvo-status-${randomUUID()}`, name: 'DSGVO-Status' },
      })
    ).id;
    const staff = async (fullName: string) =>
      (
        await owner.staffUser.create({
          data: {
            tenantId,
            email: `${randomUUID()}@example.test`,
            fullName,
            passwordHash: 'unused',
            roles: { create: { role: 'ADMIN' } },
          },
        })
      ).id;
    editorId = await staff('Ada Admin');
    reviewerId = await staff('Paul Prüfer');
    documentIds = await Promise.all(
      ['Ergebnis 1', 'Ergebnis 2'].map(
        async (title) =>
          (
            await owner.document.create({
              data: { tenantId, title, classification: 'GENERAL', mimeType: 'application/pdf' },
            })
          ).id,
      ),
    );
    m.session = {
      user: {
        id: editorId,
        tenantId,
        staffId: editorId,
        fullName: 'Ada Admin',
        roles: ['ADMIN'],
        permissions: [],
      },
    };
  });

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'], now: NOW });
  });
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  afterAll(async () => {
    await Promise.all([db?.prisma.$disconnect(), owner?.$disconnect()]);
  });

  /** Auskunftsantrag mit Ergebnis 1, geprüft am 10.12.2026 von einer anderen Person. */
  async function reviewedRequest() {
    return (
      await owner.dsgvoRequest.create({
        data: {
          tenantId,
          type: 'ACCESS',
          status: 'IN_PROGRESS',
          subjectType: 'EXTERNAL',
          subjectEmail: 'anna@example.test',
          subjectName: 'Anna Muster',
          description: 'Auskunft über alle gespeicherten Daten',
          receivedAt: day('2026-12-01'),
          dueDate: day('2027-01-04'),
          notes: 'Daten zusammengestellt',
          resultDocumentId: documentIds[0]!,
          resultReviewedAt: REVIEWED_AT,
          resultReviewedBy: reviewerId,
          createdByStaff: editorId,
        },
      })
    ).id;
  }

  const stored = (id: string) => owner.dsgvoRequest.findUniqueOrThrow({ where: { id } });

  async function openForm(id: string): Promise<HTMLFormElement> {
    cleanup();
    render(await DsgvoDetailPage({ params: Promise.resolve({ id }) }));
    return screen.getByLabelText<HTMLSelectElement>('Neuer Status').form!;
  }

  const field = (form: HTMLFormElement, name: string) =>
    form.elements.namedItem(name) as HTMLInputElement;

  function submit(form: HTMLFormElement, values: Record<string, string | boolean>) {
    for (const [name, value] of Object.entries(values)) {
      if (typeof value === 'boolean') field(form, name).checked = value;
      else field(form, name).value = value;
    }
    return updateStatusAction(null, new FormData(form));
  }

  it('wertet ein ausgetauschtes Ergebnisdokument als ungeprüft', async () => {
    const id = await reviewedRequest();
    const form = await openForm(id);

    expect(await submit(form, { resultDocumentId: documentIds[1]! })).toEqual({ ok: true });

    expect(await stored(id)).toMatchObject({
      resultDocumentId: documentIds[1],
      resultReviewedAt: null,
      resultReviewedBy: null,
    });
  });

  it('lässt Prüfdatum und prüfende Person bei einer reinen Notizänderung stehen', async () => {
    const id = await reviewedRequest();
    const form = await openForm(id);
    expect(form.textContent).toContain('Personell geprüft am 10.12.2026 von Paul Prüfer');

    expect(await submit(form, { notes: 'Daten zusammengestellt und versandt' })).toEqual({
      ok: true,
    });
    expect(await stored(id)).toMatchObject({
      notes: 'Daten zusammengestellt und versandt',
      resultReviewedAt: REVIEWED_AT,
      resultReviewedBy: reviewerId,
    });

    // Der Abschluss mit dem wahren Versandtag nach der Prüfung bleibt möglich.
    const again = await openForm(id);
    expect(
      await submit(again, {
        status: 'COMPLETED',
        responseSentAt: '2026-12-15',
        responseMethod: 'Einschreiben',
      }),
    ).toEqual({ ok: true });
    expect(await stored(id)).toMatchObject({
      status: 'COMPLETED',
      resultReviewedAt: REVIEWED_AT,
      responseSentAt: day('2026-12-15'),
    });
  });

  it('übernimmt geleerte Felder und Versandangaben im offenen Status', async () => {
    const id = await reviewedRequest();
    const form = await openForm(id);

    expect(
      await submit(form, {
        notes: '',
        resultDocumentId: '',
        responseSentAt: '2026-12-15',
        responseMethod: 'Einschreiben',
        rejectionReason: 'Identität nicht nachgewiesen',
      }),
    ).toEqual({ ok: true });
    expect(await stored(id)).toMatchObject({
      status: 'IN_PROGRESS',
      notes: null,
      resultDocumentId: null,
      resultReviewedAt: null,
      resultReviewedBy: null,
      responseSentAt: day('2026-12-15'),
      responseMethod: 'Einschreiben',
      rejectionReason: 'Identität nicht nachgewiesen',
      completedAt: null,
    });

    const reopened = await openForm(id);
    expect(
      ['notes', 'resultDocumentId', 'responseSentAt', 'responseMethod', 'rejectionReason'].map(
        (name) => field(reopened, name).value,
      ),
    ).toEqual(['', '', '2026-12-15', 'Einschreiben', 'Identität nicht nachgewiesen']);
    expect(
      await submit(reopened, { responseSentAt: '', responseMethod: '', rejectionReason: '' }),
    ).toEqual({ ok: true });
    expect(await stored(id)).toMatchObject({
      responseSentAt: null,
      responseMethod: null,
      rejectionReason: null,
    });
  });

  it('setzt den Prüfvermerk nur bei ausdrücklicher neuer Bestätigung', async () => {
    const id = await reviewedRequest();
    const form = await openForm(id);
    expect(field(form, 'resultReviewConfirmed').checked).toBe(false);

    expect(await submit(form, { resultReviewConfirmed: true })).toEqual({ ok: true });
    expect(await stored(id)).toMatchObject({ resultReviewedAt: NOW, resultReviewedBy: editorId });
    const [entry] = await owner.auditLog.findMany({
      where: { tenantId, resourceId: id },
      select: { before: true, after: true },
    });
    expect(entry!.before).toMatchObject({ resultReviewedAt: REVIEWED_AT.toISOString() });
    expect(entry!.after).toMatchObject({ resultReviewedAt: NOW.toISOString() });
  });

  it('lehnt eine Prüfbestätigung ohne Ergebnis ab', async () => {
    const id = await reviewedRequest();
    const form = await openForm(id);

    expect(await submit(form, { resultDocumentId: '', resultReviewConfirmed: true })).toEqual({
      ok: false,
      error: 'Es ist noch kein Ergebnis hinterlegt, dessen Prüfung bestätigt werden könnte.',
    });
    expect(await stored(id)).toMatchObject({ resultDocumentId: documentIds[0] });
  });

  it('überschreibt mit einem überholten Formular nichts', async () => {
    const id = await reviewedRequest();
    const stale = await openForm(id);
    await owner.dsgvoRequest.update({
      where: { id },
      data: { notes: 'Inzwischen ergänzt', updatedAt: new Date(NOW.getTime() + 1_000) },
    });

    expect(await submit(stale, { notes: '' })).toEqual({
      ok: false,
      error: 'Die Anfrage wurde inzwischen geändert. Bitte Seite neu laden.',
    });
    expect(await stored(id)).toMatchObject({ notes: 'Inzwischen ergänzt' });
  });
});
