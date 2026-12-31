// =============================================================================
// Verweise auf Dokumentversionen bei der GwG-Pflichtvernichtung (Pflicht in CI)
// Fachkatalog: GWG-RETENTION-DESTRUCTION-001
//
// Die Aktion der Leitung löscht zuerst die Dateien und schließt danach mit
// app.destroy_gwg_document_versions ab. Hält ein Fremdschlüssel die Version fest,
// sind die Dateien fort und der Abschluss scheitert, auch bei jeder Wiederholung.
// Ein Dokument ohne Schutzstufe darf überall Quelle oder Nachweis sein und kann
// danach GwG-Beleg werden. Deshalb steht hier jeder Fremdschlüssel auf
// document_version mit dem, was beim Vernichten aus der Zeile wird.
// =============================================================================
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Prisma as PrismaTypen } from '@prisma/client';
import { PrismaClient } from '../prisma-client';
import { createPostgresAdapter, optionalDatabaseUrl } from '../prisma-adapter';
import { ohneSchutztrigger } from '../testing/admin-verbindung';
import { dbAbgewiesen } from '../testing/db-fehler';
import { createVerifiedLegalEntityGwgFixture } from '../testing/gwg-fixture';

const owner = new PrismaClient({
  adapter: createPostgresAdapter(optionalDatabaseUrl(process.env['DATABASE_URL'])),
});
const app = new PrismaClient({
  adapter: createPostgresAdapter(optionalDatabaseUrl(process.env['DATABASE_APP_URL'])),
});

type Tx = PrismaTypen.TransactionClient;
type Werte = Record<string, unknown>;

interface Beleg {
  id: string;
  versionId: string;
}

let tenantId = '';
let staffId = '';
let clientId = '';

const HASH = 'ab'.repeat(32);
const vorgang = () => ({ tenant_id: tenantId, client_id: clientId });
const freigegeben = () => ({
  sha256: `\\x${HASH}`,
  created_by: staffId,
  released_at: '2019-03-01T00:00:00Z',
  released_by: staffId,
});
const hilfe = () => ({
  ...vorgang(),
  kind: 'PROCEDURE',
  title: 'Verfahrensdokumentation Kasse',
  schema_snapshot: {},
  status: 'REVIEWED',
  updated_at: '2019-02-01T00:00:00Z',
});
const fassung = () => ({
  case_id: randomUUID(),
  revision: 1,
  answers: {},
  status: 'SUBMITTED',
  actor_id: staffId,
  actor_type: 'STAFF',
});

/**
 * Je Fremdschlüssel: `leer` behält die Zeile und löst nur den Verweis, `weg` entfernt
 * die Zeile, weil sie ohne die Datei nichts mehr aussagt.
 */
