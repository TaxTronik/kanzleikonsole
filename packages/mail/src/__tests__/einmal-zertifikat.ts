// Selbstsigniertes Zertifikat für die lokalen TLS-Attrappen der Mailtests.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import * as tls from 'node:tls';

export interface Zertifikat {
  key: string;
  cert: string;
}

/** Ein Tag gültig für 127.0.0.1; ohne vertraueZertifikat lehnt jeder Client es ab. */
export function einmalZertifikat(): Zertifikat {
  const ordner = mkdtempSync(join(tmpdir(), 'mail-attrappe-'));
  try {
    execFileSync(
      'openssl',
      [
        ...['req', '-x509', '-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:prime256v1'],
        ...['-nodes', '-days', '1', '-subj', '/CN=mail.test'],
        ...['-addext', 'subjectAltName=IP:127.0.0.1,DNS:localhost'],
        ...['-addext', 'basicConstraints=critical,CA:TRUE'],
        ...['-addext', 'keyUsage=critical,digitalSignature,keyCertSign'],
        ...['-keyout', join(ordner, 'schluessel.pem'), '-out', join(ordner, 'zertifikat.pem')],
      ],
      { stdio: 'ignore' },
    );
    return {
      key: readFileSync(join(ordner, 'schluessel.pem'), 'utf8'),
      cert: readFileSync(join(ordner, 'zertifikat.pem'), 'utf8'),
    };
  } finally {
    rmSync(ordner, { recursive: true, force: true });
  }
}

/** Ergänzt das Zertifikat als CA; gilt nur in diesem Testprozess. */
export function vertraueZertifikat({ cert }: Zertifikat): void {
  tls.setDefaultCACertificates([...tls.getCACertificates('default'), cert]);
}
