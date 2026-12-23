// =============================================================================
// /staff/clients/:id/edit — Mandanten-Stammdaten-Bearbeitung
//
// Zwei klar getrennte Sektionen:
//   1. Verwaltungsdaten (frei änderbar): DATEV/Addison-Nr, Notizen, Mails,
//      Bearbeiter-Zuordnung
//   2. GwG-relevante Daten: Name, Adresse, Rechtsform.
//      Änderungen lösen fail-closed eine GwG-Re-Verifikation aus: Ein
//      bearbeitbarer Entwurf wird geöffnet und der Mandant bis zur erneuten
//      Berufsträger-Freigabe deaktiviert.
// =============================================================================

import { notFound } from 'next/navigation';
import Link from 'next/link';
import { ArrowLeft, AlertTriangle } from 'lucide-react';
import { requireClientPageAccess } from '@/server/auth/client-page-access';
import { isStaffAdmin } from '@/server/auth/rbac';
import { withTenantContext } from '@taxtronik/db';
import { CustomFieldsForm } from './custom-fields-form';
import { SavedMessageScope } from '@/components/saved-message';
import { TaxMasterDataForm } from '@/components/tax-master-data-form';
import { loadTaxMasterDataTx } from '@/server/tax-master-data/service';
import { saveTaxMasterDataAction } from './tax-actions';
import { assertClientAccessTx } from '@/server/auth/rbac';
import {
  AdminFieldsForm,
  ResponsibilitiesForm,
  GwgFieldsForm,
  MandateForm,
  StammdatenField as Field,
} from './stammdaten-forms';
import { ProvidedFieldError } from '@/components/form-errors';
import { CLIENT_KIND_LABELS } from '@/lib/domain-labels';
import { CLIENT_TEXT_LIMITS } from '@/lib/text-limits';
import { readOptions } from '@/lib/auswahl-optionen';
import { formRevision } from '@/server/actions/form-revision';
import { loadFormerStaffTx } from '@/server/util/former-staff';
import { adminFields, gwgFields, responsibilityIds } from './stammdaten-stand';

