import { describe, expect, it } from 'vitest';
import { PRIORITY_BADGE, PRIORITY_LABEL, REMINDER_PRIORITIES } from '../reminder-priority';

describe('Rangfolge', () => {
  it('hält die aufsteigende Reihenfolge der Skala', () => {
    expect(REMINDER_PRIORITIES).toEqual(['LOW', 'NORMAL', 'HIGH', 'URGENT']);
  });
});

describe('Anzeige', () => {
  it('hat für jede Stufe ein Label', () => {
    for (const p of REMINDER_PRIORITIES) expect(PRIORITY_LABEL[p]).toBeTruthy();
  });

  it('markiert NORMAL bewusst NICHT mit einem Badge', () => {
    // Sonst trägt jede Zeile ein Abzeichen und die Hervorhebung verpufft.
    expect(PRIORITY_BADGE.NORMAL).toBeNull();
    expect(PRIORITY_BADGE.URGENT).toBeTruthy();
    expect(PRIORITY_BADGE.HIGH).toBeTruthy();
    expect(PRIORITY_BADGE.LOW).toBeTruthy();
  });
});
