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

@Controller()
class SystemController {
  @Get("health")
  health() {
    return { status: "ok", service: "@starter/api", time: new Date().toISOString() };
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
