/**
 * `fetch` yang selalu terikat ke globalThis.
 * Menyimpan `window.fetch` sebagai method terlepas memicu
 * "Illegal invocation" di WebView Tauri / beberapa engine.
 */
export function getSafeFetch(): typeof fetch {
  const g = globalThis as typeof globalThis & { fetch: typeof fetch }
  return g.fetch.bind(g)
}
