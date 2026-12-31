// Fachkatalog: ABSENCE-CALENDAR-001
//
// Urlaub und Abwesenheiten über die echten Server-Actions gegen PostgreSQL mit
// der App-Rolle. Die Uhr und die Zeitzone stehen wie in den Containern
// (TZ=Europe/Berlin); der Testlauf selbst läuft sonst in UTC und sähe weder die
// Zeitumstellung noch den Tageswechsel vor UTC-Mitternacht.
import { randomUUID } from 'node:crypto';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { dbSuite } from '@taxtronik/db/testing/db-suite';
import { createVerifiedLegalEntityGwgFixture } from '@taxtronik/db/testing/gwg-fixture';
import { mandantengrenze } from '@taxtronik/db/testing/mandantengrenze';
import type { PrismaClient } from '@taxtronik/db';
import type { StaffSession } from '@/server/auth/staff';

const m = vi.hoisted(() => ({ session: null as unknown, emit: vi.fn() }));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));
vi.mock('next/navigation', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/navigation')>()),
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }),
}));
vi.mock('@/server/auth/staff', () => ({
  staffAuth: async () => m.session,
  fibuAuditorAuth: async () => null,
}));
vi.mock('@/server/n8n/emit', () => ({ emitN8nEvent: m.emit }));

import { withTenantContext } from '@taxtronik/db';
import { fmtIsoDate } from '@/lib/fmt';
import { loadAbsenceCoverage } from '@/server/absences/coverage';
import { loadTeamAbsencesTx } from '@/server/absences/team';
import {
  cancelVacationAction,
  createVacationRequestAction,
  decideVacationAction,
  endAbsenceAction,
  reportAbsenceAction,
} from '../actions';
import AbsencesCalendarPage from '../calendar/page';
import AbsencesPage from '../page';

type Person = 'antrag' | 'leitung' | 'ausgeschieden' | 'vertretung' | 'pruefer';

