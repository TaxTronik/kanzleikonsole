// =============================================================================
// pnpm --filter @taxtronik/storage verify:s3-zugaenge
//
// Belegt am laufenden SeaweedFS, was jeder der vier S3-Zugänge darf und was
// nicht (infra/scripts/seaweedfs-s3.template.json; ADR 0005, Nachtrag
// 2026-12-28). Jede Handlung unten läuft mit jedem Zugang; weicht das Ergebnis
// in eine der beiden Richtungen ab, endet der Lauf mit Exit 1. Verwaltung wird
// an den Buckets versucht, in die der Zugang schreiben darf: Ein Verbot an einem
// fremden Bucket sagt darüber nichts.
//
// NUR für einen Wegwerf-Speicher: Der Lauf legt Objekte unter COMPLIANCE-Sperre
// ab, die niemand vor Fristende löschen kann. Er verlangt deshalb
// S3_ZUGAENGE_WEGWERFSPEICHER=ja. In CI läuft er im Job deploy-readiness gegen
// die echte Compose-Datei. Beim Deploy prüft verify:deploy die Zugänge, ohne
// etwas zu schreiben.
//
// Fachkatalog: DOC-OBJECT-LOCK-001, BACKUP-DRILL-INTEGRITY-001
// =============================================================================

import { randomUUID } from 'node:crypto';
import {
  CopyObjectCommand,
  CreateBucketCommand,
  DeleteBucketCommand,
  DeleteBucketPolicyCommand,
  DeleteObjectCommand,
  DeleteObjectsCommand,
  GetObjectCommand,
  GetObjectLockConfigurationCommand,
  GetObjectRetentionCommand,
  HeadBucketCommand,
  ListObjectVersionsCommand,
  ListObjectsV2Command,
  PutBucketAclCommand,
  PutBucketLifecycleConfigurationCommand,
  PutBucketPolicyCommand,
  PutBucketVersioningCommand,
  PutObjectCommand,
  PutObjectLockConfigurationCommand,
  PutObjectRetentionCommand,
  type S3Client,
} from '@aws-sdk/client-s3';
import '@taxtronik/config/profiles/cli-storage';
import { createS3Client } from '../src/client';

const ZUGAENGE = ['web', 'worker', 'betrieb', 'init'] as const;
type Zugang = (typeof ZUGAENGE)[number];

const ALLE = [...ZUGAENGE];
const NIEMAND: Zugang[] = [];
const OHNE_WEB: Zugang[] = ['worker', 'betrieb', 'init'];
const NUR_INIT: Zugang[] = ['init'];

const TAG = 86_400_000;
const inTagen = (tage: number) => new Date(Date.now() + tage * TAG);

function pflicht(name: string): string {
  const wert = process.env[name];
  if (!wert) throw new Error(`${name} fehlt.`);
  return wert;
}

const zugangsname = pflicht('S3_ACCESS_KEY');
const clients: Record<Zugang, S3Client> = {
  web: client('-web', 'S3_SECRET_KEY_WEB'),
  worker: client('-worker', 'S3_SECRET_KEY_WORKER'),
  betrieb: client('', 'S3_SECRET_KEY'),
  init: client('-init', 'S3_SECRET_KEY_INIT'),
};

function client(endung: string, schluessel: string): S3Client {
  return createS3Client({
    accessKeyId: `${zugangsname}${endung}`,
    secretAccessKey: pflicht(schluessel),
  });
}

type Fassung = { Bucket: string; Key: string; VersionId?: string };

/** Vom Admin-Zugang abgelegtes Objekt; in den Schutz-Buckets mit 30 Tagen Sperre. */
async function abgelegt(bucket: string): Promise<Fassung> {
  const Key = `s3-zugaenge/${randomUUID()}`;
  const sperre = SPERRE[bucket];
  const antwort = await clients.init.send(
    new PutObjectCommand({ Bucket: bucket, Key, Body: 'Probe', ...sperre?.(30) }),
  );
  return { Bucket: bucket, Key, ...(sperre ? { VersionId: antwort.VersionId } : {}) };
}

