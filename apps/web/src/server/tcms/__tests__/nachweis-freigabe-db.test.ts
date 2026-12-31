// =============================================================================
// Freigabe bestätigter Verknüpfungen, wenn die Antwort auf das Entfernen bzw.
// Verwerfen verloren ging (Vollprüfung 2026-12-21, M73) – gegen echtes
// PostgreSQL über die App- und Portalrolle (RLS, Trigger). Die Attrappe des Tax-CMS führt
// die Nachweise wie der Dienst: Entfernte bleiben mit `entfernt: true` lesbar,
// ein zweites Entfernen ist 404.
//
// Schutzregeln:
//   - Hat das Tax-CMS den Nachweis entfernt, endet die Sperre des Dokuments
//     spätestens beim zweiten Entfernen (404) oder beim Öffnen der
//     Durchführung – ohne Eingriff in die Datenbank;
//   - Ohne Bestätigung des Dienstes (Lesefehler, Nachweis weiter aktiv, fremde
//     Durchführung) bleibt sie bestehen;
//   - Anlagen eines verworfenen Ereignisses werden beim Öffnen der Ereignisse
//     frei, alle anderen nicht;
//   - Verliert die Person den Mandanten, während der Dienst antwortet, steht das
//     Ergebnis trotzdem an der Verknüpfung.
//
//   DB_TESTS=1 (db_suite_env) pnpm exec vitest run --config vitest.db.config.ts \
//     src/server/tcms/__tests__/nachweis-freigabe-db.test.ts
// Fachkatalog: TCMS-NACHWEIS-001, ACCESS-CLIENT-MODE-001
// =============================================================================
import { imPortalprozess } from '@taxtronik/db/testing/zwei-prozesse';
import { randomUUID } from 'node:crypto';
import { TcmsNichtGefunden, TcmsNichtVerfuegbar } from '@taxtronik/tcms-client';
import type { PrismaClient, TxClient } from '@taxtronik/db';
import { erwarteDbFehler } from '@taxtronik/db/testing/db-fehler';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { dbSuite } from '@taxtronik/db/testing/db-suite';
import { createVerifiedLegalEntityGwgFixture } from '@taxtronik/db/testing/gwg-fixture';

interface DienstNachweis {
  id: string;
  dokumentId: string;
  durchfuehrungId: string;
  entfernt: boolean;
}

const m = vi.hoisted(() => ({
  nachweise: [] as Array<{
    id: string;
    dokumentId: string;
    durchfuehrungId: string;
    entfernt: boolean;
  }>,
  lesenGestoert: false,
  gelesen: [] as string[],
}));

vi.mock('@/server/logger', () => ({
  log: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));
vi.mock('@/server/auth/staff', () => ({ staffAuth: async () => null }));
vi.mock('@/server/auth/portal', () => ({ portalAuth: async () => null }));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn(), revalidateTag: vi.fn() }));
// Nur der Dienst ist ersetzt; tcmsTenantLesen läuft echt (Tenant-Transaktion, RLS).
vi.mock('@/server/tcms/seite', async (original) => ({
  ...(await original<typeof import('@/server/tcms/seite')>()),
  tcmsLesenOptional: vi.fn(
    async (_seite: unknown, endpunkt: { name: string }, e: { query: { dokumentId: string } }) => {
      m.gelesen.push(endpunkt.name);
      if (m.lesenGestoert) return { ok: false, zustand: { art: 'NICHT_ERREICHBAR' } };
      const { dokumentId } = e.query;
      return {
        ok: true,
        requestId: 'r',
        daten: {
          dokumentId,
          nachweise: m.nachweise
            .filter((n) => n.dokumentId === dokumentId)
            .map(({ id, durchfuehrungId, entfernt }) => ({ id, durchfuehrungId, entfernt })),
        },
      };
    },
  ),
}));

import {
  ABGLEICH_MAX_JE_AUFRUF,
  offeneNachweiseAbgleichen,
  verworfeneEreignisseFreigeben,
} from '../durchfuehrung/abgleich';
import {
  nachweisAnhaengenUndBinden,
  nachweisEntfernenUndFreigeben,
} from '../durchfuehrung/nachweis-binden';
import {
  meldungsAnlagenFreigeben,
  meldungsAnlageVerknuepfenTx,
  nachweisVerknuepfenTx,
  nachweisVerknuepfungBestaetigen,
} from '../durchfuehrung/verweis';

