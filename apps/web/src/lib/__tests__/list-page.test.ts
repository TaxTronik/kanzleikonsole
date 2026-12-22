import { describe, expect, it } from 'vitest';
import { clampListPage, listPageCount, parseListPage, searchTerm } from '../list-page';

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
