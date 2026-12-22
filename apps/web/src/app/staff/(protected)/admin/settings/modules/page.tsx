import { requireStaffPage } from '@/server/auth/staff-page';
import { readModules } from '@/server/settings/modules';
import { readClientLayout } from '@/server/settings/client-layout';
import { readAccessPolicy } from '@/server/settings/access-policy';
import { readInstanzName } from '@/server/settings/instanz-name';
import { ModulesForm } from '../modules-form';
import { ClientLayoutForm } from '../client-layout-form';
import { AccessPolicyForm } from '../access-policy-form';
import { SectionCard } from '../section-card';
import { formRevision } from '@/server/actions/form-revision';

export default async function ModulesSettingsPage() {
  const session = await requireStaffPage({ admin: true });
  const { tenantId, staffId } = session.user;
  const ctx = { tenantId, actorId: staffId, actorType: 'STAFF' as const };
  const [modules, layout, accessPolicy, instanzName] = await Promise.all([
    readModules(ctx),
    readClientLayout(ctx),
    readAccessPolicy(ctx),
    readInstanzName(ctx),
  ]);

  return (
    <div className="space-y-6">
      <SectionCard
        title="Module"
        description={`Welche Bereiche der App nutzt ${instanzName}? Deaktivierte Module verschwinden aus der Seitenleiste und sind für Mitarbeiter und Mandanten unsichtbar.`}
      >
        <ModulesForm initial={modules} revision={formRevision(modules)} />
      </SectionCard>

      <SectionCard
        title="Zugriffsmodell"
        description="Dürfen Mitarbeiter mandantenübergreifend arbeiten, oder nur an ihren zugeordneten Mandanten? Im offenen Modus trägt das Audit-Log die Nachvollziehbarkeit."
      >
        <AccessPolicyForm initial={accessPolicy} />
      </SectionCard>

      <SectionCard
        title="Mandanten-Cockpit Layout"
        description="Position und Größe der Karten im Mandanten-Cockpit ändern — über beschriftete Eingabefelder oder durch Ziehen. Die Anordnung gilt für alle Mitarbeitenden."
      >
        <ClientLayoutForm initial={layout} revision={formRevision(layout)} />
      </SectionCard>
    </div>
  );
}
