// =============================================================================
// Generator für SYNTHETISCHE RFC-3161-Negativ-Fixtures (Mini-CA).
//
// Erzeugt deterministische TimeStampResp-Tokens mit voller Kontrolle über
// genTime + Cert-Gültigkeit + EKU-Kritikalität — das, was `openssl ts` NICHT
// kann (genTime = immer „jetzt"). Damit lassen sich die Abnahme-Negativfälle
// 3 (fremde/selbstsignierte Kette), 4 (nicht-kritische EKU) und 5 (Zeitlogik:
// genTime in Gültigkeit, Cert heute abgelaufen → muss PASSEN) bauen.
//
// Ausführen:  pnpm --filter @taxtronik/evidence tsx scripts/gen-tsa-fixtures.ts
// Schreibt nach src/__tests__/fixtures/ und prüft jede Erwartung sofort gegen
// die echte verifyTimestampResponse() (fängt Generator-Bugs).
// =============================================================================

import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import {
  EKU_CODESIGNING,
  EKU_TIMESTAMPING,
  genRsa,
  makeCert,
  makeToken,
  toPem,
} from '../src/__tests__/mini-tsa';
import { verifyTimestampResponse } from '../src/ports/rfc3161-verify';

const here = dirname(fileURLToPath(import.meta.url));
const fxDir = join(here, '..', 'src', '__tests__', 'fixtures');

