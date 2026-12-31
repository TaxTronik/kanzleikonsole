// Fachkatalog: DSGVO-MANDATE-ANONYMIZATION-001, RISK-ARCHIVE-SNAPSHOT-001
//
// Bestätigte Anonymisierung eines beendeten Mandats gegen PostgreSQL: Aktion,
// Trigger, RLS und die eng begrenzten Schutz-Ausnahmen laufen echt, geschrieben
// wird als Rolle taxtronik_app. Ersetzt sind nur Anmeldung, next/cache und Log.
//
// Jeder Freitext der Fixture trägt denselben eindeutigen Namen. Danach wird jede
// Tabelle der Datenbank nach diesem Namen durchsucht; stehen bleiben darf er nur
// in den bewusst ausgenommenen Nachweisen (docs/compliance/dsgvo-konzept.md, 4.3).
// Vorher belegt der Test, dass der Name in jeder Spalte stand, die das Register
// (client-data-register.ts) als ersetzt oder gelöscht führt.
//
//   DB_TESTS=1 pnpm exec vitest run --config vitest.db.config.ts \
//     'src/app/staff/(protected)/admin/dsgvo-retention/__tests__/anonymisierung-db.test.ts'
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { dbSuite } from '@taxtronik/db/testing/db-suite';
import { ohneSchutztrigger } from '@taxtronik/db/testing/admin-verbindung';
import type { PrismaClient, TxClient } from '@taxtronik/db';
import { dbAbgewiesen } from '@taxtronik/db/testing/db-fehler';
import { sitzung, wartetAufSperre } from '@taxtronik/db/testing/sperren';

const m = vi.hoisted(() => ({ session: null as unknown }));

vi.mock('@/server/logger', () => ({
  log: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));
vi.mock('@/server/auth/staff', () => ({ staffAuth: async () => m.session }));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn(), revalidateTag: vi.fn() }));

import { completeClientAnonymizationAction, confirmClientAnonymizationAction } from '../actions';
import { anonymizeContactAction } from '../../dsgvo/actions';
import {
  countAnonymizedClientsWithResidues,
  findAnonymizedClientsWithResidues,
} from '@/server/dsgvo/client-retention';
import { CLIENT_DATA_REGISTER } from '@/server/dsgvo/client-data-register';

const ANONYMIZED = { anonymized: true };
/** Hashes, Netzadressen und Kennziffern nehmen keinen Namen auf; belegt in den Unit-Tests nebenan. */
const CANNOT_HOLD_NAME = new Set([
  'client_tax_registration.state_code',
  'client_tax_registration.number_elster',
  'client_tax_registration.tax_office_code',
  'power_of_attorney.signing_token_hash',
  'power_of_attorney.signing_otp_hash',
  'power_of_attorney.signed_by_ip',
  'power_of_attorney.signed_content_sha256',
  'power_of_attorney.signing_content_sha256',
]);
const SCHEMA = { version: 1, name: 'Steuererklärung', fields: [] };

