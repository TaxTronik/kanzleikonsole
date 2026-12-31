import { env } from '@taxtronik/config';
import { EvidenceService, createRfc3161Adapter, selectTsa } from '@taxtronik/evidence';

/**
 * Dienst für die Nachrechnung der Prüfkette (AUDIT-VERIFY-ALERT-001). Auswahl wie im
 * Worker: ENV, danach GlobalSign. Der Adapter bringt die Trust-Roots mit (Standard und
 * wahlweise eigene über TSA_TRUSTED_ROOTS_FILE).
 */
export const chainService = new EvidenceService(
  createRfc3161Adapter(selectTsa(undefined, env.TIMESTAMP_AUTHORITY_URL).url),
);
