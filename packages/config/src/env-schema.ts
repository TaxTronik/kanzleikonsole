// =============================================================================
// taxtronik — ENV-Schema in Teilen, je Prozess zusammengesetzt (ohne Seiteneffekt)
//
// Review-Befund K-09: Web, Worker und CLI-Skripte validierten dasselbe
// Gesamtschema; der Worker brauchte dadurch Web-Pflichtwerte wie NEXTAUTH_URL.
// Hier stehen die Teile, ihre Produktions-Prüfungen und die Prozessprofile.
// Schemafehler listet die Konsole nach Teilen geordnet. Prüfungen, die nur ein
// Prozess braucht, nennen ihre Profile (Restore-Drill: Worker). Kanzlei (`web`),
// Portal (`portal`) und Worker lehnen in Produktion jeden gesetzten Wert ab, der
// nicht zu ihrem Profil gehört, und jedes Geheimnis des Betriebs: Die Kanzlei
// kennt keine Verbindung mit BYPASSRLS, das Portal kein Geheimnis der Kanzlei.
//
// Dieses Modul liest beim Import keine ENV. Die eager validierte `env` liefert
// ./env.ts für das vom Prozess gewählte Profil (./profile.ts).
// =============================================================================

import type { KeyObject } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { isAbsolute } from 'node:path';
import { AkteurHeaderSchema } from '@taxtronik/tcms-contract/akteur';
import { parsePrivatenSchluessel } from '@taxtronik/tcms-contract/signatur';
import { z } from 'zod';
import devDefaultSecrets from './dev-default-secrets.json';

// Bekannte Dev-/CI-Defaults und Wörterbuch-/Wiederholungsmuster für
// AUTH_SECRET. Die Daten stehen in dev-default-secrets.json, damit
// scripts/ops/betrieb.mts in den Setup- und Startskripten dieselben Werte erkennt.
const DEV_DEFAULT_DENYLIST: ReadonlyArray<{ key: string; value: string }> = Object.entries(
  devDefaultSecrets.values,
).flatMap(([key, values]) => values.map((value) => ({ key, value })));
const WEAK_AUTH_SECRET_PATTERNS = devDefaultSecrets.authSecretPatterns.map(
  ({ source, flags }) => new RegExp(source, flags),
);

const NodeEnv = z.enum(['development', 'test', 'production']);

const PostgresUrl = z
  .string()
  .url()
  .refine((u) => u.startsWith('postgres://') || u.startsWith('postgresql://'), {
    message: 'muss mit postgres:// oder postgresql:// beginnen',
  });

const RedisUrl = z
  .string()
  .url()
  .refine((u) => u.startsWith('redis://') || u.startsWith('rediss://'), {
    message: 'REDIS_URL muss mit redis:// oder rediss:// beginnen',
  });

const Secret32 = z.string().min(32, 'Secret muss mindestens 32 Zeichen lang sein');

/** Leerer ENV-Wert gilt als nicht gesetzt. */
const blankAsUndefined = (v: unknown) => (v === '' ? undefined : v);
const blankOrMissing = (v: unknown) => (v === '' || v === undefined ? undefined : v);

// S-08: Datenschlüssel der Secret-Box, kommagetrennt. Der erste Eintrag
// verschlüsselt neue Werte, alle Einträge und SECRET_BOX_KEY als Wurzel
// entschlüsseln. Leer oder nicht gesetzt = kein Schlüsselbund, die Wurzel
// verschlüsselt.
const SecretBoxKeyring = z.preprocess(
  (value) => {
    if (value === undefined || value === '') return [];
    if (typeof value !== 'string') return value;
    return value.split(',').map((entry) => entry.trim());
  },
  z
    .array(
      z.string().min(32, 'Jeder SECRET_BOX_KEYRING-Eintrag muss mindestens 32 Zeichen lang sein'),
    )
    .max(8, 'SECRET_BOX_KEYRING darf höchstens 8 Schlüssel enthalten')
    .refine((values) => new Set(values).size === values.length, {
      message: 'SECRET_BOX_KEYRING enthält einen Schlüssel mehrfach',
    }),
);

const HardwareAaguidAllowlist = z.preprocess(
  (value) => {
    if (value === undefined || value === '') return [];
    if (typeof value !== 'string') return value;
    return value
      .split(',')
      .map((entry) => entry.trim())
      .filter(Boolean);
  },
  z
    .array(
      z
        .string()
        .uuid()
        .transform((value) => value.toLowerCase()),
    )
    .max(128, 'WEBAUTHN_HARDWARE_AAGUID_ALLOWLIST darf höchstens 128 Einträge enthalten')
    .transform((values) => Array.from(new Set(values))),
);

const TrueFalse = z
  .preprocess(blankOrMissing, z.union([z.literal('true'), z.literal('false')]).optional())
  .transform((s) => s === 'true');

// --- Teile ------------------------------------------------------------------------

const CORE = {
  NODE_ENV: NodeEnv.default('development'),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace']).default('info'),
};

/** Rolle des Next.js-Prozesses: `alle` bedient Kanzlei und Portal, nur außerhalb der Produktion. */
export const PROZESSROLLEN = ['kanzlei', 'portal', 'alle'] as const;
export type Prozessrolle = (typeof PROZESSROLLEN)[number];

const PROZESS = {
  TAXTRONIK_PROZESS: z.preprocess(blankOrMissing, z.enum(PROZESSROLLEN).default('alle')),
};

// Anwendungsrolle, für die RLS gilt. Ohne sie gibt es keinen Ersatz: Der App-Client
// (packages/db/src/client.ts) weicht nie auf die Owner-Verbindung aus.
const DATABASE = {
  DATABASE_APP_URL: PostgresUrl,
};

// Verbindung mit BYPASSRLS (packages/db/src/owner-client.ts): Worker und
// Host-Werkzeuge. Kanzlei und Portal lehnen sie in Produktion ab.
const OWNER_DATABASE = {
  DATABASE_URL: PostgresUrl,
};

// S-01: Verbindung der Drill-Rolle taxtronik_drill (CREATEDB + BYPASSRLS, keine
// Rechte in der Produktiv-DB) für den monatlichen Restore-Drill des Workers
// (apps/worker/src/jobs/backup-drill.ts). Die Owner-Verbindung hat kein
// CREATEDB. Außerhalb von Produktion optional (der Drill nutzt dann
// DATABASE_URL), für den Worker in Produktion Pflicht (Prüfung unten).
const BACKUP_DRILL = {
  DATABASE_DRILL_URL: z.preprocess(blankAsUndefined, PostgresUrl.optional()),
};

const REDIS = {
  REDIS_URL: RedisUrl,
};

// Redis des Portals (ADR 0019): Der Worker holt dort Anstöße ab und meldet, dass er läuft.
// Außerhalb von Produktion dürfen sich alle Prozesse ein Redis teilen.
const PORTAL_REDIS = {
  REDIS_PORTAL_URL: z.preprocess(blankAsUndefined, RedisUrl.optional()),
};

const AUTH = {
  // Auth.js-Signatur und die daraus abgeleiteten Schlüssel (TOTP, Prüflink,
  // iCal, Rate-Limit). Kanzlei und Portal haben je einen eigenen Wert.
  AUTH_SECRET: Secret32,
};

const SECRET_BOX = {
  // Wurzel der Secret-Box (@taxtronik/crypto): v2-Ableitung, v3-Schlüssel ohne
  // Schlüsselbund und Prüfsumme der Audit-Prüf-Checkpoints. Pflicht und
  // unabhängig von AUTH_SECRET: Ein übernommenes AUTH_SECRET öffnet keine
  // gespeicherten Zugangsdaten, und es lässt sich rotieren, ohne sie zu
  // verlieren. Datenschlüssel werden über SECRET_BOX_KEYRING rotiert (S-08),
  // nicht durch Ändern dieses Werts.
  SECRET_BOX_KEY: Secret32,
  SECRET_BOX_KEYRING: SecretBoxKeyring,
};

const PORTAL_LINKS = {
  // Public-URL der Mandanten-Subdomain. Alle an Mandanten versendeten Links
  // (Magic-Link, GwG-Onboarding, Portal-Formular) müssen auf diese Domain
  // zeigen, nicht auf die Staff-Domain in NEXTAUTH_URL — sonst landet der
  // Mandant auf der falschen Subdomain und das Portal-Cookie greift nicht.
  // Leer nur außerhalb der Produktion: dann gilt NEXTAUTH_URL.
  PORTAL_PUBLIC_URL: z.preprocess(blankOrMissing, z.string().url().optional()),
  // Nur Fallback der Link-Basis; Pflicht ist NEXTAUTH_URL im Web-Auth-Teil.
  NEXTAUTH_URL: z.string().url().optional(),
};

const WEB_AUTH = {
  NEXTAUTH_URL: z.string().url(),
  // Auth.js v5 verarbeitet Anfragen nur mit trustHost=true. In Produktion
  // MUSS deshalb der Reverse-Proxy Host/X-Forwarded-Host auf den kanonischen
  // VHost pinnen; `false` würde nicht härten, sondern jede Auth-Anfrage mit
  // UntrustedHost abschalten.
  NEXTAUTH_TRUST_HOST: z
    .preprocess(
      blankOrMissing,
      z
        .literal('true')
        .transform(() => true)
        .optional(),
    )
    .optional(),
  // R-3 / H-2: Wenn `true`, leitet die App die Client-IP aus X-Forwarded-For ab.
  // Sonst (Default) ignoriert getClientIp die Headers in Production
  // komplett — kein Spoofing möglich. Opt-in über die .env.
  TRUST_PROXY_REQUIRED: TrueFalse,
  // S-03: Anzahl vertrauenswürdiger Proxy-Hops vor der App, die jeweils ihre
  // Gegenstelle an X-Forwarded-For anhängen (oder den Header überschreiben).
  // Die Client-IP ist der n-te Eintrag von RECHTS; alles links davon ist vom
  // Client frei setzbar. 1 = ein Proxy (mitgeliefertes nginx/Traefik), 2 = z. B.
  // CDN + eigener Proxy. Nur relevant mit TRUST_PROXY_REQUIRED=true.
  TRUST_PROXY_HOPS: z
    .preprocess(
      blankOrMissing,
      z
        .string()
        .regex(/^[1-9]$/, 'TRUST_PROXY_HOPS muss eine ganze Zahl von 1 bis 9 sein')
        .optional(),
    )
    .transform((s) => (s === undefined ? 1 : Number(s))),
};

