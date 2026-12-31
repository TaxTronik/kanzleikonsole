// Fachkatalog: ACCESS-TENANT-RLS-001, AUDIT-HASH-CHAIN-001, REMINDER-TICKET-001,
// MAIL-OUTBOX-001 (Zustelltabellen des Tax-CMS nur für den Worker),
// TCMS-NACHWEIS-001 (Meldevorgänge des Portals ohne TRUNCATE/REFERENCES/TRIGGER/MAINTAIN,
// Verweise des Tax-CMS ohne DELETE/TRUNCATE/REFERENCES/TRIGGER/MAINTAIN und
// Object-Lock-Stand gebundener GwG-Belege nur für den Worker, RT3D-K-01).
// FIBU-NACHWEIS-001, FIBU-ELSTER-USTVA-001, FIBU-AKTEUR-001 (Abholung nur für den Worker,
// Verweise auf fibu nie gelöscht, ELSTER-Protokoll nur anfügend, Step-up nur consumed_at).
import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import {
  applyCanonicalRoleSettings,
  assertRestoreRolesPresent,
  assertRestoreTargetSecurity,
  CANONICAL_ROLE_SETTINGS,
  RESET_ROLE_SETTINGS_STATEMENT,
  RESTORE_GATE_LATER_TABLES,
  REVOKE_TEMPORARY_STATEMENT,
} from '@taxtronik/db/restore-security';

const ACL_SELECT = "SELECT concat_ws('|',";

function repoFile(path: string): string {
  return readFileSync(new URL(`../../../../../../${path}`, import.meta.url), 'utf8').replace(
    /\r\n/g,
    '\n',
  );
}

/** Quelltext einer Funktion der Restore-CLI bis zur schließenden Klammer in Spalte 0. */
function cliFunction(source: string, name: string): string {
  const start = source.indexOf(`async function ${name}(`);
  const end = source.indexOf('\n}\n', start);
  if (start < 0 || end < 0) throw new Error(`${name} fehlt in restore.ts`);
  return source.slice(start, end);
}

/** Top-level invariants of an ACL probe (each ends in ::text), whitespace-normalised. */
function aclInvariants(source: string, end: string): string[] {
  const start = source.indexOf(ACL_SELECT);
  const stop = source.indexOf(end, start);
  if (start < 0 || stop < 0) throw new Error('ACL probe not found');
  return source
    .slice(start + ACL_SELECT.length, stop)
    .split('::text')
    .map((part) => part.replace(/^\s*,/, '').replace(/\s+/g, ' ').trim())
    .filter(Boolean);
}

/** B6: Ergebnis der Owner-Rollen-Probe eines sicheren Ziels (läuft zuerst). */
const OWNER_OK = [{ roleSafe: true, grantsPresent: true, writeLocks: true }];
/** Welle 15: pg_db_role_setting der Ziel-DB mit genau den kanonischen Einstellungen. */
const ROLE_SETTINGS_OK = [
  { role: 'taxtronik_app', setting: 'lock_timeout=5s' },
  { role: 'taxtronik_portal', setting: 'lock_timeout=5s' },
  { role: 'taxtronik_portal', setting: 'idle_in_transaction_session_timeout=4s' },
  { role: 'taxtronik_portal', setting: 'transaction_timeout=20s' },
];
/** Ergebnis der Portalrollen-Probe eines sicheren Ziels (läuft zuletzt). */
const PORTAL_OK = [{ roleSafe: true, grantsPresent: true, locked: true }];
/** Tabellen späterer Migrationen, hier alle vorhanden und im Ledger angewendet. */
const LATER_TABLES_OK = RESTORE_GATE_LATER_TABLES.map(({ table }) => ({
  table,
  present: true,
  applied: true,
}));
const ALL_41 = [{ aclState: Array(41).fill('true').join('|') }];
const PRE_S01_PROCEDURE =
  'Dumps von vor Migration 20261006160000 (S-01) mit dem passenden alten Release ' +
  'wiederherstellen und anschließend per ./taxtronik update anheben.';

