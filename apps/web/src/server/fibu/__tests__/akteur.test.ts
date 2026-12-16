// Fachkatalog: FIBU-AKTEUR-001
// F5 (ADR 0016): Anzeigename für `nam` (Zeichenregel und AkteurNameSchema des
// Vertrags) und fibu-Rechte aus den Einzelrechten der Konsole
// (RECHT_AUS_BERECHTIGUNG; Leitung hat alle Rechte wie in hasStaffPermission).
import { describe, expect, it, vi } from 'vitest';

vi.mock('@/server/auth/staff', () => ({
  staffAuth: async () => null,
  fibuAuditorAuth: async () => null,
}));
vi.mock('@/server/auth/portal', () => ({ portalAuth: async () => null }));
vi.mock('@/server/actions/audit', () => ({ audit: vi.fn() }));

import { AkteurNameSchema, RECHT_AUS_BERECHTIGUNG, RECHTE } from '@taxtronik/fibu-contract';
import { STAFF_PERMISSION_VALUES } from '@/lib/staff-permissions';
import { FibuAkteurVerweigert, anzeigename, rechteAus } from '../akteur';

describe('anzeigename', () => {
  it('trimmt und kürzt auf 200 Codeeinheiten, ohne ein Surrogatpaar zu teilen', () => {
    expect(anzeigename('  StB Dr. Anna Muster  ')).toBe('StB Dr. Anna Muster');
    expect(anzeigename('x'.repeat(250))).toHaveLength(200);
    expect(anzeigename(`${'x'.repeat(199)}${String.fromCodePoint(0x1f600)}`)).toBe('x'.repeat(199));
    expect(AkteurNameSchema.safeParse(anzeigename('ä'.repeat(300))).success).toBe(true);
  });

  it('bereinigt mit der Zeichenregel des Vertrags (Richtung, Nullbreite, Zeilen)', () => {
    const z = (...cps: number[]) => String.fromCodePoint(...cps);
    const name = anzeigename(`Anna${z(0x202e)} Muster${z(0x200b, 0x00ad)}\r\nStB ${z(0x2028)}x`);
    expect(name).toBe('Anna Muster StB x');
    expect(AkteurNameSchema.safeParse(name).success).toBe(true);
  });

  it('verweigert leere Namen statt einen Platzhalter zu senden', () => {
    for (const leer of ['', '   ', '\n\t', String.fromCodePoint(0x200b, 0xfe0f)]) {
      expect(() => anzeigename(leer)).toThrow(FibuAkteurVerweigert);
    }
  });
});

describe('rechteAus', () => {
  it('bildet genau FIBU_BOOK, FIBU_POST und FIBU_ADMIN ab, kanonisch sortiert', () => {
    expect(rechteAus(false, [])).toEqual([]);
    expect(rechteAus(false, ['FIBU_ADMIN', 'FIBU_BOOK'])).toEqual(['buchen', 'verwalten']);
    expect(rechteAus(false, ['FIBU_POST', 'PAYROLL_MANAGE', 'INVOICE_SEND'])).toEqual([
      'festschreiben',
    ]);
    expect(rechteAus(false, ['FIBU_BOOK', 'FIBU_BOOK'])).toEqual(['buchen']);
  });

  it('gibt der Leitung alle Rechte (wie hasStaffPermission)', () => {
    expect(rechteAus(true, [])).toEqual([...RECHTE]);
  });

  it('kennt jedes Recht der Abbildung als Einzelrecht der Konsole', () => {
    for (const berechtigung of Object.keys(RECHT_AUS_BERECHTIGUNG)) {
      expect(STAFF_PERMISSION_VALUES).toContain(berechtigung);
    }
  });
});
