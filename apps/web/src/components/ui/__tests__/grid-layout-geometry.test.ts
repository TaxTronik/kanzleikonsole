import { describe, expect, it } from 'vitest';
import { findFreeSlot } from '../grid-layout-geometry';

describe('findFreeSlot', () => {
  it('beginnt auf leerer Fläche oben links', () => {
    expect(findFreeSlot([], 4, 3)).toEqual({ x: 0, y: 0 });
  });

  it('füllt eine passende Lücke neben vorhandenen Elementen', () => {
    const existing = [
      { x: 0, y: 0, w: 4, h: 4 },
      { x: 8, y: 0, w: 4, h: 4 },
    ];
    expect(findFreeSlot(existing, 4, 4)).toEqual({ x: 4, y: 0 });
    // Zu breit für die Lücke: erst die nächste freie Zeile passt.
    expect(findFreeSlot(existing, 5, 4)).toEqual({ x: 0, y: 4 });
  });

  it('prüft die ganze Höhe des neuen Elements, nicht nur die Startzeile', () => {
    const existing = [
      { x: 0, y: 0, w: 6, h: 1 },
      { x: 6, y: 2, w: 6, h: 2 },
    ];
    expect(findFreeSlot(existing, 6, 2)).toEqual({ x: 6, y: 0 });
    expect(findFreeSlot(existing, 6, 3)).toEqual({ x: 0, y: 1 });
  });

  it('hängt unten an, wenn das Element breiter als das Raster ist', () => {
    expect(findFreeSlot([{ x: 0, y: 2, w: 3, h: 5 }], 13, 1)).toEqual({ x: 0, y: 7 });
    expect(findFreeSlot([], 13, 1)).toEqual({ x: 0, y: 0 });
  });
});
