// Fachkatalog: FIBU-PORTAL-001, MAIL-OUTBOX-001, ACCESS-NOTIFICATION-RECIPIENT-001
// F6 (ADR 0016): Hinweis per E-Mail an die Betreuung, wenn die Mandantin im
// taxone-Bereich des Portals eine Rückfrage stellt. Empfänger: Zuständige des
// Mandanten (alle Rollen), nur aktive Personen der Kanzlei (keine
// Prüferkonten) mit aktuellem Zugriff und dem Recht „Mandantenpost“; hat es keine
// davon, dazu ADMIN/PARTNER mit Zugriff. Je Empfänger ein Auftrag der Mail-Outbox (Anlass taxone-rueckfrage) ohne
// Fragetext und Mandantennamen.
import { beforeEach, describe, expect, it, vi } from 'vitest';

const m = vi.hoisted(() => ({
  zugriff: vi.fn(),
  log: { warn: vi.fn(), info: vi.fn(), error: vi.fn() },
  env: { NEXTAUTH_URL: 'https://kanzlei.example.test/' as string | undefined },
}));

vi.mock('../../logger', () => ({ log: m.log }));
vi.mock('../../env', () => ({ env: m.env }));
vi.mock('../../prisma-owner', () => ({ prismaOwner: {} }));
vi.mock('../../tenant-context', () => ({ withWorkerTenantContext: vi.fn() }));
vi.mock('@taxtronik/db/staff-client-access', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@taxtronik/db/staff-client-access')>()),
  filterStaffAccessClientTx: (...args: unknown[]) => m.zugriff(...args),
}));

import type { TxClient } from '@taxtronik/db';
import {
  betreuungBenachrichtigenTx,
  TAXONE_RUECKFRAGE_ERSATZTEXT,
  TAXONE_RUECKFRAGE_VORLAGE,
} from '../taxone-rueckfrage';

const TENANT = '11111111-1111-4111-8111-111111111111';
const MANDANT = '33333333-3333-4333-8333-333333333333';
const THREAD = '44444444-4444-4444-8444-444444444444';
const BERUFSTRAEGERIN = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const BEARBEITER = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const VERTRETUNG = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const PRUEFER = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
const ADMIN = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';
const PARTNER = 'ffffffff-ffff-4fff-8fff-ffffffffffff';
const MITARBEITER = '99999999-9999-4999-8999-999999999999';

const LINK = `https://kanzlei.example.test/staff/clients/${MANDANT}/taxone/fragen`;

interface Person {
  id: string;
  tenantId: string;
  active: boolean;
  accountKind: 'STAFF' | 'FIBU_AUDITOR';
  email: string;
  fullName: string;
  roles: string[];
  permissions: string[];
}

function person(id: string, fullName: string, overrides: Partial<Person> = {}): Person {
  const lokal = fullName.toLowerCase().replace(/\s+/g, '.');
  return {
    id,
    tenantId: TENANT,
    active: true,
    accountKind: 'STAFF',
    email: `${lokal}@kanzlei.example.test`,
    fullName,
    roles: ['EMPLOYEE'],
    permissions: ['PORTAL_INBOX_MANAGE'],
    ...overrides,
  };
}

interface StaffWhere {
  id?: { in: string[] };
  tenantId?: string;
  active?: boolean;
  accountKind?: string;
  roles?: { some: { role: { in: string[] } } };
  permissions?: { some: { permission: string } };
  OR?: StaffWhere[];
}

function passt(p: Person, where: StaffWhere): boolean {
  if (where.id && !where.id.in.includes(p.id)) return false;
  if (where.tenantId !== undefined && p.tenantId !== where.tenantId) return false;
  if (where.active !== undefined && p.active !== where.active) return false;
  if (where.accountKind !== undefined && p.accountKind !== where.accountKind) return false;
  if (where.roles && !p.roles.some((role) => where.roles!.some.role.in.includes(role))) {
    return false;
  }
  if (where.permissions && !p.permissions.includes(where.permissions.some.permission)) return false;
  return !where.OR || where.OR.some((alternative) => passt(p, alternative));
}

