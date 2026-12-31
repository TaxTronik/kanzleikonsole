// Fachkatalog: DOC-VERSION-IMMUTABILITY-001
//
// Der Object Store beantwortet jeden Beleg des Exports sofort. Nur ein anderes Objekt, das im
// selben Webprozess jemand anders liest, bleibt ohne Antwort. Dessen Zeitüberschreitung lässt den
// gemeinsamen Client pausieren; der Export darf deshalb keinen Beleg als FEHLT führen.
import { createHash } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { setTimeout as sleep } from 'node:timers/promises';
import { NextRequest } from 'next/server';
import { unzipSync } from 'fflate';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { dbSuite } from '@taxtronik/db/testing/db-suite';
import {
  createInboxDbFixture,
  staffSessionOf,
  type InboxDbFixture,
} from '@/server/inbox/__tests__/inbox-db-fixture';

const h = vi.hoisted(() => ({ staff: null as unknown }));
vi.mock('@/server/auth/staff', () => ({
  staffAuth: async () => h.staff,
  fibuAuditorAuth: async () => null,
}));
vi.mock('@/server/rate-limit', () => ({
  getClientIp: () => '127.0.0.1',
  checkStaffExportLimit: async () => ({ ok: true }),
}));
vi.mock('@taxtronik/config/profile', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  selectedEnvProfile: () => 'web',
}));

import { prisma } from '@taxtronik/db';
import { prismaOwner as owner } from '@taxtronik/db/owner-client';
import { fetchVerifiedObjectBytes } from '@taxtronik/storage';
import { GET } from '../route';

const BELEGE = 600;
const BYTES = Buffer.from('%PDF-1.7\nBeleg');

dbSuite('DATEV-Belegexport neben der hängenden Anfrage einer anderen Person', () => {
  let f: InboxDbFixture;
  let server: Server;

  beforeAll(async () => {
    server = createServer(async (req, res) => {
      if (req.url?.includes('haengt')) return;
      await sleep(15);
      res.writeHead(200, { 'content-length': BYTES.length, 'content-type': 'application/pdf' });
      res.end(BYTES);
    });
    await new Promise<void>((fertig) => server.listen(0, '127.0.0.1', fertig));
    process.env['S3_ENDPOINT'] = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    f = await createInboxDbFixture(owner);
    h.staff = staffSessionOf(f.tenantId, f.adminId, 'ADMIN');
    for (let nr = 1; nr <= BELEGE; nr++) {
      const { id } = await owner.document.create({
        data: {
          tenantId: f.tenantId,
          clientId: f.clientId,
          title: `Beleg ${nr}`,
          classification: 'GOBD_INVOICE',
          mimeType: 'application/pdf',
        },
        select: { id: true },
      });
      await owner.documentVersion.create({
        data: {
          documentId: id,
          versionNo: 1,
          storageBucket: 'gobd',
          storageKey: `tenants/${f.tenantId}/gobd/${id}`,
          storageVersionId: `v-${id}`,
          sha256: createHash('sha256').update(BYTES).digest(),
          sizeBytes: BigInt(BYTES.length),
          scanStatus: 'CLEAN',
          scanCompletedAt: new Date(),
          mimeType: 'application/pdf',
          createdById: f.adminId,
        },
      });
    }
  }, 120_000);
  afterAll(async () => {
    server.closeAllConnections();
    server.close();
    await Promise.all([owner.$disconnect(), prisma.$disconnect()]);
  });

  it('liefert alle Belege', { timeout: 120_000 }, async () => {
    const fremd = fetchVerifiedObjectBytes({ bucket: 'general', key: 'haengt' }).then(
      () => 'gelesen',
      (error: Error) => error.name,
    );
    const response = await GET(
      new NextRequest(`http://localhost:3000/api/staff/clients/${f.clientId}/datev-belege-export`),
      { params: Promise.resolve({ id: f.clientId }) },
    );
    const files = unzipSync(new Uint8Array(await response.arrayBuffer()));
    server.closeAllConnections();
    const zeilen = Buffer.from(files['index.csv']!).toString('utf8').split('\r\n').slice(1);
    const fehlt = zeilen.filter((zeile) => zeile.includes('FEHLT')).length;
    expect(zeilen).toHaveLength(BELEGE);
    expect(fehlt).toBe(0);
    // Gegenprobe: Die fremde Anfrage lief wirklich in ihre Frist.
    expect(await fremd).toBe('TimeoutError');
  });
});
