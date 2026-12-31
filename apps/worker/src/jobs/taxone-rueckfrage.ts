// =============================================================================
// Hinweis an die Betreuung zu einer neuen taxone-Rückfrage (F6, ADR 0016).
// Fachkatalog: FIBU-PORTAL-001, MAIL-OUTBOX-001, ACCESS-NOTIFICATION-RECIPIENT-001
//
// Stellt die Mandantin im taxone-Bereich des Portals eine Rückfrage, legt die
// Konsole dazu einen Thread im Portal-Postfach an und meldet ihn über
// `app.portal_inbox_question_mail`. Das ergibt genau einen Auftrag der Mail-Outbox
// ohne Empfänger und Inhalt (kind CLIENT_STAFF): Das Portal kennt weder die
// Zuständigen noch deren Adressen. Hier wird daraus je Empfänger ein Auftrag
// (DIRECT), den derselbe Lauf der Zustellung (./mail-outbox.ts) versendet.
//
// Empfänger („Betreuung“): die Zuständigen des Mandanten (client_responsibility,
// alle Rollen), nur aktive Personen der Kanzlei (NUR_PERSONAL, keine
// Prüferkonten) mit aktuellem Zugriff auf den Mandanten und dem Recht
// „Mandantenpost“, das Lesen und Antworten verlangen. Die Auswahl ist dieselbe wie
// für den Hinweis in der Glocke (eligibleInboxStaffIdsTx, @taxtronik/db/inbox-staff).
// Kann davon niemand antworten oder hat niemand eine zustellbare Adresse, geht der
// Hinweis wie dort an die aktiven ADMIN/PARTNER mit Zugriff, die das Recht immer
// haben. Die Zuständigen bekommen ihn dann auch ohne das Recht, damit sie von der
// Frage wissen; sie stehen nicht in der Glocke, deren Link das Recht verlangt.
//
// Datensparsam: Die Mail nennt weder den Fragetext noch den Mandantennamen
// (auch keinen Namenszusatz im Betreff), nur einen neutralen Hinweis und den
// Link in den taxone-Bereich der Mandantenakte, der eine Anmeldung verlangt.
// Vor jedem Versand prüft der Worker erneut Rückfrage, Mandat, Empfänger und
// Zugriff (packages/mail/src/outbox-relevance.ts).
// =============================================================================

import type { Prisma } from '@prisma/client';
import { eligibleInboxStaffIdsTx } from '@taxtronik/db/inbox-staff';
import { PORTAL_EMAIL_FORM } from '@taxtronik/db/portal-zugang';
import { filterStaffAccessClientTx, NUR_PERSONAL } from '@taxtronik/db/staff-client-access';
import { enqueueDirectMailTx } from '@taxtronik/mail/outbox';
import { env } from '../env';
import { log } from '../logger';
import { prismaOwner } from '../prisma-owner';
import { withWorkerTenantContext } from '../tenant-context';
import type { TenantRun } from '../tenant-run';

type TxClient = Prisma.TransactionClient;

/** System-Slug der E-Mail-Vorlage; ohne Vorlage der Kanzlei gilt der Ersatztext. */
export const TAXONE_RUECKFRAGE_VORLAGE = 'taxone-rueckfrage-betreuung';

/**
 * Ersatztext, solange die Kanzlei keine eigene Vorlage angelegt hat. Bewusst
 * ohne Fragetext und ohne Mandantennamen: nur Anrede und Link.
 */
export const TAXONE_RUECKFRAGE_ERSATZTEXT = {
  subject: 'Neue Rückfrage im Mandantenportal',
  bodyMd:
    'Hallo {{staff.fullName}},\n\nim taxone-Bereich des Mandantenportals wurde eine neue Rückfrage gestellt. Sie finden sie nach der Anmeldung in der Mandantenakte:\n\n{{link}}\n\nDiese Nachricht wurde automatisch erstellt.',
} as const;

interface Empfaenger {
  id: string;
  email: string;
  fullName: string;
}

/** Absolute Adresse einer Kanzlei-Seite (Staff-Oberfläche, nicht die Portal-Domain). */
function kanzleiLink(pfad: string): string {
  if (!env.NEXTAUTH_URL) {
    throw new Error('NEXTAUTH_URL fehlt: Basis der Links in E-Mails an die Kanzlei.');
  }
  return `${env.NEXTAUTH_URL.replace(/\/$/, '')}${pfad}`;
}

/**
 * Aus den IDs (Reihenfolge bleibt) die aktiven Personen der Kanzlei mit
 * zustellbarer Adresse; je Adresse höchstens ein Empfänger.
 */
async function erreichbareTx(
  tx: TxClient,
  tenantId: string,
  ids: readonly string[],
): Promise<Empfaenger[]> {
  if (ids.length === 0) return [];
  const personen = await tx.staffUser.findMany({
    where: { id: { in: [...ids] }, tenantId, active: true, ...NUR_PERSONAL },
    select: { id: true, email: true, fullName: true },
  });
  const jeId = new Map(personen.map((person) => [person.id, person]));
  const adressen = new Set<string>();
  const ergebnis: Empfaenger[] = [];
  for (const id of ids) {
    const person = jeId.get(id);
    const email = person?.email.trim() ?? '';
    if (!person || !PORTAL_EMAIL_FORM.test(email) || adressen.has(email.toLowerCase())) continue;
    adressen.add(email.toLowerCase());
    ergebnis.push({ id, email, fullName: person.fullName });
  }
  return ergebnis;
}

