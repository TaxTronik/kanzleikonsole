'use client';

import { useState } from 'react';
import { Link2, Plus, Save, Trash2 } from 'lucide-react';
import type {
  ConsentOptionDefinition,
  ConsentOptionSection,
  ResolvedConsentOption,
} from '@/server/privacy/consent';
import { saveConsentOptionsAction } from './actions';
import { useActionForm } from '@/components/action-form';
import { FormRevision } from '@/components/form-revision';
import { fmtIsoDate } from '@/lib/fmt';

const SECTION_LABELS: Record<ConsentOptionSection, string> = {
  COMMUNICATION: 'Kontaktwege',
  MARKETING: 'Kanzleiinformationen',
  OTHER: 'Weitere Optionen',
};

interface ProviderOption {
  id: string;
  name: string;
  category: string;
  hasDataAccess: boolean;
  contractFromDate: string | null;
  contractToDate: string | null;
}

function providerAvvLabel(provider: ProviderOption): string {
  if (!provider.hasDataAccess) return 'kein Datenzugriff';
  const from = fmtIsoDate(provider.contractFromDate);
  const to = fmtIsoDate(provider.contractToDate);
  if (from && to) return `AVV/Vertrag ${from} bis ${to}`;
  if (from) return `AVV/Vertrag ab ${from}`;
  if (to) return `AVV/Vertrag bis ${to}`;
  return 'Datenzugriff · AVV/Vertragszeitraum fehlt';
}