dbSuite('Mandanten-Anonymisierung (PostgreSQL)', () => {
  let db!: typeof import('@taxtronik/db');
  let owner!: PrismaClient;
  let tenantId = '';
  let adminId = '';
  let clerkId = '';
  let partnerId = '';
  let ticketNumber = 0;

  const sessionFor = (staffId: string, roles: string[]) => ({
    user: { id: staffId, tenantId, staffId, fullName: 'Ada Admin', roles, permissions: [] },
  });

  beforeAll(async () => {
    db = await import('@taxtronik/db');
    ({ prismaOwner: owner } = await import('@taxtronik/db/owner-client'));
    tenantId = (
      await owner.tenant.create({
        data: { slug: `dsgvo-anonymisierung-${randomUUID()}`, name: 'DSGVO-Anonymisierung' },
      })
    ).id;
    const staff = async (role: 'ADMIN' | 'PARTNER' | 'EMPLOYEE') =>
      (
        await owner.staffUser.create({
          data: {
            tenantId,
            email: `${randomUUID()}@example.test`,
            fullName: 'Ada Admin',
            passwordHash: 'unused',
            roles: { create: { role } },
          },
        })
      ).id;
    adminId = await staff('ADMIN');
    clerkId = await staff('EMPLOYEE');
    partnerId = await staff('PARTNER');
    m.session = sessionFor(adminId, ['ADMIN']);
  });

  afterAll(async () => {
    await Promise.all([db?.prisma.$disconnect(), owner?.$disconnect()]);
  });

  function asStaff<T>(staffId: string, fn: (tx: TxClient) => Promise<T>): Promise<T> {
    return db.withTenantContext({ tenantId, actorId: staffId, actorType: 'STAFF' }, fn);
  }

  /** Tabellen, in denen der Name noch vorkommt, mit Zeilenzahl. */
  async function tablesContaining(name: string): Promise<Record<string, number>> {
    const tables = await owner.$queryRaw<{ table_name: string }[]>`
      SELECT c.relname AS table_name FROM pg_class c
       WHERE c.relnamespace = 'public'::regnamespace AND c.relkind = 'r' ORDER BY 1`;
    const hits: Record<string, number> = {};
    for (const { table_name: table } of tables) {
      const [row] = await owner.$queryRawUnsafe<{ n: number }[]>(
        `SELECT count(*)::int AS n FROM public."${table}" t WHERE to_jsonb(t)::text ILIKE '%' || $1 || '%'`,
        name,
      );
      if (row!.n > 0) hits[table] = row!.n;
    }
    return hits;
  }

  /** Spalten, die das Register als ersetzt oder gelöscht führt, die den Namen aber nie enthielten. */
  async function columnsWithoutName(name: string): Promise<string[]> {
    const missing: string[] = [];
    for (const [table, entry] of Object.entries(CLIENT_DATA_REGISTER)) {
      if (entry.handling === 'exempt') continue;
      const columns = entry.handling === 'redacted' ? entry.redacted : [null];
      for (const column of columns) {
        const label = column ? `${table}.${column}` : table;
        if (CANNOT_HOLD_NAME.has(label)) continue;
        const [row] = await owner.$queryRawUnsafe<{ n: number }[]>(
          `SELECT count(*)::int AS n FROM public."${table}" t
            WHERE ${column ? `t."${column}"::text` : 'to_jsonb(t)::text'} ILIKE '%' || $1 || '%'`,
          name,
        );
        if (row!.n === 0) missing.push(label);
      }
    }
    return missing;
  }

  /** Klassen, die schon vor der erweiterten Feldliste behandelt wurden. */
  async function masterDataRows(
    tx: Pick<
      PrismaClient,
      | 'appointment'
      | 'appointmentRequest'
      | 'clientCustomFieldDef'
      | 'clientHandover'
      | 'clientMasterChangeRequest'
      | 'clientTaxRegistration'
      | 'gwgOnboardingInvite'
      | 'pendingBinder'
      | 'powerOfAttorney'
    >,
    ids: { client: string; contact: string },
    name: string,
    text: string,
  ) {
    const scope = { tenantId, clientId: ids.client };
    const slot = new Date('2010-05-01T09:00:00Z');
    await tx.appointment.create({
      data: {
        ...scope,
        ownerStaffId: adminId,
        createdByStaff: adminId,
        title: text,
        notes: text,
        location: `Privatadresse ${name}`,
        startsAt: slot,
        endsAt: new Date(slot.getTime() + 3_600_000),
      },
    });
    await tx.appointmentRequest.create({
      data: { ...scope, createdByContact: ids.contact, subject: text, proposedSlots: [] },
    });
    await tx.pendingBinder.create({
      data: { ...scope, label: text, contents: text, createdByStaff: adminId },
    });
    await tx.clientHandover.create({
      data: {
        ...scope,
        label: text,
        contents: text,
        notifiedContactEmail: `${name}@example.test`,
        createdByStaff: adminId,
      },
    });
    await tx.clientTaxRegistration.create({
      data: {
        ...scope,
        label: name,
        taxOfficeName: name,
        stateCode: 'BY',
        numberElster: '1111111111111',
        taxOfficeCode: '1111',
      },
    });
    await tx.clientMasterChangeRequest.create({
      data: { ...scope, contactId: ids.contact, fields: { name }, note: text },
    });
    await tx.clientCustomFieldDef.create({
      data: {
        tenantId,
        key: `feld-${ids.client}`,
        label: 'Familienstand',
        type: 'TEXT',
        values: { create: { ...scope, value: text } },
      },
    });
    await tx.gwgOnboardingInvite.create({
      data: {
        ...scope,
        inviteEmail: `${name}@example.test`,
        inviteName: name,
        tokenHash: randomUUID(),
        expiresAt: slot,
        status: 'EXPIRED',
        createdByStaff: adminId,
        draft: { create: { tenantId, payload: { name } } },
      },
    });
    await tx.powerOfAttorney.create({
      data: {
        ...scope,
        signerContactId: ids.contact,
        signerEmail: `${name}@example.test`,
        signerName: `Anna ${name}`,
        subject: text,
        scope: text,
        validFrom: slot,
        status: 'REVOKED',
        createdByStaff: adminId,
        signedByUserAgent: name,
        revokedReason: text,
        signingContentSnapshot: text,
        signingContentSha256: Buffer.alloc(32, 1),
      },
    });
  }

  /**
   * Seit 2010 beendetes Mandat einer natürlichen Person mit Freitext in jeder
   * betroffenen Tabelle. Die Einfüge-Trigger verlangen ein aktives, GwG-geprüftes
   * Mandat; der Altbestand entsteht deshalb ohne Trigger.
   */
  async function endedMandate(options: { anonymizedAt?: Date } = {}) {
    // Ohne Bindestrich, damit der Name auch in Kennungen eindeutig bleibt.
    const name = `Muster${randomUUID().replaceAll('-', '').slice(0, 12)}`;
    const text = `Anna ${name} sagt: Scheidung im Frühjahr`;
    const ids = {
      client: randomUUID(),
      contact: randomUUID(),
      submission: randomUUID(),
      reminder: randomUUID(),
      analysis: randomUUID(),
      marking: randomUUID(),
      workflow: randomUUID(),
      item: randomUUID(),
      request: randomUUID(),
      research: randomUUID(),
      consent: randomUUID(),
      template: randomUUID(),
    };
    const { anonymizedAt } = options;
    await ohneSchutztrigger(async (tx) => {
      await tx.client.create({
        data: {
          id: ids.client,
          tenantId,
          kind: 'NATPERS',
          name: anonymizedAt ? 'Anonymisiert' : `Anna ${name}`,
          ...(anonymizedAt
            ? {}
            : {
                street: name,
                postalCode: name,
                city: name,
                countryIso: name,
                vatId: name,
                steuernummer: name,
                invoiceEmail: `${name}@example.test`,
                internalNotes: text,
                datevNo: name,
                addisonNo: name,
              }),
          mandateEndedAt: new Date('2010-06-30T10:00:00Z'),
          allowActive: false,
          anonymizedAt: anonymizedAt ?? null,
        },
      });
      await tx.clientContact.create({
        data: {
          id: ids.contact,
          tenantId,
          clientId: ids.client,
          email: anonymizedAt
            ? `anonymized-${randomUUID()}@taxtronik.local`
            : `${name}@example.test`,
          fullName: anonymizedAt ? 'Anonymisiert' : `Anna ${name}`,
          ...(anonymizedAt ? {} : { phone: name, role: `Ehefrau von ${name}` }),
          active: !anonymizedAt,
        },
      });
      if (!anonymizedAt) await masterDataRows(tx, ids, name, text);
      await tx.clientReminder.create({
        data: {
          id: ids.reminder,
          tenantId,
          clientId: ids.client,
          ticketNumber: ++ticketNumber,
          createdByStaff: adminId,
          dueDate: new Date('2010-05-01T00:00:00Z'),
          subject: anonymizedAt ? 'Anonymisiert' : text,
          notes: anonymizedAt ? null : text,
          discussion: { create: { tenantId, staffId: adminId, body: text } },
        },
      });
      await tx.formTemplate.create({
        data: {
          id: ids.template,
          tenantId,
          name: `Steuererklärung ${ids.template}`,
          createdByStaff: adminId,
        },
      });
      const submittedAt = new Date('2010-03-01T09:00:00Z');
      await tx.formSubmission.create({
        data: {
          id: ids.submission,
          tenantId,
          templateId: ids.template,
          clientId: ids.client,
          status: 'REVIEWED',
          // Ein Workflow-Schritt „Anforderung“ übernimmt seinen freien Titel als Namen.
          name: `Unterlagen ${name}`,
          answers: anonymizedAt ? ANONYMIZED : { bemerkung: text },
          schemaSnapshot: SCHEMA,
          submittedByContact: ids.contact,
          submittedAt,
          reviewNotes: `Rückfrage an ${name}`,
          createdByStaff: adminId,
          revisions: {
            create: [1, 2].map((sequence) => ({
              tenantId,
              sequence,
              schemaSnapshot: SCHEMA,
              answers: { bemerkung: `${text} (Fassung ${sequence})` },
              submittedAt: new Date(submittedAt.getTime() + sequence * 1000),
              submittedByContact: ids.contact,
              capturedByStaff: adminId,
            })),
          },
        },
      });
      await tx.clientConsent.create({
        data: {
          id: ids.consent,
          tenantId,
          clientId: ids.client,
          noticeVersion: 1,
          noticeSnapshot: 'Allgemeine Datenschutzhinweise',
          consents: {
            communication: { portal: true },
            thirdParties: [
              { recipient: `Bank von ${name}`, purpose: text, data: 'BWA', channel: 'E-Mail' },
            ],
            specialists: [
              { entity: `Gutachten ${name}`, service: text, accessType: '', requirements: '' },
            ],
          },
          source: 'STAFF',
          signedByName: `Anna ${name}`,
          signedByContact: ids.contact,
          note: text,
        },
      });
      await tx.riskAnalysis.create({
        data: {
          id: ids.analysis,
          tenantId,
          clientId: ids.client,
          createdById: adminId,
          sourceText: anonymizedAt ? '' : text,
          ...(anonymizedAt ? {} : { sourceDoc: { type: 'doc', content: [text] } }),
          title: `Geschäftsführergehalt ${name}`,
          textHash: 'fixture',
          katalogVersion: 'test-1',
          engineVersion: 'test-1',
          archivedAt: new Date('2010-04-01T00:00:00Z'),
          archiveBucket: 'gobd',
          archiveKey: `tenants/${tenantId}/gobd/analysen/${ids.analysis}.json`,
          markings: {
            create: [
              {
                id: ids.marking,
                tenantId,
                start: 0,
                end: 4,
                matchedText: anonymizedAt ? '' : name,
                herkunft: 'BERATER',
                begriff: `Gehalt ${name}`,
                label: name,
                kontrolle: `Beschluss mit ${name} prüfen`,
                notiz: anonymizedAt ? null : text,
              },
              {
                tenantId,
                start: 0,
                end: 4,
                matchedText: anonymizedAt ? '' : name,
                herkunft: 'WOERTLICH',
                begriff: 'verdeckte Gewinnausschüttung',
              },
            ],
          },
        },
      });
      await tx.riskResearchRequest.create({
        data: {
          id: ids.research,
          tenantId,
          analysisId: ids.analysis,
          title: `Recherche ${name}`,
          prompt: text,
          anonymizedPayload: { rechtsfrage: text },
          mapping: { '[PERSON_1]': `Anna ${name}` },
          createdById: adminId,
          results: { create: { tenantId, title: `Recherche ${name}`, body: text, source: name } },
        },
      });
      await tx.riskResearchResult.create({
        data: { tenantId, markingId: ids.marking, title: name, body: text },
      });
      await tx.workflowInstance.create({
        data: {
          id: ids.workflow,
          tenantId,
          clientId: ids.client,
          name: `Nachfolge ${name}`,
          status: 'COMPLETED',
          startedByStaff: adminId,
          notes: text,
          items: {
            create: {
              id: ids.item,
              position: 1,
              title: `Anschreiben ${name}`,
              description: text,
              notes: text,
              kind: 'CLIENT_EMAIL',
              config: { subject: text, bodyMd: text },
              comments: {
                create: { authorStaffId: adminId, authorName: 'Ada Admin', body: text },
              },
              emailRecipients: {
                create: {
                  recipientEmail: `${name}@example.test`,
                  recipientName: `Anna ${name}`,
                  subject: text,
                  bodyText: text,
                  bodyHtml: `<p>${text}</p>`,
                },
              },
              n8nDispatch: {
                create: { tenantId, actorStaffId: adminId, event: 'x', payload: { title: text } },
              },
            },
          },
        },
      });
      const request = (id: string) =>
        tx.request.create({
          data: {
            id,
            tenantId,
            clientId: ids.client,
            title: `Unterlagen ${name}`,
            description: text,
            createdByStaff: adminId,
            responses: {
              create: { authorType: 'CLIENT_CONTACT', authorId: ids.contact, message: text },
            },
            internalComments: {
              create: { authorStaffId: adminId, authorName: 'Ada Admin', body: text },
            },
          },
        });
      await request(ids.request);
    });
    return { ids, name, text };
  }

  it('entfernt den Namen aus allen behandelten Tabellen und hält die Zähler im Audit fest', async () => {
    const { ids, name } = await endedMandate();
    expect(await columnsWithoutName(name)).toEqual([]);

    expect(await confirmClientAnonymizationAction({ clientId: ids.client })).toEqual({ ok: true });

    expect(await tablesContaining(name)).toEqual({});

    const event = await owner.auditLog.findFirstOrThrow({
      where: { tenantId, action: 'client.anonymize', resourceId: ids.client },
      select: { after: true },
    });
    expect(event.after).toMatchObject({
      formSubmissionAnswersAnonymized: 1,
      formSubmissionRevisionsAnonymized: 2,
      poaSignersAnonymized: 1,
      gwgInvitesDeleted: 1,
      appointmentsAnonymized: 1,
      appointmentRequestsDeleted: 1,
      pendingBindersAnonymized: 1,
      handoversAnonymized: 1,
      remindersAnonymized: 1,
      reminderNotesAnonymized: 1,
      riskAnalysesCleared: 1,
      riskMarkingsCleared: 2,
      riskResearchRequestsAnonymized: 1,
      riskResearchResultsAnonymized: 2,
      consentsAnonymized: 1,
      workflowsAnonymized: 1,
      workflowItemsAnonymized: 1,
      workflowCommentsAnonymized: 1,
      workflowDeliveriesDeleted: 2,
      requestsAnonymized: 1,
      requestResponsesAnonymized: 1,
      requestCommentsAnonymized: 1,
    });
    expect(
      await owner.clientTaxRegistration.findFirstOrThrow({ where: { clientId: ids.client } }),
    ).toMatchObject({ stateCode: null, numberElster: null, taxOfficeCode: null });
  });

  it('ersetzt bei einem vertraulichen Mandat auch dann alles, wenn eine nicht zugeordnete Partnerin bestätigt', async () => {
    const { ids, name } = await endedMandate();
    await owner.client.update({ where: { id: ids.client }, data: { vertraulich: true } });
    await owner.tenantSetting.create({
      data: { tenantId, key: 'access', value: { clientAccessMode: 'RESTRICTED' } },
    });
    m.session = sessionFor(partnerId, ['PARTNER']);
    try {
      expect(await confirmClientAnonymizationAction({ clientId: ids.client })).toEqual({
        ok: true,
      });
    } finally {
      m.session = sessionFor(adminId, ['ADMIN']);
      await owner.tenantSetting.deleteMany({ where: { tenantId, key: 'access' } });
    }
    expect(await tablesContaining(name)).toEqual({});
  });

  it('lässt Datensätze, Nachweisfelder und die Bedeutung einer Einwilligung stehen', async () => {
    const { ids } = await endedMandate();
    expect(await confirmClientAnonymizationAction({ clientId: ids.client })).toEqual({ ok: true });

    const analysis = await owner.riskAnalysis.findUniqueOrThrow({
      where: { id: ids.analysis },
      include: { markings: { orderBy: { herkunft: 'asc' } }, researchRequests: true },
    });
    expect(analysis).toMatchObject({
      title: null,
      sourceText: '',
      textHash: 'fixture',
      archiveBucket: 'gobd',
      archiveKey: `tenants/${tenantId}/gobd/analysen/${ids.analysis}.json`,
    });
    // Der Katalogbegriff einer Engine-Markierung ist kein Freitext der Kanzlei.
    expect(analysis.markings.map((marking) => marking.begriff).sort()).toEqual([
      'Anonymisiert',
      'verdeckte Gewinnausschüttung',
    ]);
    expect(analysis.researchRequests).toEqual([
      expect.objectContaining({ title: null, prompt: null, mapping: {}, status: 'SENT' }),
    ]);

    const revisions = await owner.formSubmissionRevision.findMany({
      where: { submissionId: ids.submission },
      orderBy: { sequence: 'asc' },
    });
    expect(revisions).toEqual([
      expect.objectContaining({ sequence: 1, answers: ANONYMIZED, schemaSnapshot: SCHEMA }),
      expect.objectContaining({
        sequence: 2,
        answers: ANONYMIZED,
        submittedByContact: ids.contact,
      }),
    ]);

    const consent = await owner.clientConsent.findUniqueOrThrow({ where: { id: ids.consent } });
    expect(consent).toMatchObject({
      signedByName: 'Anonymisiert',
      note: null,
      noticeSnapshot: 'Allgemeine Datenschutzhinweise',
      consents: {
        communication: { portal: true },
        // Dass eine Übermittlung an Dritte erlaubt war, bleibt erkennbar.
        thirdParties: [{ recipient: 'Anonymisiert', purpose: '', data: '', channel: '' }],
        specialists: [{ entity: 'Anonymisiert', service: '', accessType: '', requirements: '' }],
      },
    });
  });

  it('lässt Anforderungen mit eigener Löschfrist und feste Nachweise unverändert', async () => {
    const { ids } = await endedMandate();
    const name = `Nachweis${randomUUID().slice(0, 8)}`;
    const scope = { tenantId, clientId: ids.client };
    await ohneSchutztrigger(async (tx) => {
      const request = (status: 'OPEN' | 'CLOSED') =>
        tx.request.create({
          data: {
            ...scope,
            title: `Anforderung ${name}`,
            description: name,
            status,
            closedAt: status === 'CLOSED' ? new Date() : null,
            createdByStaff: adminId,
          },
        });
      await request('CLOSED');
      await tx.clientInteraction.create({
        data: {
          ...scope,
          contactId: ids.contact,
          kind: 'FEEDBACK',
          sourceId: ids.workflow,
          requestId: (await request('OPEN')).id,
          snapshot: { version: 1, title: name },
          status: 'RESPONDED',
          response: '5',
          message: name,
          respondedAt: new Date(),
          expiresAt: new Date(),
          createdByStaff: adminId,
        },
      });
      await tx.mandateOffboarding.create({
        data: {
          ...scope,
          endDate: new Date('2010-06-30T00:00:00Z'),
          sourceHash: 'fixture',
          sourceSnapshot: { clientName: name },
          handoverNote: name,
          retentionNote: '',
          recipient: name,
          createdBy: adminId,
          completedAt: new Date('2010-06-30T10:00:00Z'),
        },
      });
    });

    expect(await confirmClientAnonymizationAction({ clientId: ids.client })).toEqual({ ok: true });

    expect(await tablesContaining(name)).toEqual({
      client_interaction: 1,
      mandate_offboarding: 1,
      request: 2,
    });
    // Ausgenommene Nachweise sind keine Reste und lösen keinen Nachlauf aus.
    const listed = await asStaff(adminId, (tx) => findAnonymizedClientsWithResidues(tx));
    expect(listed.map((item) => item.clientId)).not.toContain(ids.client);
  });

  it('bietet ein früher anonymisiertes Mandat mit Resten zum Nachlauf an und schließt ihn ab', async () => {
    const { ids, name } = await endedMandate({ anonymizedAt: new Date('2026-01-10T10:00:00Z') });
    const listed = () => asStaff(adminId, (tx) => findAnonymizedClientsWithResidues(tx));
    const before = await asStaff(adminId, (tx) => countAnonymizedClientsWithResidues(tx));

    expect(await listed()).toContainEqual(expect.objectContaining({ clientId: ids.client }));
    expect(await confirmClientAnonymizationAction({ clientId: ids.client })).toEqual({
      ok: false,
      error: 'Mandant wurde bereits anonymisiert.',
    });

    expect(await completeClientAnonymizationAction({ clientId: ids.client })).toEqual({ ok: true });

    expect(await tablesContaining(name)).toEqual({});
    expect((await listed()).map((item) => item.clientId)).not.toContain(ids.client);
    expect(await asStaff(adminId, (tx) => countAnonymizedClientsWithResidues(tx))).toBe(before - 1);
    // Der Vernichtungsvermerk des ersten Laufs bleibt; der Nachlauf hat ein eigenes Ereignis.
    expect(await owner.client.findUniqueOrThrow({ where: { id: ids.client } })).toMatchObject({
      anonymizedAt: new Date('2026-01-10T10:00:00Z'),
    });
    const events = await owner.auditLog.findMany({
      where: { tenantId, action: 'client.anonymize.followup', resourceId: ids.client },
      select: { after: true },
    });
    expect(events).toHaveLength(1);
    expect(events[0]!.after).toMatchObject({
      reminderNotesAnonymized: 1,
      formSubmissionRevisionsAnonymized: 2,
      // Schon im ersten Lauf behandelt: der Zähler nennt nur echte Änderungen.
      formSubmissionAnswersAnonymized: 1,
      remindersAnonymized: 0,
    });

    expect(await completeClientAnonymizationAction({ clientId: ids.client })).toEqual({
      ok: false,
      error: 'Es sind keine weiteren personenbezogenen Angaben zu anonymisieren.',
    });
  });

  it('lehnt den Nachlauf für nicht anonymisierte Mandate ab', async () => {
    const { ids, name } = await endedMandate();
    expect(await completeClientAnonymizationAction({ clientId: ids.client })).toEqual({
      ok: false,
      error: 'Der Mandant ist noch nicht anonymisiert.',
    });
    expect(Object.keys(await tablesContaining(name))).toContain('client_reminder_note');
  });

  /** Schon im ersten Lauf ersetzt oder nur zusammen mit anderen Spalten änderbar. */
  const FOLLOWUP_EXCLUDED = new Set([
    'client',
    'client_contact',
    'client_tax_registration',
    'power_of_attorney',
    // Wird in derselben Änderung wie signed_by_name ersetzt; dieser Name zeigt den Rest an.
    'client_consent.consents',
  ]);

  // Je Spalte einzeln: Steht nur dort noch ein Name, muss die Prüfliste das Mandat zeigen.
  it('erkennt einen Rest in jeder einzelnen Spalte des Nachlaufs', async () => {
    const { ids, name } = await endedMandate();
    expect(await confirmClientAnonymizationAction({ clientId: ids.client })).toEqual({ ok: true });
    const listed = async () =>
      (await asStaff(adminId, (tx) => findAnonymizedClientsWithResidues(tx))).some(
        (item) => item.clientId === ids.client,
      );
    expect(await listed()).toBe(false);

    const parents = Object.values(ids);
    const undetected: string[] = [];
    let probed = 0;
    for (const [table, entry] of Object.entries(CLIENT_DATA_REGISTER)) {
      if (entry.handling !== 'redacted' || FOLLOWUP_EXCLUDED.has(table)) continue;
      for (const column of entry.redacted) {
        const label = `${table}.${column}`;
        if (CANNOT_HOLD_NAME.has(label) || FOLLOWUP_EXCLUDED.has(label)) continue;
        const changed = await ohneSchutztrigger(async (tx) => {
          const [meta] = await tx.$queryRaw<{ type: string }[]>`
            SELECT udt_name AS type FROM information_schema.columns
             WHERE table_schema = 'public' AND table_name = ${table} AND column_name = ${column}`;
          const value = meta!.type === 'jsonb' ? JSON.stringify({ rest: name }) : name;
          // Bei Markierungen zuerst die der Kanzlei: Nur deren Begriff ist Freitext.
          return tx.$executeRawUnsafe(
            `UPDATE public."${table}" SET "${column}" = $1::text::${meta!.type}
              WHERE id = (SELECT t.id FROM public."${table}" t
                           WHERE EXISTS (SELECT 1 FROM jsonb_each_text(to_jsonb(t)) f
                                          WHERE f.value = ANY ($2::text[]))
                           ORDER BY (to_jsonb(t) ->> 'herkunft' = 'BERATER') DESC NULLS LAST, t.id
                           LIMIT 1)`,
            value,
            parents,
          );
        });
        expect(changed, `${label}: Zeile der Fixture`).toBe(1);
        probed += 1;
        if (!(await listed())) {
          undetected.push(label);
          continue;
        }
        expect(await completeClientAnonymizationAction({ clientId: ids.client })).toEqual({
          ok: true,
        });
        expect(await listed(), `${label} nach dem Nachlauf`).toBe(false);
      }
    }
    expect(undetected).toEqual([]);
    expect(probed).toBeGreaterThan(30);
  }, 120_000);

  // Einzelanonymisierung auf Antrag: nur ein Teilschritt (DSGVO-Konzept 4.3).
  it('schreibt beim Anonymisieren eines Kontakts keine Klardaten in das Audit-Ereignis', async () => {
    const { ids, name } = await endedMandate();
    const input = new FormData();
    input.set('contactId', ids.contact);

    expect(await anonymizeContactAction(null, input)).toMatchObject({ ok: true });

    expect(
      await owner.clientContact.findUniqueOrThrow({ where: { id: ids.contact } }),
    ).toMatchObject({ fullName: 'Anonymisiert', phone: null, role: null, active: false });
    const events = await owner.auditLog.findMany({
      where: { tenantId, action: 'dsgvo.anonymize.contact', resourceId: ids.contact },
      select: { before: true, after: true },
    });
    expect(events).toEqual([
      {
        before: { anonymized: false },
        after: { anonymized: true, anonymizedAt: expect.any(String) },
      },
    ]);
    // Verknüpfte Vorgänge bleiben und nennen die Person weiter.
    const remaining = Object.keys(await tablesContaining(name));
    expect(remaining).toEqual(expect.arrayContaining(['client_consent', 'power_of_attorney']));
    expect(remaining).not.toContain('client_contact');
    expect(remaining).not.toContain('audit_log');
  });

  describe('gleichzeitige Anlage', () => {
    const SHA = Buffer.alloc(32, 7);

    /** Dokument mit geprüfter Fassung; die Anonymisierung lässt Dokumente stehen. */
    async function unterlage(clientId: string) {
      const documentId = randomUUID();
      const documentVersionId = randomUUID();
      await ohneSchutztrigger(async (tx) => {
        await tx.document.create({
          data: {
            id: documentId,
            tenantId,
            clientId,
            title: 'Rechnung',
            classification: 'GOBD_INVOICE',
            mimeType: 'application/pdf',
          },
        });
        await tx.documentVersion.create({
          data: {
            id: documentVersionId,
            documentId,
            versionNo: 1,
            storageBucket: 'gobd',
            storageKey: `tenants/${tenantId}/gobd/${documentId}`,
            sha256: SHA,
            sizeBytes: 812n,
            scanStatus: 'CLEAN',
            scanCompletedAt: new Date(),
            createdById: adminId,
          },
        });
      });
      return { documentId, documentVersionId, sha256: SHA };
    }

    interface Anlage {
      tabelle: string;
      anlegen: (
        tx: TxClient,
        scope: { tenantId: string; clientId: string },
        d: Awaited<ReturnType<typeof unterlage>>,
        templateId: string,
      ) => Promise<{ id: string }>;
      /** Zustand nach der Anonymisierung, wenn die Zeile vorher stand. */
      danach: (id: string) => Promise<unknown>;
      erwartet: unknown;
    }
    const anlagen: Anlage[] = [
      {
        tabelle: 'form_submission',
        anlegen: (tx, scope, _d, templateId) =>
          tx.formSubmission.create({
            data: {
              ...scope,
              templateId,
              name: 'Nachzügler',
              answers: { a: 'Paula Probe' },
              createdByStaff: adminId,
            },
          }),
        danach: (id) =>
          owner.formSubmission.findUniqueOrThrow({ where: { id }, select: { answers: true } }),
        erwartet: { answers: ANONYMIZED },
      },
      {
        tabelle: 'gwg_onboarding_invite',
        anlegen: (tx, scope) =>
          tx.gwgOnboardingInvite.create({
            data: {
              ...scope,
              inviteEmail: 'paula@example.test',
              inviteName: 'Paula Probe',
              tokenHash: randomUUID(),
              expiresAt: new Date('2099-01-01T00:00:00Z'),
              boundClientRevision: 'a'.repeat(64),
              createdByStaff: adminId,
            },
          }),
        danach: (id) => owner.gwgOnboardingInvite.findUnique({ where: { id } }),
        erwartet: null,
      },
      {
        tabelle: 'tcms_document_reference',
        anlegen: (tx, scope, d) =>
          tx.tcmsDocumentReference.create({
            data: {
              ...scope,
              ...d,
              tcmsSubject: 'EXECUTION',
              tcmsExecutionId: 'durchfuehrung01',
              createdBy: adminId,
            },
          }),
        danach: (id) =>
          owner.tcmsDocumentReference.findUniqueOrThrow({ where: { id }, select: { id: true } }),
        erwartet: { id: expect.any(String) },
      },
      {
        tabelle: 'fibu_document_reference',
        anlegen: (tx, scope, d) =>
          tx.fibuDocumentReference.create({
            data: {
              ...scope,
              ...d,
              fibuSubject: 'BELEG',
              fibuBelegZweck: 'FIBU_BELEG',
              createdBy: adminId,
            },
          }),
        danach: (id) =>
          owner.fibuDocumentReference.findUniqueOrThrow({ where: { id }, select: { id: true } }),
        erwartet: { id: expect.any(String) },
      },
    ];
    const anonymisiertAm = async (clientId: string) =>
      (await owner.client.findUniqueOrThrow({ where: { id: clientId } })).anonymizedAt;

    /** Lässt erst die Anonymisierung, dann die Anlage an der Mandantenzeile warten. */
    async function anlageHinterAnonymisierung(
      clientId: string,
      anlegen: (tx: TxClient) => Promise<unknown>,
    ) {
      let ergebnisse: Promise<PromiseSettledResult<unknown>[]> | undefined;
      await owner.$transaction(
        async (tx) => {
          await tx.$queryRaw`SELECT id FROM client WHERE id = ${clientId}::uuid FOR UPDATE`;
          const aktion = confirmClientAnonymizationAction({ clientId });
          await wartetAufSperre(owner, await sitzung(tx), aktion);
          const [erste] = await owner.$queryRaw<Array<{ pid: number }>>`
            SELECT pid FROM pg_stat_activity
             WHERE ${await sitzung(tx)}::int = ANY (pg_blocking_pids(pid))`;
          const anlage = asStaff(adminId, anlegen);
          ergebnisse = Promise.allSettled([aktion, anlage]);
          // Die Anlage steht hinter der Anonymisierung an, nicht nur hinter dem Halter.
          await wartetAufSperre(owner, erste!.pid, anlage);
        },
        { timeout: 20_000 },
      );
      const [aktion, anlage] = await ergebnisse!;
      expect(aktion).toEqual({ status: 'fulfilled', value: { ok: true } });
      expect(await anonymisiertAm(clientId)).not.toBeNull();
      return anlage!;
    }

    it.each(anlagen)(
      '$tabelle: wartet auf die Anonymisierung und verklemmt sich nicht',
      async ({ anlegen }) => {
        const { ids } = await endedMandate();
        const d = await unterlage(ids.client);
        const anlage = await anlageHinterAnonymisierung(ids.client, (tx) =>
          anlegen(tx, { tenantId, clientId: ids.client }, d, ids.template),
        );
        expect(anlage).toMatchObject({ status: 'fulfilled' });
      },
    );

    it.each(anlagen)(
      '$tabelle: die Anonymisierung wartet auf die Anlage und behandelt die neue Zeile mit',
      async ({ anlegen, danach, erwartet }) => {
        const { ids } = await endedMandate();
        const d = await unterlage(ids.client);
        let aktion: ReturnType<typeof confirmClientAnonymizationAction> | undefined;
        const id = await asStaff(adminId, async (tx) => {
          const zeile = await anlegen(tx, { tenantId, clientId: ids.client }, d, ids.template);
          aktion = confirmClientAnonymizationAction({ clientId: ids.client });
          await wartetAufSperre(owner, await sitzung(tx), aktion);
          return zeile.id;
        });
        expect(await aktion).toEqual({ ok: true });
        expect(await danach(id)).toEqual(erwartet);
      },
    );

    it('legt nach der Anonymisierung keine Strukturversion mehr an', async () => {
      const { ids } = await endedMandate();
      const anlage = await anlageHinterAnonymisierung(ids.client, (tx) =>
        tx.mandateStructureVersion.create({
          data: {
            tenantId,
            clientId: ids.client,
            revision: 1,
            contentHash: 'a'.repeat(64),
            createdBy: adminId,
          },
        }),
      );
      await dbAbgewiesen(
        async () => {
          if (anlage.status === 'rejected') throw anlage.reason;
        },
        { sqlState: 'P0001', meldung: 'Invalid mandate or actor scope' },
      );
    });
  });

  describe('Schutz der Formularfassungen', () => {
    const answersOf = async (submissionId: string) =>
      (await owner.formSubmissionRevision.findMany({ where: { submissionId } })).map(
        (revision) => revision.answers,
      );

    it('verweigert das Ersetzen ohne Anonymisierungsvermerk und ohne berechtigte Rolle', async () => {
      const active = await endedMandate();
      const redacted = await endedMandate({ anonymizedAt: new Date() });
      const call = (staffId: string, clientId: string) =>
        asStaff(
          staffId,
          (tx) => tx.$queryRaw`SELECT app.anonymize_client_form_revisions(${clientId}::uuid) AS n`,
        );

      await dbAbgewiesen(call(adminId, active.ids.client), {
        sqlState: '42501',
        meldung: /not allowed/,
      });
      await dbAbgewiesen(call(clerkId, redacted.ids.client), {
        sqlState: '42501',
        meldung: /not allowed/,
      });
      for (const { ids } of [active, redacted]) {
        expect(await answersOf(ids.submission)).not.toContainEqual(ANONYMIZED);
      }
    });

    it('lässt auch dem Tabelleneigentümer nur das exakte Zielbild', async () => {
      const { ids } = await endedMandate({ anonymizedAt: new Date() });
      const change = (answers: object, extra: object = {}) =>
        owner.$transaction(async (tx) => {
          await tx.$queryRaw`SELECT set_config('app.current_tenant_id', ${tenantId}, true),
            set_config('app.current_actor_type', 'STAFF', true),
            set_config('app.current_actor_id', ${adminId}, true)`;
          await tx.formSubmissionRevision.updateMany({
            where: { submissionId: ids.submission },
            data: { answers, ...extra },
          });
        });

      await dbAbgewiesen(change({ bemerkung: 'anders' }), /immutable/);
      await dbAbgewiesen(change(ANONYMIZED, { submittedAt: new Date() }), /immutable/);
      await change(ANONYMIZED);
      expect(await answersOf(ids.submission)).toEqual([ANONYMIZED, ANONYMIZED]);
    });
  });
});
