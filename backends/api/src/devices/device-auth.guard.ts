import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  UnauthorizedException,
} from "@nestjs/common";
import { DevicesService, type DeviceRole } from "./devices.service";

export type AuthedDevice = {
  id: string;
  name: string;
  role: DeviceRole;
  registerCode: string | null;
};

export type AuthedRequest = {
  headers: Record<string, string | string[] | undefined>;
  socket?: { remoteAddress?: string };
  ip?: string;
  device?: AuthedDevice;
};

/** Menolak request tanpa token perangkat valid saat token diwajibkan. */
@Injectable()
export class DeviceAuthGuard implements CanActivate {
  constructor(private readonly devices: DevicesService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<AuthedRequest>();
    const header = request.headers["x-device-token"];
    const token = Array.isArray(header) ? header[0] : header;
    const device = await this.devices.authenticate(token);
    if (!device) throw new UnauthorizedException("Token perangkat tidak valid");
    request.device = device;
    return true;
  }
}

/** Perangkat pemanggil (setelah DeviceAuthGuard). Fallback aman = slave. */
export function requestDevice(request: AuthedRequest): AuthedDevice {
  return (
    request.device ?? { id: "anonymous", name: "anonymous", role: "slave", registerCode: null }
  );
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

export function remoteAddressOf(request: AuthedRequest): string {
  return String(request.socket?.remoteAddress ?? request.ip ?? "");
}

export function isLoopbackAddress(address: string): boolean {
  const a = address.trim().toLowerCase();
  return a === "127.0.0.1" || a === "::1" || a === "::ffff:127.0.0.1" || a.startsWith("127.");
}
