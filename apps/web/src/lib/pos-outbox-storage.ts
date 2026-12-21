/**
 * `KvStore` untuk jurnal antrean POS di atas localStorage perangkat ini.
 * Di desktop, kunci `starter.*` hidup di SQLite lokal (big-storage) sehingga `localStorage.key(i)` tidak
 * melihatnya: daftar kunci = gabungan localStorage + kunci big-storage.
 */
import { bigStorageKeys } from "@/lib/big-storage"
import type { KvStore } from "@/lib/pos-outbox-store"

export function browserKvStore(): KvStore {
  return {
    getItem: (key) => localStorage.getItem(key),
    setItem: (key, value) => localStorage.setItem(key, value),
    removeItem: (key) => localStorage.removeItem(key),
    keys(prefix) {
      const out = new Set<string>()
      try {
        for (let i = 0; i < localStorage.length; i += 1) {
          const key = localStorage.key(i)
          if (key?.startsWith(prefix)) out.add(key)
        }
      } catch {
        /* localStorage tidak tersedia */
      }
      try {
        for (const key of bigStorageKeys()) if (key.startsWith(prefix)) out.add(key)
      } catch {
        /* big-storage belum aktif */
      }
      return [...out]
    },
  }
}
