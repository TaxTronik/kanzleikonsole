// =============================================================================
// Fachkatalog: GWG-ACTIVATION-GATE-001
//
// GwG-Schranke (DB-Invariante) — Pflicht in CI
//
// Kern-Compliance-Invariante (§ 8 GwG): Ein Mandant darf NUR aktiv geschaltet
// werden (client.allow_active = TRUE), wenn ein VERIFIED und nicht-abgelaufener
// gwg_check existiert. Durchgesetzt vom DB-Trigger
// `client_allow_active_requires_gwg` (BEFORE UPDATE OF allow_active, iter4_gwg)
// — unabhängig vom App-Guard, fail-closed auch bei Migrations-Drift oder
// versehentlichem Owner-Zugriff.
//
// Der Trigger ist KEIN RLS-Mechanismus und greift für jede Rolle (auch den
// BYPASSRLS-Owner). Daher reicht der Owner-Client fürs Setup + die Assertions.
//
// Voraussetzung: Postgres läuft, DATABASE_URL gesetzt (Owner-URL).
// =============================================================================

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { Prisma, PrismaClient } from '../prisma-client';
import { createPostgresAdapter, optionalDatabaseUrl } from '../prisma-adapter';
import { dbAbgewiesen } from '../testing/db-fehler';

const hasDatabase = Boolean(process.env['DATABASE_URL']);

if (process.env['CI'] === 'true' && !hasDatabase) {
  throw new Error('GwG-Schranken-Test braucht DATABASE_URL in CI (Owner-URL fürs Setup).');
}

const describeWithDatabase = hasDatabase ? describe : describe.skip;

const owner = new PrismaClient({
  adapter: createPostgresAdapter(optionalDatabaseUrl(process.env['DATABASE_URL'])),
});

let tenantId: string;
let staffId: string;

const HOUR = 60 * 60 * 1000;

beforeAll(async () => {
  const tenant = await owner.tenant.create({
    data: { slug: `test-gwg-${Date.now()}`, name: 'GwG-Schranke Test' },
  });
  tenantId = tenant.id;

  const staff = await owner.staffUser.create({
    data: {
      tenantId,
      email: `test-gwg-${Date.now()}@example.com`,
      fullName: 'GwG Test Staff',
      passwordHash: 'x',
      active: true,
    },
  });
  staffId = staff.id;
});

afterAll(async () => {
  await owner.tenant.deleteMany({ where: { id: tenantId } });
  await owner.$disconnect();
});

/** Frischer Mandant, allow_active=false (Default). */
async function makeClient(name: string): Promise<string> {
  const c = await owner.client.create({
    data: { tenantId, kind: 'JURPERS', name, allowActive: false },
  });
  return c.id;
}

async function makeGwgCheck(
  clientId: string,
  status: 'DRAFT' | 'IN_REVIEW' | 'VERIFIED' | 'REJECTED' | 'EXPIRED',
  validUntil: Date | null,
): Promise<string> {
  const check = await owner.gwgCheck.create({
    data: {
      tenantId,
      clientId,
      status: status === 'VERIFIED' ? 'DRAFT' : status,
      validUntil,
      legalForm: 'GmbH',
      registerNumber: 'HRB 12345',
      registerAuthority: 'Amtsgericht Berlin-Charlottenburg',
      representativeNames: ['Erika Muster'],
      ownershipStructureNotes: 'Erika Muster hält sämtliche Geschäftsanteile.',
    },
  });
  if (status === 'VERIFIED') {
    await attachConfirmedRepresentativeIdentity(check.id, clientId, 'Erika Muster');
    await owner.gwgCheck.update({
      where: { id: check.id },
      data: { status: 'VERIFIED', verifiedAt: new Date() },
    });
  }
  return check.id;
}

