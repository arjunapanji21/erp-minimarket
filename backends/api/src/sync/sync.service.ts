import { Inject, Injectable } from "@nestjs/common";
import {
  assertCollectionDeletable,
  assertCollectionWritable,
  assertMasterSensitiveWrite,
  isAppendOnlyForSlave,
  isSoftDeletePayload,
  collectionHasSecrets,
  hiddenCollectionsFor,
  isReservedCollection,
  mayReadCollection,
  stripSecretFields,
} from "../access/collection-policy";
import type { AuthedDevice } from "../devices/device-auth.guard";
import type { AuthedUser } from "../auth/user-sessions.service";
import { DATA_STORE, inTransaction, putAndLog, type DataStore } from "../database";
import { withPriceHistory } from "../pos/pos-rules";
import { PosService } from "../pos/pos.service";
import { STOCK_MOVEMENTS } from "../inventory/stock-ledger";
import { GOODS_RECEIPTS, validateGrDiscountRow } from "../inventory/gr-discount";
import { clientEpochIsStale, masterIsBehind } from "../system/db-epoch";
import {
  LICENSE_STATUS,
  LICENSE_WRITE_ALLOWLIST,
  LicenseEnforcementService,
} from "../licensing/license-enforcement.service";
import { licenseStatusWriteRejection } from "../licensing/license-status-guard";
import { withRecordedBy } from "../access/write-attribution";
import { latestSyncRequest, recordSyncRequest, type SyncRequest } from "./sync-request";

type SyncChange = {
  changeId: string;
  entity: string;
  entityId: string;
  operation: "insert" | "update" | "delete";
  payload: Record<string, unknown>;
  version: number;
  originDeviceId: string;
  changedAt: string;
};

/** Batas lompatan versi per perubahan (offline wajar: ratusan edit); lebih dari ini = hydrate ulang. */
const MAX_VERSION_JUMP = 10_000;
const MAX_CLOCK_AHEAD_MS = 10 * 60_000;

@Injectable()
export class SyncService {
  constructor(
    @Inject(DATA_STORE) private readonly db: DataStore,
    private readonly pos: PosService,
    private readonly license: LicenseEnforcementService,
  ) {}

