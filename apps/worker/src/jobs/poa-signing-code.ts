// Fachkatalog: POA-SIGNING-CONFIRMATION-001, ACCESS-TENANT-RLS-001
// =============================================================================
// Bestätigungscode zur Unterschrift einer Vollmacht: erzeugen und versenden.
//
// Der Portalprozess vermerkt nur die Anforderung (app.poa_signing_request_code) und stößt den
// Job an; welche Anforderungen offen sind, liest der Job aus der Datenbank. Der Code entsteht
// hier und verlässt den Worker nur als Mail; gespeichert wird sein Hash. Er darf deshalb weder
// ins Protokoll noch in Ergebnis oder Fehlertext des Jobs: Redis kann auch der Webprozess lesen.
//
// Ob die Anforderung noch gilt, entscheidet app.poa_signing_issue_code. Eine übernommene
// Anforderung versendet kein zweiter Lauf; bricht dieser hier ab, bleibt ihr Stand SENDING und
// die Unterschriftsseite meldet den Versand als ungewiss.
//
// S-01: Owner-Client, weil der Job die Kanzlei nicht kennt und nur die Owner-Rolle einen Code
// hinterlegen darf. Mail und Vorlage laufen im SYSTEM-Kontext der Kanzlei (packages/mail).
// =============================================================================

import { createHash, randomInt } from 'node:crypto';
import { JOB_QUEUES } from '@taxtronik/config/job-queues';
import { mailFehlerFelder, versandVorSmtpAbgebrochen } from '@taxtronik/mail/mail-fehler';
import { createWorker } from '../worker-factory';
import { connection } from '../queues';
import { log } from '../logger';
import { sendTemplateMail } from '../mail';
import { prismaOwner } from '../prisma-owner';

interface Mailauftrag {
  tenantId: string;
  clientId: string;
  subject: string;
  signerName: string;
  signerEmail: string;
  validMinutes: number;
}

async function versende(
  auftrag: Mailauftrag,
  code: string,
  requestId: string,
): Promise<'SENT' | 'UNCERTAIN' | 'FAILED'> {
  try {
    const ergebnis = await sendTemplateMail({
      tenantId: auftrag.tenantId,
      clientId: auftrag.clientId,
      slug: 'poa-otp',
      to: auftrag.signerEmail,
      vars: {
        contact: { fullName: auftrag.signerName, email: auftrag.signerEmail },
        subject: auftrag.subject,
        otp: code,
        expiresMinutes: auftrag.validMinutes,
      },
      fallback: {
        subject: 'Bestätigungscode zur Vollmachts-Signatur',
        bodyMd:
          'Sehr geehrte/r {{contact.fullName}},\n\nIhr Bestätigungscode zur Signatur der Vollmacht „{{subject}}":\n\n**{{otp}}**\n\nDer Code ist {{expiresMinutes}} Minuten gültig.',
      },
    });
    if (ergebnis.ok) return 'SENT';
    return ergebnis.uncertainFailure ? 'UNCERTAIN' : 'FAILED';
  } catch (error) {
    log.error(
      { component: 'poa-signing-code', requestId, ...mailFehlerFelder(error) },
      'poa-signing-code: Versand abgebrochen',
    );
    return versandVorSmtpAbgebrochen(error) ? 'FAILED' : 'UNCERTAIN';
  }
}

export async function sendPoaSigningCode(requestId: string): Promise<void> {
  const code = String(randomInt(0, 1_000_000)).padStart(6, '0');
  const codeHash = createHash('sha256').update(code).digest('hex');
  const [auftrag] = await prismaOwner.$queryRaw<Mailauftrag[]>`
    SELECT tenant_id AS "tenantId", client_id AS "clientId", subject,
           signer_name AS "signerName", signer_email AS "signerEmail",
           valid_minutes AS "validMinutes"
      FROM app.poa_signing_issue_code(${requestId}::uuid, ${codeHash})`;
  if (!auftrag) {
    log.info(
      { component: 'poa-signing-code', requestId },
      'poa-signing-code: Anforderung gilt nicht mehr',
    );
    return;
  }
  const ergebnis = await versende(auftrag, code, requestId);
  await prismaOwner.$executeRaw`
    SELECT app.poa_signing_finish_code(
      ${requestId}::uuid, ${codeHash}, ${ergebnis}::public.poa_signing_code_status)`;
  if (ergebnis !== 'SENT') {
    log.warn(
      { component: 'poa-signing-code', tenantId: auftrag.tenantId, requestId, ergebnis },
      'poa-signing-code: Versand nicht bestätigt',
    );
  }
}

/**
 * Versendet alle offenen Anforderungen. Scheitert eine, bevor sie übernommen ist, laufen die
 * übrigen weiter, und die Wiederholung des Jobs findet sie erneut. Eine zweite Ausführung
 * daneben schadet nicht: app.poa_signing_issue_code übergibt jede nur einmal.
 */
export async function sendRequestedSigningCodes(): Promise<void> {
  const offen = await prismaOwner.$queryRaw<Array<{ id: string }>>`
    SELECT id FROM public.poa_signing_code
     WHERE status = 'REQUESTED' AND requested_at > clock_timestamp() - INTERVAL '2 minutes'
     ORDER BY requested_at`;
  const ergebnisse = await Promise.allSettled(offen.map(({ id }) => sendPoaSigningCode(id)));
  const fehler = ergebnisse.flatMap((e) => (e.status === 'rejected' ? [e.reason] : []));
  if (fehler.length > 0) throw fehler[0];
}

export const poaSigningCodeWorker = createWorker(
  JOB_QUEUES.poaSigningCode.name,
  () => sendRequestedSigningCodes(),
  { connection, concurrency: 4 },
);
