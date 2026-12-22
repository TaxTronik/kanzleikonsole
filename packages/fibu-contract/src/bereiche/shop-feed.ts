// =============================================================================
// Shop-Anbindung (Protokoll hk-fibu-feed/1)
// Fachkatalog: FIBU-SHOP-FEED-001 (ungeprüfter Entwurf)
//
// Eingaben aus `apps/web/src/server/fibu/shop-feed/endpoint.ts` (76ca3380).
// Gespeichert wird nur öffentliches Material; Client-Schlüssel und
// HMAC-Geheimnisse liegen beim Worker von fibu. `HMAC_KEY_ID_MUSTER` und
// `MAX_SEITE_EREIGNISSE` müssen den Werten in `@fibu/shop-feed-contract`
// gleichen (Test `schemas.test.ts`); der Vertrag hängt nur von zod ab, damit
// die Konsole ihn ohne weitere Pakete vendoren kann.
// =============================================================================

import { z } from 'zod';
import { freitext, gespeichert, IsoDatumSchema, UuidSchema, ZeitpunktSchema } from './gemeinsam';

/** Gleich `HMAC_KEY_ID_PATTERN` in `@fibu/shop-feed-contract` (hmac.ts). */
export const HMAC_KEY_ID_MUSTER = /^[A-Za-z0-9_-]{1,32}$/;
/** Gleich `MAX_PAGE_EVENTS` in `@fibu/shop-feed-contract` (constants.ts). */
export const MAX_SEITE_EREIGNISSE = 500;

const FeedSchluesselSchema = z
  .object({
    keyId: z.string().regex(/^[0-9a-f]{16}$/, 'Schlüssel-ID: 16 Hexadezimalzeichen'),
    publicKeyPem: z.string().trim().min(1).max(4_096),
    validFrom: z.iso.datetime({ offset: true }),
    validUntil: z.iso.datetime({ offset: true }).nullable(),
  })
  .strict();

export const ShopAnbindungBodySchema = z
  .object({
    baseUrl: z.string().trim().min(1).max(200),
    expectedProducerEnv: z.enum(['production', 'staging', 'test']).default('production'),
    clientCertSha256: z
      .string()
      .trim()
      .regex(/^[0-9a-fA-F]{64}$/, 'SHA-256 des Client-Zertifikats: 64 Hexadezimalzeichen')
      .transform((value) => value.toLowerCase()),
    hmacKeyIds: z.array(z.string().regex(HMAC_KEY_ID_MUSTER)).min(1).max(5),
    feedKeys: z.array(FeedSchluesselSchema).min(1).max(20),
    signerKeys: z.array(FeedSchluesselSchema).max(20).default([]),
    pageLimit: z.number().int().min(1).max(MAX_SEITE_EREIGNISSE).default(200),
    active: z.boolean().default(true),
  })
  .strict();

export const ShopAnbindungAntwortSchema = z
  .object({ endpointId: UuidSchema, revision: z.number().int().positive(), changed: z.boolean() })
  .strict();

export const ShopEntsperrenBodySchema = z.object({ reason: freitext(10, 1_000) }).strict();

export const ShopEntsperrenAntwortSchema = z.object({ endpointId: UuidSchema }).strict();

export const ShopAbrufBodySchema = z
  .object({
    mode: z.enum(['PULL', 'RECONCILE']),
    day: IsoDatumSchema.optional(),
  })
  .strict()
  .refine((value) => value.mode === 'RECONCILE' || value.day === undefined, {
    message: 'Ein Kalendertag gehört nur zum Tagesabgleich',
    path: ['day'],
  });

/** Stand der Anbindung für die Profi-Oberfläche (nur öffentliches Material). */
export const ShopStandAntwortSchema = z
  .object({
    endpoint: z
      .object({
        id: UuidSchema,
        revision: z.number().int().positive(),
        baseUrl: gespeichert(200),
        expectedProducerEnv: z.enum(['production', 'staging', 'test']),
        hmacKeyIds: z.array(gespeichert(32)).max(5),
        feedKeyIds: z.array(gespeichert(16)).max(20),
        signerKeyIds: z.array(gespeichert(16)).max(20),
        pageLimit: z.number().int().min(1).max(MAX_SEITE_EREIGNISSE),
        active: z.boolean(),
        updatedAt: ZeitpunktSchema,
      })
      .strict()
      .nullable(),
    cursor: z
      .object({
        lastSeq: z.string().regex(/^\d{1,19}$/),
        blockedAt: ZeitpunktSchema.nullable(),
        blockedReason: gespeichert(2000).nullable(),
        lastRunAt: ZeitpunktSchema.nullable(),
      })
      .strict()
      .nullable(),
    /** Rechnungen mit noch fehlenden Belegen (PDF, XML); fehlt ohne Anbindung. */
    belege: z
      .object({
        offen: z.number().int().nonnegative(),
        /** Davon jetzt abrufbar; die übrigen warten nach einem Fehlversuch. */
        faellig: z.number().int().nonnegative(),
        /** Davon mit abweichender Prüfsumme, Größe oder abweichendem Medientyp. */
        abweichend: z.number().int().nonnegative(),
        /** Empfang der ältesten Rechnung mit fehlendem Beleg. */
        aeltesterSeit: ZeitpunktSchema.nullable(),
      })
      .strict()
      .optional(),
  })
  .strict();
