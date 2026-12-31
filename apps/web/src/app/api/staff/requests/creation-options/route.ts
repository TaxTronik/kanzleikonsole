// =============================================================================
// GET /api/staff/requests/creation-options
//
// Anforderungs- und Formularvorlagen für den Schnelldialog. Er lädt sie erst beim
// Öffnen, damit Mandantenakte und Listen sie nicht bei jedem Aufruf lesen.
// Vorlagen gehören der Kanzlei, nicht einem Mandanten.
// =============================================================================

import { NextResponse } from 'next/server';
import { withTenantContext } from '@taxtronik/db';
import { staffAuth } from '@/server/auth/staff';
import { readRequestCreationOptionsTx } from '@/server/request-creation-options';

export async function GET() {
  const session = await staffAuth();
  if (!session?.user) {
    return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  }
  const { tenantId, staffId } = session.user;
  const options = await withTenantContext(
    { tenantId, actorId: staffId, actorType: 'STAFF' },
    (tx) => readRequestCreationOptionsTx(tx),
  );
  return NextResponse.json(options, { headers: { 'cache-control': 'private, no-store' } });
}
