import { Body, Controller, Inject, Param, Post, Req, UseGuards } from "@nestjs/common";
import { assertCollectionWritable } from "../access/collection-policy";
import { DATA_STORE, type DataStore } from "../database";
import { DeviceAuthGuard, requestDevice, requestUser, type AuthedRequest } from "../devices/device-auth.guard";
import { applyStockCountEvents, STOCK_TAKING } from "./stock-count";

/**
 * POST /stock-taking/:sessionId/counts — hitungan stok opname sebagai event idempoten
 * (lihat stock-count.ts). Hak akses sama dengan menulis koleksi `stock_taking`.
 */
@Controller("stock-taking")
@UseGuards(DeviceAuthGuard)
export class StockCountController {
  constructor(@Inject(DATA_STORE) private readonly db: DataStore) {}

  @Post(":sessionId/counts")
  async counts(@Req() request: AuthedRequest, @Param("sessionId") sessionId: string, @Body() body: { events?: unknown }) {
    const device = requestDevice(request);
    assertCollectionWritable(STOCK_TAKING, device, requestUser(request), "update");
    return applyStockCountEvents(this.db, sessionId, body?.events, device.id);
  }
}