const VERWEISE: Record<string, { danach: 'leer' | 'weg'; zeile: (beleg: Beleg) => Werte }> = {
  'vdb_record.evidence_version_id': {
    danach: 'leer',
    zeile: () => ({
      ...vorgang(),
      poa_id: randomUUID(),
      status: 'REPORTED',
      revision: 1,
      note: 'Meldung an die Vollmachtsdatenbank',
      recorded_at: '2019-02-01T00:00:00Z',
      created_by: staffId,
    }),
  },
  'client_assistance_case.source_document_version_id': {
    danach: 'leer',
    zeile: () => ({ ...hilfe(), source_hash: HASH }),
  },
  'client_assistance_case.external_document_version_id': {
    danach: 'leer',
    zeile: () => ({ ...hilfe(), external_document_hash: HASH }),
  },
  'client_assistance_revision.source_version_id': { danach: 'leer', zeile: fassung },
  'client_assistance_revision.external_version_id': { danach: 'leer', zeile: fassung },
  'client_assistance_output.document_version_id': {
    danach: 'weg',
    zeile: () => ({
      revision_id: randomUUID(),
      format: 'pdf',
      generator_version: 'v1',
      snapshot_hash: HASH,
      manifest: {},
      output_hash: HASH,
      status: 'READY',
      created_by: staffId,
      actor_type: 'STAFF',
      completed_at: '2019-02-01T00:00:00Z',
    }),
  },
  'form_submission_revision_file.document_version_id': {
    danach: 'weg',
    zeile: () => ({ revision_id: randomUUID(), field_key: 'nachweis', sha256: HASH }),
  },
  'fibu_document_reference.document_version_id': {
    danach: 'weg',
    zeile: (beleg) => ({
      ...vorgang(),
      ...freigegeben(),
      document_id: beleg.id,
      fibu_subject: 'BELEG',
      fibu_beleg_zweck: 'FIBU_BELEG',
      release_reason: 'ENTFERNT',
    }),
  },
  'tcms_document_reference.document_version_id': {
    danach: 'weg',
    zeile: (beleg) => ({
      ...vorgang(),
      ...freigegeben(),
      document_id: beleg.id,
      tcms_subject: 'EXECUTION',
      tcms_execution_id: 'cmvverweis00000000001',
      release_reason: 'REMOVED',
    }),
  },
  'mandate_artifact.document_version_id': {
    danach: 'leer',
    zeile: () => ({
      ...vorgang(),
      source_key: randomUUID(),
      source_hash: HASH,
      generator_version: 'v1',
      manifest: {},
      kind: 'OFFBOARDING',
      group_key: 'uebergabe',
      classification: 'GENERAL',
      offboarding_id: randomUUID(),
      status: 'READY',
      output_hash: HASH,
      created_by: staffId,
    }),
  },
  'mandate_artifact_source.document_version_id': {
    danach: 'leer',
    zeile: () => ({ artifact_id: randomUUID(), source_hash: HASH }),
  },
  'mandate_offboarding_document.document_version_id': {
    danach: 'leer',
    zeile: () => ({ tenant_id: tenantId, offboarding_id: randomUUID() }),
  },
  'gwg_object_lock_extension.document_version_id': {
    danach: 'weg',
    zeile: () => ({ tenant_id: tenantId }),
  },
};

const teile = (schluessel: string) => schluessel.split('.') as [string, string];

/** Vorgemerkter Beleg eines seit 2019 beendeten Mandats; auch die Steuerfrist ist abgelaufen. */
async function faelligerBeleg(): Promise<Beleg> {
  const dokument = await owner.document.create({
    data: {
      tenantId,
      clientId,
      title: 'Ausweiskopie',
      classification: 'GWG_EVIDENCE',
      mimeType: 'application/pdf',
      createdAt: new Date('2014-01-15T00:00:00Z'),
      retentionUntil: new Date('2025-01-01T00:00:00Z'),
      versions: {
        create: {
          versionNo: 1,
          storageBucket: 'gwg',
          storageKey: `tenants/${tenantId}/gwg/2014/01/${randomUUID()}.bin`,
          storageVersionId: 'v1',
          sha256: Buffer.from(HASH, 'hex'),
          sizeBytes: 100n,
          immutable: true,
          scanStatus: 'CLEAN',
          scanCompletedAt: new Date(),
          createdById: staffId,
        },
      },
    },
    include: { versions: true },
  });
  await alsLeitung((tx) =>
    tx.document.update({
      where: { id: dokument.id },
      data: { gwgDestructionRequestedAt: new Date(), gwgDestructionRequestedBy: staffId },
    }),
  );
  return { id: dokument.id, versionId: dokument.versions[0]!.id };
}

/** Eine Zeile, wie sie der Bestand haben kann; die übrigen Bezüge prüft dieser Test nicht. */
async function verweise(schluessel: string, beleg: Beleg, abweichend: Werte = {}): Promise<Werte> {
  const [tabelle, spalte] = teile(schluessel);
  const zeile = {
    ...VERWEISE[schluessel]!.zeile(beleg),
    ...abweichend,
    [spalte]: beleg.versionId,
  };
  const spalten = Object.keys(zeile).join(', ');
  return ohneSchutztrigger(async (tx) => {
    const [angelegt] = await tx.$queryRawUnsafe<[{ zeile: Werte }]>(
      `INSERT INTO public.${tabelle} AS t (${spalten})
       SELECT ${spalten} FROM jsonb_populate_record(NULL::public.${tabelle}, $1::jsonb)
       RETURNING to_jsonb(t) AS zeile`,
      JSON.stringify(zeile),
    );
    return angelegt.zeile;
  });
}

