// @vitest-environment jsdom
// TCMS Stufe 3, Bereich D: Audit-Protokoll des Tax-CMS (/staff/tcms/audit).
// Schutzregeln:
//   - Nur Admins und Partner: Seite über tcmsAdminSeite, Kettenprüfung mit
//     `nurAdmin` und festem Text bei 403 des Dienstes (VERWALTUNG).
//   - Die Kette prüft nur der Dienst; die Aktion setzt eine abgebrochene
//     Prüfung mit `weiterAb` fort und rechnet nichts nach. Reicht das Zeitbudget
//     nicht, setzt der nächste Start an dieser Stelle fort (Vollprüfung
//     2026-12-21, N66).
//   - Personen mit dem im Protokoll festgehaltenen Namen; Filter nur in
//     gültiger Form (sonst ohne Filter).
//   - kk-tcms-s11 Punkt 7 (TCMS s11): maskierte Einträge nur mit den Feldern
//     ihrer Variante – Akteursart als fester Text und „vertraulich“, kein Name,
//     kein Detail, kein Hash; Hashes `null` als „nicht angezeigt“ mit festem
//     Hinweis auf die Kettenprüfung.
// Fachkatalog: TCMS-DIENST-001
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { ENDPUNKTE, MAX_AUDIT_POS } from '@taxtronik/tcms-contract';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  seite: vi.fn(),
  lesen: vi.fn(),
  mandanten: vi.fn(),
  spec: null as null | Record<string, unknown>,
  /** Gesetzt: der Helfer führt den Aufruf gegen diesen Dienst aus. */
  rufe: null as null | ((e: unknown, eingabe: unknown) => Promise<unknown>),
  /** Gesetzt: Ergebnis des Helfers, wenn der Aufruf wirft. */
  fehler: { ok: false, error: 'Tax-CMS gestört.' } as object,
}));

