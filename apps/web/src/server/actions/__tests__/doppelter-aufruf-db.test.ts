// Fachkatalog: REMINDER-TICKET-001 (Telefonzettel), TAX-CONTROL-STATUS-001 (Pendelordner),
// ACCESS-INTERNAL-DOCUMENT-001 (Kenntnisnahme), ABSENCE-CALENDAR-001 (Urlaub, Abwesenheit),
// DOC-PORTAL-SHARING-001 (Freigabe von Dokument und Steuererklärung)
//
// Doppelklick, zweiter Tab oder zwei Personen zugleich: Der zweite Aufruf derselben
// Änderung meldet Erfolg und schreibt nichts. Sonst stünden Zeitpunkt und Person des
// zweiten im Beleg, und das Protokoll nennte einen Vorgang zweimal. Gegen PostgreSQL
// mit der App-Rolle, nacheinander und gleichzeitig.
import { Prisma } from '@prisma/client';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { dbSuite } from '@taxtronik/db/testing/db-suite';
import { sitzung, wartetAufSperre } from '@taxtronik/db/testing/sperren';
import type { StaffSession } from '@/server/auth/staff';
import type { ActionResult } from '@/server/actions/types';
import type { WorkflowDbFixture } from '@/server/workflows/__tests__/workflow-db-fixture';

const m = vi.hoisted(() => ({ session: null as unknown }));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));
vi.mock('@/server/auth/staff', () => ({
  staffAuth: async () => m.session,
  fibuAuditorAuth: async () => null,
}));

import { workflowDbFixture } from '@/server/workflows/__tests__/workflow-db-fixture';
import {
  cancelVacationAction,
  decideVacationAction,
  endAbsenceAction,
} from '@/app/staff/(protected)/absences/actions';
import {
  deleteBinderAction,
  updateBinderStatusAction,
} from '@/app/staff/(protected)/clients/[id]/binders/actions';
import { shareTaxFilingAction } from '@/app/staff/(protected)/clients/[id]/notices/filings/actions';
import { acknowledgeDocumentAction } from '@/app/staff/(protected)/documents/acknowledge-actions';
import {
  setDocumentShareAction,
  setDocumentsShareAction,
} from '@/app/staff/(protected)/documents/actions';
import {
  forwardPhoneNoteAction,
  markPhoneNoteDoneAction,
  phoneNoteToReminderAction,
  undoPhoneNoteDoneAction,
} from '@/app/staff/(protected)/phone-notes/actions';

