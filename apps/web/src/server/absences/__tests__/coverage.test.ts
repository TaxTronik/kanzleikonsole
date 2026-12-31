// Fachkatalog: ACCESS-CLIENT-MODE-001
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ accessibleClientsWhereFor: vi.fn() }));

vi.mock('@/server/auth/rbac', () => ({
  accessibleClientsWhereFor: mocks.accessibleClientsWhereFor,
}));
vi.mock('@/lib/fmt', () => ({
  berlinTodayUtcMidnight: () => new Date('2026-07-16T00:00:00.000Z'),
}));

import { loadAbsenceCoverage } from '../coverage';

const SESSION = { user: { tenantId: 'kanzlei', staffId: 'ich', roles: ['EMPLOYEE'] } };

// OPEN-Regel eines Nicht-Admins (Form wie accessibleClientsWhereFor).
const clientAccess = {
  OR: [{ vertraulich: false }, { responsibilities: { some: { staffId: 'ich' } } }],
};

function createTx() {
  return {
    // app.team_absences: Urlaub zuerst, ohne Art und Grund.
    $queryRaw: vi.fn().mockResolvedValue([
      {
        staffId: 'kollegin',
        fullName: 'Abwesende Kollegin',
        startDate: new Date('2026-07-13'),
        endDate: new Date('2026-07-20'),
        vacation: true,
      },
      {
        staffId: 'ich',
        fullName: 'Ich Selbst',
        startDate: new Date('2026-07-13'),
        endDate: new Date('2026-07-20'),
        vacation: true,
      },
      {
        staffId: 'kollegin',
        fullName: 'Abwesende Kollegin',
        startDate: new Date('2026-07-16'),
        endDate: null,
        vacation: false,
      },
    ]),
    clientResponsibility: {
      findMany: vi.fn().mockResolvedValue([
        { staffId: 'kollegin', clientId: 'offen' },
        { staffId: 'kollegin', clientId: 'vertraulich' },
      ]),
    },
    // Die Datenbank wertet den Mandantenfilter aus; das Double liefert, was
    // nach dem Filter übrig bleibt.
    request: {
      findMany: vi.fn().mockResolvedValue([
        {
          id: 'anforderung',
          title: 'Belege Juni',
          clientId: 'offen',
          dueAt: null,
          client: { name: 'Offen GmbH' },
        },
      ]),
    },
  };
}

describe('loadAbsenceCoverage — Mandanten-Zugriff', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.accessibleClientsWhereFor.mockResolvedValue(clientAccess);
  });

  it('lädt Anforderungen abwesender Zuständiger nur für zugängliche Mandanten', async () => {
    const tx = createTx();

    const coverage = await loadAbsenceCoverage(tx as never, SESSION as never);

    expect(mocks.accessibleClientsWhereFor).toHaveBeenCalledWith(tx, SESSION);
    expect(tx.request.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          clientId: { in: ['offen', 'vertraulich'] },
          status: { in: ['OPEN', 'IN_PROGRESS', 'RESPONDED'] },
          client: clientAccess,
        },
      }),
    );
    // Die eigene Abwesenheit (Session) erscheint nicht in der Vertretungssicht.
    expect(coverage.map((c) => c.staffId)).toEqual(['kollegin']);
    // Urlaub hat Vorrang vor einer gleichzeitigen Meldung.
    expect(coverage[0]).toMatchObject({ kind: 'vacation', until: new Date('2026-07-20') });
    expect(coverage[0]!.requests.map((r) => r.clientName)).toEqual(['Offen GmbH']);
  });

  it('schränkt Admin/Partner nicht ein (Regel `{}`)', async () => {
    mocks.accessibleClientsWhereFor.mockResolvedValue({});
    const tx = createTx();

    await loadAbsenceCoverage(tx as never, SESSION as never);

    expect(tx.request.findMany.mock.calls[0]![0].where).toEqual({
      clientId: { in: ['offen', 'vertraulich'] },
      status: { in: ['OPEN', 'IN_PROGRESS', 'RESPONDED'] },
    });
  });
});