/**
 * Tenant-Transaktion mit genau den Tabellen, die die Benachrichtigung lesen
 * darf; jeder andere Zugriff (Mandant, Nachrichten) schlägt fehl. Personal und
 * Zuständigkeiten werden nach dem `where` gefiltert, Zugriff entscheidet m.zugriff.
 */
function transaktion(personen: Person[], zustaendig: Array<{ staffId: string; role: string }>) {
  const create = vi.fn(async (args: { data: Record<string, unknown> }) => args.data);
  const responsibilityFindMany = vi.fn(
    async (args: { where: { tenantId: string; clientId: string; staff: StaffWhere } }) =>
      zustaendig
        .filter(({ staffId }) => {
          const p = personen.find((kandidat) => kandidat.id === staffId);
          return p !== undefined && passt(p, args.where.staff);
        })
        .map(({ staffId }) => ({ staffId })),
  );
  const staffFindMany = vi.fn(async (args: { where: StaffWhere; orderBy?: unknown }) =>
    personen
      .filter((p) => passt(p, args.where))
      .map((p) => ({ id: p.id, email: p.email, fullName: p.fullName })),
  );
  const tx = {
    mailOutbox: { create },
    clientResponsibility: { findMany: responsibilityFindMany },
    staffUser: { findMany: staffFindMany },
  };
  return { tx: tx as unknown as TxClient, create, responsibilityFindMany, staffFindMany };
}

const ANGABEN = {
  tenantId: TENANT,
  clientId: MANDANT,
  threadId: THREAD,
  staffHref: `/staff/clients/${MANDANT}/taxone/fragen`,
};

function auftraege(create: ReturnType<typeof vi.fn>) {
  return create.mock.calls.map(([args]) => (args as { data: Record<string, unknown> }).data);
}

beforeEach(() => {
  vi.clearAllMocks();
  m.env.NEXTAUTH_URL = 'https://kanzlei.example.test/';
  // Standard: alle Übergebenen haben Zugriff.
  m.zugriff.mockImplementation(async (_tx: unknown, _t: string, ids: string[]) => new Set(ids));
});

