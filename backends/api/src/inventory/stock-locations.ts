import { Inject, Injectable, Logger, type OnModuleInit } from "@nestjs/common";
import { DATA_STORE, type DataStore } from "../database";
import { EntitiesService } from "../entities/entities.service";

/** Koleksi lokasi stok (Toko/Gudang) untuk opname & transfer (E15). */
export const STOCK_LOCATIONS = "stock_locations";
/** Penanda migrasi (koleksi berawalan "_" tidak terbuka lewat REST). */
const MIGRATIONS = "_migrations";
const MARKER_ID = "stock-locations-default-v1";

export const DEFAULT_STOCK_LOCATIONS = [
  { id: "loc-toko", name: "Toko", description: "Area penjualan / rak toko", isDefault: true },
  { id: "loc-gudang", name: "Gudang", description: "Gudang penyimpanan", isDefault: true },
] as const;

/**
 * Migrasi idempoten saat start (instalasi baru maupun lama): bila belum pernah
 * dijalankan dan belum ada lokasi aktif, buat lokasi default. Penanda mencegah
 * lokasi yang sengaja dihapus pengguna dibuat ulang.
 */
@Injectable()
export class StockLocationsSeeder implements OnModuleInit {
  private readonly logger = new Logger("StockLocations");

  constructor(
    @Inject(DATA_STORE) private readonly db: DataStore,
    private readonly entities: EntitiesService,
  ) {}

  async onModuleInit(): Promise<void> {
    try {
      const created = await this.ensureDefaults();
      if (created > 0) this.logger.log(`Lokasi stok default dibuat: ${created}`);
    } catch (error) {
      this.logger.warn(`Gagal membuat lokasi stok default: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  async ensureDefaults(): Promise<number> {
    if (await this.db.get(MIGRATIONS, MARKER_ID)) return 0;
    const live = (await this.db.all(STOCK_LOCATIONS)).filter((row) => !row.deletedAt);
    let created = 0;
    if (live.length === 0) {
      for (const loc of DEFAULT_STOCK_LOCATIONS) {
        if (await this.db.get(STOCK_LOCATIONS, loc.id)) continue;
        await this.entities.create(STOCK_LOCATIONS, { ...loc }, "server");
        created += 1;
      }
    }
    const now = new Date().toISOString();
    await this.db.put(MIGRATIONS, {
      id: MARKER_ID,
      createdAt: now,
      updatedAt: now,
      version: 1,
      deletedAt: null,
      originDeviceId: "server",
      created,
    });
    return created;
  }
}
