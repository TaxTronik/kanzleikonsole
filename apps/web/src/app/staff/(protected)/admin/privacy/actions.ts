'use server';

import { z } from 'zod';
import { withTenantContext } from '@taxtronik/db';
import {
  ActionError,
  parseFormData,
  staffAction,
  type ActionResult,
} from '@/server/actions/staff-action';
import {
  readPrivacyConfigTx,
  writePrivacyConfigTx,
  type PrivacyConfig,
} from '@/server/privacy/notice';
import {
  defaultConsentOptionsCatalog,
  normalizeConsentOptionsCatalog,
  type ConsentOptionsCatalog,
} from '@/server/privacy/consent';
import {
  assertConsentCatalogProviderLinksTx,
  CONSENT_OPTIONS_SETTING_KEY,
} from '@/server/privacy/consent-catalog';
import { lockConsentCatalogTx } from '@/server/privacy/catalog-lock';
import { audit } from '@/server/actions/audit';
import { formDefault } from '@/server/actions/form-data';
import { assertFormRevision, formRevision } from '@/server/actions/form-revision';

const Schema = z.object({
  responsibleBody: formDefault('', z.string().max(2000).default('')),
  dpoContact: formDefault('', z.string().max(1000).default('')),
  supervisoryAuthority: formDefault('', z.string().max(1000).default('')),
  privacyContact: formDefault('', z.string().max(1000).default('')),
  drittlandServices: formDefault('', z.string().max(2000).default('')),
  expectedRevision: z.string().optional().nullable(),
});

export async function savePrivacyConfigAction(
  _prev: ActionResult | null,
  formData: FormData,
): Promise<ActionResult & { revision?: string }> {
  // Kanzlei-weite Datenschutzangaben → nur ADMIN/PARTNER.
  return staffAction({
    guard: { requireAdmin: true },
    run: async ({ tenantId, staffId, ctx }) => {
      const parsed = parseFormData(Schema, formData, {
        absentAsNull: true,
        errorMessage: 'Validierungsfehler.',
      });
      if (!parsed.ok) return parsed;

      const cfg: PrivacyConfig = {
        responsibleBody: parsed.data.responsibleBody.trim(),
        dpoContact: parsed.data.dpoContact.trim() || 'nicht benannt',
        supervisoryAuthority: parsed.data.supervisoryAuthority.trim(),
        privacyContact: parsed.data.privacyContact.trim(),
        drittlandServices: parsed.data.drittlandServices.trim() || 'keine',
      };

      const revision = await withTenantContext(ctx, async (tx) => {
        await lockConsentCatalogTx(tx, tenantId);
        assertFormRevision(
          parsed.data.expectedRevision,
          await readPrivacyConfigTx(tx, tenantId),
          'Die Datenschutzangaben',
        );
        await writePrivacyConfigTx(tx, tenantId, staffId, cfg);
        await audit(tx, ctx, {
          action: 'privacy.config.update',
          resourceType: 'tenant_setting',
          after: {
            hasResponsibleBody: cfg.responsibleBody !== '',
            hasSupervisoryAuthority: cfg.supervisoryAuthority !== '',
            hasPrivacyContact: cfg.privacyContact !== '',
          },
        });
        return formRevision(await readPrivacyConfigTx(tx, tenantId));
      });
      return { revision };
    },
    revalidate: '/staff/admin/privacy',
  });
}

const CatalogFormSchema = z.object({
  catalogJson: z.string().min(2).max(100_000),
  expectedRevision: z.union([z.literal('missing'), z.string().datetime()]),
});

/** Stand des gespeicherten Katalogs, wie ihn die Seite dem Formular mitgibt. */
function catalogRevision(stored: { updatedAt: Date } | null): string {
  return stored?.updatedAt.toISOString() ?? 'missing';
}

function catalogAuditView(catalog: ConsentOptionsCatalog) {
  return catalog.options.map((option) => ({
    id: option.id,
    builtin: option.builtin,
    section: option.section,
    label: option.label,
    description: option.description,
    active: option.active,
    required: option.required,
    recommended: option.recommended,
    sortOrder: option.sortOrder,
    serviceProviderId: option.serviceProviderId,
  }));
}

