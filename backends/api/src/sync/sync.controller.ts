import { Body, Controller, Get, Post, Query, Req, UseGuards } from "@nestjs/common";
import { DeviceAuthGuard, type AuthedRequest } from "../devices/device-auth.guard";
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
    return this.sync.push(request.device?.id ?? body.deviceId ?? "anonymous", body.changes ?? []);
  }

  @Get("pull")
  pull(@Req() request: AuthedRequest, @Query("sinceCursor") sinceCursor?: string) {
    return this.sync.pull(request.device?.id ?? "anonymous", sinceCursor);
  }
}
