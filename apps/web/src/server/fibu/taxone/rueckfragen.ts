import 'server-only';

// =============================================================================
// Rückfragen der Mandantin über das Portal-Postfach der Konsole (E3, Prüfbericht
// docs/reviews/2026-12-17-fibu-abschluss.md, K-T01 und K-R03; ADR 0001 §3.7).
// Fachkatalog: FIBU-PORTAL-001, PORTAL-INBOX-SUBMISSION-001,
// ACCESS-NOTIFICATION-RECIPIENT-001
//
// Frage- und Antworttext stehen nur im Postfach (`portal_inbox_thread`,
// `portal_inbox_message`); fibu erhält keinen Text und hält nur die Referenz
// (Thread-ID, Belegbezug, Antwortvermerk mit Nachrichten-ID, „gesehen“,
// Rücknahme). Abläufe:
//
//   Frage    Vorprüfung im Kontakt-Kontext (Nachrichtenfach eingeschaltet,
//            Kontakt und Mandat aktiv) → fibu `portalFrageStellen` (Belegbezug)
//            → Thread unter der ID aus fibu mit der Frage als erster Nachricht
//            der Mandantin (`createPortalInboxThreadTx`, Hinweis in der Glocke)
//            → E-Mail an die Betreuung ohne Text (`benachrichtigeBetreuungTx`,
//            Systemkontext). Scheitert der Thread, nimmt die Konsole die Frage in
//            fibu sofort zurück, damit keine Frage ohne Text offen bleibt.
//            Geht die Antwort von fibu verloren, sucht die Konsole die Frage in der
//            Fragenliste (./fragenstand.ts) und legt den Thread dann an.
//   Kontofrage „Ihre Kanzlei fragen“ zu einer Kontobuchung: ./kontofrage.ts.
//   Rücknahme fibu `portalFrageZuruecknehmen` → fester Vermerk der Mandantin im
//            Thread (Thread fehlt: nur fibu).
//   Antwort  Vorprüfung im Kanzlei-Kontext (Recht „Mandantenpost“, Thread des
//            Mandanten, offen) → fibu `taxoneFrageBeantworten` mit der ID der
//            neuen Nachricht → Nachricht der Kanzlei unter dieser ID
//            (`replyInboxThreadTx`) → neutraler Hinweis an die Kontakte wie bei
//            jeder Antwort im Postfach (`sendInboxClientActivityMail`).
//            Scheitert die Nachricht nach dem Vermerk in fibu, meldet die Aktion
//            das; eine erneute Antwort berichtigt den Vermerk.
//
// Antworten, die die Kanzlei direkt im Postfach schreibt (/staff/inbox), setzen
// den Vermerk in fibu nicht (Prüfbericht E3, offen).
// =============================================================================

import { randomUUID } from 'node:crypto';
import { withTenantContext, type TenantContext } from '@taxtronik/db/tenant-context';
import type { TxClient } from '@taxtronik/db';
import { log } from '@/server/logger';
import { assertActivePortalInboxIdentityTx } from '@/server/inbox/access';
import { INBOX_SUBJECT_MAX_LENGTH } from '@/server/inbox/constants';
import {
  addPortalInboxMessageTx,
  createPortalInboxThreadTx,
  type PortalInboxActor,
} from '@/server/inbox/portal-mutations';
import { replyInboxThreadTx } from '@/server/inbox/staff-mutations';
import type { StaffSession } from '@/server/auth/staff';
import { kickMailOutboxDelivery } from '@/server/mail/outbox';
import { benachrichtigeBetreuungTx } from './benachrichtigung';

/** Feste Texte der Rückfragen (nie Texte des Dienstes). */
export const RUECKFRAGE_TEXTE = {
  nichtGespeichert:
    'Ihre Frage konnte nicht gespeichert werden. Bitte versuchen Sie es in einigen Minuten erneut.',
  buchungGeaendert:
    'Diese Buchung wartet nicht mehr auf eine Antwort. Bitte laden Sie die Seite neu.',
  ohneVerlauf: 'Zu dieser Frage gibt es keinen Verlauf im Postfach.',
  verlaufErledigt:
    'Der Verlauf dieser Frage ist im Postfach erledigt. Öffnen Sie ihn dort zuerst wieder.',
  ohnePostfachRecht:
    'Antworten auf Fragen der Mandantin stehen im Postfach. Dafür fehlt Ihnen das Recht für Mandantenpost.',
  antwortNichtGespeichert:
    'Die Antwort ist in der Finanzbuchführung vermerkt, aber nicht im Postfach gespeichert. Bitte senden Sie sie erneut.',
  /** Vermerk der Mandantin im Thread nach einer Rücknahme. */
  zurueckgenommen: 'Die Frage ist zurückgenommen.',
} as const;

/** Betreff des Threads: „Frage: “ und der Anfang der Frage in einer Zeile. */
export function betreffFuer(text: string): string {
  const zeile = text.replace(/\s+/g, ' ').trim();
  const kopf = 'Frage: ';
  const platz = INBOX_SUBJECT_MAX_LENGTH - kopf.length;
  return `${kopf}${zeile.length > platz ? `${zeile.slice(0, platz - 1)}…` : zeile}`;
}

/** Vorprüfung der Mandantin vor dem Aufruf von fibu (Kontakt-Kontext der Aktion). */
export async function rueckfrageVorpruefenTx(tx: TxClient, actor: PortalInboxActor): Promise<void> {
  await assertActivePortalInboxIdentityTx(tx, actor);
}

