import type { RiskHerkunft } from './domain-labels';

/** Farben der Subsumtions-Markierungen (Hex), gemeinsam für Dokumentansicht und Export. */
const HERKUNFT_COLOR: Record<RiskHerkunft, string> = {
  WOERTLICH: '#10b981', // emerald
  MUSTER: '#3b82f6', // blue
  TRIGGER: '#0ea5e9', // sky
  EMBEDDING: '#f59e0b', // amber
  LLM: '#f97316', // orange
  BERATER: '#14b8a6', // teal
};
const STREIT_COLOR = '#ef4444';

/** Farbe einer Herkunft, z. B. für Legende und Gruppen. */
export function herkunftColor(herkunft: RiskHerkunft): string {
  return HERKUNFT_COLOR[herkunft];
}

/** „streitig“ zuerst, dann die selbst gewählte Farbe eigener Markierungen, sonst die Herkunft. */
export function markColor(m: {
  streitig: boolean;
  herkunft: RiskHerkunft;
  farbe: string | null;
}): string {
  if (m.streitig) return STREIT_COLOR;
  if (m.herkunft === 'BERATER' && m.farbe) return m.farbe;
  return herkunftColor(m.herkunft);
}
