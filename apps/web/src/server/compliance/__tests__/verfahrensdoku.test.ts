// Fachkatalog: GOBD-VERFAHRENSDOKU-001
import { describe, it, expect, vi } from 'vitest';

// Nur der pure Builder wird getestet; den Collector prüft
// verfahrensdoku-db.test.ts gegen PostgreSQL (Modul-Mocks verhindern hier den
// ENV-/DB-Zugriff der transitiv importierten Module).
vi.mock('@taxtronik/db', () => ({ withTenantContext: vi.fn() }));
vi.mock('@/server/settings/modules', () => ({ readModules: vi.fn() }));
vi.mock('@/server/settings/tsa', () => ({ readTsaSettings: vi.fn() }));
// Der pg_dump-Runner zieht Dateizugriffe und Unterprozesse in die Route; das
// Standalone-Paket enthielte dann den ganzen Quellbaum.
vi.mock('@taxtronik/db/pg-tools', () => {
  throw new Error('pg-tools darf im Request-Pfad nicht geladen werden');
});
vi.mock('@taxtronik/evidence', () => ({
  AUDIT_VERIFY_RESULT_SETTING_KEY: 'audit_verify_result',
  BACKUP_DRILL_RESULT_SETTING_KEY: 'backup_drill_result',
}));

import { BOOLEAN_MODULE_KEYS } from '@taxtronik/db/tenant-modules';
import { buildVerfahrensdoku, type VerfahrensdokuData } from '../verfahrensdoku';

const base: VerfahrensdokuData = {
  tenantName: 'Musterkanzlei GmbH',
  generatedAt: '2026-06-10T12:00:00Z',
  generatedBy: 'Anna Muster',
  appVersion: '1.4.0',
  gitSha: 'abc1234',
  deployChannel: 'release',
  modules: {
    bwa: true,
    knowledge: false,
    invoiceMode: 'EXTERNAL',
    poaMode: 'PDF_TEMPLATE',
  } as VerfahrensdokuData['modules'],
  deployments: { tcms: 'disabled', fibu: 'disabled' },
  tsa: { label: 'GlobalSign', source: 'tenant' },
  lastBackupRun: { at: '2026-06-10T03:00:00Z', status: 'SUCCESS' },
  lastSuccessfulBackup: {
    at: '2026-06-10T03:00:00Z',
    finishedAt: '2026-06-10T03:05:00Z',
    sizeBytes: 150 * 1024 * 1024,
  },
  drill: {
    checkedAt: '2026-06-01T05:00:00Z',
    ok: true,
    backupKey: 'pgdump/2026/06/01/x.dump',
    backupFinishedAt: '2026-06-01T03:00:00Z',
    auditChecked: 1234,
    error: null,
  },
  auditVerify: {
    checkedAt: '2026-06-10T02:45:00Z',
    ok: true,
    checked: 5000,
    lastAuditId: '5000',
    sealsChecked: 120,
    sealBreaks: 0,
    anchorsChecked: 240,
    anchorBreaks: 0,
    policyBreaks: [],
    firstBreak: null,
    error: null,
    recovered: false,
  },
  counts: {
    staffActive: 12,
    clients: 240,
    portalContactsActive: 310,
    documents: 9876,
    auditEntries: 5000,
    archiveSegments: 4,
  },
};

