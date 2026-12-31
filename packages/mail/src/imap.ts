import { createHash } from 'node:crypto';
import { ImapFlow, type FetchMessageObject, type ImapFlowError } from 'imapflow';
import { ConfidentialClientApplication } from '@azure/msal-node';
import { withSystemContext } from '@taxtronik/db';
import { databaseErrorInfo } from '@taxtronik/db/database-error';
import { readBooleanTenantModules } from '@taxtronik/db/tenant-modules';
import {
  leseNachricht,
  LesedienstFehler,
  MAX_ANHAENGE,
  type GeleseneNachricht,
} from '@taxtronik/lesedienst';
import { encryptSecret, decryptSecret, SECRET_SLOTS, secretSlotContext } from '@taxtronik/crypto';
import { scanBytes, putObjectBytes, getBucketForTier, MAX_UPLOAD_BYTES } from '@taxtronik/storage';
import { classifyInboundAttachment } from './attachments';
import { cleanLine } from './foreign-text';
import { inboundText } from './inbound-text';
export { classifyInboundAttachment } from './attachments';
import type { InboundAttachment, InboundMailbox, InboundMessage } from '@prisma/client';

export const IMAP_SCOPES = [
  'https://outlook.office.com/IMAP.AccessAsUser.All',
  'offline_access',
  'openid',
  'profile',
];
/** Nachrichten je Kopfdatenabruf; mindestens ein Stapel läuft je Postfach und Lauf. */
const POLL_BATCH_SIZE = 10;
/**
 * Zeitbudget eines Abruflaufs. Es liegt unter dem Fünf-Minuten-Takt und unter
 * dem zehnminütigen Claim, damit ein großer Rückstand weder den nächsten Lauf
 * noch andere Postfächer aufhält.
 */
export const MAILBOX_POLL_BUDGET_MS = 4 * 60_000;
/** So lange nach dem ersten Versuch gilt eine nicht ausgelieferte Nachricht als Störung. */
const UNDELIVERED_RETRY_MS = 24 * 60 * 60_000;
const SUBJECT_MAX = 500;
const ADDRESSES_MAX = 1000;
const FILENAME_MAX = 200;

type Anhang = NonNullable<GeleseneNachricht['anhaenge']>[number];

/**
 * MAIL-INBOX-001: Fehler am Inhalt einer Nachricht, der bei jedem Lauf gleich
 * auftritt. Er sperrt nur diese Nachricht; der Text steht im Eingangskorb.
 */
class PermanentContentError extends Error {}

/** Grund einer dauerhaften Ablehnung; `null` für wiederholbare Fehler. */
function permanentContentReason(error: unknown): string | null {
  if (error instanceof PermanentContentError) return error.message;
  // SQLSTATE-Klasse 22 (data exception): Die Datenbank lehnt den Wert selbst ab.
  return databaseErrorInfo(error)?.sqlState?.startsWith('22')
    ? 'Inhalt kann nicht gespeichert werden. Bitte die Nachricht im Mailprogramm öffnen.'
    : null;
}

/** S-08: secrets are bound to tenant, mailbox row and column (AAD). */
function mailboxContext(
  account: Pick<InboundMailbox, 'id' | 'tenantId'>,
  slot: typeof SECRET_SLOTS.mailboxSecret | typeof SECRET_SLOTS.mailboxOauthCache,
) {
  return secretSlotContext(slot, { tenantId: account.tenantId, rowId: account.id });
}

