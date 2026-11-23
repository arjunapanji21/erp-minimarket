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

/** #78: rute ber-token perangkat yang boleh dipakai remote sebelum login manager. */
const REMOTE_PRE_LOGIN_PATHS = new Set(["/auth/verify", "/auth/logout", "/devices/me"]);
/** The only 401 that means "device unpaired/revoked" to clients (#253 A5). */
export const DEVICE_TOKEN_INVALID_CODE = "DEVICE_TOKEN_INVALID";
export const REMOTE_MANAGER_REQUIRED = "Akses online memerlukan login owner/admin/manager";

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
    const sessionHeader = request.headers["x-user-session"];
    const session = Array.isArray(sessionHeader) ? sessionHeader[0] : sessionHeader;
    const origin = requestOrigin(request);
    request.user = session ? await this.sessions.resolve(session, device.id, { remote: origin.remote }) : null;
    if (origin.remote) {
      // Diputuskan user (#75/#78): lewat akses online hanya owner/admin/manager. Tanpa sesi
      // manager yang sah, token perangkat saja tidak memberi akses level kasir dari internet.
      const path = normalizePolicyPath(String(request.originalUrl ?? request.url ?? "/"));
      if (!(path && REMOTE_PRE_LOGIN_PATHS.has(path)) && !isManagerUser(request.user)) {
        throw new ForbiddenException(REMOTE_MANAGER_REQUIRED);
      }
    }
    return true;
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
