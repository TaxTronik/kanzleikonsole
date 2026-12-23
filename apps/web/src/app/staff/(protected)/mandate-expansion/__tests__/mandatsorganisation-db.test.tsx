// @vitest-environment jsdom
// Fachkatalog: CLIENT-OFFBOARDING-001, MANDATE-STRUCTURE-001, TAX-CONTROL-STATUS-001
//
// Mandatsübergabe und Beteiligungsstruktur gegen PostgreSQL als Rolle
// taxtronik_app: Seiten, Formulare, Actions, Archivierung und Abschluss laufen
// echt. Ersetzt sind Sitzung, next/cache, Router, Navigation, Ausgabelimit und
// der Object Store.
//
// Übergabe: Seite, Prüfstand und PDF-Protokoll nennen jede offene Bescheidfrist wie
// das Fristenkontrollbuch, auch die Klagefrist. Ein Bestand über 200 Dokumente
// und über 1.000 Anforderungen lässt sich seitenweise durchsehen, auswählen,
// vorbereiten und abschließen; nur die Auswahl ist auf 200 begrenzt.
// Struktur: Ein anonymisierter Mandant erscheint als neutraler Knoten, seine
// frühere Bezeichnung nirgends; die Struktur bleibt bearbeitbar. Eine Übernahme, deren
// Struktur der angemeldeten Person verborgen ist, zählt für die nächste mit.
import { randomUUID } from 'node:crypto';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import PDFDocument from 'pdfkit';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { PrismaClient } from '@taxtronik/db';
import type * as ResumableUpload from '@/server/documents/resumable-upload';
import { createVerifiedLegalEntityGwgFixture } from '../../../../../../../../packages/db/src/__tests__/gwg-test-fixture';

const m = vi.hoisted(() => {
  // jsdom bringt ein eigenes Uint8Array mit; Prisma prüft Bytes gegen das von Node.
  globalThis.Uint8Array = Object.getPrototypeOf(Buffer) as Uint8ArrayConstructor;
  return {
    session: null as unknown,
    ablegen: null as unknown as (
      options: Parameters<typeof ResumableUpload.persistResumableDocumentUpload>[0],
    ) => Promise<void>,
  };
});

vi.mock('server-only', () => ({}));
vi.mock('@/server/logger', () => ({
  log: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));
vi.mock('@/server/auth/staff', () => ({ staffAuth: async () => m.session }));
vi.mock('@/server/auth/staff-page', () => ({ requireStaffPage: async () => m.session }));
vi.mock('@/server/auth/revocation', () => ({ revokeAllSessions: async () => undefined }));
vi.mock('@/server/rate-limit', async (original) => ({
  ...(await original<Record<string, unknown>>()),
  checkStaffExportLimit: async () => ({ ok: true, remaining: 1, retryAfter: 0 }),
}));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn(), revalidateTag: vi.fn() }));
vi.mock('next/navigation', async (original) => ({
  ...(await original<typeof import('next/navigation')>()),
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }),
}));
vi.mock('../common', () => ({
  expansionPage: async () => {
    const { user } = m.session as { user: { tenantId: string; staffId: string } };
    return {
      session: m.session,
      ctx: { tenantId: user.tenantId, actorId: user.staffId, actorType: 'STAFF' },
    };
  },
  ExpansionNavigation: () => null,
  ClientSelect: () => null,
}));
// Der asynchrone GwG-Bereich lässt sich in jsdom nur einzeln rendern.
vi.mock('@/components/mandate-expansion/gwg-structure-panel', () => ({
  GwgStructurePanel: () => null,
}));
vi.mock('@/server/client-assistance/outputs', () => ({
  readAssistanceBytes: async () => Buffer.from('%PDF-1.7'),
}));
vi.mock('@/server/documents/resumable-upload', async (original) => ({
  ...(await original<typeof ResumableUpload>()),
  persistResumableDocumentUpload: (options: Parameters<typeof m.ablegen>[0]) => m.ablegen(options),
}));

import {
  archiveOffboardingAction,
  archiveStructureAction,
  finishOffboardingAction,
  prepareOffboardingAction,
  saveStructureAction,
} from '../actions';
import { fmtRecordStamp } from '@/lib/fmt';
import OffboardingPage from '../offboarding/page';
import { bindGwgStructureAction } from '../structure/gwg-actions';
import StructurePage from '../structure/page';

// B-02: lokal per MANDATSORGA_DB_TEST=1, im db-CI-Job per DB_TESTS=1.
const enabled = process.env['MANDATSORGA_DB_TEST'] === '1' || process.env['DB_TESTS'] === '1';
if (!enabled && process.env['CI'] === 'true') {
  throw new Error(
    'MANDATSORGA_DB_TEST=1 oder DB_TESTS=1 fehlt: in CI wird keine DB-Suite übersprungen.',
  );
}

const DOKUMENTE = 230;
const tag = (ymd: string) => new Date(`${ymd}T00:00:00.000Z`);

