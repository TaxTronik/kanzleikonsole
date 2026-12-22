// Echter Request-Store von Next.js für Tests des Log-Kontexts (F-06). Der
// Aufrufer setzt `globalThis.AsyncLocalStorage` in `vi.hoisted`, bevor Next lädt.
import { createRequestStoreForAPI } from 'next/dist/server/async-storage/request-store';
import { workUnitAsyncStorage } from 'next/dist/server/app-render/work-unit-async-storage.external';

/** Führt `fn` wie einen Route Handler aus (createRequestStoreForAPI). */
export function runInNextRequest<T>(headers: Record<string, string>, fn: () => T): T {
  const store = createRequestStoreForAPI(
    { headers } as never,
    { pathname: '/staff/dashboard', search: '' },
    { tags: [], expirationsByCacheKind: new Map() } as never,
    undefined,
    undefined as never,
    undefined,
  );
  return workUnitAsyncStorage.run(store, fn);
}
