// =============================================================================
// Was eine Person in diesem Browser hinterlässt.
//
// Beim Abmelden und wenn sich eine andere Person anmeldet, fällt aus localStorage
// und sessionStorage alles weg, was nicht in KEPT steht. Damit gilt das auch für
// neue Schlüssel, ohne dass jemand daran denken muss. Zurzeit betrifft es die
// angefangenen Belege von taxone (`tx1-editor:…`, bis zu 14 Tage) und die Kennung
// der Person unten.
//
// Ein offener Beleg-Editor legt seinen Stand beim Verlassen der Seite erneut ab.
// Er hört nur auf `clearEditorStashes` aus @taxone/ui; das Paket bietet dafür
// keinen Unterpfad. Nur die Seiten mit dem Editor laden es deshalb nach, im
// Voraus: Meldet sich ein anderer Tab ab, bleibt für einen Netzaufruf keine Zeit.
// =============================================================================

const KEPT = [
  // Darstellung und Ton dieses Geräts, ohne Bezug zu einer Person.
  /^(?:theme|ui_mode|notif-sound)$/,
  // „Zuletzt“ (nur Kennungen) und gespeicherte Ansichten der Kanzlei: an Tenant und
  // Konto gebunden und für andere Konten nicht sichtbar (ACCESS-SEARCH-SCOPE-001).
  /^taxtronik:(?:recent-clients|saved-views):v2:/,
];

/** Kennung des Portalkontakts, zu dem die Angaben in diesem Browser gehören. */
export const BROWSER_OWNER_KEY = 'taxtronik:browser-owner';

let stopEditors: (() => void) | null = null;

/** Lädt das Räumen offener Beleg-Editoren im Voraus. */
export async function prepareEditorCleanup(): Promise<void> {
  stopEditors = (await import('@taxone/ui')).clearEditorStashes;
}

function clearStore(store: Storage): void {
  for (const key of Object.keys(store)) {
    if (!KEPT.some((kept) => kept.test(key))) store.removeItem(key);
  }
}

/**
 * Entfernt die Angaben der Person aus diesem Browser. Wirft nie: Bei gesperrtem
 * Speicher (privates Fenster, Vorgabe der Organisation) liegt dort auch nichts, und
 * das Abmelden muss trotzdem durchgehen.
 */
export function clearBrowserData(): void {
  for (const step of [
    () => stopEditors?.(),
    () => clearStore(localStorage),
    () => clearStore(sessionStorage),
  ]) {
    try {
      step();
    } catch {
      // Den nächsten Speicher trotzdem räumen.
    }
  }
}

/**
 * Räumt beim Abmelden, und beim Verlassen der Seite noch einmal: Lädt das Räumen
 * offener Editoren noch oder kam es nicht an, legt ein Editor seinen Stand dabei
 * erneut ab. Er hört auf dieselben Ereignisse, aber schon länger und damit vorher.
 */
export function clearBrowserDataForLogout(): void {
  clearBrowserData();
  window.addEventListener('pagehide', clearBrowserData, { once: true });
  document.addEventListener('visibilitychange', clearBrowserData, { once: true });
}

function browserOwner(): string | null {
  try {
    return localStorage.getItem(BROWSER_OWNER_KEY);
  } catch {
    return null;
  }
}

/** Person, die dieser Tab zuletzt angemeldet hat; leer nach jedem Laden und ohne Speicher. */
let claimedInThisTab: string | null = null;

/**
 * Meldet die angemeldete Person an diesem Browser. Gehören die Angaben jemand
 * anderem oder ist unbekannt, wem (Sitzung abgelaufen oder widerrufen, ohne
 * abzumelden), fallen sie vorher weg.
 */
export function claimBrowserData(owner: string): void {
  if (browserOwner() !== owner) {
    clearBrowserData();
    try {
      localStorage.setItem(BROWSER_OWNER_KEY, owner);
    } catch {
      // Ohne Kennung räumt der nächste Seitenaufruf erneut.
    }
  }
  claimedInThisTab = browserOwner();
}

/**
 * Hat ein anderer Tab die Angaben übernommen oder geräumt, seit dieser Tab das
 * Portal für `owner` zeigt? So kommt eine Seite über die Zurück-Taste aus dem
 * Router-Cache: Sie passt zum Layout, aber beide sind älter als der Wechsel. Nach
 * einem Wechsel im selben Tab meldet erst das neue Layout die Person an; bis dahin
 * nennt `claimedInThisTab` die frühere.
 */
export function takenOverByOtherTab(owner: string): boolean {
  return claimedInThisTab === owner && browserOwner() !== owner;
}

/**
 * Hält offene Editoren dieses Tabs an, wenn sich in einem anderen Tab jemand
 * abgemeldet oder das Profil gewechselt hat.
 */
export function stopForeignEditors(owner: string): void {
  if (browserOwner() !== owner) stopEditors?.();
}