export function ConsentOptionsEditor({
  initial,
  providers,
  repairRequired = false,
  revision,
}: {
  initial: ResolvedConsentOption[];
  providers: ProviderOption[];
  repairRequired?: boolean;
  revision: string;
}) {
  const [options, setOptions] = useState<ConsentOptionDefinition[]>(
    initial.map(({ serviceProvider: _provider, providerMissing: _missing, ...option }) => option),
  );
  const {
    state,
    pending: isPending,
    formProps,
  } = useActionForm(saveConsentOptionsAction, { afterSuccess: 'keep' });
  const missingProviderLinks = options.filter(
    (option) =>
      option.serviceProviderId !== null &&
      !providers.some((provider) => provider.id === option.serviceProviderId),
  );

  function patch(id: string, change: Partial<ConsentOptionDefinition>) {
    setOptions((current) =>
      current.map((option) => (option.id === id ? { ...option, ...change } : option)),
    );
  }

  function addCustom() {
    const maxSort = options.reduce((max, option) => Math.max(max, option.sortOrder), 0);
    setOptions((current) => [
      ...current,
      {
        id: crypto.randomUUID(),
        builtin: false,
        section: 'OTHER',
        label: '',
        description: null,
        active: true,
        required: false,
        recommended: false,
        sortOrder: maxSort + 10,
        serviceProviderId: null,
      },
    ]);
  }

  function removeCustom(id: string) {
    // Die Action schreibt bereits persistierte, hier ausgelassene Optionen als
    // inaktiv fort. Ein noch nicht gespeicherter leerer Entwurf verschwindet
    // dagegen vollständig und blockiert nicht die native Formularvalidierung.
    setOptions((current) => current.filter((option) => option.id !== id));
  }

  return (
    <form {...formProps} className="card p-6 space-y-5 mt-8" autoComplete="off">
      <input type="hidden" name="catalogJson" value={JSON.stringify({ version: 2, options })} />
      <FormRevision revision={revision} result={state} ownState />

      <div>
        <h2 className="text-base font-semibold text-primary">Datenschutzoptionen</h2>
        <p className="text-sm text-muted mt-1">
          Sie entscheiden für jede aktive Option, ob sie im Onboarding bestätigt werden muss. Alle
          Optionen bleiben zunächst ungekreuzt. Empfehlungen werden nur hervorgehoben.
        </p>
      </div>

      {repairRequired && (
        <div role="alert" className="alert-error-sm">
          Der gespeicherte Einwilligungskatalog ist beschädigt. Unten wurden sichere
          Standardoptionen geladen. Prüfen Sie die Auswahl und speichern Sie sie, um den Katalog zu
          reparieren; bis dahin bleibt die Einwilligungserfassung gesperrt.
        </div>
      )}

      {missingProviderLinks.length > 0 && (
        <div role="alert" className="alert-error-sm">
          Bei {missingProviderLinks.length === 1 ? 'einer Option ist' : 'mehreren Optionen sind'}{' '}
          der bisher verknüpfte Dienstleister nicht mehr verfügbar. Wählen Sie dort einen neuen
          Dienstleister oder „keiner“, bevor Sie speichern.
        </div>
      )}

      <p className="text-xs text-muted">
        Die Kenntnisnahme der Datenschutzhinweise ist immer erforderlich. „Zwingend“ gilt für den
        Onboarding-Abschluss; Widerrufsrechte bleiben unberührt. Änderungen gelten für neue
        Erklärungen, bestehende Nachweise bleiben unverändert.
      </p>

      <div className="space-y-3">
        {options.map((option) => (
          <div
            key={option.id}
            className={`rounded-md border p-4 ${
              option.active ? 'border-default' : 'border-dashed border-strong opacity-75'
            }`}
          >
            <div className="flex flex-col-reverse gap-3 sm:flex-row sm:items-start sm:justify-between">
              <div className="min-w-0 flex-1 space-y-3">
                <div className="flex items-center gap-2 flex-wrap">
                  {option.builtin ? (
                    <span className="font-medium text-primary">{option.label}</span>
                  ) : (
                    <>
                      <label className="sr-only" htmlFor={`consent-option-${option.id}-label`}>
                        Bezeichnung der Einwilligung
                      </label>
                      <input
                        id={`consent-option-${option.id}-label`}
                        value={option.label}
                        onChange={(event) => patch(option.id, { label: event.target.value })}
                        className="input min-w-0 w-full flex-1"
                        placeholder="Bezeichnung der Einwilligung *"
                        maxLength={300}
                        required={option.active}
                      />
                    </>
                  )}
                  {option.builtin && <span className="badge-gray">Standard</span>}
                  {!option.active && <span className="badge-yellow">deaktiviert</span>}
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  <div>
                    {option.builtin ? (
                      <>
                        <p className="label-sm">Bereich</p>
                        <p className="text-sm text-secondary py-2">
                          {SECTION_LABELS[option.section]}
                        </p>
                      </>
                    ) : (
                      <>
                        <label className="label-sm" htmlFor={`consent-option-${option.id}-section`}>
                          Bereich
                        </label>
                        <select
                          id={`consent-option-${option.id}-section`}
                          value={option.section}
                          onChange={(event) => {
                            const section = event.target.value as ConsentOptionSection;
                            patch(option.id, { section });
                          }}
                          className="input"
                        >
                          {(Object.keys(SECTION_LABELS) as ConsentOptionSection[]).map(
                            (section) => (
                              <option key={section} value={section}>
                                {SECTION_LABELS[section]}
                              </option>
                            ),
                          )}
                        </select>
                      </>
                    )}
                  </div>
                  <div>
                    <label
                      className="label-sm flex items-center gap-1"
                      htmlFor={`consent-option-${option.id}-provider`}
                    >
                      <Link2 className="h-3.5 w-3.5" /> Dienstleister (optional)
                    </label>
                    <select
                      id={`consent-option-${option.id}-provider`}
                      value={option.serviceProviderId ?? ''}
                      onChange={(event) =>
                        patch(option.id, { serviceProviderId: event.target.value || null })
                      }
                      className="input"
                    >
                      <option value="">— keiner —</option>
                      {option.serviceProviderId !== null &&
                        !providers.some((provider) => provider.id === option.serviceProviderId) && (
                          <option value={option.serviceProviderId}>
                            — nicht verfügbar; bitte Verknüpfung ändern —
                          </option>
                        )}
                      {providers.map((provider) => (
                        <option key={provider.id} value={provider.id}>
                          {provider.name} · {provider.category} · {providerAvvLabel(provider)}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                {!option.builtin && (
                  <div>
                    <label className="label-sm" htmlFor={`consent-option-${option.id}-description`}>
                      Erläuterung (optional)
                    </label>
                    <input
                      id={`consent-option-${option.id}-description`}
                      value={option.description ?? ''}
                      onChange={(event) =>
                        patch(option.id, { description: event.target.value || null })
                      }
                      className="input"
                      maxLength={1000}
                      placeholder="Kurzer Hinweis, der neben der Checkbox erscheint"
                    />
                  </div>
                )}

                {option.active && (
                  <div className="flex flex-wrap gap-x-6 gap-y-2 rounded-md border border-default bg-surface-raised p-3">
                    <label className="flex items-start gap-2 text-sm text-secondary">
                      <input
                        type="checkbox"
                        checked={option.required}
                        onChange={(event) => patch(option.id, { required: event.target.checked })}
                        className="switch mt-0.5"
                      />
                      <span>
                        Zwingend
                        <span className="block text-xs text-muted">
                          Ohne Bestätigung kann das Onboarding nicht abgeschlossen werden.
                        </span>
                      </span>
                    </label>
                    <label className="flex items-start gap-2 text-sm text-secondary">
                      <input
                        type="checkbox"
                        checked={option.recommended}
                        onChange={(event) =>
                          patch(option.id, { recommended: event.target.checked })
                        }
                        className="switch mt-0.5"
                      />
                      <span>
                        Als Empfehlung hervorheben
                        <span className="block text-xs text-muted">
                          Bleibt im Portal ungekreuzt; die Person muss die Option aktiv anklicken.
                        </span>
                      </span>
                    </label>
                  </div>
                )}
              </div>

              <div className="shrink-0 self-end sm:self-start">
                {option.builtin ? (
                  <label className="flex items-center gap-2 text-sm text-secondary">
                    <input
                      type="checkbox"
                      checked={option.active}
                      onChange={(event) =>
                        patch(
                          option.id,
                          event.target.checked
                            ? { active: true }
                            : { active: false, required: false, recommended: false },
                        )
                      }
                      className="switch"
                    />
                    Aktiv
                  </label>
                ) : option.active ? (
                  <button
                    type="button"
                    onClick={() => removeCustom(option.id)}
                    className="text-disabled hover:text-red-700 p-2"
                    title="Für neue Erklärungen entfernen"
                    aria-label={`${option.label || 'Eigene Option'} entfernen`}
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => patch(option.id, { active: true })}
                    className="btn-secondary text-xs py-1"
                  >
                    Reaktivieren
                  </button>
                )}
              </div>
            </div>
          </div>
        ))}
      </div>

      <button type="button" onClick={addCustom} className="btn-secondary">
        <Plus className="h-4 w-4" /> Eigene Option anlegen
      </button>

      {state && !state.ok && state.error && (
        <div className="alert-error-sm" role="alert">
          {state.error}
        </div>
      )}
      {state?.ok && (
        <div className="alert-success-sm" role="status">
          Einwilligungsoptionen wurden gespeichert.
        </div>
      )}

      <div className="flex justify-end">
        <button type="submit" className="btn-primary" disabled={isPending}>
          <Save className="h-4 w-4" />
          {isPending ? 'Speichert…' : 'Optionen speichern'}
        </button>
      </div>
    </form>
  );
}