function probeReturning(...results: unknown[]) {
  const queryRaw = vi.fn();
  for (const result of results) queryRaw.mockResolvedValueOnce(result);
  const disconnect = vi.fn().mockResolvedValue(undefined);
  return {
    queryRaw,
    disconnect,
    factory: () => ({ $queryRaw: queryRaw, $disconnect: disconnect }),
  };
}

/** TCMS Stufe 4: Zustelltabellen des Workers, für die App-Rolle ohne jedes Recht. */
const TCMS_OWNER_ONLY = [
  "(NOT has_table_privilege('taxtronik_app', to_regclass('public.tcms_systemakteur'), 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER,MAINTAIN'))",
  "(NOT has_table_privilege('taxtronik_app', to_regclass('public.tcms_nachricht_zustellung'), 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER,MAINTAIN'))",
];

/** Meldevorgänge des Portals – die App-Rolle liest und schreibt, mehr nicht. */
const TCMS_PORTAL_REPORT_DML_ONLY =
  "(NOT has_table_privilege('taxtronik_app', to_regclass('public.tcms_portal_report'), 'TRUNCATE,REFERENCES,TRIGGER,MAINTAIN'))";

/** RT3D-K-01: Verweise des Tax-CMS – nie gelöscht, nur freigegeben. */
const TCMS_REFERENCE_NO_DELETE =
  "(NOT has_table_privilege('taxtronik_app', to_regclass('public.tcms_document_reference'), 'DELETE,TRUNCATE,REFERENCES,TRIGGER,MAINTAIN'))";

/** RT3D-K-01: Object-Lock-Stand gebundener GwG-Belege, nur für den Worker. */
const GWG_OBJECT_LOCK_OWNER_ONLY =
  "(NOT has_table_privilege('taxtronik_app', to_regclass('public.gwg_object_lock_extension'), 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER,MAINTAIN'))";

/**
 * fibu-Anbindung (F5; FIBU-NACHWEIS-001, FIBU-ELSTER-USTVA-001, FIBU-AKTEUR-001):
 * Abholung nur für den Worker, Verweise nie gelöscht, ELSTER-Protokoll nur
 * anfügend, erneute Anmeldung nur über die Spalte consumed_at.
 */
const FIBU_LOCKS = [
  "(NOT has_table_privilege('taxtronik_app', to_regclass('public.fibu_systemakteur'), 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER,MAINTAIN'))",
  "(NOT has_table_privilege('taxtronik_app', to_regclass('public.fibu_abholung'), 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER,MAINTAIN'))",
  "(NOT has_table_privilege('taxtronik_app', to_regclass('public.fibu_document_reference'), 'DELETE,TRUNCATE,REFERENCES,TRIGGER,MAINTAIN'))",
  "(NOT has_table_privilege('taxtronik_app', to_regclass('public.elster_uebermittlung'), 'UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER,MAINTAIN'))",
  "(NOT has_table_privilege('taxtronik_app', to_regclass('public.elster_uebermittlung_ereignis'), 'UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER,MAINTAIN'))",
  "(NOT has_table_privilege('taxtronik_app', to_regclass('public.staff_step_up_grant'), 'UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER,MAINTAIN'))",
];

const AUDIT_WRITE_LOCKS = [
  "(NOT has_table_privilege('taxtronik_app', 'public.audit_anchor', 'UPDATE'))",
  "(NOT has_table_privilege('taxtronik_app', 'public.audit_anchor', 'DELETE'))",
  "(NOT has_table_privilege('taxtronik_app', 'public.audit_anchor', 'TRUNCATE'))",
  "(NOT has_table_privilege('taxtronik_app', 'public.audit_verify_checkpoint', 'INSERT'))",
  "(NOT has_table_privilege('taxtronik_app', 'public.audit_verify_checkpoint', 'UPDATE'))",
  "(NOT has_table_privilege('taxtronik_app', 'public.audit_verify_checkpoint', 'DELETE'))",
  "(NOT has_table_privilege('taxtronik_app', 'public.audit_verify_checkpoint', 'TRUNCATE'))",
  "(NOT has_table_privilege('taxtronik_app', 'public.audit_anchor_lease', 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER,MAINTAIN'))",
];

