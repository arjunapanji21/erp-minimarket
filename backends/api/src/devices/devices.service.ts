import { Inject, Injectable, UnauthorizedException } from "@nestjs/common";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { DATA_STORE, type DataStore } from "../database";

export function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

@Injectable()
export class DevicesService {
  constructor(@Inject(DATA_STORE) private readonly db: DataStore) {}

  /** Token wajib hanya bila REQUIRE_DEVICE_TOKEN=true (mode LAN master). */
  get tokenRequired(): boolean {
    return process.env.REQUIRE_DEVICE_TOKEN === "true";
  }

  async pair(code: string, name: string): Promise<{ deviceId: string; token: string }> {
    const expected = process.env.PAIRING_CODE;
    if (expected && code !== expected) {
      throw new UnauthorizedException("Kode pairing salah");
    }
    const deviceId = randomUUID();
    const token = randomBytes(32).toString("hex");
    await this.db.addDevice(deviceId, name || "Perangkat", hashToken(token));
    return { deviceId, token };
  }

  async authenticate(token: string | undefined): Promise<{ id: string; name: string } | null> {
    if (!this.tokenRequired) return { id: "anonymous", name: "anonymous" };
    if (!token) return null;
    return this.db.findDeviceByTokenHash(hashToken(token));
  }

  async list() {
    return this.db.listDevices();
  }

  async revoke(id: string): Promise<boolean> {
    return this.db.revokeDevice(id);
  }
}
