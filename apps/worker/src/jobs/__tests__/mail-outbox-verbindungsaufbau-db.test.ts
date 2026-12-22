// =============================================================================
// Mail-Outbox bei nicht erreichbarem Mailserver, gegen echtes PostgreSQL und
// eine lokale SMTP-Attrappe (TLS, freier Port von 127.0.0.1).
//
// Echt sind processMailOutbox, sendTemplateMail und nodemailer. Kommt keine
// Verbindung zustande oder scheitert der Versand schon davor, ist die Mail
// nachweislich nicht übergeben: RETRY_PENDING, später genau eine Zustellung.
// Gegenprobe: Bricht die Verbindung nach DATA ab, bleibt der Ausgang UNKNOWN
// und es gibt keinen zweiten Versand.
//
// Fachkatalog: MAIL-OUTBOX-001
// =============================================================================

import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import * as tls from 'node:tls';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { enqueueDirectMailTx } from '@taxtronik/mail/outbox';

const enabled = process.env['WORKER_DB_TEST'] === '1' || process.env['DB_TESTS'] === '1';
if (!enabled && process.env['CI'] === 'true') {
  throw new Error(
    'WORKER_DB_TEST=1 oder DB_TESTS=1 fehlt: in CI wird keine DB-Suite übersprungen.',
  );
}

vi.mock('../../logger', () => ({
  log: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));

import { createTenantFixture, deleteTenantFixtures } from '../../__tests__/app-role-db';
import { notifyClientContacts, sendTemplateMail } from '../../mail';
import { notify } from '../../notify';
import { prismaOwner } from '../../prisma-owner';
import { withWorkerTenantContext } from '../../tenant-context';
import { processMailOutbox, type MailOutboxDeliveryDeps } from '../mail-outbox';

const describeDb = enabled ? describe : describe.skip;

/** Selbstsigniertes Einmal-Zertifikat; nur dieser Testprozess vertraut ihm. */
function einmalZertifikat(): { key: string; cert: string } {
  const ordner = mkdtempSync(join(tmpdir(), 'smtp-attrappe-'));
  try {
    execFileSync(
      'openssl',
      [
        ...['req', '-x509', '-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:prime256v1'],
        ...['-nodes', '-days', '1', '-subj', '/CN=smtp.test'],
        ...['-addext', 'subjectAltName=IP:127.0.0.1'],
        ...['-addext', 'basicConstraints=critical,CA:TRUE'],
        ...['-addext', 'keyUsage=critical,digitalSignature,keyCertSign'],
        ...['-keyout', join(ordner, 'schluessel.pem'), '-out', join(ordner, 'zertifikat.pem')],
      ],
      { stdio: 'ignore' },
    );
    return {
      key: readFileSync(join(ordner, 'schluessel.pem'), 'utf8'),
      cert: readFileSync(join(ordner, 'zertifikat.pem'), 'utf8'),
    };
  } finally {
    rmSync(ordner, { recursive: true, force: true });
  }
}

/** Mailserver, der jede Nachricht annimmt oder nach ihrem Empfang wortlos abbricht. */
class SmtpAttrappe {
  empfangen = 0;
  abbruchNachDaten = false;
  private server: tls.Server | null = null;
  private readonly sockets = new Set<tls.TLSSocket>();

  constructor(private readonly zertifikat: { key: string; cert: string }) {}

  async starte(port = 0): Promise<number> {
    const server = tls.createServer(this.zertifikat, (socket) => this.bediene(socket));
    this.server = server;
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject);
      server.listen(port, '127.0.0.1', resolve);
    });
    return (server.address() as AddressInfo).port;
  }

  async stoppe(): Promise<void> {
    const server = this.server;
    this.server = null;
    for (const socket of this.sockets) socket.destroy();
    if (server) await new Promise<void>((resolve) => server.close(() => resolve()));
  }

  private bediene(socket: tls.TLSSocket): void {
    this.sockets.add(socket);
    socket.on('close', () => this.sockets.delete(socket));
    socket.on('error', () => undefined);
    socket.setEncoding('utf8');
    const antworte = (zeile: string) => socket.write(`${zeile}\r\n`);
    let puffer = '';
    let inhalt = false;
    antworte('220 attrappe.test ESMTP');
    socket.on('data', (teil: string) => {
      puffer += teil;
      for (;;) {
        const trenner = inhalt ? '\r\n.\r\n' : '\r\n';
        const ende = puffer.indexOf(trenner);
        if (ende < 0) return;
        const zeile = puffer.slice(0, ende);
        puffer = puffer.slice(ende + trenner.length);
        if (inhalt) {
          inhalt = false;
          this.empfangen += 1;
          if (this.abbruchNachDaten) return void socket.destroy();
          antworte('250 2.0.0 angenommen');
        } else if (zeile.toUpperCase() === 'DATA') {
          inhalt = true;
          antworte('354 Daten senden');
        } else {
          antworte(zeile.toUpperCase() === 'QUIT' ? '221 2.0.0 Ende' : '250 ok');
        }
      }
    });
  }
}

