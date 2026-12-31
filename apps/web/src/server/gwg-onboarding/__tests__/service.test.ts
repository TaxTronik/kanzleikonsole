// Fachkatalog: GWG-SELF-ONBOARDING-001, ACCESS-TENANT-RLS-001
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fullIdentityViewport } from '@/lib/gwg/identity-viewport';
import { defaultConsentOptionsCatalog } from '@/server/privacy/consent';
import { consentDisplayRevision } from '@/server/privacy/consent-display';

const m = vi.hoisted(() => ({ context: vi.fn(), queryRaw: vi.fn(), warn: vi.fn() }));
vi.mock('@taxtronik/db/tenant-context', () => ({ withGwgInviteContext: m.context }));
vi.mock('@/server/logger', () => ({ log: { warn: m.warn } }));

import {
  GENERIC_TOKEN_ERROR,
  hashInviteToken,
  loadGuestPrivacyTx,
  loadInviteByRawToken,
} from '../service';

const TOKEN = 'gueltig-aussehender-token';
const id = (nummer: number) => `00000000-0000-4000-8000-${String(nummer).padStart(12, '0')}`;

const file = (nummer: number, values: Record<string, unknown> = {}) => ({
  documentId: id(nummer),
  fileName: `ausweis-${nummer}.pdf`,
  viewports: null,
  versionId: id(nummer + 100),
  ...values,
});
const owner = (values: Record<string, unknown> = {}) => ({
  id: id(1),
  fullName: 'Erika Muster',
  birthDate: '1980-01-01',
  birthPlace: null,
  nationality: 'DE',
  residence: 'Musterweg 1, Hinterhaus, 10115 Berlin, DE',
  ownershipPct: '60.00',
  shareNote: null,
  isPep: false,
  identity: {},
  ...values,
});
const form = (values: Record<string, unknown> = {}) => ({
  checkId: id(50),
  noRegisterEntry: true,
  owners: [owner()],
  representatives: [],
  extraDocuments: [],
  ...values,
});
const opened = (values: Record<string, unknown> = {}) => ({
  inviteId: id(90),
  inviteName: 'Erika Muster',
  client: { id: id(91), name: 'Muster GmbH', kind: 'JURPERS', countryIso: 'DE' },
  uploadIds: [id(5)],
  form: null,
  ...values,
});

beforeEach(() => {
  vi.resetAllMocks();
  m.context.mockImplementation(async (_: string, work: (tx: unknown) => unknown) =>
    work({ $queryRaw: m.queryRaw }),
  );
});

const load = async (answer: unknown) => {
  m.queryRaw.mockResolvedValueOnce([{ opened: answer }]);
  return loadInviteByRawToken(TOKEN);
};
const loadDraft = async (values: Record<string, unknown>) => {
  const result = await load(opened({ form: form(values) }));
  if (!result.ok || !result.invite.draft) throw new Error('Entwurf erwartet');
  return result.invite.draft;
};

describe('GwG-Onboarding-Tokenstatus', () => {
  it('nennt der Datenbank nur den Hash des Tokens', async () => {
    await expect(load(opened())).resolves.toEqual({
      ok: true,
      invite: expect.objectContaining({ inviteId: id(90), draft: null }),
    });
    expect(m.context).toHaveBeenCalledExactlyOnceWith(hashInviteToken(TOKEN), expect.anything());
    const [sql, ...values] = m.queryRaw.mock.calls[0]!;
    expect((sql as string[]).join('?').trim()).toBe('SELECT app.gwg_guest_open() AS opened');
    expect(values).toEqual([]);
  });

  it('meldet jeden nicht nutzbaren Token gleich', async () => {
    await expect(load(null)).resolves.toEqual({ ok: false, error: GENERIC_TOKEN_ERROR });
    expect(m.warn).not.toHaveBeenCalled();
    m.context.mockClear();
    for (const short of ['', 'kurz']) {
      await expect(loadInviteByRawToken(short)).resolves.toEqual({
        ok: false,
        error: GENERIC_TOKEN_ERROR,
      });
    }
    expect(m.context).not.toHaveBeenCalled();
  });

  it.each(['MULTIPLE_SETS', 'TOO_MANY_FILES'])(
    'öffnet bei uneindeutigen Ausweisen nicht und nennt den Grund nur im Serverlog (%s)',
    async (problem) => {
      await expect(load({ inviteId: id(90), problem })).resolves.toEqual({
        ok: false,
        error: GENERIC_TOKEN_ERROR,
      });
      expect(m.warn).toHaveBeenCalledExactlyOnceWith(
        {
          component: 'gwg-onboarding',
          inviteId: id(90),
          err: `GWG_BOUND_DRAFT_IDENTITY_${problem}`,
        },
        expect.any(String),
      );
    },
  );
});

