'use client';

// =============================================================================
// Bereichsleiste von taxone im Portal: rollt den offenen Bereich ins Bild
// Fachkatalog: FIBU-PORTAL-001
//
// Auf dem Telefon passen von den Bereichen nur die ersten in die Leiste aus
// @taxone/ui; ohne Rollen fehlte unter „Belege“ oder „Konten“ jede Kennzeichnung,
// wo man ist. Gerollt wird nur die Leiste, nicht die Seite.
// =============================================================================

import { useEffect, useRef } from 'react';
import { usePathname } from 'next/navigation';
import { TaxoneSubNav } from '@taxone/ui';

export function Bereichsleiste() {
  const pfad = usePathname();
  const rahmen = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const leiste = rahmen.current?.querySelector('nav');
    const offen = leiste?.querySelector('[aria-current="page"]');
    if (!leiste || !offen) return;
    const aussen = leiste.getBoundingClientRect();
    const innen = offen.getBoundingClientRect();
    leiste.scrollLeft += innen.left + innen.width / 2 - (aussen.left + aussen.width / 2);
  }, [pfad]);
  return (
    <div ref={rahmen}>
      <TaxoneSubNav hide={['advisor']} />
    </div>
  );
}
