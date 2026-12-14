import { Body, Controller, Get, HttpCode, Post, Query, Req, UseGuards } from "@nestjs/common";
import { DeviceAuthGuard, assertMasterDevice, requestDevice, requestUser, type AuthedRequest } from "../devices/device-auth.guard";
import { SyncService } from "./sync.service";
import { describeRejection, pushRejectLog } from "../pos/push-reject-log";

/** Per-reason counts of a push batch's rejected changes (top 5, reasons truncated). */
function rejectedByReason(rejected: Array<{ reason: string }>): Record<string, number> {
  const counts = new Map<string, number>();
  for (const row of rejected) {
    const key = String(row.reason ?? "").slice(0, 80);
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return Object.fromEntries([...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 5));
}

@Controller("sync")
@UseGuards(DeviceAuthGuard)
export class SyncController {
  constructor(private readonly sync: SyncService) {}

  @Post("push")
  async push(
    @Req() request: AuthedRequest,
    @Body() body: { deviceId?: string; changes?: Parameters<SyncService["push"]>[1] },
  ) {
    const device = requestDevice(request);
    const changes = body?.changes ?? [];
    const base = { event: "sync.push_rejected" as const, deviceId: device.id, deviceName: device.name, registerCode: device.registerCode };
    try {
      const result = await this.sync.push(device, changes, requestUser(request), request.headers["x-db-epoch"]);
      if (result.rejected.length > 0) {
        const byReason = rejectedByReason(result.rejected);
        pushRejectLog.report({
          ...base,
          kind: "batch",
          itemId: result.rejected[0]?.changeId ?? null,
          status: 200,
          reason: Object.keys(byReason)[0] ?? "rejected",
          extra: { rejected: result.rejected.length, total: changes.length, byReason },
        });
      }
      return result;
    } catch (error) {
      const { status, reason } = describeRejection(error);
      pushRejectLog.report({ ...base, kind: "batch", status, reason, extra: { total: changes.length } });
      throw error;
    }
  }

  @Get("pull")
  pull(
    @Req() request: AuthedRequest,
    @Query("sinceCursor") sinceCursor?: string,
    @Query("limit") limit?: string,
    @Query("entities") entities?: string,
  ) {
    return this.sync.pull(requestDevice(request), sinceCursor, limit, entities, requestUser(request));
  }

  @Get("cursor")
  cursor() {
    return this.sync.cursor();
  }

  /** Master "Sinkronkan sekarang": cashier PCs see the request on their next /sync/cursor poll. */
  @Post("request")
  @HttpCode(200)
  request(@Req() request: AuthedRequest) {
    assertMasterDevice(request, "Meminta sinkron semua PC kasir");
    return this.sync.requestSlaveSync(requestDevice(request), requestUser(request));
  }
}