/**
 * Kanzlei-spezifischer Checkbox-Katalog; Entfernen bedeutet Deaktivieren. `revision`
 * ist der gespeicherte Stand (`<FormRevision>`).
 */
export async function saveConsentOptionsAction(
  _prev: ActionResult | null,
  formData: FormData,
): Promise<ActionResult & { revision?: string }> {
  return staffAction({
    guard: { requireAdmin: true },
    run: async ({ tenantId, staffId, ctx }) => {
      const form = parseFormData(CatalogFormSchema, formData);
      if (!form.ok) return { ok: false, error: 'Einwilligungskatalog ist zu groß oder fehlt.' };

      let submitted: ConsentOptionsCatalog;
      try {
        submitted = normalizeConsentOptionsCatalog(JSON.parse(form.data.catalogJson));
      } catch {
        return { ok: false, error: 'Einwilligungskatalog enthält ungültige Angaben.' };
      }

      const revision = await withTenantContext(ctx, async (tx) => {
        await lockConsentCatalogTx(tx, tenantId);
        const readStored = () =>
          tx.tenantSetting.findUnique({
            where: { tenantId_key: { tenantId, key: CONSENT_OPTIONS_SETTING_KEY } },
            select: { value: true, updatedAt: true },
          });
        const stored = await readStored();
        if (catalogRevision(stored) !== form.data.expectedRevision) {
          throw new ActionError(
            'Der Einwilligungskatalog wurde zwischenzeitlich geändert. Bitte Seite neu laden und Änderungen erneut prüfen.',
          );
        }
        let before = defaultConsentOptionsCatalog();
        let invalidStoredCatalog = false;
        if (stored) {
          try {
            before = normalizeConsentOptionsCatalog(stored.value);
          } catch {
            // Das ACP ist der explizite Reparaturpfad. Laufende Erfassungen
            // bleiben bei einem korrupten Katalog fail-closed, Admins dürfen ihn
            // aber durch einen erneut vollständig validierten Katalog ersetzen.
            invalidStoredCatalog = true;
          }
        }
        // Ein Browser darf Definitionen nicht physisch aus der Historie entfernen.
        // Fehlende bestehende Custom-Optionen werden als inaktiv fortgeschrieben.
        const submittedIds = new Set(submitted.options.map((option) => option.id));
        const removedCustom = before.options
          .filter((option) => !option.builtin && !submittedIds.has(option.id))
          .map((option) => ({
            ...option,
            active: false,
            required: false,
            recommended: false,
          }));
        const next = normalizeConsentOptionsCatalog({
          version: 2,
          options: [...submitted.options, ...removedCustom],
        });

        // Wirft ActionError mit UI-tauglicher Meldung; andere Fehler ordnet das
        // zentrale toActionError ein (keine rohen Fehlertexte, F-03).
        await assertConsentCatalogProviderLinksTx(tx, tenantId, next);
        if (stored) {
          const updated = await tx.tenantSetting.updateMany({
            where: {
              tenantId,
              key: CONSENT_OPTIONS_SETTING_KEY,
              updatedAt: stored.updatedAt,
            },
            data: { value: next as object, updatedBy: staffId },
          });
          if (updated.count === 0) {
            throw new ActionError(
              'Der Einwilligungskatalog wurde parallel geändert. Bitte Seite neu laden.',
            );
          }
        } else {
          try {
            await tx.tenantSetting.create({
              data: {
                tenantId,
                key: CONSENT_OPTIONS_SETTING_KEY,
                value: next as object,
                updatedBy: staffId,
              },
            });
          } catch (error) {
            if ((error as { code?: string }).code === 'P2002') {
              throw new ActionError(
                'Der Einwilligungskatalog wurde parallel angelegt. Bitte Seite neu laden.',
              );
            }
            throw error;
          }
        }
        await audit(tx, ctx, {
          action: 'privacy.consent_options.update',
          resourceType: 'tenant_setting',
          resourceId: CONSENT_OPTIONS_SETTING_KEY,
          before: invalidStoredCatalog
            ? { invalidStoredCatalog: true, storedValue: stored?.value ?? null }
            : { version: before.version, options: catalogAuditView(before) },
          after: { version: next.version, options: catalogAuditView(next) },
        });
        return catalogRevision(await readStored());
      });
      return { revision };
    },
    revalidate: '/staff/admin/privacy',
  });
}
