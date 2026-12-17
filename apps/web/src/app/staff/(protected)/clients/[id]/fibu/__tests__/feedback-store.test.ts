// Fachkatalog: FIBU-POST-STEPUP-001 (ungeprüfter Entwurf)
// Befund 1 aus docs/reviews/2026-12-16-fibu-modul-m4.md (Nachtrag 89053e02):
// Erfolgsmeldungen gingen verloren, wenn das Neuladen ihre Komponente ersetzte.
// Der Speicher trägt eine Meldung bis zum Ende des Neuladens und gibt sie dann
// an denselben Platz oder an den Seitenbereich weiter.
import { describe, expect, it } from 'vitest';
import { FibuFeedbackStore, type FibuFeedback } from '../_components/feedback-store';

const OK: FibuFeedback = { tone: 'success', text: 'Buchhaltung eingerichtet: 3 Konten angelegt.' };

const flushMicrotasks = () => new Promise<void>((resolve) => queueMicrotask(resolve));

describe('FibuFeedbackStore', () => {
  it('gibt eine getragene Meldung ohne Platz nach dem Neuladen an den Seitenbereich', () => {
    const store = new FibuFeedbackStore();
    const unmount = store.mount('setup');
    store.show('setup', OK);
    store.carry('setup');
    unmount();
    store.settle();
    expect(store.orphanList()).toEqual([OK]);
    expect(store.feedback('setup')).toBeNull();
    expect(store.isCarried('setup')).toBe(false);
  });

  it('lässt eine getragene Meldung an einem neu eingehängten Platz derselben Kennung', async () => {
    const store = new FibuFeedbackStore();
    const first = store.mount('booking:a');
    store.show('booking:a', OK);
    store.carry('booking:a');
    first();
    store.mount('booking:a');
    store.settle();
    await flushMicrotasks();
    expect(store.feedback('booking:a')).toBe(OK);
    expect(store.orphanList()).toEqual([]);
  });

  it('behält die Meldung, wenn ein Platz im selben Commit aus- und wieder eingehängt wird', async () => {
    const store = new FibuFeedbackStore();
    const first = store.mount('slot');
    store.show('slot', OK);
    first();
    store.mount('slot');
    await flushMicrotasks();
    expect(store.feedback('slot')).toBe(OK);
  });

  it('verwirft die Meldung eines Platzes, der ohne Neuladen verschwindet', async () => {
    const store = new FibuFeedbackStore();
    const unmount = store.mount('booking:a');
    store.show('booking:a', OK);
    unmount();
    await flushMicrotasks();
    store.mount('booking:a');
    expect(store.feedback('booking:a')).toBeNull();
    expect(store.orphanList()).toEqual([]);
  });

  it('räumt den Seitenbereich, sobald die nächste Aktion beginnt', () => {
    const store = new FibuFeedbackStore();
    store.show('setup', OK);
    store.carry('setup');
    store.settle();
    expect(store.orphanList()).toHaveLength(1);
    store.begin('other');
    expect(store.orphanList()).toEqual([]);
  });

  it('meldet jede Änderung an die Abonnenten und stabile Schnappschüsse', () => {
    const store = new FibuFeedbackStore();
    let calls = 0;
    const unsubscribe = store.subscribe(() => {
      calls += 1;
    });
    store.show('slot', OK);
    const snapshot = store.orphanList();
    expect(store.orphanList()).toBe(snapshot);
    store.carry('slot');
    store.settle();
    unsubscribe();
    store.begin('slot');
    expect(calls).toBe(3);
  });
});