const STAFF_AUTH = {
  // DEV_SKIP_TOTP umgeht die TOTP-Pflicht für Staff-Logins (nur mit Passwort
  // einloggen). Greift NUR wenn NODE_ENV !== 'production'. In Produktion wird
  // der Wert zur Sicherheit hart auf false normalisiert, selbst falls jemand
  // ihn versehentlich setzt. Siehe apps/web/src/server/auth/staff.ts.
  DEV_SKIP_TOTP: TrueFalse,
  // Optional: Cookie-Domain statt host-only, z. B. staff.kanzlei.example.de.
  // Nur der eigene Host: Die übergeordnete Domain schickt das Cookie auch an die
  // andere Oberfläche (checkCookieDomain).
  STAFF_COOKIE_DOMAIN: z.string().optional(),
};

const PORTAL_COOKIE = {
  // Wie STAFF_COOKIE_DOMAIN, z. B. portal.kanzlei.example.de.
  PORTAL_COOKIE_DOMAIN: z.string().optional(),
};

const WEBAUTHN = {
  // Explizit freigegebene FIDO-MDS-Modellkennungen für den Hardware-only-
  // Modus. Die globale Config darf leer bleiben, damit Installationen ohne
  // Hardware-Feature starten. Das Feature-Gate lehnt bei leerer Liste sowohl
  // Enrollment als auch jede Assertion fail-closed ab.
  WEBAUTHN_HARDWARE_AAGUID_ALLOWLIST: HardwareAaguidAllowlist,
  // Bei jeder fachlichen Aenderung der Hardware-Vertrauenspolicy (insbesondere
  // der Allowlist) monoton erhoehen. Die Datenbank bindet Commits an Revision
  // und kanonischen Policy-Hash, sodass alte Replicas fail-closed auslaufen.
  WEBAUTHN_HARDWARE_POLICY_REVISION: z.preprocess(
    blankOrMissing,
    z.coerce.number().int().positive().default(1),
  ),
};

const S3 = {
  // Ausschließlich interner Endpoint (App/Worker ↔ SeaweedFS, Docker-Netz):
  // http://seaweedfs:8333. Der Object-Store ist NIE öffentlich erreichbar —
  // Uploads/Downloads werden von der App selbst gestreamt (§ 203 StGB,
  // minimale Angriffsfläche on-prem).
  S3_ENDPOINT: z.string().url(),
  S3_REGION: z.string().default('us-east-1'),
  S3_ACCESS_KEY: z.string().min(1),
  S3_SECRET_KEY: z.string().min(1),
  // Die Namen stehen auch in der Datenbank (Speicherorte) und in den Rechten des
  // Objektspeichers (infra/scripts/seaweedfs-s3.template.json), deshalb fest.
  S3_BUCKET_GOBD: z.literal('gobd').default('gobd'),
  // B-1: Eigener Bucket für GwG-Beweisdokumente (Ausweis-Scans,
  // Transparenzregister etc.). § 8 Abs. 4 GwG verlangt grundsätzlich fünf
  // Jahre; andere gesetzliche Pflichten können länger reichen, spätestens
  // nach zehn Jahren ist zu vernichten. Ein starrer GoBD-COMPLIANCE-Lock
  // (dokumenttypabhängig 6/8/10 Jahre) wäre dafür nicht steuerbar genug.
  S3_BUCKET_GWG: z.literal('gwg').default('gwg'),
  S3_BUCKET_GENERAL: z.literal('general').default('general'),
};

// Buckets, die das Portal weder braucht noch erreichen darf.
const S3_INTERN = {
  S3_BUCKET_STAFF_PRIVATE: z.literal('staff-private').default('staff-private'),
  // Backup-Bucket (server/backup, storage/deploy-readiness).
  S3_BUCKET_BACKUPS: z.string().default('backups'),
};

const CLAMAV = {
  CLAMAV_HOST: z.string().default('localhost'),
  CLAMAV_PORT: z.coerce.number().int().positive().default(3310),
};

// Eigener Prozess für fremde Dateien (packages/lesedienst, docs/adr/0024).
// Er kennt keine Zugänge und ist nur im internen Netz erreichbar, deshalb ohne
// Token und ohne TLS.
const LESEDIENST = {
  LESEDIENST_URL: z
    .string()
    .url()
    .refine((u) => u.startsWith('http://'), 'LESEDIENST_URL muss mit http:// beginnen')
    .default('http://localhost:3400'),
};

const SMTP = {
  SMTP_HOST: z.string().min(1),
  SMTP_PORT: z.coerce.number().int().positive(),
  SMTP_USER: z.string().optional().default(''),
  SMTP_PASSWORD: z.string().optional().default(''),
  SMTP_FROM: z.string().min(1),
  // Empfänger für Betriebs-Alarme (Health-Down/Up-Mails des Worker-Jobs
  // health-alert). Leer = Alerting aus. Bewusst E-Mail statt In-App: wenn die
  // App down ist, sieht niemand In-App-Notifications.
  OPS_ALERT_EMAIL: z.preprocess(blankAsUndefined, z.string().email().optional()),
};

const N8N = {
  N8N_WEBHOOK_BASE_URL: z.preprocess(blankAsUndefined, z.string().url().optional()),
  N8N_HMAC_SECRET: z.preprocess(blankAsUndefined, z.string().optional()),
  // Globale /api/n8n/*-Callbacks sind ein reiner Migrationspfad und deshalb
  // standardmäßig vollständig unsichtbar. Nur die exakten Strings true/false
  // sind zulässig; Werte wie 1, yes oder TRUE dürfen nicht truthy werden.
  N8N_LEGACY_CALLBACKS_ENABLED: TrueFalse,
  // Liefer-Modus für ausgehende Webhooks. Default leitet sich aus NODE_ENV ab
  // (siehe `n8nDeliveryMode`): dev → 'test' (nur n8n-Test-Hooks, trifft NIE die
  // Produktiv-Workflows — sicheres Debugging), prod → 'production'. 'log' = nicht
  // senden, nur die signierte Anfrage ins Log (Offline-Dev ohne laufendes n8n).
  N8N_DELIVERY_MODE: z.preprocess(blankOrMissing, z.enum(['production', 'test', 'log']).optional()),
};

const RISK_LAYER = {
  // Netzinterne, mandantendatenführende Analyse-Engine (TCMS, §4). Beide Werte
  // optional: ist die Engine nicht deployt, bleibt das Risk-Modul schlicht
  // inaktiv (riskLayerConfig === null → der Client wirft
  // RiskLayerNotConfiguredError). RISK_LAYER_URL zeigt auf den internen
  // Compose-Host (z. B. http://risk-layer:8000) oder eine Operator-verwaltete
  // interne IP/Loopback-URL. Der Risk-Layer-Client behandelt diesen ENV-Wert als
  // trusted Backend-Ziel; INTERNAL_FETCH_HOSTS ist dafür nicht nötig (bleibt
  // aber für n8n/RSS/TSA-safeFetch-Pfade relevant).
  RISK_LAYER_URL: z.preprocess(blankAsUndefined, z.string().url().optional()),
  RISK_LAYER_TOKEN: z.preprocess(blankAsUndefined, Secret32.optional()),
  // Getrennte Berechtigung für Refresh/Schedule; ohne sie bleibt Status lesbar.
  RISK_LAYER_OPERATOR_TOKEN: z.preprocess(blankAsUndefined, Secret32.optional()),
  // Reines Laufzeitmetadatum für den sichtbaren CPU-Bottleneck-Hinweis.
  RISK_LAYER_LLM_BACKEND: z.preprocess(blankAsUndefined, z.enum(['auto', 'cpu', 'gpu']).optional()),
};

// --- Angebundene Dienste: TCMS (TCMS Stufe 2) und fibu (F5) ------------------------
//
// Interne headless Dienste (ADR 0001 im TCMS-Repo, ADR 0016). Anders als beim
// Risk-Layer gibt es keinen stillen Halbzustand: TCMS_DEPLOYMENT bzw.
// FIBU_DEPLOYMENT entscheidet (Standard `disabled`), bei `managed`/`external`
// sind alle Werte Pflicht (checkTcms, checkFibu). Formatregeln gelten, sobald
// ein Wert gesetzt ist. Meldungen nennen Variable und Grund, nie den Wert.

/** Compose-Dienst des verwalteten TCMS (infra/compose, Ops-Aufgabe). */
export const TCMS_COMPOSE_DIENST = 'tcms-api';
export const TCMS_COMPOSE_PORT = 3200;
export const TCMS_DEPLOYMENTS = ['managed', 'external', 'disabled'] as const;
export type TcmsDeployment = (typeof TCMS_DEPLOYMENTS)[number];

