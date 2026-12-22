import { redirect } from 'next/navigation';
import { requireStaffPage } from '@/server/auth/staff-page';
import { hasStaffPermission } from '@/server/auth/rbac';

import Link from 'next/link';
import { ArrowLeft } from 'lucide-react';
import { createClientAction } from './actions';
import { withTenantContext } from '@taxtronik/db';
import { ConfirmDuplicateField } from '../confirm-duplicate-field';
import { ResponsibilityFields } from '../responsibility-fields';
import { ActionForm } from '@/components/action-form';
import { CLIENT_TEXT_LIMITS as LIMITS } from '@/lib/text-limits';

// Zod-Feldname → Element-ID für die verlinkte Fehlerzusammenfassung.
const FIELD_IDS: Record<string, string> = Object.fromEntries(
  ['name', 'kind', 'datevNo', 'street', 'postalCode', 'city', 'countryIso', 'invoiceEmail'].map(
    (name) => [name, name],
  ),
);

export default async function NewClientPage() {
  const session = await requireStaffPage();
  // Server Actions sind der harte Schutz — hier nur kein totes Formular zeigen.
  if (!hasStaffPermission(session, 'CLIENT_CREATE')) redirect('/staff/clients');
  const { tenantId, staffId } = session.user;
  const staff = await withTenantContext({ tenantId, actorId: staffId, actorType: 'STAFF' }, (tx) =>
    tx.staffUser.findMany({
      where: { active: true, roles: { some: {} } },
      orderBy: { fullName: 'asc' },
      select: { id: true, fullName: true, email: true, isProfessional: true },
    }),
  );

  return (
    <div className="p-4 sm:p-8 max-w-2xl">
      <div className="flex items-center gap-3 mb-8">
        <Link
          href="/staff/clients"
          className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded text-muted hover:text-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-600"
          aria-label="Zurück zu Mandanten"
        >
          <ArrowLeft className="h-5 w-5" />
        </Link>
        <h1 className="text-2xl font-bold text-primary">Mandant anlegen</h1>
      </div>

      <div className="card p-4 sm:p-6">
        <ActionForm action={createClientAction} fieldIds={FIELD_IDS} className="space-y-6">
          <div>
            <label className="label" htmlFor="name">
              Name / Firma *
            </label>
            <input
              id="name"
              name="name"
              type="text"
              className="input"
              required
              maxLength={LIMITS.name}
              placeholder="Mustermann GmbH"
            />
          </div>

          <div>
            <label className="label" htmlFor="kind">
              Mandantentyp *
            </label>
            <select id="kind" name="kind" className="input" required defaultValue="">
              <option value="" disabled>
                Bitte wählen…
              </option>
              <option value="NATPERS">Natürliche Person</option>
              <option value="JURPERS">Juristische Person</option>
              <option value="PERSGES">Personengesellschaft</option>
            </select>
          </div>

          <div>
            <label className="label" htmlFor="datevNo">
              DATEV-Nummer (optional)
            </label>
            <input
              id="datevNo"
              name="datevNo"
              type="text"
              className="input"
              maxLength={LIMITS.datevNo}
              placeholder="12345"
            />
          </div>

          <fieldset className="min-w-0 border border-default rounded-md p-4 space-y-3">
            <legend className="text-xs font-medium text-muted uppercase tracking-wide px-2">
              Rechnungsadresse (für XRechnung)
            </legend>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <div className="sm:col-span-2">
                <label className="label" htmlFor="street">
                  Straße + Hausnr.
                </label>
                <input
                  id="street"
                  name="street"
                  type="text"
                  className="input"
                  maxLength={LIMITS.street}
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
                  className="input"
                  maxLength={LIMITS.postalCode}
                />
              </div>
            </div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <div className="sm:col-span-2">
                <label className="label" htmlFor="city">
                  Ort
                </label>
                <input
                  id="city"
                  name="city"
                  type="text"
                  className="input"
                  maxLength={LIMITS.city}
                />
              </div>
              <div>
                <label className="label" htmlFor="countryIso">
                  Land (ISO 2)
                </label>
                <input
                  id="countryIso"
                  name="countryIso"
                  type="text"
                  className="input"
                  minLength={2}
                  maxLength={LIMITS.countryIso}
                  pattern="[A-Za-z]{2}"
                  defaultValue="DE"
                />
              </div>
            </div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label className="label" htmlFor="invoiceEmail">
                  Rechnungs-E-Mail
                </label>
                <input
                  id="invoiceEmail"
                  name="invoiceEmail"
                  type="email"
                  className="input"
                  maxLength={LIMITS.invoiceEmail}
                />
              </div>
            </div>
          </fieldset>

          <ResponsibilityFields staff={staff} />

          <div className="alert-warning">
            <strong>Hinweis:</strong> Der Mandant wird zunächst mit dem Status{' '}
            <em>GwG ausstehend</em> angelegt. Er kann erst aktiviert werden, wenn die GwG-Prüfung
            abgeschlossen ist.
          </div>

          <ConfirmDuplicateField />

          <div className="flex flex-wrap gap-3 pt-2">
            <button type="submit" className="btn-primary">
              Mandant anlegen
            </button>
            <Link href="/staff/clients" className="btn-secondary">
              Abbrechen
            </Link>
          </div>
        </ActionForm>
      </div>
    </div>
  );
}
