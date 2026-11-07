/**
 * Master: dorong ulang koleksi toko + arsip penjualan ke Nest agar slave
 * bisa hydrate SoT lengkap (dashboard, GR, laporan).
 */
import { ALL_COLLECTION_BINDINGS, syncStorageKeyToNest } from "@/lib/business-collections"
import { readLocalCache } from "@/lib/collection-bridge"
import {
  endHeavyWork,
  startHeavyWork,
  updateHeavyWork,
  yieldToUi,
} from "@/lib/heavy-work"
import { isLanSlaveDevice } from "@/lib/lan-role-store"
import {
  listLocalArchiveSalesForPublish,
  publishArchiveSalesToMaster,
} from "@/lib/pos-master-sync"

/** Kunci cache yang wajib ada di Nest agar laporan/GR tampil di slave. */
const PRIORITY_STORAGE_KEYS = [
  "starter.inventory",
  "starter.procurement.vendors",
  "starter.procurement.po",
  "starter.procurement.gr",
  "starter.inventory.movements",
  "starter.inventory.locations",
  "starter.inventory.valuation",
  "starter.pos.promos",
  "starter.pos.members",
  "starter.company-profile",
  "starter.unit-master",
  "starter.product-groups",
  "starter.product-categories",
  "starter.finance.cash-banks",
  "starter.finance.gl",
  "starter.finance.ap",
  "starter.finance.ar",
]

export type MasterPublishResult = {
  collectionsQueued: number
  archiveOk: number
  archiveFailed: number
}

export async function publishMasterStoreToNest(
  opts?: { includeArchiveSales?: boolean },
): Promise<MasterPublishResult> {
  if (isLanSlaveDevice()) {
    throw new Error("Hanya PC master yang boleh mempublikasikan SoT ke Nest")
  }
  const includeArchive = opts?.includeArchiveSales !== false
  const workId = startHeavyWork({
    title: "Publikasi data toko ke Nest",
    detail: "Menyinkronkan katalog, GR, dan arsip penjualan agar slave konsisten…",
    percent: 0,
  })

  try {
    const keys = new Set(PRIORITY_STORAGE_KEYS)
    for (const b of ALL_COLLECTION_BINDINGS) keys.add(b.storageKey)

    let queued = 0
    const list = [...keys]
    for (let i = 0; i < list.length; i++) {
      const key = list[i]
      const cached = readLocalCache<unknown>(key, null)
      if (cached == null) continue
      if (Array.isArray(cached) && cached.length === 0) continue
      syncStorageKeyToNest(key, cached)
      queued += 1
      updateHeavyWork(workId, {
        detail: `Antri sync koleksi… ${i + 1}/${list.length}`,
        percent: Math.round(((i + 1) / list.length) * 40),
      })
      await yieldToUi()
    }

    let archiveOk = 0
    let archiveFailed = 0
    if (includeArchive) {
      const archives = listLocalArchiveSalesForPublish()
      updateHeavyWork(workId, {
        detail: `Mengirim ${archives.length.toLocaleString("id-ID")} nota arsip (tanpa potong stok)…`,
        percent: 45,
      })
      const result = await publishArchiveSalesToMaster(archives, {
        onProgress: (done, total) => {
          updateHeavyWork(workId, {
            detail: `Arsip penjualan ${done.toLocaleString("id-ID")}/${total.toLocaleString("id-ID")}…`,
            percent: 45 + Math.round((done / Math.max(1, total)) * 50),
          })
        },
      })
      archiveOk = result.ok
      archiveFailed = result.failed
    }

    endHeavyWork(workId, {
      ok: archiveFailed === 0,
      title: "Publikasi ke Nest selesai",
      detail: `${queued} koleksi diantrikan · arsip ${archiveOk} ok` +
        (archiveFailed ? ` · ${archiveFailed} gagal` : ""),
    })
    return { collectionsQueued: queued, archiveOk, archiveFailed }
  } catch (error) {
    endHeavyWork(workId, {
      ok: false,
      title: "Publikasi ke Nest gagal",
      detail: error instanceof Error ? error.message : String(error),
    })
    throw error
  }
}
