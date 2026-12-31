// Fachkatalog: ACCESS-CLIENT-MODE-001
//
// Zahl der SQL-Anweisungen der Mandantenakte gegen PostgreSQL mit der App-Rolle. Jede
// kostet Planung samt Policies, meist mehr als ihre Zeilen; mit ihrer Zahl wächst die
// Ladezeit. Gezählt statt gemessen: Das Ergebnis hängt nicht vom Rechner ab.
import type { ReactNode } from 'react';
import { prerenderToNodeStream } from 'react-dom/static';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { prisma } from '@taxtronik/db';
import { dbSuite } from '@taxtronik/db/testing/db-suite';
import { mitAnweisungen } from '@taxtronik/db/testing/zugriffe';

const h = vi.hoisted(() => ({
  sitzung: null as unknown,
  /** Werte von React cache() je Anfrage; außerhalb eines Server-Renders wirkt es sonst nicht. */
  anfrage: new Map<unknown, Map<string, unknown>>(),
}));
vi.mock('react', async (importOriginal) => ({
  ...(await importOriginal<typeof import('react')>()),
  cache:
    <A extends unknown[], R>(fn: (...args: A) => R) =>
    (...args: A): R => {
      const werte = h.anfrage.get(fn) ?? new Map<string, unknown>();
      h.anfrage.set(fn, werte);
      const key = JSON.stringify(args);
      if (!werte.has(key)) werte.set(key, fn(...args));
      return werte.get(key) as R;
    },
}));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn(), revalidateTag: vi.fn() }));
vi.mock('next/navigation', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/navigation')>()),
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }),
  usePathname: () => '/staff/clients',
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock('@/server/auth/staff', () => ({
  staffAuth: async () => h.sitzung,
  fibuAuditorAuth: async () => null,
}));
vi.mock('@/server/auth/staff-page', () => ({ requireStaffPage: async () => h.sitzung }));
vi.mock('@/server/risk/availability', () => ({ isRiskLayerAvailable: async () => true }));

import { neueKanzlei, type Kanzlei, type Mandant } from '@/__tests__/zugriffsfaelle/kanzlei';
import ClientDetailPage from '../page';

/** Je Block etwas, damit auch jede Folgeabfrage läuft; `nr` hält die Werte auseinander. */
async function fuellen(k: Kanzlei, mandant: Mandant, ehemals: string, nr: number) {
  const { owner, tenantId } = k;
  const basis = { tenantId, clientId: mandant.id };
  const { leitung, zustaendig } = k.personen;
  const minute = new Date(Date.UTC(2026, 0, 1, 0, nr));
  await owner.request.create({
    data: {
      ...basis,
      title: `Unterlagen ${nr}`,
      description: 'x',
      createdByStaff: leitung,
      responses: { create: { authorType: 'STAFF', authorId: leitung, message: 'Danke' } },
    },
  });
  await owner.taxDeadline.create({
    data: { ...basis, kind: 'USTA_MONATLICH', period: `P-${nr}`, dueDate: new Date('2099-01-10') },
  });
  await owner.appointment.create({
    data: {
      ...basis,
      title: `Gespräch ${nr}`,
      ownerStaffId: ehemals,
      createdByStaff: leitung,
      startsAt: new Date(Date.UTC(2099, 0, 1, 9, nr)),
      endsAt: new Date(Date.UTC(2099, 0, 1, 10, nr)),
    },
  });
  await owner.appointmentRequest.create({
    data: {
      ...basis,
      subject: `Anliegen ${nr}`,
      proposedSlots: [],
      createdByContact: mandant.kontaktId,
    },
  });
  await owner.workflowInstance.create({
    data: {
      ...basis,
      name: `Vorgang ${nr}`,
      startedByStaff: leitung,
      items: { create: { position: 1, title: 'Schritt' } },
    },
  });
  const zettel = { ...basis, callerName: 'Erika Beispiel', body: 'x', takenByStaff: leitung };
  const { id: phoneNoteId } = await owner.phoneNote.create({
    data: { ...zettel, subject: `Rückruf ${nr}`, forwardToStaff: ehemals },
  });
  await owner.phoneNote.create({
    data: { ...zettel, subject: `Anruf ${nr}`, doneAt: minute, doneByStaff: leitung },
  });
  const frist = { ...basis, dueDate: new Date('2099-01-15'), createdByStaff: ehemals };
  const offen = await owner.clientReminder.create({
    data: {
      ...frist,
      subject: `Recherche ${nr}`,
      phoneNoteId,
      assignees: { create: { staffId: zustaendig } },
    },
  });
  await owner.clientReminder.create({
    data: { ...frist, subject: `Fertig ${nr}`, doneAt: minute, doneByStaff: leitung },
  });
  const analyse = await owner.riskAnalysis.create({
    data: {
      ...basis,
      sourceText: 'Sachverhalt',
      textHash: 'x',
      katalogVersion: 'test',
      engineVersion: 'test',
      createdById: leitung,
    },
  });
  await owner.riskMarking.create({
    data: {
      tenantId,
      analysisId: analyse.id,
      start: 0,
      end: 1,
      matchedText: 'S',
      herkunft: 'WOERTLICH',
      begriff: 'Sachverhalt',
      verantwortlichId: zustaendig,
      reminderId: offen.id,
    },
  });
  await owner.pendingBinder.create({
    data: { ...basis, label: `Ordner ${nr}`, createdByStaff: leitung },
  });
  await owner.clientHandover.create({
    data: { ...basis, label: `Karton ${nr}`, createdByStaff: leitung },
  });
  const ordner = await owner.documentFolder.create({ data: { ...basis, name: `Ablage ${nr}` } });
  const dokument = await owner.document.create({
    data: {
      ...basis,
      title: `Beleg ${nr}`,
      classification: 'GENERAL',
      mimeType: 'application/pdf',
      folderId: ordner.id,
    },
  });
  await owner.documentVersion.create({
    data: {
      documentId: dokument.id,
      versionNo: 1,
      storageBucket: 'general',
      storageKey: `tenants/${basis.tenantId}/none/${dokument.id}`,
      sha256: Buffer.alloc(32, 1),
      sizeBytes: 1n,
      scanStatus: 'CLEAN',
      scanCompletedAt: new Date(),
      createdById: leitung,
    },
  });
  const feld = await owner.clientCustomFieldDef.create({
    data: { tenantId, key: `feld-${nr}`, label: `Feld ${nr}`, type: 'TEXT' },
  });
  await owner.clientCustomFieldValue.create({
    data: { ...basis, fieldId: feld.id, value: 'Wert' },
  });
}