/**
 * Legt für die Betreuung des Mandanten je Empfänger einen Versandauftrag zur
 * neuen Rückfrage an (siehe Kopf). `tx`: Tenant-Transaktion mit SYSTEM-Akteur.
 * Liefert die Zahl der angelegten Aufträge; 0 heißt: niemand erreichbar.
 */
export async function betreuungBenachrichtigenTx(
  tx: TxClient,
  auftrag: { tenantId: string; clientId: string; threadId: string; staffHref: string },
): Promise<number> {
  const { tenantId, clientId, threadId, staffHref } = auftrag;

  const zustaendigkeiten = await tx.clientResponsibility.findMany({
    where: { tenantId, clientId, staff: { active: true, ...NUR_PERSONAL } },
    orderBy: [{ role: 'asc' }, { staffId: 'asc' }],
    select: { staffId: true },
  });
  const betreuung = [...new Set(zustaendigkeiten.map((z) => z.staffId))];
  const berechtigt = await eligibleInboxStaffIdsTx(tx, tenantId, clientId, betreuung);
  let empfaenger = await erreichbareTx(
    tx,
    tenantId,
    betreuung.filter((id) => berechtigt.has(id)),
  );

  if (empfaenger.length === 0) {
    const leitung = await tx.staffUser.findMany({
      where: {
        tenantId,
        active: true,
        ...NUR_PERSONAL,
        roles: { some: { role: { in: ['ADMIN', 'PARTNER'] } } },
      },
      select: { id: true },
      orderBy: { id: 'asc' },
    });
    const kandidaten = [...new Set([...betreuung, ...leitung.map((person) => person.id)])];
    const zugriff = await filterStaffAccessClientTx(tx, tenantId, kandidaten, clientId);
    empfaenger = await erreichbareTx(
      tx,
      tenantId,
      kandidaten.filter((id) => zugriff.has(id)),
    );
  }

  if (empfaenger.length === 0) {
    // Nur Zahlen und IDs, nie Namen oder Adressen.
    log.warn(
      { tenantId, clientId, threadId, zustaendige: betreuung.length },
      'taxone-rueckfrage: keine Person der Kanzlei mit Zugriff und Adresse – kein Hinweis per E-Mail',
    );
    return 0;
  }

  const link = kanzleiLink(staffHref);
  for (const person of empfaenger) {
    await enqueueDirectMailTx(
      tx,
      {
        tenantId,
        clientId,
        purpose: 'taxone-rueckfrage',
        resource: { type: 'portal_inbox_thread', id: threadId },
        staffHref,
      },
      {
        slug: TAXONE_RUECKFRAGE_VORLAGE,
        to: person.email,
        vars: { staff: { fullName: person.fullName }, link },
        fallback: TAXONE_RUECKFRAGE_ERSATZTEXT,
        // Leer statt undefiniert: Der Versand hängt sonst bei mehrfach belegter
        // Adresse den Mandantennamen an den Betreff (dispatch.ts).
        subjectSuffix: '',
        // Empfänger für die Aktualitätsprüfung vor jedem Versand.
        relevance: { staffId: person.id },
      },
    );
  }
  return empfaenger.length;
}

/** Höchstens so viele Rückfragen je Lauf; der nächste Lauf setzt fort. */
const JE_LAUF = 100;

/**
 * Ersetzt die offenen Aufträge an die Betreuung durch Aufträge je Person. Der Statuswechsel
 * zuerst ist der Anspruch: Ein zweiter Lauf daneben findet den Auftrag nicht mehr offen.
 * Ohne erreichbare Person bleibt der Auftrag als NO_RECIPIENT am Vorgang sichtbar.
 *
 * S-01: Owner-Client wie die Zustellung; die App-Rolle darf Aufträge nur anlegen und lesen.
 */
export async function rueckfragenVerteilen(run: TenantRun): Promise<void> {
  const auftraege = await prismaOwner.mailOutbox.findMany({
    where: { kind: 'CLIENT_STAFF', status: 'QUEUED' },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    take: JE_LAUF,
    select: { id: true, tenantId: true, clientId: true, resourceId: true, staffHref: true },
  });
  for (const { id, tenantId, clientId, resourceId, staffHref } of auftraege) {
    await run.step(
      { tenantId, outboxId: id },
      () =>
        withWorkerTenantContext(tenantId, async (tx) => {
          const beansprucht = await tx.mailOutbox.updateMany({
            where: { id, status: 'QUEUED' },
            data: {
              status: 'NO_RECIPIENT',
              nextAttemptAt: null,
              recipientsAttempted: 0,
              recipientsAccepted: 0,
              lastError: 'Keine Person der Kanzlei mit Zugriff und zustellbarer Adresse.',
            },
          });
          if (beansprucht.count !== 1) return;
          const auftrag = { tenantId, clientId, threadId: resourceId, staffHref };
          if ((await betreuungBenachrichtigenTx(tx, auftrag)) === 0) return;
          await tx.mailOutbox.delete({ where: { id }, select: { id: true } });
        }),
      'Empfänger in der Kanzlei nicht bestimmt',
    );
  }
}
