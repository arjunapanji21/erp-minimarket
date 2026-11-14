import {
  err,
  ok,
  type BaseEntity,
  type ListQuery,
  type Repository,
  type Result,
} from "@starter/contracts"
import type { EntityInput } from "./memory-repository.ts"
import { getSafeFetch } from "./safe-fetch.ts"

/**
 * HttpAdapter: Repository melawan REST generik backend kanonis
 * (@starter/api — NestJS). Memetakan kontrak Repository ke:
 * POST/GET/PUT/DELETE /collections/:name[/:id].
 */
export class HttpRepository<T extends BaseEntity>
  implements Repository<T, EntityInput<T>, EntityInput<T>>
{
  private readonly baseUrl: string
  private readonly collection: string
  private readonly fetchFn: typeof fetch
  private readonly deviceToken?: string
  private readonly extraHeaders?: () => Record<string, string>

  constructor(
    baseUrl: string,
    collection: string,
    fetchFn: typeof fetch = getSafeFetch(),
    deviceToken?: string,
    /** Header tambahan per request (mis. `x-user-session` pengguna yang login). */
    extraHeaders?: () => Record<string, string>,
  ) {
    this.baseUrl = baseUrl
    this.collection = collection
    this.fetchFn = fetchFn
    this.deviceToken = deviceToken
    this.extraHeaders = extraHeaders
  }

  private url(path = ""): string {
    return `${this.baseUrl.replace(/\/+$/, "")}/collections/${encodeURIComponent(this.collection)}${path}`
  }

  private async errorText(res: Response, fallback: string): Promise<string> {
    let detail = ""
    try {
      const text = await res.text()
      if (text) {
        try {
          const parsed = JSON.parse(text) as { message?: unknown }
          if (typeof parsed.message === "string") detail = parsed.message
          else detail = text.slice(0, 240)
        } catch {
          detail = text.slice(0, 240)
        }
      }
    } catch {
      detail = ""
    }
    return detail ? `${fallback}: ${detail}` : fallback
  }

  private async request(path: string, init?: RequestInit): Promise<Response> {
    return this.fetchFn(this.url(path), {
      ...init,
      headers: {
        "content-type": "application/json",
        ...(this.deviceToken ? { "x-device-token": this.deviceToken } : {}),
        ...(this.extraHeaders?.() ?? {}),
        ...(init?.headers ?? {}),
      },
    })
  }

  async list(query?: ListQuery): Promise<T[]> {
    const params = new URLSearchParams()
    if (query?.search) params.set("search", query.search)
    if (query?.includeDeleted) params.set("includeDeleted", "true")
    if (query?.includeSecrets) params.set("includeSecrets", "true")
    if (typeof query?.limit === "number") params.set("limit", String(query.limit))
    if (typeof query?.offset === "number") params.set("offset", String(query.offset))
    if (query?.order === "desc") params.set("order", "desc")
    if (query?.skipCount) params.set("count", "0")
    const qs = params.toString()
    const res = await this.request(qs ? `?${qs}` : "")
    if (!res.ok) throw new Error(`List gagal: HTTP ${res.status}`)
    return (await res.json()) as T[]
  }

  async getById(id: string): Promise<T | null> {
    const res = await this.request(`/${encodeURIComponent(id)}`)
    if (res.status === 404) return null
    if (!res.ok) throw new Error(`Get gagal: HTTP ${res.status}`)
    return (await res.json()) as T
  }

  async create(input: EntityInput<T>): Promise<Result<T>> {
    const res = await this.request("", { method: "POST", body: JSON.stringify(input) })
    if (!res.ok) return err("http", await this.errorText(res, `Create gagal: HTTP ${res.status}`))
    return ok((await res.json()) as T)
  }

  async update(id: string, input: EntityInput<T>): Promise<Result<T>> {
    const res = await this.request(`/${encodeURIComponent(id)}`, {
      method: "PUT",
      body: JSON.stringify(input),
    })
    if (res.status === 404) return err("not-found", "Entity not found")
    if (!res.ok) return err("http", await this.errorText(res, `Update gagal: HTTP ${res.status}`))
    return ok((await res.json()) as T)
  }

  async remove(id: string): Promise<Result<T>> {
    const res = await this.request(`/${encodeURIComponent(id)}`, { method: "DELETE" })
    if (res.status === 404) return err("not-found", "Entity not found")
    if (!res.ok) return err("http", await this.errorText(res, `Remove gagal: HTTP ${res.status}`))
    return ok((await res.json()) as T)
  }

  /**
   * Batch mutasi (POST /collections/:name/batch). Mengembalikan null bila
   * server belum mendukung (404) agar pemanggil fallback ke create/update/remove.
   */
  async applyBatch(
    ops: Array<
      | { kind: "create"; body: EntityInput<T> }
      | { kind: "update"; id: string; body: EntityInput<T> }
      | { kind: "remove"; id: string }
    >,
  ): Promise<Result<{
    results: Array<{ ok: boolean; kind: string; id?: string; error?: string }>
  }> | null> {
    const res = await this.request("/batch", {
      method: "POST",
      body: JSON.stringify({ ops }),
    })
    if (res.status === 404) return null
    if (!res.ok) {
      const hint =
        res.status === 413
          ? " (payload terlalu besar — batch akan dipecah / naikkan limit body Nest)"
          : ""
      return err("http", await this.errorText(res, `Batch gagal: HTTP ${res.status}${hint}`))
    }
    return ok(
      (await res.json()) as {
        results: Array<{ ok: boolean; kind: string; id?: string; error?: string }>
      },
    )
  }
}
