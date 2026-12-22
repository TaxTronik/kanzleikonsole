// Fachkatalog: FIBU-NACHWEIS-001
// FP-A9-10: Belege, die fibu nicht übernommen hat, für die Kanzlei, gegen
// echtes PostgreSQL über die App-Rolle (RLS): Welche Bindungen erscheinen
// (Annahme überfällig, Ablehnung), welche nicht (frisch, angenommen,
// freigegeben, Abholung, Ausfall bei der Prüfung eines angenommenen Belegs),
// und nur für die Mandanten der Liste. Dieselbe Auswahl zählt der Worker als
// Rückstand (nichtUebergebeneBelege, fibu-belege-db.test.ts).
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { PrismaClient } from '@taxtronik/db/prisma-client';
import { createPostgresAdapter, optionalDatabaseUrl } from '@taxtronik/db/prisma-adapter';
import type { Prisma } from '@prisma/client';
import { FIBU_BELEG_ANNAHMEFRIST_MS } from '@taxtronik/db/fibu-bindung';
import { createVerifiedLegalEntityGwgFixture } from '../../../../../../packages/db/src/__tests__/gwg-test-fixture';

vi.mock('server-only', () => ({}));

import {
  NICHT_UEBERGEBEN_ANZEIGE,
  UEBERGABE_TEXTE,
  nichtUebergebeneBelegeTx,
  uebergabeText,
} from '../uebergabe';

// Quality hat Platzhalter-URLs, aber keine Datenbank: im db-CI-Job DB_TESTS=1.
const enabled = process.env.DB_TESTS === '1';
if (!enabled && process.env.CI === 'true') {
  throw new Error('DB_TESTS=1 fehlt: in CI wird keine DB-Suite übersprungen.');
}

const SHA = Buffer.alloc(32, 0x3c);
const SPAETER = () => new Date(Date.now() + FIBU_BELEG_ANNAHMEFRIST_MS + 60_000);
type Stand = Prisma.FibuDocumentReferenceUncheckedUpdateInput;

