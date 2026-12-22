// =============================================================================
// /staff/clients/onboarding/new — Schritt 1: Stammdaten
// =============================================================================

import Link from 'next/link';
import { ArrowLeft, Wand2 } from 'lucide-react';
import { redirect } from 'next/navigation';
import { requireStaffPage } from '@/server/auth/staff-page';
import { hasStaffPermission } from '@/server/auth/rbac';
import { readModules } from '@/server/settings/modules';
import { withTenantContext } from '@taxtronik/db';
import { Stepper } from '../stepper';
import { stepsForTenant } from '../steps';
import { createOnboardingClientAction } from './actions';
import { ConfirmDuplicateField } from '../../confirm-duplicate-field';
import { ResponsibilityFields } from '../../responsibility-fields';
import { ActionForm } from '@/components/action-form';
import { CLIENT_TEXT_LIMITS as LIMITS } from '@/lib/text-limits';

// Zod-Feldname → Element-ID für die verlinkte Fehlerzusammenfassung.
const FIELD_IDS: Record<string, string> = Object.fromEntries(
  [
    'name',
    'kind',
    'datevNo',
    'addisonNo',
    'street',
    'postalCode',
    'city',
    'countryIso',
    'invoiceEmail',
  ].map((name) => [name, name]),
);

export default async function OnboardingStartPage() {
  const session = await requireStaffPage();
  // Server Actions sind der harte Schutz — hier nur kein totes Formular zeigen.
  if (!hasStaffPermission(session, 'CLIENT_CREATE')) redirect('/staff/clients');
  const { tenantId, staffId } = session.user;

  const [modules, staff] = await Promise.all([
    readModules({ tenantId, actorId: staffId, actorType: 'STAFF' }),
    withTenantContext({ tenantId, actorId: staffId, actorType: 'STAFF' }, (tx) =>
      tx.staffUser.findMany({
        where: { active: true, roles: { some: {} } },
        orderBy: { fullName: 'asc' },
        select: { id: true, fullName: true, email: true, isProfessional: true },
      }),
    ),
  ]);
  const steps = stepsForTenant(modules);

  return (
    <div className="p-8 max-w-3xl">
      <Link href="/staff/clients" className="back-link">
        <ArrowLeft className="h-4 w-4" /> Zurück zur Mandantenliste
      </Link>

      <div className="mb-6">
        <h1 className="page-title">
          <Wand2 className="h-6 w-6 text-brand-600" />
          Neuer Mandant — Onboarding
        </h1>
        <p className="text-muted text-sm">
          Geführter Erstkontakt vom Stammdaten-Eintrag bis zum Portal-Zugang.
        </p>
      </div>

      <Stepper steps={steps} currentKey="master_data" doneKeys={new Set()} />

      <div className="card p-6">
        <h2 className="text-sm font-medium text-primary mb-4">Stammdaten</h2>
        <ActionForm
          action={createOnboardingClientAction}
          fieldIds={FIELD_IDS}
          className="space-y-4"
        >
          <div className="grid grid-cols-2 gap-3">
            <div className="col-span-2">
              <label className="label" htmlFor="name">
                Name / Firma <span className="text-red-600">*</span>
              </label>
              <input
                id="name"
                name="name"
                type="text"
                required
                maxLength={LIMITS.name}
                className="input"
              />
            </div>
            <div>
              <label className="label" htmlFor="kind">
                Typ <span className="text-red-600">*</span>
              </label>
              <select id="kind" name="kind" required defaultValue="JURPERS" className="input">
                <option value="NATPERS">Natürliche Person</option>
                <option value="JURPERS">Juristische Person</option>
                <option value="PERSGES">Personengesellschaft</option>
              </select>
            </div>
            <div>
              <label className="label" htmlFor="datevNo">
                DATEV-Nummer
              </label>
              <input
                id="datevNo"
                name="datevNo"
                type="text"
                maxLength={LIMITS.datevNo}
                className="input"
              />
            </div>
            <div>
              <label className="label" htmlFor="addisonNo">
                Addison-Nummer
              </label>
              <input
                id="addisonNo"
                name="addisonNo"
                type="text"
                maxLength={LIMITS.addisonNo}
                className="input"
              />
            </div>
            <div className="col-span-2">
              <label className="label" htmlFor="street">
                Straße
              </label>
              <input
                id="street"
                name="street"
                type="text"
                maxLength={LIMITS.street}
                className="input"
              />
            </div>
            <div>
              <label className="label" htmlFor="postalCode">
                PLZ
              </label>
              <input
                id="postalCode"
                name="postalCode"
                type="text"
                maxLength={LIMITS.postalCode}
                className="input"
              />
            </div>
            <div>
              <label className="label" htmlFor="city">
                Ort
              </label>
              <input id="city" name="city" type="text" maxLength={LIMITS.city} className="input" />
            </div>
            <div>
              <label className="label" htmlFor="countryIso">
                Land (ISO-2)
              </label>
              <input
                id="countryIso"
                name="countryIso"
                type="text"
                maxLength={LIMITS.countryIso}
                defaultValue="DE"
                className="input"
              />
            </div>
            <div>
              <label className="label" htmlFor="invoiceEmail">
                Rechnungs-E-Mail
              </label>
              <input
                id="invoiceEmail"
                name="invoiceEmail"
                type="email"
                maxLength={LIMITS.invoiceEmail}
                className="input"
              />
            </div>
          </div>

          <ResponsibilityFields staff={staff} />

          <ConfirmDuplicateField />

          <div className="flex justify-end gap-2 pt-3 border-t border-subtle">
            <Link href="/staff/clients" className="btn-secondary text-sm">
              Abbrechen
            </Link>
            <button type="submit" className="btn-primary text-sm">
              Anlegen &amp; weiter
            </button>
          </div>
        </ActionForm>
      </div>

      <p className="text-xs text-muted mt-4">
        Pflichtfelder: Name + Typ. Alle anderen Felder können später ergänzt werden.
      </p>
    </div>
  );
}
