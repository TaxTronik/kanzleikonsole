// =============================================================================
// B-05 (a): Konfigurationsprüfung im Worker-Image. Sie prüft web, portal und
// worker mit dem Schema aus @taxtronik/config, meldet jeden Befund als eigene
// doctor-Zeile und endet bei Fehlern mit Exit 1.
// =============================================================================

import { describe, expect, it } from 'vitest';
import { envCheckRow, parseEnvCheckProfiles, runEnvCheck } from '../env-check';

const STARK = 'a-securely-generated-secret-of-at-least-32-chars';

// Wie docker-compose.app.yml den worker-Container befüllt (gekürzt auf das Schema).
const WORKER_ENV: NodeJS.ProcessEnv = {
  NODE_ENV: 'production',
  DATABASE_URL: 'postgresql://taxtronik_owner:pw@postgres:5432/taxtronik?schema=public',
  DATABASE_APP_URL: 'postgresql://taxtronik_app:pw@postgres:5432/taxtronik?schema=public',
  DATABASE_DRILL_URL: 'postgresql://taxtronik_drill:pw@postgres:5432/postgres?schema=public',
  REDIS_URL: 'redis://redis:6379',
  REDIS_PORTAL_URL: 'redis://redis-portal:6379',
  AUTH_SECRET: STARK,
  SECRET_BOX_KEY: `box-${STARK}`,
  PORTAL_PUBLIC_URL: 'https://mandanten.example.de',
  NEXTAUTH_URL: 'https://kanzlei.example.de',
  S3_ENDPOINT: 'http://seaweedfs:8333',
  S3_ACCESS_KEY: 'prod-access-key',
  S3_SECRET_KEY: 'prod-storage-secret-with-at-least-thirty-two-chars',
  SMTP_HOST: 'smtp.example.de',
  SMTP_PORT: '587',
  SMTP_FROM: 'noreply@example.de',
  N8N_LEGACY_CALLBACKS_ENABLED: 'false',
};

// Wie der Kanzlei-Container: ohne Owner- und Drill-Verbindung, dafür Web-Auth.
const WEB_ENV: NodeJS.ProcessEnv = {
  ...WORKER_ENV,
  TAXTRONIK_PROZESS: 'kanzlei',
  DATABASE_URL: undefined,
  DATABASE_DRILL_URL: undefined,
  REDIS_PORTAL_URL: undefined,
  NEXTAUTH_TRUST_HOST: 'true',
  TRUST_PROXY_REQUIRED: 'true',
  TRUST_PROXY_HOPS: '1',
  STAFF_COOKIE_DOMAIN: 'kanzlei.example.de',
  PORTAL_COOKIE_DOMAIN: 'mandanten.example.de',
};

const PORTAL_ENV: NodeJS.ProcessEnv = {
  NODE_ENV: 'production',
  TAXTRONIK_PROZESS: 'portal',
  DATABASE_APP_URL: 'postgresql://taxtronik_portal:pw@postgres:5432/taxtronik?schema=public',
  REDIS_URL: 'redis://redis-portal:6379',
  AUTH_SECRET: `portal-${STARK}`,
  NEXTAUTH_URL: 'https://mandanten.example.de',
  PORTAL_PUBLIC_URL: 'https://mandanten.example.de',
  NEXTAUTH_TRUST_HOST: 'true',
  S3_ENDPOINT: 'http://seaweedfs:8333',
  S3_ACCESS_KEY: 'portal-access-key',
  S3_SECRET_KEY: 'portal-storage-secret-with-at-least-32-chars',
};

function run(args: string[], source: NodeJS.ProcessEnv): { code: number; lines: string[] } {
  const lines: string[] = [];
  const code = runEnvCheck(args, source, (line) => lines.push(line));
  return { code, lines };
}