async function attachConfirmedRepresentativeIdentity(
  checkId: string,
  clientId: string,
  fullName: string,
): Promise<void> {
  const representative = await owner.gwgRepresentative.create({
    data: { gwgCheckId: checkId, fullName, position: 0 },
  });
  const document = await owner.$transaction(async (tx) => {
    await tx.$queryRaw(Prisma.sql`SELECT set_config('app.current_tenant_id', ${tenantId}, true)`);
    await tx.$queryRaw(Prisma.sql`SELECT set_config('app.current_actor_type', 'STAFF', true)`);
    await tx.$queryRaw(Prisma.sql`SELECT set_config('app.current_actor_id', ${staffId}, true)`);
    const document = await tx.document.create({
      data: {
        tenantId,
        clientId,
        title: `Identity-${checkId}`,
        classification: 'GWG_EVIDENCE',
        mimeType: 'image/jpeg',
      },
    });
    await tx.documentVersion.create({
      data: {
        documentId: document.id,
        versionNo: 1,
        storageBucket: 'gwg',
        storageKey: `tenants/${tenantId}/gwg/${document.id}/v1`,
        sha256: Buffer.alloc(32, 0x41),
        sizeBytes: 1n,
        immutable: false,
        scanStatus: 'CLEAN',
        scanCompletedAt: new Date(),
        createdById: staffId,
      },
    });
    return document;
  });
  const confirmedAt = new Date();
  await owner.gwgIdDocument.create({
    data: {
      gwgCheckId: checkId,
      type: 'PERSONALAUSWEIS',
      ownerName: fullName,
      documentId: document.id,
      representativeSubjectId: representative.id,
      identityAssignmentConfirmedAt: confirmedAt,
      identityAssignmentConfirmedBy: staffId,
      number: `ID-${checkId}`,
      issuedBy: 'Berlin',
      issueDate: new Date('2020-01-01'),
      expiryDate: new Date('2099-12-31'),
      verifiedAt: confirmedAt,
    },
  });
}

function activate(clientId: string): Promise<unknown> {
  return owner.client.update({ where: { id: clientId }, data: { allowActive: true } });
}

let inviteSeq = 0;

function makeDocument(
  clientId: string,
  classification: 'GWG_EVIDENCE' | 'GENERAL' = 'GENERAL',
): Promise<unknown> {
  return owner.document.create({
    data: {
      tenantId,
      clientId,
      title: `${classification}-${Date.now()}-${++inviteSeq}`,
      classification,
      mimeType: 'image/jpeg',
    },
  });
}

async function makeInvite(
  clientId: string,
  status: 'PENDING' | 'STARTED' | 'SUBMITTED' | 'EXPIRED' | 'CANCELLED' = 'PENDING',
  expiresAt = new Date(Date.now() + HOUR),
): Promise<void> {
  inviteSeq += 1;
  await owner.gwgOnboardingInvite.create({
    data: {
      tenantId,
      clientId,
      inviteEmail: `invite-${Date.now()}-${inviteSeq}@example.com`,
      inviteName: 'GwG Invite',
      tokenHash: `token-${Date.now()}-${inviteSeq}`,
      expiresAt,
      status,
      ...(status === 'PENDING' || status === 'STARTED'
        ? { boundClientRevision: `test-client-revision-${inviteSeq}` }
        : {}),
      createdByStaff: staffId,
    },
  });
}

