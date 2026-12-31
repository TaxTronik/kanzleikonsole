// =============================================================================
// Fachkatalog: DSGVO-CONTACT-EXPORT-001
// Fachkatalog: ACCESS-TENANT-RLS-001
//
// Welle 15 (Folgepunkt P-11): Die DSGVO-Auskunft (Art. 15/20) erzeugt jetzt der
// Worker dsgvo-export mit buildDsgvoContactExport im SYSTEM-Kontext. Inhalt und
// Format müssen gleich bleiben. Belegt gegen PostgreSQL mit der App-Rolle:
//  (1) Für dieselbe Fixture liefert der neue Paketaufbau im SYSTEM-Kontext
//      byte-gleich dasselbe Paket wie die eingefrorene Server-Action vor
//      Welle 15 im Kontext der anfordernden ADMIN-Person (gleicher Zeitpunkt),
//      sobald die seither ergänzten Klassen und Hinweise abgezogen sind.
//  (2) Ergänzte Klassen: Mandantenpost, Bekanntgaben/Feedback, Formular- und
//      Vorgangsfassungen, weitere Anfragen, Übergaben, Planungen, Workflow-Mails.
//      Beiträge anderer Kontakte bleiben draußen.
//  (3) CONTACT_DATA_REGISTER: Jede Spalte mit Kontaktbezug ist enthalten oder mit
//      Grund ausgenommen; der Grund steht im Paket.
//  (4) dsgvo_export: Guard (offener Antrag desselben Tenants über genau diesen
//      Kontakt), Statusfolge, Unveränderlichkeit, ein aktiver Auftrag je Antrag
//      und RLS gegenüber einem fremden Tenant.
// Alle Fixtures liegen in zurückgerollten Transaktionen.
// =============================================================================
import { randomUUID } from 'node:crypto';
import { afterAll, describe, expect, it } from 'vitest';
import type { PrismaClient as GeneratedPrismaClient } from '@prisma/client';

import { PrismaClient } from '../prisma-client';
import { createPostgresAdapter, optionalDatabaseUrl } from '../prisma-adapter';
import type { TxClient } from '../tenant-context';
import {
  buildDsgvoContactExport,
  CONTACT_DATA_REGISTER,
  CONTACT_EXPORT_EXCLUSIONS,
  serializeDsgvoExport,
} from '../dsgvo-contact-export';
import { readPrivacyConfigTx, renderPrivacyNotice } from '../privacy-notice';
import { createVerifiedLegalEntityGwgFixture } from '../testing/gwg-fixture';
import { dbAbgewiesen } from '../testing/db-fehler';

const hasDatabase = Boolean(process.env['DATABASE_URL'] && process.env['DATABASE_APP_URL']);
if (process.env['CI'] === 'true' && !hasDatabase) {
  throw new Error('DSGVO-Auskunft braucht DATABASE_URL und DATABASE_APP_URL in CI.');
}
const describeWithDatabase = hasDatabase ? describe : describe.skip;

const db = new PrismaClient({
  adapter: createPostgresAdapter(optionalDatabaseUrl(process.env['DATABASE_URL'])),
});
afterAll(() => db.$disconnect());

const ROLLBACK = new Error('rollback');

async function inRollback(work: (tx: TxClient) => Promise<void>): Promise<void> {
  try {
    await db.$transaction(
      async (tx) => {
        await work(tx);
        throw ROLLBACK;
      },
      { timeout: 60_000, maxWait: 10_000 },
    );
  } catch (error) {
    if (error === ROLLBACK) return;
    throw error;
  }
  throw new Error('Fixture-Transaktion wurde nicht zurückgerollt.');
}

async function asApp(tx: TxClient, tenantId: string, actorId: string, actorType: string) {
  await tx.$executeRawUnsafe('SET LOCAL ROLE taxtronik_app');
  await tx.$queryRaw`
    SELECT set_config('app.current_tenant_id', ${tenantId}, true),
           set_config('app.current_actor_id', ${actorId}, true),
           set_config('app.current_actor_type', ${actorType}, true)
  `;
}

/**
 * Eingefrorene Fassung vor Welle 15: Paketaufbau aus exportContactDataAction
 * (apps/web/src/app/staff/(protected)/admin/dsgvo/actions.ts, Stand c1d0b66),
 * wörtlich bis auf Eingabeobjekt, Fehlerklasse und den übergebenen Zeitpunkt.
 */
