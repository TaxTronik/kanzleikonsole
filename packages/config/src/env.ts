// =============================================================================
// taxtronik — validierte ENV des Prozesses (Zod)
//
// Wird beim ersten Import dieses Moduls geladen und validiert. Bei Fehlern:
// Crash beim Start mit klarer Fehlermeldung. Niemals stillschweigend
// Defaults für Secrets verwenden.
//
// Validiert wird das Profil des Prozesses (./profile.ts): `web` oder `portal`
// (Next.js), `worker` oder ein CLI-Profil. Schema-Teile, Profile und
// Produktions-Prüfungen stehen in ./env-schema.ts. Der Zugriff auf ein Feld, das
// nur andere Prozesse brauchen, wirft.
// =============================================================================

import {
  envProfileHasPart,
  fremdeEnvFelder,
  n8nDeliveryModeOf,
  parseEnvProfileFrom,
  riskLayerConfigOf,
  type Env,
  type EnvProfileName,
  type N8nDeliveryMode,
  type RiskLayerConfig,
} from './env-schema';
import { markEnvLoaded, selectedEnvProfile } from './profile';

export type {
  Env,
  EnvPartName,
  EnvProfileName,
  N8nDeliveryMode,
  ProfileEnv,
  RiskLayerConfig,
  WorkerEnv,
} from './env-schema';
export { parseEnvProfileFrom } from './env-schema';

/**
 * Exportiert für Unit-Tests (Audit Round 15): die Dev-Default-Denylist und
 * Cross-Field-Validierung dürfen nicht ungetestet bleiben. Test-Code ruft
 * `parseEnvFrom(env)` mit einer kontrollierten Pseudo-ENV statt globalem
 * `process.env` (Web-Profil; andere Profile: `parseEnvProfileFrom`).
 */
export function parseEnvFrom(source: NodeJS.ProcessEnv): Env {
  return parseEnvProfileFrom('web', source);
}

/** Der Zugriff auf profilfremde Felder wirft, statt `undefined` zu liefern. */
function guarded(data: Partial<Env>, profile: EnvProfileName): Env {
  const fremd = new Set(fremdeEnvFelder(profile));
  return new Proxy(data, {
    get(target, key, receiver) {
      if (typeof key === 'string' && fremd.has(key)) {
        throw new Error(
          `[config] ${key} gehört nicht zum ENV-Profil „${profile}“ dieses Prozesses ` +
            '(packages/config/src/env-schema.ts).',
        );
      }
      return Reflect.get(target, key, receiver);
    },
  }) as Env;
}

const profile = selectedEnvProfile();
const data = parseEnvProfileFrom(profile, process.env) as Partial<Env> & Pick<Env, 'NODE_ENV'>;
markEnvLoaded(profile);

export const env: Env = guarded(data, profile);

/**
 * Public-Basis-URL für alle an MANDANTEN versendeten Links (Magic-Link,
 * GwG-Onboarding, Portal-Formular). Zeigt auf die Mandanten-Subdomain,
 * damit Portal-Cookies auf der richtigen Domain landen. Fällt außerhalb der
 * Produktion auf NEXTAUTH_URL zurück, wenn keine Portal-Domain konfiguriert
 * ist. Trailing-Slash wird entfernt. Leer in Profilen ohne Portal-Links
 * (CLI-Profile versenden keine Mandanten-Links).
 */
export const portalBaseUrl: string = envProfileHasPart(profile, 'portalLinks')
  ? (data.PORTAL_PUBLIC_URL ?? data.NEXTAUTH_URL ?? '').replace(/\/$/, '')
  : '';

/** Risk-Layer-Engine (§4) oder `null`, wenn nicht deployt (siehe env-schema.ts). */
export const riskLayerConfig: RiskLayerConfig | null = envProfileHasPart(profile, 'riskLayer')
  ? riskLayerConfigOf(data)
  : null;

/** n8n-Liefer-Modus mit sicherem Default aus NODE_ENV (siehe env-schema.ts). */
export const n8nDeliveryMode: N8nDeliveryMode = n8nDeliveryModeOf(data);