describe('Restore security probe failures', () => {
  it.each([{ rows: [] }, { rows: [{ aclState: null }] }, { rows: [{ aclState: 'true' }] }])(
    'rejects incomplete privilege evidence without announcing rollback: %j',
    async ({ rows }) => {
      const probe = probeReturning(OWNER_OK, ROLE_SETTINGS_OK, LATER_TABLES_OK, rows);
      await expect(
        assertRestoreTargetSecurity('postgresql://synthetic/test', probe.factory),
      ).rejects.toThrow('bereits angewendet und nicht zurückgerollt');
      expect(probe.queryRaw).toHaveBeenCalledTimes(4);
      expect(probe.disconnect).toHaveBeenCalledOnce();
    },
  );

  it('does not announce success when PostgreSQL cannot verify the restored state', async () => {
    const disconnect = vi.fn().mockResolvedValue(undefined);
    await expect(
      assertRestoreTargetSecurity('postgresql://synthetic/test', () => ({
        $queryRaw: vi.fn().mockRejectedValue(new Error('connection lost')),
        $disconnect: disconnect,
      })),
    ).rejects.toThrow('Dienste nicht starten');
    expect(disconnect).toHaveBeenCalledOnce();
  });

  it('does not accept the former 17-invariant evidence without the ticket protections', async () => {
    const probe = probeReturning(OWNER_OK, ROLE_SETTINGS_OK, LATER_TABLES_OK, [
      { aclState: Array(17).fill('true').join('|') },
    ]);
    await expect(
      assertRestoreTargetSecurity('postgresql://synthetic/test', probe.factory),
    ).rejects.toThrow('Dienste nicht starten');
  });

  it('does not accept the former 22-invariant evidence without the anchor and checkpoint write locks', async () => {
    const probe = probeReturning(OWNER_OK, ROLE_SETTINGS_OK, LATER_TABLES_OK, [
      { aclState: Array(22).fill('true').join('|') },
    ]);
    await expect(
      assertRestoreTargetSecurity('postgresql://synthetic/test', probe.factory),
    ).rejects.toThrow('Dienste nicht starten');
  });

  it('does not accept the former 30-invariant evidence without the tax-cms delivery tables', async () => {
    const probe = probeReturning(OWNER_OK, ROLE_SETTINGS_OK, LATER_TABLES_OK, [
      { aclState: Array(30).fill('true').join('|') },
    ]);
    await expect(
      assertRestoreTargetSecurity('postgresql://synthetic/test', probe.factory),
    ).rejects.toThrow('Dienste nicht starten');
  });

  it('accepts exactly 41 satisfied invariants with a safe owner role and a non-empty RLS inventory', async () => {
    const probe = probeReturning(
      OWNER_OK,
      ROLE_SETTINGS_OK,
      LATER_TABLES_OK,
      ALL_41,
      [{ checked: 3, violations: 0 }],
      PORTAL_OK,
    );
    await expect(
      assertRestoreTargetSecurity('postgresql://synthetic/test', probe.factory),
    ).resolves.toBeUndefined();
    expect(probe.queryRaw).toHaveBeenCalledTimes(6);
    const ownerSql = (probe.queryRaw.mock.calls[0]?.[0] as TemplateStringsArray).join(' ');
    expect(ownerSql).toContain("r.rolname = 'taxtronik_owner'");
    const settingsSql = (probe.queryRaw.mock.calls[1]?.[0] as TemplateStringsArray).join(' ');
    expect(settingsSql).toContain('pg_catalog.pg_db_role_setting');
    expect(settingsSql).toContain('pg_catalog.current_database()');
  });

  it.each([
    [[], /Portalrolle taxtronik_portal fehlt/],
    [[{ ...PORTAL_OK[0], roleSafe: false }], /besitzt Clusterrechte/],
    [[{ ...PORTAL_OK[0], grantsPresent: false }], /ohne die Grants der Migration 20261231100300/],
    [[{ ...PORTAL_OK[0], locked: null }], /erreicht verschlossene Tabellen/],
    [[PORTAL_OK[0], PORTAL_OK[0]], /besitzt Clusterrechte/],
  ])('rejects an unsafe or missing portal role: %j', async (portalRows, message) => {
    const probe = probeReturning(
      OWNER_OK,
      ROLE_SETTINGS_OK,
      LATER_TABLES_OK,
      ALL_41,
      [{ checked: 3, violations: 0 }],
      portalRows,
    );
    const failure = assertRestoreTargetSecurity('postgresql://synthetic/test', probe.factory);
    await expect(failure).rejects.toThrow(message);
    await expect(failure).rejects.toThrow('Dienste nicht starten');
  });

  // Welle 15: Rolleneinstellungen liegen nicht im Dump; das Gate verlangt genau
  // den kanonischen Satz für die Dienstrollen.
  it.each([
    [[], /fehlend: taxtronik_app lock_timeout=5s/],
    [
      [{ role: 'taxtronik_app', setting: 'lock_timeout=10s' }],
      /fehlend: taxtronik_app lock_timeout=5s, taxtronik_portal lock_timeout=5s, .*; abweichend oder zusätzlich: taxtronik_app lock_timeout=10s/,
    ],
    [
      [...ROLE_SETTINGS_OK, { role: 'taxtronik_owner', setting: 'lock_timeout=5s' }],
      /abweichend oder zusätzlich: taxtronik_owner lock_timeout=5s/,
    ],
  ])('rejects missing or deviating role settings: %j', async (settingRows, message) => {
    const probe = probeReturning(OWNER_OK, settingRows, ALL_41, [{ checked: 3, violations: 0 }]);
    const failure = assertRestoreTargetSecurity('postgresql://synthetic/test', probe.factory);
    await expect(failure).rejects.toThrow(message);
    await expect(failure).rejects.toThrow('Dienste nicht starten');
    expect(probe.queryRaw).toHaveBeenCalledTimes(2);
    expect(probe.disconnect).toHaveBeenCalledOnce();
  });

  it('ignores per-database settings of roles outside the service roles', async () => {
    const probe = probeReturning(
      OWNER_OK,
      [...ROLE_SETTINGS_OK, { role: 'taxtronik', setting: 'work_mem=64MB' }],
      LATER_TABLES_OK,
      ALL_41,
      [{ checked: 3, violations: 0 }],
      PORTAL_OK,
    );
    await expect(
      assertRestoreTargetSecurity('postgresql://synthetic/test', probe.factory),
    ).resolves.toBeUndefined();
  });

  // Ein Dump von vor einer dieser Migrationen kennt die Tabelle nicht; ihre
  // Invariante entfällt. Die Anzahl der übrigen bleibt verbindlich.
  it('counts exactly the invariants of the tables that the restored state contains', async () => {
    const older = LATER_TABLES_OK.map((row, index) =>
      index < 2 ? { ...row, present: false, applied: false } : row,
    );
    const acl = (count: number) => [{ aclState: Array(count).fill('true').join('|') }];
    const run = (count: number) =>
      assertRestoreTargetSecurity(
        'postgresql://synthetic/test',
        probeReturning(
          OWNER_OK,
          ROLE_SETTINGS_OK,
          older,
          acl(count),
          [{ checked: 3, violations: 0 }],
          PORTAL_OK,
        ).factory,
      );
    await expect(run(39)).resolves.toBeUndefined();
    await expect(run(38)).rejects.toThrow('Dienste nicht starten');
    await expect(run(41)).rejects.toThrow('Dienste nicht starten');
  });

  it('describes the untouched target when the state was not restored in place', async () => {
    const probe = probeReturning([]);
    const failure = assertRestoreTargetSecurity(
      'postgresql://synthetic/test',
      probe.factory,
      'Der eingespielte Stand wird nicht übernommen.',
    );
    await expect(failure).rejects.toThrow(/Der eingespielte Stand wird nicht übernommen\.$/);
    await expect(failure).rejects.not.toThrow('bereits angewendet');
  });

  // B6 (S-01): die Owner-Rolle der Container wird vor den 41 Invarianten geprüft.
  it.each([
    [[], /Owner-Rolle taxtronik_owner fehlt \(S-01\)/],
    [[{ roleSafe: false, grantsPresent: true, writeLocks: true }], /verletzt S-01/],
    [[{ roleSafe: null, grantsPresent: true, writeLocks: true }], /verletzt S-01/],
    [
      [{ roleSafe: true, grantsPresent: false, writeLocks: true }],
      /ohne die Grants der Migration 20261006160000/,
    ],
    [[{ roleSafe: true, grantsPresent: true, writeLocks: false }], /besitzt unzulässige Rechte/],
    [[OWNER_OK[0], OWNER_OK[0]], /verletzt S-01/],
  ])('rejects an unsafe or missing owner role: %j', async (ownerRows, message) => {
    const probe = probeReturning(ownerRows, ALL_41, [{ checked: 3, violations: 0 }]);
    const failure = assertRestoreTargetSecurity('postgresql://synthetic/test', probe.factory);
    await expect(failure).rejects.toThrow(message);
    await expect(failure).rejects.toThrow('Dienste nicht starten');
    expect(probe.queryRaw).toHaveBeenCalledOnce();
    expect(probe.disconnect).toHaveBeenCalledOnce();
  });

  it('names the restore procedure for dumps from before the owner role migration', async () => {
    const probe = probeReturning([{ roleSafe: true, grantsPresent: false, writeLocks: true }]);
    await expect(
      assertRestoreTargetSecurity('postgresql://synthetic/test', probe.factory),
    ).rejects.toThrow(PRE_S01_PROCEDURE);
  });
});