export default async function ClientEditPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const session = await requireClientPageAccess(id);
  const { tenantId, staffId } = session.user;

  const data = await withTenantContext(
    { tenantId, actorId: staffId, actorType: 'STAFF' },
    async (tx) => {
      await assertClientAccessTx(tx, session, id);
      const client = await tx.client.findUnique({
        where: { id },
        include: { responsibilities: true },
      });
      if (!client) return null;
      const [staff, customDefs, customValues] = await Promise.all([
        tx.staffUser.findMany({
          where: { active: true, roles: { some: {} } },
          orderBy: { fullName: 'asc' },
          select: { id: true, fullName: true, email: true, isProfessional: true },
        }),
        tx.clientCustomFieldDef.findMany({
          where: { active: true },
          orderBy: [{ position: 'asc' }, { createdAt: 'asc' }],
        }),
        tx.clientCustomFieldValue.findMany({
          where: { clientId: id },
        }),
      ]);
      const { berufstraegerIds, hauptbearbeiterIds } = responsibilityIds(client.responsibilities);
      return {
        client,
        staff,
        formerStaff: await loadFormerStaffTx(
          tx,
          [...berufstraegerIds, ...hauptbearbeiterIds],
          staff,
        ),
        customDefs,
        customValues,
        taxData: await loadTaxMasterDataTx(tx, tenantId, id),
      };
    },
  );
  if (!data) notFound();
  const { client, staff, formerStaff, customDefs, customValues, taxData } = data;
  const isAdmin = isStaffAdmin(session);

  const customDefsForKind = customDefs.filter(
    (d) => d.appliesTo.length === 0 || d.appliesTo.includes(client.kind),
  );
  const valuesById = new Map(customValues.map((v) => [v.fieldId, v.value]));
  const assigned = responsibilityIds(client.responsibilities);
  const berufstraegerIds = new Set(assigned.berufstraegerIds);
  const hauptbearbeiterIds = new Set(assigned.hauptbearbeiterIds);

  return (
    <div className="p-8 pb-16 max-w-4xl">
      <Link href={`/staff/clients/${id}`} className="back-link">
        <ArrowLeft className="h-4 w-4" /> Zurück zum Mandanten
      </Link>

      <h1 className="text-2xl font-bold text-primary mb-1">Stammdaten bearbeiten</h1>
      <p className="text-muted text-sm mb-6">{client.name}</p>

      {/* Sektion 1: Verwaltungsdaten (frei änderbar) */}
      <AdminFieldsForm clientId={client.id} revision={formRevision(adminFields(client))}>
        <div className="grid grid-cols-2 gap-4">
          <Field label="DATEV-Nr." name="datevNo" defaultValue={client.datevNo ?? ''} />
          <Field label="Addison-Nr." name="addisonNo" defaultValue={client.addisonNo ?? ''} />
          <Field
            label="Rechnungs-E-Mail"
            name="invoiceEmail"
            type="email"
            defaultValue={client.invoiceEmail ?? ''}
          />
          <div>
            <label className="label-sm" htmlFor="client-priority">
              Priorität
            </label>
            <select
              key={client.priority ?? ''}
              id="client-priority"
              name="priority"
              defaultValue={client.priority ?? ''}
              className="input w-full"
            >
              <option value="">— keine —</option>
              <option value="A">A — wichtigster Mandant</option>
              <option value="B">B — Standard</option>
              <option value="C">C — nachrangig</option>
            </select>
            <ProvidedFieldError name="priority" />
          </div>
        </div>
        <div className="mt-4">
          <label className="label-sm" htmlFor="client-internal-notes">
            Interne Akten-Notiz{' '}
            <span className="text-disabled">(nur Kanzlei, nie für Mandant sichtbar)</span>
          </label>
          <textarea
            id="client-internal-notes"
            name="internalNotes"
            defaultValue={client.internalNotes ?? ''}
            rows={4}
            maxLength={CLIENT_TEXT_LIMITS.internalNotes}
            className="input w-full font-mono text-sm"
            placeholder="Markdown — Hintergrundinformationen, Hinweise zum Mandanten, persönliche Eigenheiten…"
          />
          <ProvidedFieldError name="internalNotes" />
        </div>
        <div className="mt-4 border-t border-default pt-4">
          <label
            className="flex items-start gap-3"
            htmlFor="client-confidential"
            aria-label="Vertraulicher Mandant"
          >
            <input
              id="client-confidential"
              type="checkbox"
              name="vertraulich"
              defaultChecked={client.vertraulich}
              disabled={!isAdmin}
              className="mt-1 rounded border-strong text-brand-600 disabled:opacity-50"
            />
            <span>
              <span className="block text-sm font-medium text-primary">Vertraulicher Mandant</span>
              <span className="block text-xs text-muted">
                Im offenen Zugriffsmodell bleibt dieser Mandant trotzdem auf Admin/Partner und die
                zugeordneten Berufsträger/Hauptbearbeiter beschränkt (Konflikt-/
                Geheimhaltungsfälle).
                {!isAdmin && (
                  <span className="block text-disabled mt-0.5">
                    Nur Admin/Partner kann das ändern.
                  </span>
                )}
              </span>
            </span>
          </label>
          <ProvidedFieldError name="vertraulich" />
        </div>
      </AdminFieldsForm>

      {taxData.anonymized ? (
        <p className="text-sm text-muted">
          Die steuerlichen Stammdaten dieses Mandanten wurden anonymisiert.
        </p>
      ) : (
        <SavedMessageScope key={client.id}>
          <TaxMasterDataForm
            key={taxData.revision}
            clientId={client.id}
            initial={taxData.draft}
            revision={taxData.revision}
            action={saveTaxMasterDataAction}
          />
        </SavedMessageScope>
      )}

      {/* Bearbeiter-Zuordnung */}
      <ResponsibilitiesForm clientId={client.id} revision={formRevision(assigned)}>
        {formerStaff.length > 0 && (
          <p className="mb-3 text-sm text-amber-700">
            {`Bisher zuständig, nicht mehr wählbar: ${formerStaff.map((s) => s.fullName).join(', ')}. Speichern entfernt diese Zuordnung.`}
          </p>
        )}
        {Array.from(berufstraegerIds).some(
          (assignedId) =>
            !staff.some((person) => person.id === assignedId && person.isProfessional),
        ) && (
          <p role="alert" className="mb-3 text-sm text-amber-700">
            Eine bestehende Berufsträgerzuordnung ist nicht mehr aktiv oder qualifiziert. Bitte
            einen verfügbaren Berufsträger auswählen; Speichern ersetzt die ungültigen Zuordnungen.
          </p>
        )}
        <div className="mb-4">
          <p className="text-xs font-medium text-secondary mb-2">
            Berufsträger (mind. einer; Mehrfachauswahl bei geteilten Mandaten)
          </p>
          <div className="space-y-2">
            {staff
              .filter((s) => s.isProfessional)
              .map((s) => (
                <label key={s.id} className="flex items-center gap-3 text-sm">
                  <input
                    type="checkbox"
                    name="berufstraegerIds"
                    value={s.id}
                    defaultChecked={berufstraegerIds.has(s.id)}
                    className="rounded border-strong text-brand-600"
                  />
                  <span className="text-primary">{s.fullName}</span>
                  <span className="text-xs text-muted">{s.email}</span>
                </label>
              ))}
          </div>
          <ProvidedFieldError name="berufstraegerIds" />
        </div>
        <div>
          <p className="text-xs font-medium text-secondary mb-2">Bearbeiter (Mehrfachauswahl)</p>
          <div className="space-y-2">
            {staff.map((s) => (
              <label key={s.id} className="flex items-center gap-3 text-sm">
                <input
                  type="checkbox"
                  name="hauptbearbeiterIds"
                  value={s.id}
                  defaultChecked={hauptbearbeiterIds.has(s.id)}
                  className="rounded border-strong text-brand-600"
                />
                <span className="text-primary">{s.fullName}</span>
                <span className="text-xs text-muted">{s.email}</span>
              </label>
            ))}
          </div>
          <ProvidedFieldError name="hauptbearbeiterIds" />
        </div>
      </ResponsibilitiesForm>

      {/* Custom-Felder (tenant-individuell) */}
      {customDefsForKind.length > 0 && (
        <div className="mb-6">
          <CustomFieldsForm
            clientId={client.id}
            defs={customDefsForKind.map((d) => ({
              id: d.id,
              key: d.key,
              label: d.label,
              type: d.type as
                'TEXT' | 'TEXTAREA' | 'NUMBER' | 'MONEY' | 'DATE' | 'SELECT' | 'CHECKBOX' | 'URL',
              helpText: d.helpText,
              options: readOptions(d.options),
            }))}
            initialValues={Object.fromEntries(
              customDefsForKind.map((d) => [d.id, valuesById.get(d.id) ?? null]),
            )}
          />
        </div>
      )}

      {/* Sektion 2: GwG-relevante Daten */}
      <GwgFieldsForm clientId={client.id} revision={formRevision(gwgFields(client))}>
        <div className="flex items-start gap-3 mb-4">
          <AlertTriangle className="h-5 w-5 text-amber-600 mt-0.5 shrink-0" />
          <div>
            <h2 className="text-sm font-medium text-primary">GwG-relevante Stammdaten</h2>
            <p className="text-xs text-amber-700 mt-1">
              Änderungen an Name, Adresse oder Rechtsform lassen eine Freigabe der GwG-Prüfung
              verfallen und öffnen sie als Entwurf neu. Der Mandant ist bis zur erneuten Freigabe
              inaktiv und muss erneut identifiziert werden (§§ 10 ff. GwG).
            </p>
          </div>
        </div>
        <div className="grid grid-cols-2 gap-4">
          <Field label="Firma / Name" name="name" defaultValue={client.name} required colspan={2} />
          <div>
            <label className="label-sm" htmlFor="client-kind">
              Rechtsform
            </label>
            <select
              key={client.kind}
              id="client-kind"
              name="kind"
              defaultValue={client.kind}
              className="input w-full"
              required
            >
              {Object.entries(CLIENT_KIND_LABELS).map(([k, l]) => (
                <option key={k} value={k}>
                  {l}
                </option>
              ))}
            </select>
            <ProvidedFieldError name="kind" />
          </div>
          <Field label="Straße" name="street" defaultValue={client.street ?? ''} colspan={2} />
          <Field label="PLZ" name="postalCode" defaultValue={client.postalCode ?? ''} />
          <Field label="Ort" name="city" defaultValue={client.city ?? ''} />
          <Field label="Land (ISO 2)" name="countryIso" defaultValue={client.countryIso ?? ''} />
        </div>
      </GwgFieldsForm>

      {isAdmin && (
        <MandateForm
          clientId={client.id}
          mandateEndedAt={client.mandateEndedAt ? client.mandateEndedAt.toISOString() : null}
        />
      )}
    </div>
  );
}
