/**
 * Nach einem Rechnerneustart startet Docker die Container ohne Rücksicht auf `depends_on`. Ist PostgreSQL
 * beim Start der Kanzlei noch nicht erreichbar, muss sich der Prozess beenden: Lehnte register() nur ab,
 * beantwortete Next.js jede Anfrage dauerhaft mit 500, und `restart: unless-stopped` griffe nicht.
 */
import { afterEach, expect, it, vi } from 'vitest';

const startpfad = vi.hoisted(() => ({ aufrufe: 0 }));
// Die Testumgebung ist keine gültige Umgebung der Kanzlei in Produktion.
vi.mock('@taxtronik/config', () => ({ env: { NODE_ENV: 'production', LOG_LEVEL: 'silent' } }));
vi.mock('@/server/n8n/mail-integration', () => ({ registerMailIntegrations: () => undefined }));
vi.mock('@/server/prozess-start', () => ({ pruefeProzessmanifest: async () => 'kanzlei' }));
vi.mock('@/server/auth/webauthn', () => ({
  initializeHardwareAccessPolicy: async () => {
    startpfad.aufrufe += 1;
    if (startpfad.aufrufe === 1) throw new Error('getaddrinfo EAI_AGAIN postgres');
  },
}));

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

it('Kanzlei startet weiter oder beendet sich, wenn PostgreSQL beim Start noch fehlt', async () => {
  vi.stubEnv('NEXT_RUNTIME', 'nodejs');
  vi.stubEnv('NODE_ENV', 'production');
  vi.stubEnv('TAXTRONIK_PROZESS', 'kanzlei');
  const ende = vi.spyOn(process, 'exit').mockImplementation(() => undefined as never);
  const { register } = await import('@/instrumentation');

  const ergebnis = await register().then(
    () => 'bereit',
    () => 'abgelehnt',
  );

  expect(startpfad.aufrufe).toBeGreaterThan(0);
  expect(
    ende.mock.calls.length > 0 || ergebnis === 'bereit',
    'register() lehnt ab, der Prozess läuft weiter und liefert nur noch 500',
  ).toBe(true);
});