describe('betreuungBenachrichtigenTx', () => {
  it('legt je zuständiger Person mit Zugriff genau einen Auftrag an', async () => {
    const h = transaktion(
      [
        person(BERUFSTRAEGERIN, 'Anna Muster'),
        person(BEARBEITER, 'Max Mustermann'),
        person(VERTRETUNG, 'Erika Musterfrau'),
      ],
      [
        { staffId: BERUFSTRAEGERIN, role: 'BERUFSTRAEGER' },
        { staffId: BEARBEITER, role: 'HAUPTBEARBEITER' },
        // Mehrere Rollen derselben Person: ein Auftrag.
        { staffId: BERUFSTRAEGERIN, role: 'FACHLICH' },
        { staffId: VERTRETUNG, role: 'VERTRETER' },
      ],
    );
    // Die Vertretung darf den (vertraulichen) Mandanten nicht sehen.
    m.zugriff.mockResolvedValue(new Set([BERUFSTRAEGERIN, BEARBEITER]));

    await expect(betreuungBenachrichtigenTx(h.tx, ANGABEN)).resolves.toBe(2);

    // Alle Rollen, nur aktive Personen der Kanzlei (NUR_PERSONAL).
    expect(h.responsibilityFindMany).toHaveBeenCalledWith({
      where: {
        tenantId: TENANT,
        clientId: MANDANT,
        staff: { active: true, accountKind: 'STAFF' },
      },
      orderBy: [{ role: 'asc' }, { staffId: 'asc' }],
      select: { staffId: true },
    });
    // Zugriffsregel ACCESS-NOTIFICATION-RECIPIENT-001 auf die eindeutigen Zuständigen.
    expect(m.zugriff).toHaveBeenCalledWith(
      h.tx,
      TENANT,
      [BERUFSTRAEGERIN, BEARBEITER, VERTRETUNG],
      MANDANT,
    );
    // Kein Rückfall auf die Leitung: gefragt sind nur Personen der Betreuung.
    for (const [args] of h.staffFindMany.mock.calls) expect(args.where.id).toBeDefined();

    const daten = auftraege(h.create);
    expect(daten.map((d) => (d['payload'] as { to: string }).to)).toEqual([
      'anna.muster@kanzlei.example.test',
      'max.mustermann@kanzlei.example.test',
    ]);
    expect(daten[0]).toMatchObject({
      tenantId: TENANT,
      clientId: MANDANT,
      kind: 'DIRECT',
      purpose: 'taxone-rueckfrage',
      resourceType: 'portal_inbox_thread',
      resourceId: THREAD,
      staffHref: `/staff/clients/${MANDANT}/taxone/fragen`,
      secretVarsEnc: null,
    });
    expect(daten[0]!['payload']).toEqual({
      v: 1,
      slug: TAXONE_RUECKFRAGE_VORLAGE,
      to: 'anna.muster@kanzlei.example.test',
      vars: { staff: { fullName: 'Anna Muster' }, link: LINK },
      fallback: { ...TAXONE_RUECKFRAGE_ERSATZTEXT },
      subjectSuffix: '',
      relevance: { staffId: BERUFSTRAEGERIN },
    });
    expect((daten[1]!['payload'] as { relevance: unknown }).relevance).toEqual({
      staffId: BEARBEITER,
    });
  });

  it('schreibt nie an Prüferkonten oder inaktive Zuständige', async () => {
    const h = transaktion(
      [
        person(BERUFSTRAEGERIN, 'Anna Muster'),
        person(PRUEFER, 'Paul Beispiel', { accountKind: 'FIBU_AUDITOR' }),
        person(BEARBEITER, 'Max Mustermann', { active: false }),
      ],
      [
        { staffId: BERUFSTRAEGERIN, role: 'HAUPTBEARBEITER' },
        { staffId: PRUEFER, role: 'FACHLICH' },
        { staffId: BEARBEITER, role: 'BERUFSTRAEGER' },
      ],
    );

    await expect(betreuungBenachrichtigenTx(h.tx, ANGABEN)).resolves.toBe(1);

    expect(m.zugriff).toHaveBeenCalledWith(h.tx, TENANT, [BERUFSTRAEGERIN], MANDANT);
    const empfaenger = auftraege(h.create).map(
      (d) => (d['payload'] as { relevance: { staffId: string } }).relevance.staffId,
    );
    expect(empfaenger).toEqual([BERUFSTRAEGERIN]);
    // Auch die Adressabfrage schließt Prüferkonten und Inaktive aus.
    expect(h.staffFindMany).toHaveBeenCalledWith({
      where: {
        id: { in: [BERUFSTRAEGERIN] },
        tenantId: TENANT,
        active: true,
        accountKind: 'STAFF',
      },
      select: { id: true, email: true, fullName: true },
    });
  });

  it('fällt ohne Betreuung mit Zugriff auf ADMIN/PARTNER mit Zugriff zurück', async () => {
    const h = transaktion(
      [
        person(VERTRETUNG, 'Erika Musterfrau'),
        person(ADMIN, 'Anna Muster', { roles: ['ADMIN'] }),
        person(PARTNER, 'Max Mustermann', { roles: ['PARTNER'] }),
        person(MITARBEITER, 'Paul Beispiel'),
        person(PRUEFER, 'Lena Muster', { accountKind: 'FIBU_AUDITOR', roles: ['ADMIN'] }),
      ],
      [{ staffId: VERTRETUNG, role: 'VERTRETER' }],
    );
    // Die Vertretung hat keinen Zugriff; der Partner (fiktiv) ebenfalls nicht.
    m.zugriff.mockImplementation(
      async (_tx: unknown, _t: string, ids: string[]) =>
        new Set(ids.filter((id) => id !== VERTRETUNG && id !== PARTNER)),
    );

    await expect(betreuungBenachrichtigenTx(h.tx, ANGABEN)).resolves.toBe(1);

    expect(h.staffFindMany).toHaveBeenCalledWith({
      where: {
        tenantId: TENANT,
        active: true,
        accountKind: 'STAFF',
        roles: { some: { role: { in: ['ADMIN', 'PARTNER'] } } },
      },
      select: { id: true },
      orderBy: { id: 'asc' },
    });
    expect(m.zugriff).toHaveBeenLastCalledWith(h.tx, TENANT, [VERTRETUNG, ADMIN, PARTNER], MANDANT);
    const daten = auftraege(h.create);
    expect(daten).toHaveLength(1);
    expect(daten[0]!['payload']).toMatchObject({
      to: 'anna.muster@kanzlei.example.test',
      vars: { staff: { fullName: 'Anna Muster' } },
      relevance: { staffId: ADMIN },
    });
  });

  // Wer das Recht nicht hat, sieht die Frage nicht und kann nicht antworten.
  describe('O3: Recht „Mandantenpost“', () => {
    const an = (h: ReturnType<typeof transaktion>) =>
      auftraege(h.create).map(
        (d) => (d['payload'] as { relevance: { staffId: string } }).relevance.staffId,
      );
    const zustaendig = [
      { staffId: BERUFSTRAEGERIN, role: 'BERUFSTRAEGER' },
      { staffId: BEARBEITER, role: 'HAUPTBEARBEITER' },
    ];
    const leitung = person(PARTNER, 'Paul Beispiel', { roles: ['PARTNER'], permissions: [] });

    it('hat es eine zuständige Person, bekommt nur sie den Hinweis', async () => {
      const h = transaktion(
        [
          person(BERUFSTRAEGERIN, 'Anna Muster', { permissions: [] }),
          person(BEARBEITER, 'Max Mustermann'),
          leitung,
        ],
        zustaendig,
      );
      await betreuungBenachrichtigenTx(h.tx, ANGABEN);
      expect(an(h)).toEqual([BEARBEITER]);
    });

    it('hat es keine, erfährt es auch die Leitung', async () => {
      const h = transaktion(
        [
          person(BERUFSTRAEGERIN, 'Anna Muster', { permissions: [] }),
          person(BEARBEITER, 'Max Mustermann', { permissions: ['INVOICE_MANAGE'] }),
          leitung,
        ],
        zustaendig,
      );
      await betreuungBenachrichtigenTx(h.tx, ANGABEN);
      expect(an(h)).toEqual([BERUFSTRAEGERIN, BEARBEITER, PARTNER]);
    });

    it('hat die berechtigte Person keine Adresse, erfährt es auch die Leitung', async () => {
      const h = transaktion(
        [
          person(BERUFSTRAEGERIN, 'Anna Muster', { permissions: [] }),
          person(BEARBEITER, 'Max Mustermann', { email: '' }),
          leitung,
        ],
        zustaendig,
      );
      await betreuungBenachrichtigenTx(h.tx, ANGABEN);
      expect(an(h)).toEqual([BERUFSTRAEGERIN, PARTNER]);
    });
  });

  it('fällt auch zurück, wenn die Betreuung keine zustellbare Adresse hat, und dedupliziert Adressen', async () => {
    const h = transaktion(
      [
        person(BERUFSTRAEGERIN, 'Anna Muster', { email: '  ' }),
        person(BEARBEITER, 'Max Mustermann', { email: 'kein-mail' }),
        person(ADMIN, 'Erika Musterfrau', {
          roles: ['ADMIN'],
          email: 'leitung@kanzlei.example.test',
        }),
        person(PARTNER, 'Paul Beispiel', {
          roles: ['PARTNER'],
          email: 'LEITUNG@kanzlei.example.test',
        }),
      ],
      [
        { staffId: BERUFSTRAEGERIN, role: 'BERUFSTRAEGER' },
        { staffId: BEARBEITER, role: 'HAUPTBEARBEITER' },
      ],
    );

    await expect(betreuungBenachrichtigenTx(h.tx, ANGABEN)).resolves.toBe(1);

    const daten = auftraege(h.create);
    expect(daten.map((d) => (d['payload'] as { to: string }).to)).toEqual([
      'leitung@kanzlei.example.test',
    ]);
  });

  it('legt ohne erreichbaren Empfänger nichts an und warnt nur mit Zahlen und IDs', async () => {
    const h = transaktion(
      [
        person(BERUFSTRAEGERIN, 'Anna Muster'),
        person(ADMIN, 'Max Mustermann', { roles: ['ADMIN'] }),
      ],
      [{ staffId: BERUFSTRAEGERIN, role: 'BERUFSTRAEGER' }],
    );
    m.zugriff.mockResolvedValue(new Set());

    await expect(betreuungBenachrichtigenTx(h.tx, ANGABEN)).resolves.toBe(0);

    expect(h.create).not.toHaveBeenCalled();
    expect(m.log.warn).toHaveBeenCalledOnce();
    const [felder, text] = m.log.warn.mock.calls[0]!;
    expect(felder).toEqual({
      tenantId: TENANT,
      clientId: MANDANT,
      threadId: THREAD,
      zustaendige: 1,
    });
    const protokoll = JSON.stringify([felder, text]);
    expect(protokoll).not.toMatch(/Muster|@/);
  });

  it('nennt in der Mail weder Fragetext noch Mandantennamen, nur Anrede und Link', async () => {
    const h = transaktion(
      [person(BERUFSTRAEGERIN, 'Anna Muster')],
      [{ staffId: BERUFSTRAEGERIN, role: 'BERUFSTRAEGER' }],
    );

    await betreuungBenachrichtigenTx(h.tx, ANGABEN);

    // Die Transaktion kennt weder Mandant noch Postfachnachrichten: Ein Zugriff
    // darauf wäre oben schon gescheitert. Ersatztext mit genau zwei Platzhaltern.
    const platzhalter = [
      ...`${TAXONE_RUECKFRAGE_ERSATZTEXT.subject}\n${TAXONE_RUECKFRAGE_ERSATZTEXT.bodyMd}`.matchAll(
        /\{\{\s*([^}]+?)\s*\}\}/g,
      ),
    ].map((treffer) => treffer[1]);
    expect(platzhalter).toEqual(['staff.fullName', 'link']);
    const payload = auftraege(h.create)[0]!['payload'] as {
      vars: Record<string, unknown>;
      subjectSuffix: string;
    };
    expect(Object.keys(payload.vars).sort()).toEqual(['link', 'staff']);
    // Leerer Zusatz: Der Versand hängt keinen Mandantennamen an den Betreff.
    expect(payload.subjectSuffix).toBe('');
    expect(TAXONE_RUECKFRAGE_ERSATZTEXT.subject).toBe('Neue Rückfrage im Mandantenportal');
  });

  it('scheitert ohne Adresse der Kanzlei, statt einen Link ins Leere zu versenden', async () => {
    m.env.NEXTAUTH_URL = undefined;
    const h = transaktion(
      [person(BERUFSTRAEGERIN, 'Anna Muster')],
      [{ staffId: BERUFSTRAEGERIN, role: 'BERUFSTRAEGER' }],
    );
    await expect(betreuungBenachrichtigenTx(h.tx, ANGABEN)).rejects.toThrow('NEXTAUTH_URL fehlt');
    expect(h.create).not.toHaveBeenCalled();
  });

  it('lehnt eine Thread-ID ab, die keine UUID ist, statt einen Auftrag anzulegen', async () => {
    const h = transaktion(
      [person(BERUFSTRAEGERIN, 'Anna Muster')],
      [{ staffId: BERUFSTRAEGERIN, role: 'BERUFSTRAEGER' }],
    );

    await expect(
      betreuungBenachrichtigenTx(h.tx, { ...ANGABEN, threadId: 'kein-thread' }),
    ).rejects.toThrow('Mail-Outbox: Vorgangs-ID ist keine UUID.');
    expect(h.create).not.toHaveBeenCalled();
  });
});
