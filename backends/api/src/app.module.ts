import { networkInterfaces } from "node:os";
import { Controller, Get, Module } from "@nestjs/common";
import { createDataStore, DATA_STORE } from "./database";
import { DeviceAuthGuard } from "./devices/device-auth.guard";
import { DevicesController } from "./devices/devices.controller";
import { DevicesService } from "./devices/devices.service";
import { EntitiesController } from "./entities/entities.controller";
import { EntitiesService } from "./entities/entities.service";
import { SyncController } from "./sync/sync.controller";
import { SyncService } from "./sync/sync.service";
import { PublicController } from "./public/public.controller";
import { PosController } from "./pos/pos.controller";
import { PosService } from "./pos/pos.service";
import { AuthController } from "./auth/auth.controller";
import { AdminController } from "./admin/admin.controller";
import { UserSessionsService } from "./auth/user-sessions.service";
import { StockLocationsSeeder } from "./inventory/stock-locations";

/** IPv4 LAN (non-loopback) PC ini — ditampilkan di master agar kasir tahu IP yang diisi di slave. */
export function lanIPv4Addresses(): string[] {
  const out: string[] = [];
  for (const list of Object.values(networkInterfaces())) {
    for (const a of list ?? []) {
      if (a.family === "IPv4" && !a.internal && !a.address.startsWith("169.254.")) out.push(a.address);
    }
  }
  return [...new Set(out)];
}

@Controller()
class SystemController {
  @Get("health")
  health() {
    return { status: "ok", service: "@starter/api", time: new Date().toISOString(), lanAddresses: lanIPv4Addresses() };
  }

  /** Kapabilitas backend (kontrak: modul memeriksa kapabilitas, bukan jenis backend). */
  @Get("capabilities")
  capabilities() {
    return {
      transactions: false,
      realtime: false,
      fullTextSearch: false,
      fileStorage: false,
      maxSyncBatchSize: 100,
    };
  }
}

@Module({
  controllers: [SystemController, EntitiesController, DevicesController, SyncController, PublicController, PosController, AuthController, AdminController],
  providers: [
    { provide: DATA_STORE, useFactory: createDataStore },
    EntitiesService,
    DevicesService,
    DeviceAuthGuard,
    SyncService,
    PosService,
    UserSessionsService,
    StockLocationsSeeder,
  ],
})
export class AppModule {}
