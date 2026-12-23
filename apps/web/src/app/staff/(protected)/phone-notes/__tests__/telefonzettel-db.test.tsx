// Fachkatalog: REMINDER-TICKET-001, ACCESS-CLIENT-MODE-001
//
// Telefonzettel gegen PostgreSQL mit der App-Rolle: Reihenfolge der Listen
// (NULL-Sortierung entscheidet die Datenbank), Übernahme als Wiedervorlage und
// Zettel an eine inzwischen deaktivierte Person.
import { renderToStaticMarkup } from 'react-dom/server';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { WorkflowDbFixture } from '@/server/workflows/__tests__/workflow-db-fixture';

const m = vi.hoisted(() => ({ session: null as unknown }));
vi.mock('server-only', () => ({}));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));
vi.mock('next/navigation', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/navigation')>()),
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }),
}));
vi.mock('@/server/auth/staff', () => ({
  staffAuth: async () => m.session,
  fibuAuditorAuth: async () => null,
}));
vi.mock('../new-form', () => ({ NewPhoneNoteForm: () => null }));
vi.mock('@/app/staff/(protected)/clients/[id]/quick-phone-note', () => ({
  QuickPhoneNote: () => null,
}));

import { withTenantContext } from '@taxtronik/db';
import { workflowDbFixture } from '@/server/workflows/__tests__/workflow-db-fixture';
import { startClientCockpitBlocks } from '../../clients/[id]/_data';
import { PhoneNotesCockpitBlock, RemindersCockpitBlock } from '../../clients/[id]/cockpit-blocks';
import { PhoneNotesWidget } from '../../dashboard/widgets/list-widgets';
import { GET as ladeWiedervorlagen } from '@/app/api/staff/clients/[id]/reminders/route';
import { phoneNoteToReminderAction } from '../actions';
import PhoneNotesPage from '../page';

const enabled = process.env.DB_TESTS === '1';
if (!enabled && process.env.CI === 'true') {
  throw new Error('DB_TESTS=1 fehlt: in CI wird keine DB-Suite übersprungen.');
}

