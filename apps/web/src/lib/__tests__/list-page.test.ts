import { describe, expect, it, vi } from 'vitest';
import {
  clampListPage,
  listPageCount,
  loadListPage,
  loadOpenFirstPage,
  parseListPage,
  searchTerm,
  totalOfFirstRows,
} from '../list-page';

describe('parseListPage / clampListPage', () => {
  it.each([
    [undefined, 1],
    [null, 1],
    ['', 1],
    ['0', 1],
    ['-2', 1],
    ['1.5', 1],
    ['1e3', 1],
    ['abc', 1],
    ['3abc', 1],
    ['99999999999999999999', 1],
    [['4', '5'], 4],
    [[], 1],
    ['12', 12],
  ])('normalisiert %j zu %i', (value, expected) => {
    expect(parseListPage(value)).toBe(expected);
  });

  it('liefert mindestens Seite 1, auch ohne Treffer', () => {
    expect(clampListPage(5, 0, 100)).toBe(1);
    expect(clampListPage(0, 500, 100)).toBe(1);
    expect(clampListPage(2, 100, 100)).toBe(1);
    expect(clampListPage(2, 101, 100)).toBe(2);
    expect(clampListPage(9, 101, 100)).toBe(2);
  });

  it.each([undefined, NaN, Infinity, -Infinity, -1, 0, 1.5, Number.MAX_SAFE_INTEGER + 1])(
    'klemmt die unbrauchbare Seitenangabe %s auf 1',
    (page) => {
      expect(clampListPage(page, 201, 100)).toBe(1);
    },
  );

  it('zählt mindestens eine Seite, auch ohne Treffer oder Seitengröße', () => {
    expect(listPageCount(0, 100)).toBe(1);
    expect(listPageCount(100, 100)).toBe(1);
    expect(listPageCount(101, 100)).toBe(2);
    expect(listPageCount(101, 0)).toBe(1);
  });
});

describe('loadListPage / loadOpenFirstPage', () => {
  const teil =
    (inhalt: string[]) =>
    ({ skip, take }: { skip: number; take: number }) =>
      inhalt.slice(skip, skip + take);

  it('lädt die angefragte Seite und hinter dem Ende die letzte', async () => {
    const alle = ['a', 'b', 'c', 'd', 'e'];
    const quelle = {
      count: async () => alle.length,
      load: async (range: { skip: number; take: number }) => teil(alle)(range),
    };
    expect(await loadListPage('2', 2, quelle)).toEqual({
      rows: ['c', 'd'],
      page: 2,
      pageSize: 2,
      totalCount: 5,
    });
    expect((await loadListPage('99', 2, quelle)).rows).toEqual(['e']);
  });

  it('stellt Offenes vor Erledigtes und zeigt jeden Eintrag genau einmal', async () => {
    const bestand = { offen: ['o1', 'o2', 'o3'], erledigt: ['e1', 'e2'] };
    const seite = (page: string) =>
      loadOpenFirstPage(page, 2, { open: 'offen', rest: 'erledigt' } as const, {
        count: async (wo) => bestand[wo].length,
        load: async (wo, range) => teil(bestand[wo])(range),
      });
    const seiten = await Promise.all(['1', '2', '3'].map(seite));
    expect(seiten.map((s) => s.rows)).toEqual([['o1', 'o2'], ['o3', 'e1'], ['e2']]);
    expect(seiten[0]).toMatchObject({ openCount: 3, totalCount: 5, page: 1 });
  });

  it('kommt mit einer leeren Liste zurecht', async () => {
    const leer = { count: async () => 0, load: async () => [] };
    expect(await loadOpenFirstPage('3', 25, { open: 1, rest: 2 }, leer)).toEqual({
      rows: [],
      page: 1,
      pageSize: 25,
      totalCount: 0,
      openCount: 0,
    });
  });
});

describe('searchTerm', () => {
  it.each([
    [undefined, ''],
    [null, ''],
    ['  Muster  ', 'Muster'],
    [['Muster', 'Beispiel'], 'Muster'],
    [[], ''],
    ['50%_\\', '50%_\\'],
  ])('liest aus %j den Suchbegriff %j', (value, expected) => {
    expect(searchTerm(value)).toBe(expected);
  });

  it('entfernt Nullbytes, an denen PostgreSQL mit einem Fehler abbricht', () => {
    expect(searchTerm('\0')).toBe('');
    expect(searchTerm(' Mu\0ster\0 ')).toBe('Muster');
  });

  it('begrenzt die Länge', () => {
    expect(searchTerm('x'.repeat(500))).toHaveLength(200);
    expect(searchTerm('x'.repeat(500), 120)).toHaveLength(120);
  });
});

describe('totalOfFirstRows', () => {
  it.each([
    [0, 0, 0],
    [4, 4, 0],
    [5, 12, 1],
  ])(
    'zählt bei %i von höchstens 5 Zeilen: %i, mit %i Abfragen',
    async (zeilen, total, abfragen) => {
      const count = vi.fn(async () => 12);
      await expect(totalOfFirstRows(Array(zeilen), 5, count)).resolves.toBe(total);
      expect(count).toHaveBeenCalledTimes(abfragen);
    },
  );
});
