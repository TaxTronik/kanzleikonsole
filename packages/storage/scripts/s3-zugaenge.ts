// =============================================================================
// pnpm --filter @taxtronik/storage verify:s3-zugaenge
//
// Belegt am laufenden SeaweedFS, was jeder der fünf S3-Zugänge darf und was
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
  CreateMultipartUploadCommand,
  DeleteBucketCommand,
  DeleteBucketPolicyCommand,
  DeleteObjectCommand,
  DeleteObjectsCommand,
  GetObjectCommand,
  GetObjectLockConfigurationCommand,
  GetObjectRetentionCommand,
  HeadBucketCommand,
  HeadObjectCommand,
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
import { eingangSchluessel, loescheAusEingang } from '../src/eingang';

const ZUGAENGE = ['web', 'portal', 'worker', 'betrieb', 'init'] as const;
type Zugang = (typeof ZUGAENGE)[number];

const ALLE = [...ZUGAENGE];
const NIEMAND: Zugang[] = [];
const OHNE_PORTAL: Zugang[] = ['web', 'worker', 'betrieb', 'init'];
const OHNE_WEB: Zugang[] = ['portal', 'worker', 'betrieb', 'init'];
const BETRIEB: Zugang[] = ['worker', 'betrieb', 'init'];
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
  portal: client('-portal', 'S3_SECRET_KEY_PORTAL'),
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

/** Schlüssel wie in der Anwendung: tenants/<Kanzlei>/<Stufe>/…; danach richten sich die Leserechte. */
function schluessel(bucket: string, bereich = bucket in SPERRE ? bucket : 'none'): string {
  return `tenants/s3-zugaenge/${bereich}/${randomUUID()}`;
}

