import type { BaseEntity, SyncChange, SyncPullResponse, SyncPushResponse } from "@starter/contracts"
import { newEntityId } from "@starter/core"
import type { MemoryRepository } from "./memory-repository.ts"
import { getSafeFetch } from "./safe-fetch.ts"

/** Antrean perubahan lokal yang belum terkirim ke master (store-and-forward). */
export class MemoryOutbox {
  private queue: SyncChange[] = []

  add(change: SyncChange): void {
    this.queue.push(change)
  }

  peek(): SyncChange[] {
    return [...this.queue]
  }

  removeByIds(changeIds: string[]): void {
    const done = new Set(changeIds)
    this.queue = this.queue.filter((change) => !done.has(change.changeId))
  }

  get size(): number {
    return this.queue.length
  }
}

export async function pairDevice(
  baseUrl: string,
  code: string,
  name: string,
): Promise<{ deviceId: string; token: string }> {
  const res = await getSafeFetch()(`${baseUrl.replace(/\/+$/, "")}/devices/pair`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ code, name }),
  })
  if (!res.ok) throw new Error(`Pairing gagal: HTTP ${res.status}`)
  return (await res.json()) as { deviceId: string; token: string }
}

export interface SyncEngineOptions {
  baseUrl: string
  deviceId: string
  deviceToken: string
  collection: string
}

/**
 * Mesin sync satu koleksi: mutasi lokal masuk outbox; syncNow() mendorong
 * outbox ke master lalu menarik perubahan perangkat lain sejak cursor.
 * Saat master tak terjangkau, syncNow() melempar error dan outbox tetap utuh.
 */
export class SyncEngine<T extends BaseEntity> {
  readonly outbox = new MemoryOutbox()
  private cursor = "0"
  private readonly repo: MemoryRepository<T>
  private readonly baseUrl: string
  private readonly deviceId: string
  private readonly deviceToken: string
  private readonly collection: string

  constructor(repo: MemoryRepository<T>, options: SyncEngineOptions) {
    this.repo = repo
    this.baseUrl = options.baseUrl.replace(/\/+$/, "")
    this.deviceId = options.deviceId
    this.deviceToken = options.deviceToken
    this.collection = options.collection
  }

  /** Rekam mutasi lokal dari repository ke outbox (hubungkan ke onChange). */
  recordLocalChange(operation: "insert" | "update" | "delete", entity: T): void {
    this.outbox.add({
      changeId: newEntityId(),
      entity: this.collection,
      entityId: entity.id,
      operation,
      payload: entity,
      version: entity.version,
      originDeviceId: this.deviceId,
      changedAt: entity.updatedAt,
    })
  }

  private headers(): Record<string, string> {
    return { "content-type": "application/json", "x-device-token": this.deviceToken }
  }

  async syncNow(): Promise<{ pushed: number; pulled: number }> {
    // PUSH
    const pending = this.outbox.peek()
    let pushed = 0
    if (pending.length) {
      const res = await getSafeFetch()(`${this.baseUrl}/sync/push`, {
        method: "POST",
        headers: this.headers(),
        body: JSON.stringify({ deviceId: this.deviceId, changes: pending }),
      })
      if (!res.ok) throw new Error(`Sync push gagal: HTTP ${res.status}`)
      const result = (await res.json()) as SyncPushResponse
      this.outbox.removeByIds(result.acceptedChangeIds)
      pushed = result.acceptedChangeIds.length
    }

    // PULL
    const pullRes = await getSafeFetch()(
      `${this.baseUrl}/sync/pull?sinceCursor=${encodeURIComponent(this.cursor)}`,
      { headers: this.headers() },
    )
    if (!pullRes.ok) throw new Error(`Sync pull gagal: HTTP ${pullRes.status}`)
    const pull = (await pullRes.json()) as SyncPullResponse
    let pulled = 0
    for (const change of pull.changes) {
      if (change.entity !== this.collection) continue
      this.repo.applyExternal(change.payload as T)
      pulled++
    }
    this.cursor = pull.nextCursor
    return { pushed, pulled }
  }
}
