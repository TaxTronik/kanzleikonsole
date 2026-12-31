// Bundles des Worker-Images: Name unter dist/ -> Quelle ab apps/worker.
// build.mjs buendelt sie, verify-runtime.mjs verlangt sie im Image. lesedienst und
// lesedienst-leser wertet fremde Dateien aus (ADR 0024). Unter werkzeug/ liegen die Betriebswerkzeuge des Einmal-Containers (ADR 0018,
// scripts/ops/werkzeug.sh).
export const ENTRY_POINTS = {
  index: 'src/start.ts',
  'env-check': 'src/env-check.ts',
  lesedienst: 'src/lesedienst.ts',
  'lesedienst-leser': 'src/lesedienst-leser.ts',
  'werkzeug/sicherung': '../web/scripts/sicherung.ts',
  'werkzeug/reset-admin-password': '../web/scripts/reset-admin-password.ts',
  'werkzeug/provision': '../../packages/db/seeds/provision.ts',
  'werkzeug/provision-n8n': '../../packages/db/seeds/provision-n8n.ts',
  'werkzeug/secret-box-rewrap': '../../packages/db/scripts/rewrap-secret-box.ts',
  'werkzeug/verify-deploy': '../../packages/storage/scripts/deploy-readiness.ts',
  'werkzeug/s3-preflight': '../../packages/storage/scripts/s3-preflight.ts',
  'werkzeug/client-access': '../../packages/db/scripts/verify-client-access.ts',
  'werkzeug/verify-chain': '../../packages/evidence/src/cli/verify.ts',
  'werkzeug/interne-ablage-zurueck': 'src/werkzeug/interne-ablage-zurueck.ts',
};