describe('Restore roles before pg_restore (B6)', () => {
  const SAFE = {
    appPresent: true,
    appSafe: true,
    ownerPresent: true,
    ownerSafe: true,
    portalPresent: true,
    portalSafe: true,
  };

  it('accepts safe app, owner and portal roles', async () => {
    const probe = probeReturning([SAFE]);
    await expect(
      assertRestoreRolesPresent('postgresql://synthetic/test', probe.factory),
    ).resolves.toBeUndefined();
    const sql = (probe.queryRaw.mock.calls[0]?.[0] as TemplateStringsArray).join(' ');
    expect(sql).toContain("r.rolname = 'taxtronik_owner'");
    expect(sql).toMatch(/AND r\.rolbypassrls/);
    expect(sql).toContain('pg_catalog.pg_auth_members');
    expect(probe.disconnect).toHaveBeenCalledOnce();
  });

  it.each([
    [[], /taxtronik_app existiert nicht oder besitzt/],
    [[{ ...SAFE, appPresent: false }], /taxtronik_app existiert nicht oder besitzt/],
    [[{ ...SAFE, appSafe: false }], /taxtronik_app existiert nicht oder besitzt/],
    [
      [{ ...SAFE, ownerPresent: false, ownerSafe: false }],
      /taxtronik_owner \(S-01\) existiert nicht/,
    ],
    [[{ ...SAFE, ownerSafe: false }], /taxtronik_owner \(S-01\) besitzt unzulässige/],
    [[{ ...SAFE, ownerSafe: null }], /taxtronik_owner \(S-01\) besitzt unzulässige/],
    [
      [{ ...SAFE, portalPresent: false, portalSafe: false }],
      /taxtronik_portal existiert nicht.*TAXTRONIK_PORTAL_PASSWORD/,
    ],
    [[{ ...SAFE, portalSafe: false }], /taxtronik_portal besitzt unzulässige/],
    [[SAFE, SAFE], /taxtronik_app existiert nicht oder besitzt/],
  ])('stops before pg_restore: %j', async (rows, message) => {
    const probe = probeReturning(rows);
    await expect(
      assertRestoreRolesPresent('postgresql://synthetic/test', probe.factory),
    ).rejects.toThrow(message);
    expect(probe.disconnect).toHaveBeenCalledOnce();
  });

  it('names the restore procedure for older dumps when the owner role is missing', async () => {
    const probe = probeReturning([{ ...SAFE, ownerPresent: false, ownerSafe: false }]);
    const failure = assertRestoreRolesPresent('postgresql://synthetic/test', probe.factory);
    await expect(failure).rejects.toThrow(PRE_S01_PROCEDURE);
    await expect(failure).rejects.toThrow('TAXTRONIK_OWNER_PASSWORD');
  });

  it('disconnects when the role probe fails', async () => {
    const disconnect = vi.fn().mockResolvedValue(undefined);
    await expect(
      assertRestoreRolesPresent('postgresql://synthetic/test', () => ({
        $queryRaw: vi.fn().mockRejectedValue(new Error('connection lost')),
        $disconnect: disconnect,
      })),
    ).rejects.toThrow('connection lost');
    expect(disconnect).toHaveBeenCalledOnce();
  });

  it('runs before pg_restore, the security acceptance after it', () => {
    const cli = repoFile('apps/web/src/server/backup/restore.ts');
    const main = cliFunction(cli, 'main');
    const roles = main.indexOf('await assertRestoreRolesPresent(');
    expect(roles).toBeGreaterThan(0);
    expect(main.indexOf('await restoreIntoTarget(')).toBeGreaterThan(roles);
    const fill = cliFunction(cli, 'restoreIntoEmpty');
    const restore = fill.indexOf('await runPgRestore(');
    expect(restore).toBeGreaterThan(0);
    expect(fill.indexOf('await assertRestoreTargetSecurity(')).toBeGreaterThan(restore);
    // Einziger Weg zu pg_restore: keine Einspielung ohne Abnahme.
    expect(cli.match(/await runPgRestore\(/g)).toHaveLength(1);
    expect(cli).not.toContain('async function assertRestoreRolesPresent');
  });
});

describe('Restore security invariants of CLI and CI self-test', () => {
  const cli = aclInvariants(repoFile('packages/db/src/restore-security.ts'), '\n) AS "aclState"');
  const selftestSource = repoFile('scripts/restore-selftest.sh');
  const selftest = aclInvariants(selftestSource, '\n);\nSQL');

  it('check the same 41 invariants including the owner-only audit, tax-cms and fibu write locks', () => {
    expect(cli).toHaveLength(41);
    expect(selftest).toEqual(cli);
    for (const invariant of AUDIT_WRITE_LOCKS) expect(cli).toContain(invariant);
    for (const invariant of TCMS_OWNER_ONLY) expect(cli).toContain(invariant);
    expect(cli).toContain(TCMS_PORTAL_REPORT_DML_ONLY);
    expect(cli).toContain(TCMS_REFERENCE_NO_DELETE);
    expect(cli).toContain(GWG_OBJECT_LOCK_OWNER_ONLY);
    for (const invariant of FIBU_LOCKS) expect(cli).toContain(invariant);
  });

  it('looks up every table of a later migration by to_regclass and all others directly', () => {
    const optional = cli.join('\n').match(/to_regclass\('public\.[a-z_]+'\)/g) ?? [];
    expect([...optional].sort()).toEqual(
      RESTORE_GATE_LATER_TABLES.map(({ table }) => `to_regclass('public.${table}')`).sort(),
    );
  });

  it('expects all 41 invariants to hold in the self-test', () => {
    const expected = /^EXPECTED_ACL_STATE="([^"]*)"$/m.exec(selftestSource)?.[1];
    expect(expected?.split('|')).toEqual(Array(41).fill('true'));
  });
});