// Dieselben Token-Regeln wie der Dienst (tcms apps/api/src/konfiguration.ts):
// Länge, b64token-Zeichensatz (RFC 6750), Platzhalter, Zeichenvielfalt. fibu
// übernimmt das Muster des Tax-CMS; seine Konfiguration (F3b) liegt noch nicht
// auf main, die Regeln gelten deshalb bis zum Abgleich für beide Dienste.
const DIENST_TOKEN_ZEICHEN = /^[A-Za-z0-9\-._~+/]+=*$/;
const DIENST_TOKEN_PLATZHALTER =
  /ersetzen|replace|change.?me|platzhalter|placeholder|beispiel|example|dummy|secret|geheim|passwor|xxxx/i;
const DIENST_TOKEN_MIN = 32;
const DIENST_TOKEN_MAX = 512;
const DIENST_TOKEN_MIN_VERSCHIEDEN = 8;

/** Erster Verstoß gegen die Token-Regeln oder `null`. */
function dienstTokenProblem(token: string): string | null {
  if (token.length < DIENST_TOKEN_MIN) return `kürzer als ${DIENST_TOKEN_MIN} Zeichen`;
  if (token.length > DIENST_TOKEN_MAX) return `länger als ${DIENST_TOKEN_MAX} Zeichen`;
  if (!DIENST_TOKEN_ZEICHEN.test(token)) {
    return 'enthält Zeichen außerhalb von A-Z a-z 0-9 - . _ ~ + / (= nur am Ende)';
  }
  if (DIENST_TOKEN_PLATZHALTER.test(token)) return 'ist ein Platzhalter';
  if (new Set(token).size < DIENST_TOKEN_MIN_VERSCHIEDEN) {
    return 'hat zu wenige verschiedene Zeichen';
  }
  return null;
}

/** Erster Verstoß gegen die URL-Regeln oder `null` (Produktionsregeln: checkTcms/checkFibu). */
function dienstUrlProblem(wert: string): string | null {
  let url: URL;
  try {
    url = new URL(wert);
  } catch {
    return 'ist keine URL';
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    return 'muss http:// oder https:// verwenden';
  }
  if (url.username !== '' || url.password !== '') return 'darf keine Zugangsdaten enthalten';
  if (wert.includes('?') || wert.includes('#'))
    return 'darf keine Query und kein Fragment enthalten';
  // Der Client signiert `/v1/…` exakt wie gesendet; ein Pfadpräfix (Proxy)
  // würde Signatur und empfangenen Pfad auseinanderlaufen lassen.
  if (url.pathname !== '/' || wert !== wert.trim())
    return 'darf nur Schema, Host und Port enthalten';
  return null;
}

/**
 * Erster Verstoß gegen die Schlüsselregeln (privater Ed25519-Schlüssel,
 * PKCS#8-DER, base64) oder `null`. Die Meldungen von parsePrivatenSchluessel
 * enthalten kein Schlüsselmaterial. Die Vertragsbasis von fibu ist eine
 * byte-genaue Kopie derselben Funktion des Tax-CMS-Vertrags
 * (packages/fibu-contract/src/basis/akteur-jws.ts), deshalb gilt sie für beide.
 */
function schluesselProblem(wert: string): string | null {
  try {
    parsePrivatenSchluessel(wert);
    return null;
  } catch (error) {
    const grund = error instanceof Error ? error.message : 'ungültig';
    return grund.replace(/^Privater Schlüssel: /, '');
  }
}

/** Optionaler Wert mit Prüfregel; leer gilt als nicht gesetzt. */
function geprueft(problem: (wert: string) => string | null) {
  return z.preprocess(
    blankAsUndefined,
    z
      .string()
      .superRefine((wert, ctx) => {
        const grund = problem(wert);
        if (grund) ctx.addIssue({ code: 'custom', message: grund });
      })
      .optional(),
  );
}

/** Schlüsselkennung im Format der Schlüsselliste des Dienstes (beide Verträge gleich). */
function kidFeld() {
  return z.preprocess(
    blankAsUndefined,
    z
      .string()
      .refine((wert) => AkteurHeaderSchema.shape.kid.safeParse(wert).success, {
        message: 'muss aus 1–64 Zeichen A-Z a-z 0-9 . _ - bestehen',
      })
      .optional(),
  );
}

const TCMS = {
  TCMS_DEPLOYMENT: z.preprocess(blankOrMissing, z.enum(TCMS_DEPLOYMENTS).default('disabled')),
  TCMS_URL: geprueft(dienstUrlProblem),
  TCMS_SERVICE_TOKEN: geprueft(dienstTokenProblem),
  // PKCS#8-DER, base64, wie `akteur-schluessel.mjs` des TCMS ihn ausgibt.
  TCMS_ACTOR_PRIVATE_KEY: geprueft(schluesselProblem),
  TCMS_ACTOR_KEY_ID: kidFeld(),
};

const TCMS_PFLICHT = [
  'TCMS_URL',
  'TCMS_SERVICE_TOKEN',
  'TCMS_ACTOR_PRIVATE_KEY',
  'TCMS_ACTOR_KEY_ID',
] as const;

// --- fibu (Finanzbuchführung, F5, ADR 0016) ----------------------------------------
//
// Wie das TCMS: FIBU_DEPLOYMENT entscheidet, bei managed/external sind URL,
// Dienst-Token, privater Akteursschlüssel und kid Pflicht. Dienst-Token und
// Schlüssel kommen als Wert (FIBU_SERVICE_TOKEN, FIBU_ACTOR_PRIVATE_KEY) oder,
// im verwalteten Betrieb, als Datei (`…_FILE`, Compose-Secret unter
// /run/secrets, docker-compose.fibu-anbindung.yml): nie beides. Den Inhalt einer
// Datei prüft checkFibu mit denselben Regeln; Meldungen nennen weder Inhalt
// noch Pfad.

/** Compose-Dienst des verwalteten fibu (infra/compose/docker-compose.fibu.yml). */
export const FIBU_COMPOSE_DIENST = 'fibu-api';
export const FIBU_COMPOSE_PORT = 3300;
export const FIBU_DEPLOYMENTS = ['managed', 'external', 'disabled'] as const;
export type FibuDeployment = (typeof FIBU_DEPLOYMENTS)[number];

const FIBU = {
  FIBU_DEPLOYMENT: z.preprocess(blankOrMissing, z.enum(FIBU_DEPLOYMENTS).default('disabled')),
  FIBU_URL: geprueft(dienstUrlProblem),
  FIBU_SERVICE_TOKEN: geprueft(dienstTokenProblem),
  FIBU_SERVICE_TOKEN_FILE: geprueft(dateiPfadProblem),
  // PKCS#8-DER, base64 (Ed25519), Gegenstück zu einem Eintrag in
  // FIBU_ACTOR_PUBLIC_KEYS des Dienstes.
  FIBU_ACTOR_PRIVATE_KEY: geprueft(schluesselProblem),
  FIBU_ACTOR_PRIVATE_KEY_FILE: geprueft(dateiPfadProblem),
  FIBU_ACTOR_KEY_ID: kidFeld(),
};

/** Geheimnisse, die als Wert oder als Datei (`…_FILE`) kommen dürfen. */
const FIBU_GEHEIMNISSE = {
  FIBU_SERVICE_TOKEN: dienstTokenProblem,
  FIBU_ACTOR_PRIVATE_KEY: schluesselProblem,
} as const;
type FibuGeheimnis = keyof typeof FIBU_GEHEIMNISSE;

/** Pfad einer Geheimnisdatei: absolut, einzeilig (Inhalt prüft checkFibu). */
function dateiPfadProblem(wert: string): string | null {
  if (!isAbsolute(wert) || /[\0\r\n]/.test(wert)) return 'muss ein absoluter Dateipfad sein';
  return null;
}

/**
 * Wert eines Geheimnisses: direkt oder aus der Datei, geprüft wie der Wert.
 * Wirft mit Variable und Grund, nie mit Inhalt oder Pfad. `undefined`, wenn
 * keines von beiden gesetzt ist.
 */
function fibuGeheimnis(
  data: Readonly<Record<string, unknown>>,
  name: FibuGeheimnis,
): string | undefined {
  const wert = data[name] as string | undefined;
  const datei = data[`${name}_FILE`] as string | undefined;
  if (wert && datei) {
    throw new Error(`[config] ${name} und ${name}_FILE sind beide gesetzt; nur eines angeben.`);
  }
  if (!datei) return wert;
  let inhalt: string;
  try {
    inhalt = readFileSync(datei, 'utf8').trim();
  } catch {
    throw new Error(`[config] ${name}_FILE ist nicht lesbar.`);
  }
  const problem = inhalt === '' ? 'ist leer' : FIBU_GEHEIMNISSE[name](inhalt);
  if (problem) throw new Error(`[config] ${name}_FILE: Inhalt ${problem}.`);
  return inhalt;
}

const ELSTER = {
  // Netzinterner HTTP-Dienst, der die native ERiC-Bibliothek kapselt (eigener
  // Debian-Container; Repo taxtronik-eric-bridge). Beide Werte optional:
  // ohne Deployment bleibt das ELSTER-Modul inaktiv (getElsterConfig() → null,
  // der Client wirft ElsterNotConfiguredError). Die Hersteller-ID ist KEIN
  // App-ENV — sie ist ausschließlich Konfiguration der Bridge selbst.
  ELSTER_BRIDGE_URL: z.preprocess(blankAsUndefined, z.string().url().optional()),
  ELSTER_BRIDGE_TOKEN: z.preprocess(blankAsUndefined, z.string().min(16).optional()),
  // ELSTER-PRIVACY-NOTICE-001: Datenschutzhinweis der Finanzverwaltung, den jede
  // Person vor der ersten ELSTER-Nutzung zur Kenntnis nimmt
  // (docs/development/eric-integration.md, Abschnitt 2). Pfad einer UTF-8-
  // Textdatei mit dem Wortlaut aus der ELSTER-Lizenzvereinbarung; der Text
  // gehört nicht ins Repository. Ohne Datei bleiben die ELSTER-Funktionen
  // gesperrt, auch bei konfigurierter Bridge.
  ELSTER_PRIVACY_NOTICE_FILE: z.preprocess(blankAsUndefined, z.string().min(1).optional()),
};

