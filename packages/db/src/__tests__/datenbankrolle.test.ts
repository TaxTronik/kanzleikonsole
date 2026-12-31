// Fachkatalog: ACCESS-TENANT-RLS-001
// Startprüfung der Prozesse (src/datenbankrolle.ts): nur die vorgesehene Rolle, ohne Superuser
// und mit BYPASSRLS nur, wo es vorgesehen ist.
import { describe, expect, it, vi } from 'vitest';
import { verlangeDatenbankrolle } from '../datenbankrolle';
import { anwendungAbgewiesen, dbAbgewiesen } from '../testing/db-fehler';
import { rollenUrl } from '../testing/portalanmeldung';

const admin = () => process.env['EVIDENCE_DB_ADMIN_URL'] ?? process.env['DATABASE_URL']!;
const rollen = ['taxtronik_app', 'taxtronik_portal', 'taxtronik_owner'] as const;

describe('verlangeDatenbankrolle', () => {
  it('nimmt genau die vorgesehene Rolle an', async () => {
    const melde = vi.fn();
    for (const soll of rollen) {
      for (const ist of rollen) {
        const pruefung = verlangeDatenbankrolle(rollenUrl(ist), soll, melde);
        if (ist === soll) await expect(pruefung, `${ist}/${soll}`).resolves.toBeUndefined();
        else await anwendungAbgewiesen(pruefung, { meldung: `angemeldet ist er als ${ist}` });
      }
    }
    expect(melde).not.toHaveBeenCalled();
  });

  it('lehnt den Superuser ab', async () => {
    const url = new URL(admin());
    await anwendungAbgewiesen(verlangeDatenbankrolle(url.href, 'taxtronik_owner', vi.fn()), {
      meldung: `${url.username}, Superuser`,
    });
  });

  it('wartet nur, wenn die Datenbank nicht erreichbar ist', async () => {
    const falsch = new URL(rollenUrl('taxtronik_app'));
    falsch.pathname = '/gibt_es_nicht';
    const melde = vi.fn();
    await dbAbgewiesen(verlangeDatenbankrolle(falsch.href, 'taxtronik_app', melde), {
      sqlState: '3D000',
    });
    expect(melde).not.toHaveBeenCalled();

    falsch.port = '1';
    let versuche = 0;
    // Endlos wartet die Prüfung nur auf die Datenbank; der Test beendet sie über die Meldung.
    const abbruch = new Promise((fertig) => {
      void verlangeDatenbankrolle(
        falsch.href,
        'taxtronik_app',
        (text) => {
          versuche += 1;
          fertig(text);
          throw new Error('Ende des Tests');
        },
        1,
      ).catch(() => undefined);
    });
    expect(await abbruch).toMatch(/Datenbank nicht erreichbar, der Start wartet: ECONNREFUSED/);
    expect(versuche).toBe(1);
  });
});
