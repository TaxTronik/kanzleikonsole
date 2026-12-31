// Ersatz für `@taxtronik/db/tenant-context` in Unit-Tests der Anmeldung:
//   vi.mock('@taxtronik/db/tenant-context', async () =>
//     (await import('./anmelde-kontext')).anmeldeKontext({ tx, konto }));
// Jede Transaktion läuft auf `tx`; die Suche vor dem Kanzleikontext beantwortet `konto`.
// Dass Funktionen und Policies das zulassen, belegen die Datenbanktests.

import { vi } from 'vitest';

type Arbeit = (tx: unknown) => unknown;

interface Vorgaben {
  /** Testdouble der Transaktion im Kontext der Kanzlei. */
  tx: object;
  /** Zeile von app.staff_login_account zu Kanzleiname und Adresse. */
  konto?: (slug: unknown, email: unknown) => unknown;
  bcryptInUse?: () => boolean;
}

export function anmeldeKontext({ tx, konto, bcryptInUse }: Vorgaben) {
  const suche = {
    $queryRaw: async (teile: TemplateStringsArray, ...werte: unknown[]) => {
      const sql = teile.join('?');
      if (sql.includes('app.staff_login_account(')) {
        const zeile = await konto?.(werte[0], werte[1]);
        return zeile ? [zeile] : [];
      }
      if (sql.includes('app.staff_bcrypt_in_use(')) return [{ inUse: bcryptInUse?.() ?? false }];
      throw new Error(`Im leeren Kontext nicht vorgesehen: ${sql}`);
    },
  };
  return {
    withEmptyContext: vi.fn(async (fn: Arbeit) => fn(suche)),
    withTenantContext: vi.fn(async (_ctx: unknown, fn: Arbeit) => fn(tx)),
    withSystemContext: vi.fn(async (_tenantId: string, fn: Arbeit) => fn(tx)),
  };
}