const TSA = {
  // Deploy-Default: GlobalSign. Leer ist nur fuer Dev/Test als lokaler
  // Self-Timestamp gedacht; Settings blockieren Self-Timestamp in Production.
  TIMESTAMP_AUTHORITY_URL: z.preprocess(blankAsUndefined, z.string().url().optional()),
};

// AUDIT-ARCHIVE-001: Segmentierung des Worker-Jobs audit-rotate. Leer = Vorgabe.
// Das Mindestalter liegt bei einem Tag, damit kein Segment abschließt, während
// Einträge mit kleinerer id noch in offenen Transaktionen stehen. HARD wird
// angenommen, aber wie SOFT behandelt (RF-13, apps/worker/src/jobs/audit-rotate.ts).
const AUDIT_ARCHIVE = {
  AUDIT_ARCHIVE_BATCH: z.preprocess(
    blankOrMissing,
    z.coerce.number().int().min(1).max(50_000).default(5000),
  ),
  AUDIT_ARCHIVE_MIN_AGE_DAYS: z.preprocess(
    blankOrMissing,
    z.coerce.number().int().min(1).max(3650).default(90),
  ),
  AUDIT_ARCHIVE_MODE: z.preprocess(blankOrMissing, z.enum(['SOFT', 'HARD']).default('SOFT')),
};

const LICENSE = {
  LICENSE_KEY: z.string().optional(),
  LICENSE_PUBLIC_KEY: z.string().optional(),
};

const UPDATE = {
  // Ohne diese Werte meldet die App „Update-Check nicht konfiguriert".
  UPDATE_MANIFEST_URL: z.preprocess(blankAsUndefined, z.string().url().optional()),
  UPDATE_PUBLIC_KEY: z.string().optional(),
};

export const ENV_PARTS = {
  core: CORE,
  prozess: PROZESS,
  database: DATABASE,
  ownerDatabase: OWNER_DATABASE,
  backupDrill: BACKUP_DRILL,
  portalRedis: PORTAL_REDIS,
  redis: REDIS,
  auth: AUTH,
  secretBox: SECRET_BOX,
  portalLinks: PORTAL_LINKS,
  webAuth: WEB_AUTH,
  staffAuth: STAFF_AUTH,
  portalCookie: PORTAL_COOKIE,
  webauthn: WEBAUTHN,
  s3: S3,
  s3Intern: S3_INTERN,
  clamav: CLAMAV,
  lesedienst: LESEDIENST,
  smtp: SMTP,
  n8n: N8N,
  riskLayer: RISK_LAYER,
  tcms: TCMS,
  fibu: FIBU,
  elster: ELSTER,
  tsa: TSA,
  auditArchive: AUDIT_ARCHIVE,
  license: LICENSE,
  update: UPDATE,
} as const;

export type EnvPartName = keyof typeof ENV_PARTS;

// --- Prozessprofile ----------------------------------------------------------------

/**
 * Welche Teile ein Prozess validiert. Reihenfolge = Zusammensetzung (spätere
 * Teile überschreiben gleichnamige Felder: im Web ist NEXTAUTH_URL Pflicht).
 */
export const ENV_PROFILES = {
  /** Next.js-App als Kanzlei, außerhalb der Produktion auch für beide Oberflächen. */
  web: [
    'core',
    'prozess',
    'database',
    'redis',
    'auth',
    'secretBox',
    'portalLinks',
    'webAuth',
    'staffAuth',
    'portalCookie',
    'webauthn',
    's3',
    's3Intern',
    'clamav',
    'lesedienst',
    'smtp',
    'n8n',
    'riskLayer',
    'tcms',
    'fibu',
    'elster',
    'tsa',
    'auditArchive',
    'license',
    'update',
  ],
  /**
   * Next.js-App als Mandantenportal: eigenes AUTH_SECRET, eigene Zugänge zu
   * Datenbank, Redis, S3, fibu und Tax-CMS, NEXTAUTH_URL ist die Adresse des
   * Portals. Secret-Box, SMTP, n8n, Risk-Layer, ELSTER, Zeitstempeldienst,
   * Lizenz, ClamAV und die Verbindungen mit BYPASSRLS bleiben bei Kanzlei und Worker.
   */
  portal: [
    'core',
    'prozess',
    'database',
    'redis',
    'auth',
    'portalLinks',
    'webAuth',
    'portalCookie',
    's3',
    'lesedienst',
    'tcms',
    'fibu',
  ],
  /**
   * BullMQ-Worker: ohne Web-Auth (NEXTAUTH_TRUST_HOST, TRUST_PROXY_*,
   * Cookie-Domains, DEV_SKIP_TOTP), ELSTER und Lizenz. Für Mandanten-Links in
   * Mails braucht er PORTAL_PUBLIC_URL oder ersatzweise NEXTAUTH_URL.
   */
  worker: [
    'core',
    'database',
    'ownerDatabase',
    'backupDrill',
    'redis',
    'portalRedis',
    'auth',
    'secretBox',
    'portalLinks',
    'webauthn',
    's3',
    's3Intern',
    'clamav',
    'lesedienst',
    'smtp',
    'n8n',
    'riskLayer',
    'tcms',
    'fibu',
    'tsa',
    'auditArchive',
    'update',
  ],
  /** `pnpm secret-box:rewrap` (packages/db): Secret-Box-Schlüssel. */
  'cli-secret-box': ['core', 'secretBox'],
  /** `pnpm verify:deploy` (packages/storage): Object-Store und Virenscanner. */
  'cli-storage': ['core', 's3', 's3Intern', 'clamav'],
  /**
   * Werkzeuge aus apps/web außerhalb des Webdienstes (Sicherung, Wiederherstellung,
   * Demodaten, Nachtrag der Einladungen): Owner-Verbindung, Object-Store, Zeitstempel.
   */
  'cli-betrieb': ['core', 'database', 'ownerDatabase', 's3', 's3Intern', 'tsa'],
} as const satisfies Record<string, readonly EnvPartName[]>;

export type EnvProfileName = keyof typeof ENV_PROFILES;

/**
 * Schemas der Profile, aus denselben Teilen in derselben Reihenfolge wie
 * ENV_PROFILES (ein Test hält beide deckungsgleich). Ausgeschrieben, damit die
 * Typen der Profile exakt bleiben.
 */
const PROFILE_SCHEMAS = {
  web: z.object({
    ...CORE,
    ...PROZESS,
    ...DATABASE,
    ...REDIS,
    ...AUTH,
    ...SECRET_BOX,
    ...PORTAL_LINKS,
    ...WEB_AUTH,
    ...STAFF_AUTH,
    ...PORTAL_COOKIE,
    ...WEBAUTHN,
    ...S3,
    ...S3_INTERN,
    ...CLAMAV,
    ...LESEDIENST,
    ...SMTP,
    ...N8N,
    ...RISK_LAYER,
    ...TCMS,
    ...FIBU,
    ...ELSTER,
    ...TSA,
    ...AUDIT_ARCHIVE,
    ...LICENSE,
    ...UPDATE,
  }),
  portal: z.object({
    ...CORE,
    ...PROZESS,
    ...DATABASE,
    ...REDIS,
    ...AUTH,
    ...PORTAL_LINKS,
    ...WEB_AUTH,
    ...PORTAL_COOKIE,
    ...S3,
    ...LESEDIENST,
    ...TCMS,
    ...FIBU,
  }),
  worker: z.object({
    ...CORE,
    ...DATABASE,
    ...OWNER_DATABASE,
    ...BACKUP_DRILL,
    ...REDIS,
    ...PORTAL_REDIS,
    ...AUTH,
    ...SECRET_BOX,
    ...PORTAL_LINKS,
    ...WEBAUTHN,
    ...S3,
    ...S3_INTERN,
    ...CLAMAV,
    ...LESEDIENST,
    ...SMTP,
    ...N8N,
    ...RISK_LAYER,
    ...TCMS,
    ...FIBU,
    ...TSA,
    ...AUDIT_ARCHIVE,
    ...UPDATE,
  }),
  'cli-secret-box': z.object({ ...CORE, ...SECRET_BOX }),
  'cli-storage': z.object({ ...CORE, ...S3, ...S3_INTERN, ...CLAMAV }),
  'cli-betrieb': z.object({
    ...CORE,
    ...DATABASE,
    ...OWNER_DATABASE,
    ...S3,
    ...S3_INTERN,
    ...TSA,
  }),
} satisfies Record<EnvProfileName, z.ZodObject>;

/** Validierte ENV der Next.js-App (Profil „web“). */
export type Env = z.infer<typeof PROFILE_SCHEMAS.web>;
/** Validierte ENV eines Profils. */
export type ProfileEnv<N extends EnvProfileName> = z.infer<(typeof PROFILE_SCHEMAS)[N]>;
export type WorkerEnv = ProfileEnv<'worker'>;

/** Schema eines Profils (für Tests und Dokumentation). */
export function envProfileSchema<N extends EnvProfileName>(
  profile: N,
): (typeof PROFILE_SCHEMAS)[N] {
  return PROFILE_SCHEMAS[profile];
}

/** Feldnamen eines Profils, z. B. für den Zugriffsschutz in ./env.ts. */
export function envProfileKeys(profile: EnvProfileName): ReadonlySet<string> {
  return new Set(Object.keys(PROFILE_SCHEMAS[profile].shape));
}

