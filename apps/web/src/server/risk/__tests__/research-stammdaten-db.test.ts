// Fachkatalog: RISK-EXTERNAL-ANONYMIZATION-001
//
// Rechercheauftrag gegen PostgreSQL mit der App-Rolle: Alle zum Mandanten
// strukturiert erfassten Personen und Kennnummern gelten als bekannt, auch wenn
// der Kontakt oder die Steuerverbindung nicht mehr aktiv ist.
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { RiskDbFixture } from './risk-db-fixture';

vi.mock('server-only', () => ({}));

import { riskDbFixture } from './risk-db-fixture';
import { previewResearch } from '../research';

const enabled = process.env.DB_TESTS === '1';
if (!enabled && process.env.CI === 'true') {
  throw new Error('DB_TESTS=1 fehlt: in CI wird keine DB-Suite übersprungen.');
}

const TEXT = [
  'Frau Musterfrau schied aus. Ihr Nachfolger Mustermann hält 40 % der Anteile, Beispielfrau den Rest.',
  'Die Vollmacht unterschrieb Beispielmann (beispielmann@example.test).',
  'Steuernummern: 133/8150/8159, 181/815/08155. Rechnung an rechnung@example.test.',
  'Eingetragen beim Amtsgericht unter HRB 98765.',
].join('\n');

describe.skipIf(!enabled)('Bekannte Stammdaten im Rechercheauftrag', () => {
  let f!: RiskDbFixture;
  beforeAll(async () => {
    f = await riskDbFixture();
  });
  afterAll(async () => f?.close());

  it('ersetzt frühere Kontakte, Vertretung, Berechtigte, Unterzeichnende und Steuernummern', async () => {
    const { owner, tenantId, clientId, staffId } = f;
    await owner.client.update({
      where: { id: clientId },
      data: { steuernummer: '181/815/08155', invoiceEmail: 'rechnung@example.test' },
    });
    await owner.clientContact.create({
      data: {
        tenantId,
        clientId,
        email: 'musterfrau@example.test',
        fullName: 'Erika Musterfrau',
        active: false,
      },
    });
    await owner.clientTaxRegistration.create({
      data: {
        tenantId,
        clientId,
        label: 'Früheres Finanzamt',
        stateCode: 'NW',
        numberElster: '5133081508159',
        taxOfficeCode: '5133',
        archivedAt: new Date(),
      },
    });
    await owner.gwgCheck.create({
      data: {
        tenantId,
        clientId,
        registerNumber: 'HRB 98765',
        representatives: { create: { fullName: 'Max Mustermann', position: 0 } },
        beneficialOwners: { create: { fullName: 'Clara Beispielfrau' } },
      },
    });
    await owner.powerOfAttorney.create({
      data: {
        tenantId,
        clientId,
        signerName: 'Doris Beispielmann',
        signerEmail: 'beispielmann@example.test',
        subject: 'Vollmacht',
        scope: 'Vertretung',
        validFrom: new Date('2026-01-01'),
        createdByStaff: staffId,
      },
    });
    const { id: analysisId } = await f.analyse({ sourceText: TEXT });

    const { anonymizedText, heuristicHits } = await previewResearch(f.ctx, {
      analysisId,
      markingId: null,
      sachverhalt: 'full',
    });
    expect(anonymizedText).not.toMatch(
      /Musterfrau|Mustermann|Beispielfrau|Beispielmann|example|8150|08155|98765/i,
    );
    expect(anonymizedText).toContain('hält 40 % der Anteile');
    // Kennnummern und Adressen sind bekannt, einzelne Nachnamen zu prüfen.
    expect(heuristicHits.every((hit) => /_NACHNAME\]$/.test(hit))).toBe(true);
    expect(heuristicHits).toHaveLength(4);
  });
});
