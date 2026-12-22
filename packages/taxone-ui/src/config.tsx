'use client';

import { createContext, useContext, useMemo, type ReactNode } from 'react';
import { DEFAULT_PRODUCT_NAME, DEFAULT_PRODUCT_TAGLINE } from '@taxone/core/client';
import { useAction } from './action-call';
import { taxonePaths, type TaxonePaths } from './paths';

/** Hinweise auf den Seiten: welche weggeklickt sind und wie man einen wegklickt. */
export interface TaxoneHints {
  dismissed: readonly string[];
  dismiss(id: string): Promise<unknown>;
}

/** Was außer dem Namen zur Marke gehört (Whitelabel). */
export interface TaxoneBrand {
  /** Die Zeile unter dem Namen, etwa im Menü. */
  tagline: string;
  /** Adresse eines Logos; `null`: Die Oberfläche zeigt nur den Namen. */
  logoUrl: string | null;
}

interface TaxoneConfig {
  paths: TaxonePaths;
  /**
   * Unter welchem Namen das Programm auftritt. Jeder Satz der Oberfläche, der
   * das Programm nennt, nimmt ihn von hier; ohne Angabe „taxone".
   */
  product: string;
  brand: TaxoneBrand;
  /** Wie die betreuende Stelle in der Oberfläche heißt. */
  advisorLabel: string;
  /** `null`: Die Host-Anwendung führt keine Hinweise; dann erscheinen keine. */
  hints: TaxoneHints | null;
  /** Die Host-Anwendung hat einen Assistenten (`paths.assistant`). */
  assistant: boolean;
}

const Context = createContext<TaxoneConfig>({
  paths: taxonePaths(''),
  product: DEFAULT_PRODUCT_NAME,
  brand: { tagline: DEFAULT_PRODUCT_TAGLINE, logoUrl: null },
  advisorLabel: 'Ihre Betreuung',
  hints: null,
  assistant: false,
});

const nothing = () => Promise.resolve();

/**
 * Stellt Basis-Pfad und Bezeichnungen bereit. Die Host-Anwendung (Standalone
 * oder Portal) setzt den Provider einmal um alle taxone-Seiten.
 * `apiBasePath` nur setzen, wenn die Datei-Routen nicht unter
 * `<basePath>/api` liegen (im Portal: `/api/portal/taxone`).
 */
export function TaxoneProvider({
  basePath = '',
  apiBasePath,
  advisorLabel = 'Ihre Betreuung',
  product = DEFAULT_PRODUCT_NAME,
  tagline = DEFAULT_PRODUCT_TAGLINE,
  logoUrl = null,
  hints,
  assistant = false,
  children,
}: {
  /** Name des Programms, wenn die Host-Anwendung es unter eigener Marke anbietet. */
  product?: string;
  tagline?: string;
  logoUrl?: string | null;
  basePath?: string;
  apiBasePath?: string;
  advisorLabel?: string;
  /** Für die Kästen „Kurz erklärt"; ohne Angabe erscheinen sie nicht. */
  hints?: TaxoneHints;
  /** Ob es einen Assistenten gibt; ohne ihn gehen Fragen direkt an die betreuende Stelle. */
  assistant?: boolean;
  children: ReactNode;
}) {
  const dismissed = hints?.dismissed.join(',');
  // Ein weggeklickter Hinweis bleibt weg, auch wenn das Merken an der Verbindung scheitert.
  const guarded = useAction(hints?.dismiss ?? nothing);
  const dismiss = hints ? guarded : undefined;
  const value = useMemo(
    () => ({
      paths: taxonePaths(basePath, apiBasePath),
      product,
      brand: { tagline, logoUrl },
      advisorLabel,
      hints: dismiss ? { dismissed: dismissed ? dismissed.split(',') : [], dismiss } : null,
      assistant,
    }),
    [basePath, apiBasePath, advisorLabel, product, tagline, logoUrl, dismissed, dismiss, assistant],
  );
  return <Context.Provider value={value}>{children}</Context.Provider>;
}

export function useTaxone(): TaxoneConfig {
  return useContext(Context);
}