async function formerActionPackage(
  tx: TxClient,
  input: {
    tenantId: string;
    requestId: string;
    contactId: string;
    staffId: string;
    generatedAt: Date;
  },
) {
  const { tenantId } = input;
  const request = await tx.dsgvoRequest.findFirst({
    where: {
      id: input.requestId,
      tenantId,
      subjectType: 'CLIENT_CONTACT',
      subjectRefId: input.contactId,
      type: { in: ['ACCESS', 'PORTABILITY'] },
      status: { in: ['RECEIVED', 'IN_PROGRESS'] },
    },
  });
  if (!request) throw new Error('Passender offener DSGVO-Antrag nicht gefunden.');

  const contact = await tx.clientContact.findUnique({
    where: { id: input.contactId },
    include: { client: { select: { id: true, name: true } } },
  });
  if (!contact) throw new Error('Kontakt nicht gefunden.');

  // Alle Vorgänge dieser Person sammeln
  const responses = await tx.requestResponse.findMany({
    where: { authorType: 'CLIENT_CONTACT', authorId: input.contactId },
    select: {
      id: true,
      requestId: true,
      message: true,
      createdAt: true,
      request: { select: { title: true } },
    },
  });
  // N-7: Auskunftsanspruch nach Art. 15 DSGVO bezieht sich auf
  // personenbezogene Daten DES ANTRAGSTELLERS — nicht auf alle Dokumente
  // seines Mandanten. Bei einem Mandanten mit mehreren Kontakten bekäme
  // sonst jeder Kontakt im Export Metadaten von Dokumenten anderer
  // Personen.
  //
  // Wir filtern auf Dokumente, die im Audit-Trail eine Aktion DIESES
  // Kontakts haben (Upload via Portal, Antwort mit Anhang etc.) — das
  // ist die einzige zuverlässige Verknüpfung „Kontakt ↔ Dokument" im
  // Schema (Document.ownerStaffId zeigt auf Staff, nicht Contact).
  const auditDocs = await tx.auditLog.findMany({
    where: {
      tenantId,
      actorType: 'CLIENT_CONTACT',
      actorId: input.contactId,
      resourceType: 'document',
    },
    select: { resourceId: true },
    distinct: ['resourceId'],
  });
  const docIds = auditDocs
    .map((a) => a.resourceId)
    .filter((id): id is string => typeof id === 'string');
  const documents = docIds.length
    ? await tx.document.findMany({
        where: { id: { in: docIds } },
        select: { id: true, title: true, classification: true, createdAt: true },
      })
    : [];
  const magicLinks = await tx.magicLink.findMany({
    where: {
      tenantId,
      OR: [{ contactId: input.contactId }, { contactId: null, email: contact.email }],
    },
    select: {
      id: true,
      email: true,
      expiresAt: true,
      consumedAt: true,
      createdAt: true,
    },
  });

  // Art. 15/20: weitere Datenklassen mit Personenbezug des Antragstellers.
  // Verknüpfungs-Heuristiken (kommentiert, weil das Schema nicht überall
  // einen Kontakt-FK hat):
  //  - power_of_attorney: signerContactId (FK) ODER signerEmail-Match
  //    (citext → case-insensitiv) — Vollmachten tragen Name/E-Mail/IP
  //    des Unterzeichners.
  //  - appointment_request: createdByContact (FK).
  //  - form_submission: submittedByContact (FK); answers sind die von der
  //    Person selbst eingegebenen Daten (Art.-20-relevant).
  //  - phone_note: KEIN Kontakt-FK im Schema → Heuristik „gleicher Mandant
  //    + Anrufername == Kontaktname (case-insensitiv)". Kann Namens-
  //    gleiche Dritte treffen bzw. abweichende Schreibweisen verfehlen —
  //    der Sachbearbeiter prüft den Export vor Herausgabe ohnehin.
  const [
    powersOfAttorney,
    appointmentRequests,
    formSubmissions,
    phoneNotes,
    consents,
    masterChangeRequests,
    auditEntries,
    providers,
    tenant,
    privacyConfig,
  ] = await Promise.all([
    tx.powerOfAttorney.findMany({
      where: {
        OR: [{ signerContactId: input.contactId }, { signerEmail: contact.email }],
      },
      select: {
        id: true,
        subject: true,
        scope: true,
        status: true,
        signerName: true,
        signerEmail: true,
        signedAt: true,
        signedByIp: true,
        validFrom: true,
        validUntil: true,
      },
    }),
    tx.appointmentRequest.findMany({
      where: { createdByContact: input.contactId },
      select: {
        id: true,
        subject: true,
        notes: true,
        status: true,
        createdAt: true,
        decidedAt: true,
      },
    }),
    tx.formSubmission.findMany({
      where: { submittedByContact: input.contactId },
      select: {
        id: true,
        name: true,
        status: true,
        answers: true,
        submittedAt: true,
      },
    }),
    tx.phoneNote.findMany({
      where: {
        clientId: contact.clientId,
        callerName: { equals: contact.fullName, mode: 'insensitive' },
      },
      select: {
        id: true,
        subject: true,
        body: true,
        callerName: true,
        callerPhone: true,
        createdAt: true,
      },
    }),
    tx.clientConsent.findMany({
      where: { signedByContact: input.contactId },
      select: {
        id: true,
        noticeVersion: true,
        noticeSnapshot: true,
        consents: true,
        source: true,
        signedByName: true,
        isRevocation: true,
        note: true,
        createdAt: true,
      },
      orderBy: { createdAt: 'asc' },
    }),
    tx.clientMasterChangeRequest.findMany({
      where: { contactId: input.contactId },
      select: {
        id: true,
        fields: true,
        note: true,
        status: true,
        createdAt: true,
        decidedAt: true,
        decisionNote: true,
      },
      orderBy: { createdAt: 'asc' },
    }),
    tx.auditLog.findMany({
      where: {
        tenantId,
        OR: [
          { actorType: 'CLIENT_CONTACT', actorId: input.contactId },
          { resourceType: 'client_contact', resourceId: input.contactId },
        ],
      },
      select: {
        id: true,
        occurredAt: true,
        actorType: true,
        actorId: true,
        action: true,
        resourceType: true,
        resourceId: true,
        before: true,
        after: true,
        ip: true,
        userAgent: true,
      },
      orderBy: { id: 'asc' },
    }),
    tx.serviceProvider.findMany({
      where: { tenantId, hasDataAccess: true },
      select: { name: true, category: true },
      orderBy: { name: 'asc' },
    }),
    tx.tenant.findUnique({ where: { id: tenantId }, select: { name: true } }),
    readPrivacyConfigTx(tx, tenantId),
  ]);

  const privacyNotice = renderPrivacyNotice({
    kanzleiName: tenant?.name ?? 'Kanzlei',
    config: privacyConfig,
    providers,
  });
  const generatedAt = input.generatedAt; // eingefroren: vorher new Date()
  const exportData = {
    request: {
      id: request.id,
      type: request.type,
      receivedAt: request.receivedAt,
      subjectName: request.subjectName,
      subjectEmail: request.subjectEmail,
    },
    contact: {
      id: contact.id,
      email: contact.email,
      fullName: contact.fullName,
      phone: contact.phone,
      role: contact.role,
      notificationsEnabled: contact.notificationsEnabled,
      client: { id: contact.client.id, name: contact.client.name },
      createdAt: contact.createdAt,
      updatedAt: contact.updatedAt,
      lastLoginAt: contact.lastLoginAt,
      active: contact.active,
    },
    interactions: {
      requestResponses: responses,
      // Nur Dokumente, die über einen personenbezogenen Audit-Akteur
      // direkt mit diesem Kontakt verbunden sind — nie pauschal die ganze
      // Mandantenakte mit Daten Dritter.
      documentsActedOnByContact: documents,
      magicLinks,
      powersOfAttorney,
      appointmentRequests,
      formSubmissions,
      consents,
      masterChangeRequests,
      // Heuristik: gleicher Mandant + Anrufername == Kontaktname. Muss vor
      // Herausgabe personell auf Fehlzuordnungen geprüft werden.
      phoneNotes,
    },
    auditTrail: auditEntries.map((entry) => ({
      ...entry,
      id: entry.id.toString(),
    })),
    processingInformation: {
      purposes: [
        'Mandatsanbahnung und -bearbeitung',
        'Kommunikation und Dokumentenaustausch',
        'Erfüllung steuer-, berufs- und geldwäscherechtlicher Pflichten',
        'Abrechnung, Forderungsmanagement, IT-Sicherheit und Rechtsverteidigung',
      ],
      dataCategories: [
        'Stamm-, Identifikations- und Kontaktdaten',
        'Kommunikations-, Formular- und Portaldaten',
        'Mandats-, Vollmachts-, Dokument- und Abrechnungsmetadaten',
        'Technische Nachweisdaten wie Zeitstempel, IP-Adresse und User-Agent',
      ],
      recipientCategories: [
        'Finanzbehörden, Sozialversicherungsträger, Gerichte und sonstige mandatsbezogene Stellen',
        'Zur Verschwiegenheit verpflichtete Kanzleimitarbeiter und Berufsträger',
        ...providers.map((provider) => `${provider.name} (${provider.category})`),
      ],
      source:
        'Direkt von der betroffenen Person, vom vertretenen Mandanten sowie aus mandatsbezogenen Vorgängen und gesetzlichen Quellen.',
      retention:
        'Je Datenklasse nach Mandats-, Steuer-, Handels-, Berufs- und GwG-Aufbewahrung; Einschränkung oder Löschung nach Wegfall sämtlicher Zwecke und Pflichten.',
      automatedDecisionMaking: false,
      privacyNoticeSnapshot: privacyNotice,
      privacyContact: privacyConfig.privacyContact,
      supervisoryAuthority: privacyConfig.supervisoryAuthority,
    },
    coverage: {
      automaticLinks:
        'Der Export enthält sicher bzw. heuristisch mit diesem Kontakt verknüpfte Systemdaten.',
      manualReviewRequired: [
        'Telefonnotizen auf Namensgleichheit und mögliche Daten Dritter prüfen.',
        'Dokumentinhalte, Freitexte und Alt-/Importdaten auf weitere personenbezogene Angaben prüfen.',
        'Rechtsgrundlagen, Empfänger und konkrete Aufbewahrungsfristen fallbezogen ergänzen.',
        'Vor Herausgabe Daten Dritter schwärzen und Identität des Antragstellers prüfen.',
      ],
    },
    exportedAt: generatedAt.toISOString(),
    exportedBy: input.staffId,
  };
  return exportData;
}