/** OAuth callbacks supply a staff-bound writer; background refreshes retain system persistence. */
export function microsoftClient(
  account: InboundMailbox,
  persistEncryptedCache?: (value: string) => Promise<void>,
): ConfidentialClientApplication {
  if (!account.entraTenantId || !account.entraClientId || !account.secretEnc)
    throw new Error('Microsoft-Konfiguration unvollständig.');
  return new ConfidentialClientApplication({
    auth: {
      clientId: account.entraClientId,
      authority: 'https://login.microsoftonline.com/' + account.entraTenantId,
      clientSecret: decryptSecret(
        account.secretEnc,
        mailboxContext(account, SECRET_SLOTS.mailboxSecret),
      ),
    },
    cache: {
      cachePlugin: {
        beforeCacheAccess: async (context) => {
          const current = await withSystemContext(account.tenantId, (tx) =>
            tx.inboundMailbox.findUnique({
              where: { id: account.id },
              select: { oauthCacheEnc: true },
            }),
          );
          if (current?.oauthCacheEnc)
            context.tokenCache.deserialize(
              decryptSecret(
                current.oauthCacheEnc,
                mailboxContext(account, SECRET_SLOTS.mailboxOauthCache),
              ),
            );
        },
        afterCacheAccess: async (context) => {
          if (context.cacheHasChanged) {
            const encrypted = encryptSecret(
              context.tokenCache.serialize(),
              mailboxContext(account, SECRET_SLOTS.mailboxOauthCache),
            );
            if (persistEncryptedCache) await persistEncryptedCache(encrypted);
            else
              await withSystemContext(account.tenantId, (tx) =>
                tx.inboundMailbox.update({
                  where: { id: account.id },
                  data: { oauthCacheEnc: encrypted },
                }),
              );
          }
        },
      },
    },
  });
}
export async function connectMailbox(account: InboundMailbox): Promise<ImapFlow> {
  let auth: { user: string; pass: string } | { user: string; accessToken: string };
  if (account.provider === 'MICROSOFT365') {
    const app = microsoftClient(account);
    const profiles = await app.getTokenCache().getAllAccounts();
    if (profiles.length !== 1) throw new Error('MICROSOFT_RECONNECT_REQUIRED');
    const token = await app.acquireTokenSilent({ account: profiles[0]!, scopes: IMAP_SCOPES });
    if (!token?.accessToken) throw new Error('MICROSOFT_RECONNECT_REQUIRED');
    auth = { user: account.username, accessToken: token.accessToken };
  } else {
    if (!account.secretEnc) throw new Error('IMAP-Zugangsdaten fehlen.');
    auth = {
      user: account.username,
      pass: decryptSecret(account.secretEnc, mailboxContext(account, SECRET_SLOTS.mailboxSecret)),
    };
  }
  const connection = new ImapFlow({
    host: account.provider === 'MICROSOFT365' ? 'outlook.office365.com' : account.host,
    port: account.provider === 'MICROSOFT365' ? 993 : account.port,
    secure: true,
    tls: { rejectUnauthorized: true },
    auth,
    logger: false,
    disableAutoIdle: true,
    connectionTimeout: 15000,
    greetingTimeout: 15000,
    socketTimeout: 30000,
  });
  // Bricht die Verbindung ab oder verstummt der Server, meldet imapflow das auch als
  // Ereignis; ohne Empfänger beendet es den Worker. Der nächste Befehl scheitert daran.
  connection.on('error', () => undefined);
  await connection.connect();
  return connection;
}
async function stillEnabled(tenantId: string, id: string) {
  return withSystemContext(
    tenantId,
    async (tx) =>
      (await readBooleanTenantModules(tx, tenantId)).smartMailbox &&
      !!(await tx.inboundMailbox.findFirst({ where: { id, tenantId, enabled: true } })),
  );
}
/** Read at most limit + 1 bytes; a forged RFC822.SIZE cannot trigger an unbounded allocation. */
async function boundedMessage(connection: ImapFlow, uid: number): Promise<Buffer | null> {
  const download = await connection.download(String(uid), undefined, {
    uid: true,
    maxBytes: MAX_UPLOAD_BYTES + 1,
    chunkSize: 65536,
  });
  // imapflow resolves without content when the message vanished or no mailbox is
  // selected. MAIL-INBOX-001: a transport failure stays retryable, the cursor holds.
  if (!download.content) throw new Error('Nachricht nicht vollständig lesbar.');
  const chunks: Buffer[] = [];
  let length = 0;
  for await (const chunk of download.content) {
    const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    length += bytes.length;
    if (length > MAX_UPLOAD_BYTES) {
      download.content.destroy();
      return null;
    }
    chunks.push(bytes);
  }
  if (length === 0) throw new Error('Nachricht nicht vollständig lesbar.');
  return Buffer.concat(chunks, length);
}

/**
 * MAIL-INBOX-001: Verweigert der Server bei bestehender Verbindung nur diese
 * eine Nachricht (beschädigter oder leerer Eintrag), hält sie das Postfach
 * höchstens 24 Stunden an. Verbindungsabbrüche bleiben immer wiederholbar.
 */
