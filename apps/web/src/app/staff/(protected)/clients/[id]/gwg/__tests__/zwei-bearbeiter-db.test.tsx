// @vitest-environment jsdom
// Fachkatalog: GWG-BENEFICIAL-OWNERS-001, GWG-IDENTIFICATION-EVIDENCE-001,
// GWG-REPRESENTATIVE-AUTHORITY-001, GWG-RISK-REVIEW-001
//
// Zwei Personen bearbeiten dieselbe GwG-Prüfung auf je einer eigenen Seite. Wer zuletzt
// speichert, überschreibt den anderen nicht und sieht dessen Änderung, bevor die eigene gilt.
// Echte Seiten und Actions gegen PostgreSQL (Rolle taxtronik_app); ersetzt sind Sitzung,
// next/cache und Router.
import { randomUUID } from 'node:crypto';
import { act, cleanup, fireEvent, render, waitFor, within } from '@testing-library/react';
import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { dbSuite } from '@taxtronik/db/testing/db-suite';
import { withTenantContext } from '@taxtronik/db';
import type { StaffSession } from '@/server/auth/staff';
import {
  createInboxDbFixture,
  createInboxStaff,
  staffSessionOf,
  type InboxDbFixture,
} from '@/server/inbox/__tests__/inbox-db-fixture';

const h = await vi.hoisted(async () => {
  // jsdom bringt ein eigenes Uint8Array mit; Prisma prüft Bytes gegen das von Node.
  globalThis.Uint8Array = Object.getPrototypeOf(Buffer) as Uint8ArrayConstructor;
  const { AsyncLocalStorage } = await import('node:async_hooks');
  return {
    sitzung: new AsyncLocalStorage<unknown>(),
    router: { refresh: vi.fn(), push: vi.fn() },
  };
});
vi.mock('@/server/auth/staff', () => ({ staffAuth: async () => h.sitzung.getStore() }));
vi.mock('@/server/auth/portal', () => ({ portalAuth: async () => null }));
vi.mock('@/server/auth/client-page-access', () => ({
  requireClientPageAccess: async () => h.sitzung.getStore(),
}));
vi.mock('@/server/logger', () => ({
  log: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn(), revalidateTag: vi.fn() }));
vi.mock('next/navigation', async (original) => ({
  ...(await original<typeof import('next/navigation')>()),
  useRouter: () => h.router,
}));
// Eigener Datenlader der Beteiligungsstruktur; hier ohne Bedeutung.
vi.mock('@/components/mandate-expansion/gwg-structure-panel', () => ({
  GwgStructurePanel: () => null,
}));

import { prisma } from '@taxtronik/db';
import { prismaOwner as owner } from '@taxtronik/db/owner-client';
import { computeRiskScore, DEFAULT_FACTORS } from '@/server/gwg/risk-score';
import { gwgRiskRevision } from '@/server/gwg/revisions';
import { saveLegalEntityDetailsAction, saveRiskAnswersAction, type ActionResult } from '../actions';
import { updateIdDocumentsAction } from '../id-document-actions';
import { updateBeneficialOwnerAction, updateGwgPersonGeneralAction } from '../owner-actions';
import GwgPage from '../page';

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

type FormAction = (previous: null, data: FormData) => Promise<ActionResult>;