/** Klassen und Hinweise, die das Paket seit Welle 15 zusätzlich enthält. */
const ADDED_INTERACTIONS = [
  'portalThreads',
  'clientInteractions',
  'formSubmissionRevisions',
  'assistanceCases',
  'otherDsgvoRequests',
  'handoverNotices',
  'bwaPlans',
  'workflowEmails',
  'loginLinkRequests',
] as const;
const FORMER_REVIEW_HINTS = 4;

/** Das Paket ohne die ergänzten Klassen, in unveränderter Schlüsselreihenfolge. */
function withoutAddedClasses(exportData: Record<string, unknown>) {
  const pkg = structuredClone(exportData) as {
    contact: Record<string, unknown>;
    interactions: Record<string, unknown>;
    coverage: { manualReviewRequired: string[]; notIncluded?: unknown };
  };
  delete pkg.contact['displaySettings'];
  for (const key of ADDED_INTERACTIONS) delete pkg.interactions[key];
  pkg.coverage.manualReviewRequired = pkg.coverage.manualReviewRequired.slice(
    0,
    FORMER_REVIEW_HINTS,
  );
  delete pkg.coverage.notIncluded;
  return pkg;
}

interface Fixture {
  tenantId: string;
  adminId: string;
  clientId: string;
  contactId: string;
  requestId: string;
}

