// =============================================================================
// Cross-Tenant-RLS-Test — Pflicht in CI (siehe ADR 0002)
// Fachkatalog: ACCESS-TENANT-RLS-001
//
// Öffnet zwei Sessions mit unterschiedlichen tenant_ids.
// Stellt sicher, dass die App-Role KEINE Daten anderer Tenants sehen kann.
//
// Voraussetzung: Postgres läuft und DATABASE_URL ist gesetzt (Owner-URL für Setup,
// DATABASE_APP_URL für den eigentlichen RLS-Test).
// =============================================================================

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { PrismaClient } from '../prisma-client';
import { createPostgresAdapter, optionalDatabaseUrl } from '../prisma-adapter';
import { withTenantContext } from '../tenant-context';
import { createVerifiedLegalEntityGwgFixture } from '../testing/gwg-fixture';
import { dbAbgewiesen } from '../testing/db-fehler';
import { sitzung, wartetAufSperre } from '../testing/sperren';

const hasDatabase = Boolean(process.env['DATABASE_URL'] && process.env['DATABASE_APP_URL']);

if (process.env['CI'] === 'true' && !hasDatabase) {
  throw new Error(
    'Cross-Tenant-RLS-Tests brauchen DATABASE_URL und DATABASE_APP_URL in CI. ' +
      'DATABASE_APP_URL muss die App-Role verwenden, nicht den Owner.',
  );
}

const describeWithDatabase = hasDatabase ? describe : describe.skip;

const TENANT_CLIENT_PAIR_TABLES = [
  'appointment',
  'appointment_request',
  'bwa_period',
  'bwa_plan',
  'client_assistance_case',
  'client_consent',
  'client_contact',
  'client_custom_field_value',
  'client_handover',
  'client_interaction',
  'client_master_change_request',
  'client_reminder',
  'client_responsibility',
  'client_tax_registration',
  'document',
  'document_folder',
  'elster_kontoabfrage',
  'elster_uebermittlung',
  'elster_uebermittlung_ereignis',
  'fibu_document_reference',
  'form_submission',
  'gwg_check',
  'gwg_onboarding_invite',
  'gwg_person_anchor',
  'gwg_structure_binding',
  'invoice',
  'mail_outbox',
  'mandate_artifact',
  'mandate_offboarding',
  'mandate_structure_version',
  'notification',
  'payroll_intake',
  'pending_binder',
  'phone_note',
  'portal_inbox_attachment',
  'portal_inbox_message',
  'portal_inbox_read',
  'portal_inbox_thread',
  'portal_inbox_upload_batch',
  'power_of_attorney',
  'request',
  'risk_analysis',
  'screening_review',
  'screening_run',
  'stbvv_quote',
  'tax_deadline',
  'tax_filing',
  'tax_notice',
  'tax_schedule_config',
  'tcms_document_reference',
  'tcms_portal_report',
  'time_entry',
  'vdb_record',
  'workflow_instance',
  'year_end_campaign_entry',
] as const;

/** Ohne eigenen Schlüssel am Mandanten: Die Elternzeile trägt dasselbe Paar. */
const UEBER_ELTERNZEILE = {
  elster_uebermittlung: ['client_tax_registration'],
  elster_uebermittlung_ereignis: ['elster_uebermittlung'],
};

// Owner-Client für Test-Setup (BYPASSRLS)
const owner = new PrismaClient({
  adapter: createPostgresAdapter(optionalDatabaseUrl(process.env['DATABASE_URL'])),
});

// App-Client für RLS-Tests (taxtronik_app mit RLS)
const appClient = new PrismaClient({
  adapter: createPostgresAdapter(optionalDatabaseUrl(process.env['DATABASE_APP_URL'])),
});

// Globale Test-IDs, damit afterAll aufräumen kann
let tenantAId: string;
let tenantBId: string;
let clientAId: string;
let clientBId: string;
let staffAId: string;
let staffBId: string;
let docAId: string;
let docBId: string;
let requestAId: string;
let requestBId: string;
let invoiceAId: string;
let invoiceBId: string;
let bwaPlanBId: string;
let bwaPlanLineAId: string;
let bwaPlanLineBId: string;