async function loadMessageSource(
  connection: ImapFlow,
  message: InboundMessage,
): Promise<Buffer | null> {
  try {
    return await boundedMessage(connection, message.uid);
  } catch (error) {
    const pendingMs = Date.now() - message.receivedAt.getTime();
    if (!connection.usable || pendingMs < UNDELIVERED_RETRY_MS) throw error;
    throw new PermanentContentError(
      'Der Mailserver liefert diese Nachricht nicht aus. Bitte im Mailprogramm öffnen.',
    );
  }
}

async function claimMailbox(tenantId: string, id: string): Promise<InboundMailbox | null> {
  return withSystemContext(tenantId, async (tx) => {
    if (!(await readBooleanTenantModules(tx, tenantId)).smartMailbox) return null;
    const claim = await tx.inboundMailbox.updateMany({
      where: {
        id,
        tenantId,
        enabled: true,
        OR: [{ claimedUntil: null }, { claimedUntil: { lt: new Date() } }],
      },
      data: { claimedUntil: new Date(Date.now() + 10 * 60_000) },
    });
    return claim.count === 1 ? tx.inboundMailbox.findUnique({ where: { id } }) : null;
  });
}

async function updateMailbox(
  tenantId: string,
  account: InboundMailbox,
  data: {
    uidValidity?: string;
    lastUid?: number;
    lastSuccessAt?: Date;
    lastError?: string | null;
    enabled?: false;
  },
): Promise<boolean> {
  const updated = await withSystemContext(tenantId, (tx) =>
    tx.inboundMailbox.updateMany({
      where: {
        id: account.id,
        tenantId,
        claimedUntil: account.claimedUntil,
        enabled: true,
        // Inzwischen ersetzte Zugangsdaten sind durch diesen Lauf nicht widerlegt.
        ...(data.enabled === false ? { secretEnc: account.secretEnc } : {}),
      },
      data,
    }),
  );
  return updated.count === 1;
}

/** Aufsteigende UIDs nach dem Cursor; Kopfdaten lädt erst fetchMailboxMetadata. */
async function searchPendingUids(connection: ImapFlow, lastUid: number): Promise<number[]> {
  const found = await connection.search({ uid: String(lastUid + 1) + ':*' }, { uid: true });
  if (!found) throw new Error('Nachrichtenliste nicht lesbar.');
  // `n:*` enthält immer auch die größte vorhandene UID, selbst wenn sie kleiner als n ist.
  return found.filter((uid) => uid > lastUid).sort((a, b) => a - b);
}

async function fetchMailboxMetadata(
  connection: ImapFlow,
  uids: number[],
): Promise<FetchMessageObject[]> {
  const wanted = new Set(uids);
  const metadata = new Map<number, FetchMessageObject>();
  for await (const item of connection.fetch(
    uids.join(','),
    { uid: true, size: true, envelope: true },
    { uid: true },
  )) {
    if (wanted.has(item.uid)) metadata.set(item.uid, item);
  }
  // Der Cursor darf keine UID überspringen, deshalb nie in Antwortreihenfolge.
  return [...metadata.values()].sort((a, b) => a.uid - b.uid);
}

/**
 * Ausstehende Nachrichten in UID-Reihenfolge. Kopfdaten werden je Stapel
 * geladen; ab dem zweiten Stapel endet die Folge mit dem Zeitbudget.
 */
async function* pendingMessages(
  connection: ImapFlow,
  lastUid: number,
  deadline: number,
): AsyncGenerator<FetchMessageObject> {
  const uids = await searchPendingUids(connection, lastUid);
  const exhausted = (start: number) => start > 0 && Date.now() >= deadline;
  for (let start = 0; start < uids.length && !exhausted(start); start += POLL_BATCH_SIZE) {
    const batch = uids.slice(start, start + POLL_BATCH_SIZE);
    for (const item of await fetchMailboxMetadata(connection, batch)) {
      if (exhausted(start)) return;
      yield item;
    }
  }
}

async function upsertInboundMessage(
  tenantId: string,
  mailboxId: string,
  uidValidity: string,
  uid: number,
  subject: string,
): Promise<InboundMessage> {
  return withSystemContext(tenantId, (tx) =>
    tx.inboundMessage.upsert({
      where: {
        mailboxId_uidValidity_uid: { mailboxId, uidValidity, uid },
      },
      create: { mailboxId, uidValidity, uid, subject },
      update: {},
    }),
  );
}

async function blockInboundMessage(
  tenantId: string,
  messageId: string,
  bodyText: string,
): Promise<void> {
  await withSystemContext(tenantId, (tx) =>
    tx.inboundMessage.update({
      where: { id: messageId },
      data: { status: 'BLOCKED', bodyText },
    }),
  );
}

