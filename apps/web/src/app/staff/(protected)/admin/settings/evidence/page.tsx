import { requireStaffPage } from '@/server/auth/staff-page';
import { env } from '@taxtronik/config';
import { TSA_PROVIDERS } from '@taxtronik/evidence';
import { readTsaSettings } from '@/server/settings/tsa';
import { TsaForm } from '../tsa-form';
import { SectionCard } from '../section-card';

export default async function EvidenceSettingsPage() {
  const session = await requireStaffPage({ admin: true });
  const { tenantId, staffId } = session.user;
  const ctx = { tenantId, actorId: staffId, actorType: 'STAFF' as const };
  const { config, active } = await readTsaSettings(ctx, env.TIMESTAMP_AUTHORITY_URL);

  return (
    <SectionCard
      title="Zeitstempel-Behörde (TSA)"
      description="Externe RFC-3161-Stelle, die täglich den Spitzen-Hash der Audit-Chain versiegelt. In Produktion ist eine externe TSA Pflicht; Self-Timestamp ist nur für lokale Tests zulässig."
    >
      <TsaForm
        initial={config}
        providers={TSA_PROVIDERS}
        active={active}
        production={env.NODE_ENV === 'production'}
      />
    </SectionCard>
  );
}

// Health-Checks und TSA-Verbindungstests sollen frisch sein