dbSuite('Zweiter Aufruf derselben Änderung', () => {
  let f!: WorkflowDbFixture;

  beforeAll(async () => {
    f = await workflowDbFixture();
    await f.owner.tenantSetting.update({
      where: { tenantId_key: { tenantId: f.tenantId, key: 'modules' } },
      data: { value: { phoneNotes: true, reminders: true, binders: true, taxNotices: true } },
    });
  });
  afterAll(async () => f?.close());

  type Aufruf = () => Promise<ActionResult>;
  /** Die Sitzung liest die Action beim Aufruf, also gilt die zuletzt gesetzte Person. */
  const als = (staffId: string, aufruf: Aufruf) => {
    m.session = {
      ...f.session,
      user: { ...f.session.user, staffId },
    } as StaffSession;
    return aufruf();
  };

  /** Stellt erst den einen, dann den anderen Aufruf hinter eine Sperre auf der Zeile. */
  async function gleichzeitig(
    tabelle: string,
    id: string,
    erster: Aufruf,
    zweiter: Aufruf,
  ): Promise<ActionResult[]> {
    let beide: Promise<ActionResult[]> | undefined;
    await f.owner.$transaction(
      async (tx) => {
        await tx.$queryRaw`SELECT id FROM ${Prisma.raw(tabelle)} WHERE id = ${id}::uuid FOR UPDATE`;
        const halter = await sitzung(tx);
        const a = erster();
        await wartetAufSperre(f.owner, halter, a);
        const [wartend] = await f.owner.$queryRaw<Array<{ pid: number }>>`
          SELECT pid FROM pg_stat_activity WHERE ${halter}::int = ANY (pg_blocking_pids(pid))`;
        const b = zweiter();
        beide = Promise.all([a, b]);
        await wartetAufSperre(f.owner, wartend!.pid, b);
      },
      { timeout: 20_000 },
    );
    return beide!;
  }

  const FRUEHER = new Date('2026-12-01T08:00:00Z');
  const telefonzettel = async (erledigt = false) =>
    (
      await f.owner.phoneNote.create({
        data: {
          tenantId: f.tenantId,
          clientId: f.clientId,
          callerName: 'Erika Beispiel',
          subject: 'Rückruf',
          body: 'Bitte zurückrufen.',
          takenByStaff: f.staffId,
          ...(erledigt && {
            doneAt: FRUEHER,
            doneByStaff: f.kollegeId,
          }),
        },
      })
    ).id;
  const notiz = (id: string) =>
    f.owner.phoneNote.findUniqueOrThrow({
      where: { id },
      select: { doneAt: true, doneByStaff: true },
    });
  const ordner = async (status: 'PREPARED' | 'WITH_CLIENT' | 'RETURNED') =>
    (
      await f.owner.pendingBinder.create({
        data: {
          tenantId: f.tenantId,
          clientId: f.clientId,
          label: 'Belege Muster',
          status,
          createdByStaff: f.staffId,
        },
      })
    ).id;
  const ordnerstand = (id: string) =>
    f.owner.pendingBinder.findUniqueOrThrow({
      where: { id },
      select: { status: true, sentAt: true, returnedAt: true, completedAt: true },
    });
  const formular = (werte: Record<string, string>) => {
    const form = new FormData();
    for (const [name, wert] of Object.entries(werte)) form.set(name, wert);
    return form;
  };
  const dokument = async (bestaetigt = false) =>
    (
      await f.owner.document.create({
        data: {
          tenantId: f.tenantId,
          title: 'Protokoll Muster',
          classification: 'STAFF_PRIVATE',
          mimeType: 'application/pdf',
          ...(bestaetigt && { acknowledgedAt: FRUEHER, acknowledgedByStaff: f.kollegeId }),
        },
      })
    ).id;
  /** `von`: freigebende Person, `null` für einen Upload des Mandanten, ohne Angabe privat. */
  const mandantendokument = async (von?: string | null) =>
    (
      await f.owner.document.create({
        data: {
          tenantId: f.tenantId,
          clientId: f.clientId,
          title: 'Bescheid Muster',
          classification: 'GENERAL',
          mimeType: 'application/pdf',
          ...(von !== undefined && { sharedWithClientAt: FRUEHER, sharedByStaff: von }),
        },
      })
    ).id;
  const freigabe = (id: string) =>
    f.owner.document.findUniqueOrThrow({
      where: { id },
      select: { sharedWithClientAt: true, sharedByStaff: true },
    });
  let jahr = 2000;
  const erklaerung = async (freigegeben = false) =>
    (
      await f.owner.taxFiling.create({
        data: {
          tenantId: f.tenantId,
          clientId: f.clientId,
          kind: 'UST_JAHR',
          period: String(++jahr),
          createdByStaff: f.staffId,
          ...(freigegeben && {
            sharedWithClient: true,
            sharedAt: FRUEHER,
            sharedBy: f.kollegeId,
          }),
        },
      })
    ).id;
  const erklaerungsstand = (id: string) =>
    f.owner.taxFiling.findUniqueOrThrow({
      where: { id },
      select: { sharedWithClient: true, sharedAt: true, sharedBy: true },
    });
  const kenntnisnahme = (id: string) =>
    f.owner.document.findUniqueOrThrow({
      where: { id },
      select: { acknowledgedAt: true, acknowledgedByStaff: true },
    });

  const faelle: Array<{
    name: string;
    tabelle: string;
    anlegen: () => Promise<string>;
    aufruf: (id: string) => Promise<ActionResult>;
    stand: (id: string) => Promise<object>;
    /** Nach dem ersten Aufruf durch die Person `staffId`. */
    erwartet: (staffId: string) => object;
    protokoll: string;
    /** Nur eigene Meldungen: Beide Aufrufe kommen von derselben Person. */
    nurEigene?: true;
  }> = [
    {
      name: 'Telefonzettel erledigen',
      tabelle: 'phone_note',
      anlegen: () => telefonzettel(),
      aufruf: (id) => markPhoneNoteDoneAction({ id }),
      stand: notiz,
      erwartet: (staffId) => ({ doneAt: expect.any(Date), doneByStaff: staffId }),
      protokoll: 'phone_note.done',
    },
    {
      name: 'Telefonzettel wieder öffnen',
      tabelle: 'phone_note',
      anlegen: () => telefonzettel(true),
      aufruf: (id) => undoPhoneNoteDoneAction({ id }),
      stand: notiz,
      erwartet: () => ({ doneAt: null, doneByStaff: null }),
      protokoll: 'phone_note.undone',
    },
    ...(
      [
        ['PREPARED', 'WITH_CLIENT', 'sentAt'],
        ['WITH_CLIENT', 'RETURNED', 'returnedAt'],
        ['RETURNED', 'COMPLETED', 'completedAt'],
      ] as const
    ).map(([von, nach, zeitpunkt]) => ({
      name: `Pendelordner von ${von} nach ${nach}`,
      tabelle: 'pending_binder',
      anlegen: () => ordner(von),
      aufruf: (id: string) => updateBinderStatusAction({ id, status: nach }),
      stand: ordnerstand,
      erwartet: () => ({ status: nach, [zeitpunkt]: expect.any(Date) }),
      protokoll: 'pending_binder.status_change',
    })),
    {
      name: 'Dokument zur Kenntnis nehmen',
      tabelle: 'document',
      anlegen: () => dokument(),
      aufruf: (documentId) => acknowledgeDocumentAction({ documentId, acknowledged: true }),
      stand: kenntnisnahme,
      erwartet: (staffId) => ({
        acknowledgedAt: expect.any(Date),
        acknowledgedByStaff: staffId,
      }),
      protokoll: 'document.acknowledge',
    },
    {
      name: 'Kenntnisnahme zurücknehmen',
      tabelle: 'document',
      anlegen: () => dokument(true),
      aufruf: (documentId) => acknowledgeDocumentAction({ documentId, acknowledged: false }),
      stand: kenntnisnahme,
      erwartet: () => ({ acknowledgedAt: null, acknowledgedByStaff: null }),
      protokoll: 'document.unacknowledge',
    },
    ...(
      [
        ['Dokument', (documentId, share) => setDocumentShareAction({ documentId, share })],
        [
          'Dokument in der Auswahl',
          (id, share) => setDocumentsShareAction({ documentIds: [id], share }),
        ],
      ] as Array<[string, (id: string, share: boolean) => Promise<ActionResult>]>
    ).flatMap(([name, setze]) => [
      {
        name: `${name} freigeben`,
        tabelle: 'document',
        anlegen: () => mandantendokument(),
        aufruf: (id: string) => setze(id, true),
        stand: freigabe,
        erwartet: (staffId: string) => ({
          sharedWithClientAt: expect.any(Date),
          sharedByStaff: staffId,
        }),
        protokoll: 'document.share',
      },
      {
        name: `${name} auf privat setzen`,
        tabelle: 'document',
        anlegen: () => mandantendokument(f.kollegeId),
        aufruf: (id: string) => setze(id, false),
        stand: freigabe,
        erwartet: () => ({ sharedWithClientAt: null, sharedByStaff: null }),
        protokoll: 'document.unshare',
      },
    ]),
    {
      name: 'Steuererklärung freigeben',
      tabelle: 'tax_filing',
      anlegen: () => erklaerung(),
      aufruf: (filingId) => shareTaxFilingAction({ filingId, clientId: f.clientId, share: true }),
      stand: erklaerungsstand,
      erwartet: (staffId) => ({
        sharedWithClient: true,
        sharedAt: expect.any(Date),
        sharedBy: staffId,
      }),
      protokoll: 'tax_filing.share',
    },
    {
      name: 'Steuererklärung auf privat setzen',
      tabelle: 'tax_filing',
      anlegen: () => erklaerung(true),
      aufruf: (filingId) => shareTaxFilingAction({ filingId, clientId: f.clientId, share: false }),
      stand: erklaerungsstand,
      erwartet: () => ({ sharedWithClient: false }),
      protokoll: 'tax_filing.unshare',
    },
    {
      name: 'Eigene Abwesenheit beenden',
      tabelle: 'absence',
      anlegen: async () =>
        (
          await f.owner.absence.create({
            data: {
              tenantId: f.tenantId,
              staffId: f.kollegeId,
              startDate: new Date('2026-06-01'),
            },
          })
        ).id,
      aufruf: (id) => endAbsenceAction(null, formular({ id })),
      stand: (id) =>
        f.owner.absence.findUniqueOrThrow({ where: { id }, select: { endDate: true } }),
      erwartet: () => ({ endDate: expect.any(Date) }),
      protokoll: 'absence.end',
      nurEigene: true,
    },
  ];

  const eintraege = async (resourceId: string) =>
    (
      await f.owner.auditLog.findMany({
        where: { tenantId: f.tenantId, resourceId },
        select: { action: true, actorId: true },
      })
    ).map(({ action, actorId }) => [action, actorId]);

  describe.each(faelle)('$name', (fall) => {
    const zweite = () => (fall.nurEigene ? f.kollegeId : f.staffId);

    it('nacheinander: Zeitpunkt, Person und Eintrag des ersten bleiben', async () => {
      const id = await fall.anlegen();
      expect(await als(f.kollegeId, () => fall.aufruf(id))).toMatchObject({ ok: true });
      const danach = await fall.stand(id);
      expect(danach).toMatchObject(fall.erwartet(f.kollegeId));

      expect(await als(zweite(), () => fall.aufruf(id))).toMatchObject({ ok: true });
      expect(await fall.stand(id)).toEqual(danach);
      expect(await eintraege(id)).toEqual([[fall.protokoll, f.kollegeId]]);
    });

    it('gleichzeitig: ein Eintrag, beide melden Erfolg', async () => {
      const id = await fall.anlegen();
      const ergebnisse = await gleichzeitig(
        fall.tabelle,
        id,
        () => als(f.kollegeId, () => fall.aufruf(id)),
        () => als(zweite(), () => fall.aufruf(id)),
      );
      expect(ergebnisse).toEqual([
        expect.objectContaining({ ok: true }),
        expect.objectContaining({ ok: true }),
      ]);
      expect(await fall.stand(id)).toMatchObject(fall.erwartet(f.kollegeId));
      expect(await eintraege(id)).toEqual([[fall.protokoll, f.kollegeId]]);
    });
  });

  it.each([
    ['einer Kollegin', () => f.kollegeId],
    ['des Mandanten durch seinen Upload', () => null],
  ])('Sammelfreigabe lässt die frühere Freigabe %s stehen', async (_von, von) => {
    const [frueher, privat] = [await mandantendokument(von()), await mandantendokument()];
    expect(
      await als(f.staffId, () =>
        setDocumentsShareAction({ documentIds: [frueher, privat], share: true }),
      ),
    ).toEqual({ ok: true, done: 2, rejected: [] });
    expect(await freigabe(frueher)).toEqual({ sharedWithClientAt: FRUEHER, sharedByStaff: von() });
    expect(await eintraege(frueher)).toEqual([]);
    expect(await freigabe(privat)).toMatchObject({ sharedByStaff: f.staffId });
    expect(await eintraege(privat)).toEqual([['document.share', f.staffId]]);
  });

  describe('gleichzeitig eine andere Änderung: Die zweite gilt oder wird abgelehnt', () => {
    const urlaub = async () =>
      (
        await f.owner.vacationRequest.create({
          data: {
            tenantId: f.tenantId,
            staffId: f.kollegeId,
            startDate: new Date('2027-02-01'),
            endDate: new Date('2027-02-05'),
            workdays: 5,
          },
        })
      ).id;
    const urlaubsstand = async (id: string) =>
      (await f.owner.vacationRequest.findUniqueOrThrow({ where: { id } })).status;
    const genehmige = (requestId: string) =>
      als(f.staffId, () => decideVacationAction(null, formular({ requestId, approve: '1' })));

    it('Urlaub genehmigen und ablehnen: Die Ablehnung wird abgewiesen', async () => {
      const id = await urlaub();
      const [, abgelehnt] = await gleichzeitig(
        'vacation_request',
        id,
        () => genehmige(id),
        () => als(f.staffId, () => decideVacationAction(null, formular({ requestId: id }))),
      );
      expect(abgelehnt).toMatchObject({
        ok: false,
        error: 'Der Urlaubsantrag ist nicht mehr offen.',
      });
      expect(await urlaubsstand(id)).toBe('APPROVED');
      expect(await eintraege(id)).toEqual([['vacation.approve', f.staffId]]);
    });

    it('Urlaub genehmigen und zurückziehen: Der Antrag ist zurückgezogen', async () => {
      const id = await urlaub();
      const ergebnisse = await gleichzeitig(
        'vacation_request',
        id,
        () => genehmige(id),
        () => als(f.kollegeId, () => cancelVacationAction(null, formular({ requestId: id }))),
      );
      expect(ergebnisse.map(({ ok }) => ok)).toEqual([true, true]);
      expect(await urlaubsstand(id)).toBe('CANCELLED');
    });

    it('Telefonzettel erledigen und weiterleiten: kein Weiterleiten nach dem Erledigen', async () => {
      const id = await telefonzettel();
      const [, weiter] = await gleichzeitig(
        'phone_note',
        id,
        () => als(f.staffId, () => markPhoneNoteDoneAction({ id })),
        () => als(f.staffId, () => forwardPhoneNoteAction({ id, toStaffId: f.kollegeId })),
      );
      expect(weiter).toMatchObject({ ok: false });
      expect(await eintraege(id)).toEqual([['phone_note.done', f.staffId]]);
    });

    it('Pendelordner löschen und ausgeben: verständliche Meldung', async () => {
      const id = await ordner('PREPARED');
      const [, ausgegeben] = await gleichzeitig(
        'pending_binder',
        id,
        () => als(f.staffId, () => deleteBinderAction({ id })),
        () => als(f.staffId, () => updateBinderStatusAction({ id, status: 'WITH_CLIENT' })),
      );
      expect(ausgegeben).toEqual({ ok: false, error: 'Pendelordner nicht gefunden.' });
    });
  });

  describe('Telefonzettel als Wiedervorlage übernehmen', () => {
    const FRIST = '2027-01-15';
    const uebernimm = (id: string, dueDate = FRIST, assigneeStaffId = f.kollegeId) =>
      phoneNoteToReminderAction({ id, dueDate, assigneeStaffId });
    const wiedervorlagen = async (phoneNoteId: string) =>
      (
        await f.owner.clientReminder.findMany({
          where: { phoneNoteId },
          orderBy: { ticketNumber: 'asc' },
          select: { id: true, dueDate: true, assignees: { select: { staffId: true } } },
        })
      ).map((w) => ({
        id: w.id,
        frist: w.dueDate.toISOString().slice(0, 10),
        personen: w.assignees.map((a) => a.staffId),
      }));
    const uebernahmen = async (id: string) =>
      (await eintraege(id)).filter(([action]) => action === 'phone_note.to_reminder').length;

    it('zweimal dieselbe nacheinander ergibt eine Wiedervorlage', async () => {
      const id = await telefonzettel();
      expect(await als(f.staffId, () => uebernimm(id))).toMatchObject({ ok: true });
      expect(await als(f.staffId, () => uebernimm(id))).toMatchObject({ ok: true });
      expect(await wiedervorlagen(id)).toEqual([
        { id: expect.any(String), frist: FRIST, personen: [f.kollegeId] },
      ]);
      expect(await uebernahmen(id)).toBe(1);
    });

    it('zweimal dieselbe gleichzeitig ergibt eine Wiedervorlage', async () => {
      const id = await telefonzettel();
      const ergebnisse = await gleichzeitig(
        'phone_note',
        id,
        () => als(f.staffId, () => uebernimm(id)),
        () => als(f.staffId, () => uebernimm(id)),
      );
      expect(ergebnisse).toEqual([
        expect.objectContaining({ ok: true }),
        expect.objectContaining({ ok: true }),
      ]);
      expect(await wiedervorlagen(id)).toHaveLength(1);
      expect(await uebernahmen(id)).toBe(1);
    });

    it('andere Frist oder andere Person ergibt je eine weitere', async () => {
      const id = await telefonzettel();
      await als(f.staffId, () => uebernimm(id));
      await als(f.staffId, () => uebernimm(id, '2027-01-16'));
      await als(f.staffId, () => uebernimm(id, FRIST, f.staffId));
      expect((await wiedervorlagen(id)).map(({ frist, personen }) => [frist, ...personen])).toEqual(
        [
          [FRIST, f.kollegeId],
          ['2027-01-16', f.kollegeId],
          [FRIST, f.staffId],
        ],
      );
      expect(await uebernahmen(id)).toBe(3);
    });

    it('die Vorgabe der weitergeleiteten Person zählt wie die ausdrückliche Auswahl', async () => {
      const id = await telefonzettel();
      await als(f.staffId, () => forwardPhoneNoteAction({ id, toStaffId: f.kollegeId }));
      await als(f.staffId, () => phoneNoteToReminderAction({ id, dueDate: FRIST }));
      await als(f.staffId, () => uebernimm(id));
      expect(await wiedervorlagen(id)).toHaveLength(1);
    });

    it('nach dem Erledigen der ersten ist dieselbe wieder möglich', async () => {
      const id = await telefonzettel();
      await als(f.staffId, () => uebernimm(id));
      await f.owner.clientReminder.updateMany({
        where: { phoneNoteId: id },
        data: { doneAt: new Date(), doneByStaff: f.kollegeId },
      });
      await als(f.staffId, () => uebernimm(id));
      expect(await wiedervorlagen(id)).toHaveLength(2);
      expect(await uebernahmen(id)).toBe(2);
    });
  });
});