async function persistParsedMessage(
  tenantId: string,
  messageId: string,
  parsed: GeleseneNachricht,
): Promise<void> {
  const body = inboundText(parsed);
  await withSystemContext(tenantId, (tx) =>
    tx.inboundMessage.update({
      where: { id: messageId },
      data: {
        sender: cleanLine(parsed.absender, ADDRESSES_MAX),
        recipients: cleanLine(parsed.empfaenger, ADDRESSES_MAX),
        bodyText: body.text,
        bodyTruncated: body.truncated,
      },
    }),
  );
}

async function upsertInboundAttachment(
  tenantId: string,
  messageId: string,
  part: number,
  attachment: Anhang,
  mimeType: string,
  sha256: string,
): Promise<InboundAttachment> {
  return withSystemContext(tenantId, (tx) =>
    tx.inboundAttachment.upsert({
      where: { messageId_part: { messageId, part } },
      create: {
        messageId,
        part,
        filename: cleanLine(attachment.name, FILENAME_MAX) || 'Anhang',
        mimeType,
        sha256,
        sizeBytes: attachment.inhalt.length,
      },
      update: {},
    }),
  );
}

async function updateInboundAttachment(
  tenantId: string,
  attachmentId: string,
  data: {
    status: 'BLOCKED' | 'SCAN_ERROR' | 'PENDING';
    error?: string | null;
    storageKey?: string;
  },
): Promise<boolean> {
  const updated = await withSystemContext(tenantId, (tx) =>
    tx.inboundAttachment.updateMany({
      where: { id: attachmentId, documentId: null, status: { in: ['PENDING', 'SCAN_ERROR'] } },
      data,
    }),
  );
  return updated.count === 1;
}

async function releaseInboundAttachment(
  tenantId: string,
  mailboxId: string,
  attachmentId: string,
): Promise<boolean> {
  return withSystemContext(tenantId, async (tx) => {
    const modules = await readBooleanTenantModules(tx, tenantId);
    const mailbox = await tx.inboundMailbox.findFirst({
      where: { id: mailboxId, tenantId, enabled: true },
    });
    if (!modules.smartMailbox || !mailbox) return false;
    const released = await tx.inboundAttachment.updateMany({
      where: { id: attachmentId, documentId: null, status: { in: ['PENDING', 'SCAN_ERROR'] } },
      data: { status: 'CLEAN', error: null },
    });
    return released.count === 1;
  });
}

async function processInboundAttachment(
  tenantId: string,
  mailboxId: string,
  messageId: string,
  part: number,
  attachment: Anhang,
): Promise<boolean> {
  if (!(await stillEnabled(tenantId, mailboxId))) return false;
  const sha256 = createHash('sha256').update(attachment.inhalt).digest('hex');
  const kind = await classifyInboundAttachment(attachment.inhalt);
  const row = await upsertInboundAttachment(
    tenantId,
    messageId,
    part,
    attachment,
    kind.mime,
    sha256,
  );
  if (row.sha256 !== sha256 || row.sizeBytes !== attachment.inhalt.length) {
    // Der Empfangsnachweis ist unveränderlich; ein bereits geprüfter Anhang bleibt es auch.
    const reason = 'Anhangdaten haben sich bei gleicher Nachrichtenkennung geändert.';
    await updateInboundAttachment(tenantId, row.id, { status: 'BLOCKED', error: reason });
    throw new PermanentContentError(reason);
  }
  if (['CLEAN', 'IMPORTING', 'IMPORTED', 'BLOCKED'].includes(row.status)) return true;

  const scan = kind.blocked ? 'ERROR' : await scanBytes(attachment.inhalt);
  if (kind.blocked || scan === 'INFECTED') {
    await updateInboundAttachment(tenantId, row.id, {
      status: 'BLOCKED',
      error: kind.blocked ?? 'Schadsoftware erkannt.',
    });
    return true;
  }
  if (scan !== 'CLEAN') {
    const updated = await updateInboundAttachment(tenantId, row.id, {
      status: 'SCAN_ERROR',
      error: 'Virenscanner nicht verfügbar; keine Freigabe.',
    });
    if (!updated) return true;
    throw new Error('Virenscanner nicht verfügbar.');
  }

  const key = tenantId + '/inbound-staging/' + row.id + '/' + sha256;
  // MAIL-INBOX-001: a slow, expired poll must not reset another poll's CLEAN
  // result or a staff member's IMPORTING/IMPORTED archive claim.
  const prepared = await updateInboundAttachment(tenantId, row.id, {
    storageKey: key,
    status: 'PENDING',
  });
  if (!prepared) return true;
  await putObjectBytes(getBucketForTier('NONE'), key, attachment.inhalt, {
    contentType: kind.mime,
  });
  return releaseInboundAttachment(tenantId, mailboxId, row.id);
}