(enabled ? describe : describe.skip)('Telefonzettel gegen PostgreSQL', () => {
  let f!: WorkflowDbFixture;

  beforeAll(async () => {
    f = await workflowDbFixture();
    m.session = f.session;
    await f.owner.tenantSetting.update({
      where: { tenantId_key: { tenantId: f.tenantId, key: 'modules' } },
      data: { value: { phoneNotes: true, reminders: true } },
    });
  });
  afterAll(async () => f?.close());
  beforeEach(async () => {
    await f.owner.clientReminder.deleteMany({ where: { tenantId: f.tenantId } });
    await f.owner.phoneNote.deleteMany({ where: { tenantId: f.tenantId } });
    await f.owner.staffUser.update({ where: { id: f.kollegeId }, data: { active: true } });
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllEnvs();
  });

  const zettel = (data: {
    subject: string;
    createdAt?: Date;
    readAt?: Date | null;
    doneAt?: Date | null;
    forwardToStaff?: string | null;
  }) => ({
    tenantId: f.tenantId,
    clientId: f.clientId,
    callerName: 'Erika Beispiel',
    body: 'Bitte zurückrufen.',
    takenByStaff: f.staffId,
    ...data,
  });
  const seite = async (page?: string) =>
    renderToStaticMarkup(await PhoneNotesPage({ searchParams: Promise.resolve({ page }) }));
  const widget = () =>
    withTenantContext(
      { tenantId: f.tenantId, actorId: f.staffId, actorType: 'STAFF' },
      async (tx) =>
        renderToStaticMarkup(
          await PhoneNotesWidget({
            tx,
            tenantId: f.tenantId,
            staffId: f.staffId,
            clientAccess: {},
            modules: { phoneNotes: true },
          } as never),
        ),
    );
  const cockpit = async () => {
    const loads = startClientCockpitBlocks(
      { tenantId: f.tenantId, actorId: f.staffId, actorType: 'STAFF' },
      f.session,
      f.clientId,
      { phoneNotes: true, reminders: true } as never,
    );
    const html = renderToStaticMarkup(
      <>
        {await PhoneNotesCockpitBlock({
          data: loads.phoneNotes,
          clientId: f.clientId,
          contacts: [],
          staffId: f.staffId,
        })}
        {await RemindersCockpitBlock({
          data: loads.reminders,
          clientId: f.clientId,
          staffId: f.staffId,
          isAdmin: true,
        })}
      </>,
    );
    await Promise.all(Object.values(loads));
    return html;
  };
  const reihenfolge = (html: string) => [
    ...new Set(html.match(/(?:Neu|Gelesen|Erledigt) \d{3}/g) ?? []),
  ];

  describe('Ungelesene zuerst', () => {
    // Gelesene Zettel sind jünger als die ungelesenen: Nur der Lesestand, nicht
    // das Alter, darf die ungelesenen nach vorn bringen.
    const anlegen = (gelesen: number) =>
      f.owner.phoneNote.createMany({
        data: [
          ...Array.from({ length: gelesen }, (_, i) =>
            zettel({
              subject: `Gelesen ${String(i).padStart(3, '0')}`,
              createdAt: new Date(Date.UTC(2026, 11, 10, 8, i)),
              readAt: new Date(Date.UTC(2026, 11, 11, 8, i)),
            }),
          ),
          zettel({ subject: 'Neu 001', createdAt: new Date('2026-12-01T08:00:00Z') }),
          zettel({ subject: 'Neu 002', createdAt: new Date('2026-12-02T08:00:00Z') }),
          zettel({
            subject: 'Erledigt 001',
            createdAt: new Date('2026-12-03T08:00:00Z'),
            doneAt: new Date('2026-12-04T08:00:00Z'),
          }),
        ],
      });

    it('auf der ersten Seite auch bei mehr als 100 gelesenen offenen Zetteln', async () => {
      await anlegen(101);
      const html = await seite();
      const namen = reihenfolge(html);
      expect(namen.slice(0, 2)).toEqual(['Neu 002', 'Neu 001']);
      expect(namen).toHaveLength(50);
      expect(html).toContain('103 offen');
      expect(html).toContain('2 ungelesen');
    });

    it('im Dashboard-Widget auch bei mehr als 20 gelesenen offenen Zetteln', async () => {
      await anlegen(21);
      const namen = reihenfolge(await widget());
      expect(namen.slice(0, 2)).toEqual(['Neu 002', 'Neu 001']);
      expect(namen).toHaveLength(20);
      expect(namen).not.toContain('Erledigt 001');
    });

    it('Erledigtes bleibt hinter allem Offenen', async () => {
      await anlegen(3);
      const namen = reihenfolge(await seite());
      expect(namen.slice(0, 2)).toEqual(['Neu 002', 'Neu 001']);
      expect(namen.at(-1)).toBe('Erledigt 001');
    });
  });

  // Nur Erledigtes jenseits der Mengengrenze: Sichtbar bleibt, was zuletzt
  // erledigt wurde, sonst verschwände ein Eintrag beim Abhaken spurlos.
  describe('Zuletzt Erledigtes fällt nicht aus der Liste', () => {
    const erledigtAm = (i: number) => new Date(Date.UTC(2026, 10, 1, 8, i));
    const erledigteZettel = (anzahl: number) =>
      f.owner.phoneNote.createMany({
        data: Array.from({ length: anzahl }, (_, i) =>
          zettel({
            subject: `Erledigt ${String(i).padStart(3, '0')}`,
            createdAt: new Date('2026-10-01T08:00:00Z'),
            doneAt: erledigtAm(i),
          }),
        ),
      });

    it('auf der Telefonzettel-Seite bei mehr als 100 erledigten', async () => {
      await erledigteZettel(101);
      const namen = reihenfolge(await seite());
      expect(namen).toHaveLength(50);
      expect(namen[0]).toBe('Erledigt 100');
      expect(reihenfolge(await seite('3'))).toEqual(['Erledigt 000']);
    });

    it('im Mandanten-Cockpit bei mehr als 20 erledigten', async () => {
      await erledigteZettel(21);
      const namen = reihenfolge(await cockpit());
      expect(namen).toHaveLength(20);
      expect(namen[0]).toBe('Erledigt 020');
    });

    it('bei Wiedervorlagen im Cockpit und beim Nachladen, mehr als 50 erledigte', async () => {
      await f.owner.clientReminder.createMany({
        data: Array.from({ length: 51 }, (_, i) => ({
          tenantId: f.tenantId,
          clientId: f.clientId,
          subject: `Erledigt ${String(i).padStart(3, '0')}`,
          dueDate: new Date('2026-11-15T00:00:00.000Z'),
          createdByStaff: f.staffId,
          doneByStaff: f.staffId,
          doneAt: erledigtAm(i),
        })),
      });
      const antwort = await ladeWiedervorlagen(
        new Request(`https://fixture.test/api/staff/clients/${f.clientId}/reminders`),
        { params: Promise.resolve({ id: f.clientId }) },
      );
      const { items } = (await antwort.json()) as { items: Array<{ subject: string }> };
      for (const namen of [reihenfolge(await cockpit()), items.map((item) => item.subject)]) {
        expect(namen).toHaveLength(50);
        expect(namen[0]).toBe('Erledigt 050');
        expect(namen).not.toContain('Erledigt 000');
      }
    });
  });

  describe('Übernahme als Wiedervorlage', () => {
    it.each([
      ['tagsüber aufgenommen', '2026-12-14T10:00:00Z', '14.12.2026'],
      ['kurz nach Mitternacht in Berlin aufgenommen', '2026-12-13T23:30:00Z', '14.12.2026'],
    ])('nennt den Tag der Notiz, %s', async (_fall, createdAt, erwartet) => {
      const { id } = await f.owner.phoneNote.create({
        data: {
          ...zettel({ subject: 'Rückruf', createdAt: new Date(createdAt) }),
          callerPhone: '0123 456',
        },
      });
      vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-21T09:00:00Z') });
      expect(await phoneNoteToReminderAction({ id, dueDate: '2026-12-22' })).toMatchObject({
        ok: true,
      });
      const ticket = await f.owner.clientReminder.findFirstOrThrow({ where: { phoneNoteId: id } });
      expect(ticket.notes).toBe(
        `Telefonnotiz vom ${erwartet} (Tel 0123 456)\n\nBitte zurückrufen.`,
      );
    });
  });

  describe('Zettel an eine deaktivierte Person', () => {
    beforeEach(async () => {
      await f.owner.phoneNote.create({
        data: zettel({ subject: 'Rückruf', forwardToStaff: f.kollegeId }),
      });
    });

    it('nennt die Person, solange sie aktiv ist, ohne Zusatz', async () => {
      for (const html of [await seite(), await cockpit()]) {
        expect(html).toContain('an Max Beispiel');
        expect(html).not.toContain('nicht mehr wählbar');
      }
    });

    it('nennt sie danach weiter, auf der Seite und im Mandanten-Cockpit', async () => {
      await f.owner.staffUser.update({ where: { id: f.kollegeId }, data: { active: false } });
      expect(await seite()).toContain('an Max Beispiel (nicht mehr wählbar)');
      expect(await cockpit()).toContain('an Max Beispiel (nicht mehr wählbar)');
    });

    it('nennt sie im Cockpit auch an ihren Wiedervorlagen', async () => {
      await f.owner.phoneNote.deleteMany({ where: { tenantId: f.tenantId } });
      await f.owner.clientReminder.create({
        data: {
          tenantId: f.tenantId,
          clientId: f.clientId,
          subject: 'Belege prüfen',
          dueDate: new Date('2027-01-15T00:00:00.000Z'),
          createdByStaff: f.staffId,
          assignees: { create: { staffId: f.kollegeId } },
        },
      });
      await f.owner.staffUser.update({ where: { id: f.kollegeId }, data: { active: false } });
      const html = await cockpit();
      expect(html).toContain('Belege prüfen');
      expect(html).toContain('· Max Beispiel');
    });
  });
});
