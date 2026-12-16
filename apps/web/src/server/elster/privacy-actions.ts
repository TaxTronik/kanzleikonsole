'use server';

// =============================================================================
// Kenntnisnahme des Datenschutzhinweises vor der ersten ELSTER-Nutzung
// Fachkatalog: ELSTER-PRIVACY-NOTICE-001 (ungeprüfter Entwurf)
//
// Jede angemeldete Person bestätigt für sich selbst; es braucht kein
// Einzelrecht, weil die Bestätigung nichts freischaltet, was nicht ohnehin
// über Modul, Recht und erneute Anmeldung gesichert ist. Sie ist Voraussetzung
// jedes ELSTER-Vorgangs (privacy-notice.ts).
// =============================================================================

import { withTenantContext } from '@taxtronik/db';
import { z } from 'zod';
import { parseActionInput, staffAction } from '@/server/actions/staff-action';
import { acknowledgeElsterPrivacyNoticeTx } from './privacy-notice';

const AcknowledgeSchema = z.object({ noticeSha256: z.string().regex(/^[0-9a-f]{64}$/) }).strict();

export async function acknowledgeElsterPrivacyNoticeAction(input: unknown) {
  const parsed = parseActionInput(AcknowledgeSchema, input);
  if (!parsed.ok) return parsed;
  return staffAction({
    run: async (g) =>
      withTenantContext(g.ctx, (tx) => acknowledgeElsterPrivacyNoticeTx(tx, g.ctx, parsed.data)),
  });
}