async function fixture(tx: TxClient, label = 'a'): Promise<Fixture> {
  const seed = `${label}-${Date.now()}-${randomUUID().slice(0, 8)}`;
  const tenantId = (
    await tx.tenant.create({ data: { slug: `w15-dsgvo-${seed}`, name: `Kanzlei ${label}` } })
  ).id;
  const adminId = (
    await tx.staffUser.create({
      data: {
        tenantId,
        email: `admin-${seed}@example.test`,
        fullName: 'Welle 15 Admin',
        passwordHash: 'synthetic',
        roles: { create: { role: 'ADMIN' } },
      },
    })
  ).id;
  const clientId = (
    await tx.client.create({
      data: { tenantId, kind: 'JURPERS', name: `Muster GmbH ${label}`, allowActive: false },
    })
  ).id;
  const inTransaction = { $transaction: (fn: (t: TxClient) => unknown) => fn(tx) };
  await createVerifiedLegalEntityGwgFixture(inTransaction as unknown as GeneratedPrismaClient, {
    tenantId,
    clientId,
    verifiedBy: adminId,
    registerNumber: `HRB W15 ${seed}`,
  });
  await tx.client.update({ where: { id: clientId }, data: { allowActive: true } });
  const contact = await tx.clientContact.create({
    data: {
      tenantId,
      clientId,
      email: `kontakt-${seed}@example.test`,
      fullName: 'Erika Mustermann',
      phone: '+49 30 123',
      role: 'Geschäftsführerin',
    },
  });
  const request = await tx.request.create({
    data: {
      tenantId,
      clientId,
      title: 'Unterlagen Jahresabschluss',
      description: 'Bitte Belege hochladen.',
      createdByStaff: adminId,
    },
  });
  await tx.requestResponse.create({
    data: {
      requestId: request.id,
      authorType: 'CLIENT_CONTACT',
      authorId: contact.id,
      message: 'Anbei die Belege.',
    },
  });
  const document = await tx.document.create({
    data: {
      tenantId,
      clientId,
      title: 'Kontoauszug',
      classification: 'GENERAL',
      mimeType: 'application/pdf',
      sharedWithClientAt: new Date('2026-07-01T08:00:00Z'),
    },
  });
  // Audit-Ausschnitt: Aktion des Kontakts an einem Dokument und am Kontakt selbst.
  for (const [actorType, actorId, resourceType, resourceId, action] of [
    ['CLIENT_CONTACT', contact.id, 'document', document.id, 'document.upload'],
    ['STAFF', adminId, 'client_contact', contact.id, 'client_contact.update'],
  ] as const) {
    await tx.$executeRaw`
      INSERT INTO audit_log (tenant_id, actor_type, actor_id, action, resource_type, resource_id, after, ip, user_agent, prev_hash, this_hash)
      VALUES (${tenantId}::uuid, ${actorType}::audit_actor_type, ${actorId}::uuid, ${action}, ${resourceType}, ${resourceId},
              ${JSON.stringify({ note: 'w15' })}::jsonb, '192.0.2.7'::inet, 'vitest',
              -- Je Zeile ein eigener Vorgänger: (tenant_id, prev_hash) ist eindeutig (AUDIT-HASH-CHAIN-001).
              ${Buffer.from(`prev:${action}`)}, ${Buffer.from(`this:${action}`)})
    `;
  }
  await tx.magicLink.create({
    data: {
      tenantId,
      contactId: contact.id,
      email: contact.email,
      tokenHash: `w15-${seed}`,
      expiresAt: new Date('2026-11-01T00:00:00Z'),
    },
  });
  await tx.phoneNote.create({
    data: {
      tenantId,
      clientId,
      callerName: 'erika mustermann',
      callerPhone: '+49 30 123',
      subject: 'Rückruf',
      body: 'Bitte zurückrufen.',
      takenByStaff: adminId,
    },
  });
  await tx.serviceProvider.create({
    data: { tenantId, name: 'Rechenzentrum Muster', category: 'Hosting', hasDataAccess: true },
  });
  await tx.tenantSetting.create({
    data: {
      tenantId,
      key: 'privacy.notice',
      value: {
        responsibleBody: 'Kanzlei Muster, Musterstraße 1',
        supervisoryAuthority: 'HBDI Wiesbaden',
        privacyContact: 'datenschutz@kanzlei.example',
      },
    },
  });
  const dsgvo = await tx.dsgvoRequest.create({
    data: {
      tenantId,
      type: 'ACCESS',
      subjectType: 'CLIENT_CONTACT',
      subjectRefId: contact.id,
      subjectEmail: contact.email,
      subjectName: contact.fullName,
      description: 'Auskunft nach Art. 15 DSGVO',
      receivedAt: new Date('2026-10-01T00:00:00Z'),
      dueDate: new Date('2026-11-01T00:00:00Z'),
      createdByStaff: adminId,
    },
  });
  return { tenantId, adminId, clientId, contactId: contact.id, requestId: dsgvo.id };
}

/**
 * Datensätze der ergänzten Klassen: eigene und fremde Beiträge in der
 * Mandantenpost, dazu je ein Vorgang der übrigen Klassen. Die Schutztrigger der
 * Fachabläufe sind hier nicht Gegenstand (session_replication_role).
 */