describe('Canonical role settings before pg_restore (Welle 15)', () => {
  function writer(...reads: unknown[]) {
    const queryRaw = vi.fn();
    for (const result of reads) queryRaw.mockResolvedValueOnce(result);
    const executeRawUnsafe = vi.fn().mockResolvedValue(0);
    const disconnect = vi.fn().mockResolvedValue(undefined);
    return {
      queryRaw,
      executeRawUnsafe,
      disconnect,
      factory: () => ({
        $queryRaw: queryRaw,
        $executeRawUnsafe: executeRawUnsafe,
        $disconnect: disconnect,
      }),
    };
  }

  it('changes nothing when the target already carries the canonical settings', async () => {
    const target = writer(ROLE_SETTINGS_OK, ROLE_SETTINGS_OK);
    await expect(
      applyCanonicalRoleSettings('postgresql://synthetic/test', target.factory),
    ).resolves.toEqual([]);
    expect(target.executeRawUnsafe.mock.calls).toEqual([[REVOKE_TEMPORARY_STATEMENT]]);
    expect(target.disconnect).toHaveBeenCalledOnce();
  });

  it('sets missing settings with the static statement and verifies the result', async () => {
    const target = writer([], ROLE_SETTINGS_OK);
    await expect(
      applyCanonicalRoleSettings('postgresql://synthetic/test', target.factory),
    ).resolves.toEqual(ROLE_SETTINGS_OK.map(({ role, setting }) => `${role} ${setting}`));
    expect(target.executeRawUnsafe).toHaveBeenCalledTimes(5);
    expect(target.executeRawUnsafe.mock.calls[4]).toEqual([REVOKE_TEMPORARY_STATEMENT]);
    expect(target.executeRawUnsafe.mock.calls[0]?.[0]).toContain(
      "'ALTER ROLE %I IN DATABASE %I SET %I = %L', 'taxtronik_app', " +
        "pg_catalog.current_database(), 'lock_timeout', '5s'",
    );
    expect(target.queryRaw).toHaveBeenCalledTimes(2);
  });

  it('stops before pg_restore when extra settings remain or ALTER ROLE is not permitted', async () => {
    const extra = writer(
      [...ROLE_SETTINGS_OK, { role: 'taxtronik_owner', setting: 'lock_timeout=5s' }],
      [...ROLE_SETTINGS_OK, { role: 'taxtronik_owner', setting: 'lock_timeout=5s' }],
    );
    await expect(
      applyCanonicalRoleSettings('postgresql://synthetic/test', extra.factory),
    ).rejects.toThrow(/zusätzlich: taxtronik_owner lock_timeout=5s.*Abbruch vor pg_restore/s);
    expect(extra.executeRawUnsafe.mock.calls[0]).toEqual([RESET_ROLE_SETTINGS_STATEMENT]);
    expect(extra.executeRawUnsafe.mock.calls).not.toContainEqual([REVOKE_TEMPORARY_STATEMENT]);
    expect(extra.disconnect).toHaveBeenCalledOnce();

    const denied = writer([]);
    denied.executeRawUnsafe.mockRejectedValueOnce(new Error('permission denied to alter role'));
    await expect(
      applyCanonicalRoleSettings('postgresql://synthetic/test', denied.factory),
    ).rejects.toThrow(/permission denied to alter role.*Abbruch vor pg_restore/s);
    expect(denied.disconnect).toHaveBeenCalledOnce();
  });

  it('runs after the overwrite check and before pg_restore in the CLI', () => {
    const cli = repoFile('apps/web/src/server/backup/restore.ts');
    // Der Aufruf steckt im Helfer applyRoleSettingsBeforeRestore (Komplexität je Funktion).
    expect(cliFunction(cli, 'applyRoleSettingsBeforeRestore')).toContain(
      'await applyCanonicalRoleSettings(',
    );
    const fill = cliFunction(cli, 'restoreIntoEmpty');
    const settings = fill.indexOf('await applyRoleSettingsBeforeRestore(');
    expect(settings).toBeGreaterThan(0);
    expect(fill.indexOf('await runPgRestore(')).toBeGreaterThan(settings);
    // Eine gefüllte Ziel-DB erreicht pg_restore nur mit --confirm-overwrite und
    // nur über die neue Datenbank von replaceDatabase.
    const target = cliFunction(cli, 'restoreIntoTarget');
    const empty = target.indexOf('await targetIsEmpty(');
    const confirm = target.indexOf('if (!empty && !args.confirmOverwrite)');
    const replace = target.indexOf('await replaceDatabase(');
    expect(empty).toBeGreaterThan(0);
    expect(confirm).toBeGreaterThan(empty);
    expect(replace).toBeGreaterThan(confirm);
    expect(target.slice(confirm)).not.toContain('restoreIntoEmpty(path, targetUrl');
  });

  it('expects the canonical app-role setting in the CI self-test probe', () => {
    const selftest = repoFile('scripts/restore-selftest.sh');
    const expected = /^EXPECTED_APP_PROBE="([^"]*)"$/m.exec(selftest)?.[1];
    const appSettings = CANONICAL_ROLE_SETTINGS.filter((s) => s.role === 'taxtronik_app');
    expect(appSettings.map((s) => s.name)).toEqual(['lock_timeout']);
    expect(expected).toBe(`taxtronik_app|NULL|0|${appSettings[0]!.value}`);
    expect(selftest).toContain("current_setting('lock_timeout')");
  });
});