const SPERRE: Record<string, (tage: number) => object> = {
  gobd: (tage) => ({
    ObjectLockMode: 'COMPLIANCE' as const,
    ObjectLockRetainUntilDate: inTagen(tage),
  }),
  gwg: (tage) => ({
    ObjectLockMode: 'GOVERNANCE' as const,
    ObjectLockRetainUntilDate: inTagen(tage),
  }),
};

const frist = (bucket: string, tage: number) => ({
  Mode: bucket === 'gobd' ? ('COMPLIANCE' as const) : ('GOVERNANCE' as const),
  RetainUntilDate: inTagen(tage),
});

interface Handlung {
  name: string;
  erlaubt: readonly Zugang[];
  tun: (s3: S3Client) => Promise<unknown>;
}

/** Mit Policy oder Ablaufregel gäbe sich ein Zugang fehlende Rechte selbst. */
const verwaltung = (bucket: string): Handlung[] => [
  {
    name: `${bucket}: Policy setzen`,
    erlaubt: NUR_INIT,
    tun: async (s3) => {
      const Policy = JSON.stringify({
        Version: '2012-10-17',
        Statement: [
          {
            Effect: 'Allow',
            Principal: '*',
            Action: 's3:GetObject',
            Resource: `arn:aws:s3:::${bucket}/s3-zugaenge/ohne-inhalt/*`,
          },
        ],
      });
      await s3.send(new PutBucketPolicyCommand({ Bucket: bucket, Policy }));
      await clients.init.send(new DeleteBucketPolicyCommand({ Bucket: bucket }));
    },
  },
  {
    name: `${bucket}: Ablaufregel setzen`,
    erlaubt: NUR_INIT,
    tun: (s3) =>
      s3.send(
        new PutBucketLifecycleConfigurationCommand({
          Bucket: bucket,
          // Für backups die geltende Regel (init-storage.sh), sonst eine ohne Treffer.
          LifecycleConfiguration: {
            Rules: [
              {
                ID: 'expire-backups-90d',
                Status: 'Enabled',
                Filter: { Prefix: bucket === 'backups' ? '' : 's3-zugaenge/ohne-inhalt/' },
                Expiration: { Days: 90 },
              },
            ],
          },
        }),
      ),
  },
];

const inBucket = (bucket: string, erlaubt: readonly Zugang[]): Handlung[] => [
  ...verwaltung(bucket),
  {
    name: `${bucket}: ablegen`,
    erlaubt,
    tun: (s3) =>
      s3.send(
        new PutObjectCommand({
          Bucket: bucket,
          Key: `s3-zugaenge/${randomUUID()}`,
          Body: 'Probe',
          ...SPERRE[bucket]?.(30),
        }),
      ),
  },
  {
    name: `${bucket}: lesen`,
    erlaubt,
    tun: async (s3) => s3.send(new GetObjectCommand(await abgelegt(bucket))),
  },
  {
    name: `${bucket}: auflisten`,
    erlaubt,
    tun: (s3) => s3.send(new ListObjectsV2Command({ Bucket: bucket, MaxKeys: 1 })),
  },
  {
    name: `${bucket}: Fassungen auflisten`,
    erlaubt,
    tun: (s3) => s3.send(new ListObjectVersionsCommand({ Bucket: bucket, MaxKeys: 1 })),
  },
  {
    name: `${bucket}: erreichbar (HeadBucket)`,
    erlaubt,
    tun: (s3) => s3.send(new HeadBucketCommand({ Bucket: bucket })),
  },
];

const ohneSperre = (bucket: string, erlaubt: readonly Zugang[]): Handlung[] => [
  ...inBucket(bucket, erlaubt),
  {
    name: `${bucket}: löschen`,
    erlaubt,
    tun: async (s3) => s3.send(new DeleteObjectCommand(await abgelegt(bucket))),
  },
];

