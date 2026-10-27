/**
 * Klien POS ke master NestJS (`/pos/*`): user & PIN, approval supervisor,
 * shift per register, dan penjualan TRX. Slave memakai klien ini untuk
 * mendorong data ke master; kegagalan jaringan ditangani pemanggil
 * (outbox lokal) — klien ini sendiri tidak menyimpan antrean.
 */

export interface PosApiOptions {
  baseUrl: string
  deviceToken?: string
  fetchFn?: typeof fetch
}

export interface PosSaleSubmission {
  id: string
  saleNo: string
  registerCode: string
  shiftId: string | null
  cashierUsername: string
  total: number
  paymentMethod: string
  status?: string
  originDeviceId?: string
  [key: string]: unknown
}

export class PosApiClient {
  private readonly baseUrl: string
  private readonly deviceToken?: string
  private readonly fetchFn: typeof fetch

  constructor(options: PosApiOptions) {
    this.baseUrl = options.baseUrl.replace(/\/$/, "")
    this.deviceToken = options.deviceToken
    // Bind ke globalThis: `fetch` lepas dari Window melempar "Illegal invocation" (N06/B02).
    this.fetchFn = options.fetchFn ?? globalThis.fetch.bind(globalThis)
  }

  private async request<T>(path: string, init?: RequestInit): Promise<T> {
    const res = await this.fetchFn(`${this.baseUrl}${path}`, {
      ...init,
      headers: {
        "content-type": "application/json",
        ...(this.deviceToken ? { "x-device-token": this.deviceToken } : {}),
        ...(init?.headers ?? {}),
      },
    })
    if (!res.ok) {
      const text = await res.text().catch(() => "")
      throw new Error(`POS API ${path} gagal: HTTP ${res.status} ${text.slice(0, 200)}`)
    }
    return (await res.json()) as T
  }

  registerUser(input: { username: string; name: string; role: string; pin: string }) {
    return this.request("/pos/users", { method: "POST", body: JSON.stringify(input) })
  }

  async verifyPin(username: string, pin: string): Promise<boolean> {
    const res = await this.request<{ ok: boolean }>("/pos/pins/verify", {
      method: "POST",
      body: JSON.stringify({ username, pin }),
    })
    return res.ok
  }

  verifyApproval(input: {
    action: string
    targetId: string
    approverUsername: string
    pin: string
    requestedByUsername: string
    reason?: string
  }) {
    return this.request<{ approvalId: string; approverUsername: string; expiresAt: string }>(
      "/pos/approvals/verify",
      { method: "POST", body: JSON.stringify(input) },
    )
  }

  openShift(input: {
    id?: string
    registerCode: string
    cashierUsername: string
    cashierName: string
    openingCash: number
  }) {
    return this.request("/pos/shifts/open", { method: "POST", body: JSON.stringify(input) })
  }

  closeShift(id: string, input: { countedCash?: number; expectedCash?: number; variance?: number; approvalId?: string }) {
    return this.request(`/pos/shifts/${encodeURIComponent(id)}/close`, {
      method: "POST",
      body: JSON.stringify(input),
    })
  }

  listShifts(filter?: { status?: string; registerCode?: string }) {
    const params = new URLSearchParams()
    if (filter?.status) params.set("status", filter.status)
    if (filter?.registerCode) params.set("registerCode", filter.registerCode)
    const qs = params.toString()
    return this.request<Record<string, unknown>[]>(`/pos/shifts${qs ? `?${qs}` : ""}`)
  }

  submitSale(sale: PosSaleSubmission) {
    return this.request("/pos/sales", { method: "POST", body: JSON.stringify(sale) })
  }

  updateSaleStatus(id: string, status: "completed" | "refunded" | "voided") {
    return this.request(`/pos/sales/${encodeURIComponent(id)}/status`, {
      method: "POST",
      body: JSON.stringify({ status }),
    })
  }

  listSales(registerCode?: string) {
    return this.request<Record<string, unknown>[]>(
      `/pos/sales${registerCode ? `?registerCode=${encodeURIComponent(registerCode)}` : ""}`,
    )
  }
}
