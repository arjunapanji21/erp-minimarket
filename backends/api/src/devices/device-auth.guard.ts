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
import { isLoopbackIp, requestOrigin } from "../net/request-origin";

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
    if (!device) throw new UnauthorizedException("Token perangkat tidak valid");
    request.device = device;
    // Sesi pengguna opsional: tanpa/invalid → level kasir (juga di PC master untuk
    // aksi administratif — lihat assertManagerUser / MASTER_WRITE_ONLY).
    const sessionHeader = request.headers["x-user-session"];
    const session = Array.isArray(sessionHeader) ? sessionHeader[0] : sessionHeader;
    request.user = session ? await this.sessions.resolve(session, device.id) : null;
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