(enabled ? describe : describe.skip)('Mandatsorganisation (PostgreSQL)', () => {
  let db!: typeof import('@taxtronik/db');
  let owner!: PrismaClient;
  let tenantId = '';
  let staffId = '';

  beforeAll(async () => {
    db = await import('@taxtronik/db');
    owner = db.prismaOwner;
    tenantId = (
      await owner.tenant.create({
        data: { slug: `mandatsorga-${randomUUID()}`, name: 'Mandatsorganisation' },
      })
    ).id;
    staffId = (
      await owner.staffUser.create({
        data: {
          tenantId,
          email: `${randomUUID()}@example.test`,
          fullName: 'Anna Muster',
          passwordHash: 'unused',
          roles: { create: { role: 'ADMIN' } },
        },
      })
    ).id;
    await owner.tenantSetting.create({
      data: {
        tenantId,
        key: 'modules',
        value: { mandateOffboarding: true, mandateStructure: true },
      },
    });
    m.session = { user: { tenantId, staffId, roles: ['ADMIN'], permissions: [] } };
    // Statt Scanner und Object Store: dieselben Journal-Schritte, Bytes echt erzeugt.
    m.ablegen = async (options) => {
      await options.readBytes();
      const { requiresPayrollAccess, classification, mimeType, title, clientId } =
        options.documentData;
      const document = await owner.document.create({
        data: {
          tenantId,
          clientId: clientId!,
          title,
          classification,
          mimeType,
          requiresPayrollAccess: requiresPayrollAccess ?? false,
          versions: { create: fassung() },
        },
        include: { versions: true },
      });
      await db.withTenantContext(options.context, async (tx) => {
        await options.guardMutationTx(tx);
        const pending = { documentId: document.id, versionId: document.versions[0]!.id };
        await options.recordPendingTx?.(tx, pending as never);
        await options.recordCompleteTx?.(tx, pending as never);
      });
    };
  });

  afterEach(() => {
    vi.restoreAllMocks();
    cleanup();
  });

  afterAll(async () => {
    if (!db) return;
    if (tenantId) {
      const { auditFixturesEntfernen } = await import('@taxtronik/db/testing/audit-aufraeumen');
      await auditFixturesEntfernen([tenantId]);
    }
    await Promise.all([db.prisma.$disconnect(), owner.$disconnect()]);
  });

  const fassung = () => ({
    versionNo: 1,
    storageBucket: 'gobd',
    storageKey: `tenants/${tenantId}/${randomUUID()}.pdf`,
    sha256: Buffer.alloc(32, 1),
    sizeBytes: 8n,
    createdById: staffId,
    scanStatus: 'CLEAN' as const,
    scanCompletedAt: new Date(),
  });

  async function mandant(name: string): Promise<string> {
    const { id } = await owner.client.create({
      data: { tenantId, kind: 'JURPERS', name, allowActive: false },
    });
    // Dokumente brauchen einen aktiven Mandanten (GwG-Schranke).
    await createVerifiedLegalEntityGwgFixture(owner, {
      tenantId,
      clientId: id,
      verifiedBy: staffId,
      registerNumber: `HRB-${randomUUID()}`,
    });
    await owner.client.update({ where: { id }, data: { allowActive: true } });
    return id;
  }

  async function dokumente(clientId: string, titel: string[]): Promise<void> {
    const ids = titel.map(() => randomUUID());
    await owner.document.createMany({
      data: titel.map((title, i) => ({
        id: ids[i]!,
        tenantId,
        clientId,
        title,
        classification: 'GOBD_TAX' as const,
        mimeType: 'application/pdf',
      })),
    });
    await owner.documentVersion.createMany({
      data: ids.map((documentId) => ({ ...fassung(), documentId })),
    });
    // Bewusst ohne ANALYZE: Die Übergabe muss auch durchgehen, solange der Planer
    // den neuen Bestand nicht kennt (mandate-handover-checks.test.ts).
  }

  const seite = async (clientId: string, nr = 1) =>
    OffboardingPage({ searchParams: Promise.resolve({ clientId, seite: String(nr) }) });

  const formular = () =>
    screen.getByRole<HTMLButtonElement>('button', { name: /Freigaben und Prüfstand speichern/ })
      .form!;

  function vermerke(): void {
    for (const [feld, wert] of [
      [/^Bestätigter Empfänger/, 'Beispiel KG, Marktplatz 1'],
      [/^Übergabe offener Fristen/, 'Fristen übernimmt die Beispiel KG.'],
      [/^Aufbewahrungsprüfung/, 'Keine individuellen Ausnahmen bekannt.'],
    ] as const) {
      fireEvent.change(screen.getByLabelText(feld), { target: { value: wert } });
    }
    fireEvent.click(screen.getByLabelText(/^Empfänger, jede ausgewählte Fassung/));
  }

  const lauf = (clientId: string) =>
    owner.mandateOffboarding.findFirst({
      where: { tenantId, clientId, completedAt: null },
      include: { documents: { include: { documentVersion: { include: { document: true } } } } },
    });

  /** Formularwerte der Archivierung bzw. des Abschlusses für den gespeicherten Prüfstand. */
  async function gespeicherterStand(clientId: string): Promise<FormData> {
    const { handoverPreparationHash } = await import('@/server/mandate-expansion/offboarding');
    const run = (await lauf(clientId))!;
    const daten = new FormData();
    daten.set('id', run.id);
    daten.set('expectedHash', handoverPreparationHash(run));
    daten.set('confirmed', 'on');
    return daten;
  }

  // Vollprüfung 2026-12-21 (M13): Klagefristen fehlten auf Seite und Protokoll.
  it('nennt auf Seite, im Prüfstand und im Protokoll jede offene Bescheidfrist', async () => {
    const clientId = await mandant('Max Beispiel GmbH');
    const basis = {
      tenantId,
      clientId,
      kind: 'EST' as const,
      noticeDate: tag('2026-05-28'),
      createdByStaff: staffId,
    };
    const eingelegt = {
      appealDeadline: tag('2026-07-06'),
      appealFiledAt: tag('2026-06-20'),
      appealFiledBy: staffId,
    };
    const entschieden = {
      ...eingelegt,
      appealDecisionReceivedAt: tag('2026-12-10'),
      appealDecisionLegalRemedyInstructionValid: true,
      klageDeadline: tag('2027-01-11'),
    };
    await owner.taxNotice.createMany({
      data: [
        {
          ...basis,
          ...entschieden,
          period: '2024',
          status: 'ZURUECKGEWIESEN',
          appealResolvedAt: tag('2026-12-10'),
        },
        { ...basis, ...entschieden, period: '2023', status: 'TEILEINSPRUCHSENTSCHEIDUNG' },
        { ...basis, period: '2022', status: 'NEU', appealDeadline: tag('2026-07-06') },
        { ...basis, period: '2021', status: 'NEU' },
        { ...basis, ...eingelegt, period: '2020', status: 'EINSPRUCH' },
        {
          ...basis,
          ...entschieden,
          period: '2019',
          status: 'KLAGE',
          appealResolvedAt: tag('2026-12-10'),
          klageFiledAt: tag('2026-12-20'),
          klageFiledBy: staffId,
        },
        {
          ...basis,
          ...entschieden,
          period: '2018',
          status: 'BESTANDSKRAEFTIG',
          appealResolvedAt: tag('2026-07-10'),
          appealDecisionReceivedAt: tag('2026-07-10'),
          klageDeadline: tag('2026-08-10'),
          legalFinalAt: tag('2026-08-11'),
          legalFinalBy: staffId,
          legalFinalReason: 'Klagefrist ohne Klage abgelaufen.',
        },
      ],
    });
    const erwartet = [
      'Einkommensteuer 2019: laufendes Verfahren, keine offene Frist (Klage beim Finanzgericht)',
      'Einkommensteuer 2020: laufendes Verfahren, keine offene Frist (Einspruch eingelegt)',
      'Einkommensteuer 2021: Fristlage ungeklärt, bitte prüfen (Neu)',
      'Einkommensteuer 2022: Einspruchsfrist 06.07.2026 (Neu)',
      'Einkommensteuer 2023: Klagefrist 11.01.2027 (Teil-Einspruchsentscheidung)',
      'Einkommensteuer 2024: Klagefrist 11.01.2027 (Einspruch zurückgewiesen)',
    ];

    render(await seite(clientId));
    const bescheide = screen
      .getAllByRole('listitem')
      .map((zeile) => zeile.textContent ?? '')
      .filter((text) => text.startsWith('Bescheid '))
      .map((text) => text.replace(/^Bescheid /, ''));
    expect(bescheide.sort()).toEqual(erwartet);

    vermerke();
    expect(await prepareOffboardingAction(null, new FormData(formular()))).toEqual({ ok: true });

    const text = vi.spyOn(PDFDocument.prototype, 'text');
    expect(await archiveOffboardingAction(null, await gespeicherterStand(clientId))).toEqual({
      ok: true,
    });
    const zeilen = text.mock.calls.map(([zeile]) => String(zeile));
    expect(zeilen.filter((zeile) => zeile.startsWith('Einkommensteuer ')).sort()).toEqual(erwartet);
  });

  // Schlussprüfung 2026-12-22: Seite und Protokoll nannten Codes, die Kennung der
  // Freigebenden und UTC-Zeiten.
  it('nennt auf Seite, im Stand und im Protokoll Personen, Bezeichnungen und Berliner Daten', async () => {
    const clientId = await mandant('Max Beispiel Klartext GmbH');
    await dokumente(clientId, ['Jahresabschluss']);
    await owner.taxDeadline.create({
      data: {
        tenantId,
        clientId,
        kind: 'USTA_MONATLICH',
        period: '2026-08',
        dueDate: tag('2026-09-10'),
      },
    });
    await owner.request.create({
      data: {
        tenantId,
        clientId,
        title: 'Kontoauszüge',
        description: 'Bitte einreichen.',
        createdByStaff: staffId,
      },
    });
    render(await seite(clientId));
    const vorgaenge = screen.getAllByRole('listitem').map((z) => z.textContent ?? '');
    const termin = 'USt-Voranmeldung (monatlich) 2026-08: 10.09.2026 (Geplant)';
    expect(vorgaenge).toContain(`Steuertermin ${termin}`);
    expect(vorgaenge).toContain('Anforderung: Kontoauszüge (Offen)');
    const beleg = within(formular()).getByRole('group', { name: 'Jahresabschluss' });
    expect(beleg.textContent).toContain('GoBD Steuer');
    fireEvent.click(within(beleg).getByRole('checkbox', { name: /^Diese Fassung für den oben/ }));
    vermerke();
    const daten = new FormData(formular());
    daten.set('endDate', '2026-08-31');
    // 00:30 Uhr in Berlin, am Vortag in UTC.
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-08-31T22:30:00.000Z') });
    try {
      expect(await prepareOffboardingAction(null, daten)).toEqual({ ok: true });
    } finally {
      vi.useRealTimers();
    }

    const text = vi.spyOn(PDFDocument.prototype, 'text');
    expect(await archiveOffboardingAction(null, await gespeicherterStand(clientId))).toEqual({
      ok: true,
    });
    const zeilen = text.mock.calls.map(([zeile]) => String(zeile));
    expect(zeilen).toContain(termin);
    const freigabe = zeilen.find((zeile) => zeile.startsWith('Jahresabschluss'))!.split('\n');
    expect([freigabe[0], freigabe[3]]).toEqual([
      'Jahresabschluss (GoBD Steuer)',
      'Freigabe: Anna Muster · 01.09.2026, 00:30 Uhr',
    ]);
    expect(zeilen.join('\n')).not.toContain(staffId);

    const ablagen = await owner.mandateArtifact.findMany({
      where: { tenantId, clientId },
      include: { document: { select: { title: true } } },
      orderBy: { groupKey: 'asc' },
    });
    for (const { manifest } of ablagen)
      expect(manifest).toMatchObject({
        snapshot: {
          version: 3,
          documents: [{ approvedBy: staffId, approvedByName: 'Anna Muster' }],
        },
      });
    expect(ablagen.map((a) => a.document?.title.split(' – ')[1])).toEqual([
      'GoBD Steuer, Teil 1',
      'Prüfprotokoll',
    ]);
    cleanup();
    render(await seite(clientId));
    expect(screen.getByText(/^GoBD Steuer, Teil 1 · mandate-artifact/)).toBeTruthy();
    expect(screen.getByText(/^Prüfprotokoll · mandate-artifact/)).toBeTruthy();
  });

  // Vollprüfung 2026-12-21 (M55): Ab 201 Dokumenten brach jede Übergabe ab.
  it('lädt einen Bestand über 200 Dokumente seitenweise und schließt die Übergabe ab', async () => {
    const clientId = await mandant('Max Beispiel Bestand GmbH');
    await dokumente(
      clientId,
      Array.from({ length: DOKUMENTE }, (_, i) => `Beleg ${String(i + 1).padStart(3, '0')}`),
    );
    await owner.request.createMany({
      data: Array.from({ length: 1001 }, (_, i) => ({
        tenantId,
        clientId,
        title: `Unterlage ${i + 1}`,
        description: 'Bitte einreichen.',
        createdByStaff: staffId,
      })),
    });

    // Der Identitätsnachweis der GwG-Vorlage gehört ebenfalls zum Bestand.
    const belege = () =>
      within(formular())
        .getAllByRole('group', { name: /^Beleg \d+$/ })
        .map((gruppe) => ({
          titel: within(gruppe).getByText(/^Beleg \d+$/).textContent!,
          freigabe: within(gruppe).getByRole('checkbox', { name: /^Diese Fassung für den oben/ }),
        }));

    const view = render(await seite(clientId));
    expect(screen.getAllByText(/^Anforderung: /)).toHaveLength(1001);
    const gesehen = belege().map((b) => b.titel);
    const gewaehlt = [gesehen[0]!];
    vermerke();
    fireEvent.click(belege()[0]!.freigabe);
    for (let nr = 2; nr <= 5; nr += 1) {
      view.rerender(await seite(clientId, nr));
      expect(screen.getByText(`Seite ${nr} von 5`)).toBeTruthy();
      gesehen.push(...belege().map((b) => b.titel));
    }
    gewaehlt.push(belege()[0]!.titel);
    fireEvent.click(belege()[0]!.freigabe);
    // Jede Fassung steht auf genau einer Seite; Angaben und Auswahl bleiben erhalten.
    expect(new Set(gesehen).size).toBe(DOKUMENTE);
    expect(gesehen).toHaveLength(DOKUMENTE);
    expect(screen.getByText(/^2 von höchstens 200 Fassungen/)).toBeTruthy();

    fireEvent.submit(formular());
    await waitFor(async () => expect((await lauf(clientId))?.documents).toHaveLength(2));
    const vorbereitet = (await lauf(clientId))!;
    expect(vorbereitet.recipient).toBe('Beispiel KG, Marktplatz 1');
    expect(vorbereitet.documents.map((d) => d.documentVersion!.document.title).sort()).toEqual(
      [...gewaehlt].sort(),
    );
    expect(await archiveOffboardingAction(null, await gespeicherterStand(clientId))).toEqual({
      ok: true,
    });

    // Der Hash bindet den ganzen Bestand, nicht nur die Auswahl oder erste Seite.
    await dokumente(clientId, ['Nachtrag']);
    const veraltet = await finishOffboardingAction(null, await gespeicherterStand(clientId));
    expect(veraltet).toMatchObject({ ok: false, error: expect.stringMatching(/Akte .* geändert/) });

    cleanup();
    render(await seite(clientId, 2));
    expect(screen.getByText(/^2 von höchstens 200 Fassungen/)).toBeTruthy();
    fireEvent.click(screen.getByLabelText(/^Empfänger, jede ausgewählte Fassung/));
    expect(await prepareOffboardingAction(null, new FormData(formular()))).toEqual({ ok: true });
    const stand = await gespeicherterStand(clientId);
    expect(await archiveOffboardingAction(null, stand)).toEqual({ ok: true });
    expect(await finishOffboardingAction(null, stand)).toMatchObject({ ok: true });
    const danach = await owner.client.findUniqueOrThrow({ where: { id: clientId } });
    expect(danach.mandateEndedAt).not.toBeNull();
  }, 60_000);

  it('begrenzt nur die Auswahl auf 200 Fassungen und sagt das', async () => {
    const clientId = await mandant('Max Beispiel Auswahl GmbH');
    await dokumente(
      clientId,
      Array.from({ length: 201 }, (_, i) => `Beleg ${i + 1}`),
    );
    const fassungen = await owner.documentVersion.findMany({
      where: { document: { clientId, title: { startsWith: 'Beleg ' } } },
      select: { id: true },
    });
    render(await seite(clientId));
    vermerke();
    const daten = new FormData(formular());
    daten.delete('versionIds');
    for (const { id } of fassungen) daten.append('versionIds', id);
    expect(await prepareOffboardingAction(null, daten)).toMatchObject({
      ok: false,
      error: expect.stringContaining('höchstens 200'),
    });
    expect(await lauf(clientId)).toBeNull();

    daten.delete('versionIds');
    for (const { id } of fassungen.slice(1)) daten.append('versionIds', id);
    expect(await prepareOffboardingAction(null, daten)).toEqual({ ok: true });
    expect((await lauf(clientId))?.documents).toHaveLength(200);
  }, 60_000);

  // Vollprüfung 2026-12-21 (N59): Die Struktur war nach der Anonymisierung eines
  // verknüpften Mandanten weder lesbar noch durch eine neue Version ersetzbar.
  it('zeigt einen anonymisierten Mandanten als neutralen Knoten und bleibt bearbeitbar', async () => {
    const { GwgStructurePanel } = await vi.importActual<
      typeof import('@/components/mandate-expansion/gwg-structure-panel')
    >('@/components/mandate-expansion/gwg-structure-panel');
    const { loadArtifactDownload } = await import('@/server/mandate-expansion/artifacts');
    const { anwendungAbgewiesen, dbAbgewiesen } = await import('@taxtronik/db/testing/db-fehler');
    const FRUEHER = 'Muster Beteiligungs AG';
    const NEUTRAL = 'Anonymisierter Mandant';
    const clientId = await mandant('Max Beispiel Holding GmbH');
    const gwgCheckId = (await owner.gwgCheck.create({ data: { tenantId, clientId } })).id;
    const linkedClientId = (
      await owner.client.create({ data: { tenantId, kind: 'JURPERS', name: FRUEHER } })
    ).id;
    const [ausgang, verknuepft] = [randomUUID(), randomUUID()];
    const speichern = (struktur: unknown) => {
      const daten = new FormData();
      daten.set('structure', JSON.stringify(struktur));
      return saveStructureAction(null, daten);
    };
    const version = (revision: number) =>
      owner.mandateStructureVersion.findUniqueOrThrow({
        where: { tenantId_clientId_revision: { tenantId, clientId, revision } },
        include: { nodes: true, edges: true },
      });
    const ablegen = (versionId: string) => {
      const daten = new FormData();
      daten.set('clientId', clientId);
      daten.set('versionId', versionId);
      return archiveStructureAction(null, daten);
    };
    const binden = (
      versionId: string,
      bisher: number,
      mandantenart = 'JURPERS',
      pruefung = gwgCheckId,
    ) => {
      const daten = new FormData();
      daten.set('clientId', clientId);
      daten.set('shownClientKind', mandantenart);
      daten.set('checkId', pruefung);
      daten.set('versionId', versionId);
      daten.set('expectedBindingRevision', String(bisher));
      daten.set('note', 'Arbeitsgrundlage laut Gesellschafterliste');
      daten.set('confirmed', 'on');
      return bindGwgStructureAction(null, daten);
    };
    const session = () => m.session as Parameters<typeof GwgStructurePanel>[0]['session'];
    const seiteOeffnen = async () => {
      cleanup();
      const { container } = render(
        <>
          {await StructurePage({ searchParams: Promise.resolve({ clientId }) })}
          {await GwgStructurePanel({ session: session(), clientId, bindAction: vi.fn() })}
        </>,
      );
      return container;
    };
    const angezeigt = (container: HTMLElement) =>
      JSON.parse(container.querySelector<HTMLInputElement>('input[name="structure"]')!.value) as {
        nodes: Array<Record<string, unknown>>;
        edges: Array<Record<string, unknown>>;
        note: string;
        expectedRevision: number;
      };

    expect(
      await speichern({
        clientId,
        expectedRevision: 0,
        note: `Stand laut Gesellschafterliste der ${FRUEHER}`,
        nodes: [
          { key: ausgang, kind: 'CLIENT', label: 'x', linkedClientId: clientId, x: 10, y: 10 },
          {
            key: verknuepft,
            kind: 'CLIENT',
            label: 'x',
            linkedClientId,
            x: 200,
            y: 10,
          },
        ],
        edges: [
          {
            from: verknuepft,
            to: ausgang,
            kind: 'CAPITAL',
            percentage: 60.5,
            note: 'Notar Muster',
          },
        ],
      }),
    ).toEqual({ ok: true });
    const erste = await version(1);
    expect(await ablegen(erste.id)).toEqual({ ok: true });
    expect(await binden(erste.id, 0)).toEqual({ ok: true });
    const pdf = await owner.mandateArtifact.findFirstOrThrow({
      where: { structureVersionId: erste.id, status: 'READY' },
    });
    const vorher = await seiteOeffnen();
    expect(vorher.innerHTML).toContain(FRUEHER);
    // Schlussprüfung 2026-12-22: Codes, Mitarbeiter-ID und UTC-Zeit standen im Klartext.
    const verlauf = within(vorher)
      .getByText(/Übernahme 1 · Strukturversion 1/)
      .closest('details')!;
    const gebunden = await owner.gwgStructureBinding.findFirstOrThrow({ where: { clientId } });
    expect(verlauf.textContent).toContain(
      `Gebunden ${fmtRecordStamp(gebunden.createdAt)} · Anna Muster · SHA-256`,
    );
    expect(verlauf.textContent).toContain('(Entwurf)');
    expect(verlauf.textContent).toContain('Kapitalanteil · 60,5 %');
    expect(verlauf.textContent).not.toMatch(/CLIENT|CAPITAL|DRAFT|60\.5/);
    expect(vorher.querySelector('svg')!.textContent).toContain('60,5 %');
    expect(vorher.querySelector('svg')!.textContent).not.toContain('CLIENT');

    await owner.client.update({
      where: { id: linkedClientId },
      data: { name: 'Anonymisiert', anonymizedAt: new Date() },
    });

    const container = await seiteOeffnen();
    expect(container.innerHTML).not.toContain(FRUEHER);
    expect(container.innerHTML).not.toContain('Notar Muster');
    expect(container.innerHTML).not.toContain(linkedClientId);
    const anzeige = angezeigt(container);
    expect(anzeige.nodes).toContainEqual(
      expect.objectContaining({ key: verknuepft, label: NEUTRAL, linkedClientId: null }),
    );
    expect(anzeige.edges).toEqual([
      { from: verknuepft, to: ausgang, kind: 'CAPITAL', percentage: 60.5, note: '' },
    ]);
    expect(anzeige.note).toBe(`Stand laut Gesellschafterliste der ${NEUTRAL}`);
    // Die gebundene GwG-Arbeitsgrundlage bleibt als Verlauf sichtbar.
    expect(within(container).getByText(/Übernahme 1 · Strukturversion 1/)).toBeTruthy();

    // Das alte PDF trägt den Klarnamen; neue Nachweise verlangen eine neue Version.
    const ctx = { tenantId, actorId: staffId, actorType: 'STAFF' as const };
    await anwendungAbgewiesen(loadArtifactDownload(session(), ctx, pdf.id), /nicht verfügbar/);
    for (const abgelehnt of [await ablegen(erste.id), await binden(erste.id, 1)]) {
      expect(abgelehnt).toMatchObject({
        ok: false,
        error: expect.stringContaining('neue Strukturversion speichern'),
      });
    }
    await dbAbgewiesen(
      db.withTenantContext(ctx, async (tx) =>
        tx.gwgStructureBinding.create({
          data: {
            tenantId,
            clientId,
            gwgCheckId,
            structureVersionId: erste.id,
            structureHash: erste.contentHash,
            revision: 2,
            note: 'Arbeitsgrundlage laut Gesellschafterliste',
            createdBy: staffId,
          },
        }),
      ),
      { sqlState: '42501', meldung: 'row-level security policy' },
    );

    // Unverändert übernommen entsteht eine Version ohne Bezug zur anonymisierten Akte.
    expect(await speichern(anzeige)).toEqual({ ok: true });
    const zweite = await version(2);
    expect(zweite.nodes.map((n) => [n.label, n.linkedClientId]).sort()).toEqual([
      [NEUTRAL, null],
      ['Max Beispiel Holding GmbH', clientId],
    ]);
    const text = vi.spyOn(PDFDocument.prototype, 'text');
    expect(await ablegen(zweite.id)).toEqual({ ok: true });
    const zeilen = text.mock.calls.map(([zeile]) => String(zeile)).join('\n');
    expect(zeilen).toContain(NEUTRAL);
    expect(zeilen).not.toContain(FRUEHER);
    // Ein Formular mit überholtem Stand lädt nach und überschreibt nichts.
    for (const abgelehnt of [
      await binden(zweite.id, 0),
      await binden(zweite.id, 1, 'PERSGES'),
      await binden(zweite.id, 1, 'NATPERS'),
      await binden(zweite.id, 1, 'JURPERS', randomUUID()),
    ]) {
      expect(abgelehnt).toMatchObject({
        ok: false,
        errorCode: 'CONFLICT',
        error: expect.stringContaining('Es wurde nichts gespeichert'),
      });
    }
    // Ohne Angabe der gezeigten Mandantenart nimmt der Server nichts an.
    expect(await binden(zweite.id, 1, '')).toMatchObject({ ok: false });
    expect(await owner.gwgStructureBinding.count({ where: { clientId } })).toBe(1);
    expect(await binden(zweite.id, 1)).toEqual({ ok: true });

    // Ebenso lässt sich der Knoten entfernen.
    const dritte = angezeigt(await seiteOeffnen());
    expect(
      await speichern({
        ...dritte,
        nodes: dritte.nodes.filter((n) => n['key'] !== verknuepft),
        edges: [],
      }),
    ).toEqual({ ok: true });
    expect((await version(3)).nodes).toHaveLength(1);
  });

  // Zusatz zur Vollprüfung 2026-12-21: Der Editor baut sich mit der neuen Version neu auf.
  it('zählt auch Übernahmen, deren Struktur der angemeldeten Person verborgen ist', async () => {
    const { GwgStructurePanel } = await vi.importActual<
      typeof import('@/components/mandate-expansion/gwg-structure-panel')
    >('@/components/mandate-expansion/gwg-structure-panel');
    const { dbAbgewiesen } = await import('@taxtronik/db/testing/db-fehler');
    const clientId = await mandant('Max Beispiel Verbund GmbH');
    const pruefung = await owner.gwgCheck.create({ data: { tenantId, clientId } });
    const vertraulich = await owner.client.create({
      data: { tenantId, kind: 'JURPERS', name: 'Max Muster Vertraulich KG', vertraulich: true },
    });
    const mitarbeit = await owner.staffUser.create({
      data: {
        tenantId,
        email: `${randomUUID()}@example.test`,
        fullName: 'Erika Beispiel',
        passwordHash: 'unused',
        roles: { create: { role: 'EMPLOYEE' } },
      },
    });
    const speichern = async (expectedRevision: number, verknuepft: string[]) => {
      const daten = new FormData();
      const nodes = verknuepft.map((linkedClientId, i) => ({
        key: randomUUID(),
        kind: 'CLIENT',
        label: 'x',
        linkedClientId,
        x: i * 200,
        y: 0,
      }));
      daten.set(
        'structure',
        JSON.stringify({ clientId, expectedRevision, note: '', nodes, edges: [] }),
      );
      expect(await saveStructureAction(null, daten)).toEqual({ ok: true });
    };
    const bereich = async () => {
      cleanup();
      return render(
        await GwgStructurePanel({
          session: m.session as Parameters<typeof GwgStructurePanel>[0]['session'],
          clientId,
          bindAction: vi.fn(),
        }),
      ).container;
    };
    // Sendet das gezeigte Formular mit seinem Stand.
    const binden = async () => {
      const daten = new FormData((await bereich()).querySelector('form')!);
      daten.set('note', 'Arbeitsgrundlage laut Gesellschafterliste');
      daten.set('confirmed', 'on');
      return bindGwgStructureAction(null, daten);
    };
    const nummern = async () =>
      (
        await owner.gwgStructureBinding.findMany({
          where: { gwgCheckId: pruefung.id },
          orderBy: { revision: 'asc' },
        })
      ).map((zeile) => [zeile.revision, zeile.createdBy]);

    await speichern(0, [clientId, vertraulich.id]);
    expect(await binden()).toEqual({ ok: true });
    await speichern(1, [clientId]);
    const kanzleileitung = m.session;
    m.session = {
      user: { tenantId, staffId: mitarbeit.id, roles: ['EMPLOYEE'], permissions: [] },
    };
    try {
      const verborgen = await bereich();
      expect(verborgen.textContent).toContain('mit Ihren Zugriffsrechten nicht einsehbar');
      expect(verborgen.textContent).toContain('Keine zugängliche gebundene Strukturversion');
      expect(verborgen.textContent).not.toContain('Vertraulich KG');
      expect(await binden()).toEqual({ ok: true });
      expect(await nummern()).toEqual([
        [1, staffId],
        [2, mitarbeit.id],
      ]);
      const danach = await bereich();
      expect(danach.textContent).toContain('Übernahme 2 · Strukturversion 2');
      expect(danach.textContent).not.toContain('nicht einsehbar');
      // Derselbe Stand mit demselben Vermerk entsteht nicht doppelt.
      expect(await binden()).toMatchObject({
        ok: false,
        error: expect.stringContaining('bereits gebunden'),
      });
      // Auch der Datenbankwächter zählt die verborgene Übernahme.
      const struktur = await owner.mandateStructureVersion.findUniqueOrThrow({
        where: { tenantId_clientId_revision: { tenantId, clientId, revision: 2 } },
      });
      await dbAbgewiesen(
        db.withTenantContext({ tenantId, actorId: mitarbeit.id, actorType: 'STAFF' }, async (tx) =>
          tx.gwgStructureBinding.create({
            data: {
              tenantId,
              clientId,
              gwgCheckId: pruefung.id,
              structureVersionId: struktur.id,
              structureHash: struktur.contentHash,
              revision: 2,
              note: 'Arbeitsgrundlage laut Gesellschafterliste',
              createdBy: mitarbeit.id,
            },
          }),
        ),
        { sqlState: 'P0001', meldung: 'stale structure binding revision' },
      );
    } finally {
      m.session = kanzleileitung;
    }
  });
  it('zeigt die Speichermeldung der Struktur auch nach dem Neuladen der Seite', async () => {
    const clientId = await mandant('Max Beispiel Struktur GmbH');
    const strukturSeite = () => StructurePage({ searchParams: Promise.resolve({ clientId }) });
    const { rerender } = render(await strukturSeite());
    fireEvent.change(screen.getByLabelText('Erläuterung / Stand'), { target: { value: 'Stand' } });
    fireEvent.click(screen.getByRole('button', { name: 'Neue Version speichern' }));
    await screen.findByText('Gespeichert.');
    rerender(await strukturSeite());
    expect(screen.getByRole('heading', { name: 'Version 1' })).toBeTruthy();
    expect(screen.getByText('Gespeichert.')).toBeTruthy();

    // Ein anderer Mandant übernimmt die Meldung nicht.
    const anderer = await mandant('Max Beispiel Zweite GmbH');
    rerender(await StructurePage({ searchParams: Promise.resolve({ clientId: anderer }) }));
    expect(screen.queryByText('Gespeichert.')).toBeNull();
  });

  // Schlussprüfung 2026-12-22: Die Strukturseite zeigte hier RESERVED oder PENDING.
  it.each([
    { status: 'RESERVED', abbruch: 'vor dem Speichern der Datei' },
    { status: 'PENDING', abbruch: 'nach dem Speichern der Datei' },
  ])('nennt eine Ablage im Stand $status unvollständig (Abbruch $abbruch)', async ({ status }) => {
    const clientId = await mandant(`Max Beispiel Abbruch ${status} GmbH`);
    const struktur = new FormData();
    const nodes = [
      { key: randomUUID(), kind: 'CLIENT', label: 'x', linkedClientId: clientId, x: 10, y: 10 },
    ];
    struktur.set(
      'structure',
      JSON.stringify({ clientId, expectedRevision: 0, note: 'Stand', nodes, edges: [] }),
    );
    expect(await saveStructureAction(null, struktur)).toEqual({ ok: true });
    const version = await owner.mandateStructureVersion.findFirstOrThrow({ where: { clientId } });

    const ablegen = m.ablegen;
    m.ablegen = async (options) =>
      ablegen({
        ...options,
        recordPendingTx: async (tx, pending) => {
          if (status === 'RESERVED') throw new Error('Speicher nicht erreichbar');
          await options.recordPendingTx?.(tx, pending);
        },
        recordCompleteTx: undefined,
      });
    try {
      const daten = new FormData();
      daten.set('clientId', clientId);
      daten.set('versionId', version.id);
      const ergebnis = await archiveStructureAction(null, daten);
      if (status === 'RESERVED') expect(ergebnis).toMatchObject({ ok: false });
    } finally {
      m.ablegen = ablegen;
    }
    const ablage = await owner.mandateArtifact.findFirstOrThrow({
      where: { structureVersionId: version.id },
    });
    expect(ablage.status).toBe(status);

    render(await StructurePage({ searchParams: Promise.resolve({ clientId }) }));
    const zeile = screen.getByText(/^Version 1 · /, { selector: 'p' }).textContent;
    expect(zeile).toContain('Ablage noch unvollständig');
    expect(zeile).not.toMatch(/RESERVED|PENDING/);
  });

  // Schlussprüfung 2026-12-22: „Gespeichert.“ stand auch neben einer neuen, noch nicht
  // abgelegten Fassung.
  it('nimmt die Meldung einer Ablage zurück, sobald eine neue Fassung vorliegt', async () => {
    const clientId = await mandant('Max Beispiel Archiv GmbH');
    const knoten = randomUUID();
    const strukturSpeichern = async (expectedRevision: number, note: string) => {
      const daten = new FormData();
      const nodes = [
        { key: knoten, kind: 'CLIENT', label: 'x', linkedClientId: clientId, x: 10, y: 10 },
      ];
      daten.set(
        'structure',
        JSON.stringify({ clientId, expectedRevision, note, nodes, edges: [] }),
      );
      expect(await saveStructureAction(null, daten)).toEqual({ ok: true });
    };
    const vorbereiten = async (empfaenger: string) => {
      vermerke();
      const daten = new FormData(formular());
      daten.set('recipient', empfaenger);
      expect(await prepareOffboardingAction(null, daten)).toEqual({ ok: true });
    };
    render(await seite(clientId));
    await vorbereiten('Beispiel KG, Marktplatz 1');
    await strukturSpeichern(0, 'erste Fassung');
    cleanup();

    for (const { oeffnen, knopf, neueFassung } of [
      {
        oeffnen: () => StructurePage({ searchParams: Promise.resolve({ clientId }) }),
        knopf: 'PDF dieser Version ablegen / fortsetzen',
        neueFassung: () => strukturSpeichern(1, 'zweite Fassung'),
      },
      {
        oeffnen: () => seite(clientId),
        knopf: 'PDF-Protokoll und ZIP-Teile archivieren',
        neueFassung: () => vorbereiten('Beispiel KG, Marktplatz 2'),
      },
    ]) {
      const { rerender } = render(await oeffnen());
      fireEvent.click(screen.getByRole('button', { name: knopf }));
      await screen.findByText('Gespeichert.');
      rerender(await oeffnen());
      expect(screen.getByText('Gespeichert.')).toBeTruthy();
      await neueFassung();
      rerender(await oeffnen());
      expect(screen.queryByText('Gespeichert.')).toBeNull();
      cleanup();
    }
  }, 30_000);

  it('gibt eine Struktur mit fehlendem Zugriff auch nach der Anonymisierung nicht aus', async () => {
    const { loadStructureTx } = await import('@/server/mandate-expansion/service');
    const { anwendungAbgewiesen } = await import('@taxtronik/db/testing/db-fehler');
    const [clientId, vertraulich] = await Promise.all(
      [false, true].map(async (geschuetzt) => {
        const { id } = await owner.client.create({
          data: { tenantId, kind: 'JURPERS', name: 'Max Beispiel KG', vertraulich: geschuetzt },
        });
        return id;
      }),
    );
    const daten = new FormData();
    daten.set(
      'structure',
      JSON.stringify({
        clientId,
        expectedRevision: 0,
        note: '',
        nodes: [clientId, vertraulich].map((linkedClientId, i) => ({
          key: randomUUID(),
          kind: 'CLIENT',
          label: 'x',
          linkedClientId,
          x: i * 200,
          y: 0,
        })),
        edges: [],
      }),
    );
    expect(await saveStructureAction(null, daten)).toEqual({ ok: true });
    await owner.client.update({
      where: { id: vertraulich! },
      data: { name: 'Anonymisiert', anonymizedAt: new Date() },
    });
    const mitarbeit = await owner.staffUser.create({
      data: {
        tenantId,
        email: `${randomUUID()}@example.test`,
        fullName: 'Max Muster',
        passwordHash: 'unused',
        roles: { create: { role: 'EMPLOYEE' } },
      },
    });
    const session = {
      user: { tenantId, staffId: mitarbeit.id, roles: ['EMPLOYEE'], permissions: [] },
    } as unknown as Parameters<typeof loadStructureTx>[1];
    await anwendungAbgewiesen(
      db.withTenantContext({ tenantId, actorId: mitarbeit.id, actorType: 'STAFF' }, async (tx) =>
        loadStructureTx(tx, session, clientId!),
      ),
      /Kein Zugriff/,
    );
  });
});