async function processInboundAttachments(
  tenantId: string,
  mailboxId: string,
  messageId: string,
  attachments: Anhang[],
): Promise<boolean> {
  for (let part = 0; part < attachments.length; part++) {
    const released = await processInboundAttachment(
      tenantId,
      mailboxId,
      messageId,
      part,
      attachments[part]!,
    );
    if (!released) return false;
  }
  return true;
}

async function parseMessage(source: Buffer): Promise<GeleseneNachricht> {
  try {
    return await leseNachricht(source);
  } catch (error) {
    // Die Nachricht liegt vollständig vor: Ein Urteil des Lesers wiederholt sich bei
    // jedem Lauf. Ist nur der Lesedienst gestört, bleibt sie ungelesen und wiederholbar.
    if (!(error instanceof LesedienstFehler) || !error.urteil) throw error;
    throw new PermanentContentError(
      'Nachricht ist nicht lesbar aufgebaut. Bitte im Mailprogramm öffnen.',
    );
  }
}

async function processInboundMessage(
  tenantId: string,
  account: InboundMailbox,
  connection: ImapFlow,
  uidValidity: string,
  item: FetchMessageObject,
): Promise<'ADVANCE' | 'STOP'> {
  const message = await upsertInboundMessage(
    tenantId,
    account.id,
    uidValidity,
    item.uid,
    cleanLine(item.envelope?.subject ?? '', SUBJECT_MAX),
  );
  if (message.status === 'COMPLETE' || message.status === 'BLOCKED') return 'ADVANCE';
  if ((item.size ?? MAX_UPLOAD_BYTES + 1) > MAX_UPLOAD_BYTES) {
    await blockInboundMessage(tenantId, message.id, 'Nachricht überschreitet das Größenlimit.');
    return 'ADVANCE';
  }

  const source = await loadMessageSource(connection, message);
  if (!source) {
    await blockInboundMessage(tenantId, message.id, 'Nachricht überschreitet das Größenlimit.');
    return 'ADVANCE';
  }
  const parsed = await parseMessage(source);
  // MAIL-INBOX-001: A permanent content limit must not hold the mailbox cursor
  // forever. Keep the receipt blocked and continue with subsequent messages.
  if (!parsed.anhaenge) {
    await blockInboundMessage(
      tenantId,
      message.id,
      `Nachricht überschreitet das Limit von ${MAX_ANHAENGE} Anhängen.`,
    );
    return 'ADVANCE';
  }
  await persistParsedMessage(tenantId, message.id, parsed);
  const released = await processInboundAttachments(
    tenantId,
    account.id,
    message.id,
    parsed.anhaenge,
  );
  if (!released) return 'STOP';
  await withSystemContext(tenantId, (tx) =>
    tx.inboundMessage.update({ where: { id: message.id }, data: { status: 'COMPLETE' } }),
  );
  return 'ADVANCE';
}

/**
 * MAIL-INBOX-001: Dauerhafte Inhaltsfehler sperren nur die betroffene
 * Nachricht, der Cursor läuft weiter. Transport-, Scanner-, Lesedienst- und Speicherfehler
 * bleiben wiederholbar und halten ihn an.
 */
async function importInboundMessage(
  tenantId: string,
  account: InboundMailbox,
  connection: ImapFlow,
  uidValidity: string,
  item: FetchMessageObject,
): Promise<'ADVANCE' | 'STOP'> {
  try {
    return await processInboundMessage(tenantId, account, connection, uidValidity, item);
  } catch (error) {
    const reason = permanentContentReason(error);
    if (reason === null) throw error;
    const message = await upsertInboundMessage(tenantId, account.id, uidValidity, item.uid, '');
    await blockInboundMessage(tenantId, message.id, reason);
    return 'ADVANCE';
  }
}

