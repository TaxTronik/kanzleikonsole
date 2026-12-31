import { z } from 'zod';

export const MASTER_DATA_FIELDS = [
  'name',
  'street',
  'postalCode',
  'city',
  'countryIso',
  'vatId',
  'invoiceEmail',
] as const;
export type MasterDataField = (typeof MASTER_DATA_FIELDS)[number];

const value = z.string().optional().catch(undefined);
const RequestedMasterDataSchema = z
  .object({
    name: value,
    street: value,
    postalCode: value,
    city: value,
    countryIso: value,
    vatId: value,
    invoiceEmail: value,
    taxData: z.unknown().optional(),
  } satisfies Record<MasterDataField | 'taxData', z.ZodType>)
  .catch({});

/**
 * Beantragte Stammdaten, wie das Portal sie gespeichert hat. Unbekannte Felder fallen weg, ein
 * Wert in fremder Form bleibt als `undefined` stehen. Dieselbe Form verlangt
 * `client_master_change_request_fields_form` in der Datenbank.
 */
export function requestedMasterData(stored: unknown): z.infer<typeof RequestedMasterDataSchema> {
  return RequestedMasterDataSchema.parse(stored);
}