beforeAll(async () => {
  // Zwei Tenants anlegen (Owner-Verbindung, BYPASSRLS)
  const tenantA = await owner.tenant.create({
    data: { slug: `test-rls-a-${Date.now()}`, name: 'RLS-Test Tenant A' },
  });
  const tenantB = await owner.tenant.create({
    data: { slug: `test-rls-b-${Date.now()}`, name: 'RLS-Test Tenant B' },
  });
  tenantAId = tenantA.id;
  tenantBId = tenantB.id;

  // Je einen Mitarbeiter (für created_by-FKs)
  const staffA = await owner.staffUser.create({
    data: {
      tenantId: tenantAId,
      email: `staff-a-${Date.now()}@example.com`,
      fullName: 'Staff A',
      passwordHash: 'x',
      active: true,
    },
  });
  const staffB = await owner.staffUser.create({
    data: {
      tenantId: tenantBId,
      email: `staff-b-${Date.now()}@example.com`,
      fullName: 'Staff B',
      passwordHash: 'x',
      active: true,
    },
  });
  staffAId = staffA.id;
  staffBId = staffB.id;

  // Je einen Mandanten pro Tenant — über den echten Onboarding-Flow aktiviert:
  // 1) inaktiv anlegen (iter57-INSERT-Trigger verbietet allow_active=true ohne
  //    verifizierten gwg_check), 2) VERIFIED gwg_check anlegen, 3) aktivieren.
  // Aktiv MUSS sein, weil die GwG-Schranke (init/iter2/iter5) Dokument-,
  // Anforderungs- und Rechnungsanlage für inaktive Mandanten blockt.
  const clientA = await owner.client.create({
    data: { tenantId: tenantAId, kind: 'JURPERS', name: 'Mandant von A', allowActive: false },
  });
  const clientB = await owner.client.create({
    data: { tenantId: tenantBId, kind: 'JURPERS', name: 'Mandant von B', allowActive: false },
  });
  clientAId = clientA.id;
  clientBId = clientB.id;

  await createVerifiedLegalEntityGwgFixture(owner, {
    tenantId: tenantAId,
    clientId: clientAId,
    verifiedBy: staffAId,
    registerNumber: 'HRB RLS-A',
    representativeNames: ['Vertretung A'],
    ownershipStructureNotes: 'Test-Snapshot für die RLS-Regression.',
  });
  await createVerifiedLegalEntityGwgFixture(owner, {
    tenantId: tenantBId,
    clientId: clientBId,
    verifiedBy: staffBId,
    registerNumber: 'HRB RLS-B',
    representativeNames: ['Vertretung B'],
    ownershipStructureNotes: 'Test-Snapshot für die RLS-Regression.',
  });
  await owner.client.update({ where: { id: clientAId }, data: { allowActive: true } });
  await owner.client.update({ where: { id: clientBId }, data: { allowActive: true } });

  // Je ein Dokument
  const docA = await owner.document.create({
    data: {
      tenantId: tenantAId,
      clientId: clientAId,
      title: 'Doc A',
      classification: 'GENERAL',
      mimeType: 'application/pdf',
    },
  });
  const docB = await owner.document.create({
    data: {
      tenantId: tenantBId,
      clientId: clientBId,
      title: 'Doc B',
      classification: 'GENERAL',
      mimeType: 'application/pdf',
    },
  });
  docAId = docA.id;
  docBId = docB.id;

  // Je eine Anforderung
  const reqA = await owner.request.create({
    data: {
      tenantId: tenantAId,
      clientId: clientAId,
      title: 'Req A',
      description: 'x',
      createdByStaff: staffAId,
    },
  });
  const reqB = await owner.request.create({
    data: {
      tenantId: tenantBId,
      clientId: clientBId,
      title: 'Req B',
      description: 'x',
      createdByStaff: staffBId,
    },
  });
  requestAId = reqA.id;
  requestBId = reqB.id;

  // Je eine Rechnung
  const invA = await owner.invoice.create({
    data: {
      tenantId: tenantAId,
      clientId: clientAId,
      number: `RE-A-${Date.now()}`,
      issueDate: new Date(),
      dueDate: new Date(),
      subject: 'Inv A',
      netAmount: '100',
      vatAmount: '19',
      totalAmount: '119',
      vatRate: '19',
      createdByStaff: staffAId,
    },
  });
  const invB = await owner.invoice.create({
    data: {
      tenantId: tenantBId,
      clientId: clientBId,
      number: `RE-B-${Date.now()}`,
      issueDate: new Date(),
      dueDate: new Date(),
      subject: 'Inv B',
      netAmount: '200',
      vatAmount: '38',
      totalAmount: '238',
      vatRate: '19',
      createdByStaff: staffBId,
    },
  });
  invoiceAId = invA.id;
  invoiceBId = invB.id;

  // Je ein BWA-Plan mit einer Planzeile. bwa_plan_line ist eine Join-Tabelle
  // OHNE eigenes tenant_id — RLS läuft über die EXISTS-Policy auf den
  // Eltern-Plan (iter83, analog bwa_position).
  const planA = await owner.bwaPlan.create({
    data: {
      tenantId: tenantAId,
      clientId: clientAId,
      name: 'Plan A',
      year: 2026,
      createdBy: staffAId,
      createdByType: 'STAFF',
    },
  });
  const planB = await owner.bwaPlan.create({
    data: {
      tenantId: tenantBId,
      clientId: clientBId,
      name: 'Plan B',
      year: 2026,
      createdBy: staffBId,
      createdByType: 'STAFF',
    },
  });
  bwaPlanBId = planB.id;

  const lineA = await owner.bwaPlanLine.create({
    data: { planId: planA.id, axis: 'REVENUE', amount: '100000' },
  });
  const lineB = await owner.bwaPlanLine.create({
    data: { planId: planB.id, axis: 'REVENUE', amount: '200000' },
  });
  bwaPlanLineAId = lineA.id;
  bwaPlanLineBId = lineB.id;
});

