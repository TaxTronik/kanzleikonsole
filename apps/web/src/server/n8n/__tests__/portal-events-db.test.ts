// Fachkatalog: ACCESS-TENANT-RLS-001
//
// Ereignisse für n8n aus dem Portal (PostgreSQL, Anmeldung taxtronik_portal): Der Kontakt
// meldet nur den eigenen Vorgang, je Antwort und Abgabe einmal; die Nutzdaten liest die
// Datenbank. Uploads meldet der Worker (upload-abschluss-db.test.ts); was er plant, prüft
// n8n-deliver-db.test.ts.
import '@taxtronik/db/testing/portalprozess';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { dbSuite } from '@taxtronik/db/testing/db-suite';
import { anwendungAbgewiesen, dbAbgewiesen } from '@taxtronik/db/testing/db-fehler';
import { prisma, type TxClient } from '@taxtronik/db';
import { prismaOwner as owner } from '@taxtronik/db/owner-client';
import {
  alsKontakt,
  portalKontakte,
  vorgespielt,
  VORGESPIELT,
  type Portalkontakt,
} from '@/server/portal/__tests__/portal-kontakte';

const m = vi.hoisted(() => ({
  anstoss: vi.fn(async (_anstoss: string) => undefined),
  error: vi.fn(),
}));
vi.mock('@/server/mail/kick', () => ({ setzeAnstoss: m.anstoss }));
vi.mock('@/server/logger', () => ({ log: { error: m.error, warn: vi.fn(), info: vi.fn() } }));

import { meldePortalEreignis } from '../portal-events';

type Aufruf = (tx: TxClient) => Promise<string | null>;
const wert = (rows: Array<{ id: string | null }>) => rows[0]!.id;
const beantwortet =
  (anforderung: string): Aufruf =>
  async (tx) =>
    wert(await tx.$queryRaw`SELECT app.portal_event_request_answered(${anforderung}::uuid) AS id`);
const abgegeben =
  (abgabe: string, anforderung: string | null): Aufruf =>
  async (tx) =>
    wert(
      await tx.$queryRaw`
        SELECT app.portal_event_form_submitted(${abgabe}::uuid, ${anforderung}::uuid) AS id`,
    );