  async push(
    device: AuthedDevice,
    changes: SyncChange[],
    user: AuthedUser | null = null,
    clientEpoch?: string | string[] | null,
  ) {
    const deviceId = device.id;
    const accepted: string[] = [];
    const rejected: { changeId: string; reason: string }[] = [];
    const masterEpoch = this.db.dbEpoch ? await this.db.dbEpoch() : 0;
    const grace = this.db.epochGrace ? await this.db.epochGrace() : null;
    const behind = masterIsBehind(masterEpoch, clientEpoch);
    if (behind || clientEpochIsStale(masterEpoch, clientEpoch, grace)) {
      return {
        acceptedChangeIds: accepted,
        rejected: changes.map((change) => ({ changeId: change.changeId, reason: behind ? "master-behind" : "stale-epoch" })),
        cursor: String(await this.db.latestCursor()),
        epoch: masterEpoch,
      };
    }

    // #128: seluruh batch dalam satu transaksi (satu fsync); kegagalan per-change tetap ditangkap → rejected.
    // #253 A1: take the POS stock queue BEFORE opening the transaction (same order as submitSale),
    // otherwise applyStockMovement waits for the queue while a queued sale waits for this transaction.
    // Batches without stock effects skip the queue so they do not wait behind sales.
    const touchesStock = changes.some((c) => c.entity === STOCK_MOVEMENTS || c.entity === "inventory");
    const runBatch = (fn: () => Promise<void>) => (touchesStock ? this.pos.withStockLock(fn) : fn());
    await runBatch(() => inTransaction(this.db, async () => {
      for (const change of changes) {
        // Idempoten: perubahan yang sama tidak diterapkan dua kali.
        if (await this.db.changeExists(change.changeId)) {
          // #23: change sudah di-ACK bisa mendahului efek stok. Lanjutkan apply
          // (applyStockMovement idempoten lewat _stock_ledger / status pending).
          if (change.entity === STOCK_MOVEMENTS && change.operation !== "delete") {
            const row = await this.db.get(STOCK_MOVEMENTS, change.entityId);
            if (row) await this.pos.applyStockMovement(row, deviceId);
          }
          accepted.push(change.changeId);
          continue;
        }
        const entityName = String(change.entity ?? "");
        if (isReservedCollection(entityName) || !/^[a-z0-9_]{1,64}$/.test(entityName)) {
          rejected.push({ changeId: change.changeId, reason: `Koleksi ${entityName} internal server` });
          continue;
        }
        // P1 #13: readonly → tolak kecuali license_status (aktivasi).
        if (!LICENSE_WRITE_ALLOWLIST.has(entityName)) {
          try {
            await this.license.assertMutationAllowed(entityName);
          } catch (error) {
            rejected.push({
              changeId: change.changeId,
              reason: error instanceof Error ? error.message : "license-readonly",
            });
            continue;
          }
        }
        const existing = (await this.db.get(change.entity, change.entityId)) as
          | (Record<string, unknown> & { version: number })
          | null;
        // Log append-only dari slave: kirim ulang/ubah baris lama = no-op (E14).
        if (
          existing &&
          change.operation !== "delete" &&
          isAppendOnlyForSlave(entityName) &&
          !isSoftDeletePayload(change.payload)
        ) {
          try {
            assertCollectionWritable(entityName, device, user, "insert");
            accepted.push(change.changeId);
          } catch (error) {
            rejected.push({ changeId: change.changeId, reason: error instanceof Error ? error.message : "forbidden" });
          }
          continue;
        }
        try {
          const op = change.operation === "delete" ? "delete" : existing ? "update" : "insert";
          assertCollectionWritable(entityName, device, user, op);
          await assertMasterSensitiveWrite(entityName, device, user, op, () =>
            this.db.count("auth_accounts"),
          );
          if (change.operation === "delete" || isSoftDeletePayload(change.payload)) {
            assertCollectionDeletable(entityName, device, user);
          }
        } catch (error) {
          rejected.push({
            changeId: change.changeId,
            reason: error instanceof Error ? error.message : "forbidden",
          });
          continue;
        }
        // #19: versi dari klien dibatasi — bukan angka bebas untuk "menang" atas baris orang lain.
        const incomingVersion = Number(change.version);
        if (!Number.isSafeInteger(incomingVersion) || incomingVersion < 0) {
          rejected.push({ changeId: change.changeId, reason: "version-invalid" });
          continue;
        }
        if (incomingVersion - Number(existing?.version ?? 0) > MAX_VERSION_JUMP) {
          rejected.push({ changeId: change.changeId, reason: "version-jump" });
          continue;
        }
        if (existing && Number(existing.version) >= Number(change.version)) {
          rejected.push({ changeId: change.changeId, reason: "stale-version" });
          continue;
        }
        // Merge (B20): payload parsial tidak menghapus field lain; inventory.quantity
        // hanya diubah lewat POS/penyesuaian stok di master.
        // Who / which PC recorded a new stock or purchasing row (master stamp, not the client's).
        const incoming: Record<string, unknown> = withRecordedBy(entityName, { ...(change.payload ?? {}) }, !existing, device, user);
        if (change.entity === "inventory" && existing) delete incoming.quantity;
        delete incoming.priceHistory;
        const now = new Date().toISOString();
        const payload: Record<string, unknown> =
          change.operation === "delete"
            ? { ...(existing ?? {}), id: change.entityId, deletedAt: change.changedAt || now }
            : {
                createdAt: now,
                deletedAt: null,
                ...(existing ?? {}),
                ...incoming,
                id: change.entityId,
              };
        payload.version = Number(change.version);
        // GR discounts must stay within the line / receipt value (old rows without discounts pass).
        if (change.entity === GOODS_RECEIPTS && change.operation !== "delete") {
          const discountError = validateGrDiscountRow(payload);
          if (discountError) {
            rejected.push({ changeId: change.changeId, reason: discountError });
            continue;
          }
        }
        // A: a license_status row that would break a working licence never lands (6 Dec 2026).
        if (change.entity === LICENSE_STATUS) {
          const refused = licenseStatusWriteRejection(
            existing,
            change.operation === "delete" ? null : payload,
            deviceId,
            "sync",
          );
          if (refused) {
            rejected.push({ changeId: change.changeId, reason: refused.message });
            continue;
          }
        }
        // #19: jam klien di masa depan jauh tidak dipercaya (menggeser urutan "terbaru").
        const clientAt = Date.parse(String(change.changedAt ?? ""));
        payload.updatedAt =
          Number.isFinite(clientAt) && clientAt <= Date.now() + MAX_CLOCK_AHEAD_MS ? change.changedAt : now;
        payload.originDeviceId = deviceId;
        const stored =
          change.entity === "inventory" && existing && change.operation !== "delete"
            ? withPriceHistory(existing, payload, now)
            : payload;
        await putAndLog(this.db, change.entity, stored, {
          changeId: change.changeId,
          collection: change.entity,
          entityId: change.entityId,
          operation: change.operation,
          payload,
          version: Number(change.version),
          originDeviceId: deviceId,
          changedAt: change.changedAt || new Date().toISOString(),
        });
        // E06: mutasi stok baru (GR/penyesuaian/opname) → delta qty Item Master.
        if (change.entity === STOCK_MOVEMENTS && !existing && change.operation !== "delete") {
          await this.pos.applyStockMovement(stored, deviceId);
        }
        // R9-04: item baru dengan qty awal → mutasi informatif "saldo awal".
        if (change.entity === "inventory" && !existing && change.operation !== "delete") {
          await this.pos.recordOpeningBalance(stored, deviceId);
        }
        accepted.push(change.changeId);
      }
    }));

    const nextCursor = await this.db.latestCursor();
    return { acceptedChangeIds: accepted, rejected, cursor: String(nextCursor), epoch: masterEpoch };
  }

