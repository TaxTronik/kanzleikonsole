// =============================================================================
// ENV-Profile je Prozess (Review-Befund K-09).
//
// Kanzlei, Portal, Worker und CLI-Skripte validieren nur die Teile, die sie
// brauchen. Hier: die Zusammensetzung der Profile, ihre Pflichtwerte, die
// Ablehnung fremder Zugänge, dieselbe Produktions-Härtung
// in jedem Profil, der Zugriffsschutz auf profilfremde Felder, die Profilwahl und
// die Lazy-Getter, mit denen Pakete ihre Konfiguration erst beim Aufruf lesen.
// =============================================================================

import { generateKeyPairSync, randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { inspect } from 'node:util';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import devDefaults from '../dev-default-secrets.json';
import {
  ENV_PARTS,
  ENV_PROFILES,
  envProfileKeys,
  envProfileSchema,
  fremdeEnvFelder,
  getElsterConfig,
  getLesedienstUrl,
  getRiskLayerConfig,
  getTcmsConfig,
  parseEnvProfileFrom,
  type EnvPartName,
  type EnvProfileName,
} from '../env-schema';

const STARK = 'a-securely-generated-secret-of-at-least-32-chars';
const BOX = 'a-securely-generated-box-key-of-at-least-32-chars';

const WEB_DEV: NodeJS.ProcessEnv = {
  NODE_ENV: 'development',
  DATABASE_APP_URL: 'postgres://app:pw@localhost:5432/taxtronik',
  REDIS_URL: 'redis://localhost:6379',
  AUTH_SECRET: STARK,
  SECRET_BOX_KEY: BOX,
  NEXTAUTH_URL: 'http://localhost:3000',
  S3_ENDPOINT: 'http://localhost:9000',
  S3_ACCESS_KEY: 'seaweedfs',
  S3_SECRET_KEY: 'seaweedfs12345',
  SMTP_HOST: 'localhost',
  SMTP_PORT: '1025',
  SMTP_FROM: 'noreply@taxtronik.local',
};

// Worker ohne NEXTAUTH_URL: Mandanten-Links laufen über PORTAL_PUBLIC_URL.
const WORKER_DEV = mit(WEB_DEV, {
  DATABASE_URL: 'postgres://owner:pw@localhost:5432/taxtronik',
  NEXTAUTH_URL: undefined,
  PORTAL_PUBLIC_URL: 'http://localhost:3001/',
});

const WORKER_PROD = mit(WORKER_DEV, {
  NODE_ENV: 'production',
  DATABASE_DRILL_URL: 'postgres://drill:pw@localhost:5432/postgres',
  REDIS_PORTAL_URL: 'redis://localhost:6381',
  PORTAL_PUBLIC_URL: 'https://portal.example.de',
  S3_ACCESS_KEY: 'prod-storage-access-key',
  S3_SECRET_KEY: 'prod-storage-secret-with-at-least-thirty-two-chars',
});

const WEB_PROD = mit(WORKER_PROD, {
  TAXTRONIK_PROZESS: 'kanzlei',
  DATABASE_URL: undefined,
  DATABASE_DRILL_URL: undefined,
  REDIS_PORTAL_URL: undefined,
  NEXTAUTH_URL: 'https://staff.example.de',
  NEXTAUTH_TRUST_HOST: 'true',
  STAFF_COOKIE_DOMAIN: 'staff.example.de',
  PORTAL_COOKIE_DOMAIN: 'portal.example.de',
});

const PORTAL_PROD: NodeJS.ProcessEnv = {
  NODE_ENV: 'production',
  TAXTRONIK_PROZESS: 'portal',
  DATABASE_APP_URL: 'postgres://portal:pw@localhost:5432/taxtronik',
  REDIS_URL: 'redis://localhost:6379',
  AUTH_SECRET: `portal-${STARK}`,
  NEXTAUTH_URL: 'https://portal.example.de',
  PORTAL_PUBLIC_URL: 'https://portal.example.de',
  NEXTAUTH_TRUST_HOST: 'true',
  PORTAL_COOKIE_DOMAIN: 'portal.example.de',
  S3_ENDPOINT: 'http://localhost:9000',
  S3_ACCESS_KEY: 'portal-storage-access-key',
  S3_SECRET_KEY: 'portal-storage-secret-with-at-least-32-chars',
};

/** Geheimnisse, die eine Installation in ihrer `.env` führt; öffentliche Schlüssel zählen nicht. */
const GEHEIMNISSE_DER_ENV = [
  ...readFileSync(new URL('../../../../.env.example', import.meta.url), 'utf8').matchAll(
    /^(?:# ?)?([A-Z][A-Z0-9_]*)=/gm,
  ),
]
  .map(([, name]) => name!)
  .filter((name) => /PASSWORD|SECRET|TOKEN|SCHLUESSEL|KEY/.test(name) && !/PUBLIC_KEY/.test(name));

/** Basis plus Änderungen; `undefined` entfernt den Wert. */
function mit(basis: NodeJS.ProcessEnv, aenderung: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const ergebnis = { ...basis, ...aenderung };
  for (const [key, value] of Object.entries(aenderung)) {
    if (value === undefined) delete ergebnis[key];
  }
  return ergebnis;
}

function fehler(run: () => unknown): string | null {
  try {
    run();
    return null;
  } catch (error) {
    return (error as Error).message;
  }
}

function pflichtwerte(profile: EnvProfileName): string[] {
  const shape = envProfileSchema(profile).shape as Record<
    string,
    { safeParse(value: unknown): { success: boolean } }
  >;
  return Object.entries(shape)
    .filter(([, schema]) => !schema.safeParse(undefined).success)
    .map(([key]) => key)
    .sort();
}

// TCMS Stufe 2: Schlüssel und Token entstehen je Lauf, nichts davon steht im Repo.
const TCMS_SCHLUESSEL = generateKeyPairSync('ed25519')
  .privateKey.export({ format: 'der', type: 'pkcs8' })
  .toString('base64');
const TCMS_TOKEN = randomBytes(32).toString('base64url');

/** Vollständige TCMS-Konfiguration (managed, Compose-Dienst) plus Änderungen. */
function tcmsEnv(aenderung: NodeJS.ProcessEnv = {}): NodeJS.ProcessEnv {
  return mit(
    {
      TCMS_DEPLOYMENT: 'managed',
      TCMS_URL: 'http://tcms-api:3200',
      TCMS_SERVICE_TOKEN: TCMS_TOKEN,
      TCMS_ACTOR_PRIVATE_KEY: TCMS_SCHLUESSEL,
      TCMS_ACTOR_KEY_ID: 'kk-2026-10-19',
    },
    aenderung,
  );
}

const ORIGINAL_ENV = process.env;

afterEach(() => {
  process.env = ORIGINAL_ENV;
  vi.restoreAllMocks();
});

describe('Zusammensetzung der Profile', () => {
  it('setzt jedes Profil aus seinen Teilen zusammen', () => {
    for (const [profile, parts] of Object.entries(ENV_PROFILES) as Array<
      [EnvProfileName, readonly EnvPartName[]]
    >) {
      // Spätere Teile überschreiben gleichnamige Felder (Web: NEXTAUTH_URL Pflicht).
      const erwartet = new Map<string, unknown>();
      for (const part of parts) {
        for (const [key, schema] of Object.entries(ENV_PARTS[part])) erwartet.set(key, schema);
      }
      const shape = envProfileSchema(profile).shape as Record<string, unknown>;
      expect(Object.keys(shape).sort(), profile).toEqual([...erwartet.keys()].sort());
      for (const [key, schema] of erwartet) expect(shape[key], `${profile}.${key}`).toBe(schema);
      expect([...envProfileKeys(profile)].sort()).toEqual(Object.keys(shape).sort());
    }
  });

  it('verlangt je Prozess nur die Pflichtwerte seiner Teile', () => {
    const s3 = ['S3_ACCESS_KEY', 'S3_ENDPOINT', 'S3_SECRET_KEY'];
    const portal = [...s3, 'AUTH_SECRET', 'DATABASE_APP_URL', 'NEXTAUTH_URL', 'REDIS_URL'].sort();
    const web = [...portal, 'SECRET_BOX_KEY', 'SMTP_FROM', 'SMTP_HOST', 'SMTP_PORT'].sort();
    expect(pflichtwerte('portal')).toEqual(portal);
    expect(pflichtwerte('web')).toEqual(web);
    expect(pflichtwerte('worker')).toEqual(
      [...web.filter((key) => key !== 'NEXTAUTH_URL'), 'DATABASE_URL'].sort(),
    );
    expect(pflichtwerte('cli-secret-box')).toEqual(['SECRET_BOX_KEY']);
    expect(pflichtwerte('cli-storage')).toEqual(s3);
    expect(pflichtwerte('cli-betrieb')).toEqual([...s3, 'DATABASE_APP_URL', 'DATABASE_URL'].sort());
  });
});

describe('Trennung von Kanzlei und Portal', () => {
  it('kennt im Portal genau diese Teile; alles andere ist fremd', () => {
    expect(ENV_PROFILES.portal).toEqual([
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
    ]);
    expect(fremdeEnvFelder('portal')).toEqual(
      expect.arrayContaining([
        'CLAMAV_HOST',
        'DATABASE_URL',
        'DATABASE_DRILL_URL',
        'SECRET_BOX_KEY',
        'SECRET_BOX_KEYRING',
        'STAFF_COOKIE_DOMAIN',
        'S3_BUCKET_STAFF_PRIVATE',
        'S3_BUCKET_BACKUPS',
        'SMTP_PASSWORD',
        'N8N_HMAC_SECRET',
        'RISK_LAYER_TOKEN',
        'ELSTER_BRIDGE_TOKEN',
        'TIMESTAMP_AUTHORITY_URL',
        'LICENSE_KEY',
      ]),
    );
  });

  it('nimmt eine vollständige Produktions-ENV je Prozess an', () => {
    expect(parseEnvProfileFrom('portal', PORTAL_PROD).TAXTRONIK_PROZESS).toBe('portal');
    expect(parseEnvProfileFrom('web', WEB_PROD).TAXTRONIK_PROZESS).toBe('kanzlei');
  });

  it.each([
    [
      'web',
      WEB_PROD,
      'Der Kanzleiprozess verbindet nur als Anwendungsrolle über DATABASE_APP_URL (RLS) und kennt nur die eigenen Zugänge.',
    ],
    ['portal', PORTAL_PROD, 'Der Portalprozess kennt keine Zugänge und Geheimnisse der Kanzlei.'],
    ['worker', WORKER_PROD, 'Der Worker kennt nur die eigenen Zugänge.'],
  ] as const)(
    'lehnt im Profil %s jeden gesetzten fremden Wert ab und nennt nur seinen Namen',
    (profil, basis, grund) => {
      const eigene = envProfileKeys(profil);
      const geheimnisse = GEHEIMNISSE_DER_ENV.filter((name) => !eigene.has(name));
      expect(geheimnisse).toEqual(
        expect.arrayContaining([
          'TAXTRONIK_APP_PASSWORD',
          'TAXTRONIK_OWNER_PASSWORD',
          'S3_SECRET_KEY_WORKER',
        ]),
      );
      for (const feld of new Set([...fremdeEnvFelder(profil), ...geheimnisse])) {
        const wert = `geheim-${STARK}`;
        const meldung = fehler(() => parseEnvProfileFrom(profil, mit(basis, { [feld]: wert })));
        expect(meldung, feld).toBe(`[config] ${feld} darf hier nicht gesetzt sein: ${grund}`);
        // Compose reicht nicht gesetzte Variablen leer durch.
        expect(
          fehler(() => parseEnvProfileFrom(profil, mit(basis, { [feld]: '' }))),
          feld,
        ).toBeNull();
      }
    },
  );

  it('kennt in der Kanzlei weder eine Verbindung mit BYPASSRLS noch das Redis des Portals; lokal gilt eine .env für alle', () => {
    expect(fremdeEnvFelder('web')).toEqual([
      'DATABASE_URL',
      'DATABASE_DRILL_URL',
      'REDIS_PORTAL_URL',
    ]);
    const wert = 'postgres://owner:pw@localhost:5432/taxtronik';
    for (const feld of [...fremdeEnvFelder('web'), 'POSTGRES_PASSWORD']) {
      // Lokal sperrt der Zugriffsschutz.
      expect(parseEnvProfileFrom('web', mit(WEB_DEV, { [feld]: wert }))).not.toHaveProperty(feld);
    }
  });

  it('nennt jede Verbindung mit einer anderen Datenbankrolle, ohne das Passwort', () => {
    const rollen = ['taxtronik', 'taxtronik_owner', 'taxtronik_drill', 'taxtronik_app'];
    for (const [profil, basis, feld, eigene] of [
      ['web', WEB_PROD, 'DATABASE_APP_URL', 'taxtronik_app'],
      ['portal', PORTAL_PROD, 'DATABASE_APP_URL', 'taxtronik_portal'],
      ['worker', WORKER_PROD, 'DATABASE_APP_URL', 'taxtronik_app'],
      ['worker', WORKER_PROD, 'DATABASE_URL', 'taxtronik_owner'],
      ['worker', WORKER_PROD, 'DATABASE_DRILL_URL', 'taxtronik_drill'],
    ] as const) {
      for (const rolle of [...rollen, 'taxtronik_portal']) {
        const url = `postgres://${rolle}:geheim@localhost:5432/taxtronik`;
        expect(
          fehler(() => parseEnvProfileFrom(profil, mit(basis, { [feld]: url }))),
          `${profil} ${feld} ${rolle}`,
        ).toBe(
          rolle === eigene
            ? null
            : `[config] ${feld} nennt die Datenbankrolle ${rolle}; dieser Prozess arbeitet dort als ${eigene}.`,
        );
      }
    }
  });

  it('verlangt in Produktion je Prozess die passende Rolle, sonst gilt „alle“', () => {
    for (const [profile, basis, rolle] of [
      ['web', WEB_PROD, 'kanzlei'],
      ['portal', PORTAL_PROD, 'portal'],
    ] as const) {
      const falsch = ['', 'alle', rolle === 'portal' ? 'kanzlei' : 'portal'];
      for (const wert of falsch) {
        expect(
          fehler(() => parseEnvProfileFrom(profile, mit(basis, { TAXTRONIK_PROZESS: wert }))),
          `${profile} ${wert}`,
        ).toMatch(new RegExp(`^\\[config\\] TAXTRONIK_PROZESS muss in Produktion „${rolle}“ sein`));
      }
    }
    expect(parseEnvProfileFrom('web', WEB_DEV).TAXTRONIK_PROZESS).toBe('alle');
  });

  it('verlangt im Build des Images keine Rolle; die übrigen Prüfungen gelten auch dort', () => {
    const image = mit(WEB_PROD, {
      TAXTRONIK_PROZESS: undefined,
      DATABASE_URL: 'postgresql://build:build@build/build',
    });
    const im = (phase: string, aenderung: NodeJS.ProcessEnv = {}) =>
      fehler(() => parseEnvProfileFrom('web', mit(image, { NEXT_PHASE: phase, ...aenderung })));

    expect(im('phase-production-build')).toBeNull();
    expect(im('phase-production-build', { S3_SECRET_KEY: 'seaweedfs12345' })).toMatch(
      /S3_SECRET_KEY/,
    );
    for (const phase of ['', 'phase-production-server', 'phase-export']) {
      expect(im(phase), phase).toMatch(/^\[config\] TAXTRONIK_PROZESS muss/);
      expect(im(phase, { TAXTRONIK_PROZESS: 'kanzlei' }), phase).toMatch(
        /^\[config\] DATABASE_URL darf hier nicht gesetzt sein/,
      );
    }
  });

  it('verlangt im Portal die eigene Adresse in NEXTAUTH_URL und PORTAL_PUBLIC_URL', () => {
    for (const aenderung of [
      { PORTAL_PUBLIC_URL: '' },
      { NEXTAUTH_URL: 'https://staff.example.de' },
      { NEXTAUTH_URL: 'https://portal.example.de:8443' },
    ]) {
      expect(fehler(() => parseEnvProfileFrom('portal', mit(PORTAL_PROD, aenderung)))).toBe(
        '[config] PORTAL_PUBLIC_URL und NEXTAUTH_URL müssen im Portalprozess beide die Adresse des Portals nennen.',
      );
    }
    expect(
      fehler(() =>
        parseEnvProfileFrom('portal', mit(PORTAL_PROD, { PORTAL_COOKIE_DOMAIN: 'example.de' })),
      ),
    ).toMatch(/^\[config\] PORTAL_COOKIE_DOMAIN muss der Host aus PORTAL_PUBLIC_URL sein/);
  });
});

describe('Worker-Profil', () => {
  it('startet ohne Web-Auth-Werte, ELSTER, Lizenz und NEXTAUTH_URL', () => {
    const env = parseEnvProfileFrom('worker', WORKER_PROD);

    expect(env.PORTAL_PUBLIC_URL).toBe('https://portal.example.de');
    expect(env.NEXTAUTH_URL).toBeUndefined();
    // Lokal liegt eine .env für alle Prozesse: Werte, die nur das Web prüft, stören dort nicht.
    const lokal = parseEnvProfileFrom(
      'worker',
      mit(WORKER_DEV, {
        NEXTAUTH_TRUST_HOST: 'true',
        TRUST_PROXY_HOPS: 'kein-hop',
        ELSTER_BRIDGE_URL: 'http://eric-bridge:8085',
      }),
    );
    for (const key of ['NEXTAUTH_TRUST_HOST', 'TRUST_PROXY_HOPS', 'ELSTER_BRIDGE_URL']) {
      expect(env).not.toHaveProperty(key);
      expect(lokal).not.toHaveProperty(key);
    }
    // Das Web-Profil verlangt die Web-Auth-Werte unverändert.
    expect(
      fehler(() => parseEnvProfileFrom('web', mit(WEB_PROD, { NEXTAUTH_TRUST_HOST: undefined }))),
    ).toMatch(/^\[config\] NEXTAUTH_TRUST_HOST muss in Produktion explizit `true` sein/);
  });

  it('verlangt eine Basis für Mandanten-Links (PORTAL_PUBLIC_URL oder NEXTAUTH_URL)', () => {
    const meldung =
      '[config] PORTAL_PUBLIC_URL oder NEXTAUTH_URL muss gesetzt sein: Basis der Mandanten-Links in versendeten Mails.';
    for (const basis of [WORKER_DEV, WORKER_PROD]) {
      expect(
        fehler(() => parseEnvProfileFrom('worker', mit(basis, { PORTAL_PUBLIC_URL: '' }))),
      ).toBe(meldung);
    }
    expect(
      parseEnvProfileFrom(
        'worker',
        mit(WORKER_PROD, {
          PORTAL_PUBLIC_URL: undefined,
          NEXTAUTH_URL: 'https://kanzlei.example.de',
        }),
      ).NEXTAUTH_URL,
    ).toBe('https://kanzlei.example.de');
  });

  it('verlangt die Drill-Verbindung in Produktion nur vom Worker (S-01)', () => {
    const meldung =
      '[config] DATABASE_DRILL_URL ist für den Worker in Produktion Pflicht: Der monatliche Restore-Drill legt seine Wegwerf-DB mit der Drill-Rolle taxtronik_drill an (die Owner-Verbindung hat kein CREATEDB).';
    expect(parseEnvProfileFrom('worker', WORKER_PROD).DATABASE_DRILL_URL).toBe(
      'postgres://drill:pw@localhost:5432/postgres',
    );
    for (const ohne of [{ DATABASE_DRILL_URL: undefined }, { DATABASE_DRILL_URL: '' }]) {
      expect(fehler(() => parseEnvProfileFrom('worker', mit(WORKER_PROD, ohne)))).toBe(meldung);
      // Die App führt keinen Drill aus.
      expect(fehler(() => parseEnvProfileFrom('web', mit(WEB_PROD, ohne)))).toBeNull();
      // Außerhalb von Produktion fällt der Drill auf DATABASE_URL zurück.
      expect(parseEnvProfileFrom('worker', mit(WORKER_DEV, ohne)).DATABASE_DRILL_URL).toBe(
        undefined,
      );
    }
  });

  it('verlangt in Produktion ein eigenes Redis des Portals (ADR 0019)', () => {
    const meldung =
      '[config] REDIS_PORTAL_URL muss für den Worker in Produktion auf ein eigenes Redis des Portals zeigen (ADR 0019).';
    for (const wert of [undefined, '', WORKER_PROD.REDIS_URL, `${WORKER_PROD.REDIS_URL}/5`]) {
      const env = { REDIS_PORTAL_URL: wert };
      expect(fehler(() => parseEnvProfileFrom('worker', mit(WORKER_PROD, env)))).toBe(meldung);
      expect(fehler(() => parseEnvProfileFrom('worker', mit(WORKER_DEV, env)))).toBeNull();
    }
  });

  it('braucht keine Prozessrolle; die Owner-Verbindung bleibt Pflicht', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(parseEnvProfileFrom('worker', WORKER_PROD)).not.toHaveProperty('TAXTRONIK_PROZESS');
    expect(
      fehler(() => parseEnvProfileFrom('worker', mit(WORKER_PROD, { DATABASE_URL: undefined }))),
    ).toMatch(/ENV-Validierung fehlgeschlagen/);
  });

  it('härtet Produktion mit denselben Prüfungen und Meldungen wie das Web', () => {
    const faelle: Array<[string, NodeJS.ProcessEnv]> = [
      ['AUTH_SECRET ist ein Dev-Default', { AUTH_SECRET: devDefaults.values.AUTH_SECRET[0] }],
      ['AUTH_SECRET wirkt wie ein Wörterbuchwert', { AUTH_SECRET: `password-${STARK}` }],
      ['S3_SECRET_KEY ist zu kurz', { S3_SECRET_KEY: 'kurz' }],
      ['NEXTAUTH_URL ohne HTTPS', { NEXTAUTH_URL: 'http://staff.example.de' }],
      ['PORTAL_PUBLIC_URL ohne HTTPS', { PORTAL_PUBLIC_URL: 'http://portal.example.de' }],
      ['n8n-Liefermodus test', { N8N_DELIVERY_MODE: 'test' }],
      ['Legacy-Callbacks ohne N8N_HMAC_SECRET', { N8N_LEGACY_CALLBACKS_ENABLED: 'true' }],
      ['RISK_LAYER_URL ohne Token', { RISK_LAYER_URL: 'http://risk-layer:8000' }],
      ['TCMS aktiv ohne Token', { TCMS_DEPLOYMENT: 'managed', TCMS_URL: 'http://tcms-api:3200' }],
      ['TCMS external ohne HTTPS', { ...tcmsEnv(), TCMS_DEPLOYMENT: 'external' }],
    ];
    for (const [fall, aenderung] of faelle) {
      const worker = fehler(() => parseEnvProfileFrom('worker', mit(WORKER_PROD, aenderung)));
      expect(worker, fall).toMatch(/^\[config\] /);
      expect(worker, fall).toBe(fehler(() => parseEnvProfileFrom('web', mit(WEB_PROD, aenderung))));
    }
  });
});

describe('CLI-Profile', () => {
  it('cli-secret-box braucht nur die Secret-Box-Schlüssel', () => {
    const source = { NODE_ENV: 'production', SECRET_BOX_KEY: BOX, SECRET_BOX_KEYRING: '' };
    expect(parseEnvProfileFrom('cli-secret-box', source)).toEqual({
      NODE_ENV: 'production',
      LOG_LEVEL: 'info',
      SECRET_BOX_KEY: BOX,
      SECRET_BOX_KEYRING: [],
    });
  });

  it('cli-betrieb liest die Owner-Verbindung und lehnt die vollständige .env nicht ab', () => {
    // Diese Werkzeuge laufen mit der vollständigen .env der Installation.
    const env = parseEnvProfileFrom('cli-betrieb', mit(WORKER_PROD, { POSTGRES_PASSWORD: 'x' }));
    expect(env.DATABASE_URL).toBe('postgres://owner:pw@localhost:5432/taxtronik');
    expect(env.S3_BUCKET_BACKUPS).toBe('backups');
    expect(env).not.toHaveProperty('SECRET_BOX_KEY');
  });

  it('cli-storage braucht nur Object-Store und Virenscanner; die Denylist gilt für alle Werte', () => {
    const source = {
      NODE_ENV: 'production',
      S3_ENDPOINT: 'http://localhost:8333',
      S3_ACCESS_KEY: 'prod-storage-access-key',
      S3_SECRET_KEY: 'prod-storage-secret-with-at-least-thirty-two-chars',
    };
    expect(parseEnvProfileFrom('cli-storage', source)).toMatchObject({
      S3_BUCKET_GOBD: 'gobd',
      CLAMAV_HOST: 'localhost',
      CLAMAV_PORT: 3310,
    });
    expect(
      fehler(() => parseEnvProfileFrom('cli-storage', { ...source, S3_SECRET_KEY: 'kurz' })),
    ).toBe('[config] S3_SECRET_KEY ist in Produktion Pflicht mit mindestens 32 Zeichen.');
    // Profilfremde Werte prüft die Denylist roh aus der Prozess-ENV, wie zuvor.
    expect(
      fehler(() =>
        parseEnvProfileFrom('cli-storage', {
          ...source,
          POSTGRES_PASSWORD: devDefaults.values.POSTGRES_PASSWORD[0],
        }),
      ),
    ).toMatch(/^\[config\] POSTGRES_PASSWORD ist auf einen bekannten Dev-Default-Wert gesetzt\./);
  });

  it('meldet Schemafehler nur für die Felder des Profils, im bisherigen Format', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(
      fehler(() =>
        parseEnvProfileFrom('cli-storage', {
          S3_ACCESS_KEY: 'k',
          S3_SECRET_KEY: 's',
          SMTP_PORT: 'x',
        }),
      ),
    ).toBe('ENV-Validierung fehlgeschlagen — siehe Konsole.');
    expect(error.mock.calls).toEqual([
      [
        '[config] ENV-Validierung fehlgeschlagen:\n  - S3_ENDPOINT: Invalid input: expected string, received undefined',
      ],
    ]);
  });
});

