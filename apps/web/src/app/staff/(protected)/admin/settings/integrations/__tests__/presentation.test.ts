import { describe, expect, it } from 'vitest';
import type { FibuDienstStand } from '@/server/health/checks';
import { presentFibuHealth, presentN8nHealth } from '../presentation';

describe('presentN8nHealth', () => {
  it('zeigt eine alte Loopback-Vorgabe als Migration statt als Host-Fehler', () => {
    const result = presentN8nHealth({
      ok: false,
      url: 'http://localhost:5678/webhook',
      source: 'env',
      legacyMigrationRequired: true,
    });

    expect(result).toMatchObject({
      endpoint: 'Legacy-Vorgabe: http://localhost:5678/webhook',
      status: {
        attention: true,
        label: 'Migration nötig',
        reason: expect.stringContaining('konkrete Workflow-URLs'),
      },
      action: {
        href: '/staff/admin/settings/n8n',
        label: 'Legacy-Konfiguration migrieren',
      },
    });
    expect(JSON.stringify(result)).not.toContain('private/reservierte Adresse');
  });

  it('behält echte Fehler einer normalisierten Verbindung bei', () => {
    const result = presentN8nHealth({
      ok: false,
      url: 'https://n8n.example.test/api/v1',
      source: 'tenant',
      error: 'HTTP 503',
    });

    expect(result.status).toEqual({
      ok: false,
      url: 'https://n8n.example.test/api/v1',
      source: 'tenant',
      error: 'HTTP 503',
    });
    expect(result.action.label).toBe('n8n verwalten');
  });
});

// Fachkatalog: FIBU-DIENST-001 (P18)
describe('presentFibuHealth', () => {
  const stoerung = {
    bereich: 'LAEUFER' as const,
    code: 'DB_57014',
    seit: '2026-12-22T09:05:00.000Z',
    versuche: 1,
    kanzleien: 1,
  };

  const aktiv = { status: 'AKTIV' as const, zuletzt: '2026-12-22T09:05:00.000Z' };

  it('P18: nennt je Störung Bereich, Beginn, Versuche, Kanzleien und Code', () => {
    const { status } = presentFibuHealth({
      status: { ok: true, latencyMs: 4 },
      worker: aktiv,
      stoerungen: [
        stoerung,
        { ...stoerung, bereich: 'PLANER', code: 'DB_08006', versuche: 40, kanzleien: 0 },
      ],
    });
    expect(status).toEqual({
      attention: true,
      label: 'Worker gestört',
      reason:
        'Ausführung von Aufträgen gestört seit 22.12.26, 10:05 (1 Fehlversuch in Folge, 1 Kanzlei betroffen, Code DB_57014). ' +
        'Planung von Aufträgen gestört seit 22.12.26, 10:05 (40 Fehlversuche in Folge, alle Kanzleien betroffen, Code DB_08006).',
    });
  });

  it('FP-A5-01: nennt bei gestörter Datenbank und Zeitlimit die Ursache', () => {
    const grund = (code: string) => {
      const { status } = presentFibuHealth({
        status: { ok: true, latencyMs: 4 },
        worker: aktiv,
        stoerungen: [{ ...stoerung, code }],
      });
      return 'reason' in status ? status.reason : null;
    };
    expect(grund('DATENBANK_GESTOERT')).toContain(
      '(1 Fehlversuch in Folge, 1 Kanzlei betroffen, Datenbank nicht erreichbar oder ausgelastet, Code DATENBANK_GESTOERT).',
    );
    expect(grund('ZEITLIMIT')).toContain('Zeitlimit überschritten, Code ZEITLIMIT');
    expect(grund('constructor')).toContain('1 Kanzlei betroffen, Code constructor');
  });

  it('P18: ein nicht erreichbarer Dienst bleibt ein Fehler', () => {
    const status = { ok: false, error: 'fibu nicht erreichbar.' };
    expect(presentFibuHealth({ status, worker: null, stoerungen: [] }).status).toBe(status);
  });

  it('P18: ein stehender Worker ist ein Hinweis mit eigenem Text, auch neben einer Störung', () => {
    const mit = (worker: FibuDienstStand['worker'], stoerungen: FibuDienstStand['stoerungen']) =>
      presentFibuHealth({ status: { ok: true, latencyMs: 4 }, worker, stoerungen }).status;
    const steht =
      'Der Worker von fibu hat sich zuletzt am 22.12.26, 10:05 gemeldet. Bis er wieder läuft, bleiben seine Aufträge liegen, etwa Tagessiegel, Importe und Exporte.';
    expect(mit({ ...aktiv, status: 'UEBERFAELLIG' }, [])).toEqual({
      attention: true,
      label: 'Worker meldet sich nicht',
      reason: steht,
    });
    // Die Störung nennt den Stand vor dem Ausfall und bleibt sichtbar.
    expect(mit({ ...aktiv, status: 'UEBERFAELLIG' }, [stoerung])).toMatchObject({
      label: 'Worker meldet sich nicht',
      reason: expect.stringMatching(/^Der Worker von fibu .*Code DB_57014\)\.$/),
    });
    expect(mit({ status: 'UNBEKANNT', zuletzt: null }, [])).toMatchObject({
      attention: true,
      label: 'Worker meldet sich nicht',
      reason: expect.stringMatching(/^Von fibu liegt kein Lebenszeichen seines Workers vor\./),
    });
    expect(mit(aktiv, [])).toEqual({ ok: true, latencyMs: 4 });
  });

  it('ein abweichender Vertragsstand ist ein Hinweis und steht auch neben einer Störung', () => {
    const hinweis =
      'fibu hat einen älteren Vertragsstand als die Konsole. Bitte fibu aktualisieren.';
    const status = { ok: true, latencyMs: 4, hinweis };
    expect(presentFibuHealth({ status, worker: aktiv, stoerungen: [] }).status).toEqual({
      attention: true,
      label: 'Vertragsstand abweichend',
      reason: hinweis,
    });
    const gestoert = presentFibuHealth({ status, worker: aktiv, stoerungen: [stoerung] }).status;
    expect(gestoert).toMatchObject({
      label: 'Worker gestört',
      reason: expect.stringMatching(/Code DB_57014\)\. fibu hat einen älteren Vertragsstand/),
    });
  });
});