  async pull(
    device: AuthedDevice,
    sinceCursor?: string,
    limit?: string,
    entities?: string,
    user: AuthedUser | null = null,
  ) {
    const deviceId = device.id;
    const cursor = Number(sinceCursor ?? 0) || 0;
    // Filter koleksi opsional (refresh harga/stok berkala di slave).
    const collections = (entities ?? "")
      .split(",")
      .map((name) => name.trim())
      .filter((name) => /^[a-z0-9_]{1,64}$/.test(name))
      .slice(0, 50);
    // #172: log dipangkas melewati cursor perangkat → perubahan di celah itu hilang; klien harus hydrate penuh.
    const oldest = this.db.oldestSyncSeq ? await this.db.oldestSyncSeq() : 0;
    const gap = cursor > 0 && oldest > 0 && cursor < oldest - 1;
    const { rows, nextCursor, hasMore } = await this.db.changesSince(
      cursor,
      deviceId,
      Number(limit) || 1000,
      collections.length ? collections : undefined,
      hiddenCollectionsFor(device, user),
    );
    return {
      changes: rows
        // E14: data sensitif (akun, audit) tidak ikut tersebar ke PC kasir tanpa sesi manager.
        .filter((row) => !isReservedCollection(row.collection) && mayReadCollection(row.collection, device, user))
        .map((row) => ({
        changeId: row.change_id,
        entity: row.collection,
        entityId: row.entity_id,
        operation: row.operation,
        payload: collectionHasSecrets(row.collection)
          ? stripSecretFields(JSON.parse(row.payload) as Record<string, unknown>)
          : JSON.parse(row.payload),
        version: row.version,
        originDeviceId: row.origin_device_id,
        changedAt: row.changed_at,
      })),
      nextCursor: String(nextCursor),
      hasMore,
      ...(gap ? { gap: true } : {}),
      epoch: this.db.dbEpoch ? await this.db.dbEpoch() : 0,
    };
  }

  /** Cursor terbaru — perangkat baru mulai dari sini setelah hydrate penuh. */
  async cursor() {
    return {
      cursor: String(await this.db.latestCursor()),
      epoch: this.db.dbEpoch ? await this.db.dbEpoch() : 0,
      // Latest "Sinkronkan sekarang" from the master: cashier PCs sync when they see a new id.
      syncRequest: await latestSyncRequest(this.db),
    };
  }

  /** Master "Sinkronkan sekarang": ask every cashier PC to flush its outbox and pull. */
  async requestSlaveSync(device: AuthedDevice, user: AuthedUser | null): Promise<SyncRequest> {
    return recordSyncRequest(this.db, { deviceId: device.id, accountId: user?.accountId ?? null });
  }
}