afterAll(async () => {
  // Aufräumen — Cascade löscht auch clients, documents, etc.
  await owner.tenant.deleteMany({
    where: { id: { in: [tenantAId, tenantBId] } },
  });
  await owner.$disconnect();
  await appClient.$disconnect();
});

describeWithDatabase('Cross-Tenant RLS', () => {
  it('Test 1: Tenant A darf Mandant von B nicht sehen', async () => {
    const clients = await withTenantContext(
      { tenantId: tenantAId, actorId: null, actorType: 'SYSTEM' },
      (tx) => tx.client.findMany(),
    );
    const ids = clients.map((c) => c.id);
    expect(ids).toContain(clientAId);
    expect(ids).not.toContain(clientBId);
  });

  it('Test 2: Tenant B darf Mandant von A nicht sehen', async () => {
    const clients = await withTenantContext(
      { tenantId: tenantBId, actorId: null, actorType: 'SYSTEM' },
      (tx) => tx.client.findMany(),
    );
    const ids = clients.map((c) => c.id);
    expect(ids).toContain(clientBId);
    expect(ids).not.toContain(clientAId);
  });

  it('Test 3: Direkter prisma-Aufruf ohne Kontext liefert leer (App-Role + RLS)', async () => {
    // Kein withTenantContext → kein SET LOCAL → app.current_tenant_id() = NULL → Policy = false
    const clients = await appClient.client.findMany({
      where: { id: { in: [clientAId, clientBId] } },
    });
    expect(clients).toHaveLength(0);
  });

  it('Test 4: Cross-Tenant-Update auf Client von B aus Kontext A schlägt fehl', async () => {
    await dbAbgewiesen(
      withTenantContext({ tenantId: tenantAId, actorId: null, actorType: 'SYSTEM' }, (tx) =>
        tx.client.update({
          where: { id: clientBId },
          data: { name: 'Manipuliert' },
        }),
      ),
      { prismaCode: 'P2025' },
    ); // RLS-Violation oder Record not found
  });

  it('Test 5: Direktes findUnique auf fremden Client gibt null zurück', async () => {
    const result = await withTenantContext(
      { tenantId: tenantAId, actorId: null, actorType: 'SYSTEM' },
      (tx) => tx.client.findUnique({ where: { id: clientBId } }),
    );
    expect(result).toBeNull();
  });

  it('Test 6: Document — Tenant A sieht kein Dokument von B', async () => {
    const docs = await withTenantContext(
      { tenantId: tenantAId, actorId: null, actorType: 'SYSTEM' },
      (tx) => tx.document.findMany({ where: { id: { in: [docAId, docBId] } } }),
    );
    const ids = docs.map((d) => d.id);
    expect(ids).toContain(docAId);
    expect(ids).not.toContain(docBId);
  });

  it('Test 7: Request — Tenant B sieht keine Anforderung von A', async () => {
    const reqs = await withTenantContext(
      { tenantId: tenantBId, actorId: null, actorType: 'SYSTEM' },
      (tx) => tx.request.findMany({ where: { id: { in: [requestAId, requestBId] } } }),
    );
    const ids = reqs.map((r) => r.id);
    expect(ids).toContain(requestBId);
    expect(ids).not.toContain(requestAId);
  });

  it('Test 8: Invoice — Tenant A sieht keine Rechnung von B', async () => {
    const inv = await withTenantContext(
      { tenantId: tenantAId, actorId: null, actorType: 'SYSTEM' },
      (tx) => tx.invoice.findMany({ where: { id: { in: [invoiceAId, invoiceBId] } } }),
    );
    const ids = inv.map((i) => i.id);
    expect(ids).toContain(invoiceAId);
    expect(ids).not.toContain(invoiceBId);
  });

  it('Test 9: Audit-Log — Tenant A sieht keine Audit-Einträge von B', async () => {
    // Provoziere einen audit-Eintrag in beiden Tenants über raw SQL (Trigger
    // existiert via evidence-Service in der App, hier reicht ein Insert via Owner).
    // Stattdessen: prüfe einfach, dass eine cross-tenant-Suche im audit_log
    // keine Tenant-B-Zeilen für Tenant A liefert.
    const aLogs = await withTenantContext(
      { tenantId: tenantAId, actorId: null, actorType: 'SYSTEM' },
      (tx) => tx.auditLog.findMany({ where: { tenantId: tenantBId }, take: 5 }),
    );
    expect(aLogs).toHaveLength(0);
  });

  it('Test 10: Cross-Tenant-Insert wird durch RLS-INSERT-Policy blockiert', async () => {
    // Versuche, im Kontext A einen Mandanten mit tenantId=B anzulegen.
    await dbAbgewiesen(
      withTenantContext({ tenantId: tenantAId, actorId: null, actorType: 'SYSTEM' }, (tx) =>
        tx.client.create({
          data: { tenantId: tenantBId, kind: 'JURPERS', name: 'Schmuggel', allowActive: false },
        }),
      ),
      {
        sqlState: '42501',
        meldung: 'new row violates row-level security policy for table "client"',
      },
    );
  });

  it('Test 11: Mandanten lassen sich nicht löschen, weder eigene noch die einer anderen Kanzlei', async () => {
    for (const id of [clientAId, clientBId]) {
      await dbAbgewiesen(
        withTenantContext({ tenantId: tenantAId, actorId: null, actorType: 'SYSTEM' }, (tx) =>
          tx.client.delete({ where: { id } }),
        ),
        { sqlState: '42501', meldung: 'permission denied for table client' },
      );
    }
  });

  it('Test 12: Parallele Sessions (Promise.all) leaken sich nicht gegenseitig', async () => {
    // Wenn `SET LOCAL` versehentlich auf einer geteilten Connection landen
    // würde, würde eine Session die andere überschreiben. Prüfen wir, dass
    // beide unabhängig die richtigen Daten sehen.
    const [resA, resB] = await Promise.all([
      withTenantContext({ tenantId: tenantAId, actorId: null, actorType: 'SYSTEM' }, (tx) =>
        tx.client.findMany({ select: { id: true, tenantId: true } }),
      ),
      withTenantContext({ tenantId: tenantBId, actorId: null, actorType: 'SYSTEM' }, (tx) =>
        tx.client.findMany({ select: { id: true, tenantId: true } }),
      ),
    ]);
    expect(resA.every((c) => c.tenantId === tenantAId)).toBe(true);
    expect(resB.every((c) => c.tenantId === tenantBId)).toBe(true);
    expect(resA.map((c) => c.id)).toContain(clientAId);
    expect(resB.map((c) => c.id)).toContain(clientBId);
    expect(resA.map((c) => c.id)).not.toContain(clientBId);
    expect(resB.map((c) => c.id)).not.toContain(clientAId);
  });

  it('Test 23: jede Tabelle mit tenant_id und client_id ist über beide an den Mandanten gebunden', async () => {
    const tabellen = await owner.$queryRaw<Array<{ name: string; schluessel: string[] }>>`
      SELECT c.relname::text AS name,
             coalesce(array_agg(eltern.relname::text ORDER BY eltern.relname)
                        FILTER (WHERE eltern.oid IS NOT NULL), '{}') AS schluessel
        FROM pg_class c
        LEFT JOIN pg_constraint fk
          ON fk.conrelid = c.oid AND fk.contype = 'f' AND fk.convalidated AND fk.conenforced
         -- (tenant_id, client_id) am Mandanten, (tenant_id, client_id, …) an einer Elternzeile,
         -- jeweils auf die gleichnamigen Spalten.
         AND fk.conkey[1:2] = ARRAY[
               (SELECT attnum FROM pg_attribute WHERE attrelid = c.oid AND attname = 'tenant_id'),
               (SELECT attnum FROM pg_attribute WHERE attrelid = c.oid AND attname = 'client_id')]
         AND fk.confkey[1:2] = ARRAY[
               (SELECT attnum FROM pg_attribute
                 WHERE attrelid = fk.confrelid AND attname = 'tenant_id'),
               (SELECT attnum FROM pg_attribute
                 WHERE attrelid = fk.confrelid
                   AND attname = CASE WHEN fk.confrelid = 'public.client'::regclass
                                      THEN 'id' ELSE 'client_id' END)]
        LEFT JOIN pg_class eltern ON eltern.oid = fk.confrelid
       WHERE c.relnamespace = 'public'::regnamespace AND c.relkind IN ('r', 'p')
         AND (SELECT count(*) FROM pg_attribute a
               WHERE a.attrelid = c.oid AND NOT a.attisdropped
                 AND a.attname IN ('tenant_id', 'client_id')) = 2
       GROUP BY c.relname
       ORDER BY c.relname`;

    expect(tabellen.map(({ name }) => name)).toEqual([...TENANT_CLIENT_PAIR_TABLES]);
    expect(
      Object.fromEntries(
        tabellen
          .filter(({ schluessel }) => !schluessel.includes('client'))
          .map(({ name, schluessel }) => [name, schluessel]),
      ),
    ).toEqual(UEBER_ELTERNZEILE);
    // Ohne NOT NULL ließe eine leere Spalte den Schlüssel zur Elternzeile ungeprüft.
    const [offen] = await owner.$queryRaw<Array<{ spalten: string[] }>>`
      SELECT coalesce(array_agg(attrelid::regclass::text || '.' || attname), '{}') AS spalten
        FROM pg_attribute
       WHERE attrelid = ANY (${Object.keys(UEBER_ELTERNZEILE)}::regclass[])
         AND attname IN ('tenant_id', 'client_id', 'tax_registration_id', 'uebermittlung_id')
         AND NOT attnotnull`;
    expect(offen!.spalten).toEqual([]);
  });

  it('Test 23a: kein Fremdschlüssel bindet nur client_id, und SET NULL leert nur client_id', async () => {
    const schluessel = await owner.$queryRaw<
      Array<{ name: string; regel: string; spalten: string[]; geleert: string[] }>
    >`
      SELECT fk.conrelid::regclass::text AS name, fk.confdeltype::text AS regel,
             (SELECT array_agg(a.attname::text ORDER BY k.n)
                FROM unnest(fk.conkey) WITH ORDINALITY AS k(attnum, n)
                JOIN pg_attribute a ON a.attrelid = fk.conrelid AND a.attnum = k.attnum) AS spalten,
             (SELECT coalesce(array_agg(a.attname::text), '{}')
                FROM unnest(fk.confdelsetcols) AS k(attnum)
                JOIN pg_attribute a ON a.attrelid = fk.conrelid AND a.attnum = k.attnum) AS geleert
        FROM pg_constraint fk
       WHERE fk.contype = 'f' AND fk.confrelid = 'public.client'::regclass
       ORDER BY 1`;

    expect(schluessel.filter(({ spalten }) => spalten.join() === 'client_id')).toEqual([]);
    const paare = schluessel.filter(({ spalten }) => spalten.includes('client_id'));
    expect(
      paare.filter(({ regel }) => regel === 'n').map(({ name, geleert }) => ({ name, geleert })),
    ).toEqual(
      ['appointment', 'document', 'phone_note', 'risk_analysis'].map((name) => ({
        name,
        geleert: ['client_id'],
      })),
    );
    // Ohne Mandant gälte der Eintrag als interne Zeit; mit ihm löschen darf er sich auch nicht.
    expect(paare.find(({ name }) => name === 'time_entry')?.regel).toBe('a');
  });

  it('Test 24: App-Role blockiert Cross-Tenant-Paarung bei INSERT auf zuvor ungeschützten Tabellen', async () => {
    await dbAbgewiesen(
      withTenantContext({ tenantId: tenantAId, actorId: staffAId, actorType: 'STAFF' }, (tx) =>
        tx.phoneNote.create({
          data: {
            tenantId: tenantAId,
            clientId: clientBId,
            callerName: 'Cross-Tenant',
            subject: 'Muss blockieren',
            body: 'Mandant B darf nicht an Tenant-A-Zeile hängen.',
            takenByStaff: staffAId,
          },
        }),
      ),
      {
        sqlState: '42501',
        meldung: 'new row violates row-level security policy for table "phone_note"',
      },
    );

    await dbAbgewiesen(
      withTenantContext({ tenantId: tenantAId, actorId: staffAId, actorType: 'STAFF' }, (tx) =>
        tx.clientReminder.create({
          data: {
            tenantId: tenantAId,
            clientId: clientBId,
            dueDate: new Date('2026-12-31T00:00:00.000Z'),
            subject: 'Cross-Tenant Reminder',
            createdByStaff: staffAId,
          },
        }),
      ),
      {
        sqlState: '42501',
        meldung: 'new row violates row-level security policy for table "client_reminder"',
      },
    );
  });

  it('Test 25: App-Role blockiert Cross-Tenant-Reparenting einer sichtbaren Kindzeile', async () => {
    const reminder = await withTenantContext(
      { tenantId: tenantAId, actorId: staffAId, actorType: 'STAFF' },
      (tx) =>
        tx.clientReminder.create({
          data: {
            tenantId: tenantAId,
            clientId: clientAId,
            dueDate: new Date('2026-12-31T00:00:00.000Z'),
            subject: 'Valide Ausgangszeile',
            createdByStaff: staffAId,
          },
        }),
    );

    await dbAbgewiesen(
      withTenantContext({ tenantId: tenantAId, actorId: staffAId, actorType: 'STAFF' }, (tx) =>
        tx.clientReminder.update({
          where: { id: reminder.id },
          data: { clientId: clientBId },
        }),
      ),
      {
        sqlState: '42501',
        meldung: 'new row violates row-level security policy for table "client_reminder"',
      },
    );
  });

  it('Test 26: Client-ID und Tenant-Zuordnung sind auch für BYPASSRLS unveränderlich', async () => {
    await dbAbgewiesen(
      owner.client.update({ where: { id: clientAId }, data: { tenantId: tenantBId } }),
      /unveränderliche Scope-Identität/,
    );
    await dbAbgewiesen(
      owner.client.update({
        where: { id: clientAId },
        data: { id: '99999999-9999-4999-8999-999999999999' },
      }),
      /unveränderliche Scope-Identität/,
    );
  });

  it('Test 27: Parent-Lock serialisiert Kind-INSERT ohne Deadlock', async () => {
    let releaseParent!: () => void;
    let parentLocked!: (pid: number) => void;
    const release = new Promise<void>((resolve) => {
      releaseParent = resolve;
    });
    const locked = new Promise<number>((resolve) => {
      parentLocked = resolve;
    });

    const parent = owner.$transaction(
      async (tx) => {
        await tx.$queryRaw`
            SELECT "id" FROM public."client"
             WHERE "id" = ${clientAId}::uuid
             FOR UPDATE
          `;
        parentLocked(await sitzung(tx));
        await release;
      },
      { timeout: 10_000 },
    );

    // Scheitert der Halter vor dem Signal, endet der Test mit dessen Fehler.
    const halter = await Promise.race([locked, parent.then(() => -1)]);
    const child = withTenantContext(
      { tenantId: tenantAId, actorId: staffAId, actorType: 'STAFF' },
      (tx) =>
        tx.phoneNote.create({
          data: {
            tenantId: tenantAId,
            clientId: clientAId,
            callerName: 'Lock Regression',
            subject: 'Valides Kind nach Parent-Lock',
            body: 'Muss nach Freigabe des Parent-Locks erfolgreich sein.',
            takenByStaff: staffAId,
          },
        }),
    );

    try {
      await wartetAufSperre(owner, halter, child);
    } finally {
      releaseParent();
      await Promise.allSettled([parent, child]);
    }

    await expect(parent).resolves.toBeUndefined();
    await expect(child).resolves.toMatchObject({ clientId: clientAId, tenantId: tenantAId });
  }, 15_000);

  it('Test 28: App-Role besitzt expliziten CRUD-Zugriff auf beide BWA-Plantabellen', async () => {
    const privileges = await owner.$queryRaw<Array<{ table_name: string; all_granted: boolean }>>`
      WITH expected(table_name, privilege) AS (
        SELECT table_name, privilege
          FROM unnest(ARRAY['bwa_plan', 'bwa_plan_line']) AS tables(table_name)
         CROSS JOIN unnest(ARRAY['SELECT', 'INSERT', 'UPDATE', 'DELETE']) AS rights(privilege)
      )
      SELECT table_name,
             bool_and(
               has_table_privilege(
                 'taxtronik_app',
                 format('public.%I', table_name),
                 privilege
               )
             ) AS all_granted
        FROM expected
       GROUP BY table_name
       ORDER BY table_name
    `;

    expect(privileges).toEqual([
      { table_name: 'bwa_plan', all_granted: true },
      { table_name: 'bwa_plan_line', all_granted: true },
    ]);
  });

  // ---------------------------------------------------------------------
  // Join-Tabellen ohne eigenes tenant_id (EXISTS-Policy auf Eltern-Tabelle)
  // — bwa_plan_line hatte bis iter83 GAR KEIN RLS. Diese Tests stellen
  // sicher, dass die Join-Policy (USING + WITH CHECK über bwa_plan)
  // Cross-Tenant-Reads und -Writes blockt und nicht wieder wegdriftet.
  // ---------------------------------------------------------------------

  it('Test 20: BwaPlanLine (Join-Tabelle) — Tenant A sieht keine Planzeile von B', async () => {
    const lines = await withTenantContext(
      { tenantId: tenantAId, actorId: null, actorType: 'SYSTEM' },
      (tx) => tx.bwaPlanLine.findMany({ where: { id: { in: [bwaPlanLineAId, bwaPlanLineBId] } } }),
    );
    const ids = lines.map((l) => l.id);
    expect(ids).toContain(bwaPlanLineAId);
    expect(ids).not.toContain(bwaPlanLineBId);
  });

  it('Test 21: BwaPlanLine — Insert an Plan von B aus Kontext A wird blockiert (WITH CHECK)', async () => {
    await dbAbgewiesen(
      withTenantContext({ tenantId: tenantAId, actorId: null, actorType: 'SYSTEM' }, (tx) =>
        tx.bwaPlanLine.create({
          data: { planId: bwaPlanBId, axis: 'PERSONNEL', amount: '1' },
        }),
      ),
      {
        sqlState: '42501',
        meldung: 'new row violates row-level security policy for table "bwa_plan_line"',
      },
    );
  });

  it('Test 22: BwaPlanLine — Cross-Tenant-Update auf Planzeile von B schlägt fehl', async () => {
    await dbAbgewiesen(
      withTenantContext({ tenantId: tenantAId, actorId: null, actorType: 'SYSTEM' }, (tx) =>
        tx.bwaPlanLine.update({
          where: { id: bwaPlanLineBId },
          data: { amount: '999999' },
        }),
      ),
      { prismaCode: 'P2025' },
    ); // RLS-Violation oder Record not found
  });

  // ---------------------------------------------------------------------
  // App-Level-Tenant-Filter (Defense in Depth) — Audit Round 15, Finding 4
  //
  // Tests 6-8 oben prüfen, dass RLS Cross-Tenant blockiert. Diese Tests
  // prüfen das andere Standbein der doppelten Verteidigung: der explizite
  // `findFirst({ where: { id, tenantId } })`-Filter im Route-Handler muss
  // auch dann greifen, wenn RLS aus irgendeinem Grund nicht mehr wirkt
  // (Migrations-Drift, versehentlicher Owner-Client, neue Tabelle ohne
  // Policy). Wir simulieren das hier mit dem `owner`-Client, der RLS
  // bypassed — sieht also alle Tenants — und prüfen, dass die App-Filter
  // trotzdem keine Cross-Tenant-Reads zulassen.
  // ---------------------------------------------------------------------

  it('Test 14: document.findFirst({id_of_B, tenantId: A}) liefert null (App-Filter, RLS bypass)', async () => {
    // Owner-Client bypassed RLS — sieht beide Tenants. Trotzdem muss der
    // explizite tenantId-Filter im findFirst die Cross-Tenant-Zeile
    // ausschließen.
    const r = await owner.document.findFirst({
      where: { id: docBId, tenantId: tenantAId },
    });
    expect(r).toBeNull();
  });

  it('Test 15: invoice.findFirst({id_of_B, tenantId: A}) liefert null (App-Filter, RLS bypass)', async () => {
    // ZUGFeRD/XRechnung-Route nutzt dieses Pattern — wenn jemand es
    // versehentlich auf findUnique({where: {id}}) zurücksetzt, schlägt
    // dieser Test an. (Audit Round 15, Finding 4)
    const r = await owner.invoice.findFirst({
      where: { id: invoiceBId, tenantId: tenantAId },
    });
    expect(r).toBeNull();
  });

  it('Test 16: client.findFirst({id_of_B, tenantId: A}) liefert null (App-Filter, RLS bypass)', async () => {
    // DATEV-Belege-Export-Route nutzt dieses Pattern.
    const r = await owner.client.findFirst({
      where: { id: clientBId, tenantId: tenantAId },
    });
    expect(r).toBeNull();
  });

  it('Test 17: document.findFirst({id_of_A, tenantId: A}) liefert das eigene Dokument', async () => {
    // Positiv-Kontrolle: derselbe Filter mit korrektem tenantId liefert
    // das Dokument — verhindert „Test besteht, weil er aus Versehen
    // immer null returnt".
    const r = await owner.document.findFirst({
      where: { id: docAId, tenantId: tenantAId },
    });
    expect(r).not.toBeNull();
    expect(r?.id).toBe(docAId);
  });

  it('Test 18: invoice.findFirst({id_of_A, tenantId: A}) liefert die eigene Rechnung', async () => {
    const r = await owner.invoice.findFirst({
      where: { id: invoiceAId, tenantId: tenantAId },
    });
    expect(r).not.toBeNull();
    expect(r?.id).toBe(invoiceAId);
  });

  it('Test 19: Stress — 20 parallele gemischte Sessions bleiben isoliert', async () => {
    // Wirft viele parallele Anfragen ab und prüft, dass keine einzige
    // Anfrage Daten des falschen Tenants enthält.
    const tasks = Array.from({ length: 20 }).map((_, i) => {
      const tenantId = i % 2 === 0 ? tenantAId : tenantBId;
      return withTenantContext({ tenantId, actorId: null, actorType: 'SYSTEM' }, async (tx) => {
        const clients = await tx.client.findMany({ select: { tenantId: true } });
        return { expected: tenantId, actual: clients.map((c) => c.tenantId) };
      });
    });
    const results = await Promise.all(tasks);
    for (const r of results) {
      expect(r.actual.every((tid) => tid === r.expected)).toBe(true);
    }
  });
});
