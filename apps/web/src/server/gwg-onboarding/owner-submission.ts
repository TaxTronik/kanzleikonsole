import { z } from 'zod';
import { IdentityViewportSchema, distinctIdentityViews } from '@/lib/gwg/identity-viewport';
import { validateIdentityDates } from '@/server/gwg/identity-date-validation';
import { personNameSchema } from '@/server/gwg/person-name';
import { IDENTITY_FIELD_LABELS, type IdentityField } from '@/lib/gwg/identity-ocr';
import { GWG_ONBOARDING_PERSON_LIMITS as LIMITS } from '@/lib/text-limits';
import { parseOwnershipShare } from './ownership-share';
import { joinResidence } from './residence';

/**
 * GWG-OCR-ASSIST-001: Felder, die der Mandant aus der lokalen Ausweishilfe
 * übernommen und danach nicht selbst geändert hat. Nur Feldnamen; dient der
 * Kanzlei als Herkunftsangabe, nicht als Prüfnachweis.
 */
export const IdentityAssistedFieldsSchema = z
  .array(z.enum(Object.keys(IDENTITY_FIELD_LABELS) as [IdentityField, ...IdentityField[]]))
  .max(Object.keys(IDENTITY_FIELD_LABELS).length * 2)
  .default([])
  .transform((fields) => [...new Set(fields)]);

/**
 * Serverseitiger Vertrag fuer eine im oeffentlichen GwG-Onboarding erfasste
 * Person. Der PEP-Status hat bewusst keinen Default: Ja oder Nein muss explizit
 * uebermittelt werden.
 */
export const GwgOnboardingOwnerSchema = z
  .object({
    fullName: personNameSchema(LIMITS.fullName),
    birthDate: z.string().date(),
    birthPlace: z.string().trim().min(1, 'Geburtsort ist Pflicht.').max(LIMITS.birthPlace),
    nationality: z
      .string()
      .trim()
      .min(1, 'Staatsangehoerigkeit ist Pflicht.')
      .max(LIMITS.nationality),
    street: z.string().trim().min(1, 'Wohnanschrift (Strasse) ist Pflicht.').max(LIMITS.street),
    postalCode: z.string().trim().min(1, 'Wohnanschrift (PLZ) ist Pflicht.').max(LIMITS.postalCode),
    city: z.string().trim().min(1, 'Wohnanschrift (Ort) ist Pflicht.').max(LIMITS.city),
    countryIso: z.string().trim().min(1, 'Land ist Pflicht.').max(LIMITS.countryIso),
    sharePercent: z.string().trim().min(1, 'Anteil ist Pflicht.').max(LIMITS.sharePercent),
    isPep: z.boolean(),
    idType: z.enum(['PERSONALAUSWEIS', 'REISEPASS']).default('PERSONALAUSWEIS'),
    idNumber: z.string().trim().min(1, 'Ausweisnummer ist Pflicht.').max(LIMITS.idNumber),
    idIssuedBy: z
      .string()
      .trim()
      .min(1, 'Ausstellende Behoerde ist Pflicht.')
      .max(LIMITS.idIssuedBy),
    idIssueDate: z.string().date(),
    idExpiryDate: z.string().date(),
    idFrontDocumentId: z.string().uuid(),
    idBackDocumentId: z.string().uuid(),
    idFrontViewport: IdentityViewportSchema,
    idBackViewport: IdentityViewportSchema,
    identityAssistedFields: IdentityAssistedFieldsSchema,
  })
  .superRefine((owner, ctx) => {
    if (
      (owner.idFrontViewport && owner.idFrontViewport.side !== 'front') ||
      (owner.idBackViewport && owner.idBackViewport.side !== 'back') ||
      (owner.idFrontDocumentId === owner.idBackDocumentId &&
        !distinctIdentityViews(owner.idFrontViewport, owner.idBackViewport))
    ) {
      ctx.addIssue({
        code: 'custom',
        path: ['idBackViewport'],
        message: 'Bitte zwei unterschiedliche Ausweisseiten mit gültigem Quellbezug auswählen.',
      });
    }
    for (const issue of validateIdentityDates({
      birthDate: owner.birthDate,
      issueDate: owner.idIssueDate,
      expiryDate: owner.idExpiryDate,
    })) {
      ctx.addIssue({
        code: 'custom',
        path: [
          issue.field === 'issueDate'
            ? 'idIssueDate'
            : issue.field === 'expiryDate'
              ? 'idExpiryDate'
              : 'birthDate',
        ],
        message: issue.message,
      });
    }
  });

export type GwgOnboardingOwnerInput = z.infer<typeof GwgOnboardingOwnerSchema>;

/** Kanonische Felder fuer den gespeicherten Berechtigten-Snapshot. */
export function toBeneficialOwnerSnapshot(owner: GwgOnboardingOwnerInput) {
  return {
    fullName: owner.fullName,
    birthDate: new Date(`${owner.birthDate}T00:00:00.000Z`),
    birthPlace: owner.birthPlace.trim(),
    nationality: owner.nationality.trim(),
    residence: joinResidence(owner),
    ...parseOwnershipShare(owner.sharePercent),
    isPep: owner.isPep,
    identityAssistedFields: owner.identityAssistedFields,
  };
}
