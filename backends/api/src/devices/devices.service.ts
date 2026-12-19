import {
  BadRequestException,
  ForbiddenException,
  HttpException,
  HttpStatus,
  Inject,
  Injectable,
  Logger,
  type OnModuleInit,
  UnauthorizedException,
} from "@nestjs/common";
import { createHash, randomBytes, randomInt, randomUUID, timingSafeEqual } from "node:crypto";
import { DATA_STORE, putAndLog, storeHealthy, type DataStore, type EntityRow } from "../database";
import { UserSessionsService, type AuthedUser } from "../auth/user-sessions.service";
import { logEvent } from "../system/logger";
import { BROWSER_ID_PATTERN } from "./browser-device";
import type { AuthedDevice } from "./device-auth.guard";

export function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

export type DeviceRole = "master" | "slave";

/**
 * Metadata perangkat (peran + kode register) disimpan sebagai entity
 * cadangan `_device_meta` — tidak perlu migrasi tabel `devices` dan tidak
 * bisa diakses lewat REST generik (koleksi berawalan "_" diblok).
 */
export const DEVICE_META = "_device_meta";
/**
 * Last authenticated request per device. Kept apart from `_device_meta` so the throttled
 * write never races a read-modify-write of the metadata (e.g. revoke clearing registerCode).
 */
export const DEVICE_SEEN = "_device_seen";
/** Persist lastSeenAt at most once per device per minute (memory holds the exact time). */
const LAST_SEEN_WRITE_MS = 60_000;

const PAIR_WINDOW_MS = 60_000;
const PAIR_MAX_ATTEMPTS = 8;
/** Backoff bertingkat per alamat IP (B17/B28): 1m → 2m → 5m. */
const PAIR_BACKOFF_STEPS_MS = [60_000, 120_000, 300_000];
/** Batas perangkat aktif — override via MAX_PAIRED_DEVICES. */
const DEFAULT_MAX_DEVICES = 8;
/** Kode pairing slave: sekali pakai, kedaluwarsa 10 menit (B17). */
const PAIRING_CODE_TTL_MS = 10 * 60_000;
const MAX_ACTIVE_PAIRING_CODES = 5;
/** Batas token master aktif (nama berbeda, mis. webview + alat admin lokal). */
const MAX_MASTER_TOKENS = 5;
function nameKey(name: unknown): string {
  return String(name ?? "").trim().toLowerCase();
}

type PairThrottle = { fails: number[]; lockUntil: number; level: number };

function safeEqual(a: string, b: string): boolean {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}

@Injectable()
export class DevicesService implements OnModuleInit {
  private readonly logger = new Logger("DevicesService");
  private readonly throttles = new Map<string, PairThrottle>();
  private readonly pairingCodes = new Map<string, { expiresAt: number; createdBy: string }>();

  private readonly lastSeen = new Map<string, number>();
  private readonly lastSeenWritten = new Map<string, number>();

  constructor(
    @Inject(DATA_STORE) private readonly db: DataStore,
    private readonly sessions: UserSessionsService,
  ) {}

  /** Note an authenticated request; written to the store at most once a minute per device. */
  private touchDevice(deviceId: string, now = Date.now()): void {
    this.lastSeen.set(deviceId, now);
    if (now - (this.lastSeenWritten.get(deviceId) ?? 0) < LAST_SEEN_WRITE_MS) return;
    this.lastSeenWritten.set(deviceId, now);
    const at = new Date(now).toISOString();
    void this.db
      .put(DEVICE_SEEN, { id: deviceId, lastSeenAt: at, createdAt: at, updatedAt: at, version: 1, deletedAt: null })
      .catch(() => this.lastSeenWritten.delete(deviceId));
  }

