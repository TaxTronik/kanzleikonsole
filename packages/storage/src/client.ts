import { S3Client } from '@aws-sdk/client-s3';
import { NodeHttpHandler } from '@smithy/node-http-handler';
import { selectedEnvProfile } from '@taxtronik/config/profile';
import { Ausfall } from './ausfall';
import { storageConfig } from './config';
import { S3_HINTERGRUND_TIMEOUTS, S3_TIMEOUTS } from './s3-timeouts';
import { isInternalClassification, type ProtectionTier } from './tiers';

// Reine Schutzstufen-Regeln liegen ENV-frei in ./tiers (auch für Client-Bundles).
export {
  classificationToTier,
  documentTier,
  isGobdClassification,
  isGwgClassification,
  type ProtectionTier,
} from './tiers';

// S3-Client des Prozesses. App, Portal und Worker erreichen SeaweedFS nur über das interne
// Docker-Netz; der Object Store ist nie öffentlich erreichbar (§ 203 StGB), Uploads und
// Downloads laufen durch die App. `forcePathStyle`: SeaweedFS erwartet den Bucket im Pfad.
// `WHEN_REQUIRED`: Prüfsummen des SDK nur, wo der Dienst sie verlangt.
//
// K-09: Der Client entsteht beim ersten Zugriff, nicht beim Import des Pakets
// (Konfiguration und Fehler: ./config.ts).
let client: S3Client | undefined;
let geduldigerClient: S3Client | undefined;

/**
 * Läuft ein Zeitlimit ab, scheitern die nächsten Anfragen sofort. Sonst wartete jede Wiederholung
 * des SDK und jeder weitere Schritt desselben Uploads von vorn, zusammen 198 Sekunden.
 * Nur für Webprozesse.
 */
export class S3RequestHandler extends NodeHttpHandler {
  private readonly ausfall = new Ausfall();

  override async handle(
    ...angaben: Parameters<NodeHttpHandler['handle']>
  ): ReturnType<NodeHttpHandler['handle']> {
    if (!this.ausfall.darfFragen()) {
      throw Object.assign(new Error('Der Object Store antwortet nicht.'), { name: 'TimeoutError' });
    }
    try {
      const antwort = await super.handle(...angaben);
      this.ausfall.antwortet();
      return antwort;
    } catch (error) {
      if (error instanceof Error && error.name === 'TimeoutError') this.ausfall.steht();
      throw error;
    }
  }
}

/** Der S3-Client des Prozesses; beim ersten Aufruf aus der Konfiguration erzeugt. */
export function getS3Client(): S3Client {
  if (client) return client;
  const config = storageConfig();
  client = createS3Client({
    accessKeyId: config.S3_ACCESS_KEY,
    secretAccessKey: config.S3_SECRET_KEY,
  });
  return client;
}

/**
 * Für den DATEV-Belegexport, der viele Objekte nacheinander liest: 30 Sekunden Zeitlimit und
 * keine gemeinsame Pause. Sonst scheiterten nach einer einzigen abgelaufenen Anfrage, auch
 * der einer anderen Person, alle folgenden.
 */
export function getGeduldigerS3Client(): S3Client {
  if (geduldigerClient) return geduldigerClient;
  const config = storageConfig();
  geduldigerClient = createS3Client(
    { accessKeyId: config.S3_ACCESS_KEY, secretAccessKey: config.S3_SECRET_KEY },
    { geduldig: true },
  );
  return geduldigerClient;
}

/** Client mit eigenen Zugangsdaten, sonst wie der des Prozesses (Prüfung der Zugänge). */
export function createS3Client(
  credentials: { accessKeyId: string; secretAccessKey: string },
  { geduldig = !['web', 'portal'].includes(selectedEnvProfile()) } = {},
): S3Client {
  const config = storageConfig();
  return new S3Client({
    endpoint: config.S3_ENDPOINT,
    region: config.S3_REGION,
    credentials,
    forcePathStyle: true,
    requestChecksumCalculation: 'WHEN_REQUIRED',
    responseChecksumValidation: 'WHEN_REQUIRED',
    // Explizite Socket-/Connect-Timeouts. Ohne sie kann ein hängender TCP-Socket
    // (z. B. SeaweedFS-Endpoint nicht erreichbar / gedroppte SYNs) einen SDK-Call
    // blockieren, bis das OS-Connect-Timeout (Linux ~21 s) × SDK-Retries
    // zuschlägt — in Summe deutlich >45 s ("ZUGFeRD lädt ewig"). Damit werden
    // Object-Store-Probleme schnell und diagnosable, statt den Request endlos
    // offen zu halten.
    requestHandler: geduldig
      ? new NodeHttpHandler(S3_HINTERGRUND_TIMEOUTS)
      : new S3RequestHandler(S3_TIMEOUTS),
  });
}

/**
 * Gemeinsamer Zugang `s3.send(command)` wie bisher. Der erste Aufruf erzeugt
 * den Client (getS3Client). Fehlt die S3-Konfiguration oder ist sie ungültig,
 * endet der Aufruf mit dem Fehler der ENV-Validierung als abgelehntes Promise,
 * wie jeder andere Sendefehler.
 */
export const s3: Pick<S3Client, 'send'> = {
  send: ((...args: Parameters<S3Client['send']>) => {
    let target: S3Client;
    try {
      target = getS3Client();
    } catch (error) {
      return Promise.reject(error);
    }
    return target.send(...args);
  }) as S3Client['send'],
};

/**
 * Bucket, in den nur das Portal schreibt und aus dem nur der Worker liest: Uploads aus dem
 * Portal bis zur Virenprüfung (./eingang.ts). Der Name steht fest wie die Rechte in
 * infra/scripts/seaweedfs-s3.template.json.
 */
export const EINGANG_BUCKET = 'eingang';

/** Schutzstufe entscheidet, bei Stufe NONE zusätzlich, ob die Unterlage nur die Kanzlei angeht. */
export function getBucketForTier(tier: ProtectionTier, classification?: string | null): string {
  switch (tier) {
    case 'GOBD':
      return storageConfig().S3_BUCKET_GOBD;
    case 'GWG':
      // Eigener Bucket — GwG grundsätzlich 5 J., ggf. längere andere
      // Pflichten und Vernichtung spätestens nach 10 J. (§ 8 Abs. 4 GwG);
      // separater Lifecycle gegenüber GoBD (typabhängig 6/8/10 J.).
      return storageConfig().S3_BUCKET_GWG;
    default:
      return isInternalClassification(classification)
        ? storageConfig().S3_BUCKET_STAFF_PRIVATE
        : storageConfig().S3_BUCKET_GENERAL;
  }
}