async function main() {
  const payload = new TextEncoder().encode('taxtronik-synthetic-fixture-payload');

  const rootKp = await genRsa();
  const wide = {
    notBefore: new Date('2015-01-01T00:00:00Z'),
    notAfter: new Date('2035-01-01T00:00:00Z'),
  };
  const rootCert = await makeCert({
    subjectCN: 'taxtronik Test Root CA',
    issuerCN: 'taxtronik Test Root CA',
    subjectPublicKey: rootKp.publicKey,
    issuerPrivateKey: rootKp.privateKey,
    isCa: true,
    serial: 1,
    ...wide,
  });
  const rootPem = toPem(rootCert);

  // Leaf A — gültige TSA: EKU timeStamping KRITISCH, breite Gültigkeit.
  const goodKp = await genRsa();
  const goodLeaf = await makeCert({
    subjectCN: 'taxtronik Test TSA (good)',
    issuerCN: 'taxtronik Test Root CA',
    subjectPublicKey: goodKp.publicKey,
    issuerPrivateKey: rootKp.privateKey,
    isCa: false,
    eku: [EKU_TIMESTAMPING],
    ekuCritical: true,
    serial: 2,
    ...wide,
  });
  const goodTsr = await makeToken(goodLeaf, goodKp.privateKey, payload, new Date(), 1001);

  // Leaf B — EKU timeStamping NICHT kritisch → muss abgelehnt werden (RFC 3161 §2.3).
  const ncKp = await genRsa();
  const ncLeaf = await makeCert({
    subjectCN: 'taxtronik Test TSA (noncrit-eku)',
    issuerCN: 'taxtronik Test Root CA',
    subjectPublicKey: ncKp.publicKey,
    issuerPrivateKey: rootKp.privateKey,
    isCa: false,
    eku: [EKU_TIMESTAMPING],
    ekuCritical: false,
    serial: 3,
    ...wide,
  });
  const ncTsr = await makeToken(ncLeaf, ncKp.privateKey, payload, new Date(), 1002);

  // Leaf C — falscher EKU-Zweck (codeSigning, kritisch) → kein TSA-Cert → ablehnen.
  const wrongKp = await genRsa();
  const wrongLeaf = await makeCert({
    subjectCN: 'taxtronik Test TSA (codesigning)',
    issuerCN: 'taxtronik Test Root CA',
    subjectPublicKey: wrongKp.publicKey,
    issuerPrivateKey: rootKp.privateKey,
    isCa: false,
    eku: [EKU_CODESIGNING],
    ekuCritical: true,
    serial: 4,
    ...wide,
  });
  const wrongTsr = await makeToken(wrongLeaf, wrongKp.privateKey, payload, new Date(), 1003);

  // Leaf D — Zeitlogik: Cert gültig NUR 2020, genTime 2020-06 (drin), Prüfung heute.
  // Muss PASSEN (Prüfung gegen genTime, nicht Date.now).
  const pastKp = await genRsa();
  const pastLeaf = await makeCert({
    subjectCN: 'taxtronik Test TSA (past-valid)',
    issuerCN: 'taxtronik Test Root CA',
    subjectPublicKey: pastKp.publicKey,
    issuerPrivateKey: rootKp.privateKey,
    isCa: false,
    eku: [EKU_TIMESTAMPING],
    ekuCritical: true,
    serial: 5,
    notBefore: new Date('2020-01-01T00:00:00Z'),
    notAfter: new Date('2020-12-31T23:59:59Z'),
  });
  const pastTsr = await makeToken(
    pastLeaf,
    pastKp.privateKey,
    payload,
    new Date('2020-06-01T12:00:00Z'),
    1004,
  );

  // Token OHNE ESS-Attribut (gültiges TSA-Cert, aber keine SigningCertificate-Bindung)
  // → muss abgelehnt werden (RFC 3161 §2.4.1; OpenSSL lehnt es ebenfalls ab).
  const noEssTsr = await makeToken(goodLeaf, goodKp.privateKey, payload, new Date(), 1005, null);

  // Schreiben.
  writeFileSync(join(fxDir, 'synthetic-payload.bin'), payload);
  writeFileSync(join(fxDir, 'synthetic-root.pem'), rootPem, 'utf8');
  writeFileSync(join(fxDir, 'synthetic-good.tsr'), goodTsr);
  writeFileSync(join(fxDir, 'synthetic-noncrit-eku.tsr'), ncTsr);
  writeFileSync(join(fxDir, 'synthetic-wrong-eku.tsr'), wrongTsr);
  writeFileSync(join(fxDir, 'synthetic-past-valid.tsr'), pastTsr);
  writeFileSync(join(fxDir, 'synthetic-no-ess.tsr'), noEssTsr);

  // Self-Check: jede Erwartung sofort gegen die echte verify() prüfen.
  const expect = async (
    name: string,
    tsr: Uint8Array,
    roots: string[],
    want: boolean,
    field?: 'chainTrusted',
  ) => {
    const r = await verifyTimestampResponse(payload, tsr, roots);
    const got = field ? r[field] : r.valid;
    const ok = got === want;
    console.log(
      `${ok ? 'OK ' : 'FAIL'}  ${name}: want ${field ?? 'valid'}=${want}, got=${got}${r.reason ? ` (${r.reason})` : ''}`,
    );
    if (!ok) process.exitCode = 1;
  };

  console.log('--- Self-Check ---');
  await expect('good vs eigener Root', goodTsr, [rootPem], true);
  await expect('good vs GlobalSign-Root (Fall 3: Pinning)', goodTsr, [GLOBALSIGN], false);
  await expect(
    'good vs GlobalSign-Root chainTrusted=false',
    goodTsr,
    [GLOBALSIGN],
    false,
    'chainTrusted',
  );
  await expect('noncrit-eku vs eigener Root (Fall 4)', ncTsr, [rootPem], false);
  await expect('wrong-eku vs eigener Root (Fall 4b)', wrongTsr, [rootPem], false);
  await expect('past-valid vs eigener Root HEUTE geprüft (Fall 5)', pastTsr, [rootPem], true);
  await expect('no-ess vs eigener Root (ESS-Pflicht)', noEssTsr, [rootPem], false);
  console.log('Fixtures geschrieben nach', fxDir);
}

// GlobalSign R6 nur für den Self-Check (Pinning-Gegenprobe) — inline, um nicht
// vom Test-Trust-Store abzuhängen.
import { GLOBALSIGN_ROOT_R6_PEM as GLOBALSIGN } from '../src/ports/globalsign-roots';

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