const mitSperre = (bucket: string, vorzeitigLoeschen: readonly Zugang[]): Handlung[] => [
  ...inBucket(bucket, ALLE),
  {
    name: `${bucket}: Frist lesen`,
    erlaubt: ALLE,
    tun: async (s3) => s3.send(new GetObjectRetentionCommand(await abgelegt(bucket))),
  },
  {
    name: `${bucket}: Frist verlängern`,
    erlaubt: ALLE,
    tun: async (s3) =>
      s3.send(
        new PutObjectRetentionCommand({
          ...(await abgelegt(bucket)),
          Retention: frist(bucket, 60),
        }),
      ),
  },
  {
    name: `${bucket}: Frist kürzen`,
    erlaubt: NIEMAND,
    tun: async (s3) =>
      s3.send(
        new PutObjectRetentionCommand({ ...(await abgelegt(bucket)), Retention: frist(bucket, 1) }),
      ),
  },
  {
    name: `${bucket}: gesperrte Fassung löschen`,
    erlaubt: NIEMAND,
    tun: async (s3) => s3.send(new DeleteObjectCommand(await abgelegt(bucket))),
  },
  {
    name: `${bucket}: gesperrte Fassung mit Governance-Bypass löschen`,
    erlaubt: vorzeitigLoeschen,
    tun: async (s3) =>
      s3.send(
        new DeleteObjectCommand({ ...(await abgelegt(bucket)), BypassGovernanceRetention: true }),
      ),
  },
  {
    name: `${bucket}: gesperrte Fassung per Sammellöschung mit Governance-Bypass löschen`,
    erlaubt: vorzeitigLoeschen,
    tun: async (s3) => {
      const { Key, VersionId } = await abgelegt(bucket);
      const { Errors = [] } = await s3.send(
        new DeleteObjectsCommand({
          Bucket: bucket,
          BypassGovernanceRetention: true,
          Delete: { Objects: [{ Key, VersionId }] },
        }),
      );
      // Die Sammellöschung antwortet mit 200 und nennt Ablehnungen je Objekt.
      if (Errors.length > 0) {
        throw Object.assign(new Error(Errors[0]!.Message), {
          name: Errors[0]!.Code,
          $metadata: { httpStatusCode: Errors[0]!.Code === 'AccessDenied' ? 403 : undefined },
        });
      }
    },
  },
  {
    name: `${bucket}: Frist mit Governance-Bypass kürzen`,
    erlaubt: vorzeitigLoeschen,
    tun: async (s3) =>
      s3.send(
        new PutObjectRetentionCommand({
          ...(await abgelegt(bucket)),
          BypassGovernanceRetention: true,
          Retention: frist(bucket, 1),
        }),
      ),
  },
  {
    name: `${bucket}: Sperrkonfiguration lesen`,
    erlaubt: ['betrieb', 'init'],
    tun: (s3) => s3.send(new GetObjectLockConfigurationCommand({ Bucket: bucket })),
  },
  {
    // Setzt die geltenden Werte erneut; ein Treffer verändert nichts.
    name: `${bucket}: Sperrkonfiguration ändern`,
    erlaubt: NUR_INIT,
    tun: (s3) =>
      s3.send(
        new PutObjectLockConfigurationCommand({
          Bucket: bucket,
          ObjectLockConfiguration: {
            ObjectLockEnabled: 'Enabled',
            Rule: {
              DefaultRetention:
                bucket === 'gobd'
                  ? { Mode: 'COMPLIANCE', Years: 10 }
                  : { Mode: 'GOVERNANCE', Years: 5 },
            },
          },
        }),
      ),
  },
];