async function markup(seite: ReactNode): Promise<string> {
  const { prelude } = await prerenderToNodeStream(<div>{seite}</div>, {
    onError: (fehler) => {
      throw fehler;
    },
  });
  let html = '';
  for await (const teil of prelude) html += String(teil);
  return html;
}

/** Alle Blöcke gefüllt, offenes Onboarding, Branding noch nicht im Zwischenspeicher. */
const HOECHSTENS = 36;

dbSuite('Anweisungen der Mandantenakte', () => {
  let k!: Kanzlei;

  beforeAll(async () => {
    k = await neueKanzlei();
    const { id: ehemals } = await k.owner.staffUser.create({
      data: {
        tenantId: k.tenantId,
        email: 'ehemals@example.test',
        fullName: 'Petra Ehemals-Muster',
        passwordHash: 'synthetisch',
        active: false,
      },
    });
    for (const mandant of [k.offen, k.vertraulich]) {
      const abstand = mandant === k.offen ? 0 : 10;
      await fuellen(k, mandant, ehemals, abstand);
      await fuellen(k, mandant, ehemals, abstand + 1);
    }
  });
  afterAll(async () => {
    await Promise.all([k?.owner.$disconnect(), prisma.$disconnect()]);
  });

  async function akte(person: 'leitung' | 'zustaendig', mandant: Mandant) {
    h.sitzung = k.sitzung(person);
    h.anfrage.clear();
    const { result: html, anweisungen } = await mitAnweisungen(async () =>
      markup(
        await ClientDetailPage({
          params: Promise.resolve({ id: mandant.id }),
          searchParams: Promise.resolve({}),
        }),
      ),
    );
    // Die Blöcke sind wirklich gefüllt, sonst fehlten ihre Folgeabfragen in der Zählung.
    for (const inhalt of ['Unterlagen', 'Gespräch', 'Anliegen', 'Vorgang', 'Rückruf', 'Recherche'])
      expect(html).toMatch(new RegExp(`${inhalt} \\d`));
    for (const inhalt of ['Ordner', 'Karton', 'Beleg', 'Feld'])
      expect(html).toMatch(new RegExp(`${inhalt} \\d`));
    return anweisungen;
  }

  it('bleibt unter der Obergrenze, unabhängig von Person und Schutz des Mandanten', async () => {
    const zahl: Record<string, number> = {};
    for (const [name, person, mandant] of [
      ['Leitung', 'leitung', k.offen],
      ['Mitarbeit', 'zustaendig', k.offen],
      ['Mitarbeit, vertraulich', 'zustaendig', k.vertraulich],
    ] as const) {
      const anweisungen = await akte(person, mandant);
      zahl[name] = anweisungen.length;
      expect(
        anweisungen.filter((sql) => /"tenant_setting"/.test(sql)).length,
        `Einstellungen für ${name}`,
      ).toBeLessThanOrEqual(1);
    }
    // Wer die Grenze anhebt, macht die am häufigsten geöffnete Seite für alle langsamer.
    // Erst prüfen, ob eine vorhandene Abfrage den Wert schon liefert.
    expect(Math.max(...Object.values(zahl)), JSON.stringify(zahl)).toBeLessThanOrEqual(HOECHSTENS);
  });
});
