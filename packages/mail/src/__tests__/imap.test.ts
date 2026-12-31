// Fachkatalog: MAIL-INBOX-001
type FakeRow = Record<string, unknown>;
import { Readable } from 'node:stream';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
const m = vi.hoisted(() => ({
  tx: null as unknown as ReturnType<typeof makeTx>,
  enabled: true,
  options: null as unknown,
  open: vi.fn(),
  download: vi.fn(),
  logout: vi.fn(),
  scan: vi.fn(),
  put: vi.fn(),
  parse: vi.fn(),
  connect: vi.fn(),
  uids: [1],
  search: vi.fn(),
}));
vi.mock('@taxtronik/db', () => ({
  withSystemContext: async (_tenant: string, fn: (tx: ReturnType<typeof makeTx>) => unknown) =>
    fn(m.tx),
}));
vi.mock('@taxtronik/db/tenant-modules', () => ({
  readBooleanTenantModules: async () => ({ smartMailbox: m.enabled }),
}));
vi.mock('@taxtronik/crypto', async () => ({
  ...(await import('@taxtronik/crypto/secret-slots')),
  encryptSecret: (x: string) => x,
  decryptSecret: (x: string) => x,
}));
vi.mock('@taxtronik/storage', () => ({
  scanBytes: m.scan,
  putObjectBytes: m.put,
  getBucketForTier: () => 'staging',
  MAX_UPLOAD_BYTES: 25 * 1024 * 1024,
  detectMimeFromMagicBytes: (b: Buffer) =>
    b.subarray(0, 4).toString() === '%PDF' ? 'application/pdf' : null,
}));
vi.mock('@taxtronik/lesedienst', async () => ({
  ...(await import('@taxtronik/lesedienst/fehler')),
  MAX_ANHAENGE: 50,
  leseNachricht: m.parse,
}));
vi.mock('@azure/msal-node', () => ({ ConfidentialClientApplication: class {} }));
vi.mock('../attachments', () => ({
  classifyInboundAttachment: async (bytes: Buffer) => ({
    mime: 'application/pdf',
    blocked: bytes.includes(Buffer.from('/Encrypt'))
      ? 'Verschlüsseltes PDF'
      : bytes.subarray(0, 4).toString() === '%PDF'
        ? null
        : 'Nicht prüfbar',
  }),
}));
vi.mock('imapflow', () => ({
  ImapFlow: class {
    constructor(options: unknown) {
      m.options = options;
    }
    on = vi.fn();
    connect = m.connect;
    mailboxOpen = m.open;
    download = m.download;
    logout = m.logout;
    close = vi.fn();
    search = m.search;
    async *fetch(range: string) {
      for (const uid of m.uids.filter((candidate) => range.split(',').includes(String(candidate))))
        yield { uid, size: 512, envelope: { subject: '<script>alert(1)</script>' } };
    }
  },
}));
import { LesedienstFehler } from '@taxtronik/lesedienst/fehler';
import { classifyInboundAttachment, pollMailbox, IMAP_SCOPES } from '../imap';
/** Gelesene Nachricht mit den Anhängen als [Name, Inhalt]. */
const nachricht = (...anhaenge: [string, string][]) => ({
  absender: 'Fake <boss@example.test>',
  empfaenger: 'client-alias@example.test',
  text: 'Text only',
  vollstaendig: true,
  anhaenge: anhaenge.map(([name, inhalt]) => ({ name, inhalt: Buffer.from(inhalt) })),
});
let account: FakeRow;
let message: FakeRow | undefined;
let attachment: FakeRow | undefined;
const messages = new Map<number, FakeRow>();
function makeTx() {
  return {
    inboundMailbox: {
      updateMany: async ({ where, data }: { where: FakeRow; data: FakeRow }) => {
        if (where.enabled === true && !account.enabled) return { count: 0 };
        if (where.OR) {
          if (account.claimedUntil && (account.claimedUntil as Date) >= new Date())
            return { count: 0 };
        } else if (
          (where.claimedUntil as Date | null)?.getTime() !==
          (account.claimedUntil as Date | null)?.getTime()
        ) {
          return { count: 0 };
        }
        Object.assign(account, data);
        return { count: 1 };
      },
      findUnique: async () => ({ ...account }),
      findFirst: async () => (account.enabled ? account : null),
      update: async ({ data }: { data: FakeRow }) => Object.assign(account, data),
    },
    inboundMessage: {
      upsert: async ({ create }: { create: FakeRow }) => {
        message = messages.get(create.uid as number);
        if (!message) {
          message = { id: 'message-' + create.uid, status: 'PENDING', ...create };
          messages.set(create.uid as number, message);
        }
        return message;
      },
      update: async ({ data }: { data: FakeRow }) => Object.assign(message!, data),
    },
    inboundAttachment: {
      upsert: async ({ create }: { create: FakeRow }) =>
        attachment ?? (attachment = { id: 'attachment', status: 'PENDING', ...create }),
      updateMany: async ({
        where,
        data,
      }: {
        where: { status: { in: string[] } };
        data: FakeRow;
      }) => {
        if (
          !attachment ||
          attachment.documentId ||
          !where.status.in.includes(attachment.status as string)
        )
          return { count: 0 };
        Object.assign(attachment, data);
        return { count: 1 };
      },
    },
  };
}
beforeEach(() => {
  vi.clearAllMocks();
  m.enabled = true;
  message = undefined;
  messages.clear();
  m.uids = [1];
  attachment = undefined;
  account = {
    id: 'mailbox',
    tenantId: 'tenant',
    provider: 'IMAP',
    host: 'mail.example.test',
    port: 993,
    username: 'inbox@example.test',
    folder: 'INBOX',
    secretEnc: 'secret',
    enabled: true,
    uidValidity: null,
    lastUid: 0,
    claimedUntil: null,
  };
  m.open.mockResolvedValue({ uidValidity: 1n });
  m.download.mockImplementation(async () => ({
    content: Readable.from([Buffer.from('synthetic MIME')]),
  }));
  m.logout.mockResolvedValue(undefined);
  m.connect.mockResolvedValue(undefined);
  m.search.mockImplementation(async () => m.uids);
  m.scan.mockResolvedValue('CLEAN');
  m.put.mockResolvedValue(undefined);
  m.parse.mockResolvedValue(nachricht(['receipt.pdf', '%PDF-1.7\nsynthetic']));
  m.tx = makeTx();
});
afterEach(() => vi.useRealTimers());
describe('read-only receipt import', () => {
  it('MAIL-INBOX-001 preserves an archive claim when an older poll finishes scanning later', async () => {
    vi.useFakeTimers();
    let finishScan: (value: string) => void = () => {};
    let notifyScan: () => void = () => {};
    const scanStarted = new Promise<void>((resolve) => {
      notifyScan = resolve;
    });
    m.scan.mockImplementationOnce(
      () =>
        new Promise<string>((resolve) => {
          finishScan = resolve;
          notifyScan();
        }),
    );
    const olderPoll = pollMailbox('tenant', 'mailbox');
    await scanStarted;
    // Models a new claimant after the older poll's ten-minute lease expired.
    vi.setSystemTime(Date.now() + 11 * 60_000);
    await pollMailbox('tenant', 'mailbox');
    expect(attachment!.status).toBe('CLEAN');
    attachment!.status = 'IMPORTED';
    attachment!.documentId = 'archived-document';
    finishScan('CLEAN');
    await olderPoll;
    expect(attachment!.status).toBe('IMPORTED');
    expect(attachment!.documentId).toBe('archived-document');
  });

  it('MAIL-INBOX-001 does not release a newer poll lease when the old connection ends', async () => {
    let finishLogout: () => void = () => {};
    let notifyLogout: () => void = () => {};
    const logoutStarted = new Promise<void>((resolve) => {
      notifyLogout = resolve;
    });
    m.logout.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          finishLogout = resolve;
          notifyLogout();
        }),
    );
    const olderPoll = pollMailbox('tenant', 'mailbox');
    await logoutStarted;
    const newerClaim = new Date(Date.now() + 20 * 60_000);
    account.claimedUntil = newerClaim;
    finishLogout();
    await olderPoll;
    expect(account.claimedUntil).toEqual(newerClaim);
  });

  it('MAIL-INBOX-001 preserves newer cursor and error state after a stale scan completes', async () => {
    m.scan.mockImplementationOnce(async () => {
      account.claimedUntil = new Date(Date.now() + 20 * 60_000);
      account.lastUid = 42;
      account.lastError = 'newer poll error';
      return 'CLEAN';
    });
    await pollMailbox('tenant', 'mailbox');
    expect(account.lastUid).toBe(42);
    expect(account.lastError).toBe('newer poll error');
  });

  it('MAIL-INBOX-001 does not disable a newer claimant after a stale authentication error', async () => {
    m.connect.mockImplementationOnce(async () => {
      account.claimedUntil = new Date(Date.now() + 20 * 60_000);
      account.lastError = null;
      throw new Error('invalid_grant');
    });
    await pollMailbox('tenant', 'mailbox');
    expect(account.enabled).toBe(true);
    expect(account.lastError).toBeNull();
  });
  it('MAIL-INBOX-001 blocks an excessive attachment count and still imports the next UID', async () => {
    m.uids = [1, 2];
    m.parse.mockResolvedValueOnce({ ...nachricht(), anhaenge: null });
    await pollMailbox('tenant', 'mailbox');
    expect(messages.get(1)?.status).toBe('BLOCKED');
    expect(messages.get(1)?.bodyText).toContain('50 Anhängen');
    expect(messages.get(2)?.status).toBe('COMPLETE');
    expect(account.lastUid).toBe(2);
    expect(m.put).toHaveBeenCalledTimes(1);
    await pollMailbox('tenant', 'mailbox');
    expect(m.parse).toHaveBeenCalledTimes(2);
    expect(account.lastUid).toBe(2);
  });

  it('opens with verified TLS and readonly mode; stages scanned bytes without creating an archive document', async () => {
    await pollMailbox('tenant', 'mailbox');
    expect(m.options).toMatchObject({
      secure: true,
      tls: { rejectUnauthorized: true },
      logger: false,
      auth: { user: 'inbox@example.test' },
    });
    expect(m.open).toHaveBeenCalledWith('INBOX', { readOnly: true });
    expect(m.download).toHaveBeenCalledWith('1', undefined, {
      uid: true,
      maxBytes: 25 * 1024 * 1024 + 1,
      chunkSize: 65536,
    });
    expect(attachment!.status).toBe('CLEAN');
    expect(attachment!.documentId).toBeUndefined();
    expect(m.scan).toHaveBeenCalledOnce();
    expect(m.put).toHaveBeenCalledOnce();
    expect(account.lastUid).toBe(1);
  });
  it('replays a committed receipt without downloading it and recovers a lagging cursor', async () => {
    await pollMailbox('tenant', 'mailbox');
    account.lastUid = 0;
    m.download.mockClear();
    await pollMailbox('tenant', 'mailbox');
    expect(m.download).not.toHaveBeenCalled();
    expect(account.lastUid).toBe(1);
    expect(m.put).toHaveBeenCalledOnce();
  });
  it('fails closed on scanner outage then resumes exactly the same attachment', async () => {
    m.scan.mockResolvedValueOnce('ERROR');
    await pollMailbox('tenant', 'mailbox');
    expect(attachment!.status).toBe('SCAN_ERROR');
    expect(m.put).not.toHaveBeenCalled();
    expect(account.lastUid).toBe(0);
    await pollMailbox('tenant', 'mailbox');
    expect(attachment!.status).toBe('CLEAN');
    expect(m.put).toHaveBeenCalledOnce();
    expect(account.lastUid).toBe(1);
  });
  it('never provides infected or encrypted bytes', async () => {
    m.scan.mockResolvedValue('INFECTED');
    await pollMailbox('tenant', 'mailbox');
    expect(attachment!.status).toBe('BLOCKED');
    expect(m.put).not.toHaveBeenCalled();
    expect(
      (await classifyInboundAttachment(Buffer.from('%PDF-1.7 /Encrypt 1 0 R'))).blocked,
    ).toContain('Verschlüsseltes');
    expect((await classifyInboundAttachment(Buffer.from('PK archive'))).blocked).not.toBeNull();
  });
  it('pauses before import if UIDVALIDITY changed', async () => {
    account.uidValidity = 'previous';
    await pollMailbox('tenant', 'mailbox');
    expect(account.enabled).toBe(false);
    expect(account.lastError).toContain('UIDVALIDITY_CHANGED');
    expect(m.download).not.toHaveBeenCalled();
  });
  it('makes no connection when the module is disabled', async () => {
    m.enabled = false;
    await pollMailbox('tenant', 'mailbox');
    expect(m.connect).not.toHaveBeenCalled();
  });
  it('does not release staged bytes when the module is disabled during storage I/O', async () => {
    m.put.mockImplementationOnce(async () => {
      m.enabled = false;
    });
    await pollMailbox('tenant', 'mailbox');
    expect(attachment!.status).toBe('PENDING');
    expect(account.lastUid).toBe(0);
    expect(account.claimedUntil).toBeNull();
  });
  // Ein Parserfehler an der vollständig geladenen Nachricht tritt bei jedem Lauf
  // gleich auf: Sie wird gesperrt, statt das ganze Postfach anzuhalten.
  it('MAIL-INBOX-001 blocks corrupt MIME without releasing an attachment and imports the next UID', async () => {
    m.uids = [1, 2];
    m.parse.mockRejectedValueOnce(new LesedienstFehler('unlesbar'));
    await pollMailbox('tenant', 'mailbox');
    expect(messages.get(1)?.status).toBe('BLOCKED');
    expect(messages.get(1)?.bodyText).toContain('nicht lesbar');
    expect(messages.get(2)?.status).toBe('COMPLETE');
    expect(m.put).toHaveBeenCalledOnce();
    expect(account.lastUid).toBe(2);
    expect(account.lastError).toBeNull();
  });
  it('MAIL-INBOX-001 holds the cursor and names the cause while the Lesedienst is down', async () => {
    m.uids = [1, 2];
    m.parse.mockRejectedValueOnce(new LesedienstFehler('gestoert'));
    await pollMailbox('tenant', 'mailbox');
    expect(message!.status).toBe('PENDING');
    expect([...messages.keys()]).toEqual([1]);
    expect(m.put).not.toHaveBeenCalled();
    expect(account.lastUid).toBe(0);
    expect(account.lastError).toContain('Lesedienst');
    expect(account.enabled).toBe(true);
    await pollMailbox('tenant', 'mailbox');
    expect(messages.get(1)?.status).toBe('COMPLETE');
    expect(account.lastUid).toBe(2);
    expect(account.lastError).toBeNull();
  });
  it('MAIL-INBOX-001 processes headers in UID order whatever order the server answers in', async () => {
    m.uids = [3, 1, 2];
    m.scan.mockResolvedValueOnce('CLEAN').mockResolvedValueOnce('ERROR');
    m.tx.inboundAttachment.upsert = async ({ create }: { create: FakeRow }) =>
      (attachment = { id: 'attachment-' + create.messageId, status: 'PENDING', ...create });
    await pollMailbox('tenant', 'mailbox');
    // UID 2 scheitert am Scanner: UID 3 darf noch nicht verarbeitet sein.
    expect([...messages.keys()]).toEqual([1, 2]);
    expect(account.lastUid).toBe(1);
  });
  it('MAIL-INBOX-001 keeps the cursor when the server refuses the search', async () => {
    m.search.mockResolvedValueOnce(false);
    await pollMailbox('tenant', 'mailbox');
    expect(messages.size).toBe(0);
    expect(account.lastUid).toBe(0);
    expect(account.lastError).toBeTruthy();
    await pollMailbox('tenant', 'mailbox');
    expect(account.lastUid).toBe(1);
  });
  // Die Bytes zu einer UID sind unveränderlich. Weichen sie ab, wird der Anhang nie
  // freigegeben; auch das ist ein dauerhafter Zustand und hält das Postfach nicht an.
  it('rejects changed attachment bytes for an existing immutable receipt', async () => {
    m.scan.mockResolvedValueOnce('ERROR');
    await pollMailbox('tenant', 'mailbox');
    m.parse.mockResolvedValueOnce(nachricht(['receipt.pdf', '%PDF-other bytes']));
    await pollMailbox('tenant', 'mailbox');
    expect(m.put).not.toHaveBeenCalled();
    expect(attachment!.status).toBe('BLOCKED');
    expect(attachment!.error).toContain('geändert');
    expect(message!.status).toBe('BLOCKED');
    expect(account.lastUid).toBe(1);
  });
  it('keeps a download without content retryable and holds the cursor (MAIL-INBOX-001)', async () => {
    m.download.mockResolvedValueOnce({});
    await pollMailbox('tenant', 'mailbox');
    expect(account.lastUid).toBe(0);
    expect(message!.status).not.toBe('BLOCKED');
    expect(m.parse).not.toHaveBeenCalled();
    expect(m.put).not.toHaveBeenCalled();
    expect(account.lastError).toBeTruthy();
    m.download.mockClear();
    await pollMailbox('tenant', 'mailbox');
    expect(m.download).toHaveBeenCalledTimes(1);
    expect(account.lastUid).toBe(1);
    expect(account.lastError).toBeNull();
  });
  it('blocks oversized streamed bytes despite forged small metadata without parsing or staging', async () => {
    m.download.mockResolvedValueOnce({
      content: Readable.from([Buffer.alloc(25 * 1024 * 1024), Buffer.from('x')]),
    });
    await pollMailbox('tenant', 'mailbox');
    expect(message!.status).toBe('BLOCKED');
    expect(account.lastUid).toBe(1);
    expect(m.parse).not.toHaveBeenCalled();
    expect(m.put).not.toHaveBeenCalled();
  });
  it('requests only delegated IMAP and sign-in scopes', () => {
    expect(IMAP_SCOPES).toEqual([
      'https://outlook.office.com/IMAP.AccessAsUser.All',
      'offline_access',
      'openid',
      'profile',
    ]);
  });
});