vi.mock('server-only', () => ({}));
vi.mock('@/server/auth/staff', () => ({ staffAuth: async () => null }));
vi.mock('@/server/auth/portal', () => ({ portalAuth: async () => null }));
vi.mock('@/server/logger', () => ({ log: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));
vi.mock('@/server/tcms/seite', () => ({
  tcmsAdminSeite: h.seite,
  tcmsLesen: h.lesen,
  tcmsTenantLesen: (_seite: unknown, f: (tx: unknown) => unknown) =>
    f({ client: { findMany: h.mandanten } }),
}));
vi.mock('@/server/tcms/aktion', () => ({
  tcmsKanzleiAktion: vi.fn(async (spec: Record<string, unknown>) => {
    h.spec = spec;
    if (!h.rufe) return { ok: true };
    try {
      const aufruf = spec.aufruf as (dienst: unknown) => Promise<object>;
      return { ok: true, ...(await aufruf({ rufe: h.rufe })) };
    } catch {
      return h.fehler;
    }
  }),
}));

import { DEMO, tcmsFixtures } from '@/__tests__/tcms-fixtures';
import { renderServer } from '@/__tests__/render-helpers';
import {
  AUDIT_HASH_VERBORGEN,
  AUDIT_PRUEFUNG_BUDGET_MS,
  AUDIT_VERTRAULICH_HINWEIS,
} from '@/server/tcms/audit';
import { erwarteIsoliert, markiert } from '@/__tests__/tcms-isolation';
import { auditPruefenAction } from '../audit/actions';
import TcmsAuditPage from '../audit/page';

const SEITE = {
  ok: true,
  art: 'ADMIN',
  session: { user: { tenantId: DEMO.tenant, staffId: DEMO.anna } },
  akteur: {},
};

function seite(sp: Record<string, string> = {}) {
  return renderServer(TcmsAuditPage({ searchParams: Promise.resolve(sp) }));
}

beforeEach(() => {
  vi.clearAllMocks();
  h.spec = null;
  h.rufe = null;
  h.seite.mockResolvedValue(SEITE);
  h.lesen.mockResolvedValue({ ok: true, daten: tcmsFixtures.auditAnna(), requestId: null });
  h.mandanten.mockResolvedValue([
    { id: DEMO.pixelhafen, name: 'Pixelhafen GmbH' },
    { id: DEMO.kleinwerk, name: 'Kleinwerk Manufaktur GmbH' },
  ]);
});

describe('Audit-Seite', () => {
  it('ohne Admin-Seite (Zustand): keine Liste, kein Dienstaufruf', async () => {
    h.seite.mockResolvedValue({ ok: false, zustand: { art: 'KEIN_ZUGRIFF', neuAnmelden: false } });
    await seite();
    expect(screen.getByRole('heading', { name: 'Kein Zugriff' })).toBeTruthy();
    expect(h.lesen).not.toHaveBeenCalled();
  });

  it('neueste zuerst, Name laut Protokoll, Mandant aus der kanzleikonsole, Blättern über `vor`', async () => {
    const daten = tcmsFixtures.auditAnna();
    await seite();
    expect(h.lesen).toHaveBeenCalledWith(SEITE, ENDPUNKTE.auditLesen, {
      query: { vor: String(MAX_AUDIT_POS), limit: '50' },
    });
    const zeilen = screen.getAllByRole('row').slice(1);
    expect(zeilen).toHaveLength(daten.eintraege.length);
    const erste = within(zeilen[0]!);
    const neuester = daten.eintraege[0]!;
    if (neuester.maskiert) throw new Error('Fixture: neuester Eintrag offen');
    expect(erste.getByText(neuester.actorName)).toBeTruthy();
    expect(erste.getByText('Pixelhafen GmbH')).toBeTruthy();
    expect(screen.getByRole('link', { name: /ältere/ }).getAttribute('href')).toBe(
      `/staff/tcms/audit?vor=${daten.weiter}`,
    );
    expect(screen.getByRole('button', { name: /Hashkette prüfen/ })).toBeTruthy();
  });

  it('Filter nur in gültiger Form an den Dienst', async () => {
    await seite({ mandant: 'kein-uuid', aktion: 'tcms.ereignis', vor: '27' });
    expect(h.lesen).toHaveBeenCalledWith(SEITE, ENDPUNKTE.auditLesen, {
      query: { aktion: 'tcms.ereignis', vor: '27', limit: '50' },
    });
    await seite({ mandant: DEMO.talwind.toUpperCase(), vor: '99999999999' });
    expect(h.lesen).toHaveBeenLastCalledWith(SEITE, ENDPUNKTE.auditLesen, {
      query: { mandantId: DEMO.talwind, vor: String(MAX_AUDIT_POS), limit: '50' },
    });
  });
});

describe('Audit-Seite – Mandant', () => {
  it('sucht im ganzen Bestand und liest nur die Namen der gezeigten Einträge', async () => {
    const daten = tcmsFixtures.auditAnna();
    await seite();
    // Keine vorgeladene, gekürzte Auswahl: Die Suche läuft auf dem Server.
    const feld = screen.getByRole('combobox', { name: 'Mandant' });
    expect(feld.tagName).toBe('INPUT');
    expect(screen.queryByRole('option', { name: 'Kleinwerk Manufaktur GmbH' })).toBeNull();
    const gezeigt = [...new Set(daten.eintraege.flatMap((e) => e.mandantId ?? []))];
    expect(h.mandanten).toHaveBeenCalledWith({
      where: { tenantId: DEMO.tenant, id: { in: gezeigt } },
      select: { id: true, name: true },
    });
  });

  it('behält den gewählten Mandanten auch ohne Eintrag auf der Seite', async () => {
    const daten = tcmsFixtures.auditAnna();
    h.lesen.mockResolvedValue({
      ok: true,
      daten: { ...daten, eintraege: [], weiter: null },
      requestId: null,
    });
    const { container } = await seite({ mandant: DEMO.kleinwerk });
    expect(screen.getByRole<HTMLInputElement>('combobox', { name: 'Mandant' }).value).toBe(
      'Kleinwerk Manufaktur GmbH',
    );
    expect(container.querySelector<HTMLInputElement>('input[name="mandant"]')!.value).toBe(
      DEMO.kleinwerk,
    );
    // Ein unbekannter Mandant bleibt als Filter erkennbar und wird nicht zu „Alle“.
    const unbekannt = await seite({ mandant: DEMO.anna });
    expect(
      unbekannt.container.querySelector<HTMLInputElement>('input[name="mandant"]')!.value,
    ).toBe(DEMO.anna);
  });
});

describe('Audit-Seite – vertrauliche Feststellungen (TCMS s11)', () => {
  const vertraulich = () => tcmsFixtures.auditAnnaVertraulich();

  it('ohne maskierte Einträge und mit allen Hashes: kein Hinweis, Hash des Kettenendes', async () => {
    const daten = tcmsFixtures.auditAnna();
    await seite();
    expect(screen.queryByText(AUDIT_VERTRAULICH_HINWEIS)).toBeNull();
    expect(screen.queryByText(AUDIT_HASH_VERBORGEN)).toBeNull();
    expect(screen.getAllByText(daten.kopf!.hash!).length).toBeGreaterThan(0);
  });

  it('maskierter Eintrag: Akteursart und „vertraulich“, kein Name, kein Detail, kein Hash', async () => {
    const daten = vertraulich();
    const maskiert = daten.eintraege[0]!;
    expect(maskiert.maskiert).toBe(true);
    expect(maskiert.mandantId).toBe(DEMO.talwind);
    h.mandanten.mockResolvedValue([{ id: DEMO.talwind, name: 'Talwind Logistik GmbH' }]);
    h.lesen.mockResolvedValue({ ok: true, daten, requestId: null });
    const { container } = await seite();
    const zeilen = screen.getAllByRole('row').slice(1);
    expect(zeilen).toHaveLength(daten.eintraege.length);
    const erste = within(zeilen[0]!);
    expect(erste.getByText('Kanzleiperson')).toBeTruthy();
    expect(erste.getByText('vertraulich')).toBeTruthy();
    expect(erste.getByText(AUDIT_HASH_VERBORGEN)).toBeTruthy();
    expect(erste.getByText(maskiert.aktion)).toBeTruthy();
    expect(erste.getByText('Talwind Logistik GmbH')).toBeTruthy();
    // Kein Detail-Block in der maskierten Zeile, nur die Felder ihrer Variante.
    expect(zeilen[0]!.querySelector('[title^="{"]')).toBeNull();
    expect(zeilen[0]!.querySelectorAll('[title*="Vorgänger"]')).toHaveLength(0);
    // Offene Einträge nach der ersten maskierten Position: Name und Detail ja,
    // Hash „nicht angezeigt“.
    const zweite = within(zeilen[1]!);
    const offen = daten.eintraege[1]!;
    if (offen.maskiert) throw new Error('Fixture: zweiter Eintrag offen');
    expect(zweite.getByText(offen.actorName)).toBeTruthy();
    expect(zweite.getByText(AUDIT_HASH_VERBORGEN)).toBeTruthy();
    // Kettenende ohne Hash, Hinweis auf die Kettenprüfung.
    expect(screen.getByText(AUDIT_VERTRAULICH_HINWEIS)).toBeTruthy();
    expect(screen.getByText(/Kettenende #32/).textContent).toContain(AUDIT_HASH_VERBORGEN);
    expect(container.textContent).not.toMatch(/[0-9a-f]{64}/);
  });

  it('Akteursart MANDANT, SYSTEM und ohne Akteur als feste Texte', async () => {
    const daten = vertraulich();
    const m = daten.eintraege[0]!;
    if (!m.maskiert) throw new Error('Fixture: erster Eintrag maskiert');
    daten.eintraege = [
      { ...m, pos: 40, akteurArt: 'MANDANT' },
      { ...m, pos: 39, akteurArt: 'SYSTEM' },
      { ...m, pos: 38, akteurArt: null },
    ];
    h.lesen.mockResolvedValue({ ok: true, daten, requestId: null });
    await seite();
    const zeilen = screen.getAllByRole('row').slice(1);
    expect(within(zeilen[0]!).getByText('Mandantenkontakt')).toBeTruthy();
    expect(within(zeilen[1]!).getByText('System')).toBeTruthy();
    expect(within(zeilen[2]!).getByText('ohne Akteur')).toBeTruthy();
  });

  it('nur ein Hash des Kettenendes verborgen: Hinweis trotzdem', async () => {
    const daten = tcmsFixtures.auditAnna();
    daten.kopf = { ...daten.kopf!, hash: null };
    h.lesen.mockResolvedValue({ ok: true, daten, requestId: null });
    await seite();
    expect(screen.getByText(AUDIT_VERTRAULICH_HINWEIS)).toBeTruthy();
    expect(screen.getByText(/Kettenende #31/).textContent).toContain(AUDIT_HASH_VERBORGEN);
  });

  it('Vertrag (vendort): maskierter Eintrag mit Name, Detail oder Hash und Eintrag ohne `maskiert` werden abgewiesen', () => {
    const schema = ENDPUNKTE.auditLesen.antwortSchema;
    const daten = vertraulich();
    const m = daten.eintraege[0]!;
    for (const zusatz of [
      { actorName: 'StB Dr. Anna Muster' },
      { actorId: DEMO.anna },
      { detail: { vertraulich: true } },
      { hash: 'a'.repeat(64) },
    ]) {
      expect(schema.safeParse({ ...daten, eintraege: [{ ...m, ...zusatz }] }).success).toBe(false);
    }
    const { maskiert: _weg, ...ohne } = tcmsFixtures.auditAnna().eintraege[0]!;
    expect(schema.safeParse({ ...daten, eintraege: [ohne] }).success).toBe(false);
  });
});

describe('auditPruefenAction', () => {
  interface Spec {
    mandantId: string | null;
    nurAdmin?: boolean;
    keinRecht?: string;
    aufruf: (dienst: unknown) => Promise<unknown>;
  }
  function spec(): Spec {
    expect(h.spec).not.toBeNull();
    return h.spec as unknown as Spec;
  }

  it('nur Admin/Partner, kanzleiweit, fester Text bei fehlendem Verwaltungsrecht', async () => {
    await auditPruefenAction(null, new FormData());
    expect(spec().nurAdmin).toBe(true);
    expect(spec().mandantId).toBeNull();
    expect(spec().keinRecht).toBe('VERWALTUNG');
  });

  it('setzt eine abgebrochene Prüfung mit `weiterAb` fort, bis der Dienst ein Ergebnis meldet', async () => {
    await auditPruefenAction(null, new FormData());
    const antworten = [
      { status: 'ABGEBROCHEN', geprueft: 20, bruchBei: null, grund: null, weiterAb: 20 },
      { status: 'INTAKT', geprueft: 11, bruchBei: null, grund: null, weiterAb: null },
    ];
    const rufe = vi.fn(async () => ({ daten: antworten.shift(), requestId: 'r' }));
    const r = await spec().aufruf({ rufe });
    expect(rufe.mock.calls).toEqual([
      [ENDPUNKTE.auditPruefen, { body: {} }],
      [ENDPUNKTE.auditPruefen, { body: { ab: 20 } }],
    ]);
    expect(r).toEqual({ meldung: expect.stringContaining('31 Einträge geprüft') });
  });

  it('Hinweis RT3B: Gesamtzeitbudget – kein weiterer Aufruf, der das Budget überschreiten könnte', async () => {
    await auditPruefenAction(null, new FormData());
    let jetzt = Date.parse('2026-10-20T10:00:00Z');
    const uhr = vi.spyOn(Date, 'now').mockImplementation(() => jetzt);
    try {
      // Der Dienst bricht jede Prüfung „ab“ und braucht je Aufruf 9 s.
      const rufe = vi.fn(async () => {
        jetzt += 9_000;
        return {
          daten: { status: 'ABGEBROCHEN', geprueft: 1, bruchBei: null, grund: null, weiterAb: 1 },
          requestId: 'r',
        };
      });
      const r = (await spec().aufruf({ rufe })) as { warnung: string };
      // Start bei 0, 9, 18, 27, 36 s; ab 45 s passte ein weiterer Aufruf (10 s) nicht
      // mehr in 50 s.
      expect(rufe).toHaveBeenCalledTimes(5);
      expect(jetzt - Date.parse('2026-10-20T10:00:00Z')).toBeLessThanOrEqual(
        AUDIT_PRUEFUNG_BUDGET_MS,
      );
      expect(r.warnung).toBe(
        'Prüfung nach 5 Einträgen nicht abgeschlossen. „Prüfung fortsetzen“ beginnt an dieser Stelle.',
      );
    } finally {
      uhr.mockRestore();
    }
  });

  describe('Fortsetzung über das Zeitbudget hinaus (N66)', () => {
    const start = Date.parse('2026-10-20T10:00:00Z');
    let jetzt = start;
    /** Kette mit `laenge` Einträgen, je Aufruf 1000 Einträge in 20 s, wie der Dienst (`ab` = letzte geprüfte Position). */
    const kette = (laenge: number, bruchBei: number | null = null) =>
      vi.fn(async (_e: unknown, { body }: { body: { ab?: number } }) => {
        jetzt += 20_000;
        const ab = body.ab ?? 0;
        const ende = Math.min(ab + 1000, laenge);
        const basis = { bruchBei: null, grund: null, weiterAb: null };
        if (bruchBei !== null && bruchBei <= ende) {
          const grund = 'Inhalt wurde verändert';
          const daten = { ...basis, status: 'GEBROCHEN', geprueft: bruchBei - ab, bruchBei, grund };
          return { daten, requestId: 'r' };
        }
        const status = ende === laenge ? 'INTAKT' : 'ABGEBROCHEN';
        const daten = { ...basis, status, geprueft: ende - ab, weiterAb: ende };
        return {
          daten: status === 'INTAKT' ? { ...daten, weiterAb: null } : daten,
          requestId: 'r',
        };
      });
    const abs = (rufe: ReturnType<typeof kette>) => rufe.mock.calls.map(([, e]) => e.body);
    const fortsetzen = () => {
      const fd = new FormData();
      fd.append('absicht', 'fortsetzen');
      return fd;
    };

    beforeEach(() => {
      jetzt = start;
      vi.spyOn(Date, 'now').mockImplementation(() => jetzt);
      return () => vi.restoreAllMocks();
    });

    it('zweiter Start setzt fort, zählt weiter und erreicht das Ende der Kette', async () => {
      const rufe = kette(4500);
      h.rufe = rufe as never;
      const erster = await auditPruefenAction(null, new FormData());
      expect(erster).toMatchObject({
        ok: true,
        warnung: expect.stringContaining('Prüfung nach 3.000 Einträgen nicht abgeschlossen'),
        fortsetzung: { ab: 3000, geprueft: 3000 },
      });
      const zweiter = await auditPruefenAction(erster, fortsetzen());
      expect(abs(rufe)).toEqual([{}, { ab: 1000 }, { ab: 2000 }, { ab: 3000 }, { ab: 4000 }]);
      expect(zweiter).toEqual({
        ok: true,
        meldung: expect.stringContaining('Hashkette intakt: 4.500 Einträge geprüft'),
      });
    });

    it('ein Bruch hinter der ersten Grenze wird gefunden', async () => {
      h.rufe = kette(9000, 4200) as never;
      const erster = await auditPruefenAction(null, new FormData());
      const zweiter = await auditPruefenAction(erster, fortsetzen());
      expect(zweiter).toEqual({
        ok: true,
        warnung: expect.stringContaining('gebrochen bei Eintrag #4200'),
      });
    });

    it('„Von vorn prüfen“ und ein unbrauchbarer vorheriger Zustand beginnen beim ersten Eintrag', async () => {
      const erster = await (async () => {
        h.rufe = kette(4500) as never;
        return auditPruefenAction(null, new FormData());
      })();
      for (const [vorher, fd] of [
        [erster, new FormData()],
        [{ ok: true, fortsetzung: { ab: -5, geprueft: 1 } }, fortsetzen()],
        [{ ok: true, fortsetzung: { ab: 'x', geprueft: 1 } }, fortsetzen()],
        [{ ok: true }, fortsetzen()],
      ] as const) {
        const rufe = kette(500);
        h.rufe = rufe as never;
        const r = await auditPruefenAction(vorher as never, fd);
        expect(abs(rufe)).toEqual([{}]);
        expect(r).toMatchObject({ meldung: expect.stringContaining('500 Einträge geprüft') });
      }
    });

    it('Störung nach Teilfortschritt: Fehler des Helfers, die erreichte Stelle bleibt nutzbar', async () => {
      const rufe = kette(4500);
      let nr = 0;
      h.rufe = (async (e: unknown, eingabe: { body: { ab?: number } }) => {
        nr += 1;
        if (nr === 3) throw new Error('Zeitlimit');
        return rufe(e, eingabe);
      }) as never;
      const erster = await auditPruefenAction(null, new FormData());
      expect(erster).toEqual({
        ok: false,
        error: 'Tax-CMS gestört.',
        fortsetzung: { ab: 2000, geprueft: 2000 },
      });
      await auditPruefenAction(erster, fortsetzen());
      expect(abs(rufe)).toEqual([{}, { ab: 1000 }, { ab: 2000 }, { ab: 3000 }, { ab: 4000 }]);
    });

    it('Seite: nach dem Abbruch „Prüfung fortsetzen“ und „Von vorn prüfen“, sonst nur „Hashkette prüfen“', async () => {
      const rufe = kette(4500);
      h.rufe = rufe as never;
      await seite();
      expect(screen.queryByRole('button', { name: /fortsetzen/ })).toBeNull();
      fireEvent.click(screen.getByRole('button', { name: /Hashkette prüfen/ }));
      const weiter = await screen.findByRole('button', { name: /Prüfung fortsetzen/ });
      expect(screen.getByRole('button', { name: /Von vorn prüfen/ })).toBeTruthy();
      expect(screen.queryByRole('button', { name: /Hashkette prüfen/ })).toBeNull();
      fireEvent.click(weiter);
      expect(await screen.findByText(/Hashkette intakt: 4\.500 Einträge geprüft/)).toBeTruthy();
      expect(abs(rufe).at(3)).toEqual({ ab: 3000 });
      await waitFor(() =>
        expect(screen.getByRole('button', { name: /Hashkette prüfen/ })).toBeTruthy(),
      );
    });
  });

  it('gebrochene Kette (RT3): Position laut Dienst, Grund nur als fester Text, nie der Rohtext', async () => {
    const lauf = async (grund: string | null) => {
      h.spec = null;
      await auditPruefenAction(null, new FormData());
      const rufe = vi.fn(async () => ({
        daten: { status: 'GEBROCHEN', geprueft: 7, bruchBei: 8, grund, weiterAb: null },
        requestId: 'r',
      }));
      return (await spec().aufruf({ rufe })) as { warnung: string };
    };
    expect((await lauf('Inhalt wurde verändert')).warnung).toBe(
      'Hashkette gebrochen bei Eintrag #8: Der Inhalt des Eintrags wurde verändert. Einträge davor sind konsistent. Bitte den Betrieb informieren.',
    );
    expect((await lauf('Lücke in den Positionen')).warnung).toContain(
      'In der Nummerierung der Einträge fehlt ein Eintrag.',
    );
    // Unbekannter Text des Dienstes, Prototyp-Schlüssel und kein Grund: Rückfall.
    for (const grund of ['<b>Bitte rufen Sie 0800 … an</b>', 'constructor', '__proto__', null]) {
      const w = (await lauf(grund)).warnung;
      expect(w).toContain('#8: Prüfung fehlgeschlagen.');
      if (grund) expect(w).not.toContain(grund);
    }
  });
});

// kk-tcms-qual (s9-Rest): Einträge des Audit-Logs (Akteure, Objekte, Texte) mit
// Richtungsmarken bleiben isoliert.
describe('Audit-Seite – Richtungsisolation', () => {
  it('Einträge isoliert', async () => {
    h.lesen.mockResolvedValue({
      ok: true,
      daten: markiert(tcmsFixtures.auditAnna(), ENDPUNKTE.auditLesen.antwortSchema),
      requestId: null,
    });
    const { container } = await seite();
    erwarteIsoliert(container, 2);
  });

  it('maskierte Einträge isoliert', async () => {
    h.lesen.mockResolvedValue({
      ok: true,
      daten: markiert(tcmsFixtures.auditAnnaVertraulich(), ENDPUNKTE.auditLesen.antwortSchema),
      requestId: null,
    });
    const { container } = await seite();
    erwarteIsoliert(container, 2);
  });
});
