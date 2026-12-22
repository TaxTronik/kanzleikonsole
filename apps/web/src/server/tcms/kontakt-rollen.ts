import type { KontakteAntwort } from '@taxtronik/tcms-contract';

type KontaktRollen = KontakteAntwort['kontakte'][number];

/** Rollen und Funktion eines Kontakts, wie sie das Rollenformular auf einmal ersetzt. */
export function kontaktRollenStand(kontakte: readonly KontaktRollen[], kontaktId: string) {
  const kontakt = kontakte.find((k) => k.kontaktId.toLowerCase() === kontaktId.toLowerCase());
  const aktiv = kontakt?.rollen.filter((r) => r.aktiv) ?? [];
  return { rollen: aktiv.map((r) => r.rolle).sort(), funktion: aktiv[0]?.funktion ?? null };
}