const ALLE_FELDER: readonly string[] = [
  ...new Set(Object.values(ENV_PARTS).flatMap((teil) => Object.keys(teil))),
];

/** Felder, die nur andere Profile kennen. */
export function fremdeEnvFelder(profile: EnvProfileName): readonly string[] {
  const eigene = envProfileKeys(profile);
  return ALLE_FELDER.filter((feld) => !eigene.has(feld));
}

export function envProfileHasPart(profile: EnvProfileName, part: EnvPartName): boolean {
  return (ENV_PROFILES[profile] as readonly EnvPartName[]).includes(part);
}

// --- Prüfungen ---------------------------------------------------------------------

type Data = Record<string, unknown> & { NODE_ENV: 'development' | 'test' | 'production' };
interface Check {
  /** Teil, ohne den die Prüfung entfällt; `null` = jeder Prozess. */
  part: EnvPartName | null;
  /** Nur in diesen Profilen (ohne Angabe: in jedem Profil mit dem Teil). */
  profiles?: readonly EnvProfileName[];
  /** Auch außerhalb von Produktion. */
  always?: boolean;
  /** Entfällt in `next build` (IM_BUILD). */
  nurImProzess?: boolean;
  /** Wirft bei einem Fehler. */
  run(data: Data, source: NodeJS.ProcessEnv): void;
}

const str = (data: Data, key: string) => data[key] as string | undefined;

/** Operator-Secret nur mit vollständiger Basiskonfiguration (auch im Lazy-Getter). */
function checkRiskLayerOperator(data: Partial<Data>): void {
  const operator = data.RISK_LAYER_OPERATOR_TOKEN as string | undefined;
  if (operator && (!data.RISK_LAYER_URL || !data.RISK_LAYER_TOKEN)) {
    throw new Error(
      '[config] RISK_LAYER_OPERATOR_TOKEN gesetzt, aber die Risk-Layer-Basiskonfiguration aus RISK_LAYER_URL und RISK_LAYER_TOKEN fehlt.',
    );
  }
  if (operator && operator === data.RISK_LAYER_TOKEN) {
    throw new Error(
      '[config] RISK_LAYER_OPERATOR_TOKEN muss sich von RISK_LAYER_TOKEN unterscheiden.',
    );
  }
}

/**
 * TCMS: bei `managed`/`external` alle Werte Pflicht; in Produktion nur HTTPS,
 * außer `managed` zum Compose-Dienst (internes Netz). Gilt auch im Lazy-Getter.
 */
function checkTcms(data: Partial<Data>): void {
  const deployment = (data.TCMS_DEPLOYMENT as TcmsDeployment | undefined) ?? 'disabled';
  if (deployment === 'disabled') return;
  const fehlend = TCMS_PFLICHT.filter((key) => !data[key]);
  if (fehlend.length > 0) {
    throw new Error(
      `[config] TCMS_DEPLOYMENT managed/external verlangt ${fehlend.join(', ')} (nicht gesetzt).`,
    );
  }
  const url = new URL(data.TCMS_URL as string);
  if (data.NODE_ENV !== 'production' || url.protocol === 'https:') return;
  if (deployment === 'external') {
    throw new Error(
      '[config] TCMS_URL muss bei TCMS_DEPLOYMENT=external in Produktion https:// verwenden.',
    );
  }
  if (url.hostname !== TCMS_COMPOSE_DIENST || url.port !== String(TCMS_COMPOSE_PORT)) {
    throw new Error(
      `[config] TCMS_URL: http:// ist in Produktion nur zum verwalteten Compose-Dienst ${TCMS_COMPOSE_DIENST}:${TCMS_COMPOSE_PORT} erlaubt, sonst https://.`,
    );
  }
}

/**
 * fibu (F5): bei `managed`/`external` URL, Dienst-Token, Schlüssel und kid
 * Pflicht (Token und Schlüssel als Wert oder Datei); in Produktion nur HTTPS,
 * außer `managed` zum Compose-Dienst (internes Netz). Gilt auch im Lazy-Getter.
 */
function checkFibu(data: Partial<Data>): void {
  const deployment = (data.FIBU_DEPLOYMENT as FibuDeployment | undefined) ?? 'disabled';
  if (deployment === 'disabled') return;
  const fehlend = [
    ...(data.FIBU_URL ? [] : ['FIBU_URL']),
    ...(Object.keys(FIBU_GEHEIMNISSE) as FibuGeheimnis[])
      .filter((name) => !data[name] && !data[`${name}_FILE`])
      .map((name) => `${name} (oder ${name}_FILE)`),
    ...(data.FIBU_ACTOR_KEY_ID ? [] : ['FIBU_ACTOR_KEY_ID']),
  ];
  if (fehlend.length > 0) {
    throw new Error(
      `[config] FIBU_DEPLOYMENT managed/external verlangt ${fehlend.join(', ')} (nicht gesetzt).`,
    );
  }
  for (const name of Object.keys(FIBU_GEHEIMNISSE) as FibuGeheimnis[]) fibuGeheimnis(data, name);
  const url = new URL(data.FIBU_URL as string);
  if (data.NODE_ENV !== 'production' || url.protocol === 'https:') return;
  if (deployment === 'external') {
    throw new Error(
      '[config] FIBU_URL muss bei FIBU_DEPLOYMENT=external in Produktion https:// verwenden.',
    );
  }
  if (url.hostname !== FIBU_COMPOSE_DIENST || url.port !== String(FIBU_COMPOSE_PORT)) {
    throw new Error(
      `[config] FIBU_URL: http:// ist in Produktion nur zum verwalteten Compose-Dienst ${FIBU_COMPOSE_DIENST}:${FIBU_COMPOSE_PORT} erlaubt, sonst https://.`,
    );
  }
}

/**
 * Geheimnisse des Betriebs aus der `.env`, die kein Prozess unter diesem Namen liest:
 * Compose und die Betriebsskripte bilden daraus Verbindungen oder reichen sie an andere
 * Dienste; das Portal erhält sein PORTAL_AUTH_SECRET als AUTH_SECRET.
 */
const BETRIEBSGEHEIMNISSE = [
  'POSTGRES_PASSWORD',
  'TAXTRONIK_OWNER_PASSWORD',
  'TAXTRONIK_DRILL_PASSWORD',
  'TAXTRONIK_APP_PASSWORD',
  'TAXTRONIK_PORTAL_PASSWORD',
  'PORTAL_AUTH_SECRET',
  'REDIS_PASSWORD',
  'REDIS_PASSWORD_WEB',
  'REDIS_PASSWORD_PORTAL',
  'REDIS_PASSWORD_WORKER',
  'REDIS_PASSWORD_PORTAL_WORKER',
  'S3_SECRET_KEY_WEB',
  'S3_SECRET_KEY_PORTAL',
  'S3_SECRET_KEY_WORKER',
  'S3_SECRET_KEY_INIT',
  'BACKUP_MANIFEST_PRIVATE_KEY_FILE',
  'BACKUP_OFFSITE_ACCESS_KEY',
  'BACKUP_OFFSITE_SECRET_KEY',
  'TCMS_DB_SUPERUSER_PASSWORD',
  'TCMS_DB_OWNER_PASSWORD',
  'TCMS_DB_APP_PASSWORD',
  'TCMS_SERVICE_TOKENS',
  // Der Portalprozess bekommt diese vier ohne PORTAL_ im Namen.
  'TCMS_PORTAL_SERVICE_TOKEN',
  'TCMS_PORTAL_ACTOR_PRIVATE_KEY',
  'TCMS_PORTAL_ACTOR_KEY_ID',
  'FIBU_PORTAL_ACTOR_KEY_ID',
  'TCMS_CODE_SCHLUESSEL',
  'N8N_ENCRYPTION_KEY',
  'N8N_RUNNERS_AUTH_TOKEN',
  'N8N_DB_PASSWORD',
];

/**
 * `next build` lädt die Seiten beider Oberflächen mit Platzhalterwerten und ist selbst
 * keiner der beiden Prozesse. Next setzt NEXT_PHASE nur dort; apps/web/start.ts entfernt
 * die Variable vor der Prüfung, damit sie im laufenden Server nichts abschaltet.
 */
const IM_BUILD = 'phase-production-build';

const PROZESSPROFILE = ['web', 'portal', 'worker'] as const;
type Prozessprofil = (typeof PROZESSPROFILE)[number];

/** Was der Prozess nicht braucht, darf in seiner Umgebung nicht einmal gesetzt sein. */
function ablehnen(profile: Prozessprofil, grund: string, weitere: readonly string[] = []): Check {
  const felder = [...fremdeEnvFelder(profile), ...BETRIEBSGEHEIMNISSE, ...weitere];
  return {
    part: null,
    profiles: [profile],
    nurImProzess: true,
    run(_data, source) {
      const gesetzt = felder.filter((feld) => source[feld]);
      if (gesetzt.length > 0) {
        throw new Error(`[config] ${gesetzt.join(', ')} darf hier nicht gesetzt sein: ${grund}`);
      }
    },
  };
}

const DATENBANKROLLEN = [
  'taxtronik',
  'taxtronik_owner',
  'taxtronik_drill',
  'taxtronik_app',
  'taxtronik_portal',
];

/**
 * Die Verbindung nennt keine der anderen Rollen. Wer der Prozess in der Datenbank wirklich
 * ist, fragt er beim Start (packages/db/src/datenbankrolle.ts).
 */
