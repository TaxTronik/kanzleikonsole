// =============================================================================
// Mail-Outbox der Web-App (Review-Befund F-08)
//
// Mandanten-Mails, die ein fachlicher Vorgang auslöst (neue Anforderung,
// GwG-Einladung, Terminentscheidung, Rechnungsversand, ...), werden NICHT mehr
// nach dem Commit direkt an SMTP gegeben. Die Action legt sie in DERSELBEN
// Transaktion als Versandauftrag ab (enqueue…MailTx) und stößt nach dem Commit
// den Worker an (kickMailOutboxDelivery). Der Worker stellt mit Retry/Backoff
// zu und benachrichtigt die Kanzlei bei endgültigem Fehlschlag; der Status ist
// am Vorgang sichtbar (server/mail/delivery-status.ts).
//
// Schlägt der Anstoß fehl (Redis nicht erreichbar), holt der Minutentakt des
// Workers den Auftrag nach — der Auftrag selbst ist bereits committet.
// =============================================================================

import { kickJob } from './kick';

export {
  enqueueClientContactsMailTx,
  enqueueDirectMailTx,
  MAIL_OUTBOX_PURPOSE_LABELS,
  type MailOutboxPurpose,
  type MailOutboxResourceType,
  type MailOutboxTarget,
  type OutboxAttachmentRef,
  type OutboxContactMail,
  type OutboxDirectMail,
} from '@taxtronik/mail/outbox';

/** Stößt die Zustellung nach dem Commit an (server/mail/kick.ts). */
export function kickMailOutboxDelivery(): void {
  kickJob('mailOutboxDeliver');
}