dbSuite('Ereignisse aus dem Portal (PostgreSQL)', () => {
  let k!: Awaited<ReturnType<typeof portalKontakte>>;
  beforeAll(async () => {
    k = await portalKontakte();
  });
  beforeEach(() => vi.clearAllMocks());
  afterAll(() => Promise.all([owner.$disconnect(), prisma.$disconnect()]));

  const zeilen = (tenantId = k.ich.tenantId) =>
    owner.n8nOutbox.findMany({ where: { tenantId }, orderBy: { createdAt: 'asc' } });
  const anforderung = async (von: Portalkontakt, daten: object = {}) =>
    (
      await owner.request.create({
        data: {
          tenantId: von.tenantId,
          clientId: von.clientId,
          title: 'Unterlagen',
          description: '',
          createdByStaff: k.staffId,
          ...daten,
        },
      })
    ).id;
  const antwort = async (requestId: string, authorId: string) =>
    (
      await owner.requestResponse.create({
        data: { requestId, authorType: 'CLIENT_CONTACT', authorId, message: 'Anbei' },
      })
    ).id;
  const abgabe = async (von: Portalkontakt, daten: object = {}) => {
    const { id: templateId } = await owner.formTemplate.create({
      data: {
        tenantId: von.tenantId,
        name: `Checkliste ${randomUUID()}`,
        createdByStaff: k.staffId,
      },
    });
    return owner.formSubmission.create({
      data: {
        tenantId: von.tenantId,
        clientId: von.clientId,
        templateId,
        name: 'Checkliste',
        status: 'SUBMITTED',
        submittedAt: new Date('2026-03-01T10:00:00.123Z'),
        submittedByContact: von.contactId,
        createdByStaff: k.staffId,
        ...daten,
      },
    });
  };

  it('übergibt ein Ereignis genau einmal dem Worker', async () => {
    const requestId = await anforderung(k.ich);
    await antwort(requestId, k.ich.contactId);
    const ctx = {
      tenantId: k.ich.tenantId,
      actorId: k.ich.contactId,
      actorType: 'CLIENT_CONTACT' as const,
    };
    const ereignis = { art: 'anforderung-beantwortet', requestId } as const;
    await meldePortalEreignis(ctx, ereignis);
    await meldePortalEreignis(ctx, ereignis);
    expect(await zeilen()).toMatchObject([{ event: 'request.responded', status: 'PENDING' }]);
    expect(m.anstoss).toHaveBeenCalledExactlyOnceWith('n8nOutboxReconcile');
    expect(m.error).not.toHaveBeenCalled();
  });

  it('meldet je eigene Antwort ein Ereignis, nicht die Antwort einer Kollegin', async () => {
    const offen = await anforderung(k.ich);
    expect(await alsKontakt(k.ich, beantwortet(offen))).toBeNull();
    await antwort(offen, k.kollegin.contactId);
    expect(await alsKontakt(k.ich, beantwortet(offen))).toBeNull();
    const erste = await antwort(offen, k.ich.contactId);
    const ereignis = await alsKontakt(k.ich, beantwortet(offen));
    expect(await alsKontakt(k.ich, beantwortet(offen))).toBeNull();
    expect(await owner.n8nOutbox.findUniqueOrThrow({ where: { id: ereignis! } })).toMatchObject({
      event: 'request.responded',
      dedupeKey: `request.responded:${erste}`,
      payload: { tenantId: k.ich.tenantId, requestId: offen, by: 'CLIENT_CONTACT' },
    });
    await antwort(offen, k.ich.contactId);
    expect(await alsKontakt(k.ich, beantwortet(offen))).not.toBeNull();

    for (const andere of [k.nachbar, k.fremd]) {
      const fremde = await anforderung(andere);
      await antwort(fremde, k.ich.contactId);
      expect(await alsKontakt(k.ich, beantwortet(fremde))).toBeNull();
    }
  });

  it('meldet eine Abgabe je verknüpfter Anforderung', async () => {
    const eine = await anforderung(k.ich);
    const meine = await abgabe(k.ich, { requestId: eine });
    const ereignis = await alsKontakt(k.ich, abgegeben(meine.id, eine));
    expect(await alsKontakt(k.ich, abgegeben(meine.id, eine))).toBeNull();
    expect(await owner.n8nOutbox.findUniqueOrThrow({ where: { id: ereignis! } })).toMatchObject({
      dedupeKey: `request.responded:${meine.id}:${eine}:${meine.submittedAt!.getTime()}`,
      payload: { formSubmissionId: meine.id, clientId: k.ich.clientId, requestId: eine },
    });
    expect(await alsKontakt(k.ich, abgegeben(meine.id, null))).not.toBeNull();

    const nichtMeine = [
      [meine.id, await anforderung(k.ich)],
      [meine.id, await anforderung(k.nachbar)],
      [(await abgabe(k.kollegin)).id, null],
      [(await abgabe(k.nachbar, { submittedByContact: k.ich.contactId })).id, null],
      [(await abgabe(k.fremd, { submittedByContact: k.ich.contactId })).id, null],
      [(await abgabe(k.ich, { submittedAt: null, status: 'DRAFT' })).id, null],
    ] as const;
    for (const [abgabeId, anforderungId] of nichtMeine)
      expect(await alsKontakt(k.ich, abgegeben(abgabeId, anforderungId))).toBeNull();
  });

  it('nimmt nichts an ohne aktiven Kontakt', async () => {
    const aufrufe = [
      beantwortet(await anforderung(k.ich)),
      abgegeben((await abgabe(k.ich)).id, null),
    ];
    const verweigert = { sqlState: '42501', meldung: 'Kein aktiver Portalkontakt im Kontext' };
    for (const aufruf of aufrufe) {
      for (const art of VORGESPIELT)
        await dbAbgewiesen(vorgespielt(k.ich, art, aufruf), verweigert);
      await dbAbgewiesen(alsKontakt(k.beendet, aufruf), verweigert);
      // Kontakt der einen Kanzlei im Kontext der anderen.
      await anwendungAbgewiesen(
        alsKontakt({ ...k.ich, tenantId: k.fremd.tenantId }, aufruf),
        'Die Sitzung im Portal gilt nicht mehr.',
      );
    }
  });

  it('erreicht die Tabelle nur über diese Funktionen', async () => {
    for (const sql of [
      'SELECT id FROM n8n_outbox',
      'SELECT id FROM n8n_connection',
      `INSERT INTO n8n_outbox (tenant_id, event, payload, dedupe_key, updated_at)
       VALUES ('${k.ich.tenantId}', 'document.uploaded', '{}', 'probe', now())`,
    ])
      await dbAbgewiesen(
        alsKontakt(k.ich, (tx) => tx.$executeRawUnsafe(sql)),
        { sqlState: '42501', meldung: /permission denied for table/ },
      );
  });
});
