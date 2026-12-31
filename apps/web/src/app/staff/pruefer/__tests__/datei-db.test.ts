// Fachkatalog: FIBU-NACHWEIS-001
// Fachkatalog: FIBU-AKTEUR-001
// Prüferansicht gegen echtes PostgreSQL über die App-Rolle (RLS) mit einem Prüferkonto:
// Ausgangsrechnungen stellt fibu selbst aus und nennt für sie eine eigene Dokument-ID und
// als Version die Abhol-ID. Titel und Datei findet die Konsole über die Bindung der
// Abholung. Gegenproben, je 404 ohne Titel und ohne Prüfeintrag: außerhalb der Freigabe,
// fremder Mandant, fremder Tenant, überholte Fassung, gelöste Bindung, gelöschtes
// Dokument, abweichender SHA-256. Ersetzt sind der Einstieg der Seite, die Antwort von
// fibu und der Objektspeicher.
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { dbSuite } from '@taxtronik/db/testing/db-suite';
import { mandantengrenze } from '@taxtronik/db/testing/mandantengrenze';
import { NextRequest } from 'next/server';
import { PrismaClient } from '@taxtronik/db/prisma-client';
import { createPostgresAdapter, optionalDatabaseUrl } from '@taxtronik/db/prisma-adapter';
import { withTenantContext } from '@taxtronik/db/tenant-context';
import { createVerifiedLegalEntityGwgFixture } from '@taxtronik/db/testing/gwg-fixture';

const h = vi.hoisted(() => ({ seite: vi.fn(), lesen: vi.fn() }));

vi.mock('@/server/auth/staff', () => ({
  staffAuth: async () => null,
  fibuAuditorAuth: async () => null,
}));
vi.mock('@/server/auth/portal', () => ({ portalAuth: async () => null }));
vi.mock('@/server/fibu/seite', async (original) => ({
  ...(await original<typeof import('@/server/fibu/seite')>()),
  fibuPrueferSeite: h.seite,
  fibuLesenOptional: h.lesen,
}));
vi.mock('@taxtronik/storage', async (original) => ({
  ...(await original<typeof import('@taxtronik/storage')>()),
  streamVerifiedObject: async ({ key }: { key: string }) => ({
    body: new Response(key).body,
    contentType: 'application/octet-stream',
    contentLength: null,
  }),
}));

import {
  dokumenteZuReferenzenTx,
  referenzSchluessel,
} from '@/app/staff/(protected)/clients/[id]/fibu/belege/dokumente';
import { GET } from '../[grantId]/belege/[dokumentId]/route';
import { gebundeneDokumente } from '../_lib/seite';

const FREIGABE = randomUUID();
const SHA = Buffer.alloc(32, 0x5d);

interface Bestand {
  tenantId: string;
  staffId: string;
  mandantId: string;
}
interface Abgelegt {
  dokumentId: string;
  versionId: string;
  bindungId: string;
  schluessel: string;
  /** Referenz, wie fibu sie nennt. */
  referenz: { dokumentId: string; versionId: string; sha256: string };
}