describe('buildVerfahrensdoku', () => {
  it('rendert Kanzlei, Version, Mengengerüst und Drill-/Verify-Status', () => {
    const md = buildVerfahrensdoku(base);
    expect(md).toContain('Musterkanzlei GmbH');
    expect(md).toContain('TaxTronik 1.4.0 (Commit abc1234)');
    expect(md).toContain('Erfasster Auslieferungskanal:** release');
    expect(md).toContain('signierte, digest-gepinnte Release-Artefakte');
    expect(md).toContain('240 Mandanten');
    expect(md).toContain('ERFOLGREICH; 1234 Audit-Einträge');
    expect(md).toContain('Ketten intakt (5000 Einträge, 240 Rolling-Anker');
    expect(md).toContain('**GlobalSign** (Einstellung der Kanzlei)');
    expect(md).toContain('Letzte erfolgreiche Sicherung: 10.6.2026, 05:00:00 (150 MB)');
    expect(md).not.toContain('Letzter Sicherungslauf');
    expect(md).toContain('BWA-Auswertungen');
    expect(md).not.toContain('Wissensdatenbank'); // Modul deaktiviert
  });

  it('warnt deutlich bei fehlendem Backup und fehlgeschlagenem Drill', () => {
    const md = buildVerfahrensdoku({
      ...base,
      lastBackupRun: null,
      lastSuccessfulBackup: null,
      drill: { ...base.drill!, ok: false, error: 'pg_restore exit 1' },
      auditVerify: { ...base.auditVerify!, ok: false },
    });
    expect(md).toContain('NOCH KEINE — Backup-Einrichtung prüfen!');
    expect(md).toContain('FEHLGESCHLAGEN (pg_restore exit 1)');
    expect(md).toContain('BRUCH FESTGESTELLT');
  });

  describe('Sicherungslauf ohne Erfolg', () => {
    const run = (at: string, status: 'FAILED' | 'RUNNING') =>
      buildVerfahrensdoku({ ...base, lastBackupRun: { at, status } });

    it('warnt nach einem fehlgeschlagenen Lauf und nennt die letzte erfolgreiche', () => {
      const md = run('2026-06-10T09:00:00Z', 'FAILED');
      expect(md).toContain('Letzte erfolgreiche Sicherung: 10.6.2026, 05:00:00');
      expect(md).toContain(
        'Letzter Sicherungslauf: 10.6.2026, 11:00:00 — FEHLGESCHLAGEN. Maßnahme erforderlich!',
      );
    });

    it('bezeichnet einen laufenden Lauf als offen, nach sechs Stunden als ohne Abschluss', () => {
      const open = run('2026-06-10T11:30:00Z', 'RUNNING');
      expect(open).toContain('läuft noch, Ergebnis offen');
      expect(open).not.toContain('Maßnahme erforderlich');
      expect(run('2026-06-10T05:30:00Z', 'RUNNING')).toContain(
        'OHNE ABSCHLUSS. Maßnahme erforderlich!',
      );
    });

    it('warnt ab 26 Stunden ohne neue Sicherung, auch wenn kein Lauf fehlgeschlagen ist', () => {
      const at = (generatedAt: string) => buildVerfahrensdoku({ ...base, generatedAt });
      const warning = 'Die letzte erfolgreiche Sicherung ist älter als 26 Stunden.';
      expect(at('2026-06-11T05:05:00Z')).not.toContain(warning);
      expect(at('2026-06-11T05:05:01Z')).toContain(`${warning} Maßnahme erforderlich!`);
    });

    it('warnt, wenn noch keine Sicherung gelungen ist', () => {
      const md = buildVerfahrensdoku({
        ...base,
        lastBackupRun: { at: '2026-06-10T09:00:00Z', status: 'FAILED' },
        lastSuccessfulBackup: null,
      });
      expect(md).toContain('Letzte erfolgreiche Sicherung: NOCH KEINE — Maßnahme erforderlich!');
    });
  });

  it('nennt jedes eingeschaltete Modul mit eigener Bezeichnung', () => {
    const modules = Object.fromEntries(BOOLEAN_MODULE_KEYS.map((key) => [key, true]));
    const md = buildVerfahrensdoku({
      ...base,
      modules: { ...base.modules, ...modules },
      deployments: { tcms: 'managed', fibu: 'external' },
    });
    const labels = /Aktive Module: ([^\n]*)\./.exec(md)![1]!.split(', ');
    expect(new Set(labels).size).toBe(BOOLEAN_MODULE_KEYS.length);
    expect(labels.every(Boolean)).toBe(true);
    expect(labels).toEqual(expect.arrayContaining(['Tax-CMS', 'Finanzbuchführung (fibu)']));
    expect(md).toContain('Tax-CMS: Modul eingeschaltet, Dienst in der Installation mitbetrieben');
    expect(md).toContain('fibu): Modul eingeschaltet, Dienst außerhalb der Installation betrieben');
  });

  it('führt einen nicht eingerichteten Dienst nicht als aktives Modul', () => {
    const md = buildVerfahrensdoku({ ...base, modules: { ...base.modules, tcms: true } });
    expect(md).toContain('Aktive Module: BWA-Auswertungen.\n');
    expect(md).toContain('Tax-CMS: Modul eingeschaltet, Dienst nicht eingerichtet (disabled)');
  });

  it('behauptet bei nicht lesbarer Einstellung keine Zeitstempelstelle', () => {
    const md = buildVerfahrensdoku({ ...base, tsa: null });
    expect(md).toContain('NICHT ERMITTELBARE Zeitstempelstelle');
    expect(md).not.toContain('Self-Timestamp');
  });

  it('verkraftet fehlende Drill-/Verify-Ergebnisse (frische Installation)', () => {
    const md = buildVerfahrensdoku({ ...base, drill: null, auditVerify: null });
    expect(md).toContain('noch kein Lauf');
    expect(md).toContain('noch kein persistiertes Ergebnis');
  });

  it('weist Source-Build und optionale externe Datenflüsse ehrlich aus', () => {
    const md = buildVerfahrensdoku({ ...base, deployChannel: 'source' });
    expect(md).toContain('nicht automatisch identisch mit einem in CI gebauten Release-Artefakt');
    expect(md).toMatch(
      /Daraus folgt \*\*nicht\*\*, dass jeder\s+Datenfluss rein On-Premise bleibt/,
    );
    expect(md).toContain('SMTP, RFC-3161-TSA, n8n, Signal/Risk-Layer');
  });
});