describe('env-check', () => {
  it('prüft genau die genannten Profile; ohne Angabe ist der Aufruf falsch', () => {
    expect(() => parseEnvCheckProfiles([])).toThrow('Profil fehlt');
    expect(parseEnvCheckProfiles(['--profile', 'worker'])).toEqual(['worker']);
    expect(parseEnvCheckProfiles(['--profile', 'portal'])).toEqual(['portal']);
    expect(parseEnvCheckProfiles(['--profile', 'worker', '--profile', 'web'])).toEqual([
      'worker',
      'web',
    ]);
    expect(() => parseEnvCheckProfiles(['--profile', 'cli-storage'])).toThrow('Nutzung');
    expect(() => parseEnvCheckProfiles(['web'])).toThrow('Nutzung');
    expect(() => parseEnvCheckProfiles(['--profile'])).toThrow('Nutzung');
  });

  it('bestätigt eine gültige Produktionskonfiguration mit Exit 0', () => {
    for (const [profile, source] of [
      ['web', WEB_ENV],
      ['portal', PORTAL_ENV],
      ['worker', WORKER_ENV],
    ] as const) {
      expect(run(['--profile', profile], source)).toEqual({
        code: 0,
        lines: [envCheckRow('OK', profile, 'Schema und Pruefungen der App bestanden')],
      });
    }
  });

  it('meldet alle Fehler eines Profils als FEHLT-Zeilen und endet mit Exit 1', () => {
    const result = run(['--profile', 'web'], {
      ...WEB_ENV,
      AUTH_SECRET: 'zu-kurz',
      NEXTAUTH_URL: 'http://kanzlei.example.de',
      PORTAL_PUBLIC_URL: 'http://mandanten.example.de',
      S3_SECRET_KEY: 'zu-kurz',
    });

    expect(result.code).toBe(1);
    expect(result.lines).toEqual([
      envCheckRow(
        'FEHLT',
        'web',
        '[config] ENV-Validierung: AUTH_SECRET: Secret muss mindestens 32 Zeichen lang sein',
      ),
      envCheckRow('FEHLT', 'web', '[config] NEXTAUTH_URL muss in Produktion HTTPS verwenden.'),
      envCheckRow('FEHLT', 'web', '[config] PORTAL_PUBLIC_URL muss in Produktion HTTPS verwenden.'),
      envCheckRow(
        'FEHLT',
        'web',
        '[config] S3_SECRET_KEY ist in Produktion Pflicht mit mindestens 32 Zeichen.',
      ),
    ]);
  });

  it('meldet Geheimnisse der Kanzlei im Portal-Container', () => {
    const result = run(['--profile', 'portal'], {
      ...PORTAL_ENV,
      SECRET_BOX_KEY: STARK,
      SMTP_PASSWORD: 'x',
    });

    expect(result.code).toBe(1);
    expect(result.lines).toEqual([
      envCheckRow(
        'FEHLT',
        'portal',
        '[config] SECRET_BOX_KEY, SMTP_PASSWORD darf hier nicht gesetzt sein: Der Portalprozess kennt keine Zugänge und Geheimnisse der Kanzlei.',
      ),
    ]);
  });

  it('prüft jedes Profil mit seinen eigenen Teilen', () => {
    // Web-Auth-Werte fehlen im worker-Container; nur das Web-Profil verlangt sie.
    const result = run(['--profile', 'web', '--profile', 'worker'], { ...WORKER_ENV });

    expect(result.code).toBe(1);
    expect(result.lines).toContain(
      envCheckRow(
        'FEHLT',
        'web',
        '[config] NEXTAUTH_TRUST_HOST muss in Produktion explizit `true` sein. Der Reverse-Proxy muss Host und X-Forwarded-Host auf den kanonischen VHost pinnen — sonst Host-Header-Smuggling möglich (S9).',
      ),
    );
    expect(result.lines).toContain(
      envCheckRow('OK', 'worker', 'Schema und Pruefungen der App bestanden'),
    );
  });

  it('verlangt die Drill-Verbindung nur vom worker-Container (S-01)', () => {
    // Wie docker-compose.app.yml: nur der worker erhält DATABASE_DRILL_URL.
    const app = run(['--profile', 'web'], { ...WEB_ENV, DATABASE_DRILL_URL: undefined });
    const worker = run(['--profile', 'worker'], { ...WORKER_ENV, DATABASE_DRILL_URL: undefined });

    expect(app.code).toBe(0);
    expect(worker.code).toBe(1);
    expect(worker.lines).toEqual([
      envCheckRow(
        'FEHLT',
        'worker',
        '[config] DATABASE_DRILL_URL ist für den Worker in Produktion Pflicht: Der monatliche Restore-Drill legt seine Wegwerf-DB mit der Drill-Rolle taxtronik_drill an (die Owner-Verbindung hat kein CREATEDB).',
      ),
    ]);
  });

  it('verlangt N8N_HMAC_SECRET nur bei Legacy-Callbacks oder Webhook-Basis', () => {
    const ohne = run(['--profile', 'worker'], WORKER_ENV);
    const legacy = run(['--profile', 'worker'], {
      ...WORKER_ENV,
      N8N_LEGACY_CALLBACKS_ENABLED: 'true',
    });

    expect(ohne.code).toBe(0);
    expect(legacy.code).toBe(1);
    expect(legacy.lines[0]).toContain(
      '[config] N8N_HMAC_SECRET ist bei N8N_LEGACY_CALLBACKS_ENABLED',
    );
  });

  it('lehnt einen falschen Aufruf mit Exit 2 ab, ohne zu prüfen', () => {
    const result = run(['--profile', 'n8n'], WEB_ENV);

    expect(result.code).toBe(2);
    expect(result.lines).toEqual([
      '[env-check] Nutzung: env-check.js --profile web|portal|worker (unbekannt: --profile n8n)',
    ]);
  });
});
