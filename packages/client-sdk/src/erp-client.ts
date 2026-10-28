import type { BackendCapabilities, BaseEntity, Repository } from "@starter/contracts"
import { resolveClientConfig, type ClientConfig } from "./config.ts"
import { HttpRepository } from "./http-repository.ts"
import { MemoryRepository, type EntityInput } from "./memory-repository.ts"
import { getSafeFetch } from "./safe-fetch.ts"

export const MEMORY_CAPABILITIES: BackendCapabilities = {
  transactions: false,
  realtime: false,
  fullTextSearch: false,
  fileStorage: false,
  maxSyncBatchSize: 100,
}

export type ErpClientOptions = Partial<ClientConfig> & {
  env?: Record<string, string | undefined>
  /** Wajib untuk backend "http" (mis. http://127.0.0.1:8787). */
  apiBaseUrl?: string
  /** Token perangkat hasil pairing (header x-device-token) untuk mode LAN. */
  deviceToken?: string
  /** Header tambahan per request Http (mis. sesi pengguna `x-user-session`). */
  extraHeaders?: () => Record<string, string>
  seedByCollection?: Record<string, BaseEntity[]>
}

/**
 * Titik masuk klien kit. UI hanya memegang ErpClient dan meminta
 * repository per nama koleksi; implementasi di baliknya dipilih oleh
 * konfigurasi (Memory kini; Http melawan @starter/api; Local/Gas menyusul
 * pada fase berikutnya tanpa mengubah pemanggil).
 */
export class ErpClient {
  readonly config: ClientConfig
  readonly capabilities: BackendCapabilities
  private readonly apiBaseUrl?: string
  private readonly deviceToken?: string
  private readonly extraHeaders?: () => Record<string, string>
  private readonly seedByCollection: Record<string, BaseEntity[]>
  private collections = new Map<string, Repository<BaseEntity, EntityInput<BaseEntity>, EntityInput<BaseEntity>>>()

  constructor(options?: ErpClientOptions) {
    const resolved = resolveClientConfig(options?.env ?? {}, options?.deviceId)
    this.config = {
      backend: options?.backend ?? resolved.backend,
      mode: options?.mode ?? resolved.mode,
      deviceId: options?.deviceId ?? resolved.deviceId,
    }
    this.apiBaseUrl = options?.apiBaseUrl
    this.deviceToken = options?.deviceToken
    this.extraHeaders = options?.extraHeaders
    this.seedByCollection = options?.seedByCollection ?? {}
    if (this.config.backend === "http" && !this.apiBaseUrl) {
      throw new Error('Backend "http" membutuhkan apiBaseUrl (alamat @starter/api).')
    }
    if (this.config.backend !== "memory" && this.config.backend !== "http") {
      throw new Error(
        `Backend "${this.config.backend}" belum tersedia di kit (baru Memory & Http). ` +
          `Adapter Local/Gas dibangun pada fase berikutnya.`,
      )
    }
    this.capabilities = MEMORY_CAPABILITIES
  }

  collection<T extends BaseEntity>(
    name: string,
    options?: {
      seed?: T[]
      validate?: (existing: T[], input: EntityInput<T>, excludeId?: string) => string | null
    },
  ): Repository<T, EntityInput<T>, EntityInput<T>> {
    const existing = this.collections.get(name)
    if (existing) {
      return existing as unknown as Repository<T, EntityInput<T>, EntityInput<T>>
    }
    let repo: Repository<BaseEntity, EntityInput<BaseEntity>, EntityInput<BaseEntity>>
    if (this.config.backend === "http") {
      repo = new HttpRepository<BaseEntity>(
        this.apiBaseUrl as string,
        name,
        getSafeFetch(),
        this.deviceToken,
        this.extraHeaders,
      ) as unknown as Repository<
        BaseEntity,
        EntityInput<BaseEntity>,
        EntityInput<BaseEntity>
      >
    } else {
      repo = new MemoryRepository<BaseEntity>({
        deviceId: this.config.deviceId,
        seed: (options?.seed ?? this.seedByCollection[name] ?? []) as BaseEntity[],
        validate: options?.validate as MemoryRepository<BaseEntity> extends never
          ? never
          : ((existing: BaseEntity[], input: EntityInput<BaseEntity>, excludeId?: string) => string | null) | undefined,
      }) as unknown as Repository<BaseEntity, EntityInput<BaseEntity>, EntityInput<BaseEntity>>
    }
    this.collections.set(name, repo)
    return repo as unknown as Repository<T, EntityInput<T>, EntityInput<T>>
  }
}

export function createErpClient(options?: ErpClientOptions): ErpClient {
  return new ErpClient(options)
}
