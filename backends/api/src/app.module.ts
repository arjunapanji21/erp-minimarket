import { networkInterfaces } from "node:os";
import { Controller, Get, Inject, Module, Req } from "@nestjs/common";
import { APP_GUARD } from "@nestjs/core";
import { createDataStore, DATA_STORE, type DataStore } from "./database";
import {
  DeviceAuthGuard,
  isLocalMasterRequest,
  type AuthedRequest,
} from "./devices/device-auth.guard";
import { DevicesController } from "./devices/devices.controller";
import { DevicesService } from "./devices/devices.service";
import { EntitiesController } from "./entities/entities.controller";
import { SettingsBundleController } from "./entities/settings-bundle.controller";
import { EntitiesService } from "./entities/entities.service";
import { SyncController } from "./sync/sync.controller";
import { ReplicaLogController } from "./sync/replica-log.controller";
import { ReplicaPushService } from "./sync/replica-push";
import { SyncService } from "./sync/sync.service";
import { PublicController } from "./public/public.controller";
import { PosController } from "./pos/pos.controller";
import { PosService } from "./pos/pos.service";
import { AuthController } from "./auth/auth.controller";
import { AdminController } from "./admin/admin.controller";
import { UserSessionsService } from "./auth/user-sessions.service";
import { StockLocationsSeeder } from "./inventory/stock-locations";
import { StockCountController } from "./inventory/stock-count.controller";
import { SystemController as SystemToolsController, SystemEmergencyController, ReplicaController } from "./system/system.controller";
import { ReplicaService } from "./system/replica.service";
import { SystemService } from "./system/system.service";
import { OffsiteBackupService } from "./system/offsite-backup.service";
import { LegacyMigrationController } from "./migration/migration.controller";
import { LegacyMigrationService } from "./migration/migration.service";
import { LicenseEnforcementService } from "./licensing/license-enforcement.service";
import { LicenseMutationGuard } from "./licensing/license-mutation.guard";
import { appVersion } from "./system/version";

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
  constructor(@Inject(DATA_STORE) private readonly db: DataStore) {}

  @Get("health")
  health(@Req() request: AuthedRequest) {
    // R10: `time` dipakai klien mengukur selisih jam; `db` = mode darurat bila database rusak.
    // #16: jangan sebar lanAddresses / version ke pemanggil non-loopback (pemetaan LAN toko).
    const db = this.db.health?.();
    const loopback = isLocalMasterRequest(request);
    return {
      status: db && !db.ok ? "degraded" : "ok",
      service: "@starter/api",
      time: new Date().toISOString(),
      lanAddresses: loopback ? lanIPv4Addresses() : [],
      db: db ? db.state : "ok",
      version: loopback ? appVersion() : undefined,
    };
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
      /** POST /collections/:name/batch tersedia (perf sync delta). */
      collectionBatch: true,
    };
  }
}

@Module({
  controllers: [SystemController, EntitiesController, SettingsBundleController, DevicesController, SyncController, PublicController, PosController, StockCountController, AuthController, AdminController, SystemToolsController, SystemEmergencyController, ReplicaController, ReplicaLogController, LegacyMigrationController],
  providers: [
    { provide: DATA_STORE, useFactory: createDataStore },
    EntitiesService,
    DevicesService,
    DeviceAuthGuard,
    SyncService,
    PosService,
    UserSessionsService,
    StockLocationsSeeder,
    SystemService,
    OffsiteBackupService,
    ReplicaPushService,
    ReplicaService,
    LegacyMigrationService,
    LicenseEnforcementService,
    { provide: APP_GUARD, useClass: LicenseMutationGuard },
  ],
})
export class AppModule {}