const HANDLUNGEN: Handlung[] = [
  ...mitSperre('gobd', NIEMAND),
  ...mitSperre('gwg', ['web', 'betrieb', 'init']),
  ...ohneSperre('general', ALLE),
  ...ohneSperre('staff-private', ALLE),
  ...ohneSperre('backups', OHNE_WEB),
  {
    name: 'Sicherung in einen eigenen Bucket kopieren',
    erlaubt: OHNE_WEB,
    tun: async (s3) => {
      const quelle = await abgelegt('backups');
      return s3.send(
        new CopyObjectCommand({
          Bucket: 'general',
          Key: `s3-zugaenge/${randomUUID()}`,
          CopySource: `${quelle.Bucket}/${quelle.Key}`,
        }),
      );
    },
  },
  {
    name: 'Bucket anlegen',
    erlaubt: NUR_INIT,
    tun: (s3) => s3.send(new CreateBucketCommand({ Bucket: `zugang-${randomUUID()}` })),
  },
  {
    name: 'Versionierung ändern',
    erlaubt: NUR_INIT,
    tun: (s3) =>
      s3.send(
        new PutBucketVersioningCommand({
          Bucket: 'staff-private',
          VersioningConfiguration: { Status: 'Enabled' },
        }),
      ),
  },
  {
    name: 'Bucket-ACL ändern',
    erlaubt: NUR_INIT,
    tun: (s3) => s3.send(new PutBucketAclCommand({ Bucket: 'general', ACL: 'private' })),
  },
  {
    // Zuletzt: Gelänge es, fehlte der Bucket allen weiteren Handlungen.
    name: 'Bucket löschen (general, init einen eigenen)',
    erlaubt: NUR_INIT,
    tun: async (s3) => {
      if (s3 !== clients.init) return s3.send(new DeleteBucketCommand({ Bucket: 'general' }));
      const Bucket = `zugang-${randomUUID()}`;
      await s3.send(new CreateBucketCommand({ Bucket }));
      return s3.send(new DeleteBucketCommand({ Bucket }));
    },
  },
];

type Ergebnis = 'erlaubt' | 'abgelehnt' | `Fehler: ${string}`;

/** Nur HTTP 403 ist eine Ablehnung; jeder andere Fehler belegt keine Rechtegrenze. */
async function versuche(handlung: Handlung, zugang: Zugang): Promise<Ergebnis> {
  try {
    await handlung.tun(clients[zugang]);
    return 'erlaubt';
  } catch (e) {
    const fehler = e as Error & { $metadata?: { httpStatusCode?: number } };
    const status = fehler.$metadata?.httpStatusCode;
    return status === 403 ? 'abgelehnt' : `Fehler: ${status ?? ''} ${fehler.name}`;
  }
}

async function main() {
  if (process.env['S3_ZUGAENGE_WEGWERFSPEICHER'] !== 'ja') {
    throw new Error(
      'Der Lauf hinterlässt gesperrte Objekte. Nur gegen einen Wegwerf-Speicher mit S3_ZUGAENGE_WEGWERFSPEICHER=ja starten.',
    );
  }
  const abweichungen: string[] = [];
  for (const handlung of HANDLUNGEN) {
    const ergebnisse = await Promise.all(
      ZUGAENGE.map(async (zugang) => ({ zugang, ist: await versuche(handlung, zugang) })),
    );
    for (const { zugang, ist } of ergebnisse) {
      const soll = handlung.erlaubt.includes(zugang) ? 'erlaubt' : 'abgelehnt';
      if (ist !== soll) abweichungen.push(`${handlung.name} als ${zugang}: ${ist}, soll ${soll}`);
    }
    const zeile = ergebnisse.map(({ zugang, ist }) => `${zugang} ${ist}`).join(', ');
    process.stdout.write(`  ${handlung.name}: ${zeile}\n`);
  }
  if (abweichungen.length > 0) {
    process.stderr.write(`[s3-zugaenge] ${abweichungen.length} Abweichung(en):\n`);
    for (const a of abweichungen) process.stderr.write(`  ${a}\n`);
    process.exit(1);
  }
  process.stdout.write(
    `[s3-zugaenge] ${HANDLUNGEN.length} Handlungen mit ${ZUGAENGE.length} Zugängen wie vorgesehen.\n`,
  );
  process.exit(0);
}

main().catch((e) => {
  process.stderr.write(`[s3-zugaenge] ${(e as Error).message}\n`);
  process.exit(2);
});
