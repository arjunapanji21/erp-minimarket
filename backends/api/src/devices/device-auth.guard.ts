import {
  CanActivate,
  ExecutionContext,
  Injectable,
  UnauthorizedException,
} from "@nestjs/common";
import { DevicesService } from "./devices.service";

export type AuthedRequest = {
  headers: Record<string, string | string[] | undefined>;
  device?: { id: string; name: string };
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
