// @vitest-environment jsdom
// Fachkatalog: GWG-BENEFICIAL-OWNERS-001, GWG-IDENTIFICATION-EVIDENCE-001,
// GWG-REPRESENTATIVE-AUTHORITY-001, GWG-RISK-REVIEW-001
//
// Gegenprüfung 2026-12-23: GwG-Seite nach dem Wechsel vom Rechtsträger zur natürlichen
// Person. Die erfassten Personen des Rechtsträgers ließen sich nicht mehr entfernen, und
// eine noch offene Seite des Rechtsträgers meldete „Datenbankfehler.“ oder einen Grund, ohne
// neu zu laden. Risikobewertung, Nachweise und Einreichung nahm der Server sogar an. Jetzt
// weist jede ändernde Action eine Seite mit anderer Mandantenart ab. Echte Seite und Actions
// gegen PostgreSQL (Rolle taxtronik_app); ersetzt sind Sitzung, next/cache, Router und
// Bestätigungsdialog.
import { randomUUID } from 'node:crypto';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { withTenantContext } from '@taxtronik/db';
import {
  assertLoopbackDatabase,
  createInboxDbFixture,
  staffSessionOf,
  type InboxDbFixture,
} from '@/server/inbox/__tests__/inbox-db-fixture';

const h = vi.hoisted(() => {
  // jsdom bringt ein eigenes Uint8Array mit; Prisma prüft Bytes gegen das von Node.
  globalThis.Uint8Array = Object.getPrototypeOf(Buffer) as Uint8ArrayConstructor;
  return {
    session: null as unknown,
    router: { refresh: vi.fn(), push: vi.fn() },
    confirm: vi.fn(async (_text: string) => true),
  };
});
vi.mock('server-only', () => ({}));
vi.mock('@/server/auth/staff', () => ({ staffAuth: async () => h.session }));
vi.mock('@/server/auth/portal', () => ({ portalAuth: async () => null }));
vi.mock('@/server/auth/client-page-access', () => ({
  requireClientPageAccess: async () => h.session,
}));
vi.mock('@/server/logger', () => ({
  log: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn(), revalidateTag: vi.fn() }));
vi.mock('next/navigation', async (original) => ({
  ...(await original<typeof import('next/navigation')>()),
  useRouter: () => h.router,
}));
vi.mock('@/components/ui/modal', async (original) => ({
  ...(await original<typeof import('@/components/ui/modal')>()),
  confirmDialog: h.confirm,
}));
// Eigener Datenlader der Beteiligungsstruktur; hier ohne Bedeutung.
vi.mock('@/components/mandate-expansion/gwg-structure-panel', () => ({
  GwgStructurePanel: () => null,
}));

import { prisma, prismaOwner as owner } from '@taxtronik/db';
import { requireGwgReverificationTx } from '@/server/gwg/reverification';
import { gwgRiskRevision } from '@/server/gwg/revisions';
import { DEFAULT_FACTORS } from '@/server/gwg/risk-score';
import * as pruefungsActions from '../actions';
import * as ausweisActions from '../id-document-actions';
import * as personenActions from '../owner-actions';
import type { ActionResult } from '../actions';
import GwgPage from '../page';

const enabled = process.env['DB_TESTS'] === '1';
if (!enabled && process.env['CI'] === 'true') {
  throw new Error('DB_TESTS=1 fehlt: in CI wird keine DB-Suite übersprungen.');
}
if (enabled) assertLoopbackDatabase('DB_TESTS');

const GEWECHSELT =
  /^Die Mandantenart wurde zwischenzeitlich geändert\. Es wurde nichts gespeichert/;
const { saveRiskAnswersAction, submitCheckForReviewAction } = pruefungsActions;
const { removeBeneficialOwnerAction } = personenActions;
type Mandantenart = 'NATPERS' | 'JURPERS' | 'PERSGES';
type FormAction = (previous: null, data: FormData) => Promise<ActionResult>;

