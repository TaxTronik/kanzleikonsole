// Rahmen, den die GwG-Seite jedem ihrer Formulare gibt: die gezeigte Mandantenart.
import type { ReactElement, ReactNode } from 'react';
import { render } from '@testing-library/react';
import { GwgShownClientKind } from '../shown-check';

function Rechtstraeger({ children }: { children: ReactNode }) {
  return <GwgShownClientKind kind="JURPERS">{children}</GwgShownClientKind>;
}

/** `render` von Testing Library auf der Seite eines Rechtsträgers. */
export function renderGwg(ui: ReactElement) {
  return render(ui, { wrapper: Rechtstraeger });
}