describe('Profilwahl und Zugriffsschutz (./env.ts)', () => {
  beforeEach(() => {
    vi.resetModules();
  });

  it('validiert ohne Wahl das Web-Profil und sperrt die Owner-Verbindung', async () => {
    process.env = { ...WEB_DEV, DATABASE_URL: 'postgres://owner:pw@localhost:5432/taxtronik' };
    const config = await import('../env');
    expect(config.env.NEXTAUTH_URL).toBe('http://localhost:3000');
    expect(config.env.TRUST_PROXY_HOPS).toBe(1);
    expect(config.portalBaseUrl).toBe('http://localhost:3000');
    expect(() => Reflect.get(config.env, 'DATABASE_URL')).toThrow(
      /^\[config\] DATABASE_URL gehört nicht zum ENV-Profil „web“/,
    );
  });

  it('wählt für den Next-Prozess mit TAXTRONIK_PROZESS=portal das Portalprofil', async () => {
    process.env = { ...PORTAL_PROD };
    const config = await import('../env');
    expect(config.portalBaseUrl).toBe('https://portal.example.de');
    expect(config.riskLayerConfig).toBeNull();
    expect(() => config.env.SECRET_BOX_KEY).toThrow(
      /^\[config\] SECRET_BOX_KEY gehört nicht zum ENV-Profil „portal“/,
    );

    vi.resetModules();
    process.env = { ...PORTAL_PROD, SECRET_BOX_KEY: BOX };
    await expect(import('../env')).rejects.toThrow(/SECRET_BOX_KEY darf hier nicht gesetzt sein/);
  });

  it('die Wahl eines Einstiegs geht TAXTRONIK_PROZESS vor', async () => {
    process.env = { ...WORKER_DEV, TAXTRONIK_PROZESS: 'portal' };
    await import('../profiles/worker');
    const config = await import('../env');
    expect(config.env.SMTP_HOST).toBe('localhost');
  });

  it('validiert nach Wahl des Worker-Profils nur dessen Teile und sperrt Web-Felder', async () => {
    process.env = {
      ...WORKER_DEV,
      RISK_LAYER_URL: 'http://risk-layer:8000/',
      RISK_LAYER_TOKEN: 'r'.repeat(32),
      ELSTER_BRIDGE_URL: 'http://eric-bridge:8085',
      ELSTER_BRIDGE_TOKEN: 'e'.repeat(16),
    };
    await import('../profiles/worker');
    const config = await import('../env');

    expect(config.env.SMTP_HOST).toBe('localhost');
    expect(config.env.NEXTAUTH_URL).toBeUndefined();
    expect(config.portalBaseUrl).toBe('http://localhost:3001');
    expect(config.riskLayerConfig).toEqual({
      url: 'http://risk-layer:8000',
      token: 'r'.repeat(32),
    });
    for (const key of [
      'NEXTAUTH_TRUST_HOST',
      'STAFF_COOKIE_DOMAIN',
      'ELSTER_BRIDGE_URL',
    ] as const) {
      expect(() => config.env[key]).toThrow(
        `[config] ${key} gehört nicht zum ENV-Profil „worker“ dieses Prozesses (packages/config/src/env-schema.ts).`,
      );
    }
  });

  it('CLI-Profil: nur eigene Felder, keine Mandanten-Links', async () => {
    process.env = { NODE_ENV: 'production', SECRET_BOX_KEY: BOX };
    await import('../profiles/cli-secret-box');
    const config = await import('../env');

    expect(config.env.SECRET_BOX_KEY).toBe(BOX);
    expect(config.env.SECRET_BOX_KEYRING).toEqual([]);
    expect(config.portalBaseUrl).toBe('');
    expect(config.riskLayerConfig).toBeNull();
    expect(() => config.env.AUTH_SECRET).toThrow(
      /^\[config\] AUTH_SECRET gehört nicht zum ENV-Profil „cli-secret-box“/,
    );
  });

  it('verweigert eine andere Profilwahl, nachdem die ENV validiert ist', async () => {
    process.env = { ...WEB_DEV };
    const { selectEnvProfile } = await import('../profile');
    await import('../env');
    expect(() => selectEnvProfile('worker')).toThrow(
      '[config] ENV wurde bereits für das Profil „web“ validiert. Das Profil „worker“ muss vor jedem anderen Import gewählt werden (erster Import des Einstiegsmoduls).',
    );
    expect(() => selectEnvProfile('web')).not.toThrow();
  });
});

