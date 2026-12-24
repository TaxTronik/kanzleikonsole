'use client';

// =============================================================================
// Rückfrage, bevor ungespeicherte Eingaben verloren gehen (FP-L1-N06)
// Fachkatalog: FIBU-DIENST-001 (ungeprüfter Entwurf)
//
// `beforeunload` deckt Neuladen, Schließen und fremde Seiten ab. Links innerhalb der
// Konsole wechseln die Seite ohne dieses Ereignis; sie hält der Haken deshalb selbst
// auf. Ungeschützt bleiben „Zurück“ im Browser, das sich erst nach dem Wechsel meldet, und
// Wechsel ohne Link: Ein Treffer der globalen Suche ruft `router.push` auf.
// =============================================================================

import { useEffect } from 'react';
import { confirmDialog } from '@/components/ui/modal';

export function ohneSpeichernFortfahren(): Promise<boolean> {
  return confirmDialog('Ihre Eingaben sind noch nicht gespeichert. Ohne Speichern fortfahren?', {
    title: 'Eingaben nicht gespeichert',
    confirmLabel: 'Ohne Speichern fortfahren',
    danger: true,
  });
}

/** Angeklickter Link, der diese Seite im selben Fenster durch eine andere der Konsole ersetzt. */
function verlassenderLink(ereignis: MouseEvent): HTMLAnchorElement | null {
  if (ereignis.button !== 0) return null;
  if (ereignis.ctrlKey || ereignis.metaKey || ereignis.shiftKey || ereignis.altKey) return null;
  const link = ereignis.target instanceof Element ? ereignis.target.closest('a') : null;
  if (!link?.href || link.hasAttribute('download')) return null;
  if (link.target !== '' && link.target !== '_self') return null;
  const { origin, pathname, search } = window.location;
  const andereSeite = link.pathname !== pathname || link.search !== search;
  return link.origin === origin && andereSeite ? link : null;
}

/** Schützt die Seite, solange `ungespeichert` gilt. */
export function useUngespeichert(ungespeichert: boolean): void {
  useEffect(() => {
    if (!ungespeichert) return;
    let bestaetigt = false;
    const warnen = (ereignis: BeforeUnloadEvent) => ereignis.preventDefault();
    const fragen = (ereignis: MouseEvent) => {
      const link = bestaetigt ? null : verlassenderLink(ereignis);
      if (!link) return;
      ereignis.preventDefault();
      ereignis.stopPropagation();
      void ohneSpeichernFortfahren().then((fortfahren) => {
        if (!fortfahren) return;
        // Derselbe Klick noch einmal: Der Link behält so seinen eigenen Weg.
        bestaetigt = true;
        link.click();
        bestaetigt = false;
      });
    };
    window.addEventListener('beforeunload', warnen);
    // Vor React, dessen Zuhörer den Seitenwechsel von `next/link` auslöst.
    window.addEventListener('click', fragen, true);
    return () => {
      window.removeEventListener('beforeunload', warnen);
      window.removeEventListener('click', fragen, true);
    };
  }, [ungespeichert]);
}
