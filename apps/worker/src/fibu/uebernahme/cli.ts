// =============================================================================
// Operator-Funktion der Konsole für die Übernahme der Bestände aus fibu (F7,
// Phase 2; Fachkatalog: FIBU-NACHWEIS-001, ungeprüfter Entwurf).
//
//   pnpm --filter @taxtronik/worker exec tsx --env-file=../../.env \
//     src/fibu/uebernahme/cli.ts --paket <verzeichnis> --staff-id <uuid> [--probelauf]
//
// Legt die Dateien eines Übernahmepakets von fibu als Dokumente ab (Virenscan,
// Stufe GOBD, Object Lock, Bindung an fibu) und schreibt `quittung.json` in
// das Paket. Danach trägt das Werkzeug von fibu die Quittung ein
// (`uebernahme -- bestaetigen`). Mit `--probelauf`: nur lesen, prüfen und
// scannen, nichts schreiben, keine Quittung. Das Paket muss außerhalb jedes
// Git-Arbeitsbaums liegen.
//
// Umgebung wie der Worker: DATABASE_URL (Owner wie `prismaOwner`), S3_* und
// CLAMAV_*. Ein Lauf auf einer Kopie echter Daten nur mit ausdrücklicher
// Freigabe (Runbook im README von `@fibu/migration`).
// =============================================================================

import { parseArgs } from 'node:util';
import { EvidenceService, LocalTimestampAdapter } from '@taxtronik/evidence';
import { log } from '../../logger';
import { prismaOwner } from '../../prisma-owner';
import { withWorkerTenantContext } from '../../tenant-context';
import { konsolenSpeicher } from '../ablage';
import { legeUebernahmeAb } from './ablegen';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

async function main(): Promise<number> {
  const args = process.argv.slice(2);
  if (args[0] === '--') args.shift();
  const { values } = parseArgs({
    args,
    options: {
      paket: { type: 'string' },
      'staff-id': { type: 'string' },
      probelauf: { type: 'boolean', default: false },
    },
  });
  if (!values.paket) throw new Error('--paket fehlt');
  const staffId = values['staff-id'];
  if (!staffId || !UUID.test(staffId)) throw new Error('--staff-id fehlt oder ist keine UUID');
  const evidence = new EvidenceService(new LocalTimestampAdapter());
  try {
    const ergebnis = await legeUebernahmeAb(
      {
        speicher: konsolenSpeicher(prismaOwner, log),
        runAtomic: (tenantId, fn) => withWorkerTenantContext(tenantId, fn),
        audit: (tx, event) => evidence.record(tx, { ...event, before: null }),
      },
      { verzeichnis: values.paket, staffId, probelauf: values.probelauf },
    );
    // Protokoll des Operators: Zählung und je abgewiesenem Eintrag Version,
    // Dokument und Grund (keine Bytes, keine Titel).
    const { quittung: _quittung, abweisungen, ...zusammenfassung } = ergebnis;
    const protokoll = {
      ...zusammenfassung,
      abweisungen: abweisungen.map(({ id, dokumentId, grund }) => ({ id, dokumentId, grund })),
    };
    process.stdout.write(`${JSON.stringify(protokoll, null, 2)}\n`);
    return ergebnis.abgewiesen > 0 ? 1 : 0;
  } finally {
    await prismaOwner.$disconnect();
  }
}

main().then(
  (code) => {
    process.exitCode = code;
  },
  (fehler: unknown) => {
    // Nur Fehlerklasse und Meldung des Werkzeugs; keine Bytes, keine Inhalte.
    process.stderr.write(
      `${fehler instanceof Error ? `${fehler.name}: ${fehler.message}` : 'Fehler'}\n`,
    );
    process.exitCode = 2;
  },
);
