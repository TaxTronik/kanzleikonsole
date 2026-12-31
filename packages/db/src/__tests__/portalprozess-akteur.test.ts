// Fachkatalog: ACCESS-TENANT-RLS-001
// Der Portalprozess lehnt Personal und System selbst ab; ein leerer Kontext ist dort ein Gast.
// Der Kanzleiprozess bleibt unverändert.
import '../testing/portalprozess';
import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  withEmptyContext,
  withSystemContext,
  withTenantContext,
  type TxClient,
} from '../tenant-context';
import { prismaOwner } from '../owner-client';
import { anwendungAbgewiesen } from '../testing/db-fehler';
import { PORTALROLLE } from '../testing/portalanmeldung';
import { imKanzleiprozess } from '../testing/portalprozess';

const tenantId = randomUUID();
const wer = async (tx: TxClient) => {
  const [zeile] = await tx.$queryRaw<Array<{ anmeldung: string; art: string }>>`
    SELECT session_user::text AS anmeldung, app.current_actor_type() AS art`;
  return zeile;
};

describe('Akteur im Portalprozess', () => {
  it.each([
    [
      'STAFF',
      () => withTenantContext({ tenantId, actorId: randomUUID(), actorType: 'STAFF' }, wer),
    ],
    ['SYSTEM', () => withTenantContext({ tenantId, actorId: null, actorType: 'SYSTEM' }, wer)],
    ['SYSTEM', () => withSystemContext(tenantId, wer)],
  ])('%s: bricht mit eigener Meldung ab', async (art, aufruf) => {
    await anwendungAbgewiesen(
      aufruf,
      new RegExp(`^Der Portalprozess darf nicht als ${art} auf die Datenbank zugreifen\\.$`),
    );
  });

  it('nimmt einen angemeldeten Kontakt an und macht aus dem leeren Kontext einen Gast', async () => {
    const { id: kanzlei } = await prismaOwner.tenant.create({
      data: { slug: `akteur-${randomUUID()}`, name: 'Kanzlei Beispiel' },
    });
    const { id: clientId } = await prismaOwner.client.create({
      data: { tenantId: kanzlei, kind: 'JURPERS', name: 'Beispiel GmbH' },
    });
    const { id: kontakt } = await prismaOwner.clientContact.create({
      data: {
        tenantId: kanzlei,
        clientId,
        email: `${randomUUID()}@example.test`,
        fullName: 'Max Beispiel',
      },
    });
    const alsKontakt = (ctx: { tenantId: string; actorId: string }) =>
      withTenantContext({ ...ctx, actorType: 'CLIENT_CONTACT' }, wer);
    await expect(alsKontakt({ tenantId: kanzlei, actorId: kontakt })).resolves.toEqual({
      anmeldung: PORTALROLLE,
      art: 'CLIENT_CONTACT',
    });
    // Ohne Sitzung oder mit der Sitzung eines anderen handelt der Prozess gar nicht.
    for (const ctx of [
      { tenantId: kanzlei, actorId: randomUUID() },
      { tenantId, actorId: kontakt },
    ])
      await anwendungAbgewiesen(() => alsKontakt(ctx), /^Die Sitzung im Portal gilt nicht mehr\.$/);
    await expect(withEmptyContext(wer)).resolves.toEqual({
      anmeldung: PORTALROLLE,
      art: 'PORTAL_GAST',
    });
  });

  it('lässt der Kanzlei Personal und System', async () => {
    await imKanzleiprozess(async () => {
      await expect(withSystemContext(tenantId, wer)).resolves.toMatchObject({ art: 'SYSTEM' });
      await expect(withEmptyContext(wer)).resolves.toMatchObject({ art: 'STAFF' });
    });
  });
});
