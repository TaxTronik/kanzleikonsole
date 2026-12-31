import Link from 'next/link';
import { requireStaffPage } from '@/server/auth/staff-page';
import { formRevision } from '@/server/actions/form-revision';
import { readStoredBranding } from '@/server/settings/branding';
import { readLetterhead } from '@/server/settings/letterhead';
import { readInstanzName } from '@/server/settings/instanz-name';
import { BrandingForm } from '../branding-form';
import { LetterheadForm } from '../letterhead-form';
import { SectionCard } from '../section-card';

export default async function BrandingSettingsPage() {
  const session = await requireStaffPage({ admin: true });
  const { tenantId, staffId } = session.user;
  const ctx = { tenantId, actorId: staffId, actorType: 'STAFF' as const };
  const [branding, letterhead, instanzName] = await Promise.all([
    readStoredBranding(ctx),
    readLetterhead(ctx),
    readInstanzName(ctx),
  ]);

  return (
    <div className="space-y-6">
      <SectionCard
        title="Erscheinungsbild"
        description={`Logo, Anzeigename und Akzentfarbe der Seitenleiste in Mitarbeiter- und Mandanten-Oberfläche. Das Mandantenportal zeigt eine Änderung nach spätestens einer Minute. Texte und E-Mails an Mandantinnen nennen die Instanz mit dem Namen aus der Einrichtung: ${instanzName}.`}
      >
        <BrandingForm initial={branding} revision={formRevision(branding)} />
      </SectionCard>

      <SectionCard
        title="Briefkopf"
        description="Wird bei der erstmaligen Erzeugung von In-App-Rechnungs-PDFs verwendet; bestehende Archive und Uploads bleiben unverändert."
      >
        <LetterheadForm initial={letterhead} revision={formRevision(letterhead)} />
      </SectionCard>

      <SectionCard
        title="Rechtliche Hinweise"
        description="Impressum und Datenschutzerklärung werden gemeinsam mit den übrigen DSGVO-Einstellungen zentral gepflegt."
      >
        <Link
          href="/staff/admin/privacy#oeffentliche-datenschutzerklaerung"
          className="btn-secondary"
        >
          Datenschutz-Zentrale öffnen
        </Link>
      </SectionCard>
    </div>
  );
}