const neueDurchfuehrung = () => `cmvf${randomUUID().replaceAll('-', '').slice(0, 20)}`;

dbSuite('Freigabe nach verlorener Antwort (M73)', () => {
  let owner!: PrismaClient;
  let app!: PrismaClient;
  let tenantId = '';
  let admin = '';
  let mandant = '';
  let kontakt = '';
  /** Durchführung des Tests (je Test eine eigene). */
  let durchf = '';
  const ctx = () => ({ tenantId, actorId: admin, actorType: 'STAFF' as const });
  const portalCtx = () => ({
    tenantId,
    actorId: kontakt,
    actorType: 'CLIENT_CONTACT' as const,
  });
  const seite = () =>
    ({
      ok: true,
      art: 'MANDANT',
      mandantId: mandant,
      session: { user: { tenantId, staffId: admin } },
    }) as never;

  function imTenant<T>(fn: (tx: TxClient) => Promise<T>): Promise<T> {
    return app.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT set_config('app.current_tenant_id',${tenantId},true), set_config('app.current_actor_id',${admin},true), set_config('app.current_actor_type','STAFF',true)`;
      return fn(tx as unknown as TxClient);
    }) as Promise<T>;
  }

  async function dokument() {
    const doc = await owner.document.create({
      data: {
        tenantId,
        clientId: mandant,
        title: 'Kreditorenliste',
        classification: 'GENERAL',
        mimeType: 'text/csv',
      },
    });
    await owner.documentVersion.create({
      data: {
        documentId: doc.id,
        versionNo: 1,
        storageBucket: 'general',
        storageKey: `tenants/${tenantId}/none/${doc.id}.csv`,
        storageVersionId: 'v1',
        sha256: Buffer.alloc(32, 0x4b),
        sizeBytes: 812n,
        immutable: false,
        scanStatus: 'CLEAN',
        scanCompletedAt: new Date(),
        createdById: admin,
      },
    });
    return doc.id;
  }

  /** Dokument als bestätigter Nachweis; der Dienst führt ihn aktiv. */
  async function nachweis(durchfuehrungId = durchf): Promise<DienstNachweis & { ref: string }> {
    const dokumentId = await dokument();
    const { verknuepfungId } = await imTenant((tx) =>
      nachweisVerknuepfenTx(
        tx,
        { tenantId, mandantId: mandant, staffId: admin },
        dokumentId,
        durchfuehrungId,
      ),
    );
    const id = `nw${randomUUID().replaceAll('-', '').slice(0, 20)}`;
    expect(await nachweisVerknuepfungBestaetigen(ctx(), verknuepfungId, id)).toBe(true);
    const eintrag = { id, dokumentId, durchfuehrungId, entfernt: false };
    m.nachweise.push(eintrag);
    return { ...eintrag, ref: verknuepfungId };
  }

  /** Dokument als Anlage eines gemeldeten Ereignisses. */
  async function anlage(ereignisId: string) {
    const dokumentId = await dokument();
    const ref = await imTenant((tx) =>
      meldungsAnlageVerknuepfenTx(
        tx,
        { tenantId, mandantId: mandant, kontaktId: randomUUID() },
        dokumentId,
      ),
    );
    await imTenant((tx) =>
      tx.tcmsDocumentReference.update({
        where: { id: ref },
        data: { tcmsEventId: ereignisId },
      }),
    );
    return { dokumentId, ref };
  }

  /** Aktive Nachweise einer Durchführung, wie der Dienst sie ausliefert. */
  const detail = (id = durchf) => ({
    id,
    nachweise: m.nachweise
      .filter((n) => n.durchfuehrungId === id && !n.entfernt)
      .map((n) => ({ id: n.id })),
    nachweiseAusgeblendet: 0,
  });

  /** Dienst-Attrappe; `verloren`: entfernt, aber die Antwort läuft in das Zeitlimit. */
  function dienst(o: { verloren?: boolean; lesenGestoert?: boolean } = {}) {
    const rufe = vi.fn(
      async (
        e: { name: string },
        a: { params: { durchfuehrungId: string; nachweisId?: string } },
      ) => {
        if (e.name === 'nachweisEntfernen' || e.name === 'portalAnlageEntfernen') {
          const n = m.nachweise.find(
            (x) =>
              x.id === a.params.nachweisId &&
              x.durchfuehrungId === a.params.durchfuehrungId &&
              !x.entfernt,
          );
          if (!n) throw new TcmsNichtGefunden({ status: 404 });
          n.entfernt = true;
          if (o.verloren) throw new TcmsNichtVerfuegbar('ZEITLIMIT');
          return { daten: { entfernt: true }, requestId: 'r' };
        }
        if (o.lesenGestoert) throw new TcmsNichtVerfuegbar('TRANSPORT');
        return { daten: detail(a.params.durchfuehrungId), requestId: 'r' };
      },
    );
    return { rufe } as never;
  }

  const zeile = (id: string) => owner.tcmsDocumentReference.findUniqueOrThrow({ where: { id } });
  const loeschen = (id: string) =>
    imTenant((tx) => tx.document.update({ where: { id }, data: { deletedAt: new Date() } }));
  async function erwarteGesperrt(n: { dokumentId: string; ref: string }) {
    expect((await zeile(n.ref)).releasedAt).toBeNull();
    const fehler = await loeschen(n.dokumentId).then(
      () => null,
      (f: unknown) => f,
    );
    erwarteDbFehler(fehler, { sqlState: '23001', meldung: 'als Nachweis im Tax-CMS verknüpft' });
  }
  async function erwarteFrei(
    n: { dokumentId: string; ref: string },
    grund: string,
    freigegebenVon = admin,
  ) {
    const z = await zeile(n.ref);
    expect(z.releasedAt).not.toBeNull();
    expect(z).toMatchObject({ releaseReason: grund, releasedBy: freigegebenVon });
    await loeschen(n.dokumentId);
  }
  const ziel = (n: DienstNachweis) => ({
    mandantId: mandant,
    durchfuehrungId: n.durchfuehrungId,
    nachweisId: n.id,
  });

  beforeAll(async () => {
    ({ prisma: app } = await import('@taxtronik/db'));
    ({ prismaOwner: owner } = await import('@taxtronik/db/owner-client'));
    tenantId = (
      await owner.tenant.create({
        data: { slug: `tcms-freigabe-${randomUUID()}`, name: 'TCMS Freigabe' },
      })
    ).id;
    admin = (
      await owner.staffUser.create({
        data: {
          tenantId,
          email: `freigabe-${randomUUID()}@example.test`,
          fullName: 'Anna Muster',
          passwordHash: 'synthetic',
          isProfessional: true,
          roles: { create: [{ role: 'ADMIN' }] },
        },
      })
    ).id;
    mandant = (
      await owner.client.create({
        data: { tenantId, kind: 'JURPERS', name: 'Max Beispiel GmbH', allowActive: false },
      })
    ).id;
    await createVerifiedLegalEntityGwgFixture(owner, {
      tenantId,
      clientId: mandant,
      verifiedBy: admin,
      registerNumber: `HRB-FREIGABE-${randomUUID()}`,
    });
    await owner.client.update({ where: { id: mandant }, data: { allowActive: true } });
    kontakt = (
      await owner.clientContact.create({
        data: {
          tenantId,
          clientId: mandant,
          email: `kontakt-${randomUUID()}@example.test`,
          fullName: 'Max Beispiel',
        },
      })
    ).id;
  });

  beforeEach(() => {
    durchf = neueDurchfuehrung();
    m.nachweise.length = 0;
    m.gelesen.length = 0;
    m.lesenGestoert = false;
  });

  afterAll(async () => {
    await Promise.all([owner?.$disconnect(), app?.$disconnect()]);
  });

  it('entfernt, Antwort verloren: das zweite Entfernen (404) gibt das Dokument frei', async () => {
    const n = await nachweis();
    await expect(
      nachweisEntfernenUndFreigeben(dienst({ verloren: true }), ctx(), ziel(n)),
    ).rejects.toBeInstanceOf(TcmsNichtVerfuegbar);
    await erwarteGesperrt(n);
    await nachweisEntfernenUndFreigeben(dienst(), ctx(), ziel(n));
    await erwarteFrei(n, 'REMOVED');
  });

  it('entfernt, Antwort verloren: das Öffnen der Durchführung gibt das Dokument frei', async () => {
    const n = await nachweis();
    const aktiv = await nachweis();
    await expect(
      nachweisEntfernenUndFreigeben(dienst({ verloren: true }), ctx(), ziel(n)),
    ).rejects.toBeInstanceOf(TcmsNichtVerfuegbar);
    await expect(offeneNachweiseAbgleichen(seite(), detail())).resolves.toEqual({
      bestaetigt: 0,
      freigegeben: 1,
      offen: 0,
    });
    await erwarteFrei(n, 'REMOVED');
    // Ein weiter angehängter Nachweis löst keinen Dienstaufruf aus und bleibt gesperrt.
    expect(m.gelesen).toEqual(['nachweiseJeDokumentLesen']);
    await erwarteGesperrt(aktiv);
  });

  it('Portal: entfernt, Antwort verloren – zweites Entfernen über die Aufgabe des Portals', async () => {
    const n = await nachweis();
    const { ENDPUNKTE } = await import('@taxtronik/tcms-contract');
    const entfernen = (d: never) =>
      imPortalprozess(() =>
        nachweisEntfernenUndFreigeben(d, portalCtx(), ziel(n), ENDPUNKTE.portalAnlageEntfernen),
      );
    await expect(entfernen(dienst({ verloren: true }))).rejects.toBeInstanceOf(TcmsNichtVerfuegbar);
    const zweites = dienst() as { rufe: ReturnType<typeof vi.fn> };
    await entfernen(zweites as never);
    expect(zweites.rufe.mock.calls.map((c) => (c[0] as { name: string }).name)).toEqual([
      'portalAnlageEntfernen',
      'portalAufgabeLesen',
    ]);
    // Freigabe in der Sitzung des Portals (RLS und Wächter als CLIENT_CONTACT).
    await erwarteFrei(n, 'REMOVED', kontakt);
  });

  it('ohne Bestätigung des Dienstes bleibt die Sperre', async () => {
    const n = await nachweis();
    await expect(
      nachweisEntfernenUndFreigeben(dienst({ verloren: true }), ctx(), ziel(n)),
    ).rejects.toBeInstanceOf(TcmsNichtVerfuegbar);
    // 404, aber die Durchführung ist nicht lesbar: ursprünglicher Fehler, Sperre bleibt.
    await expect(
      nachweisEntfernenUndFreigeben(dienst({ lesenGestoert: true }), ctx(), ziel(n)),
    ).rejects.toBeInstanceOf(TcmsNichtGefunden);
    await erwarteGesperrt(n);
    m.lesenGestoert = true;
    await expect(offeneNachweiseAbgleichen(seite(), detail())).resolves.toEqual({
      bestaetigt: 0,
      freigegeben: 0,
      offen: 1,
    });
    await erwarteGesperrt(n);
    // Der Dienst führt den Nachweis weiter als aktiv: nur die gelesene Liste war veraltet.
    m.lesenGestoert = false;
    m.nachweise.find((x) => x.id === n.id)!.entfernt = false;
    await offeneNachweiseAbgleichen(seite(), { id: durchf, nachweise: [] });
    await erwarteGesperrt(n);
  });

  it('404 zu einem hier nicht gebundenen Nachweis bleibt 404; andere Durchführungen unberührt', async () => {
    const fremd = await nachweis(neueDurchfuehrung());
    await expect(
      nachweisEntfernenUndFreigeben(dienst(), ctx(), {
        ...ziel(fremd),
        durchfuehrungId: durchf,
      }),
    ).rejects.toBeInstanceOf(TcmsNichtGefunden);
    await offeneNachweiseAbgleichen(seite(), detail());
    await erwarteGesperrt(fremd);
  });

  it('mehr entfernte Nachweise als je Aufruf geprüft: weitere beim nächsten Öffnen', async () => {
    const liste = [];
    for (let i = 0; i < ABGLEICH_MAX_JE_AUFRUF + 1; i += 1) liste.push(await nachweis());
    for (const n of m.nachweise) n.entfernt = true;
    expect((await offeneNachweiseAbgleichen(seite(), detail())).freigegeben).toBe(
      ABGLEICH_MAX_JE_AUFRUF,
    );
    expect((await offeneNachweiseAbgleichen(seite(), detail())).freigegeben).toBe(1);
    for (const n of liste) expect((await zeile(n.ref)).releasedAt).not.toBeNull();
  });

  it('verworfenes Ereignis, Antwort verloren: Anlagen beim Öffnen der Ereignisse frei', async () => {
    const verworfen = await anlage('cmvfverworfen00000001');
    const offen = await anlage('cmvfoffen000000000001');
    await expect(
      verworfeneEreignisseFreigeben(seite(), [
        { id: 'cmvfverworfen00000001', status: 'VERWORFEN' },
        { id: 'cmvfoffen000000000001', status: 'IN_TRIAGE' },
      ]),
    ).resolves.toBe(1);
    await erwarteFrei(verworfen, 'DISCARDED');
    await erwarteGesperrt(offen);
  });

  describe('Person verliert den Mandanten, während der Dienst antwortet', () => {
    let person = '';
    const ihrKontext = () => ({ tenantId, actorId: person, actorType: 'STAFF' as const });
    const vertraulich = (wert: boolean) =>
      owner.client.update({ where: { id: mandant }, data: { vertraulich: wert } });
    /** Der Dienst antwortet erst, nachdem der Zugriff entzogen ist. */
    const nachEntzug = (antwort: () => unknown) =>
      ({
        rufe: async () => {
          await vertraulich(true);
          return antwort();
        },
      }) as never;
    const verknuepft = async () => {
      const dokumentId = await dokument();
      const v = await imTenant((tx) =>
        nachweisVerknuepfenTx(
          tx,
          { tenantId, mandantId: mandant, staffId: person },
          dokumentId,
          durchf,
        ),
      );
      return { dokumentId, ref: v.verknuepfungId, ...v };
    };

    beforeAll(async () => {
      person = (
        await owner.staffUser.create({
          data: {
            tenantId,
            email: `entzogen-${randomUUID()}@example.test`,
            fullName: 'Max Muster',
            passwordHash: 'synthetic',
            roles: { create: [{ role: 'EMPLOYEE' }] },
          },
        })
      ).id;
    });
    afterEach(() => vertraulich(false));

    it('Anhängen angenommen: Die Nachweis-ID steht an der Verknüpfung', async () => {
      const v = await verknuepft();
      await nachweisAnhaengenUndBinden(
        nachEntzug(() => ({ daten: { nachweis: { id: 'nwangenommen01' } } })),
        ihrKontext(),
        durchf,
        v,
      );
      expect(await zeile(v.ref)).toMatchObject({
        tcmsEvidenceId: 'nwangenommen01',
        releasedAt: null,
      });
    });

    it('Anhängen abgelehnt: Das Dokument ist wieder frei', async () => {
      const v = await verknuepft();
      await expect(
        nachweisAnhaengenUndBinden(
          nachEntzug(() => {
            throw new TcmsNichtGefunden({ status: 404 });
          }),
          ihrKontext(),
          durchf,
          v,
        ),
      ).rejects.toBeInstanceOf(TcmsNichtGefunden);
      await erwarteFrei(v, 'NOT_ATTACHED', person);
    });

    it('Nachweis entfernt: Das Dokument ist wieder frei', async () => {
      const n = await nachweis();
      await nachweisEntfernenUndFreigeben(
        nachEntzug(() => ({ daten: { entfernt: true } })),
        ihrKontext(),
        ziel(n),
      );
      await erwarteFrei(n, 'REMOVED', person);
    });

    it('Ereignis verworfen: Seine Anlagen sind wieder frei, andere nicht', async () => {
      const verworfen = await anlage('cmvfentzogen000000001');
      const offen = await anlage('cmvfentzogen000000002');
      await vertraulich(true);
      await expect(
        meldungsAnlagenFreigeben(
          ihrKontext(),
          { mandantId: mandant, ereignisId: 'cmvfentzogen000000001' },
          'DISCARDED',
        ),
      ).resolves.toBe(1);
      await erwarteFrei(verworfen, 'DISCARDED', person);
      await erwarteGesperrt(offen);
    });
  });
});