/** Vom Admin-Zugang abgelegtes Objekt; in den Schutz-Buckets mit 30 Tagen Sperre. */
async function abgelegt(bucket: string, Key = schluessel(bucket)): Promise<Fassung> {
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

/** Wer in einen Bucket schreibt, wer einzelne Dateien liest und wer ihn sonst nutzt. */
interface Rechte {
  ablegen: readonly Zugang[];
  lesen: readonly Zugang[];
  auflisten: readonly Zugang[];
}

const inBucket = (bucket: string, { ablegen, lesen, auflisten }: Rechte): Handlung[] => [
  ...verwaltung(bucket),
  {
    name: `${bucket}: ablegen`,
    erlaubt: ablegen,
    tun: (s3) =>
      s3.send(
        new PutObjectCommand({
          Bucket: bucket,
          Key: schluessel(bucket),
          Body: 'Probe',
          ...SPERRE[bucket]?.(30),
        }),
      ),
  },
  {
    name: `${bucket}: mehrteiligen Upload beginnen`,
    // Einen nie beendeten Upload in den Eingang räumte niemand weg.
    erlaubt: bucket === 'eingang' ? BETRIEB : ablegen,
    tun: (s3) =>
      s3.send(new CreateMultipartUploadCommand({ Bucket: bucket, Key: schluessel(bucket) })),
  },
  {
    name: `${bucket}: lesen`,
    erlaubt: lesen,
    tun: async (s3) => s3.send(new GetObjectCommand(await abgelegt(bucket))),
  },
  {
    name: `${bucket}: auflisten`,
    erlaubt: auflisten,
    tun: (s3) => s3.send(new ListObjectsV2Command({ Bucket: bucket, MaxKeys: 1 })),
  },
  {
    name: `${bucket}: Fassungen auflisten`,
    erlaubt: auflisten,
    tun: (s3) => s3.send(new ListObjectVersionsCommand({ Bucket: bucket, MaxKeys: 1 })),
  },
  {
    name: `${bucket}: erreichbar (HeadBucket)`,
    erlaubt: auflisten,
    tun: (s3) => s3.send(new HeadBucketCommand({ Bucket: bucket })),
  },
];

const ohneSperre = (bucket: string, rechte: Rechte): Handlung[] => [
  ...inBucket(bucket, rechte),
  {
    name: `${bucket}: löschen`,
    erlaubt: rechte.auflisten,
    tun: async (s3) => s3.send(new DeleteObjectCommand(await abgelegt(bucket))),
  },
  {
    name: `${bucket}: Fassung löschen`,
    erlaubt: rechte.auflisten,
    tun: async (s3) => {
      const { Key } = await abgelegt(bucket);
      const { Versions = [] } = await clients.init.send(
        new ListObjectVersionsCommand({ Bucket: bucket, Prefix: Key }),
      );
      return s3.send(
        new DeleteObjectCommand({ Bucket: bucket, Key, VersionId: Versions[0]?.VersionId }),
      );
    },
  },
];

const KANZLEIDATEI: Rechte = { ablegen: OHNE_PORTAL, lesen: ALLE, auflisten: OHNE_PORTAL };
const NUR = (zugaenge: Zugang[]): Rechte => ({
  ablegen: zugaenge,
  lesen: zugaenge,
  auflisten: zugaenge,
});

const mitSperre = (
  bucket: string,
  verdecken: readonly Zugang[],
  vorzeitigLoeschen: readonly Zugang[],
): Handlung[] => [
  ...inBucket(bucket, KANZLEIDATEI),
  {
    name: `${bucket}: mit Löschmarke verdecken`,
    erlaubt: verdecken,
    tun: async (s3) => {
      const { Key } = await abgelegt(bucket);
      return s3.send(new DeleteObjectCommand({ Bucket: bucket, Key }));
    },
  },
  {
    name: `${bucket}: Frist lesen`,
    erlaubt: OHNE_PORTAL,
    tun: async (s3) => s3.send(new GetObjectRetentionCommand(await abgelegt(bucket))),
  },
  {
    name: `${bucket}: Frist verlängern`,
    erlaubt: OHNE_PORTAL,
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
  ...mitSperre('gobd', BETRIEB, NIEMAND),
  ...mitSperre('gwg', OHNE_PORTAL, OHNE_PORTAL),
  ...ohneSperre('general', KANZLEIDATEI),
  ...ohneSperre('staff-private', NUR(OHNE_PORTAL)),
  // Ins Portal gelangt, was dort ankommt, erst nach der Prüfung durch den Worker.
  ...ohneSperre('eingang', { ablegen: OHNE_WEB, lesen: BETRIEB, auflisten: BETRIEB }),
  // SeaweedFS führt solche Ordner selbst und nennt ihren Inhalt in keiner Liste.
  ...['.uploads', '.versions', 'a.versions'].map((ordner): Handlung => ({
    name: `eingang: unter ${ordner}/ ablegen`,
    erlaubt: BETRIEB,
    tun: async (s3) => {
      const ziel = { Bucket: 'eingang', Key: `tenants/${ordner}/${randomUUID()}` };
      await s3.send(new PutObjectCommand({ ...ziel, Body: 'Probe' }));
      await clients.init.send(new DeleteObjectCommand(ziel));
    },
  })),
  ...ohneSperre('backups', NUR(BETRIEB)),
  {
    name: 'Prüfarchiv lesen',
    erlaubt: OHNE_PORTAL,
    tun: async (s3) =>
      s3.send(new GetObjectCommand(await abgelegt('gobd', schluessel('gobd', 'audit-archive')))),
  },
  {
    name: 'Datei außerhalb der Kanzleidateien lesen (Zwischenablage der E-Mails)',
    erlaubt: OHNE_PORTAL,
    tun: async (s3) =>
      s3.send(new GetObjectCommand(await abgelegt('general', `s3-zugaenge/${randomUUID()}`))),
  },
  {
    name: 'Interne Datei in den Eingang kopieren',
    erlaubt: BETRIEB,
    tun: async (s3) => {
      const quelle = await abgelegt('staff-private');
      return s3.send(
        new CopyObjectCommand({
          Bucket: 'eingang',
          Key: schluessel('eingang'),
          CopySource: `${quelle.Bucket}/${quelle.Key}`,
        }),
      );
    },
  },
  {
    name: 'Sicherung in einen eigenen Bucket kopieren',
    erlaubt: BETRIEB,
    tun: async (s3) => {
      const quelle = await abgelegt('backups');
      return s3.send(
        new CopyObjectCommand({
          Bucket: 'general',
          Key: schluessel('general'),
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

/** Der Eingang nimmt vom Portal fast jeden Schlüssel an; der Worker muss jeden davon räumen. */
async function raeumtJedenSchluessel(): Promise<string[]> {
  const ordner = `tenants/s3-zugaenge/none/${randomUUID()}`;
  const keys = ['\u0001\u001f', '\ufffe', 'a\rb', ' a + %41 ', 'ä&<>', 'ordner/'].map(
    (name) => `${ordner}/${name}`,
  );
  for (const Key of keys) {
    const ablage = new PutObjectCommand({ Bucket: 'eingang', Key, Body: 'Probe' });
    await clients.portal.send(ablage);
  }
  const gelistet = new Set<string>();
  for await (const seite of eingangSchluessel()) for (const { key } of seite) gelistet.add(key);
  const abweichungen: string[] = [];
  for (const Key of keys) {
    const name = `eingang: ${JSON.stringify(Key.slice(ordner.length + 1))}`;
    if (!gelistet.has(Key)) abweichungen.push(`${name} steht nicht in der Liste`);
    await loescheAusEingang(Key);
    const rest = await clients.init
      .send(new HeadObjectCommand({ Bucket: 'eingang', Key }))
      .catch(() => null);
    if (rest) abweichungen.push(`${name} ist nach dem Löschen noch da`);
  }
  process.stdout.write(`  eingang: ${keys.length} ungewöhnliche Schlüssel aufgeräumt\n`);
  return abweichungen;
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
  abweichungen.push(...(await raeumtJedenSchluessel()));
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