describe('Lazy-Getter für Pakete', () => {
  const TOKEN = 't'.repeat(32);
  const OPERATOR = 'o'.repeat(32);

  it('getLesedienstUrl liest beim Aufruf nur die eigene Adresse', () => {
    expect(getLesedienstUrl({})).toBe('http://localhost:3400');
    expect(getLesedienstUrl({ LESEDIENST_URL: 'http://lesedienst:3400' })).toBe(
      'http://lesedienst:3400',
    );
    expect(fehler(() => getLesedienstUrl({ LESEDIENST_URL: 'https://extern.example' }))).toMatch(
      /ENV-Validierung fehlgeschlagen/,
    );
  });

  it('getRiskLayerConfig liest beim Aufruf nur den Risk-Layer-Teil', () => {
    expect(getRiskLayerConfig({})).toBeNull();
    expect(getRiskLayerConfig({ RISK_LAYER_URL: 'http://risk-layer:8000/' })).toBeNull();
    expect(
      getRiskLayerConfig({
        RISK_LAYER_URL: 'http://risk-layer:8000/',
        RISK_LAYER_TOKEN: TOKEN,
        RISK_LAYER_OPERATOR_TOKEN: OPERATOR,
      }),
    ).toEqual({ url: 'http://risk-layer:8000', token: TOKEN, operatorToken: OPERATOR });
    expect(fehler(() => getRiskLayerConfig({ RISK_LAYER_OPERATOR_TOKEN: OPERATOR }))).toMatch(
      /^\[config\] RISK_LAYER_OPERATOR_TOKEN gesetzt, aber die Risk-Layer-Basiskonfiguration/,
    );
    expect(
      fehler(() =>
        getRiskLayerConfig({
          RISK_LAYER_URL: 'http://risk-layer:8000',
          RISK_LAYER_TOKEN: TOKEN,
          RISK_LAYER_OPERATOR_TOKEN: TOKEN,
        }),
      ),
    ).toBe('[config] RISK_LAYER_OPERATOR_TOKEN muss sich von RISK_LAYER_TOKEN unterscheiden.');

    process.env = { RISK_LAYER_URL: 'http://risk-layer:8000', RISK_LAYER_TOKEN: TOKEN };
    expect(getRiskLayerConfig()).toEqual({ url: 'http://risk-layer:8000', token: TOKEN });
  });

  it('getElsterConfig liest beim Aufruf nur den ELSTER-Teil', () => {
    expect(getElsterConfig({ ELSTER_BRIDGE_URL: 'http://eric-bridge:8085/' })).toBeNull();
    process.env = {
      ELSTER_BRIDGE_URL: 'http://eric-bridge:8085/',
      ELSTER_BRIDGE_TOKEN: 'e'.repeat(16),
    };
    expect(getElsterConfig()).toEqual({ url: 'http://eric-bridge:8085', token: 'e'.repeat(16) });

    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(fehler(() => getElsterConfig({ ELSTER_BRIDGE_URL: 'kein-url' }))).toBe(
      'ENV-Validierung fehlgeschlagen — siehe Konsole.',
    );
    expect(String(error.mock.calls[0]?.[0])).toContain('  - ELSTER_BRIDGE_URL: ');
  });
});