async function gelesen(schluessel: string, zeile: Werte): Promise<Werte | null> {
  const [tabelle] = teile(schluessel);
  const kennung = 'id' in zeile ? 'id' : 'document_version_id';
  const [gefunden] = await owner.$queryRawUnsafe<Array<{ zeile: Werte }>>(
    `SELECT to_jsonb(t) AS zeile FROM public.${tabelle} t WHERE ${kennung}::text = $1`,
    zeile[kennung],
  );
  return gefunden?.zeile ?? null;
}

function alsLeitung<T>(fn: (tx: Tx) => Promise<T>): Promise<T> {
  return app.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT set_config('app.current_tenant_id', ${tenantId}, true),
      set_config('app.current_actor_id', ${staffId}, true),
      set_config('app.current_actor_type', 'STAFF', true)`;
    return fn(tx);
  });
}

beforeAll(async () => {
  const seed = randomUUID();
  tenantId = (
    await owner.tenant.create({ data: { slug: `gwg-verweise-${seed}`, name: 'Verweise' } })
  ).id;
  staffId = (
    await owner.staffUser.create({
      data: {
        tenantId,
        email: `gwg-verweise-${seed}@example.test`,
        fullName: 'Anna Muster',
        passwordHash: 'synthetic',
        roles: { create: { role: 'ADMIN' } },
      },
    })
  ).id;
  clientId = (
    await owner.client.create({
      data: {
        tenantId,
        kind: 'JURPERS',
        name: 'Beispiel GmbH',
        allowActive: false,
      },
    })
  ).id;
  await createVerifiedLegalEntityGwgFixture(owner, {
    tenantId,
    clientId,
    verifiedBy: staffId,
    registerNumber: `HRB-${seed}`,
  });
  await owner.client.update({
    where: { id: clientId },
    data: { allowActive: true, mandateEndedAt: new Date('2019-06-30T00:00:00Z') },
  });
});

afterAll(async () => {
  await Promise.all([owner.$disconnect(), app.$disconnect()]);
});

const vernichte = (beleg: Beleg): Promise<number> =>
  alsLeitung(async (tx) => {
    const [{ versionen }] = await tx.$queryRaw<[{ versionen: number }]>`
      SELECT app.destroy_gwg_document_versions(${beleg.id}::uuid) AS versionen`;
    return versionen;
  });

/** Freigegebene Bindung einer aus fibu abgeholten Datei samt dem Stand ihrer Abholung. */
async function abgeholt(beleg: Beleg): Promise<Werte> {
  const schluessel = 'fibu_document_reference.document_version_id';
  const abholung = randomUUID();
  const { id: bindung } = await verweise(schluessel, beleg, {
    fibu_subject: 'ABHOLUNG',
    fibu_beleg_zweck: null,
    fibu_abholung_id: abholung,
    fibu_ablageklasse: 'ANGEBOT',
    fibu_quelle: 'RECHNUNG',
    fibu_bezug_art: 'RECHNUNG',
    fibu_bezug_id: randomUUID(),
    release_reason: 'NICHT_ANGENOMMEN',
  });
  return ohneSchutztrigger(async (tx) => {
    const [angelegt] = await tx.$queryRaw<[{ zeile: Werte }]>`
      INSERT INTO public.fibu_abholung AS t
        (tenant_id, abholung_id, art, status, grund, document_reference_id)
      VALUES (${tenantId}::uuid, ${abholung}::uuid, 'DATEI', 'ABGEWIESEN',
        'BESTAETIGUNG_ABGELEHNT', ${bindung}::uuid)
      RETURNING to_jsonb(t) AS zeile`;
    return angelegt.zeile;
  });
}

describe('GwG-Pflichtvernichtung mit Verweisen auf die Dokumentversion', () => {
  it('kennt jeden Fremdschlüssel auf document_version', async () => {
    const vorhanden = await owner.$queryRaw<Array<{ schluessel: string }>>`
      SELECT c.conrelid::regclass::text || '.' || a.attname AS schluessel
        FROM pg_constraint c
        JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = ANY (c.conkey)
       WHERE c.contype = 'f' AND c.confrelid = 'public.document_version'::regclass`;
    // Ein neuer Verweis braucht hier einen Eintrag und, wenn sein Fremdschlüssel nicht selbst
    // löst, eine Zeile in app.destroy_gwg_document_versions.
    expect(vorhanden.map((v) => v.schluessel).sort()).toEqual(Object.keys(VERWEISE).sort());
  });

  it.each(Object.entries(VERWEISE).map(([schluessel, { danach }]) => ({ schluessel, danach })))(
    '$schluessel hält den Abschluss nicht auf (danach $danach)',
    async ({ schluessel, danach }) => {
      const beleg = await faelligerBeleg();
      const vorher = await verweise(schluessel, beleg);

      expect(await vernichte(beleg)).toBe(1);
      expect(await owner.document.findUniqueOrThrow({ where: { id: beleg.id } })).toMatchObject({
        title: 'VERNICHTET',
        gwgDestroyedAt: expect.any(Date),
      });
      const [, spalte] = teile(schluessel);
      expect(await gelesen(schluessel, vorher)).toEqual(
        danach === 'weg' ? null : { ...vorher, [spalte]: null },
      );
    },
  );

  it('zwei Versionen, auf beide zeigt jede Art von Verweis', async () => {
    const beleg = await faelligerBeleg();
    const zweite = randomUUID();
    await ohneSchutztrigger(
      (tx) => tx.$executeRaw`
        INSERT INTO public.document_version (id, document_id, version_no, storage_bucket,
               storage_key, storage_version_id, sha256, size_bytes, immutable, scan_status,
               scan_completed_at, created_by_id)
        SELECT ${zweite}::uuid, document_id, 2, storage_bucket, storage_key || '2', 'v2', sha256,
               size_bytes, immutable, scan_status, scan_completed_at, created_by_id
          FROM public.document_version WHERE id = ${beleg.versionId}::uuid`,
    );
    const zeilen: Array<[string, Werte]> = [];
    for (const schluessel of Object.keys(VERWEISE)) {
      for (const versionId of [beleg.versionId, zweite]) {
        zeilen.push([schluessel, await verweise(schluessel, { ...beleg, versionId })]);
      }
    }
    expect(await vernichte(beleg)).toBe(2);
    for (const [schluessel, vorher] of zeilen) {
      const [, spalte] = teile(schluessel);
      expect(await gelesen(schluessel, vorher), schluessel).toEqual(
        VERWEISE[schluessel]!.danach === 'weg' ? null : { ...vorher, [spalte]: null },
      );
    }
  });

  it('löst Quelle und Word-Fassung eines Vorgangs aus demselben Beleg', async () => {
    const beleg = await faelligerBeleg();
    const schluessel = 'client_assistance_case.source_document_version_id';
    const zeile = await verweise(schluessel, beleg, {
      external_document_version_id: beleg.versionId,
      external_document_hash: HASH,
    });
    expect(await vernichte(beleg)).toBe(1);
    expect(await gelesen(schluessel, zeile)).toEqual({
      ...zeile,
      source_document_version_id: null,
      external_document_version_id: null,
    });
  });

  it('kennt jeden Fremdschlüssel auf Zeilen, die dabei entfallen', async () => {
    const entfallen = Object.entries(VERWEISE)
      .filter(([, { danach }]) => danach === 'weg')
      .map(([schluessel]) => teile(schluessel)[0]);
    const vorhanden = await owner.$queryRaw<Array<{ schluessel: string }>>`
      SELECT c.conrelid::regclass::text || '.' || a.attname AS schluessel
        FROM pg_constraint c
        JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = ANY (c.conkey)
       WHERE c.contype = 'f' AND c.confrelid::regclass::text = ANY (${[...entfallen, 'fibu_abholung']})`;
    // Auch ein Verweis zweiter Stufe hielte den Abschluss auf, nachdem die Dateien gelöscht sind.
    expect(vorhanden.map((v) => v.schluessel)).toEqual(['fibu_abholung.document_reference_id']);
  });

  it('FIBU-NACHWEIS-001: vernichtet eine aus fibu abgeholte Datei samt Stand der Abholung', async () => {
    const beleg = await faelligerBeleg();
    const abholung = await abgeholt(beleg);
    const andere = await abgeholt(await faelligerBeleg());
    expect(await vernichte(beleg)).toBe(1);
    expect(await gelesen('fibu_abholung.document_reference_id', abholung)).toBeNull();
    expect(await gelesen('fibu_abholung.document_reference_id', andere)).toEqual(andere);
  });

  it.each(['tcms_document_reference', 'fibu_document_reference'])(
    'hält die Steuerfrist eines Belegs mit freigegebenem Verweis in %s',
    async (tabelle) => {
      const angelegt = (jahr: number, beleg: Beleg) =>
        ohneSchutztrigger(
          (tx) => tx.$executeRaw`
            UPDATE public.document SET created_at = make_date(${jahr}, 5, 1)
             WHERE id = ${beleg.id}::uuid`,
        );
      const heute = new Date().getUTCFullYear();
      const beleg = await faelligerBeleg();
      // Die GwG-Frist ist abgelaufen, zehn volle Jahre nach dem Jahr der Anlage sind es nicht.
      await angelegt(heute - 10, beleg);
      await verweise(`${tabelle}.document_version_id`, beleg);
      await dbAbgewiesen(vernichte(beleg), { sqlState: '23514', meldung: /steuerliche Unterlage/ });
      await angelegt(heute - 11, beleg);
      expect(await vernichte(beleg)).toBe(1);
    },
  );

  it('lässt den Vorgang nach der Vernichtung seiner Word-Fassung weiter bearbeiten', async () => {
    const beleg = await faelligerBeleg();
    const zeile = await verweise('client_assistance_case.external_document_version_id', beleg);
    await alsLeitung(async (tx) => {
      await tx.$executeRaw`SELECT app.destroy_gwg_document_versions(${beleg.id}::uuid)`;
      await tx.$executeRaw`UPDATE public.client_assistance_case
        SET review_note = 'Fassung vernichtet', revision = revision + 1
        WHERE id = ${zeile['id']}::uuid`;
    });
    expect(
      await gelesen('client_assistance_case.external_document_version_id', zeile),
    ).toMatchObject({ review_note: 'Fassung vernichtet', external_document_hash: HASH });
  });

  it('löst einen Verweis nur dort', async () => {
    const schluessel = 'client_assistance_case.source_document_version_id';
    const beleg = await faelligerBeleg();
    const zeile = await verweise(schluessel, beleg);

    // Auch wer die Kennung der Vernichtung selbst setzt, kommt nicht am Schutz vorbei.
    for (const kennung of ['', beleg.id]) {
      await dbAbgewiesen(
        alsLeitung(async (tx) => {
          await tx.$queryRaw`SELECT set_config('app.gwg_destroy_document_id', ${kennung}, true)`;
          await tx.$executeRaw`UPDATE public.client_assistance_case
            SET source_document_version_id = NULL
            WHERE id = ${zeile['id']}::uuid`;
        }),
        'immutable original snapshot',
      );
    }
    expect(await gelesen(schluessel, zeile)).toEqual(zeile);
  });

  it.each(Object.keys(VERWEISE).filter((s) => !/^(mandate_|gwg_object)/.test(s)))(
    'der selbst gesetzte Merker öffnet der Leitung nicht: %s',
    async (schluessel) => {
      const beleg = await faelligerBeleg();
      const zeile = await verweise(schluessel, beleg);
      const [tabelle, spalte] = teile(schluessel);
      const kennung = 'id' in zeile ? 'id' : 'document_version_id';
      const versuch = (befehl: string) =>
        alsLeitung(async (tx) => {
          await tx.$queryRaw`SELECT set_config('app.gwg_destroy_document_id', ${beleg.id}, true)`;
          return tx.$executeRawUnsafe(befehl, zeile[kennung]);
        }).catch(() => 'abgewiesen');
      expect(
        await versuch(`UPDATE public.${tabelle} SET ${spalte} = NULL WHERE ${kennung}::text = $1`),
      ).not.toBe(1);
      // Einen Vorgang ohne Fassung darf die Leitung auch ohne Merker löschen.
      if (tabelle !== 'client_assistance_case')
        expect(await versuch(`DELETE FROM public.${tabelle} WHERE ${kennung}::text = $1`)).not.toBe(
          1,
        );
      expect(await gelesen(schluessel, zeile)).toEqual(zeile);
    },
  );
});