async function runMailboxPoll(
  tenantId: string,
  account: InboundMailbox,
  connection: ImapFlow,
  deadline: number,
): Promise<void> {
  const mailbox = await connection.mailboxOpen(account.folder, { readOnly: true });
  const uidValidity = String(mailbox.uidValidity);
  if (account.uidValidity && uidValidity !== account.uidValidity)
    throw new Error(
      'UIDVALIDITY_CHANGED: Synchronisierung angehalten. Kontrollierter Neuabgleich erforderlich.',
    );
  if (!(await updateMailbox(tenantId, account, { uidValidity }))) return;
  for await (const item of pendingMessages(connection, account.lastUid, deadline)) {
    if (!(await stillEnabled(tenantId, account.id))) break;
    const outcome = await importInboundMessage(tenantId, account, connection, uidValidity, item);
    if (outcome === 'STOP') return;
    if (!(await updateMailbox(tenantId, account, { lastUid: item.uid }))) return;
  }
  await updateMailbox(tenantId, account, { lastSuccessAt: new Date(), lastError: null });
}

/** Antwortcodes (RFC 5530), mit denen ein Server vorübergehend ablehnt. */
const TEMPORARY_LOGIN_CODES = new Set(['UNAVAILABLE', 'INUSE', 'LIMIT', 'SERVERBUG']);

/**
 * Hat der Server die Anmeldung selbst abgelehnt? imapflow meldet das nur in
 * eigenen Feldern; die Fehlermeldung lautet dann bloß „Command failed“.
 */
function loginRejected(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  const { authenticationFailed, serverResponseCode } = error as ImapFlowError;
  return (
    authenticationFailed === true &&
    !TEMPORARY_LOGIN_CODES.has(serverResponseCode?.toUpperCase() ?? '')
  );
}

function mailboxErrorState(
  account: InboundMailbox,
  error: unknown,
): {
  lastError: string;
  enabled?: false;
} {
  if (error instanceof LesedienstFehler)
    return {
      lastError:
        'Abruf angehalten: Der Lesedienst liest gerade keine Dateien. Nachrichten bleiben ungelesen, der nächste Abruf versucht es erneut.',
    };
  const text = error instanceof Error ? error.message : '';
  const rejected = loginRejected(error);
  // Jede weitere Anmeldung mit abgelehnten Zugangsdaten kann das Konto sperren.
  if (rejected && account.provider !== 'MICROSOFT365')
    return {
      lastError:
        'Anmeldung vom Mailserver abgelehnt, Abruf pausiert. Zugangsdaten und IMAP-Freigabe prüfen, Zugangsdaten bei Bedarf ersetzen und den Abruf wieder aktivieren.',
      enabled: false,
    };
  const reconnect =
    /interaction_required|invalid_grant|RECONNECT|invalid_client/.test(text) ||
    (account.provider === 'MICROSOFT365' &&
      (rejected || /AUTHENTICATE|AUTHENTICATION|authentication failed/i.test(text)));
  const lastError = reconnect
    ? 'Microsoft-Verbindung erneuern.'
    : text.startsWith('UIDVALIDITY_CHANGED')
      ? text
      : 'Abruf fehlgeschlagen. TLS, Zugang, IMAP-Freigabe und Virenscanner prüfen.';
  return reconnect || text.startsWith('UIDVALIDITY_CHANGED')
    ? { lastError, enabled: false }
    : { lastError };
}

/** Read-only IMAP. Durable receipts survive process crashes independently of the cursor. */
export async function pollMailbox(
  tenantId: string,
  id: string,
  { budgetMs = MAILBOX_POLL_BUDGET_MS }: { budgetMs?: number } = {},
): Promise<void> {
  const deadline = Date.now() + budgetMs;
  const account = await claimMailbox(tenantId, id);
  if (!account) return;
  let connection: ImapFlow | undefined;
  try {
    connection = await connectMailbox(account);
    await runMailboxPoll(tenantId, account, connection, deadline);
  } catch (error) {
    // Do not leak provider errors, tokens, subjects or credentials into logs.
    const state = mailboxErrorState(account, error);
    await updateMailbox(tenantId, account, state);
  } finally {
    if (connection) await connection.logout().catch(() => connection?.close());
    await withSystemContext(tenantId, (tx) =>
      tx.inboundMailbox.updateMany({
        where: { id, tenantId, claimedUntil: account.claimedUntil },
        data: { claimedUntil: null },
      }),
    );
  }
}