dbSuite('Zwei gleichzeitige Bearbeiter einer GwG-Prüfung (PostgreSQL)', () => {
  let f: InboxDbFixture;
  let anna: StaffSession;
  let erika: StaffSession;
  let clientId: string;
  let checkId: string;
  let ownerId: string;

  const BEWERTUNG = Object.fromEntries(DEFAULT_FACTORS.map((factor) => [factor.key, 0]));
  const { score: riskScore, level: riskLevel } = computeRiskScore(BEWERTUNG);
  const BEWERTET = { riskAnswers: BEWERTUNG, riskScore, riskLevel };

  beforeAll(async () => {
    const [role] = await prisma.$queryRaw<Array<{ name: string }>>`SELECT current_user AS name`;
    expect(role?.name).toBe('taxtronik_app');
    f = await createInboxDbFixture(owner);
    const zweite = await createInboxStaff(owner, f.tenantId, {
      role: 'ADMIN',
      fullName: 'Erika Beispiel',
    });
    await owner.staffUser.updateMany({
      where: { id: { in: [f.adminId, zweite] } },
      data: { isProfessional: true },
    });
    anna = staffSessionOf(f.tenantId, f.adminId, 'ADMIN');
    erika = staffSessionOf(f.tenantId, zweite, 'ADMIN');
  });
  beforeEach(async () => {
    vi.stubGlobal(
      'IntersectionObserver',
      class {
        observe() {}
        unobserve() {}
        disconnect() {}
      },
    );
    ({ id: clientId } = await owner.client.create({
      data: {
        tenantId: f.tenantId,
        kind: 'JURPERS',
        name: 'Max Beispiel GmbH',
        responsibilities: {
          create: { staffId: erika.user.staffId, role: 'BERUFSTRAEGER' },
        },
      },
    }));
    ({ id: checkId } = await owner.gwgCheck.create({
      data: {
        tenantId: f.tenantId,
        clientId,
        status: 'DRAFT',
        legalForm: 'GmbH',
        registerNumber: 'HRB 1',
        registerAuthority: 'AG Musterstadt',
        ownershipStructureNotes: 'Zwei Gesellschafter',
        ...BEWERTET,
      },
    }));
    ({ id: ownerId } = await owner.gwgBeneficialOwner.create({
      data: {
        gwgCheckId: checkId,
        fullName: 'Max Mustermann',
        birthDate: new Date('1980-01-01T00:00:00.000Z'),
        birthPlace: 'Berlin',
        nationality: 'DE',
        residence: 'Marktplatz 1, 10115 Berlin',
        ownershipPct: '50',
      },
    }));
    await owner.gwgRepresentative.create({
      data: { gwgCheckId: checkId, fullName: 'Paula Probe', position: 0 },
    });
    await owner.gwgIdDocument.create({
      data: {
        gwgCheckId: checkId,
        documentId: await beleg(),
        type: 'PERSONALAUSWEIS',
        ownerName: 'Max Mustermann',
        number: 'L01X00T47',
        issuedBy: 'Stadt Berlin',
        issueDate: new Date('2024-01-15T00:00:00.000Z'),
        expiryDate: new Date('2034-01-14T00:00:00.000Z'),
        beneficialOwnerSubjectId: ownerId,
      },
    });
  });
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });
  afterAll(async () => {
    if (f) {
      const { auditFixturesEntfernen } = await import('@taxtronik/db/testing/audit-aufraeumen');
      await auditFixturesEntfernen([f.tenantId]);
    }
    await Promise.all([prisma.$disconnect(), owner.$disconnect()]);
  });

  const beleg = async () => {
    const { id } = await withTenantContext(
      { tenantId: f.tenantId, actorId: f.adminId, actorType: 'STAFF' },
      (tx) =>
        tx.document.create({
          data: {
            tenantId: f.tenantId,
            clientId,
            title: 'Ausweis Max Mustermann',
            classification: 'GWG_EVIDENCE',
            mimeType: 'image/jpeg',
            versions: {
              create: {
                versionNo: 1,
                storageBucket: 'gwg',
                storageKey: `tenants/${f.tenantId}/gwg/${randomUUID()}/v1`,
                sha256: Buffer.alloc(32, 0x7a),
                sizeBytes: 1n,
                scanStatus: 'CLEAN',
                scanCompletedAt: new Date(),
                createdById: f.adminId,
              },
            },
          },
        }),
    );
    return id;
  };
  const pruefung = () => owner.gwgCheck.findUniqueOrThrow({ where: { id: checkId } });
  const berechtigt = () => owner.gwgBeneficialOwner.findUniqueOrThrow({ where: { id: ownerId } });

  /** Seite einer Person; `neuLaden` bringt ihr den geltenden Stand, wie `router.refresh`. */
  async function seiteVon(session: StaffSession) {
    const als = <T,>(run: () => T) => h.sitzung.run(session, run);
    const laden = () =>
      als(() =>
        GwgPage({ params: Promise.resolve({ id: clientId }), searchParams: Promise.resolve({}) }),
      );
    const { container, rerender } = render(await laden());
    const feld = (selector: string) =>
      container.querySelector<HTMLInputElement | HTMLSelectElement>(selector)!;
    const taste = (name: string | RegExp, scope: HTMLElement = container) =>
      within(scope).getAllByRole('button', { name, hidden: true })[0]!;
    const klicken = (button: HTMLElement) =>
      als(async () => {
        for (let box = button.closest('details'); box; box = box.parentElement!.closest('details'))
          box.open = true;
        await act(async () => void fireEvent.click(button));
      });
    return {
      session,
      container,
      feld,
      taste,
      klicken,
      laden,
      zeigen: rerender,
      neuLaden: async () => rerender(await laden()),
      /** Bereich der wirtschaftlich berechtigten Person; sie steht nach der Vertretung. */
      bereich: (titel: string) =>
        within(container)
          .getAllByText(titel, { selector: 'summary span' })
          .at(-1)!
          .closest<HTMLElement>('details')!,
      eingeben: (selector: string, value: string) =>
        void fireEvent.change(feld(selector), { target: { value } }),
      absenden: async (button: HTMLElement) => {
        const form = button.closest('form')!;
        await klicken(button);
        // Die Risikobewertung kennzeichnet nur ihren Knopf als beschäftigt.
        await waitFor(() => {
          const busy =
            form.getAttribute('aria-busy') === 'true' || /Speichert/.test(form.innerHTML);
          expect(form.isConnected && busy).toBe(false);
        });
        await act(async () => {});
      },
    };
  }
  type Seite = Awaited<ReturnType<typeof seiteVon>>;

  interface Maske {
    feld: string;
    oeffnen?: (seite: Seite) => Promise<void>;
    knopf: (seite: Seite) => HTMLElement;
    gespeichert: () => Promise<string | null | undefined>;
    /** Eingaben von Anna, die zuerst speichert, und von Erika. */
    werte: readonly [anna: string, erika: string];
    /** Was Erikas Seite mit Annas Stand zeigt: Hinweis und Wert im Feld. */
    hinweis: RegExp;
    gezeigt: 'anna' | 'erika';
    /** Schon die Abweisung bringt den neuen Stand mit; sonst nennt sie ihren Grund. */
    abweisung?: RegExp;
    /** Vor dem Speichern ist Annas Stand ausdrücklich zu übernehmen. */
    uebernehmen?: string;
  }

  const bearbeiten = (titel: string) => (seite: Seite) =>
    seite.klicken(seite.taste('Bearbeiten', seite.bereich(titel)));
  const risikofaktor = DEFAULT_FACTORS[0]!;
  const MASKEN: Record<string, Maske> = {
    'Allgemeine Angaben': {
      feld: 'input[name="nationality"]:not([type="hidden"])',
      oeffnen: bearbeiten('Allgemeine Angaben'),
      knopf: (seite) => seite.taste(/speichern$/i, seite.bereich('Allgemeine Angaben')),
      gespeichert: async () => (await berechtigt()).nationality,
      werte: ['AT', 'CH'],
      hinweis: /Gespeichert ist abweichend davon: Staatsangehörigkeit: AT\./,
      gezeigt: 'erika',
      abweisung: /Der aktuelle Stand wurde automatisch eingearbeitet\./,
    },
    Anteil: {
      feld: 'input[name="ownershipPct"]:not([type="hidden"])',
      oeffnen: bearbeiten('Rolle(n)'),
      knopf: (seite) => seite.taste('Rollendaten speichern'),
      gespeichert: async () => (await berechtigt()).ownershipPct?.toString(),
      werte: ['75', '40'],
      hinweis: /Anteil: 75/,
      gezeigt: 'erika',
    },
    'Rechtsträger-Angaben': {
      feld: 'input[name="registerNumber"]:not([type="hidden"])',
      knopf: (seite) => seite.taste('Rechtsträger-Angaben speichern'),
      gespeichert: async () => (await pruefung()).registerNumber,
      werte: ['HRB 2', 'HRB 3'],
      hinweis: /Eingaben ersetzt\..*Registernummer: „HRB 3“/,
      gezeigt: 'anna',
    },
    Ausweis: {
      feld: 'form:not(:has([name="replacementMode"])) input[name="number"]:not([type="hidden"])',
      oeffnen: (seite) =>
        seite.klicken(
          seite.taste(
            'Bearbeiten',
            within(seite.container)
              .getByText(/Nr\. L0/)
              .closest('details')!,
          ),
        ),
      knopf: (seite) => seite.taste('Angaben speichern'),
      gespeichert: async () =>
        (await owner.gwgIdDocument.findFirstOrThrow({ where: { gwgCheckId: checkId } })).number,
      werte: ['L02X00T48', 'L03X00T49'],
      hinweis: /Eingaben ersetzt\..*Ausweisnummer: „L03X00T49“/,
      gezeigt: 'anna',
    },
    Risikobewertung: {
      feld: `select[id$="-${risikofaktor.key}"]`,
      knopf: (seite) => seite.taste('Bewertung aktualisieren'),
      gespeichert: async () => {
        const { riskAnswers } = await pruefung();
        return String((riskAnswers as Record<string, number>)[risikofaktor.key]);
      },
      werte: ['1', '2'],
      hinweis: /Die gespeicherte Risikobewertung wurde inzwischen geändert\./,
      gezeigt: 'erika',
      uebernehmen: 'Gespeicherten Stand übernehmen',
    },
  };

  it.each(Object.entries(MASKEN))(
    '%s: das zweite Speichern überschreibt das erste nicht und zeigt es',
    async (_name, maske) => {
      const [ersterWert, zweiterWert] = maske.werte;
      const a = await seiteVon(anna);
      const b = await seiteVon(erika);
      for (const [seite, wert] of [
        [a, ersterWert],
        [b, zweiterWert],
      ] as const) {
        await maske.oeffnen?.(seite);
        seite.eingeben(maske.feld, wert);
      }
      await a.absenden(maske.knopf(a));
      expect(await maske.gespeichert()).toBe(ersterWert);

      await b.absenden(maske.knopf(b));
      expect(await maske.gespeichert()).toBe(ersterWert);
      expect(b.container.textContent).toMatch(maske.abweisung ?? /zwischenzeitlich geändert/);

      await b.neuLaden();
      expect(b.container.textContent).toMatch(maske.hinweis);
      expect(b.feld(maske.feld).value).toBe(maske.gezeigt === 'anna' ? ersterWert : zweiterWert);
      if (maske.uebernehmen) {
        expect(maske.knopf(b).hasAttribute('disabled')).toBe(true);
        await b.klicken(b.taste(maske.uebernehmen));
        expect(b.feld(maske.feld).value).toBe(ersterWert);
      }
      // Mit Annas Stand vor Augen gilt Erikas Eingabe.
      b.eingeben(maske.feld, zweiterWert);
      await b.absenden(maske.knopf(b));
      expect(await maske.gespeichert()).toBe(zweiterWert);

      // Anna hat nichts mehr offen: Ihre Seite folgt ohne Konflikt.
      await a.neuLaden();
      expect(a.container.textContent).not.toMatch(/zwischenzeitlich geändert/);
    },
  );

  it.each(Object.entries(MASKEN))(
    '%s: eine Seite von vor dem eigenen Speichern gilt nicht mehr',
    async (_name, maske) => {
      const [ersterWert, zweiterWert] = maske.werte;
      const a = await seiteVon(anna);
      const ueberholt = await a.laden();
      await maske.oeffnen?.(a);
      a.eingeben(maske.feld, ersterWert);
      await a.absenden(maske.knopf(a));
      a.zeigen(ueberholt);
      if (!a.feld(maske.feld)) await maske.oeffnen?.(a);
      a.eingeben(maske.feld, zweiterWert);
      await a.absenden(maske.knopf(a));
      expect(a.container.textContent).not.toMatch(/zwischenzeitlich geändert|inzwischen geändert/);
      expect(await maske.gespeichert()).toBe(zweiterWert);
    },
  );

  /** Formular einer Seite, wie der Browser es mit dieser Eingabe sendet. */
  const formular = (seite: Seite, maske: Maske) =>
    new FormData(maske.knopf(seite).closest('form')!);
  const ACTIONS: Record<string, FormAction> = {
    'Allgemeine Angaben': updateGwgPersonGeneralAction as FormAction,
    Anteil: updateBeneficialOwnerAction as FormAction,
    'Rechtsträger-Angaben': saveLegalEntityDetailsAction as FormAction,
    Ausweis: updateIdDocumentsAction as FormAction,
    Risikobewertung: async (_previous, data) =>
      saveRiskAnswersAction({
        checkId,
        clientId,
        shownClientKind: 'JURPERS',
        answers: { ...BEWERTUNG, [risikofaktor.key]: Number(data.get('wert')) },
        expectedRevision: gwgRiskRevision(BEWERTET),
      }),
  };
  it.each(Object.entries(MASKEN))(
    '%s: von zwei gleichzeitigen Actions gilt genau eine',
    async (name, maske) => {
      const seiten = [await seiteVon(anna), await seiteVon(erika)] as const;
      const gesendet = [];
      for (const [index, seite] of seiten.entries()) {
        await maske.oeffnen?.(seite);
        seite.eingeben(maske.feld, maske.werte[index]!);
        const data = formular(seite, maske);
        data.set('wert', maske.werte[index]!);
        gesendet.push({ seite, data });
      }
      const ergebnisse = await Promise.all(
        gesendet.map(({ seite, data }) =>
          h.sitzung.run(seite.session, () => ACTIONS[name]!(null, data)),
        ),
      );
      expect(ergebnisse.map(({ ok }) => ok).sort()).toEqual([false, true]);
      expect(ergebnisse.find(({ ok }) => !ok)).toMatchObject({ errorCode: 'CONFLICT' });
      expect(await maske.gespeichert()).toBe(maske.werte[ergebnisse.findIndex(({ ok }) => ok)]);
    },
  );

  it('GWG-REPRESENTATIVE-AUTHORITY-001: dieselbe Vertretung entsteht nur einmal', async () => {
    const a = await seiteVon(anna);
    const b = await seiteVon(erika);
    const wahl = (seite: Seite) =>
      within(seite.bereich('Rolle(n)')).getByRole<HTMLInputElement>('checkbox', {
        name: 'Gesetzliche Vertretung',
        hidden: true,
      });
    const vertretung = () => ({ gwgCheckId: checkId, linkedBeneficialOwnerId: ownerId });
    for (const seite of [a, b]) {
      await bearbeiten('Rolle(n)')(seite);
      fireEvent.click(wahl(seite));
    }
    await a.absenden(a.taste('Rollen speichern'));
    await b.absenden(b.taste('Rollen speichern'));
    expect(await owner.gwgRepresentative.count({ where: vertretung() })).toBe(1);
    expect(b.container.textContent).toMatch(/zwischenzeitlich geändert/);

    // Mit Annas Stand ist die Rolle vergeben; Erika kann sie von dort aus entfernen.
    await b.neuLaden();
    await bearbeiten('Rolle(n)')(b);
    expect(wahl(b).checked).toBe(true);
    fireEvent.click(wahl(b));
    await b.absenden(b.taste('Rollen speichern'));
    expect(await owner.gwgRepresentative.count({ where: vertretung() })).toBe(0);
  });

  it('GWG-RISK-REVIEW-001: eine Bestätigung gilt nur für den Prüfstand, den sie nennt', async () => {
    const einreichen = () =>
      owner.gwgCheck.update({
        where: { id: checkId },
        data: { status: 'IN_REVIEW', reviewSubmittedAt: new Date(), reviewSubmittedBy: f.adminId },
      });
    await einreichen();
    const b = await seiteVon(erika);
    const haekchen = () => b.feld('[name="professionalAttestation"]') as HTMLInputElement;
    const grund = () => b.feld('input[name="reason"]');
    fireEvent.click(haekchen());
    b.eingeben('input[name="reason"]', 'Angaben unvollständig');

    // Anna ändert die Bewertung und reicht neu ein.
    const data = new FormData();
    data.set('wert', '1');
    const geaendert = await h.sitzung.run(anna, () => ACTIONS.Risikobewertung!(null, data));
    expect(geaendert).toMatchObject({ ok: true, reviewReset: true });
    await einreichen();

    await b.absenden(b.taste('Verifizieren und Mandant aktivieren'));
    expect((await pruefung()).status).toBe('IN_REVIEW');
    await b.neuLaden();
    expect(haekchen().checked).toBe(false);
    expect(b.container.textContent).toMatch(
      /Der Prüfstand hat sich geändert, seit Sie ihn bestätigt/,
    );
    expect(grund().value).toBe('Angaben unvollständig');

    // Ein erneutes Häkchen gilt dem neuen Prüfstand; der Hinweis ist damit erledigt.
    fireEvent.click(haekchen());
    expect(b.container.textContent).not.toMatch(/Der Prüfstand hat sich geändert, seit/);
  });
});