async function addedClassesFixture(tx: TxClient, f: Fixture) {
  const { tenantId, adminId, clientId, contactId } = f;
  const scope = { tenantId, clientId };
  const day = new Date('2026-09-15T08:00:00Z');
  await tx.$executeRawUnsafe('SET LOCAL session_replication_role = replica');
  const otherContactId = (
    await tx.clientContact.create({
      data: { ...scope, email: `zweite-${randomUUID()}@example.test`, fullName: 'Max Beispiel' },
    })
  ).id;

  const batch = await tx.portalInboxUploadBatch.create({
    data: { ...scope, createdByContactId: contactId, purpose: 'NEW_THREAD' },
  });
  const thread = (createdByContactId: string, subject: string, hour = 0) => {
    const createdAt = new Date(day.getTime() + hour * 3_600_000);
    return tx.portalInboxThread.create({
      data: { ...scope, createdByContactId, subject, createdAt, lastMessageAt: createdAt },
    });
  };
  const own = await thread(contactId, 'Eigenes Gespräch');
  const joined = await thread(otherContactId, 'Gemeinsames Gespräch', 1);
  const foreign = await thread(otherContactId, 'Fremdes Gespräch');
  const message = (
    threadId: string,
    authorType: 'CLIENT_CONTACT' | 'STAFF',
    authorId: string,
    body: string,
    minute: number,
  ) =>
    tx.portalInboxMessage.create({
      data: {
        ...scope,
        threadId,
        authorType,
        authorId,
        body,
        clientMutationId: randomUUID(),
        createdAt: new Date(day.getTime() + minute * 60_000),
      },
    });
  const first = await message(own.id, 'CLIENT_CONTACT', contactId, 'Meine Frage', 0);
  await message(own.id, 'STAFF', adminId, 'Antwort der Kanzlei', 1);
  await message(own.id, 'CLIENT_CONTACT', otherContactId, 'Fremder Beitrag', 2);
  await message(joined.id, 'CLIENT_CONTACT', otherContactId, 'Fremde Frage', 0);
  await message(joined.id, 'STAFF', adminId, 'Antwort an die andere Person', 1);
  await message(joined.id, 'CLIENT_CONTACT', contactId, 'Mein Nachtrag', 2);
  await message(foreign.id, 'CLIENT_CONTACT', otherContactId, 'Ganz fremd', 0);
  const attachment = (messageId: string | null, originalName: string, position: number) =>
    tx.portalInboxAttachment.create({
      data: {
        ...scope,
        batchId: batch.id,
        messageId,
        originalName,
        mimeType: 'application/pdf',
        storageBucket: 'general',
        storageKey: `tenants/${tenantId}/none/geheimer-schluessel/${randomUUID()}`,
        sha256: new Uint8Array(32).fill(3),
        sizeBytes: 2048n,
        position,
      },
    });
  await attachment(first.id, 'Beleg.pdf', 0);
  await attachment(null, 'Entwurf.pdf', 1);
  await tx.portalInboxRead.create({ data: { ...scope, threadId: own.id, contactId } });

  const interaction = async (forContact: string, message: string) => {
    const request = await tx.request.create({
      data: { ...scope, title: 'Bescheid', description: 'x', createdByStaff: adminId },
    });
    await tx.clientInteraction.create({
      data: {
        ...scope,
        contactId: forContact,
        kind: 'NOTICE',
        sourceId: randomUUID(),
        requestId: request.id,
        snapshot: { title: 'Einkommensteuerbescheid 2025' },
        status: 'RESPONDED',
        response: 'NO_OBJECTIONS',
        message,
        respondedAt: day,
        expiresAt: new Date('2026-10-15T08:00:00Z'),
        createdByStaff: adminId,
      },
    });
  };
  await interaction(contactId, 'Bitte so belassen');
  await interaction(otherContactId, 'Fremde Rückmeldung');

  const template = await tx.formTemplate.create({
    data: { tenantId, name: `Vorlage ${randomUUID()}`, createdByStaff: adminId },
  });
  const submission = await tx.formSubmission.create({
    data: {
      ...scope,
      templateId: template.id,
      name: 'Stammdaten',
      answers: { wohnort: 'Neu' },
      submittedByContact: contactId,
      submittedAt: day,
      createdByStaff: adminId,
    },
  });
  const revision = (submittedByContact: string, sequence: number, wohnort: string) =>
    tx.formSubmissionRevision.create({
      data: {
        tenantId,
        submissionId: submission.id,
        sequence,
        schemaSnapshot: {},
        answers: { wohnort },
        submittedAt: new Date(day.getTime() + sequence * 1000),
        submittedByContact,
        capturedByStaff: adminId,
      },
    });
  await revision(contactId, 1, 'Alt');
  await revision(otherContactId, 2, 'Fremde Fassung');

  const assistance = await tx.clientAssistanceCase.create({
    data: {
      ...scope,
      kind: 'BEWIRTUNG',
      title: 'Bewirtung September',
      schemaSnapshot: {},
      // Aktueller Stand nach einer späteren Bearbeitung durch jemand anderen.
      answers: { anlass: 'Fremde Bearbeitung' },
      revision: 3,
      status: 'SUBMITTED',
      submittedByContact: contactId,
    },
  });
  const assistanceRevision = (actorType: string, actorId: string, revision: number) =>
    tx.clientAssistanceRevision.create({
      data: {
        caseId: assistance.id,
        revision,
        answers: { anlass: `Fassung ${revision}` },
        status: 'DRAFT',
        actorType,
        actorId,
      },
    });
  await assistanceRevision('CLIENT_CONTACT', contactId, 1);
  await assistanceRevision('STAFF', adminId, 2);

  await tx.dsgvoRequest.create({
    data: {
      tenantId,
      type: 'RECTIFICATION',
      status: 'IN_PROGRESS',
      subjectType: 'CLIENT_CONTACT',
      subjectRefId: contactId,
      subjectEmail: 'frueher@example.test',
      subjectName: 'Erika Mustermann',
      description: 'Bitte Anschrift berichtigen',
      receivedAt: new Date('2026-05-04T00:00:00Z'),
      createdByStaff: adminId,
    },
  });
  const { email } = await tx.clientContact.findUniqueOrThrow({
    where: { id: contactId },
    select: { email: true },
  });
  await tx.clientHandover.createMany({
    data: [
      {
        ...scope,
        label: 'Ordner 2025',
        createdByStaff: adminId,
        notifiedContactEmail: email.toUpperCase(),
      },
      {
        ...scope,
        label: 'Fremder Ordner',
        createdByStaff: adminId,
        notifiedContactEmail: 'andere@example.test',
      },
    ],
  });
  await tx.bwaPlan.createMany({
    data: [
      {
        ...scope,
        name: 'Plan 2027',
        year: 2027,
        createdBy: contactId,
        createdByType: 'CLIENT_CONTACT',
      },
      {
        ...scope,
        name: 'Plan der Kanzlei',
        year: 2027,
        createdBy: adminId,
        createdByType: 'STAFF',
      },
    ],
  });
  const workflow = await tx.workflowInstance.create({
    data: { ...scope, name: 'Jahresabschluss', startedByStaff: adminId },
  });
  const step = await tx.workflowItem.create({
    data: { instanceId: workflow.id, position: 1, title: 'Unterlagen anfordern' },
  });
  await tx.workflowEmailRecipient.createMany({
    data: [
      { itemId: step.id, recipientEmail: email, recipientName: 'Erika Mustermann' },
      { itemId: step.id, recipientEmail: 'andere@example.test', recipientName: 'Max Beispiel' },
    ].map((recipient) => ({
      ...recipient,
      subject: `Unterlagen für ${recipient.recipientName}`,
      bodyText: 'Bitte Unterlagen einreichen.',
      bodyHtml: '<p>Bitte Unterlagen einreichen.</p>',
    })),
  });
  await tx.$executeRawUnsafe('SET LOCAL session_replication_role = origin');
  return { otherContactId, assistanceCaseId: assistance.id };
}

const buildInput = (f: Fixture) => ({
  tenantId: f.tenantId,
  requestId: f.requestId,
  contactId: f.contactId,
  exportedBy: f.adminId,
  generatedAt: new Date('2026-10-12T09:30:00.000Z'),
});

