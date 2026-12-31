// =============================================================================
// fibu-Konfiguration (F5, ADR 0016): FIBU_DEPLOYMENT wie TCMS_DEPLOYMENT,
// Pflichtwerte bei managed/external, HTTPS in Produktion außer zum
// Compose-Dienst, Formatregeln für Token, Schlüssel und kid, Geheimnisse als
// Wert oder als Datei (`…_FILE`, Compose-Secret), nie Werte in Meldungen.
// Fachkatalog: FIBU-DIENST-001
// =============================================================================

import { generateKeyPairSync, randomBytes } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { inspect } from 'node:util';
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import {
  ENV_PROFILES,
  FIBU_COMPOSE_DIENST,
  FIBU_COMPOSE_PORT,
  checkEnvProfileFrom,
  getFibuConfig,
  parseEnvProfileFrom,
} from '../env-schema';

const STARK = 'a-securely-generated-secret-of-at-least-32-chars';

// Schlüssel und Token entstehen je Lauf, nichts davon steht im Repo.
const SCHLUESSEL = generateKeyPairSync('ed25519')
  .privateKey.export({ format: 'der', type: 'pkcs8' })
  .toString('base64');
const TOKEN = randomBytes(32).toString('base64url');

const ORDNER = mkdtempSync(join(tmpdir(), 'fibu-config-'));
let laufendeNummer = 0;
/** Geheimnisdatei wie ein Compose-Secret (Inhalt, optional mit Zeilenende). */
function datei(inhalt: string): string {
  const pfad = join(ORDNER, `geheimnis-${++laufendeNummer}`);
  writeFileSync(pfad, inhalt, { mode: 0o600 });
  return pfad;
}

afterAll(() => rmSync(ORDNER, { recursive: true, force: true }));
afterEach(() => vi.restoreAllMocks());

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

/** Vollständige fibu-Konfiguration (managed, Compose-Dienst) plus Änderungen. */
function fibuEnv(aenderung: NodeJS.ProcessEnv = {}): NodeJS.ProcessEnv {
  return mit(
    {
      FIBU_DEPLOYMENT: 'managed',
      FIBU_URL: `http://${FIBU_COMPOSE_DIENST}:${FIBU_COMPOSE_PORT}`,
      FIBU_SERVICE_TOKEN: TOKEN,
      FIBU_ACTOR_PRIVATE_KEY: SCHLUESSEL,
      FIBU_ACTOR_KEY_ID: 'kk-2026-12-16',
    },
    aenderung,
  );
}

/** Schemafehler: generische Meldung, Feld und Grund nur auf der Konsole. */
function schemaFehler(source: NodeJS.ProcessEnv): string {
  const error = vi.spyOn(console, 'error').mockImplementation(() => {});
  expect(fehler(() => getFibuConfig(source))).toBe(
    'ENV-Validierung fehlgeschlagen — siehe Konsole.',
  );
  const ausgabe = error.mock.calls.map((c) => String(c[0])).join('\n');
  error.mockRestore();
  return ausgabe;
}

const WEB_DEV: NodeJS.ProcessEnv = {
  NODE_ENV: 'development',
  DATABASE_APP_URL: 'postgres://app:pw@localhost:5432/taxtronik',
  REDIS_URL: 'redis://localhost:6379',
  AUTH_SECRET: STARK,
  SECRET_BOX_KEY: `box-${STARK}`,
  NEXTAUTH_URL: 'http://localhost:3000',
  S3_ENDPOINT: 'http://localhost:9000',
  S3_ACCESS_KEY: 'seaweedfs',
  S3_SECRET_KEY: 'seaweedfs12345',
  SMTP_HOST: 'localhost',
  SMTP_PORT: '1025',
  SMTP_FROM: 'noreply@taxtronik.local',
};
const WORKER_DEV = mit(WEB_DEV, {
  DATABASE_URL: 'postgres://owner:pw@localhost:5432/taxtronik',
  NEXTAUTH_URL: undefined,
  PORTAL_PUBLIC_URL: 'http://localhost:3001/',
});