/**
 * Legt den Thread der neuen Frage unter der ID aus fibu an und benachrichtigt die
 * Betreuung. `false`: Thread nicht angelegt (die Frage in fibu nimmt der Aufrufer
 * zurück). Die E-Mail ist kein Teil des Ergebnisses: Scheitert sie, steht der
 * Hinweis trotzdem in der Glocke, und das Protokoll nennt nur den Fehler.
 */
export async function rueckfrageAnlegen(
  ctx: TenantContext,
  actor: PortalInboxActor,
  frage: { threadId: string; text: string; mitBeleg: boolean },
): Promise<boolean> {
  try {
    await withTenantContext(ctx, (tx) =>
      createPortalInboxThreadTx(tx, actor, {
        threadId: frage.threadId,
        clientMutationId: frage.threadId,
        subject: betreffFuer(frage.text),
        topic: frage.mitBeleg ? 'DOCUMENTS' : 'GENERAL',
        body: frage.text,
      }),
    );
  } catch (fehler) {
    log.warn(
      {
        komponente: 'taxone-rueckfrage',
        fehler: fehler instanceof Error ? fehler.name : 'unbekannt',
      },
      'Rückfrage: Thread nicht angelegt',
    );
    return false;
  }
  try {
    const { empfaenger } = await withTenantContext(
      { tenantId: actor.tenantId, actorId: null, actorType: 'SYSTEM' },
      (tx) =>
        benachrichtigeBetreuungTx(tx, {
          tenantId: actor.tenantId,
          clientId: actor.clientId,
          threadId: frage.threadId,
        }),
    );
    // Nach dem Commit anstoßen (Konvention der Mail-Outbox); ohne Anstoß holt der
    // Worker den Auftrag spätestens im nächsten Minutenlauf.
    if (empfaenger > 0) kickMailOutboxDelivery();
    log.info(
      { komponente: 'taxone-rueckfrage', empfaenger },
      'Rückfrage: Betreuung benachrichtigt',
    );
  } catch (fehler) {
    log.warn(
      {
        komponente: 'taxone-rueckfrage',
        fehler: fehler instanceof Error ? fehler.name : 'unbekannt',
      },
      'Rückfrage: E-Mail an die Betreuung nicht eingeplant',
    );
  }
  return true;
}

/** Angemeldete Person: Kontext ihrer Transaktionen und Verfasserin im Postfach. */
export interface Mandantin {
  readonly ctx: TenantContext;
  readonly actor: PortalInboxActor;
}

/**
 * Vermerk der Mandantin im Thread nach der Rücknahme in fibu; ohne offenen Thread nichts.
 * fibu nimmt eine schon zurückgenommene Frage noch einmal an (zweiter Tab, Doppelklick,
 * zweite Person). Der Vermerk und der Hinweis an die Kanzlei entstehen trotzdem nur
 * einmal: Die Zeilensperre des Threads reiht die Aufrufe auf.
 */
export async function ruecknahmeVermerken(
  ctx: TenantContext,
  actor: PortalInboxActor,
  threadId: string,
): Promise<void> {
  await withTenantContext(ctx, async (tx) => {
    const [sperre] = await tx.$queryRaw<Array<{ gefunden: boolean }>>`
      SELECT app.portal_inbox_lock_contact_thread(
        ${actor.tenantId}::uuid,
        ${actor.clientId}::uuid,
        ${threadId}::uuid
      ) AS gefunden
    `;
    if (!sperre?.gefunden) return;
    const thread = await tx.portalInboxThread.findFirst({
      where: {
        id: threadId,
        tenantId: actor.tenantId,
        clientId: actor.clientId,
        status: 'OPEN',
        messages: {
          none: { authorType: 'CLIENT_CONTACT', body: RUECKFRAGE_TEXTE.zurueckgenommen },
        },
      },
      select: { id: true },
    });
    if (!thread) return;
    await addPortalInboxMessageTx(tx, actor, {
      threadId,
      body: RUECKFRAGE_TEXTE.zurueckgenommen,
      clientMutationId: randomUUID(),
    });
  });
}

/** Ergebnis der Vorprüfung einer Antwort (Kanzlei-Kontext). */
export type AntwortVorpruefung = { ok: true } | { ok: false; text: string };

/** Thread der Frage beim Mandanten vorhanden und offen (Lesen unter RLS des Postfachs). */
export async function antwortVorpruefenTx(
  tx: TxClient,
  angaben: { tenantId: string; mandantId: string; frageId: string },
): Promise<AntwortVorpruefung> {
  const thread = await tx.portalInboxThread.findFirst({
    where: { id: angaben.frageId, tenantId: angaben.tenantId, clientId: angaben.mandantId },
    select: { status: true },
  });
  if (!thread) return { ok: false, text: RUECKFRAGE_TEXTE.ohneVerlauf };
  if (thread.status !== 'OPEN') return { ok: false, text: RUECKFRAGE_TEXTE.verlaufErledigt };
  return { ok: true };
}

/** Antwort der Kanzlei unter der Nachrichten-ID, die fibu schon vermerkt hat. */
export async function antwortSpeichern(
  ctx: TenantContext,
  session: StaffSession,
  antwort: { frageId: string; nachrichtId: string; text: string },
): Promise<{ clientId: string; messageId: string } | null> {
  try {
    return await withTenantContext(ctx, (tx) =>
      replyInboxThreadTx(tx, session, {
        threadId: antwort.frageId,
        body: antwort.text,
        clientMutationId: antwort.nachrichtId,
        messageId: antwort.nachrichtId,
      }),
    );
  } catch (fehler) {
    log.warn(
      {
        komponente: 'taxone-rueckfrage',
        fehler: fehler instanceof Error ? fehler.name : 'unbekannt',
      },
      'Rückfrage: Antwort in fibu vermerkt, Nachricht nicht gespeichert',
    );
    return null;
  }
}
