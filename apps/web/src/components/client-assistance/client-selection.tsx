import { ClientPrerequisiteEmptyState } from '@/components/client-prerequisite-empty-state';
import { FilterForm } from '@/components/filter-form';
import { ClientCombobox } from '@/components/ui/client-combobox';
import type { ClientPickerFilter } from '@/lib/client-picker';

// Dieselbe Mandatsschranke wie `assistanceAccess` (service.ts): nur aktive,
// nicht beendete und nicht anonymisierte Mandate sind auswählbar.
export const ASSISTANCE_CLIENT_FILTERS: ClientPickerFilter[] = [
  'active',
  'notEnded',
  'notAnonymized',
];

export function AssistanceClientSelection({
  hasClients,
  canCreateClient,
}: {
  hasClients: boolean;
  canCreateClient: boolean;
}) {
  return (
    <div className="p-4 sm:p-6 lg:p-8 max-w-6xl space-y-6">
      <h1 className="text-2xl font-bold">Mandanten-Assistenten</h1>
      <p className="text-sm text-muted">
        Mandant für Belegassistenten und Verfahrensdokumentation wählen.
      </p>
      {hasClients ? (
        <FilterForm
          werte={null}
          action="/staff/client-assistance"
          className="card flex flex-wrap items-end gap-3 p-5"
        >
          <div className="min-w-0 flex-1 sm:max-w-md">
            <label className="label" htmlFor="assistance-client">
              Mandant
            </label>
            <ClientCombobox
              id="assistance-client"
              name="clientId"
              filters={ASSISTANCE_CLIENT_FILTERS}
              required
            />
          </div>
          <button type="submit" className="btn-primary">
            Öffnen
          </button>
        </FilterForm>
      ) : (
        <ClientPrerequisiteEmptyState canCreateClient={canCreateClient} />
      )}
    </div>
  );
}