// Alles gilt auch, wenn die Datenbank Anträge und Meldungen nur der Person selbst und dem
// Recht „Abwesenheiten entscheiden“ zeigt.
dbSuite.each([
  ['kanzleiweit sichtbar', false],
  ['nur eigene sichtbar', true],
])('Urlaub und Abwesenheiten, %s', (_name, grenze) => {
  if (grenze) mandantengrenze('absence', 'vacation_request');

  let owner!: PrismaClient;
  let app!: PrismaClient;
  let tenantId = '';
  let clientId = '';
  const staff: Record<Person, string> = {
    antrag: '',
    leitung: '',
    ausgeschieden: '',
    vertretung: '',
    pruefer: '',
  };

  const form = (values: Record<string, string>) => {
    const data = new FormData();
    for (const [key, value] of Object.entries(values)) data.append(key, value);
    return data;
  };
  const session = (person: Person) =>
    ({
      user: {
        id: staff[person],
        staffId: staff[person],
        tenantId,
        email: `${person}@example.test`,
        name: `Person ${person}`,
        fullName: `Person ${person}`,
        roles: [person === 'leitung' ? 'PARTNER' : 'EMPLOYEE'],
        permissions: person === 'vertretung' ? ['ABSENCE_DECIDE'] : [],
        accountKind: 'STAFF',
      },
    }) as unknown as StaffSession;
  const as = <T,>(person: Person, run: () => Promise<T>): Promise<T> => {
    m.session = session(person);
    return run();
  };
  const seite = (person: Person) =>
    as(person, async () =>
      renderToStaticMarkup(await AbsencesPage({ searchParams: Promise.resolve({}) })),
    );
  const uhr = (at: string) => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(at));
  };
  const beantrage = (startDate: string, endDate: string) =>
    as('antrag', () => createVacationRequestAction(null, form({ startDate, endDate, reason: '' })));
  const letzterAntrag = () =>
    owner.vacationRequest.findFirstOrThrow({ where: { tenantId }, orderBy: { createdAt: 'desc' } });
  const hinweise = (staffId: string) => owner.notification.findMany({ where: { staffId } });

  beforeAll(async () => {
    ({ prisma: app } = await import('@taxtronik/db'));
    ({ prismaOwner: owner } = await import('@taxtronik/db/owner-client'));
    const suffix = randomUUID();
    tenantId = (
      await owner.tenant.create({ data: { slug: `abw-${suffix}`, name: 'Kanzlei Beispiel' } })
    ).id;
    for (const person of Object.keys(staff) as Person[]) {
      staff[person] = (
        await owner.staffUser.create({
          data: {
            tenantId,
            email: `${person}-${suffix}@example.test`,
            fullName: `Person ${person}`,
            passwordHash: 'x',
            // Ein Prüferkonto trägt keine Rollen.
            ...(person === 'pruefer'
              ? { accountKind: 'FIBU_AUDITOR' }
              : { roles: { create: { role: person === 'leitung' ? 'PARTNER' : 'EMPLOYEE' } } }),
          },
        })
      ).id;
    }
    await owner.staffPermission.create({
      data: { staffUserId: staff.vertretung, permission: 'ABSENCE_DECIDE' },
    });
    clientId = (
      await owner.client.create({ data: { tenantId, kind: 'JURPERS', name: 'Max Beispiel GmbH' } })
    ).id;
    await owner.clientResponsibility.create({
      data: { tenantId, clientId, staffId: staff.ausgeschieden, role: 'HAUPTBEARBEITER' },
    });
  });

  afterAll(async () => {
    await Promise.all([owner?.$disconnect(), app?.$disconnect()]);
  });

  beforeEach(async () => {
    vi.stubEnv('TZ', 'Europe/Berlin');
    // Beleg, dass die Zeitzone im Prozess wirklich gilt: Sommer +2, Winter +1.
    expect(new Date('2026-07-01T00:00:00Z').getTimezoneOffset()).toBe(-120);
    expect(new Date('2026-12-01T00:00:00Z').getTimezoneOffset()).toBe(-60);
    await owner.vacationRequest.deleteMany({ where: { tenantId } });
    await owner.absence.deleteMany({ where: { tenantId } });
    await owner.notification.deleteMany({ where: { tenantId } });
    await owner.staffUser.updateMany({ where: { tenantId }, data: { active: true } });
    m.emit.mockReset().mockResolvedValue({ ok: true });
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllEnvs();
  });

  describe('Werktage eines Urlaubsantrags', () => {
    it.each([
      ['über die Herbstumstellung 2026', '2026-10-19', '2026-10-30', 10],
      ['vom Freitag vor bis zum Montag nach der Umstellung', '2026-10-23', '2026-10-26', 2],
      [
        'ab dem Umstellungssonntag, Ende nach der Umstellung im Folgejahr',
        '2027-10-25',
        '2027-11-05',
        10,
      ],
      ['ab dem Umstellungssonntag 2026', '2026-10-25', '2026-10-30', 5],
      ['über die Frühjahrsumstellung 2026', '2026-03-23', '2026-04-03', 10],
      ['ab dem Umstellungssonntag im Frühjahr', '2026-03-29', '2026-04-03', 5],
      ['über den Jahreswechsel, Feiertage zählen mit', '2026-12-21', '2027-01-01', 10],
      ['nur ein Wochenende', '2026-10-24', '2026-10-25', 0],
      ['ein einzelner Montag nach der Umstellung', '2026-10-26', '2026-10-26', 1],
    ])('%s', async (_fall, start, ende, erwartet) => {
      expect(await beantrage(start, ende)).toMatchObject({ ok: true });
      const antrag = await letzterAntrag();
      expect(antrag.workdays).toBe(erwartet);
      // Derselbe Wert in Hinweis, Audit und n8n-Ereignis.
      const [hinweis] = await hinweise(staff.leitung);
      expect(hinweis!.body).toBe(
        `${fmtIsoDate(start)} – ${fmtIsoDate(ende)} (${erwartet} Werktag${erwartet === 1 ? '' : 'e'})`,
      );
      const audit = await owner.auditLog.findFirstOrThrow({
        where: { tenantId, action: 'vacation.request', resourceId: antrag.id },
      });
      expect(audit.after).toMatchObject({ workdays: erwartet });
      expect(m.emit).toHaveBeenCalledWith(
        'staff.vacation_requested',
        expect.objectContaining({ workdays: erwartet }),
        { tenantId },
      );
    });
  });

  it.each([
    ['', '21.12.2026 – offen'],
    ['2027-01-04', '21.12.2026 – 04.01.2027'],
  ])('nennt im Hinweis zur Meldung den Zeitraum (Ende „%s“)', async (endDate, erwartet) => {
    await as('antrag', () =>
      reportAbsenceAction(null, form({ kind: 'OTHER', startDate: '2026-12-21', endDate })),
    );
    expect((await hinweise(staff.leitung)).map((h) => h.body)).toEqual([erwartet]);
  });

  describe('Ende und Beginn', () => {
    const melde = (startDate: string, endDate: string) =>
      as('antrag', () => reportAbsenceAction(null, form({ kind: 'SICKNESS', startDate, endDate })));
    const anzahl = async () =>
      (await owner.vacationRequest.count({ where: { tenantId } })) +
      (await owner.absence.count({ where: { tenantId } }));

    it.each([
      ['Urlaub', beantrage],
      ['Abwesenheit', melde],
    ])('%s: ein Ende vor dem Beginn wird am Enddatum abgelehnt', async (_name, sende) => {
      expect(await sende('2026-12-21', '2026-12-20')).toMatchObject({
        ok: false,
        error: 'Bitte prüfen Sie die markierten Angaben.',
        fieldErrors: { endDate: ['Das Enddatum darf nicht vor dem Beginn liegen.'] },
      });
      expect(await anzahl()).toBe(0);
    });

    it.each([
      ['Urlaub', beantrage],
      ['Abwesenheit', melde],
    ])('%s: derselbe Tag wird angenommen', async (_name, sende) => {
      expect(await sende('2026-12-21', '2026-12-21')).toMatchObject({ ok: true });
      expect(await anzahl()).toBe(1);
    });
  });

  describe('Beenden einer offenen Abwesenheit', () => {
    it.each([
      ['Winter, 00:30 Uhr Berlin', '2026-12-20T23:30:00Z', '2026-12-21'],
      ['Sommer, 01:59 Uhr Berlin', '2026-07-05T23:59:00Z', '2026-07-06'],
      ['Winter, 23:30 Uhr Berlin', '2026-12-20T22:30:00Z', '2026-12-20'],
      ['tagsüber', '2026-12-21T12:00:00Z', '2026-12-21'],
    ])('%s speichert den Berliner Tag', async (_fall, jetzt, erwartet) => {
      uhr(jetzt);
      expect(
        await as('antrag', () =>
          reportAbsenceAction(null, form({ kind: 'SICKNESS', startDate: '2026-06-01' })),
        ),
      ).toMatchObject({ ok: true });
      const offen = await owner.absence.findFirstOrThrow({ where: { tenantId } });
      expect(offen.endDate).toBeNull();
      expect(
        await as('antrag', () => endAbsenceAction(null, form({ id: offen.id }))),
      ).toMatchObject({ ok: true });
      const beendet = await owner.absence.findUniqueOrThrow({ where: { id: offen.id } });
      expect(beendet.endDate).toEqual(new Date(`${erwartet}T00:00:00Z`));
    });

    it('endet nie vor dem Beginn: Meldung für morgen, sofort beendet', async () => {
      uhr('2026-12-20T23:30:00Z');
      await as('antrag', () =>
        reportAbsenceAction(null, form({ kind: 'OTHER', startDate: '2026-12-22' })),
      );
      const offen = await owner.absence.findFirstOrThrow({ where: { tenantId } });
      await as('antrag', () => endAbsenceAction(null, form({ id: offen.id })));
      expect((await owner.absence.findUniqueOrThrow({ where: { id: offen.id } })).endDate).toEqual(
        new Date('2026-12-22T00:00:00Z'),
      );
    });

    it('am Tag des Beginns kurz nach Mitternacht bleibt es bei einem Tag', async () => {
      uhr('2026-12-20T23:30:00Z');
      await as('antrag', () =>
        reportAbsenceAction(null, form({ kind: 'SICKNESS', startDate: '2026-12-21' })),
      );
      const offen = await owner.absence.findFirstOrThrow({ where: { tenantId } });
      await as('antrag', () => endAbsenceAction(null, form({ id: offen.id })));
      expect((await owner.absence.findUniqueOrThrow({ where: { id: offen.id } })).endDate).toEqual(
        new Date('2026-12-21T00:00:00Z'),
      );
    });
  });

  describe('Ausgeschiedene Person mit offener Meldung', () => {
    const vertretung = () =>
      withTenantContext({ tenantId, actorId: staff.leitung, actorType: 'STAFF' }, (tx) =>
        loadAbsenceCoverage(tx, session('leitung')),
      );

    beforeEach(async () => {
      uhr('2026-12-21T09:00:00Z');
      await owner.absence.create({
        data: {
          tenantId,
          staffId: staff.ausgeschieden,
          kind: 'SICKNESS',
          startDate: new Date('2026-06-01'),
        },
      });
      await owner.vacationRequest.create({
        data: {
          tenantId,
          staffId: staff.antrag,
          startDate: new Date('2026-12-14'),
          endDate: new Date('2026-12-31'),
          workdays: 14,
          status: 'APPROVED',
        },
      });
    });

    it('steht als aktive Person in Vertretungssicht und Teammeldungen', async () => {
      expect((await vertretung()).map((c) => c.staffId).sort()).toEqual(
        [staff.antrag, staff.ausgeschieden].sort(),
      );
      const html = await seite('leitung');
      expect(html).toContain('Meldungen im Team');
      expect(html).toContain('Person ausgeschieden');
    });

    it('fällt mit dem Deaktivieren aus beiden heraus, Urlaub wie Meldung', async () => {
      await owner.staffUser.updateMany({
        where: { id: { in: [staff.ausgeschieden, staff.antrag] } },
        data: { active: false },
      });
      expect(await vertretung()).toEqual([]);
      const html = await seite('leitung');
      expect(html).not.toContain('Vertretung — heute abwesend');
      expect(html).not.toContain('Person ausgeschieden');
    });

    it('zeigt eine in den letzten 30 Tagen beendete Meldung weiter im Team', async () => {
      await owner.absence.updateMany({
        where: { tenantId, staffId: staff.ausgeschieden },
        data: { endDate: new Date('2026-12-10') },
      });
      await owner.staffUser.update({
        where: { id: staff.ausgeschieden },
        data: { active: false },
      });
      expect(await seite('leitung')).toContain('Person ausgeschieden');
    });
  });

  describe('Begründung einer Ablehnung', () => {
    const entscheide = async (values: Record<string, string>) => {
      await beantrage('2026-12-28', '2026-12-30');
      const antrag = await letzterAntrag();
      const ergebnis = await as('leitung', () =>
        decideVacationAction(null, form({ requestId: antrag.id, ...values })),
      );
      return { ergebnis, antrag: await letzterAntrag() };
    };

    it('bietet das Feld beim Ablehnen an, begrenzt wie auf dem Server', async () => {
      await beantrage('2026-12-28', '2026-12-30');
      const html = await seite('leitung');
      const felder = html.match(/<(?:textarea|input)[^>]*name="note"[^>]*>/g) ?? [];
      expect(felder).toHaveLength(1);
      expect(felder[0]).toMatch(/maxlength="1000"/i);
      expect(html).toContain('Begründung');
      // Im Formular der Ablehnung, nicht in dem der Genehmigung.
      const formulare = html
        .match(/<form[\s\S]*?<\/form>/g)!
        .filter((f) => f.includes('requestId'));
      expect(formulare.find((f) => f.includes('name="note"'))).toContain('Ablehnen');
      expect(formulare.find((f) => f.includes('name="approve"'))).not.toContain('name="note"');
    });

    it('steht im Antrag, in der Benachrichtigung und in der eigenen Liste', async () => {
      const { ergebnis, antrag } = await entscheide({
        note: 'Jahresabschluss, bitte ab 4. Januar.',
      });
      expect(ergebnis).toMatchObject({ ok: true });
      expect(antrag).toMatchObject({
        status: 'REJECTED',
        decidedBy: staff.leitung,
        decisionNote: 'Jahresabschluss, bitte ab 4. Januar.',
      });
      expect(await hinweise(staff.antrag)).toEqual([
        expect.objectContaining({
          kind: 'VACATION_DECISION',
          title: 'Urlaubsantrag abgelehnt',
          body: 'Jahresabschluss, bitte ab 4. Januar.',
        }),
      ]);
      expect(await seite('antrag')).toContain('Jahresabschluss, bitte ab 4. Januar.');
      // Auch nach dem Ausscheiden bleibt erkennbar, wer entschieden hat.
      await owner.staffUser.update({ where: { id: staff.leitung }, data: { active: false } });
      expect(await seite('antrag')).toContain('entschieden von Person leitung');
    });

    it('bleibt freiwillig; nur Leerzeichen gelten als keine Begründung', async () => {
      const { ergebnis, antrag } = await entscheide({ note: '   ' });
      expect(ergebnis).toMatchObject({ ok: true });
      expect(antrag).toMatchObject({ status: 'REJECTED', decisionNote: null });
      expect((await hinweise(staff.antrag))[0]).toMatchObject({ body: null });
    });

    it('lehnt mehr als 1000 Zeichen am Feld ab und lässt den Antrag offen', async () => {
      const { ergebnis, antrag } = await entscheide({ note: 'x'.repeat(1001) });
      expect(ergebnis).toMatchObject({ ok: false, fieldErrors: { note: expect.any(Array) } });
      expect(antrag).toMatchObject({ status: 'PENDING', decisionNote: null });
      expect(await hinweise(staff.antrag)).toEqual([]);
    });
  });

  describe('Was das Team sieht und was nicht', () => {
    beforeEach(async () => {
      uhr('2026-12-21T09:00:00Z');
      await owner.absence.create({
        data: {
          tenantId,
          staffId: staff.leitung,
          kind: 'SICKNESS',
          startDate: new Date('2026-12-21'),
          notes: 'Vertraulicher Grund',
        },
      });
      await owner.vacationRequest.createMany({
        data: (['APPROVED', 'PENDING', 'REJECTED'] as const).map((status, i) => ({
          tenantId,
          staffId: staff.vertretung,
          startDate: new Date(`2026-12-2${2 + i}`),
          endDate: new Date(`2026-12-2${2 + i}`),
          workdays: 1,
          reason: 'Vertraulicher Grund',
          status,
        })),
      });
    });
    const imTeam = (person: Person, actorType: 'STAFF' | 'CLIENT_CONTACT' | 'SYSTEM' = 'STAFF') =>
      withTenantContext({ tenantId, actorId: staff[person], actorType }, (tx) =>
        loadTeamAbsencesTx(tx, new Date('2026-12-21'), new Date('2026-12-27')),
      );

    it('zeigt allen Personen Zeiträume und genehmigten Urlaub, ohne Art und Grund', async () => {
      expect(await imTeam('antrag')).toEqual([
        {
          staffId: staff.vertretung,
          fullName: 'Person vertretung',
          startDate: new Date('2026-12-22'),
          endDate: new Date('2026-12-22'),
          vacation: true,
        },
        {
          staffId: staff.leitung,
          fullName: 'Person leitung',
          startDate: new Date('2026-12-21'),
          endDate: null,
          vacation: false,
        },
      ]);
      const kalender = await as('antrag', async () =>
        renderToStaticMarkup(await AbsencesCalendarPage({ searchParams: Promise.resolve({}) })),
      );
      expect(kalender).toContain('title="Person leitung · 21.12.2026 · abw."');
      expect(kalender).toContain('title="Person vertretung · 22.12.2026 · Urlaub"');
      expect(kalender).not.toContain('23.12.2026 · Urlaub');
      const uebersicht = await seite('antrag');
      expect(uebersicht).toContain('Vertretung — heute abwesend');
      expect(uebersicht).toContain('Person leitung');
      expect(uebersicht).not.toContain('Vertraulicher Grund');
      expect(uebersicht).not.toContain('Meldungen im Team');
    });

    it('zählt nur zugängliche Mandanten und sagt es dazu', async () => {
      const { id } = await owner.client.create({
        data: { tenantId, kind: 'JURPERS', name: 'Muster GmbH', vertraulich: true },
      });
      await createVerifiedLegalEntityGwgFixture(owner, {
        tenantId,
        clientId: id,
        verifiedBy: staff.leitung,
      });
      await owner.client.update({ where: { id }, data: { allowActive: true } });
      await owner.clientResponsibility.create({
        data: { tenantId, clientId: id, staffId: staff.leitung, role: 'HAUPTBEARBEITER' },
      });
      await owner.request.create({
        data: {
          tenantId,
          clientId: id,
          title: 'Kontoauszüge',
          description: 'x',
          createdByStaff: staff.leitung,
        },
      });
      const html = await seite('antrag');
      expect(html).toContain('0 offen');
      expect(html).not.toContain('Kontoauszüge');
      expect(html).toContain(
        'Gezählt werden offene Anforderungen bei Mandanten, auf die Sie Zugriff haben.',
      );
      expect(html).toContain(
        'Keine offenen Anforderungen bei Mandanten, auf die Sie Zugriff haben.',
      );
    });

    it('liefert Prüferkonten, dem Portal und Systemprozessen nichts', async () => {
      expect(await imTeam('pruefer')).toEqual([]);
      expect(await imTeam('leitung', 'CLIENT_CONTACT')).toEqual([]);
      expect(await imTeam('leitung', 'SYSTEM')).toEqual([]);
      await owner.staffUser.update({ where: { id: staff.antrag }, data: { active: false } });
      expect(await imTeam('antrag')).toEqual([]);
    });

    it('lässt mit dem Einzelrecht entscheiden und nur Eigenes zurückziehen', async () => {
      await owner.vacationRequest.deleteMany({ where: { tenantId } });
      await beantrage('2026-12-28', '2026-12-30');
      const { id: requestId } = await letzterAntrag();
      expect(
        await as('vertretung', () => cancelVacationAction(null, form({ requestId }))),
      ).toMatchObject({ ok: false, error: 'Urlaubsantrag nicht gefunden.' });
      expect(await seite('vertretung')).toContain('Person antrag');
      expect(
        await as('vertretung', () => decideVacationAction(null, form({ requestId, approve: '1' }))),
      ).toMatchObject({ ok: true });
      expect(await letzterAntrag()).toMatchObject({
        status: 'APPROVED',
        decidedBy: staff.vertretung,
      });
      expect(
        await as('antrag', () => cancelVacationAction(null, form({ requestId }))),
      ).toMatchObject({ ok: true });
      expect(await letzterAntrag()).toMatchObject({ status: 'CANCELLED' });
    });
  });
});