describe('TCMS-Konfiguration (TCMS Stufe 2)', () => {
  /** Schemafehler: generische Meldung, Feld und Grund nur auf der Konsole. */
  function schemaFehler(source: NodeJS.ProcessEnv): string {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(fehler(() => getTcmsConfig(source))).toBe(
      'ENV-Validierung fehlgeschlagen — siehe Konsole.',
    );
    const ausgabe = error.mock.calls.map((c) => String(c[0])).join('\n');
    error.mockRestore();
    return ausgabe;
  }

  it('ist ohne Angabe deaktiviert (null), auch mit leerem Wert', () => {
    expect(getTcmsConfig({})).toBeNull();
    expect(getTcmsConfig({ TCMS_DEPLOYMENT: '' })).toBeNull();
    expect(getTcmsConfig({ TCMS_DEPLOYMENT: 'disabled' })).toBeNull();
    expect(schemaFehler({ TCMS_DEPLOYMENT: 'an' })).toContain('TCMS_DEPLOYMENT');
  });

  it('liefert bei managed/external URL, kid und den geladenen Ed25519-Schlüssel', () => {
    const config = getTcmsConfig(tcmsEnv({ TCMS_URL: 'http://tcms-api:3200/' }))!;
    expect(config.deployment).toBe('managed');
    expect(config.url).toBe('http://tcms-api:3200');
    expect(config.actorKeyId).toBe('kk-2026-10-19');
    expect(config.actorPrivateKey.type).toBe('private');
    expect(config.actorPrivateKey.asymmetricKeyType).toBe('ed25519');
    expect(config.serviceToken).toBe(TCMS_TOKEN);
    expect(Object.isFrozen(config)).toBe(true);
    expect(getTcmsConfig(tcmsEnv({ TCMS_DEPLOYMENT: 'external' }))?.deployment).toBe('external');
  });

  it('zeigt Token und Schlüssel weder in JSON noch in console.log/inspect', () => {
    const config = getTcmsConfig(tcmsEnv())!;
    const ausgaben = [JSON.stringify(config), inspect(config, { depth: 5 }), String(config)];
    for (const ausgabe of ausgaben) {
      expect(ausgabe).not.toContain(TCMS_TOKEN);
      expect(ausgabe).not.toContain(TCMS_SCHLUESSEL);
    }
    expect(Object.keys(config)).not.toContain('serviceToken');
  });

  it('verlangt bei managed/external alle Werte und nennt die fehlenden', () => {
    for (const deployment of ['managed', 'external']) {
      for (const key of [
        'TCMS_URL',
        'TCMS_SERVICE_TOKEN',
        'TCMS_ACTOR_PRIVATE_KEY',
        'TCMS_ACTOR_KEY_ID',
      ]) {
        const meldung = fehler(() =>
          getTcmsConfig(tcmsEnv({ TCMS_DEPLOYMENT: deployment, [key]: '' })),
        );
        expect(meldung, `${deployment} ohne ${key}`).toBe(
          `[config] TCMS_DEPLOYMENT managed/external verlangt ${key} (nicht gesetzt).`,
        );
      }
    }
  });

  it('prüft das Dienst-Token wie der Dienst und nennt nie den Wert', () => {
    const faelle: Array<[string, string]> = [
      [TCMS_TOKEN.slice(0, 31), 'kürzer als 32 Zeichen'],
      [`${TCMS_TOKEN}${'x'.repeat(512)}`, 'länger als 512 Zeichen'],
      [`${TCMS_TOKEN}%`, 'enthält Zeichen außerhalb'],
      [`${TCMS_TOKEN}==a`, 'enthält Zeichen außerhalb'],
      [`replace-me-${TCMS_TOKEN}`, 'ist ein Platzhalter'],
      ['bitte-durch-einen-zufaelligen-dienst-token-ersetzen', 'ist ein Platzhalter'],
      ['abcdefgabcdefgabcdefgabcdefgabcdefg', 'hat zu wenige verschiedene Zeichen'],
    ];
    for (const [token, grund] of faelle) {
      const ausgabe = schemaFehler(tcmsEnv({ TCMS_SERVICE_TOKEN: token }));
      expect(ausgabe, grund).toContain(`TCMS_SERVICE_TOKEN: ${grund}`);
      expect(ausgabe, grund).not.toContain(token);
    }
  });

  it('verlangt einen privaten Ed25519-Schlüssel (PKCS#8, base64) und nennt nie den Wert', () => {
    const rsa = generateKeyPairSync('rsa', { modulusLength: 1024 })
      .privateKey.export({ format: 'der', type: 'pkcs8' })
      .toString('base64');
    const x25519 = generateKeyPairSync('x25519')
      .privateKey.export({ format: 'der', type: 'pkcs8' })
      .toString('base64');
    const oeffentlich = generateKeyPairSync('ed25519')
      .publicKey.export({ format: 'der', type: 'spki' })
      .toString('base64');
    const faelle: Array<[string, string]> = [
      [rsa, 'kein Ed25519-Schlüssel'],
      [x25519, 'kein Ed25519-Schlüssel'],
      [oeffentlich, 'kein PKCS8-DER'],
      [`${TCMS_SCHLUESSEL.slice(0, -2)}*=`, 'kein kanonisches base64'],
    ];
    for (const [schluessel, grund] of faelle) {
      const ausgabe = schemaFehler(tcmsEnv({ TCMS_ACTOR_PRIVATE_KEY: schluessel }));
      expect(ausgabe, grund).toContain(`TCMS_ACTOR_PRIVATE_KEY: ${grund}`);
      expect(ausgabe, grund).not.toContain(schluessel.slice(0, 40));
    }
  });

  it('verlangt eine kid im Format der Schlüsselliste des Dienstes', () => {
    for (const kid of ['kid mit leerzeichen', 'k'.repeat(65), 'kid=1', 'ä']) {
      expect(schemaFehler(tcmsEnv({ TCMS_ACTOR_KEY_ID: kid })), kid).toContain(
        'TCMS_ACTOR_KEY_ID: muss aus 1–64 Zeichen',
      );
    }
    expect(getTcmsConfig(tcmsEnv({ TCMS_ACTOR_KEY_ID: 'kk-2026.10_A' }))?.actorKeyId).toBe(
      'kk-2026.10_A',
    );
  });

  it('erlaubt in TCMS_URL nur Schema, Host und Port über http(s)', () => {
    const faelle: Array<[string, string]> = [
      ['kein-url', 'ist keine URL'],
      ['ftp://tcms-api:3200', 'muss http:// oder https:// verwenden'],
      ['http://kk:geheimes-passwort@tcms-api:3200', 'darf keine Zugangsdaten enthalten'],
      ['http://tcms-api:3200/?token=abc', 'darf keine Query und kein Fragment enthalten'],
      ['http://tcms-api:3200/#x', 'darf keine Query und kein Fragment enthalten'],
      ['http://tcms-api:3200/tcms', 'darf nur Schema, Host und Port enthalten'],
    ];
    for (const [url, grund] of faelle) {
      const ausgabe = schemaFehler(tcmsEnv({ TCMS_URL: url }));
      expect(ausgabe, url).toContain(`TCMS_URL: ${grund}`);
      expect(ausgabe, url).not.toContain('geheimes-passwort');
    }
  });

  it('verlangt in Produktion HTTPS, außer managed zum Compose-Dienst', () => {
    const prod = (aenderung: NodeJS.ProcessEnv) =>
      fehler(() => getTcmsConfig(tcmsEnv({ NODE_ENV: 'production', ...aenderung })));
    expect(prod({})).toBeNull();
    expect(prod({ TCMS_URL: 'https://tcms.intern.example' })).toBeNull();
    expect(prod({ TCMS_DEPLOYMENT: 'external', TCMS_URL: 'https://tcms.intern.example' })).toBe(
      null,
    );
    expect(prod({ TCMS_DEPLOYMENT: 'external' })).toBe(
      '[config] TCMS_URL muss bei TCMS_DEPLOYMENT=external in Produktion https:// verwenden.',
    );
    const nurCompose =
      '[config] TCMS_URL: http:// ist in Produktion nur zum verwalteten Compose-Dienst tcms-api:3200 erlaubt, sonst https://.';
    expect(prod({ TCMS_URL: 'http://tcms-api:3201' })).toBe(nurCompose);
    expect(prod({ TCMS_URL: 'http://tcms.intern.example:3200' })).toBe(nurCompose);
    expect(prod({ TCMS_URL: 'http://tcms-api' })).toBe(nurCompose);
    // Außerhalb von Produktion (Entwicklung, Vertragstest) ist http überall erlaubt.
    expect(
      getTcmsConfig(tcmsEnv({ TCMS_DEPLOYMENT: 'external', TCMS_URL: 'http://127.0.0.1:4100' }))
        ?.url,
    ).toBe('http://127.0.0.1:4100');
  });

  it('prüft dieselben Regeln beim Start von Web und Worker', () => {
    expect(parseEnvProfileFrom('web', mit(WEB_PROD, tcmsEnv())).TCMS_DEPLOYMENT).toBe('managed');
    expect(parseEnvProfileFrom('worker', mit(WORKER_PROD, tcmsEnv())).TCMS_DEPLOYMENT).toBe(
      'managed',
    );
    expect(parseEnvProfileFrom('web', WEB_DEV).TCMS_DEPLOYMENT).toBe('disabled');
    for (const profile of ['web', 'worker'] as const) {
      const basis = profile === 'web' ? WEB_DEV : WORKER_DEV;
      expect(
        fehler(() => parseEnvProfileFrom(profile, mit(basis, { TCMS_DEPLOYMENT: 'external' }))),
        profile,
      ).toMatch(/^\[config\] TCMS_DEPLOYMENT managed\/external verlangt TCMS_URL, /);
    }
  });
});
