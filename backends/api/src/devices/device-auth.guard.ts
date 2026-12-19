import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  UnauthorizedException,
} from "@nestjs/common";
import { DevicesService, type DeviceRole } from "./devices.service";
import {
  isManagerUser,
  UserSessionsService,
  type AuthedUser,
} from "../auth/user-sessions.service";
import { isLoopbackIp, normalizePolicyPath, requestOrigin } from "../net/request-origin";
import {
  BROWSER_ANON_DEVICE,
  BROWSER_DEVICE_MARKER,
  LOGIN_REQUIRED_CODE,
  LOGIN_REQUIRED_MESSAGE,
} from "./browser-device";

/** Rute yang boleh dipakai sebelum login (halaman login + logout + identitas perangkat). */
const PRE_LOGIN_PATHS = new Set(["/auth/verify", "/auth/logout", "/devices/me"]);
/** The only 401 that means "device unpaired/revoked" to clients (#253 A5). */
export const DEVICE_TOKEN_INVALID_CODE = "DEVICE_TOKEN_INVALID";
export const REMOTE_LOGIN_REQUIRED = "Akses online memerlukan login";

export type AuthedDevice = {
  id: string;
  name: string;
  role: DeviceRole;
  registerCode: string | null;
  clientKind?: string | null;
};

export type AuthedRequest = {
  headers: Record<string, string | string[] | undefined>;
  socket?: { remoteAddress?: string; localPort?: number };
  ip?: string;
  url?: string;
  originalUrl?: string;
  method?: string;
  /** #77: ditandai middleware request-origin (listener tunnel). */
  kitRemote?: boolean;
  kitClientIp?: string;
  device?: AuthedDevice;
  /** Pengguna yang login di perangkat ini (header `x-user-session`, E14). */
  user?: AuthedUser | null;
};

/** Menolak request tanpa token perangkat valid saat token diwajibkan. */
@Injectable()
export class DeviceAuthGuard implements CanActivate {
  constructor(
    private readonly devices: DevicesService,
    private readonly sessions: UserSessionsService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<AuthedRequest>();
    const header = request.headers["x-device-token"];
    const token = Array.isArray(header) ? header[0] : header;
    const sessionHeader = request.headers["x-user-session"];
    const session = Array.isArray(sessionHeader) ? sessionHeader[0] : sessionHeader;
    const origin = requestOrigin(request);
    const path = normalizePolicyPath(String(request.originalUrl ?? request.url ?? "/"));
    const preLogin = path !== null && PRE_LOGIN_PATHS.has(path);

    // Klien browser (ADR-014): penanda tetap + sesi login. Dicek SEBELUM `authenticate`,
    // karena mode dev tanpa token mengembalikan master anonim untuk token apa pun.
    if (token?.trim() === BROWSER_DEVICE_MARKER) {
      await this.activateBrowser(request, session, origin.remote, preLogin);
      return true;
    }

    const device = await this.devices.authenticate(token);
    if (!device) {
      throw new UnauthorizedException({
        statusCode: 401,
        error: "Unauthorized",
        code: DEVICE_TOKEN_INVALID_CODE,
        message: "Token perangkat tidak valid",
      });
    }
    request.device = device;
    // Sesi pengguna opsional: tanpa/invalid → level kasir (juga di PC master untuk
    // aksi administratif — lihat assertManagerUser / MASTER_WRITE_ONLY).
    request.user = session ? await this.sessions.resolve(session, device.id) : null;
    // Lewat tunnel semua data wajib sesi login (peran apa pun); token perangkat saja tidak cukup.
    if (origin.remote && !preLogin && !request.user) {
      throw new ForbiddenException(REMOTE_LOGIN_REQUIRED);
    }
    return true;
  }

  private async activateBrowser(
    request: AuthedRequest,
    session: string | undefined,
    remote: boolean,
    preLogin: boolean,
  ): Promise<void> {
    const resolved = session ? await this.sessions.resolveWithDevice(session) : null;
    const device = resolved ? await this.devices.activeBrowserDevice(resolved.deviceId) : null;
    if (resolved && device) {
      request.device = device;
      request.user = resolved.user;
      this.devices.noteSeen(device.id);
      return;
    }
    // Tanpa sesi sah: hanya halaman login, dan (khusus LAN) pembacaan level kasir.
    const method = String(request.method ?? "GET").toUpperCase();
    if (preLogin || (!remote && (method === "GET" || method === "HEAD"))) {
      request.device = BROWSER_ANON_DEVICE;
      request.user = null;
      return;
    }
    throw new UnauthorizedException({
      statusCode: 401,
      error: "Unauthorized",
      code: LOGIN_REQUIRED_CODE,
      message: LOGIN_REQUIRED_MESSAGE,
    });
  }
}

/**
 * Fail-closed: operasi istimewa wajib sesi owner/admin/manager.
 * Token perangkat master saja tidak cukup (P1 #15).
 */
export function assertManagerUser(user: AuthedUser | null | undefined, what: string): void {
  if (!isManagerUser(user)) {
    throw new ForbiddenException(
      `${what} memerlukan login owner/admin/manager (sesi pengguna), bukan hanya token perangkat`,
    );
  }
}

/** Perangkat pemanggil (setelah DeviceAuthGuard). Fallback aman = slave. */
export function requestDevice(request: AuthedRequest): AuthedDevice {
  return (
    request.device ?? {
      id: "anonymous",
      name: "anonymous",
      role: "slave",
      registerCode: null,
      clientKind: null,
    }
  );
}

/** Pengguna sesi (null = tidak ada sesi manager/kasir yang valid). */
export function requestUser(request: AuthedRequest): AuthedUser | null {
  return request.user ?? null;
}

export function isMasterDevice(request: AuthedRequest): boolean {
  return requestDevice(request).role === "master";
}

/** Tolak bila pemanggil bukan perangkat master (B11/B12). */
export function assertMasterDevice(request: AuthedRequest, what: string): void {
  if (!isMasterDevice(request)) {
    throw new ForbiddenException(`${what} hanya boleh dilakukan dari PC master`);
  }
}

/**
 * IP klien untuk throttle/log (#77): listener LAN = alamat socket; listener tunnel =
 * IP asli dari X-Forwarded-For tepercaya. JANGAN dipakai untuk keputusan "PC master";
 * gunakan `isLocalMasterRequest` / `requestOrigin(...).loopback`.
 */
export function remoteAddressOf(request: AuthedRequest): string {
  return requestOrigin(request).clientIp;
}

/** Cek string alamat loopback murni (tanpa konteks listener). */
export function isLoopbackAddress(address: string): boolean {
  return isLoopbackIp(address);
}

export { isLocalMasterRequest, isRemoteRequest, requestOrigin } from "../net/request-origin";
