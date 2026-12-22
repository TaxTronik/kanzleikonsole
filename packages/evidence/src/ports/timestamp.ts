// =============================================================================
// TimestampPort — Adapter für RFC-3161-Zeitstempel.
//
// Entwicklung und Tests: LocalTimestampAdapter (Self-Timestamp, keine externe
// TSA). Produktion: Rfc3161HttpAdapter (rfc3161-http.ts). Der Adapter wird in
// apps/web/src/server/container.ts bzw. apps/worker/src/container.ts verdrahtet.
// =============================================================================

export interface TimestampResult {
  /** ISO-8601-Zeitstempel der Versiegelung (UTC). */
  timestampedAt: string;
  /** Optionales TSA-Request-Blob (DER-encoded, falls echte TSA). */
  tsaRequestBlob: Uint8Array | null;
  /** Optionales TSA-Response-Blob (DER-encoded, falls echte TSA). */
  tsaResponseBlob: Uint8Array | null;
  /** Seriennummer der Stempel-Antwort, falls vorhanden. */
  tsaSerial: string | null;
}

export interface TimestampPort {
  /**
   * Adapter-Modus — vom Verify-Report IMMER ausgewiesen (Audit-Transparenz).
   *   'local'   = Self-Timestamp, keine externe Wahrheitsquelle (nur Dev/Test).
   *   'rfc3161' = echte externe TSA mit kryptografisch prüfbarer Antwort.
   * Eine app, die die App-Uhr speichert und „TSA-Zeit" nennt, ist eine Audit-
   * Falle; deshalb muss der Modus jederzeit sichtbar sein.
   */
  readonly mode: 'local' | 'rfc3161';

  /**
   * Liefert einen Zeitstempel über die übergebenen Bytes (typischerweise
   * der Tages-Spitzen-Hash der Audit-Chain).
   */
  timestamp(payload: Uint8Array): Promise<TimestampResult>;

  /**
   * Verifiziert ein gespeichertes TSA-Response-Blob gegen den ursprünglichen
   * Payload. Der lokale Adapter kann kein Token prüfen und weist es ab.
   */
  verify(payload: Uint8Array, response: Uint8Array | null): Promise<boolean>;

  /**
   * Optional: wie verify(), liefert aber zusätzlich, ob die Cert-Kette bis zu
   * einem hinterlegten Trust-Anchor validiert (`trustAnchored`). Nur der
   * HTTP-Adapter implementiert das; ein lediglich korrekt signiertes Token
   * ohne vertrauenswürdige Zertifikatskette liefert `ok: false`. `genTime` ist
   * der von der Zeitstempelstelle bestätigte Zeitpunkt eines gültigen Tokens.
   */
  verifyDetailed?(
    payload: Uint8Array,
    response: Uint8Array | null,
  ): Promise<{ ok: boolean; trustAnchored: boolean; genTime?: Date }>;
}

// -----------------------------------------------------------------------------
// LocalTimestampAdapter — Self-Timestamp ohne externe TSA.
//
// **Nicht für Produktion.** Vor Produktivstart zwingend durch echte TSA ersetzen.
// Speichert nur den UTC-Zeitstempel und nie ein Token. verify() lässt deshalb nur
// Siegel ohne Token als lokale Evidenz gelten.
// -----------------------------------------------------------------------------
export class LocalTimestampAdapter implements TimestampPort {
  readonly mode = 'local' as const;

  async timestamp(_payload: Uint8Array): Promise<TimestampResult> {
    return {
      timestampedAt: new Date().toISOString(),
      tsaRequestBlob: null,
      tsaResponseBlob: null,
      tsaSerial: null,
    };
  }

  async verify(_payload: Uint8Array, response: Uint8Array | null): Promise<boolean> {
    // A3: Self-Timestamp ohne externe Quelle → es GIBT keine unabhängige Wahrheit,
    // gegen die geprüft werden könnte. Ein vorhandenes Token stammt nicht von
    // diesem Adapter und ist hier nicht prüfbar; es gilt nie als bestätigt.
    return !response;
  }
}

// -----------------------------------------------------------------------------
// LocalVerificationAdapter — Prüfport für Ketten mit lokalen Siegeln.
//
// Nur außerhalb der Produktion: Siegel ohne Token gelten als lokale Evidenz,
// jedes vorhandene Token prüft der externe Port kryptografisch.
// -----------------------------------------------------------------------------
export class LocalVerificationAdapter implements TimestampPort {
  readonly mode = 'local' as const;

  constructor(private readonly external: TimestampPort) {}

  async timestamp(_payload: Uint8Array): Promise<TimestampResult> {
    throw new Error('LocalVerificationAdapter prüft nur und stempelt nicht.');
  }

  async verify(payload: Uint8Array, response: Uint8Array | null): Promise<boolean> {
    return response ? this.external.verify(payload, response) : true;
  }
}