(enabled ? describe : describe.skip)('FP-A9-10: nicht übergebene Belege', () => {
  const owner = new PrismaClient({
    adapter: createPostgresAdapter(optionalDatabaseUrl(process.env.DATABASE_URL)),
  });
  const app = new PrismaClient({
    adapter: createPostgresAdapter(optionalDatabaseUrl(process.env.DATABASE_APP_URL)),
  });
  let tenantId: string, staffId: string, mandantA: string, mandantB: string;

  const imTenant = <T>(fn: (tx: Prisma.TransactionClient) => Promise<T>, tenant = tenantId) =>
    app.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT set_config('app.current_tenant_id',${tenant},true), set_config('app.current_actor_id',${staffId},true), set_config('app.current_actor_type','STAFF',true)`;
      return fn(tx);
    });

  async function mandant(name: string): Promise<string> {
    const { id } = await owner.client.create({ data: { tenantId, kind: 'JURPERS', name } });
    await createVerifiedLegalEntityGwgFixture(owner as never, {
      tenantId,
      clientId: id,
      verifiedBy: staffId,
      registerNumber: `HRB-${randomUUID().slice(0, 8)}`,
    });
    await owner.client.update({ where: { id }, data: { allowActive: true } });
    return id;
  }

  /** Gebundener Beleg (oder Abholung) mit dem Stand seiner Übergabe. */
  async function bindung(
    titel: string,
    opts: { clientId?: string; abholung?: boolean; stand?: Stand } = {},
  ): Promise<string> {
    const clientId = opts.clientId ?? mandantA;
    const dokument = await owner.document.create({
      data: {
        tenantId,
        clientId,
        title: titel,
        classification: 'GOBD_INVOICE',
        mimeType: 'application/pdf',
      },
    });
    const version = await owner.documentVersion.create({
      data: {
        documentId: dokument.id,
        versionNo: 1,
        storageBucket: 'gobd',
        storageKey: `tenants/${tenantId}/${dokument.id}.bin`,
        storageVersionId: 'v1',
        sha256: SHA,
        sizeBytes: 10n,
        immutable: true,
        scanStatus: 'CLEAN',
        scanCompletedAt: new Date(),
        createdById: staffId,
      },
    });
    const bezug = opts.abholung
      ? {
          fibuSubject: 'ABHOLUNG',
          fibuAbholungId: randomUUID(),
          fibuAblageklasse: 'RECHNUNG_AUSGANG',
          fibuQuelle: 'RECHNUNG_PDF',
          fibuBezugArt: 'BELEG',
          fibuBezugId: randomUUID(),
        }
      : {
          fibuSubject: 'BELEG',
          fibuBelegZweck: 'TAXONE_EINGANG',
          vonArt: 'KANZLEI',
          vonId: staffId,
        };
    await imTenant(async (tx) => {
      const { id } = await tx.fibuDocumentReference.create({
        data: {
          tenantId,
          clientId,
          documentId: dokument.id,
          documentVersionId: version.id,
          sha256: SHA,
          createdBy: staffId,
          ...bezug,
        },
      });
      if (opts.stand) await tx.fibuDocumentReference.update({ where: { id }, data: opts.stand });
    });
    return dokument.id;
  }

  const gescheitert = (grund: string, versuche = 1): Stand => ({
    uebergabeGrund: grund,
    uebergabeVersuche: versuche,
    uebergabeVersuchtAm: new Date(),
  });
  const lies = (mandantIds: string[], jetzt?: Date, tenant?: string) =>
    imTenant((tx) => nichtUebergebeneBelegeTx(tx, { tenantId, mandantIds }, jetzt), tenant);

  beforeAll(async () => {
    tenantId = (
      await owner.tenant.create({ data: { slug: `fibu-uebergabe-${randomUUID()}`, name: 'Test' } })
    ).id;
    staffId = (
      await owner.staffUser.create({
        data: {
          tenantId,
          email: `uebergabe-${randomUUID()}@example.test`,
          fullName: 'Anna Muster',
          passwordHash: 'synthetic',
          roles: { create: { role: 'ADMIN' } },
        },
      })
    ).id;
    mandantA = await mandant('Muster A GmbH');
    mandantB = await mandant('Muster B GmbH');
  });

  // Bindungen sind unlöschbar: Der synthetische Tenant bleibt in der Wegwerf-Datenbank.
  afterAll(async () => {
    await Promise.all([owner.$disconnect(), app.$disconnect()]);
  });

  it('nennt Mandant, Beleg, Grund und Versuche genau der Belege, die in fibu fehlen', async () => {
    const angenommen = { fibuAngenommenAm: new Date() };
    const ausfall = await bindung('Ausfall', { stand: gescheitert('DIENST', 8) });
    const abgelehnt = await bindung('Abgelehnt', {
      stand: { ...angenommen, ...gescheitert('NICHT_GEFUNDEN', 7) },
    });
    await bindung('Angenommen', { stand: angenommen });
    await bindung('Prüfung ausgefallen', { stand: { ...angenommen, ...gescheitert('DIENST') } });
    await bindung('Freigegeben', {
      stand: {
        ...gescheitert('TAXONE_ABGELEHNT'),
        releasedAt: new Date(),
        releasedBy: staffId,
        releaseReason: 'NICHT_ANGENOMMEN',
      },
    });
    await bindung('Abgeholt', { abholung: true });
    const beiB = await bindung('Beleg B', { clientId: mandantB });

    // Frisch gebunden: Ein kurzer Ausfall erscheint noch nicht, eine Ablehnung sofort.
    expect((await lies([mandantA, mandantB])).belege.map((b) => b.dokument.id)).toEqual([
      abgelehnt,
    ]);
    const spaeter = await lies([mandantA, mandantB], SPAETER());
    expect(spaeter.gesamt).toBe(3);
    expect(spaeter.belege.map(({ id: _id, eingereichtAm: _am, ...b }) => b)).toEqual([
      {
        mandant: { id: mandantA, name: 'Muster A GmbH' },
        dokument: { id: ausfall, titel: 'Ausfall' },
        grund: UEBERGABE_TEXTE.DIENST,
        versuche: 8,
      },
      {
        mandant: { id: mandantA, name: 'Muster A GmbH' },
        dokument: { id: abgelehnt, titel: 'Abgelehnt' },
        grund: UEBERGABE_TEXTE.NICHT_GEFUNDEN,
        versuche: 7,
      },
      {
        mandant: { id: mandantB, name: 'Muster B GmbH' },
        dokument: { id: beiB, titel: 'Beleg B' },
        grund: 'Die Übergabe steht noch aus. Die Konsole versucht es weiter.',
        versuche: 0,
      },
    ]);
  });

  it('nur Mandanten der Liste und nur der eigene Tenant', async () => {
    expect((await lies([mandantB], SPAETER())).belege.map((b) => b.mandant.id)).toEqual([mandantB]);
    expect(await lies([], SPAETER())).toEqual({ belege: [], gesamt: 0 });
    expect(await lies([mandantA, mandantB], SPAETER(), randomUUID())).toEqual({
      belege: [],
      gesamt: 0,
    });
  });

  it('nicht zugelassener Mandant: nennt die Zulassung als Grund', async () => {
    const ruhend = await mandant('Muster C GmbH');
    await bindung('Beleg C', { clientId: ruhend, stand: gescheitert('DIENST') });
    await owner.client.update({ where: { id: ruhend }, data: { allowActive: false } });
    expect((await lies([ruhend], SPAETER())).belege.map((b) => b.grund)).toEqual([
      UEBERGABE_TEXTE.MANDANT_INAKTIV,
    ]);
  });

  it('nennt höchstens die ältesten Belege, zählt aber alle', async () => {
    const viele = await mandant('Muster D GmbH');
    const erster = await bindung('Beleg 0', { clientId: viele });
    for (let i = 1; i <= NICHT_UEBERGEBEN_ANZEIGE; i += 1) {
      await bindung(`Beleg ${i}`, { clientId: viele });
    }
    const daten = await lies([viele], SPAETER());
    expect(daten.gesamt).toBe(NICHT_UEBERGEBEN_ANZEIGE + 1);
    expect(daten.belege).toHaveLength(NICHT_UEBERGEBEN_ANZEIGE);
    expect(daten.belege[0]!.dokument.id).toBe(erster);
  }, 60_000);

  it('ein unbekannter Code erscheint nie auf der Seite', () => {
    expect(uebergabeText('GANZ_NEUER_GRUND', true)).not.toContain('GANZ_NEUER_GRUND');
    expect(uebergabeText('constructor', true)).toBe(uebergabeText('GANZ_NEUER_GRUND', true));
  });
});