(enabled ? describe : describe.skip)('GwG-Seite nach Wechsel der Mandantenart (PostgreSQL)', () => {
  let f: InboxDbFixture;
  let clientId: string;
  let checkId: string;
  let ownerId: string;
  let doppelId: string;

  const angaben = {
    birthDate: new Date('1980-01-01T00:00:00.000Z'),
    birthPlace: 'Berlin',
    nationality: 'DE',
    residence: 'Marktplatz 1, 10115 Berlin',
  };

  beforeAll(async () => {
    f = await createInboxDbFixture(owner);
    await owner.staffUser.update({ where: { id: f.adminId }, data: { isProfessional: true } });
    h.session = staffSessionOf(f.tenantId, f.adminId, 'ADMIN');
  });
  /** Rechtsträger: Max nur wirtschaftlich berechtigt und PEP, Erika mit Doppelrolle. */
  beforeEach(async () => {
    vi.stubGlobal(
      'IntersectionObserver',
      class {
        observe() {}
        unobserve() {}
        disconnect() {}
      },
    );
    h.router.refresh.mockClear();
    h.confirm.mockClear();
    ({ id: clientId } = await owner.client.create({
      data: {
        tenantId: f.tenantId,
        kind: 'JURPERS',
        name: 'Max Beispiel GmbH',
        responsibilities: {
          create: { tenantId: f.tenantId, staffId: f.adminId, role: 'BERUFSTRAEGER' },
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
        registerAuthority: 'AG Berlin',
        ownershipStructureNotes: 'Zwei Gesellschafter',
        representativeNames: ['Erika Beispiel', 'Max Muster'],
      },
    }));
    ({ id: ownerId } = await owner.gwgBeneficialOwner.create({
      data: {
        gwgCheckId: checkId,
        fullName: 'Max Mustermann',
        ownershipPct: '50',
        isPep: true,
        ...angaben,
      },
    }));
    ({ id: doppelId } = await owner.gwgBeneficialOwner.create({
      data: { gwgCheckId: checkId, fullName: 'Erika Beispiel', ownershipPct: '50', ...angaben },
    }));
    await owner.gwgRepresentative.createMany({
      data: [
        {
          gwgCheckId: checkId,
          fullName: 'Erika Beispiel',
          position: 0,
          linkedBeneficialOwnerId: doppelId,
          ...angaben,
        },
        { gwgCheckId: checkId, fullName: 'Max Muster', position: 1, isPep: true, ...angaben },
      ],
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

  const inTx = <T,>(run: Parameters<typeof withTenantContext<T>>[1]) =>
    withTenantContext({ tenantId: f.tenantId, actorId: f.adminId, actorType: 'STAFF' }, run);
  /** Wie das Speichern der Stammdaten: Der offene Entwurf bleibt samt Personen stehen. */
  const wechseln = (kind: Mandantenart = 'NATPERS') =>
    inTx(async (tx) => {
      await tx.client.update({
        where: { id: clientId },
        data: kind === 'NATPERS' ? { kind, name: 'Anna Beispiel' } : { kind },
      });
      await requireGwgReverificationTx(tx, { tenantId: f.tenantId, clientId });
    });
  const seite = () =>
    GwgPage({ params: Promise.resolve({ id: clientId }), searchParams: Promise.resolve({}) });
  const personen = async () => {
    const { beneficialOwners, representatives } = await owner.gwgCheck.findUniqueOrThrow({
      where: { id: checkId },
      include: { beneficialOwners: true, representatives: { orderBy: { position: 'asc' } } },
    });
    return {
      berechtigt: beneficialOwners.map((person) => person.fullName).sort(),
      vertretung: representatives.map((person) => [
        person.fullName,
        person.linkedBeneficialOwnerId,
      ]),
    };
  };
  const senden = async (button: HTMLElement) => {
    for (
      let box = button.closest('details');
      box;
      box = box.parentElement!.closest<HTMLDetailsElement>('details')
    )
      box.open = true;
    const form = button.closest('form')!;
    await act(async () => void fireEvent.click(button));
    // Nicht vi.waitFor: Dessen 1 s reicht unter Last nicht für eine Action gegen PostgreSQL.
    // Die Frist aus dom-setup.ts begrenzt nur den Fehlerfall.
    await waitFor(() =>
      expect(form.isConnected && form.getAttribute('aria-busy') === 'true').toBe(false),
    );
    await act(async () => {});
  };
  const entfernen = (name: string) =>
    screen.getByRole('button', { name: `${name} aus dieser Prüfung entfernen`, hidden: true });
  const alleBearbeiten = () => {
    for (const taste of screen.getAllByRole('button', { name: 'Bearbeiten', hidden: true }))
      fireEvent.click(taste);
  };
  const formular = (daten: Record<string, string>) => {
    const form = new FormData();
    for (const [name, wert] of Object.entries(daten)) form.set(name, wert);
    return form;
  };

  const dokument = async (title: string) => {
    const { id } = await inTx((tx) =>
      tx.document.create({
        data: {
          tenantId: f.tenantId,
          clientId,
          title,
          classification: 'GWG_EVIDENCE',
          mimeType: 'image/jpeg',
          versions: {
            create: {
              versionNo: 1,
              storageBucket: 'gwg-test',
              storageKey: `gwg-test/${randomUUID()}/v1`,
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
  /** Vollständiger Ausweis; `person` nennt die eine Zuordnung. */
  const ausweis = async (
    ownerName: string,
    person: { naturalClientSubjectId?: string; beneficialOwnerSubjectId?: string },
    verifiedAt: Date | null = null,
  ) => {
    const { id, documentSetId } = await owner.gwgIdDocument.create({
      data: {
        gwgCheckId: checkId,
        documentId: await dokument(`Ausweis ${ownerName}`),
        type: 'REISEPASS',
        ownerName,
        number: 'C01X00T47',
        issuedBy: 'Stadt Berlin',
        issueDate: new Date('2024-01-15T00:00:00.000Z'),
        expiryDate: new Date('2034-01-14T00:00:00.000Z'),
        ...person,
        verifiedAt,
        identityAssignmentConfirmedAt: verifiedAt,
        identityAssignmentConfirmedBy: verifiedAt && f.adminId,
      },
    });
    return { id, documentSetId };
  };

  it('GWG-IDENTIFICATION-EVIDENCE-001: entfernt eine übernommene PEP-Person und lässt die Prüfung einreichen', async () => {
    await wechseln();
    await ausweis('Anna Beispiel', { naturalClientSubjectId: clientId }, new Date());
    const ohnePepBewerten = async () => {
      const stand = await owner.gwgCheck.findUniqueOrThrow({ where: { id: checkId } });
      await expect(
        saveRiskAnswersAction({
          checkId,
          clientId,
          shownClientKind: 'NATPERS',
          answers: Object.fromEntries(DEFAULT_FACTORS.map((factor) => [factor.key, 0])),
          expectedRevision: gwgRiskRevision(stand),
        }),
      ).resolves.toMatchObject({ ok: true });
    };
    const einreichen = () =>
      submitCheckForReviewAction(null, formular({ checkId, clientId, shownClientKind: 'NATPERS' }));
    await ohnePepBewerten();
    expect(await einreichen()).toMatchObject({
      ok: false,
      error: expect.stringMatching(/^PEP-Fall: Der PEP-Risikofaktor/),
    });

    const { rerender } = render(await seite());
    await senden(entfernen('Max Mustermann'));
    expect(h.confirm.mock.calls[0]![0]).toMatch(/^Max Mustermann aus dieser Prüfung entfernen\?/);
    expect((await personen()).berechtigt).toEqual(['Erika Beispiel']);
    expect(h.router.refresh).toHaveBeenCalledTimes(1);
    rerender(await seite());
    expect(screen.queryByText('Max Mustermann')).toBeNull();
    // Die Entfernung setzt die Risikobewertung zurück; danach gilt die eigene Bewertung.
    expect((await owner.gwgCheck.findUniqueOrThrow({ where: { id: checkId } })).riskLevel).toBe(
      null,
    );
    await ohnePepBewerten();
    expect(await einreichen()).toEqual({ ok: true });
    rerender(await seite());
    expect(
      await owner.auditLog.count({
        where: { tenantId: f.tenantId, resourceId: ownerId, action: 'gwg.owner.remove' },
      }),
    ).toBe(1);

    // Eine abgeschlossene Prüfung zeigt die übrige Person, bietet aber nichts mehr an.
    await owner.gwgCheck.update({ where: { id: checkId }, data: { status: 'REJECTED' } });
    rerender(await seite());
    expect(screen.getAllByText('Erika Beispiel').length).toBeGreaterThan(0);
    expect(screen.queryByRole('button', { name: /aus dieser Prüfung entfernen$/ })).toBeNull();
  }, 30_000);

  it('entfernt auch eine Person mit früherer Doppelrolle; die Vertretung bleibt unverändert', async () => {
    await wechseln();
    const { rerender } = render(await seite());
    await senden(entfernen('Erika Beispiel'));
    expect(await personen()).toEqual({
      berechtigt: ['Max Mustermann'],
      vertretung: [
        ['Erika Beispiel', null],
        ['Max Muster', null],
      ],
    });
    rerender(await seite());
    expect(screen.queryByText('Erika Beispiel')).toBeNull();
  });

  it('GWG-RISK-REVIEW-001: nennt im PEP-Hinweis keine Vertretung, die die Seite nicht zeigt', async () => {
    const ohnePep = () =>
      owner.gwgCheck.update({ where: { id: checkId }, data: { riskAnswers: { pep: 0 } } });
    const hinweise = () =>
      screen.queryAllByText(/Max Muster\b(?!mann).*\(Vertretung\)|Max Muster \(/);
    await ohnePep();
    const { rerender } = render(await seite());
    expect(hinweise().length).toBeGreaterThan(0);
    await wechseln();
    await ohnePep();
    rerender(await seite());
    expect(hinweise()).toEqual([]);
  });

  it('lässt sich mit einer Entfernung von vor der Rückkehr zum Rechtsträger nicht überraschen', async () => {
    await wechseln();
    const { rerender } = render(await seite());
    await owner.client.update({ where: { id: clientId }, data: { kind: 'JURPERS' } });
    await senden(entfernen('Max Mustermann'));
    expect(screen.getByText(GEWECHSELT)).toBeTruthy();
    expect(h.router.refresh).toHaveBeenCalledTimes(1);
    expect((await personen()).berechtigt).toEqual(['Erika Beispiel', 'Max Mustermann']);
    rerender(await seite());
    expect(screen.getByRole('alert').textContent).toMatch(/: Die Mandantenart wurde/);
    // Umgekehrt gilt dasselbe für eine Anfrage, die von einem Rechtsträger ausgeht.
    await owner.client.update({ where: { id: clientId }, data: { kind: 'NATPERS' } });
    expect(
      await removeBeneficialOwnerAction(
        null,
        formular({
          checkId,
          clientId,
          shownClientKind: 'JURPERS',
          ownerId,
          expectedRevision: 'egal',
        }),
      ),
    ).toMatchObject({ ok: false, errorCode: 'CONFLICT', error: expect.stringMatching(GEWECHSELT) });
  });

  // 0.3: Der eigene Personenstand galt bis zum Nachladen als fremde Änderung.
  it('GWG-IDENTIFICATION-EVIDENCE-001: bestätigt den Ausweis des Mandanten gleich nach dem Entfernen', async () => {
    await wechseln();
    const { id } = await ausweis('Anna Beispiel', { naturalClientSubjectId: clientId });
    render(await seite());
    await senden(entfernen('Max Mustermann'));
    // Noch kein neuer Stand der Seite.
    await senden(screen.getByRole('button', { name: 'Als geprüft markieren', hidden: true }));
    expect(screen.queryByText(/zwischenzeitlich geändert/)).toBeNull();
    expect(
      (await owner.gwgIdDocument.findUniqueOrThrow({ where: { id } })).verifiedAt,
    ).not.toBeNull();
  });

  describe('GWG-REPRESENTATIVE-AUTHORITY-001: jede ändernde Action', () => {
    /** Gerade noch gültige Eingaben: Alles Weitere prüft der Server erst nach der Mandantenart. */
    const eingaben = (): Record<string, Record<string, string>> => ({
      saveLegalEntityDetailsAction: {
        legalForm: 'GmbH',
        registerNumber: 'HRB 2',
        registerAuthority: 'AG Berlin',
        representativesJson: JSON.stringify([
          { id: null, fullName: 'Erika Beispiel', linkedBeneficialOwnerId: null },
        ]),
        ownershipStructureNotes: 'Drei Gesellschafter',
        expectedRevision: 'egal',
      },
      submitCheckForReviewAction: {},
      verifyCheckAction: {
        reviewSnapshotVersion: '3',
        reviewSnapshotHash: 'a'.repeat(64),
        professionalAttestation: 'confirmed',
      },
      rejectCheckAction: { reason: 'Angaben unvollständig' },
      addGwgPersonAction: { ...person, isBeneficialOwner: 'on', isRepresentative: 'on' },
      updateGwgPersonGeneralAction: {
        ...person,
        ownerId,
        representativeId: '',
        expectedRevision: 'egal',
      },
      addBeneficialOwnerRoleAction: { representativeId: randomUUID() },
      updateBeneficialOwnerAction: {
        ...person,
        ownerId,
        ownershipPct: '40',
        expectedRevision: 'egal',
      },
      removeBeneficialOwnerAction: { ownerId, expectedRevision: 'egal' },
      addIdDocumentAction: { type: 'HANDELSREGISTERAUSZUG', documentIds: randomUUID() },
      extendIdentityDocumentSetAction: {
        targetDocumentSetId: randomUUID(),
        documentIds: randomUUID(),
        shownIdentitySets: '{}',
      },
      updateIdDocumentsAction: {
        intent: 'save',
        type: 'REISEPASS',
        documentSetId: randomUUID(),
        subjectKey: `client:${clientId}`,
        expectedRevision: 'egal',
        number: 'C01X00T47',
        issuedBy: 'Stadt Berlin',
        issueDate: '2024-01-15',
        expiryDate: '2034-01-14',
      },
      removeGwgEvidenceLinkAction: { gwgIdDocumentId: randomUUID(), shownIdentitySets: '{}' },
      selectCurrentIdentityDocumentSetAction: {
        documentSetId: randomUUID(),
        shownIdentitySets: '{}',
      },
    });
    const person = {
      fullName: 'Anna Muster',
      birthDate: '1990-01-01',
      birthPlace: 'Bremen',
      nationality: 'DE',
      residence: 'Marktplatz 3, 28195 Bremen',
      isPep: 'false',
    };
    const ACTIONS = { ...pruefungsActions, ...personenActions, ...ausweisActions } as Record<
      string,
      unknown
    >;
    /** Ändern nichts an der gezeigten Prüfung, oder senden kein Formular. */
    const AUSGENOMMEN = [
      'startNewCheckCycleAction',
      'searchUnlinkedGwgDocumentsAction',
      'saveRiskAnswersAction',
    ];
    const stand = () =>
      Promise.all([
        owner.gwgCheck.findMany({
          where: { clientId },
          include: { beneficialOwners: true, representatives: true, idDocuments: true },
        }),
        owner.auditLog.count({ where: { tenantId: f.tenantId } }),
      ]);

    it('ist hier erfasst', () => {
      expect(
        Object.keys(ACTIONS)
          .filter((name) => typeof ACTIONS[name] === 'function' && !AUSGENOMMEN.includes(name))
          .sort(),
      ).toEqual(Object.keys(eingaben()).sort());
    });

    it.each<[Mandantenart, Mandantenart]>([
      ['JURPERS', 'NATPERS'],
      ['JURPERS', 'PERSGES'],
      ['PERSGES', 'JURPERS'],
      ['NATPERS', 'JURPERS'],
    ])('weist eine Seite mit %s ab, wenn inzwischen %s gilt', async (gezeigt, heute) => {
      await wechseln(heute);
      const vorher = await stand();
      const abgewiesen = {
        ok: false,
        errorCode: 'CONFLICT',
        error: expect.stringMatching(GEWECHSELT),
      };
      for (const [name, eingabe] of Object.entries(eingaben())) {
        const senden = (shownClientKind: string) =>
          (ACTIONS[name] as FormAction)(
            null,
            formular({ checkId, clientId, shownClientKind, ...eingabe }),
          );
        expect(await senden(gezeigt), name).toMatchObject(abgewiesen);
        // Ohne die Angabe nimmt der Server nichts an.
        expect((await senden('')).ok, name).toBe(false);
      }
      expect(
        await saveRiskAnswersAction({
          checkId,
          clientId,
          shownClientKind: gezeigt,
          answers: Object.fromEntries(DEFAULT_FACTORS.map((factor) => [factor.key, 0])),
          expectedRevision: gwgRiskRevision(
            await owner.gwgCheck.findUniqueOrThrow({ where: { id: checkId } }),
          ),
        }),
      ).toMatchObject(abgewiesen);
      expect(await stand()).toEqual(vorher);
    });
  });

  describe.each<[Mandantenart]>([['NATPERS'], ['PERSGES']])(
    'auf einer Seite von vor dem Wechsel zu %s',
    (heute) => {
      const offen = async (oeffnen: () => HTMLElement) => {
        const { rerender } = render(await seite());
        const absenden = oeffnen();
        await wechseln(heute);
        await senden(absenden);
        // Die Risikobewertung kennzeichnet ihr Formular beim Senden nicht als beschäftigt.
        await waitFor(() => expect(screen.queryAllByText(GEWECHSELT)).not.toEqual([]));
        expect(h.router.refresh).toHaveBeenCalledTimes(1);
        h.router.refresh.mockClear();
        rerender(await seite());
        return rerender;
      };

      it('GWG-RISK-REVIEW-001: speichert keine erste Risikobewertung', async () => {
        const bewertung = () =>
          screen.getByRole('button', { name: 'Bewertung speichern', hidden: true });
        const waehlen = () => {
          for (const auswahl of bewertung().closest('form')!.querySelectorAll('select'))
            fireEvent.change(auswahl, { target: { value: '0' } });
          return bewertung();
        };
        const stufe = async () =>
          (await owner.gwgCheck.findUniqueOrThrow({ where: { id: checkId } })).riskLevel;
        await offen(waehlen);
        expect(await stufe()).toBeNull();
        // Mit dem neuen Stand vor Augen gilt dieselbe Auswahl.
        await senden(bewertung());
        await waitFor(async () => expect(await stufe()).not.toBeNull());
        expect(screen.queryByText(GEWECHSELT)).toBeNull();
      });

      it('löst keinen Rechtsträgernachweis', async () => {
        const { id } = await owner.gwgIdDocument.create({
          data: {
            gwgCheckId: checkId,
            documentId: await dokument('Registerauszug'),
            type: 'HANDELSREGISTERAUSZUG',
            ownerName: 'Max Beispiel GmbH',
          },
        });
        await offen(() =>
          screen.getByRole('button', {
            name: 'Falschen Upload aus der GwG-Prüfung entfernen',
            hidden: true,
          }),
        );
        expect(await owner.gwgIdDocument.count({ where: { id } })).toBe(1);
      });

      it('GWG-IDENTIFICATION-EVIDENCE-001: legt keinen aktuellen Ausweis fest', async () => {
        const saetze = [
          await ausweis('Max Mustermann', { beneficialOwnerSubjectId: ownerId }),
          await ausweis('Max Mustermann', { beneficialOwnerSubjectId: ownerId }),
        ];
        await offen(() => {
          alleBearbeiten();
          return screen.getAllByRole('button', {
            name: 'Diesen Ausweis als aktuell festlegen',
            hidden: true,
          })[0]!;
        });
        expect(
          await owner.gwgIdDocument.count({
            where: { id: { in: saetze.map((satz) => satz.id) }, supersededAt: null },
          }),
        ).toBe(2);
      });

      it('GWG-RISK-REVIEW-001: reicht nichts ein und nennt danach die Mängel zum neuen Stand', async () => {
        const einreichen = () =>
          screen.getByRole('button', { name: 'Zur Freigabe einreichen', hidden: true });
        await offen(einreichen);
        await senden(einreichen());
        expect(screen.queryByText(GEWECHSELT)).toBeNull();
        expect(h.router.refresh).toHaveBeenCalledTimes(1);
        expect((await owner.gwgCheck.findUniqueOrThrow({ where: { id: checkId } })).status).toBe(
          'DRAFT',
        );
      });
    },
  );

  // 0.1: Die Ablehnung kam ohne Nachladen und bei jedem Versuch gleich.
  it('lädt neu, wenn die Person eines doppelten Ausweises inzwischen entfernt ist', async () => {
    for (let i = 0; i < 2; i++)
      await ausweis('Max Mustermann', { beneficialOwnerSubjectId: ownerId });
    const { rerender } = render(await seite());
    alleBearbeiten();
    await owner.gwgIdDocument.updateMany({
      where: { beneficialOwnerSubjectId: ownerId },
      data: { beneficialOwnerSubjectId: null },
    });
    await owner.gwgBeneficialOwner.delete({ where: { id: ownerId } });
    await senden(
      screen.getAllByRole('button', {
        name: 'Diesen Ausweis als aktuell festlegen',
        hidden: true,
      })[0]!,
    );
    expect(h.router.refresh).toHaveBeenCalledTimes(1);
    rerender(await seite());
    expect(
      screen.queryByRole('button', { name: 'Diesen Ausweis als aktuell festlegen', hidden: true }),
    ).toBeNull();
    expect(screen.getByRole('alert').textContent).toMatch(/nichts gespeichert/);
  });

  describe('auf einer noch offenen Seite des Rechtsträgers', () => {
    const karte = (name: string) =>
      [...document.querySelectorAll<HTMLElement>('details.details-box')].find(
        (box) => box.querySelector(':scope > summary > span')?.textContent === name,
      )!;
    const teil = (name: string, titel: string) =>
      within(
        within(karte(name))
          .getByText(titel, { selector: 'summary span' })
          .closest<HTMLElement>('details')!,
      );
    const taste = (name: string, titel: string, text: string | RegExp) =>
      teil(name, titel).getByRole('button', { name: text, hidden: true });
    const bearbeiten = (name: string, titel: string) =>
      act(async () => void fireEvent.click(taste(name, titel, 'Bearbeiten')));

    it.each<[string, () => Promise<HTMLElement>]>([
      [
        'Allgemeine Angaben einer Vertretung',
        async () => {
          await bearbeiten('Max Muster', 'Allgemeine Angaben');
          fireEvent.change(teil('Max Muster', 'Allgemeine Angaben').getByLabelText('Geburtsort'), {
            target: { value: 'Hamburg' },
          });
          return taste('Max Muster', 'Allgemeine Angaben', /speichern$/i);
        },
      ],
      [
        'Allgemeine Angaben bei Doppelrolle',
        async () => {
          await bearbeiten('Erika Beispiel', 'Allgemeine Angaben');
          fireEvent.change(
            teil('Erika Beispiel', 'Allgemeine Angaben').getByLabelText('Geburtsort'),
            { target: { value: 'Hamburg' } },
          );
          return taste('Erika Beispiel', 'Allgemeine Angaben', /speichern$/i);
        },
      ],
      [
        'Ende der wirtschaftlichen Berechtigung',
        async () => {
          await bearbeiten('Erika Beispiel', 'Rolle(n)');
          return taste('Erika Beispiel', 'Rolle(n)', 'Nicht mehr wirtschaftlich berechtigt');
        },
      ],
      [
        'Anteil',
        async () => {
          await bearbeiten('Max Mustermann', 'Rolle(n)');
          fireEvent.change(teil('Max Mustermann', 'Rolle(n)').getByLabelText('Anteil (%)'), {
            target: { value: '40' },
          });
          return taste('Max Mustermann', 'Rolle(n)', 'Rollendaten speichern');
        },
      ],
      [
        'neue Doppelrolle',
        async () => {
          await bearbeiten('Max Muster', 'Rolle(n)');
          fireEvent.click(
            teil('Max Muster', 'Rolle(n)').getByLabelText('Wirtschaftlich berechtigt'),
          );
          return taste('Max Muster', 'Rolle(n)', 'Doppelrolle speichern');
        },
      ],
      [
        'neue Vertretung',
        async () => {
          await bearbeiten('Max Mustermann', 'Rolle(n)');
          fireEvent.click(
            teil('Max Mustermann', 'Rolle(n)').getByLabelText('Gesetzliche Vertretung'),
          );
          return taste('Max Mustermann', 'Rolle(n)', 'Rollen speichern');
        },
      ],
      [
        'Rechtsträger-Angaben',
        async () => {
          fireEvent.change(screen.getByLabelText('Registernummer'), { target: { value: 'HRB 7' } });
          return screen.getByRole('button', {
            name: 'Rechtsträger-Angaben speichern',
            hidden: true,
          });
        },
      ],
      [
        'neue Person',
        async () => {
          await act(
            async () => void fireEvent.click(screen.getByRole('button', { name: /Neue Person/ })),
          );
          for (const [label, value] of [
            [/^Name/, 'Anna Muster'],
            [/^Geburtsdatum/, '1990-01-01'],
            [/^Geburtsort/, 'Bremen'],
            [/^Staatsangehörigkeit/, 'DE'],
            [/^Wohnsitz/, 'Marktplatz 3, 28195 Bremen'],
          ] as const) {
            fireEvent.change(
              within(
                document.querySelector<HTMLElement>('form:has(#new-gwg-person-name)')!,
              ).getByLabelText(label),
              { target: { value } },
            );
          }
          const form = document.querySelector<HTMLFormElement>('form:has(#new-gwg-person-name)')!;
          fireEvent.change(form.querySelector('[name="isPep"]')!, { target: { value: 'false' } });
          fireEvent.click(form.querySelector('[name="isBeneficialOwner"]')!);
          const anteil = form.querySelector('[name="ownershipPct"]');
          if (anteil) fireEvent.change(anteil, { target: { value: '10' } });
          return form.querySelector<HTMLButtonElement>('button[type="submit"]')!;
        },
      ],
    ])('lädt nach der Abweisung einmal neu: %s', async (_was, oeffnen) => {
      const { rerender } = render(await seite());
      const absenden = await oeffnen();
      const vorher = await personen();
      await wechseln();
      await senden(absenden);
      expect(screen.getAllByText(GEWECHSELT).length).toBeGreaterThan(0);
      expect(screen.queryByText(/Datenbankfehler/)).toBeNull();
      expect(h.router.refresh).toHaveBeenCalledTimes(1);
      expect(await personen()).toEqual(vorher);
      // Mit dem neuen Stand verschwindet das Formular; der Grund steht über der Seite.
      rerender(await seite());
      expect(screen.getByRole('alert').textContent).toMatch(/Die Mandantenart wurde/);
    });
  });
});