describeWithDatabase('GwG-Schranke: allow_active erfordert verifizierten gwg_check', () => {
  it('ohne gwg_check: Aktivierung wird vom Trigger blockiert', async () => {
    const id = await makeClient('Ohne Check');
    await dbAbgewiesen(activate(id), {
      sqlState: '23514',
      meldung:
        'client.allow_active=TRUE erfordert einen gueltigen, verifizierten, nicht vernichteten gwg_check mit bestaetigter Identitaetszuordnung (Mandant:',
    });
  });

  it('mit DRAFT-Check: Aktivierung blockiert (nicht VERIFIED)', async () => {
    const id = await makeClient('Draft Check');
    await makeGwgCheck(id, 'DRAFT', null);
    await dbAbgewiesen(activate(id), {
      sqlState: '23514',
      meldung:
        'client.allow_active=TRUE erfordert einen gueltigen, verifizierten, nicht vernichteten gwg_check mit bestaetigter Identitaetszuordnung (Mandant:',
    });
  });

  it('mit IN_REVIEW-Check: Aktivierung blockiert', async () => {
    const id = await makeClient('In Review');
    await makeGwgCheck(id, 'IN_REVIEW', null);
    await dbAbgewiesen(activate(id), {
      sqlState: '23514',
      meldung:
        'client.allow_active=TRUE erfordert einen gueltigen, verifizierten, nicht vernichteten gwg_check mit bestaetigter Identitaetszuordnung (Mandant:',
    });
  });

  it('mit REJECTED-Check: Aktivierung blockiert', async () => {
    const id = await makeClient('Rejected');
    await makeGwgCheck(id, 'REJECTED', null);
    await dbAbgewiesen(activate(id), {
      sqlState: '23514',
      meldung:
        'client.allow_active=TRUE erfordert einen gueltigen, verifizierten, nicht vernichteten gwg_check mit bestaetigter Identitaetszuordnung (Mandant:',
    });
  });

  it('mit VERIFIED, aber abgelaufenem Check: Aktivierung blockiert', async () => {
    const id = await makeClient('Verified Expired');
    await makeGwgCheck(id, 'VERIFIED', new Date(Date.now() - HOUR));
    await dbAbgewiesen(activate(id), {
      sqlState: '23514',
      meldung:
        'client.allow_active=TRUE erfordert einen gueltigen, verifizierten, nicht vernichteten gwg_check mit bestaetigter Identitaetszuordnung (Mandant:',
    });
  });

  it('VERIFIED-Rechtsträger ohne vollständigen Snapshot bleibt fail-closed', async () => {
    const id = await makeClient('Legacy ohne Rechtsträger-Snapshot');
    const check = await owner.gwgCheck.create({
      data: {
        tenantId,
        clientId: id,
        status: 'DRAFT',
        validUntil: null,
        representativeNames: ['Erika Muster'],
      },
    });
    await attachConfirmedRepresentativeIdentity(check.id, id, 'Erika Muster');
    await owner.gwgCheck.update({
      where: { id: check.id },
      data: { status: 'VERIFIED', verifiedAt: new Date() },
    });
    await dbAbgewiesen(activate(id), {
      sqlState: '23514',
      meldung:
        'client.allow_active=TRUE erfordert einen gueltigen, verifizierten, nicht vernichteten gwg_check mit bestaetigter Identitaetszuordnung (Mandant:',
    });
  });

  it('mit VERIFIED + Gültigkeit in der Zukunft: Aktivierung erlaubt', async () => {
    const id = await makeClient('Verified Valid');
    await makeGwgCheck(id, 'VERIFIED', new Date(Date.now() + 365 * 24 * HOUR));
    await expect(activate(id)).resolves.toBeTruthy();
    const c = await owner.client.findUnique({ where: { id }, select: { allowActive: true } });
    expect(c?.allowActive).toBe(true);
  });

  it('mit VERIFIED + unbefristet (valid_until NULL): Aktivierung erlaubt', async () => {
    const id = await makeClient('Verified Unbefristet');
    await makeGwgCheck(id, 'VERIFIED', null);
    await expect(activate(id)).resolves.toBeTruthy();
  });

  it('wird beim Verlust des letzten VERIFIED-Checks sofort fail-closed deaktiviert', async () => {
    const id = await makeClient('Letzter Check verloren');
    const checkId = await makeGwgCheck(id, 'VERIFIED', new Date(Date.now() + HOUR));
    await activate(id);

    await owner.gwgCheck.update({ where: { id: checkId }, data: { status: 'EXPIRED' } });

    const client = await owner.client.findUnique({ where: { id }, select: { allowActive: true } });
    expect(client?.allowActive).toBe(false);
  });

  it('bleibt aktiv, solange ein weiterer gueltiger VERIFIED-Check existiert', async () => {
    const id = await makeClient('Zwei valide Checks');
    const first = await makeGwgCheck(id, 'VERIFIED', new Date(Date.now() + HOUR));
    const second = await makeGwgCheck(id, 'VERIFIED', new Date(Date.now() + 2 * HOUR));
    await activate(id);

    await owner.gwgCheck.update({ where: { id: first }, data: { status: 'EXPIRED' } });
    expect(
      (await owner.client.findUnique({ where: { id }, select: { allowActive: true } }))
        ?.allowActive,
    ).toBe(true);

    await owner.gwgCheck.update({ where: { id: second }, data: { status: 'EXPIRED' } });
    expect(
      (await owner.client.findUnique({ where: { id }, select: { allowActive: true } }))
        ?.allowActive,
    ).toBe(false);
  });

  it('verhindert das Hard-Delete eines GwG-Checks; das Skelett bleibt Vernichtungsnachweis', async () => {
    const id = await makeClient('Check Hard-Delete');
    const checkId = await makeGwgCheck(id, 'VERIFIED', null);
    await activate(id);

    await dbAbgewiesen(owner.gwgCheck.delete({ where: { id: checkId } }), {
      sqlState: '23001',
      meldung: 'GwG-Check darf nicht hart geloescht werden; kontrollierte Vernichtung verwenden.',
    });

    expect(
      (await owner.client.findUnique({ where: { id }, select: { allowActive: true } }))
        ?.allowActive,
    ).toBe(true);
  });

  it('blockiert ein direktes Umgehen des kontrollierten Vernichtungspfads', async () => {
    const id = await makeClient('Direkter Vernichtungsmarker');
    const checkId = await makeGwgCheck(id, 'VERIFIED', null);
    await activate(id);

    await dbAbgewiesen(
      owner.gwgCheck.update({ where: { id: checkId }, data: { legalForm: null } }),
      {
        sqlState: '23001',
        meldung: 'Einmal verifizierter GwG-Rechtstraeger-Snapshot ist unveraenderlich.',
      },
    );
    expect(
      (await owner.client.findUnique({ where: { id }, select: { allowActive: true } }))
        ?.allowActive,
    ).toBe(true);

    await dbAbgewiesen(
      owner.gwgCheck.update({ where: { id: checkId }, data: { destroyedAt: new Date() } }),
      {
        sqlState: '23001',
        meldung: 'GwG-Vernichtungsvermerk darf nur kontrolliert gesetzt werden.',
      },
    );

    expect(
      (await owner.client.findUnique({ where: { id }, select: { allowActive: true } }))
        ?.allowActive,
    ).toBe(true);
  });

  it('INSERT mit allow_active=true ohne Check: vom INSERT-Trigger blockiert (iter57)', async () => {
    // Defense-in-Depth: nicht nur der UPDATE-Pfad, auch ein direktes Anlegen
    // mit allow_active=true muss an der GwG-Schranke scheitern.
    await dbAbgewiesen(
      owner.client.create({
        data: { tenantId, kind: 'JURPERS', name: 'Insert aktiv ohne Check', allowActive: true },
      }),
      {
        sqlState: '23514',
        meldung:
          'client.allow_active=TRUE erfordert einen gueltigen, verifizierten, nicht vernichteten gwg_check mit bestaetigter Identitaetszuordnung (Mandant:',
      },
    );
  });

  it('Deaktivierung (allow_active=false) ist immer erlaubt — Trigger feuert nur auf TRUE', async () => {
    const id = await makeClient('Deaktivieren');
    await makeGwgCheck(id, 'VERIFIED', null);
    await activate(id);
    await expect(
      owner.client.update({ where: { id }, data: { allowActive: false } }),
    ).resolves.toBeTruthy();
  });

  it('ein anonymisierter Mandant ist nie zugelassen, auch nicht mit gueltiger Pruefung', async () => {
    const id = await makeClient('Anonymisiert');
    await makeGwgCheck(id, 'VERIFIED', null);
    await activate(id);
    const abgewiesen = { sqlState: '23514', meldung: 'client_anonymized_not_active' };
    const anonymizedAt = new Date();

    await dbAbgewiesen(owner.client.update({ where: { id }, data: { anonymizedAt } }), abgewiesen);
    await owner.client.update({ where: { id }, data: { anonymizedAt, allowActive: false } });
    await dbAbgewiesen(activate(id), abgewiesen);
    await dbAbgewiesen(makeDocument(id), {
      sqlState: '23514',
      meldung: 'ist nicht aktiv (GwG-Schranke). Dokumentenanlage abgewiesen.',
    });
  });

  it('Dokumente fuer inaktive Mandanten bleiben grundsaetzlich blockiert', async () => {
    const id = await makeClient('Dokument blockiert');
    await dbAbgewiesen(makeDocument(id, 'GENERAL'), {
      sqlState: '23514',
      meldung: 'ist nicht aktiv (GwG-Schranke). Dokumentenanlage abgewiesen.',
    });
  });

  it('GWG_EVIDENCE ohne aktive Onboarding-Einladung bleibt blockiert', async () => {
    const id = await makeClient('GwG Dokument ohne Invite');
    await dbAbgewiesen(makeDocument(id, 'GWG_EVIDENCE'), {
      sqlState: '23514',
      meldung: 'ist nicht aktiv (GwG-Schranke). Dokumentenanlage abgewiesen.',
    });
  });

  it('GWG_EVIDENCE mit aktiver Onboarding-Einladung ist vor Aktivierung erlaubt', async () => {
    const id = await makeClient('GwG Dokument mit Invite');
    await makeInvite(id, 'PENDING');
    await expect(makeDocument(id, 'GWG_EVIDENCE')).resolves.toBeTruthy();
  });

  it('GWG_EVIDENCE mit erledigter Onboarding-Einladung bleibt vor Aktivierung blockiert', async () => {
    const id = await makeClient('GwG Dokument submitted Invite');
    await makeInvite(id, 'SUBMITTED');
    await dbAbgewiesen(makeDocument(id, 'GWG_EVIDENCE'), {
      sqlState: '23514',
      meldung: 'ist nicht aktiv (GwG-Schranke). Dokumentenanlage abgewiesen.',
    });
  });
});