describeDb('Mail-Outbox: Mailserver nicht erreichbar', () => {
  let server: SmtpAttrappe;
  let tenantId = '';
  let clientId = '';
  let handoverId = '';
  const deps: MailOutboxDeliveryDeps = {
    db: prismaOwner,
    runAtomic: (tenant, fn) => withWorkerTenantContext(tenant, fn),
    sendTemplateMail,
    notifyClientContacts,
    loadAttachment: vi.fn(),
    notifyStaff: (tx, input) => notify(tx, input),
    log: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
  };

  const einstellung = async (key: string, value: object) => {
    await prismaOwner.tenantSetting.upsert({
      where: { tenantId_key: { tenantId, key } },
      create: { tenantId, key, value },
      update: { value },
    });
  };
  const mailserver = (host: string, port: number) =>
    einstellung('mail.smtp', { host, port, secure: true, user: '', from: 'kanzlei@example.test' });
  const lies = (id: string) => prismaOwner.mailOutbox.findUniqueOrThrow({ where: { id } });

  async function beauftrage(n8nEvent?: 'client.handover.ready'): Promise<string> {
    return withWorkerTenantContext(tenantId, (tx) =>
      enqueueDirectMailTx(
        tx,
        {
          tenantId,
          clientId,
          purpose: 'handover-ready',
          resource: { type: 'client_handover', id: handoverId },
          staffHref: `/staff/clients/${clientId}`,
        },
        {
          slug: 'handover-ready',
          to: 'max@example.test',
          vars: { label: 'Belege' },
          fallback: { subject: 'Abholbereit', bodyMd: '{{label}}' },
          ...(n8nEvent ? { n8nEvent } : {}),
        },
      ),
    );
  }

  /** Eindeutig nicht versendet: Wiederholung geplant, kein Hinweis an die Kanzlei. */
  async function erwarteWiederholung(id: string, grund: RegExp) {
    const auftrag = await lies(id);
    expect(auftrag).toMatchObject({ status: 'RETRY_PENDING', attemptCount: 1 });
    expect(auftrag.lastError).toMatch(grund);
    expect(await prismaOwner.notification.count({ where: { tenantId } })).toBe(0);
    return new Date(auftrag.nextAttemptAt!.getTime() + 1_000);
  }

  beforeAll(async () => {
    const zertifikat = einmalZertifikat();
    tls.setDefaultCACertificates([...tls.getCACertificates('default'), zertifikat.cert]);
    server = new SmtpAttrappe(zertifikat);
    tenantId = await createTenantFixture(prismaOwner, 'mail-verbindung');
    clientId = (
      await prismaOwner.client.create({
        data: { tenantId, name: 'Max Beispiel GmbH', kind: 'JURPERS' },
      })
    ).id;
    const staffId = (
      await prismaOwner.staffUser.create({
        data: {
          tenantId,
          email: `anna-${randomUUID()}@example.test`,
          fullName: 'Anna Muster',
          passwordHash: 'synthetic',
        },
      })
    ).id;
    handoverId = (
      await prismaOwner.clientHandover.create({
        data: { tenantId, clientId, label: 'Belege', status: 'READY', createdByStaff: staffId },
      })
    ).id;
  });

  beforeEach(async () => {
    server.empfangen = 0;
    server.abbruchNachDaten = false;
    await prismaOwner.mailOutbox.deleteMany({ where: { tenantId } });
    await prismaOwner.notification.deleteMany({ where: { tenantId } });
    await prismaOwner.tenantSetting.deleteMany({ where: { tenantId } });
  });

  afterEach(() => server.stoppe());
  afterAll(async () => {
    await deleteTenantFixtures(prismaOwner, [tenantId]);
    await prismaOwner.$disconnect();
  });

  it('wiederholt nach abgelehnter Verbindung und stellt danach genau einmal zu', async () => {
    const port = await server.starte();
    await server.stoppe();
    await mailserver('127.0.0.1', port);
    const id = await beauftrage();

    expect(await processMailOutbox(deps, { tenantId })).toMatchObject({
      processed: 1,
      retryPending: 1,
      escalated: 0,
    });
    const faellig = await erwarteWiederholung(id, /Mailserver war nicht erreichbar/);

    await server.starte(port);
    expect(await processMailOutbox(deps, { tenantId, now: faellig })).toMatchObject({
      providerAccepted: 1,
    });
    expect(await lies(id)).toMatchObject({ status: 'PROVIDER_ACCEPTED', attemptCount: 2 });
    expect(await processMailOutbox(deps, { tenantId, now: faellig })).toMatchObject({
      processed: 0,
    });
    expect(server.empfangen).toBe(1);
  });

  it('wiederholt nach gescheiterter Namensauflösung', async () => {
    await mailserver('mailserver.invalid', 465);
    const id = await beauftrage();
    await processMailOutbox(deps, { tenantId });
    await erwarteWiederholung(id, /Mailserver war nicht erreichbar/);
  });

  it('wiederholt nach einer Ausnahme vor dem Versand (hier: kein n8n-Emitter registriert)', async () => {
    await mailserver('127.0.0.1', await server.starte());
    await einstellung('mail.dispatch', { mode: 'BOTH' });
    const id = await beauftrage('client.handover.ready');
    await processMailOutbox(deps, { tenantId });
    await erwarteWiederholung(id, /nicht vorbereitet werden/);
    expect(server.empfangen).toBe(0);
  });

  it('sendet nach einem Abbruch hinter DATA nie erneut (UNKNOWN)', async () => {
    server.abbruchNachDaten = true;
    await mailserver('127.0.0.1', await server.starte());
    const id = await beauftrage();

    expect(await processMailOutbox(deps, { tenantId })).toMatchObject({
      retryPending: 0,
      escalated: 1,
    });
    expect(await lies(id)).toMatchObject({ status: 'UNKNOWN', nextAttemptAt: null });
    const morgen = new Date(Date.now() + 24 * 60 * 60_000);
    expect(await processMailOutbox(deps, { tenantId, now: morgen })).toMatchObject({
      processed: 0,
    });
    expect(server.empfangen).toBe(1);
  });
});