describe('Vorbelegung aus dem gebundenen Entwurf', () => {
  it('behält Kennungen, Zuordnungen und Angaben im Wortlaut', async () => {
    const draft = await loadDraft({
      owners: [
        owner({ identity: { type: 'REISEPASS', number: 'C01', front: file(2), back: file(3) } }),
        owner({ id: id(4), ownershipPct: null, shareNote: '2 von 5', residence: null }),
      ],
      representatives: [
        { id: id(6), fullName: 'Erika Muster', linkedOwnerId: id(1), identity: null },
        { id: id(7), fullName: 'Max Muster', linkedOwnerId: null, identity: { front: file(8) } },
      ],
    });
    expect(draft.owners).toMatchObject([
      {
        id: id(1),
        street: 'Musterweg 1, Hinterhaus',
        postalCode: '10115',
        city: 'Berlin',
        countryIso: 'DE',
        birthPlace: '',
        sharePercent: '60',
        idType: 'REISEPASS',
        idNumber: 'C01',
        idIssueDate: '',
      },
      { id: id(4), sharePercent: '2 von 5', idType: 'PERSONALAUSWEIS', idFront: null },
    ]);
    // Ohne gespeicherten Ausschnitt gilt die ganze Seite der gezeigten Fassung.
    expect(draft.owners[0]!.idFront).toEqual({
      documentId: id(2),
      fileName: 'ausweis-2.pdf',
      versionId: id(102),
      viewport: fullIdentityViewport(id(102), 'front'),
    });
    expect(draft.owners[0]!.idBack!.viewport).toEqual(fullIdentityViewport(id(103), 'back'));
    expect(draft.representatives).toMatchObject([
      { id: id(6), linkedOwnerId: id(1), idFront: null, idNumber: '' },
      { id: id(7), linkedOwnerId: null, idFront: { documentId: id(8) }, idBack: null },
    ]);
  });

  it('zeigt beide gespeicherten Seiten eines PDF, aber nie zu einer anderen Fassung', async () => {
    const back = { ...fullIdentityViewport(id(102), 'back'), page: 2, rotation: 90 };
    const pdf = file(2, { viewports: [fullIdentityViewport(id(102), 'front'), back] });
    const both = await loadDraft({ owners: [owner({ identity: { front: pdf, back: pdf } })] });
    expect(both.owners[0]!.idBack).toMatchObject({ documentId: id(2), viewport: back });

    // Eine neuere Quelle übernimmt keinen älteren Ausschnitt.
    const newer = { ...pdf, versionId: id(199) };
    // Ohne geprüfte Fassung oder mit unlesbarem Ausschnitt bleibt das Feld leer.
    for (const source of [
      newer,
      { ...pdf, versionId: null },
      { ...pdf, viewports: [{ x: 1 }] },
      { ...pdf, viewports: 'x' },
    ]) {
      const draft = await loadDraft({
        owners: [owner({ identity: { front: source, back: source } })],
      });
      expect(draft.owners[0]).toMatchObject({ idFront: null, idBack: null });
    }
  });
});

describe('Datenschutzhinweis und Einwilligungen', () => {
  const tx = { $queryRaw: m.queryRaw } as unknown as Parameters<typeof loadGuestPrivacyTx>[0];

  it('bietet bei unvollständigem Hinweis keine Einwilligung an', async () => {
    m.queryRaw.mockResolvedValueOnce([
      {
        source: {
          tenantName: 'Musterkanzlei',
          settings: {},
          recipients: [],
          optionProviders: [],
          revision: 'stand',
        },
      },
    ]);
    await expect(loadGuestPrivacyTx(tx)).resolves.toMatchObject({
      notice: { complete: false },
      options: [],
      visibleOptions: [],
      sourceRevision: 'stand',
    });
  });

  it('bindet die Anzeige an den Hinweis und nur an sichtbare Optionen', async () => {
    const catalog = defaultConsentOptionsCatalog();
    const load = async (hidden: number) => {
      const options = catalog.options.map((option, index) =>
        index === hidden ? { ...option, active: false } : option,
      );
      m.queryRaw.mockResolvedValueOnce([
        {
          source: {
            tenantName: 'Musterkanzlei',
            settings: {
              'privacy.notice': {
                responsibleBody: 'Musterkanzlei',
                supervisoryAuthority: 'Beispielbehörde',
                privacyContact: 'datenschutz@example.test',
              },
              'privacy.consent_options': { ...catalog, options },
            },
            recipients: [{ name: 'Beispiel Rechenzentrum', category: 'Hosting' }],
            optionProviders: [],
            revision: 'stand',
          },
        },
      ]);
      return (await loadGuestPrivacyTx(tx))!;
    };
    const first = await load(0);
    expect(first.notice).toMatchObject({
      complete: true,
      body: expect.stringContaining('Beispiel Rechenzentrum'),
    });
    expect(first.options).toHaveLength(catalog.options.length);
    expect(first.visibleOptions.map((option) => option.id)).toEqual(
      first.options.slice(1).map((option) => option.id),
    );
    expect(first.displayRevision).toBe(consentDisplayRevision(first.notice, first.visibleOptions));
    expect((await load(1)).displayRevision).not.toBe(first.displayRevision);
  });

  it('liefert ohne offene Einladung nichts', async () => {
    m.queryRaw.mockResolvedValueOnce([{ source: null }]);
    await expect(loadGuestPrivacyTx(tx)).resolves.toBeNull();
  });
});
