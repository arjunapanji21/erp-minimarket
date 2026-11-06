import { Body, Controller, Get, Post, Query, Req, UseGuards } from "@nestjs/common";
import { DeviceAuthGuard, requestDevice, requestUser, type AuthedRequest } from "../devices/device-auth.guard";
import { SyncService } from "./sync.service";

@Controller("sync")
@UseGuards(DeviceAuthGuard)
export class SyncController {
  constructor(private readonly sync: SyncService) {}

  @Post("push")
  push(
    @Req() request: AuthedRequest,
    @Body() body: { deviceId?: string; changes?: Parameters<SyncService["push"]>[1] },
  ) {
    return this.sync.push(requestDevice(request), body.changes ?? [], requestUser(request), request.headers["x-db-epoch"]);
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
}
