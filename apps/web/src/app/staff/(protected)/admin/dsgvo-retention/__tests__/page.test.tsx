// @vitest-environment jsdom
// Fachkatalog: POA-SIGNER-RETENTION-001
import { render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';

const gesellschaft = (clientId: string, clientName: string, clientKind: string) => ({
  clientId,
  clientName,
  clientKind,
  poas: 2,
  mandateEndedAt: new Date('2014-06-30T00:00:00Z'),
  anonymizationDeadline: new Date('2024-12-31T00:00:00Z'),
});
vi.mock('@/server/auth/staff-page', () => ({
  requireStaffPage: async () => ({ user: { tenantId: 'kanzlei', staffId: 'person' } }),
}));
vi.mock('@taxtronik/db', () => ({
  withTenantContext: (_ctx: unknown, run: (tx: unknown) => unknown) => run({}),
}));
vi.mock('@/server/dsgvo/client-retention', () => ({
  findDueClientAnonymizations: async () => [],
  findAnonymizedClientsWithResidues: async () => [],
  findDuePoaSignerAnonymizations: async () => [
    gesellschaft('m-1', 'Max Beispiel GmbH', 'JURPERS'),
    gesellschaft('m-2', 'Muster KG', 'PERSGES'),
  ],
}));
vi.mock('../anonymize-button', () => ({
  ClientAnonymizeButton: () => null,
  CompleteAnonymizationButton: () => null,
  PoaSignerAnonymizeButton: () => null,
}));

import DsgvoRetentionPage from '../page';

it('nennt die Art der Gesellschaft mit ihrer Bezeichnung', async () => {
  const { container } = render(await DsgvoRetentionPage());
  const arten = screen.getAllByRole('row').map((zeile) => zeile.children[1]!.textContent);
  expect(arten).toEqual(['Art', 'Juristische Person', 'Personengesellschaft']);
  expect(container.textContent).not.toMatch(/JURPERS|PERSGES|NATPERS/);
});