describeWithDatabase('Welle 15: DSGVO-Auskunft im Worker (P-11)', () => {
  it('liefert die bisherigen Klassen im SYSTEM-Kontext byte-gleich zur früheren Server-Action', async () => {
    await inRollback(async (tx) => {
      const f = await fixture(tx);
      const generatedAt = new Date('2026-10-12T09:30:00.000Z');
      const input = {
        tenantId: f.tenantId,
        requestId: f.requestId,
        contactId: f.contactId,
        generatedAt,
      };

      await asApp(tx, f.tenantId, f.adminId, 'STAFF');
      const before = serializeDsgvoExport(
        await formerActionPackage(tx, { ...input, staffId: f.adminId }),
      );
      await asApp(tx, f.tenantId, '', 'SYSTEM');
      const built = await buildDsgvoContactExport(tx, { ...input, exportedBy: f.adminId });
      const after = serializeDsgvoExport(withoutAddedClasses(built.exportData));
      await tx.$executeRawUnsafe('RESET ROLE');

      expect(after.serialized).toBe(before.serialized);
      expect(after.sha256.equals(before.sha256)).toBe(true);
      expect(built.contact.id).toBe(f.contactId);
      // Die Fixture deckt die Datenklassen tatsächlich ab.
      const pkg = JSON.parse(after.serialized) as {
        interactions: Record<string, unknown[]>;
        auditTrail: unknown[];
        processingInformation: { recipientCategories: string[]; privacyNoticeSnapshot: string };
      };
      expect(pkg.interactions['requestResponses']).toHaveLength(1);
      expect(pkg.interactions['documentsActedOnByContact']).toHaveLength(1);
      expect(pkg.interactions['magicLinks']).toHaveLength(1);
      expect(pkg.interactions['phoneNotes']).toHaveLength(1);
      expect(pkg.auditTrail).toHaveLength(2);
      expect(pkg.processingInformation.recipientCategories).toContain(
        'Rechenzentrum Muster (Hosting)',
      );
      expect(pkg.processingInformation.privacyNoticeSnapshot).toContain('Kanzlei Muster');
    });
  }, 60_000);

  it('enthält Mandantenpost, Bekanntgaben, Fassungen und übrige eigene Vorgänge ohne Beiträge anderer Kontakte', async () => {
    await inRollback(async (tx) => {
      const f = await fixture(tx);
      await addedClassesFixture(tx, f);
      await asApp(tx, f.tenantId, '', 'SYSTEM');
      const built = await buildDsgvoContactExport(tx, buildInput(f));
      const { serialized } = serializeDsgvoExport(built.exportData);
      await tx.$executeRawUnsafe('RESET ROLE');

      const pkg = JSON.parse(serialized) as {
        contact: Record<string, unknown>;
        interactions: Record<(typeof ADDED_INTERACTIONS)[number], Record<string, unknown>[]>;
      };
      const { interactions } = pkg;
      expect(interactions.portalThreads).toMatchObject([
        {
          subject: 'Eigenes Gespräch',
          startedByContact: true,
          messages: [
            {
              author: 'CLIENT_CONTACT',
              body: 'Meine Frage',
              attachments: [{ originalName: 'Beleg.pdf', sizeBytes: 2048 }],
            },
            { author: 'STAFF', body: 'Antwort der Kanzlei', attachments: [] },
          ],
        },
        {
          subject: 'Gemeinsames Gespräch',
          startedByContact: false,
          messages: [{ author: 'CLIENT_CONTACT', body: 'Mein Nachtrag' }],
        },
      ]);
      expect(interactions.clientInteractions).toMatchObject([
        {
          kind: 'NOTICE',
          response: 'NO_OBJECTIONS',
          message: 'Bitte so belassen',
          snapshot: { title: 'Einkommensteuerbescheid 2025' },
        },
      ]);
      expect(interactions.formSubmissionRevisions).toMatchObject([{ answers: { wohnort: 'Alt' } }]);
      expect(interactions.assistanceCases).toMatchObject([
        {
          title: 'Bewirtung September',
          ownRevisions: [{ revision: 1, answers: { anlass: 'Fassung 1' } }],
        },
      ]);
      expect(interactions.otherDsgvoRequests).toMatchObject([
        { type: 'RECTIFICATION', description: 'Bitte Anschrift berichtigen' },
      ]);
      expect(interactions.handoverNotices).toMatchObject([{ label: 'Ordner 2025' }]);
      expect(interactions.bwaPlans).toMatchObject([{ name: 'Plan 2027' }]);
      expect(interactions.workflowEmails).toMatchObject([
        { subject: 'Unterlagen für Erika Mustermann', bodyText: 'Bitte Unterlagen einreichen.' },
      ]);
      expect(pkg.contact['displaySettings']).toEqual({
        accessibleDisplay: false,
        fontSize: 'large',
        spacing: 'relaxed',
        contrast: 'strong',
        reduceMotion: true,
      });

      // Beiträge anderer Personen, nicht abgesendete Uploads und Speicherinterna.
      for (const foreign of ['remde', 'fremd', 'andere Person', 'Max Beispiel', 'Plan der Kanzlei'])
        expect(serialized).not.toContain(foreign);
      expect(serialized).not.toContain('Entwurf.pdf');
      expect(serialized).not.toContain('geheimer-schluessel');
    });
  }, 60_000);

  // Vollprüfung 2026-12-21 (M105, Folgefund): „_“ und „%“ sind in der Suche der
  // Datenbank Platzhalter; „anna_muster@…“ traf auch „anna.muster@…“.
  it('ordnet Übergaben und Telefonnotizen nur wörtlich gleichen Angaben zu', async () => {
    await inRollback(async (tx) => {
      const f = await fixture(tx);
      const scope = { tenantId: f.tenantId, clientId: f.clientId };
      const domain = `${randomUUID()}.example.test`;
      await tx.clientContact.update({
        where: { id: f.contactId },
        data: { email: `anna_muster@${domain}`, fullName: 'Anna_Muster' },
      });
      await tx.clientHandover.createMany({
        data: ['anna_muster', 'ANNA_MUSTER', 'anna.muster'].map((local) => ({
          ...scope,
          label: local,
          createdByStaff: f.adminId,
          notifiedContactEmail: `${local}@${domain}`,
        })),
      });
      await tx.phoneNote.createMany({
        data: ['anna_muster', 'Anna Muster'].map((callerName) => ({
          ...scope,
          callerName,
          subject: callerName,
          body: 'Bitte zurückrufen.',
          takenByStaff: f.adminId,
        })),
      });
      await asApp(tx, f.tenantId, '', 'SYSTEM');
      const built = await buildDsgvoContactExport(tx, buildInput(f));
      const { serialized } = serializeDsgvoExport(built.exportData);
      await tx.$executeRawUnsafe('RESET ROLE');
      const { interactions } = JSON.parse(serialized) as {
        interactions: {
          handoverNotices: Array<{ label: string }>;
          phoneNotes: Array<{ subject: string }>;
        };
      };
      expect(interactions.handoverNotices.map(({ label }) => label).sort()).toEqual([
        'ANNA_MUSTER',
        'anna_muster',
      ]);
      expect(interactions.phoneNotes.map(({ subject }) => subject)).toEqual(['anna_muster']);
    });
  }, 60_000);

  it('nennt ausgenommene Daten mit Grund und verlangt die Prüfung der Auditdaten', async () => {
    await inRollback(async (tx) => {
      const f = await fixture(tx);
      await asApp(tx, f.tenantId, '', 'SYSTEM');
      const built = await buildDsgvoContactExport(tx, buildInput(f));
      await tx.$executeRawUnsafe('RESET ROLE');
      const pkg = JSON.parse(serializeDsgvoExport(built.exportData).serialized) as {
        auditTrail: Record<string, unknown>[];
        coverage: {
          manualReviewRequired: string[];
          notIncluded: { data: string; reason: string }[];
        };
      };

      // Die Audit-Einträge liegen im Paket, auch die von Mitarbeitenden am Kontakt.
      expect(pkg.auditTrail).toContainEqual(
        expect.objectContaining({
          actorType: 'STAFF',
          actorId: f.adminId,
          ip: '192.0.2.7',
          userAgent: 'vitest',
        }),
      );
      const auditHint = pkg.coverage.manualReviewRequired.find((hint) =>
        hint.includes('auditTrail'),
      );
      for (const term of ['IP-Adressen', 'User-Agent', 'Akteur-IDs', 'Mitarbeitende'])
        expect(auditHint).toContain(term);

      expect(pkg.coverage.notIncluded).toEqual(
        Object.values(CONTACT_EXPORT_EXCLUSIONS).map(({ data, reason }) => ({ data, reason })),
      );
      const excluded = pkg.coverage.notIncluded.map((entry) => entry.data).join('\n');
      for (const term of [
        'Lesestände',
        'Uploadentwürfe',
        'TCMS-Portalmeldungen',
        'Lohn',
        'Nachrichten anderer Kontakte',
        'Antworten der Kanzlei an sie',
        'Formularentwürfe',
      ])
        expect(excluded).toContain(term);
    });
  }, 60_000);

  it('hält zu jeder Spalte mit Kontaktbezug fest, ob sie enthalten oder ausgenommen ist', async () => {
    // Fremdschlüssel auf client_contact, Spaltennamen mit Kontakt- oder
    // Adressbezug, offene Akteur-/Autorenbezüge und alle Spalten des Kontakts.
    const candidates = await db.$queryRaw<{ ref: string }[]>`
      SELECT DISTINCT c.relname || '.' || a.attname AS ref
        FROM pg_attribute a
        JOIN pg_class c ON c.oid = a.attrelid AND c.relkind IN ('r', 'p')
        JOIN pg_namespace n ON n.oid = c.relnamespace AND n.nspname = 'public'
       WHERE a.attnum > 0 AND NOT a.attisdropped
         AND (
           c.relname = 'client_contact'
           OR EXISTS (
             SELECT 1 FROM pg_constraint k
              WHERE k.contype = 'f' AND k.conrelid = c.oid
                AND k.confrelid = 'public.client_contact'::regclass
                AND a.attnum = ANY (k.conkey)
                AND a.attname NOT IN ('tenant_id', 'client_id')
           )
           OR a.attname ~ 'contact'
           OR a.attname ~ '(^|_)(actor|author|subject|by)_type$'
           OR a.attname ~ '(^|_)(email|phone)$'
         )
         AND c.relname !~ '^(fibu_|staff_user$|tenant$)'
       ORDER BY 1
    `;
    const columns = candidates.map((candidate) => candidate.ref);

    expect(columns.filter((ref) => !(ref in CONTACT_DATA_REGISTER))).toEqual([]);
    expect(Object.keys(CONTACT_DATA_REGISTER).filter((ref) => !columns.includes(ref))).toEqual([]);
  });

  it('meldet jede registrierte Paketstelle tatsächlich im Paket', async () => {
    await inRollback(async (tx) => {
      const f = await fixture(tx);
      await asApp(tx, f.tenantId, '', 'SYSTEM');
      const built = await buildDsgvoContactExport(tx, buildInput(f));
      await tx.$executeRawUnsafe('RESET ROLE');
      const missing = Object.entries(CONTACT_DATA_REGISTER).filter(([, entry]) => {
        if (!('included' in entry)) return false;
        const value = entry.included
          .split('.')
          .reduce<unknown>(
            (node, key) => (node as Record<string, unknown> | undefined)?.[key],
            built.exportData,
          );
        return value === undefined;
      });
      expect(missing).toEqual([]);
    });
  }, 60_000);

  it('öffnet dem SYSTEM-Kontext nur das Lesen im eigenen Tenant', async () => {
    await inRollback(async (tx) => {
      const f = await fixture(tx, 'a');
      const { assistanceCaseId } = await addedClassesFixture(tx, f);
      const other = await fixture(tx, 'b');
      const counts = async () => ({
        interactions: await tx.clientInteraction.count({ where: { tenantId: f.tenantId } }),
        cases: await tx.clientAssistanceCase.count({ where: { tenantId: f.tenantId } }),
        revisions: await tx.formSubmissionRevision.count({ where: { tenantId: f.tenantId } }),
      });

      await asApp(tx, f.tenantId, '', 'SYSTEM');
      await expect(counts()).resolves.toEqual({ interactions: 2, cases: 1, revisions: 2 });
      await expect(
        tx.clientInteraction.updateMany({ data: { message: 'geändert' } }),
      ).resolves.toEqual({ count: 0 });
      await expect(
        tx.clientAssistanceCase.updateMany({ data: { title: 'geändert' } }),
      ).resolves.toEqual({ count: 0 });
      // Eine Fassung, die alle Trigger erfüllt: Nur die Schreibregel lehnt sie ab.
      const answers = { anlass: 'Fremde Bearbeitung' };
      const insertRevision = (actorType: string) =>
        tx.clientAssistanceRevision.create({
          data: {
            caseId: assistanceCaseId,
            revision: 3,
            answers,
            status: 'SUBMITTED',
            actorId: f.adminId,
            actorType,
            snapshot: {
              caseId: assistanceCaseId,
              kind: 'BEWIRTUNG',
              status: 'SUBMITTED',
              revision: 3,
              answers,
              schema: {},
            },
            snapshotHash: 'a'.repeat(64),
          },
        });
      await asApp(tx, f.tenantId, f.adminId, 'SYSTEM');
      await tx.$executeRawUnsafe('SAVEPOINT system_schreibt');
      await dbAbgewiesen(insertRevision('SYSTEM'), /row-level security/);
      await tx.$executeRawUnsafe('ROLLBACK TO SAVEPOINT system_schreibt');
      await asApp(tx, f.tenantId, f.adminId, 'STAFF');
      await expect(insertRevision('STAFF')).resolves.toMatchObject({ revision: 3 });

      await asApp(tx, other.tenantId, '', 'SYSTEM');
      await expect(counts()).resolves.toEqual({ interactions: 0, cases: 0, revisions: 0 });
      await tx.$executeRawUnsafe('RESET ROLE');
    });
  }, 60_000);

  it('bindet Aufträge an einen offenen Antrag, lässt den Status nur vorwärts laufen und isoliert Tenants', async () => {
    await inRollback(async (tx) => {
      const f = await fixture(tx, 'a');
      const other = await fixture(tx, 'b');
      await asApp(tx, f.tenantId, f.adminId, 'STAFF');

      const savepoint = async (sql: () => Promise<unknown>, message: RegExp) => {
        await tx.$executeRawUnsafe('SAVEPOINT w15');
        await dbAbgewiesen(sql(), message);
        await tx.$executeRawUnsafe('ROLLBACK TO SAVEPOINT w15');
      };
      const base = { tenantId: f.tenantId, requestId: f.requestId, requestedBy: f.adminId };

      // Guard: fremder Kontakt, fremder Antrag, Start außerhalb REQUESTED.
      await savepoint(
        () => tx.dsgvoExport.create({ data: { ...base, contactId: other.contactId } }),
        /Verweis dsgvo_export.contact_id nicht vorhanden oder ohne Zugriff/,
      );
      const { id: zweiter } = await tx.clientContact.create({
        data: {
          tenantId: f.tenantId,
          clientId: f.clientId,
          email: `zweite-${randomUUID()}@example.test`,
          fullName: 'Max Beispiel',
        },
      });
      await savepoint(
        () => tx.dsgvoExport.create({ data: { ...base, contactId: zweiter } }),
        /kein offener Auskunftsantrag/,
      );
      await savepoint(
        () =>
          tx.dsgvoExport.create({
            data: { ...base, requestId: other.requestId, contactId: f.contactId },
          }),
        /Verweis dsgvo_export.request_id nicht vorhanden oder ohne Zugriff/,
      );
      await savepoint(
        () =>
          tx.dsgvoExport.create({
            data: { ...base, contactId: f.contactId, status: 'RUNNING', startedAt: new Date() },
          }),
        /kein offener Auskunftsantrag/,
      );

      const job = await tx.dsgvoExport.create({ data: { ...base, contactId: f.contactId } });
      // Höchstens ein aktiver Auftrag je Antrag.
      await savepoint(
        () => tx.dsgvoExport.create({ data: { ...base, contactId: f.contactId } }),
        /dsgvo_export_one_active|Unique constraint/,
      );
      // Kein Sprung REQUESTED → DONE, keine Änderung der Identität.
      await savepoint(
        () =>
          tx.dsgvoExport.update({
            where: { id: job.id },
            data: {
              status: 'DONE',
              finishedAt: new Date(),
              sha256: new Uint8Array(32),
              sizeBytes: 2n,
              storageBucket: 'general',
              storageKey: `tenants/${f.tenantId}/none/k`,
            },
          }),
        /unzulässiger Statuswechsel REQUESTED -> DONE/,
      );
      await savepoint(
        () =>
          tx.dsgvoExport.update({ where: { id: job.id }, data: { requestedBy: other.adminId } }),
        /Auftragsidentität ist unveränderlich/,
      );

      await tx.dsgvoExport.update({
        where: { id: job.id },
        data: { status: 'RUNNING', startedAt: new Date(), attempts: { increment: 1 } },
      });
      const done = await tx.dsgvoExport.update({
        where: { id: job.id },
        data: {
          status: 'DONE',
          finishedAt: new Date(),
          sha256: new Uint8Array(32).fill(7),
          sizeBytes: 42n,
          storageBucket: 'general',
          storageKey: `tenants/${f.tenantId}/none/x.bin`,
          storageVersionId: 'v1',
        },
      });
      expect(done.status).toBe('DONE');
      // Ein fertiges Ergebnis bleibt; nur der Löschvermerk darf folgen.
      await savepoint(
        () => tx.dsgvoExport.update({ where: { id: job.id }, data: { storageVersionId: 'v2' } }),
        /abgeschlossener Auftrag ist unveränderlich/,
      );
      await tx.dsgvoExport.update({ where: { id: job.id }, data: { objectDeletedAt: new Date() } });
      // Kein DELETE für die App-Rolle.
      await savepoint(() => tx.dsgvoExport.delete({ where: { id: job.id } }), /permission denied/);

      // RLS: Tenant B sieht und ändert den Auftrag von A nicht.
      await asApp(tx, other.tenantId, other.adminId, 'STAFF');
      await expect(tx.dsgvoExport.findMany({ where: { id: job.id } })).resolves.toEqual([]);
      await expect(
        tx.dsgvoExport.updateMany({ where: { id: job.id }, data: { error: 'x' } }),
      ).resolves.toEqual({ count: 0 });
      await savepoint(
        () => tx.dsgvoExport.create({ data: { ...base, contactId: f.contactId } }),
        /Verweis dsgvo_export.contact_id nicht vorhanden oder ohne Zugriff/,
      );
      await tx.$executeRawUnsafe('RESET ROLE');
    });
  }, 60_000);
});
