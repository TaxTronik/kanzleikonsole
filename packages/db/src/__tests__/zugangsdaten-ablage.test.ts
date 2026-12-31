import { mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { displayedCredentialsPath, writeAdminCredentials } from '../../seeds/lib';

describe('Ablage der Zugangsdaten bei der Einrichtung', () => {
  const ordner = mkdtempSync(join(tmpdir(), 'zugang-'));
  afterEach(() => {
    vi.unstubAllEnvs();
    rmSync(ordner, { recursive: true, force: true });
  });

  it('schreibt in die Ablage und nennt den Ort, an den die CLI die Datei verschiebt', () => {
    const ablage = join(ordner, 'zugang.txt');
    vi.stubEnv('ADMIN_CREDENTIALS_PATH', ablage);
    vi.stubEnv('ADMIN_CREDENTIALS_ANZEIGE', '');
    const pfad = writeAdminCredentials('admin@example.test', 'nur-fuer-diesen-test');
    expect(pfad).toBe(ablage);
    expect(readFileSync(ablage, 'utf8')).toContain('email=admin@example.test');
    expect(statSync(ablage).mode & 0o777).toBe(0o600);
    // Ohne Vorgabe bleibt es beim geschriebenen Pfad.
    expect(displayedCredentialsPath(pfad)).toBe(ablage);
    vi.stubEnv('ADMIN_CREDENTIALS_ANZEIGE', '/srv/beispiel/.admin-credentials.txt');
    expect(displayedCredentialsPath(pfad)).toBe('/srv/beispiel/.admin-credentials.txt');
  });
});