function eigeneDatenbankrolle(profile: Prozessprofil, feld: string, eigene: string): Check {
  return {
    part: null,
    profiles: [profile],
    nurImProzess: true,
    run(data) {
      const url = str(data, feld);
      const rolle = url === undefined ? eigene : decodeURIComponent(new URL(url).username);
      if (rolle !== eigene && DATENBANKROLLEN.includes(rolle)) {
        throw new Error(
          `[config] ${feld} nennt die Datenbankrolle ${rolle}; dieser Prozess arbeitet dort als ${eigene}.`,
        );
      }
    },
  };
}

/**
 * Redis-Benutzer und S3-Schlüssel tragen am Ende den Namen ihres Prozesses
 * (infra/compose/docker-compose.app.yml). Der Zugang eines anderen startet den Prozess nicht.
 */
function eigeneZugaenge(profile: Prozessprofil): Check {
  return {
    part: null,
    profiles: [profile],
    nurImProzess: true,
    run(data) {
      const redis = str(data, 'REDIS_URL');
      const namen = {
        REDIS_URL: redis && new URL(redis).username,
        S3_ACCESS_KEY: str(data, 'S3_ACCESS_KEY')?.split('-').at(-1),
      };
      for (const [feld, name] of Object.entries(namen)) {
        if (name !== profile && PROZESSPROFILE.some((anderes) => anderes === name)) {
          throw new Error(`[config] ${feld} nennt den Zugang ${name}, nicht den von ${profile}.`);
        }
      }
    },
  };
}

/** Die Prozessrolle passt zum Profil; `alle` gibt es in Produktion nicht. */
function prozessrolle(profile: 'web' | 'portal', rolle: Prozessrolle): Check {
  return {
    part: 'prozess',
    profiles: [profile],
    nurImProzess: true,
    run(data) {
      if (str(data, 'TAXTRONIK_PROZESS') !== rolle) {
        throw new Error(
          `[config] TAXTRONIK_PROZESS muss in Produktion „${rolle}“ sein: Kanzlei und Portal laufen als getrennte Prozesse.`,
        );
      }
    },
  };
}

/**
 * Prüfungen in fester Reihenfolge; ein Profil führt die Prüfungen seiner Teile
 * in genau dieser Reihenfolge aus.
 */
const CHECKS: readonly Check[] = [
  prozessrolle('web', 'kanzlei'),
  prozessrolle('portal', 'portal'),
  ablehnen(
    'web',
    'Der Kanzleiprozess verbindet nur als Anwendungsrolle über DATABASE_APP_URL (RLS) und kennt nur die eigenen Zugänge.',
  ),
  ablehnen('portal', 'Der Portalprozess kennt keine Zugänge und Geheimnisse der Kanzlei.'),
  // Den Betrieb der Einbettungen steuert nur die Kanzlei.
  ablehnen('worker', 'Der Worker kennt nur die eigenen Zugänge.', ['RISK_LAYER_OPERATOR_TOKEN']),
  eigeneDatenbankrolle('web', 'DATABASE_APP_URL', 'taxtronik_app'),
  eigeneDatenbankrolle('portal', 'DATABASE_APP_URL', 'taxtronik_portal'),
  eigeneDatenbankrolle('worker', 'DATABASE_APP_URL', 'taxtronik_app'),
  eigeneDatenbankrolle('worker', 'DATABASE_URL', 'taxtronik_owner'),
  eigeneDatenbankrolle('worker', 'DATABASE_DRILL_URL', 'taxtronik_drill'),
  ...PROZESSPROFILE.map(eigeneZugaenge),
  { part: 'riskLayer', always: true, run: checkRiskLayerOperator },
  {
    // Nur ohne NEXTAUTH_URL-Pflicht (Worker) relevant: Mandanten-Links in Mails
    // brauchen eine Basis.
    part: 'portalLinks',
    always: true,
    run(data) {
      if (!str(data, 'PORTAL_PUBLIC_URL') && !str(data, 'NEXTAUTH_URL')) {
        throw new Error(
          '[config] PORTAL_PUBLIC_URL oder NEXTAUTH_URL muss gesetzt sein: Basis der Mandanten-Links in versendeten Mails.',
        );
      }
    },
  },
  {
    // S-01: Nur der Worker führt den Restore-Drill aus; die App erhält die
    // Drill-Verbindung bewusst nicht.
    part: 'backupDrill',
    profiles: ['worker'],
    run(data) {
      if (!str(data, 'DATABASE_DRILL_URL')) {
        throw new Error(
          '[config] DATABASE_DRILL_URL ist für den Worker in Produktion Pflicht: Der monatliche Restore-Drill legt seine Wegwerf-DB mit der Drill-Rolle taxtronik_drill an (die Owner-Verbindung hat kein CREATEDB).',
        );
      }
    },
  },
  {
    part: 'portalRedis',
    run(data) {
      const portal = str(data, 'REDIS_PORTAL_URL');
      if (!portal || new URL(portal).host === new URL(str(data, 'REDIS_URL')!).host) {
        throw new Error(
          '[config] REDIS_PORTAL_URL muss für den Worker in Produktion auf ein eigenes Redis des Portals zeigen (ADR 0019).',
        );
      }
    },
  },
  {
    part: 'n8n',
    run(data) {
      const globalN8nHmacRequired = Boolean(
        data.N8N_LEGACY_CALLBACKS_ENABLED || str(data, 'N8N_WEBHOOK_BASE_URL'),
      );
      if (globalN8nHmacRequired && !str(data, 'N8N_HMAC_SECRET')) {
        throw new Error(
          '[config] N8N_HMAC_SECRET ist bei N8N_LEGACY_CALLBACKS_ENABLED oder N8N_WEBHOOK_BASE_URL in Produktion Pflicht (mind. 32 Zeichen).',
        );
      }
      const hmac = str(data, 'N8N_HMAC_SECRET');
      if (hmac && hmac.length < 32) {
        throw new Error(
          '[config] N8N_HMAC_SECRET muss in Produktion mindestens 32 Zeichen lang sein.',
        );
      }
    },
  },
  {
    // Audit Round 14, Finding 7: Bekannte Dev-Defaults dürfen niemals
    // produktiv eingesetzt werden. Wer das .env-Template direkt übernimmt
    // oder vergisst, beim Setup neue Secrets generieren zu lassen, würde
    // sonst eine vorhersagbare Schlüssel-Material-Wurzel haben. Gilt in jedem
    // Prozess für alle Einträge: Werte außerhalb des Profils (z. B.
    // N8N_ENCRYPTION_KEY, nur an den n8n-Container durchgereicht) werden roh
    // aus der Prozess-ENV geprüft.
    part: null,
    run(data, source) {
      for (const { key, value } of DEV_DEFAULT_DENYLIST) {
        const actual = data[key] ?? source[key];
        if (actual === value) {
          throw new Error(
            `[config] ${key} ist auf einen bekannten Dev-Default-Wert gesetzt. ` +
              `Bitte ein zufälliges Secret generieren (siehe scripts/setup.sh) und in .env eintragen.`,
          );
        }
      }
    },
  },
  {
    // Heuristik: zu kurze AUTH_SECRETs sind auch verdächtig (das Zod-Schema
    // erlaubt min(32), aber 32 ASCII-Zeichen sind nicht zwingend 32 Bytes
    // Entropie — z. B. Passwortmanager-Default „password1234password1234…").
    // Wir matchen einfache Wiederholungsmuster.
    part: 'auth',
    run(data) {
      const authSecret = str(data, 'AUTH_SECRET') ?? '';
      if (WEAK_AUTH_SECRET_PATTERNS.some((pattern) => pattern.test(authSecret))) {
        throw new Error(
          '[config] AUTH_SECRET wirkt wie ein Wörterbuch- oder Wiederholungs-Wert. ' +
            'Bitte mit `openssl rand -base64 32` oder via scripts/setup.sh neu generieren.',
        );
      }
    },
  },
  {
    part: 'webAuth',
    run(data) {
      if (data.NEXTAUTH_TRUST_HOST === undefined) {
        throw new Error(
          '[config] NEXTAUTH_TRUST_HOST muss in Produktion explizit `true` sein. ' +
            'Der Reverse-Proxy muss Host und X-Forwarded-Host auf den kanonischen VHost pinnen — sonst Host-Header-Smuggling möglich (S9).',
        );
      }
    },
  },
  // Zwei getrennte Prüfungen in fester Reihenfolge, damit checkEnvProfileFrom
  // beide URLs meldet; das Boot-Gate scheitert weiterhin an der ersten.
  {
    part: 'portalLinks',
    run(data) {
      const nextAuthUrl = str(data, 'NEXTAUTH_URL');
      if (nextAuthUrl !== undefined && new URL(nextAuthUrl).protocol !== 'https:') {
        throw new Error('[config] NEXTAUTH_URL muss in Produktion HTTPS verwenden.');
      }
    },
  },
  {
    part: 'portalLinks',
    run(data) {
      const portalUrl = str(data, 'PORTAL_PUBLIC_URL');
      if (portalUrl && new URL(portalUrl).protocol !== 'https:') {
        throw new Error('[config] PORTAL_PUBLIC_URL muss in Produktion HTTPS verwenden.');
      }
    },
  },
  {
    part: 's3',
    run(data) {
      if ((str(data, 'S3_SECRET_KEY') ?? '').length < 32) {
        throw new Error(
          '[config] S3_SECRET_KEY ist in Produktion Pflicht mit mindestens 32 Zeichen.',
        );
      }
    },
  },
  {
    part: 'n8n',
    run(data) {
      const mode = str(data, 'N8N_DELIVERY_MODE');
      if (mode && mode !== 'production') {
        throw new Error('[config] N8N_DELIVERY_MODE darf in Produktion nicht test/log sein.');
      }
    },
  },
  {
    part: 'riskLayer',
    run(data) {
      if (str(data, 'RISK_LAYER_URL') && !str(data, 'RISK_LAYER_TOKEN')) {
        throw new Error('[config] RISK_LAYER_URL gesetzt, aber RISK_LAYER_TOKEN fehlt.');
      }
      if (!str(data, 'RISK_LAYER_URL') && str(data, 'RISK_LAYER_TOKEN')) {
        throw new Error('[config] RISK_LAYER_TOKEN gesetzt, aber RISK_LAYER_URL fehlt.');
      }
    },
  },
  {
    // Gleiches Fail-Fast-Pairing wie Risk-Layer: sonst würde ELSTER_BRIDGE_URL
    // ohne Token still zu getElsterConfig() → null führen (Modul verschwindet aus
    // der UI, ohne dass beim Boot ein Fehler sichtbar wird).
    part: 'elster',
    run(data) {
      if (str(data, 'ELSTER_BRIDGE_URL') && !str(data, 'ELSTER_BRIDGE_TOKEN')) {
        throw new Error('[config] ELSTER_BRIDGE_URL gesetzt, aber ELSTER_BRIDGE_TOKEN fehlt.');
      }
      if (!str(data, 'ELSTER_BRIDGE_URL') && str(data, 'ELSTER_BRIDGE_TOKEN')) {
        throw new Error('[config] ELSTER_BRIDGE_TOKEN gesetzt, aber ELSTER_BRIDGE_URL fehlt.');
      }
    },
  },
  // S12: Cookies trennt nur der Host. Auf einem gemeinsamen Host erhielte der
  // Portalprozess das Sitzungs-Cookie der Kanzlei.
  { part: 'webAuth', profiles: ['web'], run: checkGetrennteHosts },
  { part: 'webAuth', profiles: ['portal'], run: checkPortalAdresse },
  {
    part: 'staffAuth',
    run: (data) => checkCookieDomain(data, 'STAFF_COOKIE_DOMAIN', 'NEXTAUTH_URL'),
  },
  {
    part: 'portalCookie',
    run: (data) => checkCookieDomain(data, 'PORTAL_COOKIE_DOMAIN', 'PORTAL_PUBLIC_URL'),
  },
  // TCMS Stufe 2: Pflichtwerte in jedem Modus, HTTPS-Regel in Produktion.
  { part: 'tcms', always: true, run: checkTcms },
  // fibu (F5): dieselben Regeln, Geheimnisse auch als Datei.
  { part: 'fibu', always: true, run: checkFibu },
];