  /** Migrasi idempoten saat start: bersihkan token master dobel (data lama). */
  async onModuleInit(): Promise<void> {
    try {
      const revoked = await this.dedupeMasterTokens();
      if (revoked > 0) this.logger.log(`Token master lama dicabut: ${revoked} (sisa 1 token master aktif)`);
    } catch (error) {
      this.logger.warn(`Gagal merapikan token master: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  /** Perangkat aktif + metanya, terbaru dulu. */
  private async activeDevicesWithMeta(): Promise<
    { id: string; name: string; createdAt: string; role: DeviceRole; meta: EntityRow | null }[]
  > {
    const devices = (await this.db.listDevices()).filter((d) => !d.revoked_at);
    const metas = await this.db.all(DEVICE_META);
    const byId = new Map(metas.map((m) => [String(m.id), m]));
    // Terbaru dulu; urutan stabil (dibalik dulu) agar created_at kembar tetap terbaru dulu.
    return [...devices]
      .reverse()
      .map((d) => {
        const meta = byId.get(d.id) ?? null;
        return {
          id: d.id,
          name: d.name,
          createdAt: String(d.created_at ?? ""),
          role: (meta?.role === "master" ? "master" : "slave") as DeviceRole,
          meta,
        };
      })
      .sort((a, b) => (a.createdAt < b.createdAt ? 1 : a.createdAt > b.createdAt ? -1 : 0));
  }

  /**
   * Token master dobel (data lama): per nama perangkat hanya token terbaru yang
   * aktif (kode register-nya dipertahankan), dan total token master dibatasi
   * MAX_MASTER_TOKENS (yang tertua dicabut). Aman diulang (idempoten).
   */
  async dedupeMasterTokens(): Promise<number> {
    const masters = (await this.activeDevicesWithMeta()).filter((d) => d.role === "master");
    const keepByName = new Map<string, (typeof masters)[number]>();
    const stale: { device: (typeof masters)[number]; keepId: string }[] = [];
    for (const device of masters) {
      const key = nameKey(device.name);
      const keep = keepByName.get(key);
      if (!keep) keepByName.set(key, device);
      else stale.push({ device, keepId: keep.id });
    }
    const kept = [...keepByName.values()];
    for (const extra of kept.slice(MAX_MASTER_TOKENS)) stale.push({ device: extra, keepId: kept[0].id });
    for (const { device, keepId } of stale) {
      await this.db.revokeDevice(device.id);
      const keep = masters.find((m) => m.id === keepId);
      const register = device.meta?.registerCode;
      if (keep && !keep.meta?.registerCode && typeof register === "string" && register) {
        await this.setMeta(keep.id, { registerCode: register });
        keep.meta = { ...(keep.meta ?? {}), registerCode: register };
      }
      await this.setMeta(device.id, { registerCode: null, replacedBy: keepId });
    }
    return stale.length;
  }

  /**
   * Token perangkat wajib.
   * - `REQUIRE_DEVICE_TOKEN=true|false` menimpa default
   * - selain itu fail-closed bila `NODE_ENV=production` atau `PAIRING_CODE` terpasang
   *   (jangan angkat pemanggil anonim menjadi master — #16)
   */
  get tokenRequired(): boolean {
    const flag = (process.env.REQUIRE_DEVICE_TOKEN ?? "").trim().toLowerCase();
    if (flag === "true") return true;
    if (flag === "false") return false;
    if ((process.env.NODE_ENV ?? "").trim().toLowerCase() === "production") return true;
    return Boolean(this.masterCode());
  }

  private masterCode(): string {
    return (process.env.PAIRING_CODE ?? "").trim();
  }

  private maxDevices(): number {
    const n = Number(process.env.MAX_PAIRED_DEVICES ?? DEFAULT_MAX_DEVICES);
    return Number.isFinite(n) && n > 0 ? Math.floor(n) : DEFAULT_MAX_DEVICES;
  }

  private throttleFor(address: string): PairThrottle {
    const key = address || "unknown";
    let state = this.throttles.get(key);
    if (!state) {
      state = { fails: [], lockUntil: 0, level: 0 };
      this.throttles.set(key, state);
    }
    return state;
  }

  private assertPairNotThrottled(address: string): void {
    const now = Date.now();
    const state = this.throttleFor(address);
    if (now < state.lockUntil) {
      const waitSec = Math.ceil((state.lockUntil - now) / 1000);
      throw new HttpException(
        `Terlalu banyak percobaan pairing dari perangkat ini — coba lagi dalam ${waitSec} detik`,
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
    state.fails = state.fails.filter((at) => now - at < PAIR_WINDOW_MS);
  }

  private recordPairFailure(address: string): void {
    const now = Date.now();
    const state = this.throttleFor(address);
    state.fails.push(now);
    if (state.fails.length >= PAIR_MAX_ATTEMPTS) {
      const backoff =
        PAIR_BACKOFF_STEPS_MS[Math.min(state.level, PAIR_BACKOFF_STEPS_MS.length - 1)] ??
        PAIR_WINDOW_MS;
      state.lockUntil = now + backoff;
      state.level = Math.min(state.level + 1, PAIR_BACKOFF_STEPS_MS.length - 1);
      state.fails = [];
    }
  }

  private prunePairingCodes(now = Date.now()): void {
    for (const [code, entry] of this.pairingCodes) {
      if (entry.expiresAt <= now) this.pairingCodes.delete(code);
    }
  }

  /** Master membuat kode pairing slave sekali pakai (8 digit, 10 menit). */
  createPairingCode(createdBy: string): { code: string; expiresAt: string } {
    this.prunePairingCodes();
    if (this.pairingCodes.size >= MAX_ACTIVE_PAIRING_CODES) {
      // Buang kode tertua agar master selalu bisa membuat kode baru.
      const oldest = [...this.pairingCodes.entries()].sort(
        (a, b) => a[1].expiresAt - b[1].expiresAt,
      )[0];
      if (oldest) this.pairingCodes.delete(oldest[0]);
    }
    let code = "";
    do {
      code = String(randomInt(0, 100_000_000)).padStart(8, "0");
    } while (this.pairingCodes.has(code) || code === this.masterCode());
    const expiresAt = Date.now() + PAIRING_CODE_TTL_MS;
    this.pairingCodes.set(code, { expiresAt, createdBy });
    return { code, expiresAt: new Date(expiresAt).toISOString() };
  }

  /** Valid, unexpired one-time code? Does not consume it (#253 A11: consume only after the quota check). */
  private hasPairingCode(code: string): boolean {
    this.prunePairingCodes();
    return this.pairingCodes.has(code);
  }

  private consumePairingCode(code: string): boolean {
    this.prunePairingCodes();
    if (!this.pairingCodes.has(code)) return false;
    this.pairingCodes.delete(code);
    return true;
  }

  private async allocateRegisterCode(role: DeviceRole, hint?: string): Promise<string> {
    const metas = await this.db.all(DEVICE_META);
    const wanted = String(hint ?? "").trim().toUpperCase();
    if (/^[A-Z0-9-]{2,8}$/.test(wanted)) {
      // Pairing ulang (mis. token dicabut): ambil kembali register lama bila
      // pemiliknya sudah dicabut / belum pernah tercatat, agar antrean
      // penjualan offline dengan kode itu tetap diterima (B18/B26).
      const owners = metas.filter((m) => m.registerCode === wanted);
      const devices = await this.db.listDevices();
      const activeIds = new Set(devices.filter((d) => !d.revoked_at).map((d) => d.id));
      if (owners.every((m) => !activeIds.has(String(m.id)))) {
        for (const m of owners) await this.setMeta(String(m.id), { registerCode: null });
        return wanted;
      }
    }
    const used = new Set(metas.map((m) => String(m.registerCode ?? "")).filter(Boolean));
    if (role === "master" && !used.has("K1")) return "K1";
    for (let n = 2; n < 1000; n += 1) {
      const code = `K${n}`;
      if (!used.has(code)) return code;
    }
    return `K${randomBytes(2).toString("hex").toUpperCase()}`;
  }

  async getMeta(deviceId: string): Promise<EntityRow | null> {
    return this.db.get(DEVICE_META, deviceId);
  }

  /** #116: hanya perangkat yang diberi tanda "replika" boleh mengunduh snapshot DB penuh. */
  async isReplica(deviceId: string): Promise<boolean> {
    const meta = await this.getMeta(deviceId);
    return meta?.replica === true;
  }

  async setReplica(deviceId: string, enabled: boolean): Promise<boolean> {
    const active = (await this.db.listDevices()).some((d) => d.id === deviceId && !d.revoked_at);
    if (!active) return false;
    await this.setMeta(deviceId, { replica: enabled });
    return true;
  }

  async setMeta(deviceId: string, patch: EntityRow): Promise<EntityRow> {
    const existing = (await this.db.get(DEVICE_META, deviceId)) ?? {};
    const now = new Date().toISOString();
    const next: EntityRow = {
      createdAt: now,
      version: 0,
      deletedAt: null,
      originDeviceId: "server",
      ...existing,
      ...patch,
      id: deviceId,
      updatedAt: now,
    };
    next.version = Number(existing.version ?? 0) + 1;
    await this.db.put(DEVICE_META, next);
    return next;
  }

  /**
   * Pairing:
   * - Kode master statis (PAIRING_CODE, hanya terbaca di PC master) → peran master,
   *   dan hanya diterima dari loopback (sidecar di PC yang sama).
   * - Slave memakai kode sekali pakai dari `POST /devices/pairing-codes`.
   * Master menetapkan kode register perangkat (B26).
   */
  async pair(
    code: string,
    name: string,
    remoteAddress: string,
    loopback: boolean,
    registerHint?: string,
  ): Promise<{ deviceId: string; token: string; role: DeviceRole; registerCode: string }> {
    this.assertPairNotThrottled(remoteAddress);
    const expected = this.masterCode();
    const supplied = code.trim();
    if (this.tokenRequired && !expected) {
      throw new UnauthorizedException(
        "PAIRING_CODE belum dikonfigurasi di master — set KIT_PAIRING_CODE / pairing-code.txt",
      );
    }
    let role: DeviceRole;
    let oneTimeCode: string | null = null;
    if (expected && supplied && safeEqual(supplied, expected)) {
      if (!loopback) {
        this.recordPairFailure(remoteAddress);
        throw new UnauthorizedException(
          "Kode master hanya untuk PC master. Minta kode pairing sekali pakai di master (Pengaturan → Peran LAN).",
        );
      }
      role = "master";
    } else if (supplied && this.hasPairingCode(supplied)) {
      role = "slave";
      oneTimeCode = supplied;
    } else if (!this.tokenRequired && !expected) {
      // Mode dev longgar (tanpa token): pairing terbuka.
      role = loopback ? "master" : "slave";
    } else {
      this.recordPairFailure(remoteAddress);
      throw new UnauthorizedException("Kode pairing salah atau sudah kedaluwarsa");
    }
    const active = await this.activeDevicesWithMeta();
    // Kuota hanya untuk slave EXE; token master dan perangkat browser tidak ikut dihitung.
    const activeSlaves = active.filter((d) => d.role === "slave" && d.meta?.clientKind !== "browser");
    if (role === "slave" && activeSlaves.length >= this.maxDevices()) {
      throw new HttpException(
        `Batas perangkat tercapai (maks ${this.maxDevices()}). Cabut perangkat lama di master.`,
        HttpStatus.FORBIDDEN,
      );
    }
    // #253 A11: the one-time code is consumed only once the device will actually be paired, so a
    // quota 403 leaves it usable after the operator revokes an old device. Re-check on consume:
    // a concurrent pairing may have used the same code while the device list was loading.
    if (oneTimeCode !== null && !this.consumePairingCode(oneTimeCode)) {
      this.recordPairFailure(remoteAddress);
      throw new UnauthorizedException("Kode pairing salah atau sudah kedaluwarsa");
    }
    const deviceId = randomUUID();
    const token = randomBytes(32).toString("hex");
    const deviceName = (name || "Perangkat").slice(0, 60);
    // Pairing master idempoten: token baru MENGGANTIKAN token master lama dengan
    // nama perangkat yang sama (mis. webview "Master") dan mewarisi register-nya (K1).
    const previousMasters =
      role === "master" ? active.filter((d) => d.role === "master" && nameKey(d.name) === nameKey(deviceName)) : [];
    const inheritedRegister = previousMasters
      .map((d) => d.meta?.registerCode)
      .find((c): c is string => typeof c === "string" && c.length > 0);
    for (const old of previousMasters) {
      await this.db.revokeDevice(old.id);
      await this.setMeta(old.id, { registerCode: null, replacedBy: deviceId });
    }
    await this.db.addDevice(deviceId, deviceName, hashToken(token));
    const registerCode = inheritedRegister ?? (await this.allocateRegisterCode(role, registerHint));
    await this.setMeta(deviceId, { role, registerCode, name: deviceName });
    if (role === "master") await this.dedupeMasterTokens();
    const state = this.throttleFor(remoteAddress);
    state.level = 0;
    state.fails = [];
    return { deviceId, token, role, registerCode };
  }

  async authenticate(
    token: string | undefined,
  ): Promise<{
    id: string;
    name: string;
    role: DeviceRole;
    registerCode: string | null;
    clientKind: string | null;
  } | null> {
    if (!this.tokenRequired) {
      return {
        id: "anonymous",
        name: "anonymous",
        role: "master",
        registerCode: null,
        clientKind: null,
      };
    }
    if (!token) return null;
    const device = await this.db.findDeviceByTokenHash(hashToken(token));
    if (!device) return null;
    this.touchDevice(device.id);
    const meta = await this.getMeta(device.id);
    return {
      id: device.id,
      name: device.name,
      // Perangkat lama tanpa metadata diperlakukan sebagai slave (fail-closed).
      role: meta?.role === "master" ? "master" : "slave",
      registerCode: typeof meta?.registerCode === "string" ? meta.registerCode : null,
      clientKind: typeof meta?.clientKind === "string" ? String(meta.clientKind) : null,
    };
  }

  /** Note an authenticated request from a browser device (feeds "terakhir aktif" in the device list). */
  noteSeen(deviceId: string): void {
    this.touchDevice(deviceId);
  }

  private toAuthedBrowserDevice(device: { id: string; name: string; meta: EntityRow | null }): AuthedDevice {
    return {
      id: device.id,
      name: device.name,
      role: "slave",
      registerCode: typeof device.meta?.registerCode === "string" ? device.meta.registerCode : null,
      clientKind: "browser",
    };
  }

  /**
   * Active (not revoked) browser device by id, or null. Used by the guard to accept a login
   * session under the browser marker: a session that belongs to an EXE device is never accepted.
   */
  async activeBrowserDevice(deviceId: string): Promise<AuthedDevice | null> {
    const id = String(deviceId ?? "").trim();
    if (!id) return null;
    const meta = await this.getMeta(id);
    if (meta?.clientKind !== "browser") return null;
    const device = (await this.db.listDevices()).find((d) => d.id === id);
    if (!device || device.revoked_at) return null;
    return this.toAuthedBrowserDevice({ id: device.id, name: device.name, meta });
  }

  private browserLock: Promise<unknown> = Promise.resolve();

  private async allocateBrowserRegisterCode(): Promise<string> {
    const used = new Set((await this.db.all(DEVICE_META)).map((m) => String(m.registerCode ?? "")).filter(Boolean));
    for (let n = 1; n < 1000; n += 1) {
      const code = `B${n}`;
      if (!used.has(code)) return code;
    }
    return `B${randomBytes(2).toString("hex").toUpperCase()}`;
  }

  /**
   * Browser device for a login (ADR-014): one device per `browserId`, created on first login.
   * An old browser device (paired with a claim code) is adopted when `browserId` equals its device
   * id, so its register and open shift survive. Browser devices do not count toward the EXE quota.
   * Serialized so two simultaneous first logins never share a register code.
   */
  async ensureBrowserDevice(browserId: unknown, label?: unknown): Promise<AuthedDevice> {
    const id = String(browserId ?? "").trim();
    if (!BROWSER_ID_PATTERN.test(id)) throw new BadRequestException("ID browser tidak valid — muat ulang halaman lalu coba lagi");
    const run = this.browserLock.then(() => this.ensureBrowserDeviceLocked(id, label));
    this.browserLock = run.catch(() => undefined);
    return run;
  }

  private async ensureBrowserDeviceLocked(browserId: string, label?: unknown): Promise<AuthedDevice> {
    const key = hashToken(`browser:${browserId}`);
    const active = await this.activeDevicesWithMeta();
    let found = active.find((d) => d.meta?.clientKind === "browser" && d.meta?.browserKey === key);
    if (!found) {
      const legacy = active.find((d) => d.id === browserId && d.meta?.clientKind === "browser" && !d.meta?.browserKey);
      if (legacy) {
        legacy.meta = await this.setMeta(legacy.id, { browserKey: key });
        found = legacy;
      }
    }
    if (found) {
      this.touchDevice(found.id);
      return this.toAuthedBrowserDevice(found);
    }
    const deviceId = randomUUID();
    const registerCode = await this.allocateBrowserRegisterCode();
    const cleanLabel = String(label ?? "").trim().replace(/\s+/g, " ").slice(0, 60);
    const name = cleanLabel || `Browser ${registerCode}`;
    // Nobody can present this token: browser requests authenticate with the marker + session instead.
    await this.db.addDevice(deviceId, name, hashToken(randomBytes(32).toString("hex")));
    const meta = await this.setMeta(deviceId, { role: "slave", clientKind: "browser", registerCode, name, browserKey: key });
    this.touchDevice(deviceId);
    return this.toAuthedBrowserDevice({ id: deviceId, name, meta });
  }

  async list() {
    const devices = await this.db.listDevices();
    const metas = await this.db.all(DEVICE_META);
    const byId = new Map(metas.map((m) => [String(m.id), m]));
    const seen = new Map((await this.db.all(DEVICE_SEEN).catch(() => [])).map((r) => [String(r.id), String(r.lastSeenAt ?? "")]));
    const lastSeenAt = (id: string): string | null => {
      const memory = this.lastSeen.get(id);
      if (memory) return new Date(memory).toISOString();
      return seen.get(id) || null;
    };
    return devices.map((d) => ({
      ...d,
      lastSeenAt: lastSeenAt(d.id),
      role: byId.get(d.id)?.role === "master" ? "master" : "slave",
      registerCode: (byId.get(d.id)?.registerCode as string | undefined) ?? null,
      clientKind: (byId.get(d.id)?.clientKind as string | undefined) ?? null,
      replica: byId.get(d.id)?.replica === true,
    }));
  }

  /** Append-only audit trail (same row shape as the other server audit writers). */
  async auditDeviceAction(
    user: AuthedUser | null,
    deviceId: string,
    action: string,
    details: string,
    metadata: Record<string, unknown> = {},
    entity = "Perangkat LAN",
  ): Promise<void> {
    const account = user ? await this.db.get("auth_accounts", user.accountId) : null;
    const actorName = String(account?.name ?? account?.username ?? "PC master");
    logEvent("info", `audit.${action}`, { actor: actorName, details });
    if (!storeHealthy(this.db)) return;
    const now = new Date().toISOString();
    const row: EntityRow = {
      id: `audit-devices-${randomUUID()}`,
      createdAt: now,
      updatedAt: now,
      version: 1,
      deletedAt: null,
      originDeviceId: deviceId,
      at: now,
      actor: { name: actorName, email: String(account?.email ?? ""), role: String(user?.role ?? "master") },
      action,
      module: "Settings",
      entity,
      details,
      metadata,
    };
    try {
      await putAndLog(this.db, "audit_logs", row, {
        changeId: `devices-${randomUUID()}`,
        collection: "audit_logs",
        entityId: String(row.id),
        operation: "insert",
        payload: row,
        version: 1,
        originDeviceId: deviceId,
        changedAt: now,
      });
    } catch (error) {
      logEvent("error", "audit.write_failed", { detail: error instanceof Error ? error.message : String(error) });
    }
  }

  /**
   * Cabut perangkat (hanya dari PC master, oleh owner/manager — dicek di controller).
   * Token master milik pemanggil tidak bisa dicabut (B12); token master lain
   * (sisa pairing lama) boleh dicabut.
   */
  async revoke(
    id: string,
    requesterId: string,
    user: AuthedUser | null = null,
  ): Promise<boolean> {
    if (id === requesterId) {
      throw new ForbiddenException("Perangkat tidak bisa mencabut dirinya sendiri");
    }
    const target = (await this.db.listDevices()).find((d) => d.id === id);
    if (!target) return false;
    if (target.revoked_at) return true; // idempoten
    const meta = await this.getMeta(id);
    const ok = await this.db.revokeDevice(id);
    if (ok) {
      const registerCode = typeof meta?.registerCode === "string" ? meta.registerCode : null;
      const role = meta?.role === "master" ? "master" : "slave";
      const seen = this.lastSeen.get(id);
      await this.auditDeviceAction(
        user,
        requesterId,
        "device-revoke",
        `Cabut perangkat "${target.name}" (${role}${registerCode ? `, register ${registerCode}` : ""}) — harus dipasangkan ulang`,
        { deviceId: id, name: target.name, role, registerCode, pairedAt: target.created_at, lastSeenAt: seen ? new Date(seen).toISOString() : null },
        "Perangkat LAN",
      );
      await this.setMeta(id, { registerCode: null });
      try {
        await this.sessions.revokeAllForDevice(id);
      } catch (error) {
        this.logger.warn(
          `Gagal mencabut sesi user untuk perangkat ${id}: ${error instanceof Error ? error.message : String(error)}`,
        );
      }
    }
    return ok;
  }
}
