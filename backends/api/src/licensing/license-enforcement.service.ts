import { HttpException, HttpStatus, Inject, Injectable } from "@nestjs/common";
import { DATA_STORE, type DataStore, type EntityRow } from "../database";
import { verifyLic1 } from "./lic1-verify";

const ENFORCEMENT = "_license_enforcement";
export const LICENSE_STATUS = "license_status";
const TRIAL_DAYS = 30;
/** Soft tenggang setelah masa aktif habis (keputusan produk). */
export const LICENSE_GRACE_DAYS = 14;
const ACCESS_CACHE_MS = 30_000;
// Must equal LICENSE_PRODUCT_ID in @starter/license-core (desktop + mobile clients).
export const PRODUCT_ID = "offline-app-starter";
const PLACEHOLDERS = new Set(["", "BELUM_DIKONFIGURASI", "PLACEHOLDER", "TODO"]);

/** Koleksi yang tetap boleh ditulis saat mode baca (aktivasi lisensi). */
export const LICENSE_WRITE_ALLOWLIST = new Set([LICENSE_STATUS]);

export function configuredPublicKey(): string | null {
  const key = String(process.env.KIT_LICENSE_PUBLIC_KEY_B64URL ?? "").trim();
  if (!key || PLACEHOLDERS.has(key.toUpperCase())) return null;
  if (!/^[A-Za-z0-9_-]{43}$/.test(key)) return null;
  return key;
}

/**
 * P1 #13: penegakan lisensi/trial di sidecar.
 * Tanpa public key (dev) → tidak mengunci. Produksi: KIT_LICENSE_PUBLIC_KEY_B64URL.
 * Trial 30 hari dicatat di koleksi internal `_license_enforcement` (bukan localStorage).
 */
@Injectable()
export class LicenseEnforcementService {
  constructor(@Inject(DATA_STORE) private readonly db: DataStore) {}

  isEnforcementConfigured(): boolean {
    return configuredPublicKey() != null;
  }

  private async readLicenseStatusRow(): Promise<EntityRow | null> {
    // UI menulis id "master" (lihat business-collections); fallback baris pertama hidup.
    const byId = await this.db.get(LICENSE_STATUS, "master");
    if (byId && !byId.deletedAt) return byId;
    const rows = (await this.db.all(LICENSE_STATUS)).filter((r) => !r.deletedAt);
    return rows[0] ?? null;
  }

  /** Pastikan trialStartedAt server ada; tidak pernah digeser ke depan (anti-reset). */
  async ensureTrialStartedAt(): Promise<number> {
    const now = Math.floor(Date.now() / 1000);
    const row = await this.db.get(ENFORCEMENT, "default");
    const existing = Number(row?.trialStartedAt);
    if (Number.isFinite(existing) && existing > 0) return existing;

    // Seed dari license_status yang sudah dipublish master (bila ada & lebih awal).
    let seed = now;
    try {
      const status = await this.readLicenseStatusRow();
      const published = Number(status?.trialStartedAt);
      if (Number.isFinite(published) && published > 0 && published < seed) seed = published;
    } catch {
      /* ignore */
    }

    const next: EntityRow = {
      id: "default",
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      version: Number(row?.version ?? 0) + 1,
      deletedAt: null,
      originDeviceId: "server",
      trialStartedAt: seed,
    };
    await this.db.put(ENFORCEMENT, next);
    return seed;
  }

  /** #128: hasil "full" di-cache singkat (verifikasi Ed25519 + baca DB tiap mutasi mahal). Readonly tidak di-cache agar aktivasi langsung berlaku. */
  private fullUntil = 0;
  /** Cached "full" result, kept whole so the grace warning reason survives cache hits. */
  private cachedFull: { mode: "full"; reason?: string } = { mode: "full" };

  /** Panggil bila status lisensi berubah agar keputusan berikutnya dihitung ulang. */
  invalidateAccessCache(): void {
    this.fullUntil = 0;
  }

  async resolveAccess(): Promise<{ mode: "full" | "readonly"; reason?: string }> {
    const publicKey = configuredPublicKey();
    if (!publicKey) return { mode: "full" };
    if (Date.now() < this.fullUntil) return this.cachedFull;
    const access = await this.computeAccess(publicKey);
    if (access.mode === "full") {
      this.cachedFull = access.reason ? { mode: "full", reason: access.reason } : { mode: "full" };
      this.fullUntil = Date.now() + ACCESS_CACHE_MS;
    }
    return access;
  }

  private async computeAccess(publicKey: string): Promise<{ mode: "full" | "readonly"; reason?: string }> {

    const status = await this.readLicenseStatusRow();
    const key = typeof status?.licenseKey === "string" ? status.licenseKey : "";
    const hwid = typeof status?.hwid === "string" ? status.hwid.trim() : "";
    if (key && hwid) {
      const verified = verifyLic1(key, {
        publicKeyB64Url: publicKey,
        hwid,
        product: PRODUCT_ID,
        graceSec: LICENSE_GRACE_DAYS * 86_400,
      });
      if (verified.valid) {
        return verified.inGrace
          ? { mode: "full", reason: "Lisensi berakhir — masa tenggang berjalan, segera perpanjang" }
          : { mode: "full" };
      }
    }

    const started = await this.ensureTrialStartedAt();
    const ends = started + TRIAL_DAYS * 86_400;
    const now = Math.floor(Date.now() / 1000);
    if (now < ends) return { mode: "full" };
    return {
      mode: "readonly",
      reason: "Masa uji habis — aktifkan lisensi di Pengaturan untuk menulis data lagi",
    };
  }

  /** Tolak mutasi bisnis saat readonly (kecuali allowlist aktivasi). HTTP 402. */
  async assertMutationAllowed(collectionOrScope?: string): Promise<void> {
    if (collectionOrScope && LICENSE_WRITE_ALLOWLIST.has(collectionOrScope)) return;
    const access = await this.resolveAccess();
    if (access.mode === "full") return;
    throw new HttpException(
      access.reason ?? "Lisensi diperlukan untuk mengubah data",
      HttpStatus.PAYMENT_REQUIRED,
    );
  }
}