function hostVon(data: Data, key: string): string | undefined {
  const wert = str(data, key);
  return wert === undefined ? undefined : new URL(wert).hostname;
}

/** Getrennte Domains sind in Produktion Pflicht (Ports trennen Cookies nicht). */
function checkGetrennteHosts(data: Data): void {
  const portal = hostVon(data, 'PORTAL_PUBLIC_URL');
  if (portal === undefined) {
    throw new Error(
      '[config] PORTAL_PUBLIC_URL ist in Produktion Pflicht: Kanzlei und Portal laufen auf getrennten Domains.',
    );
  }
  if (portal === hostVon(data, 'NEXTAUTH_URL')) {
    throw new Error(
      '[config] NEXTAUTH_URL und PORTAL_PUBLIC_URL nennen denselben Host. Das Portal erhielte dort die Sitzungs-Cookies der Kanzlei (S12).',
    );
  }
}

/** Auth.js und der JWT-Salt des Portals rechnen mit NEXTAUTH_URL. */
function checkPortalAdresse(data: Data): void {
  const portal = str(data, 'PORTAL_PUBLIC_URL');
  const auth = str(data, 'NEXTAUTH_URL');
  if (!portal || (auth && new URL(auth).origin !== new URL(portal).origin)) {
    throw new Error(
      '[config] PORTAL_PUBLIC_URL und NEXTAUTH_URL müssen im Portalprozess beide die Adresse des Portals nennen.',
    );
  }
}

/** Eine gesetzte Cookie-Domain ist genau der eigene Host. */
function checkCookieDomain(data: Data, key: string, urlKey: string): void {
  const domain = str(data, key);
  if (!domain) return;
  if (/:|\//.test(domain)) {
    throw new Error(
      `[config] ${key} darf nur einen Hostnamen enthalten (ohne Protokoll, Pfad oder Port).`,
    );
  }
  if (domain !== hostVon(data, urlKey)) {
    throw new Error(
      `[config] ${key} muss der Host aus ${urlKey} sein. Eine übergeordnete Domain (Parent-Domain) schickt das Cookie auch an die andere Oberfläche (S12).`,
    );
  }
}

/** Schemafehler: alle Befunde auf die Konsole und ein Fehler. */
function validationFailed(error: z.ZodError): never {
  const issues = error.issues.map((i) => `  - ${i.path.join('.')}: ${i.message}`).join('\n');
  // Niemals partielle/fehlerhafte ENV booten lassen.
  console.error(`[config] ENV-Validierung fehlgeschlagen:\n${issues}`);
  throw new Error('ENV-Validierung fehlgeschlagen — siehe Konsole.');
}

/** Prüfungen, die für ein Profil und den Betriebsmodus gelten (Reihenfolge wie CHECKS). */
function checksFor(profile: EnvProfileName, data: Data, source: NodeJS.ProcessEnv): Check[] {
  const production = data.NODE_ENV === 'production';
  const imBuild = source['NEXT_PHASE'] === IM_BUILD;
  return CHECKS.filter(
    (check) =>
      (check.part === null || envProfileHasPart(profile, check.part)) &&
      (check.profiles === undefined || check.profiles.includes(profile)) &&
      (check.always || production) &&
      !(check.nurImProzess && imBuild),
  );
}

/**
 * Validiert die ENV eines Profils: das Schema seiner Teile, dann deren
 * Prüfungen (in Produktion alle, sonst nur die immer geltenden).
 */
export function parseEnvProfileFrom<N extends EnvProfileName>(
  profile: N,
  source: NodeJS.ProcessEnv,
): ProfileEnv<N> {
  const parsed = PROFILE_SCHEMAS[profile].safeParse(source);
  if (!parsed.success) validationFailed(parsed.error);
  const data = parsed.data as Data;
  for (const check of checksFor(profile, data, source)) check.run(data, source);
  return parsed.data as ProfileEnv<N>;
}

/** Alle Befunde einer Profilprüfung (B-05), statt Abbruch beim ersten Fehler. */
export interface EnvProfileFindings {
  /** Schemafehler je Feld und Meldungen fehlgeschlagener Prüfungen (`[config] …`). */
  errors: string[];
}

/** Gültige Felder einer ENV, deren Schema insgesamt scheitert (fehlende = nicht gesetzt). */
function validFieldsOf(profile: EnvProfileName, source: NodeJS.ProcessEnv): Data {
  const data: Record<string, unknown> = {};
  for (const [key, field] of Object.entries(PROFILE_SCHEMAS[profile].shape)) {
    const result = (field as z.ZodType).safeParse(source[key]);
    if (result.success && result.data !== undefined) data[key] = result.data;
  }
  return { NODE_ENV: 'development', ...data } as Data;
}

/**
 * B-05: Prüft ein Profil wie `parseEnvProfileFrom`, sammelt aber alle Befunde:
 * jeden Schemafehler und jede Prüfung einzeln, statt beim ersten Fehler
 * abzubrechen. Das Urteil bleibt dasselbe: `errors` ist genau dann leer, wenn
 * `parseEnvProfileFrom` die ENV akzeptiert. Scheitert das Schema, laufen die
 * Prüfungen auf den gültigen Feldern weiter, damit ein Lauf alle Probleme zeigt.
 * Für die Konfigurationsprüfung im Ziel-Image vor Backup und Migration
 * (apps/worker/src/env-check.ts) und `./taxtronik doctor`.
 */
export function checkEnvProfileFrom(
  profile: EnvProfileName,
  source: NodeJS.ProcessEnv,
): EnvProfileFindings {
  const errors: string[] = [];
  const parsed = PROFILE_SCHEMAS[profile].safeParse(source);
  let data: Data;
  if (parsed.success) {
    data = parsed.data as Data;
  } else {
    for (const issue of parsed.error.issues) {
      errors.push(`[config] ENV-Validierung: ${issue.path.join('.')}: ${issue.message}`);
    }
    data = validFieldsOf(profile, source);
  }
  for (const check of checksFor(profile, data, source)) {
    try {
      check.run(data, source);
    } catch (error) {
      errors.push(error instanceof Error ? error.message : String(error));
    }
  }
  return { errors };
}

// --- Abgeleitete Konfiguration (auch als Lazy-Getter für Pakete) -------------------

/**
 * Konfiguration der Risk-Layer-Engine (§4) oder `null`, wenn nicht deployt.
 * `null` ist ein gültiger Zustand: die Engine ist opt-in — ohne sie bleibt das
 * Risk-/TCMS-Modul inaktiv. Der `@taxtronik/risk-layer`-Client liest diesen
 * Wert und wirft bei `null` eine klare `RiskLayerNotConfiguredError`, statt
 * stillschweigend gegen eine undefinierte URL zu fetchen. Trailing-Slash der
 * URL wird entfernt (der Client hängt `/v1/...`-Pfade an).
 */
export interface RiskLayerConfig {
  /** Basis-URL der Engine ohne Trailing-Slash. */
  url: string;
  /** Shared Secret für normale Bearer-authentisierte Engine-Aufrufe. */
  token: string;
  /** Separates Secret für schreibende Operator-Aufrufe. */
  operatorToken?: string;
}

export interface ElsterConfig {
  url: string;
  token: string;
}