describe('fibu-Konfiguration (F5)', () => {
  it('gehört zu Kanzlei, Portal und Worker, nicht zu den CLI-Profilen', () => {
    for (const profile of ['web', 'portal', 'worker'] as const) {
      expect(ENV_PROFILES[profile]).toContain('fibu');
    }
    for (const profile of ['cli-secret-box', 'cli-storage', 'cli-betrieb'] as const) {
      expect(ENV_PROFILES[profile]).not.toContain('fibu');
    }
  });

  it('ist ohne Angabe deaktiviert (null), auch mit leerem Wert', () => {
    expect(getFibuConfig({})).toBeNull();
    expect(getFibuConfig({ FIBU_DEPLOYMENT: '' })).toBeNull();
    expect(getFibuConfig({ FIBU_DEPLOYMENT: 'disabled' })).toBeNull();
    // Deaktiviert: Restwerte stören nicht, sofern ihr Format stimmt.
    expect(getFibuConfig(fibuEnv({ FIBU_DEPLOYMENT: 'disabled' }))).toBeNull();
    expect(schemaFehler({ FIBU_DEPLOYMENT: 'an' })).toContain('FIBU_DEPLOYMENT');
  });

  it('liefert bei managed/external URL, kid und den geladenen Ed25519-Schlüssel', () => {
    const config = getFibuConfig(fibuEnv({ FIBU_URL: 'http://fibu-api:3300/' }))!;
    expect(config.deployment).toBe('managed');
    expect(config.url).toBe('http://fibu-api:3300');
    expect(config.actorKeyId).toBe('kk-2026-12-16');
    expect(config.actorPrivateKey.type).toBe('private');
    expect(config.actorPrivateKey.asymmetricKeyType).toBe('ed25519');
    expect(config.serviceToken).toBe(TOKEN);
    expect(Object.isFrozen(config)).toBe(true);
    expect(getFibuConfig(fibuEnv({ FIBU_DEPLOYMENT: 'external' }))?.deployment).toBe('external');
  });

  it('zeigt Token und Schlüssel weder in JSON noch in console.log/inspect', () => {
    const config = getFibuConfig(fibuEnv())!;
    for (const ausgabe of [JSON.stringify(config), inspect(config, { depth: 5 }), String(config)]) {
      expect(ausgabe).not.toContain(TOKEN);
      expect(ausgabe).not.toContain(SCHLUESSEL);
    }
    expect(Object.keys(config)).not.toContain('serviceToken');
  });

  it('verlangt bei managed/external alle Werte und nennt die fehlenden', () => {
    for (const deployment of ['managed', 'external']) {
      for (const [key, genannt] of [
        ['FIBU_URL', 'FIBU_URL'],
        ['FIBU_SERVICE_TOKEN', 'FIBU_SERVICE_TOKEN (oder FIBU_SERVICE_TOKEN_FILE)'],
        ['FIBU_ACTOR_PRIVATE_KEY', 'FIBU_ACTOR_PRIVATE_KEY (oder FIBU_ACTOR_PRIVATE_KEY_FILE)'],
        ['FIBU_ACTOR_KEY_ID', 'FIBU_ACTOR_KEY_ID'],
      ] as const) {
        expect(
          fehler(() => getFibuConfig(fibuEnv({ FIBU_DEPLOYMENT: deployment, [key]: '' }))),
          `${deployment} ohne ${key}`,
        ).toBe(`[config] FIBU_DEPLOYMENT managed/external verlangt ${genannt} (nicht gesetzt).`);
      }
    }
  });

  it('prüft das Dienst-Token mit den Regeln des Tax-CMS-Musters und nennt nie den Wert', () => {
    const faelle: Array<[string, string]> = [
      [TOKEN.slice(0, 31), 'kürzer als 32 Zeichen'],
      [`${TOKEN}${'x'.repeat(512)}`, 'länger als 512 Zeichen'],
      [`${TOKEN}%`, 'enthält Zeichen außerhalb'],
      [`replace-me-${TOKEN}`, 'ist ein Platzhalter'],
      ['abcdefgabcdefgabcdefgabcdefgabcdefg', 'hat zu wenige verschiedene Zeichen'],
    ];
    for (const [token, grund] of faelle) {
      const ausgabe = schemaFehler(fibuEnv({ FIBU_SERVICE_TOKEN: token }));
      expect(ausgabe, grund).toContain(`FIBU_SERVICE_TOKEN: ${grund}`);
      expect(ausgabe, grund).not.toContain(token);
    }
  });

  it('verlangt einen privaten Ed25519-Schlüssel und eine kid im Format des Dienstes', () => {
    const oeffentlich = generateKeyPairSync('ed25519')
      .publicKey.export({ format: 'der', type: 'spki' })
      .toString('base64');
    const ausgabe = schemaFehler(fibuEnv({ FIBU_ACTOR_PRIVATE_KEY: oeffentlich }));
    expect(ausgabe).toContain('FIBU_ACTOR_PRIVATE_KEY: kein PKCS8-DER');
    expect(ausgabe).not.toContain(oeffentlich.slice(0, 40));
    for (const kid of ['kid mit leerzeichen', 'k'.repeat(65), 'ä']) {
      expect(schemaFehler(fibuEnv({ FIBU_ACTOR_KEY_ID: kid })), kid).toContain(
        'FIBU_ACTOR_KEY_ID: muss aus 1–64 Zeichen',
      );
    }
  });

  it('erlaubt in FIBU_URL nur Schema, Host und Port über http(s)', () => {
    const faelle: Array<[string, string]> = [
      ['kein-url', 'ist keine URL'],
      ['ftp://fibu-api:3300', 'muss http:// oder https:// verwenden'],
      ['http://kk:geheimes-passwort@fibu-api:3300', 'darf keine Zugangsdaten enthalten'],
      ['http://fibu-api:3300/?token=abc', 'darf keine Query und kein Fragment enthalten'],
      ['http://fibu-api:3300/fibu', 'darf nur Schema, Host und Port enthalten'],
    ];
    for (const [url, grund] of faelle) {
      const ausgabe = schemaFehler(fibuEnv({ FIBU_URL: url }));
      expect(ausgabe, url).toContain(`FIBU_URL: ${grund}`);
      expect(ausgabe, url).not.toContain('geheimes-passwort');
    }
  });

  it('verlangt in Produktion HTTPS, außer managed zum Compose-Dienst', () => {
    const prod = (aenderung: NodeJS.ProcessEnv) =>
      fehler(() => getFibuConfig(fibuEnv({ NODE_ENV: 'production', ...aenderung })));
    expect(prod({})).toBeNull();
    expect(prod({ FIBU_URL: 'https://fibu.intern.example' })).toBeNull();
    expect(prod({ FIBU_DEPLOYMENT: 'external', FIBU_URL: 'https://fibu.intern.example' })).toBe(
      null,
    );
    expect(prod({ FIBU_DEPLOYMENT: 'external' })).toBe(
      '[config] FIBU_URL muss bei FIBU_DEPLOYMENT=external in Produktion https:// verwenden.',
    );
    const nurCompose =
      '[config] FIBU_URL: http:// ist in Produktion nur zum verwalteten Compose-Dienst fibu-api:3300 erlaubt, sonst https://.';
    expect(prod({ FIBU_URL: 'http://fibu-api:3301' })).toBe(nurCompose);
    expect(prod({ FIBU_URL: 'http://fibu.intern.example:3300' })).toBe(nurCompose);
    expect(prod({ FIBU_URL: 'http://tcms-api:3200' })).toBe(nurCompose);
    // Außerhalb von Produktion (Entwicklung, Vertragstest) ist http überall erlaubt.
    expect(
      getFibuConfig(fibuEnv({ FIBU_DEPLOYMENT: 'external', FIBU_URL: 'http://127.0.0.1:4300' }))
        ?.url,
    ).toBe('http://127.0.0.1:4300');
  });

  describe('Geheimnisse als Datei (Compose-Secret, …_FILE)', () => {
    it('liest Token und Schlüssel aus Dateien, auch mit Zeilenende', () => {
      const config = getFibuConfig(
        fibuEnv({
          FIBU_SERVICE_TOKEN: undefined,
          FIBU_SERVICE_TOKEN_FILE: datei(`${TOKEN}\n`),
          FIBU_ACTOR_PRIVATE_KEY: undefined,
          FIBU_ACTOR_PRIVATE_KEY_FILE: datei(SCHLUESSEL),
        }),
      )!;
      expect(config.serviceToken).toBe(TOKEN);
      expect(config.actorPrivateKey.asymmetricKeyType).toBe('ed25519');
    });

    it('lässt nur eines von Wert und Datei zu', () => {
      expect(fehler(() => getFibuConfig(fibuEnv({ FIBU_SERVICE_TOKEN_FILE: datei(TOKEN) })))).toBe(
        '[config] FIBU_SERVICE_TOKEN und FIBU_SERVICE_TOKEN_FILE sind beide gesetzt; nur eines angeben.',
      );
    });

    it('prüft den Inhalt wie den Wert und nennt weder Inhalt noch Pfad', () => {
      const kurz = TOKEN.slice(0, 20);
      const pfad = datei(kurz);
      const meldung = fehler(() =>
        getFibuConfig(fibuEnv({ FIBU_SERVICE_TOKEN: undefined, FIBU_SERVICE_TOKEN_FILE: pfad })),
      );
      expect(meldung).toBe('[config] FIBU_SERVICE_TOKEN_FILE: Inhalt kürzer als 32 Zeichen.');
      expect(meldung).not.toContain(kurz);
      expect(meldung).not.toContain(pfad);

      const rsa = generateKeyPairSync('rsa', { modulusLength: 1024 })
        .privateKey.export({ format: 'der', type: 'pkcs8' })
        .toString('base64');
      expect(
        fehler(() =>
          getFibuConfig(
            fibuEnv({ FIBU_ACTOR_PRIVATE_KEY: undefined, FIBU_ACTOR_PRIVATE_KEY_FILE: datei(rsa) }),
          ),
        ),
      ).toBe('[config] FIBU_ACTOR_PRIVATE_KEY_FILE: Inhalt kein Ed25519-Schlüssel.');
      expect(
        fehler(() =>
          getFibuConfig(
            fibuEnv({ FIBU_SERVICE_TOKEN: undefined, FIBU_SERVICE_TOKEN_FILE: datei('\n') }),
          ),
        ),
      ).toBe('[config] FIBU_SERVICE_TOKEN_FILE: Inhalt ist leer.');
    });

    it('meldet eine fehlende Datei ohne Pfad und verlangt absolute Pfade', () => {
      const fehlt = join(ORDNER, 'gibt-es-nicht');
      const meldung = fehler(() =>
        getFibuConfig(fibuEnv({ FIBU_SERVICE_TOKEN: undefined, FIBU_SERVICE_TOKEN_FILE: fehlt })),
      );
      expect(meldung).toBe('[config] FIBU_SERVICE_TOKEN_FILE ist nicht lesbar.');
      expect(
        schemaFehler(
          fibuEnv({ FIBU_SERVICE_TOKEN: undefined, FIBU_SERVICE_TOKEN_FILE: 'relativ' }),
        ),
      ).toContain('FIBU_SERVICE_TOKEN_FILE: muss ein absoluter Dateipfad sein');
    });
  });

  it('prüft dieselben Regeln beim Start von Web und Worker und in der Befundliste', () => {
    for (const [profile, basis] of [
      ['web', WEB_DEV],
      ['worker', WORKER_DEV],
    ] as const) {
      expect(parseEnvProfileFrom(profile, mit(basis, fibuEnv())).FIBU_DEPLOYMENT).toBe('managed');
      expect(parseEnvProfileFrom(profile, basis).FIBU_DEPLOYMENT).toBe('disabled');
      expect(
        fehler(() => parseEnvProfileFrom(profile, mit(basis, { FIBU_DEPLOYMENT: 'external' }))),
        profile,
      ).toMatch(/^\[config\] FIBU_DEPLOYMENT managed\/external verlangt FIBU_URL, /);
      expect(
        checkEnvProfileFrom(profile, mit(basis, fibuEnv({ FIBU_SERVICE_TOKEN: undefined }))).errors,
      ).toEqual([
        '[config] FIBU_DEPLOYMENT managed/external verlangt FIBU_SERVICE_TOKEN (oder FIBU_SERVICE_TOKEN_FILE) (nicht gesetzt).',
      ]);
    }
  });
});
