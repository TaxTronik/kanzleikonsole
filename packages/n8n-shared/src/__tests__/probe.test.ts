import { describe, expect, it } from 'vitest';
import {
  N8N_PING_CHALLENGE,
  N8N_PING_EVENT,
  pingChallengeOk,
  syntheticN8nTestEvent,
  webhookVerificationError,
} from '../probe';

describe('synthetischer Verbindungstest', () => {
  it('baut den Umschlag des Pings mit synthetischer Markierung', () => {
    const body = JSON.parse(
      syntheticN8nTestEvent({
        eventId: 'e1',
        deliveryId: 'd1',
        event: N8N_PING_EVENT,
        tenantId: 't1',
        occurredAt: new Date('2026-12-02T08:00:00.000Z'),
      }),
    ) as Record<string, unknown>;
    expect(body).toMatchObject({
      schemaVersion: 1,
      eventId: 'e1',
      deliveryId: 'd1',
      event: 'taxtronik.ping',
      tenantId: 't1',
      occurredAt: '2026-12-02T08:00:00.000Z',
    });
    expect((body['payload'] as Record<string, unknown>)['synthetic']).toBe(true);
  });

  it('verlangt beim Ping genau die TaxTronik-Challenge', () => {
    const ok = JSON.stringify({ challenge: N8N_PING_CHALLENGE, event: N8N_PING_EVENT });
    expect(pingChallengeOk(N8N_PING_EVENT, ok)).toBe(true);
    expect(pingChallengeOk(N8N_PING_EVENT, JSON.stringify({ challenge: N8N_PING_CHALLENGE }))).toBe(
      false,
    );
    expect(pingChallengeOk(N8N_PING_EVENT, '')).toBe(false);
    expect(pingChallengeOk('request.opened', '')).toBe(true);
    expect(webhookVerificationError({ ok: true, status: 200 }, ok, true)).toBeNull();
    expect(webhookVerificationError({ ok: false, status: 500 }, '', true)).toBe(
      'HTTP 500: leere Antwort',
    );
  });

  it('übernimmt keine NUL-Zeichen der Antwort in die gespeicherte Meldung', () => {
    expect(webhookVerificationError({ ok: false, status: 500 }, 'Workflow\0 defekt\0', true)).toBe(
      'HTTP 500: Workflow defekt',
    );
    expect(webhookVerificationError({ ok: false, status: 500 }, '\0\0', true)).toBe(
      'HTTP 500: leere Antwort',
    );
  });
});