/**
 * Konfiguration des TCMS oder `null` bei `TCMS_DEPLOYMENT=disabled`. Der
 * private Schlüssel ist bereits als KeyObject geladen (Ausgabe in JSON oder
 * Logs zeigt kein Material); das Dienst-Token ist nicht aufzählbar und fehlt
 * deshalb in `JSON.stringify` und `console.log` des Objekts.
 */
export interface TcmsConfig {
  deployment: Exclude<TcmsDeployment, 'disabled'>;
  /** Origin des Dienstes (Schema, Host, Port) ohne abschließenden Schrägstrich. */
  url: string;
  readonly serviceToken: string;
  actorKeyId: string;
  actorPrivateKey: KeyObject;
}

/**
 * Konfiguration von fibu oder `null` bei `FIBU_DEPLOYMENT=disabled` (F5). Wie
 * TcmsConfig: Schlüssel als KeyObject, Dienst-Token nicht aufzählbar (fehlt in
 * `JSON.stringify` und `console.log`). Gleiche Form wie `FibuVerbindung` des
 * fibu-Clients.
 */
export interface FibuConfig {
  deployment: Exclude<FibuDeployment, 'disabled'>;
  /** Origin des Dienstes (Schema, Host, Port) ohne abschließenden Schrägstrich. */
  url: string;
  readonly serviceToken: string;
  actorKeyId: string;
  actorPrivateKey: KeyObject;
}

export type N8nDeliveryMode = 'production' | 'test' | 'log';

export function riskLayerConfigOf(data: {
  RISK_LAYER_URL?: string;
  RISK_LAYER_TOKEN?: string;
  RISK_LAYER_OPERATOR_TOKEN?: string;
}): RiskLayerConfig | null {
  return data.RISK_LAYER_URL && data.RISK_LAYER_TOKEN
    ? {
        url: data.RISK_LAYER_URL.replace(/\/$/, ''),
        token: data.RISK_LAYER_TOKEN,
        ...(data.RISK_LAYER_OPERATOR_TOKEN
          ? { operatorToken: data.RISK_LAYER_OPERATOR_TOKEN }
          : {}),
      }
    : null;
}

function elsterConfigOf(data: {
  ELSTER_BRIDGE_URL?: string;
  ELSTER_BRIDGE_TOKEN?: string;
}): ElsterConfig | null {
  return data.ELSTER_BRIDGE_URL && data.ELSTER_BRIDGE_TOKEN
    ? { url: data.ELSTER_BRIDGE_URL.replace(/\/$/, ''), token: data.ELSTER_BRIDGE_TOKEN }
    : null;
}

/**
 * Auflösung des n8n-Liefer-Modus mit SICHEREM Default aus NODE_ENV: im Dev wird
 * ausschließlich gegen n8n-Test-Hooks geliefert (kein versehentliches Auslösen der
 * Produktiv-Workflows / realer Mails), in Produktion regulär. Explizit per
 * `N8N_DELIVERY_MODE` überschreibbar. 'log' = Dry-Run (nur ins Log, kein Versand).
 */
export function n8nDeliveryModeOf(data: {
  NODE_ENV: 'development' | 'test' | 'production';
  N8N_DELIVERY_MODE?: N8nDeliveryMode;
}): N8nDeliveryMode {
  return data.N8N_DELIVERY_MODE ?? (data.NODE_ENV === 'production' ? 'production' : 'test');
}

export function tcmsConfigOf(data: {
  TCMS_DEPLOYMENT?: TcmsDeployment;
  TCMS_URL?: string;
  TCMS_SERVICE_TOKEN?: string;
  TCMS_ACTOR_PRIVATE_KEY?: string;
  TCMS_ACTOR_KEY_ID?: string;
}): TcmsConfig | null {
  const deployment = data.TCMS_DEPLOYMENT ?? 'disabled';
  if (deployment === 'disabled') return null;
  if (
    !data.TCMS_URL ||
    !data.TCMS_SERVICE_TOKEN ||
    !data.TCMS_ACTOR_PRIVATE_KEY ||
    !data.TCMS_ACTOR_KEY_ID
  ) {
    throw new Error('[config] TCMS-Konfiguration unvollständig.');
  }
  const config = {
    deployment,
    url: new URL(data.TCMS_URL).origin,
    actorKeyId: data.TCMS_ACTOR_KEY_ID,
    actorPrivateKey: parsePrivatenSchluessel(data.TCMS_ACTOR_PRIVATE_KEY),
  };
  Object.defineProperty(config, 'serviceToken', {
    value: data.TCMS_SERVICE_TOKEN,
    enumerable: false,
  });
  return Object.freeze(config) as TcmsConfig;
}

/** Baut die fibu-Konfiguration aus geprüften Werten (Geheimnisse ggf. aus Dateien). */
export function fibuConfigOf(data: Readonly<Record<string, unknown>>): FibuConfig | null {
  const deployment = (data.FIBU_DEPLOYMENT as FibuDeployment | undefined) ?? 'disabled';
  if (deployment === 'disabled') return null;
  const serviceToken = fibuGeheimnis(data, 'FIBU_SERVICE_TOKEN');
  const privateKey = fibuGeheimnis(data, 'FIBU_ACTOR_PRIVATE_KEY');
  const url = data.FIBU_URL as string | undefined;
  const kid = data.FIBU_ACTOR_KEY_ID as string | undefined;
  if (!url || !serviceToken || !privateKey || !kid) {
    throw new Error('[config] fibu-Konfiguration unvollständig.');
  }
  const config = {
    deployment,
    url: new URL(url).origin,
    actorKeyId: kid,
    actorPrivateKey: parsePrivatenSchluessel(privateKey),
  };
  Object.defineProperty(config, 'serviceToken', { value: serviceToken, enumerable: false });
  return Object.freeze(config) as FibuConfig;
}

const RISK_LAYER_SCHEMA = z.object(RISK_LAYER);
const LESEDIENST_SCHEMA = z.object(LESEDIENST);
const ELSTER_SCHEMA = z.object(ELSTER);
const TCMS_SCHEMA = z.object({ NODE_ENV: CORE.NODE_ENV, ...TCMS });
const FIBU_SCHEMA = z.object({ NODE_ENV: CORE.NODE_ENV, ...FIBU });

/**
 * Lazy-Getter für Pakete (risk-layer): liest nur den Risk-Layer-Teil zur
 * Aufrufzeit. Kein Import-Seiteneffekt, daher brauchen Paket-Tests keine
 * Minimal-ENV. Die Boot-Validierung des Prozesses prüft dieselben Felder.
 */
export function getRiskLayerConfig(
  source: NodeJS.ProcessEnv = process.env,
): RiskLayerConfig | null {
  const parsed = RISK_LAYER_SCHEMA.safeParse(source);
  if (!parsed.success) validationFailed(parsed.error);
  checkRiskLayerOperator(parsed.data);
  return riskLayerConfigOf(parsed.data);
}

/**
 * Lazy-Getter für den Datenschutzhinweis vor der ersten ELSTER-Nutzung
 * (ELSTER-PRIVACY-NOTICE-001): Pfad der Hinweisdatei oder `null`.
 */
export function getElsterPrivacyNoticeFile(source: NodeJS.ProcessEnv = process.env): string | null {
  const parsed = ELSTER_SCHEMA.safeParse(source);
  if (!parsed.success) validationFailed(parsed.error);
  return parsed.data.ELSTER_PRIVACY_NOTICE_FILE ?? null;
}

/** Lazy-Getter für @taxtronik/lesedienst: Basisadresse des Dienstes. */
export function getLesedienstUrl(source: NodeJS.ProcessEnv = process.env): string {
  const parsed = LESEDIENST_SCHEMA.safeParse(source);
  if (!parsed.success) validationFailed(parsed.error);
  return parsed.data.LESEDIENST_URL;
}

/** Lazy-Getter für @taxtronik/elster: ELSTER-Bridge oder `null`, wenn nicht deployt. */
export function getElsterConfig(source: NodeJS.ProcessEnv = process.env): ElsterConfig | null {
  const parsed = ELSTER_SCHEMA.safeParse(source);
  if (!parsed.success) validationFailed(parsed.error);
  return elsterConfigOf(parsed.data);
}

/**
 * Lazy-Getter für das TCMS (TCMS Stufe 2): liest nur NODE_ENV und den
 * TCMS-Teil zur Aufrufzeit und prüft dieselben Regeln wie das Boot-Gate.
 * Lädt den privaten Schlüssel je Aufruf neu; Aufrufer halten den Client (und
 * damit den Schlüssel) einmal pro Prozess.
 */
export function getTcmsConfig(source: NodeJS.ProcessEnv = process.env): TcmsConfig | null {
  const parsed = TCMS_SCHEMA.safeParse(source);
  if (!parsed.success) validationFailed(parsed.error);
  checkTcms(parsed.data);
  return tcmsConfigOf(parsed.data);
}

/**
 * Lazy-Getter für fibu (F5): liest nur NODE_ENV und den fibu-Teil zur
 * Aufrufzeit und prüft dieselben Regeln wie das Boot-Gate (Geheimnisse ggf.
 * aus den Dateien). Lädt den privaten Schlüssel je Aufruf neu; Aufrufer halten
 * den Client (und damit den Schlüssel) einmal pro Prozess
 * (apps/web/src/server/fibu/dienst.ts).
 */
export function getFibuConfig(source: NodeJS.ProcessEnv = process.env): FibuConfig | null {
  const parsed = FIBU_SCHEMA.safeParse(source);
  if (!parsed.success) validationFailed(parsed.error);
  checkFibu(parsed.data);
  return fibuConfigOf(parsed.data);
}
