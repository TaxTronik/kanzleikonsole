import { requireStaffPage } from '@/server/auth/staff-page';
import { hasStaffPermission } from '@/server/auth/rbac';
import { requireStaffModulePage } from '@/server/settings/module-page';
import { FeeCalculatorForm } from './calculator-form';
export default async function StbvvPage() {
  const session = await requireStaffPage();
  await requireStaffModulePage('feeCalculator');
  return (
    <div className="p-4 sm:p-6 lg:p-8 max-w-6xl space-y-6">
      <h1 className="text-2xl font-bold">StBVV-Gebührenkalkulation</h1>
      <p className="text-sm text-muted">
        Aktueller Gebührenkatalog mit Tabellen A–D. Fachlicher Entwurf ohne Berufsträgerfreigabe.
        Tatbestand, Gegenstandswert und Rahmenwahl bleiben prüfpflichtig; externe RVG-Berechnungen
        werden ausdrücklich gekennzeichnet.
      </p>
      <FeeCalculatorForm canSave={hasStaffPermission(session, 'INVOICE_MANAGE')} />
    </div>
  );
}