// Ein Prüferkonto hat keinen Mandantenzugriff: Alles muss auch gelten, wenn ihm die
// Datenbank Mandanten, Dokumente, Fassungen und Bindungen verbirgt.
dbSuite.each([
  ['kanzleiweit sichtbar', false],
  ['Mandanten verborgen', true],
])('Prüferansicht: Belege aus der Ablage der Konsole, %s', (_name, grenze) => {
  if (grenze) {
    mandantengrenze('client', 'document', 'document_version', 'fibu_document_reference');
  }

  const owner = new PrismaClient({
    adapter: createPostgresAdapter(optionalDatabaseUrl(process.env.DATABASE_URL)),
  });
  let eigener: Bestand, zweiter: Bestand, fremder: Bestand;
  let prueferId: string;
  /** Kanzleiperson ohne Lohnrecht. */
  let sachbearbeitungId: string;

  async function mandant(tenantId: string, staffId: string, name: string): Promise<Bestand> {
    const { id } = await owner.client.create({ data: { tenantId, kind: 'JURPERS', name } });
    await createVerifiedLegalEntityGwgFixture(owner as never, {
      tenantId,
      clientId: id,
      verifiedBy: staffId,
      registerNumber: `HRB-${randomUUID().slice(0, 8)}`,
    });
    await owner.client.update({ where: { id }, data: { allowActive: true } });
    return { tenantId, staffId, mandantId: id };
  }

  async function tenant(name: string): Promise<{ tenantId: string; staffId: string }> {
    const tenantId = (
      await owner.tenant.create({ data: { slug: `fibu-pruefer-${randomUUID()}`, name } })
    ).id;
    const { id: staffId } = await owner.staffUser.create({
      data: {
        tenantId,
        email: `leitung-${randomUUID()}@example.test`,
        fullName: 'Anna Muster',
        passwordHash: 'synthetic',
        roles: { create: { role: 'ADMIN' } },
      },
    });
    return { tenantId, staffId };
  }

  const alsKanzlei = <T>(
    { tenantId, staffId }: Bestand,
    fn: Parameters<typeof withTenantContext<T>>[1],
  ) => withTenantContext({ tenantId, actorId: staffId, actorType: 'STAFF' }, fn);

  async function version(b: Bestand, dokumentId: string, versionNo: number) {
    const schluessel = `tenants/${b.tenantId}/gobd/${dokumentId}-${versionNo}.bin`;
    const { id } = await owner.documentVersion.create({
      data: {
        documentId: dokumentId,
        versionNo,
        storageBucket: 'gobd',
        storageKey: schluessel,
        storageVersionId: `v${versionNo}`,
        sha256: SHA,
        sizeBytes: 10n,
        immutable: true,
        scanStatus: 'CLEAN',
        scanCompletedAt: new Date(),
        createdById: b.staffId,
      },
    });
    return { id, schluessel };
  }

  async function ablegen(
    b: Bestand,
    titel: string,
    art: 'ABHOLUNG' | 'BELEG' = 'ABHOLUNG',
  ): Promise<Abgelegt> {
    const { id: dokumentId } = await owner.document.create({
      data: {
        tenantId: b.tenantId,
        clientId: b.mandantId,
        title: titel,
        classification: 'GOBD_INVOICE',
        mimeType: 'application/pdf',
      },
    });
    const { id: versionId, schluessel } = await version(b, dokumentId, 1);
    const abholung = randomUUID();
    const { id: bindungId } = await alsKanzlei(b, (tx) =>
      tx.fibuDocumentReference.create({
        data: {
          tenantId: b.tenantId,
          clientId: b.mandantId,
          documentId: dokumentId,
          documentVersionId: versionId,
          sha256: SHA,
          createdBy: b.staffId,
          ...(art === 'ABHOLUNG'
            ? {
                fibuSubject: 'ABHOLUNG',
                fibuAbholungId: abholung,
                fibuAblageklasse: 'RECHNUNG_AUSGANG',
                fibuQuelle: 'RECHNUNG_PDF',
                fibuBezugArt: 'BELEG',
                fibuBezugId: randomUUID(),
              }
            : {
                fibuSubject: 'BELEG',
                fibuBelegZweck: 'FIBU_BELEG',
                vonArt: 'KANZLEI',
                vonId: b.staffId,
              }),
        },
        select: { id: true },
      }),
    );
    return {
      dokumentId,
      versionId,
      bindungId,
      schluessel,
      referenz: {
        ...(art === 'ABHOLUNG'
          ? { dokumentId: randomUUID(), versionId: abholung }
          : { dokumentId, versionId }),
        sha256: SHA.toString('hex'),
      },
    };
  }

  const loesen = (b: Bestand, { bindungId }: Abgelegt) =>
    alsKanzlei(b, (tx) =>
      tx.fibuDocumentReference.update({
        where: { id: bindungId },
        data: { releasedAt: new Date(), releasedBy: b.staffId, releaseReason: 'ENTFERNT' },
      }),
    );

  const seite = () => ({
    ok: true as const,
    art: 'PRUEFER' as const,
    session: { user: { tenantId: eigener.tenantId, staffId: prueferId } },
    freigabe: { id: FREIGABE, mandantId: eigener.mandantId },
  });

  /** Abruf eines Belegs, den fibu für diese Freigabe nennt (`null`: nicht im Umfang). */
  async function abruf(
    { referenz }: Pick<Abgelegt, 'referenz'>,
    ausFibu: Abgelegt['referenz'] | null = referenz,
  ) {
    h.lesen.mockResolvedValue({
      ok: true,
      requestId: null,
      daten: ausFibu && { document: { beleg: ausFibu, allocations: [] } },
    });
    return GET(new NextRequest('https://kanzlei.example.test/staff/pruefer/x'), {
      params: Promise.resolve({ grantId: FREIGABE, dokumentId: referenz.dokumentId }),
    });
  }
  const titel = async ({ referenz }: Abgelegt) =>
    (await gebundeneDokumente(seite() as never, [referenz])).get(referenzSchluessel(referenz))
      ?.titel;
  const abrufe = (dokumentId: string) =>
    owner.auditLog.count({ where: { resourceId: dokumentId, action: 'document.download' } });

  async function verweigert(beleg: Abgelegt, ausFibu?: Abgelegt['referenz'] | null) {
    expect((await abruf(beleg, ausFibu)).status).toBe(404);
    expect(await abrufe(beleg.dokumentId)).toBe(0);
  }

  beforeAll(async () => {
    const kanzlei = await tenant('Prüferansicht');
    const andere = await tenant('Prüferansicht fremd');
    eigener = await mandant(kanzlei.tenantId, kanzlei.staffId, 'Muster A GmbH');
    zweiter = await mandant(kanzlei.tenantId, kanzlei.staffId, 'Muster B GmbH');
    fremder = await mandant(andere.tenantId, andere.staffId, 'Muster C GmbH');
    prueferId = (
      await owner.staffUser.create({
        data: {
          tenantId: kanzlei.tenantId,
          email: `pruefer-${randomUUID()}@example.test`,
          fullName: 'Erika Beispiel',
          passwordHash: 'synthetic',
          accountKind: 'FIBU_AUDITOR',
        },
      })
    ).id;
  });
  beforeAll(async () => {
    sachbearbeitungId = (
      await owner.staffUser.create({
        data: {
          tenantId: eigener.tenantId,
          email: `sachbearbeitung-${randomUUID()}@example.test`,
          fullName: 'Max Muster',
          passwordHash: 'synthetic',
          roles: { create: { role: 'EMPLOYEE' } },
        },
      })
    ).id;
  });
  beforeEach(() => {
    h.seite.mockResolvedValue(seite());
  });
  // Bindungen sind unlöschbar: Die synthetischen Tenants bleiben in der Wegwerf-Datenbank.
  afterAll(() => owner.$disconnect());

  it.each(['ABHOLUNG', 'BELEG'] as const)('liefert Titel und Datei (%s)', async (art) => {
    const beleg = await ablegen(eigener, `Rechnung ${art}`, art);
    expect(await titel(beleg)).toBe(`Rechnung ${art}`);
    const antwort = await abruf(beleg);
    expect(antwort.status).toBe(200);
    expect(antwort.headers.get('cache-control')).toBe('private, no-store');
    expect(await antwort.text()).toBe(beleg.schluessel);
    expect(await abrufe(beleg.dokumentId)).toBe(1);
  });

  it('außerhalb der Freigabe: 404', async () => {
    const beleg = await ablegen(eigener, 'Nicht im Umfang');
    await verweigert(beleg, null);
    // Auch nicht über die Dokument-ID der Konsole, wenn fibu einen anderen Beleg nennt.
    const { dokumentId, versionId, referenz } = beleg;
    await verweigert({ ...beleg, referenz: { ...referenz, dokumentId, versionId } }, referenz);
  });

  it.each(['ABHOLUNG', 'BELEG'] as const)(
    'fremder Mandant und fremder Tenant: 404 ohne Titel (%s)',
    async (art) => {
      for (const bestand of [zweiter, fremder]) {
        const beleg = await ablegen(bestand, 'Fremd', art);
        expect(await titel(beleg)).toBeUndefined();
        await verweigert(beleg);
      }
    },
  );

  it.each(['ABHOLUNG', 'BELEG'] as const)(
    'gelöste Bindung und überholte Fassung: 404 ohne Titel (%s)',
    async (art) => {
      const beleg = await ablegen(eigener, 'Überholt', art);
      await loesen(eigener, beleg);
      expect(await titel(beleg)).toBeUndefined();
      await verweigert(beleg);

      // Neue Fassung mit eigener Bindung: Die alte Referenz bekommt auch sie nicht.
      const neu = await version(eigener, beleg.dokumentId, 2);
      await alsKanzlei(eigener, (tx) =>
        tx.fibuDocumentReference.create({
          data: {
            tenantId: eigener.tenantId,
            clientId: eigener.mandantId,
            documentId: beleg.dokumentId,
            documentVersionId: neu.id,
            sha256: SHA,
            createdBy: eigener.staffId,
            fibuSubject: 'BELEG',
            fibuBelegZweck: 'FIBU_BELEG',
            vonArt: 'KANZLEI',
            vonId: eigener.staffId,
          },
        }),
      );
      expect(await titel(beleg)).toBeUndefined();
      await verweigert(beleg);
    },
  );

  it('gelöschtes Dokument: 404 ohne Titel', async () => {
    const beleg = await ablegen(eigener, 'Gelöscht');
    await loesen(eigener, beleg);
    await owner.document.update({
      where: { id: beleg.dokumentId },
      data: { deletedAt: new Date(), deletedByStaff: eigener.staffId },
    });
    expect(await titel(beleg)).toBeUndefined();
    await verweigert(beleg);
  });

  it('ein Dokument, das die RLS verbirgt, nimmt den übrigen den Titel nicht', async () => {
    const lohn = await ablegen(eigener, 'Lohnjournal');
    await loesen(eigener, lohn);
    await owner.document.update({
      where: { id: lohn.dokumentId },
      data: { requiresPayrollAccess: true },
    });
    const beleg = await ablegen(eigener, 'Rechnung daneben');
    const { tenantId, mandantId } = eigener;
    // Wie auf den Seiten der Kanzlei, mit einem Konto ohne Lohnrecht.
    const ablage = await withTenantContext(
      { tenantId, actorId: sachbearbeitungId, actorType: 'STAFF' },
      (tx) => dokumenteZuReferenzenTx(tx, { tenantId, mandantId }, [lohn.referenz, beleg.referenz]),
    );
    expect([...ablage.values()].map((dokument) => dokument.titel)).toEqual(['Rechnung daneben']);
  });

  it('abweichender SHA-256 aus fibu: 404', async () => {
    const beleg = await ablegen(eigener, 'Anderer Inhalt');
    await verweigert(beleg, { ...beleg.referenz, sha256: 'ab'.repeat(32) });
  });
});
