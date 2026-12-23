import { useLayoutEffect, type RefObject } from 'react';

/**
 * Klappt die Bereiche um das Element (und es selbst) einmal je Anlass auf; danach darf man
 * sie zuklappen.
 */
export function useUncovered(element: RefObject<HTMLElement | null>, reason: unknown) {
  useLayoutEffect(() => {
    if (reason) uncover(element.current);
  }, [element, reason]);
}

function uncover(element: HTMLElement | null) {
  let box = element?.closest('details') ?? null;
  for (; box; box = box.parentElement?.closest('details') ?? null) box.open = true;
}
