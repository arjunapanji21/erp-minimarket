import { Body, Controller, Get, Param, Post, Put, Query, Req, UseGuards } from "@nestjs/common";
import { DeviceAuthGuard, requestDevice, type AuthedRequest } from "../devices/device-auth.guard";
import type { EntityRow } from "../database";
import { PosService } from "./pos.service";

@Controller("pos")
@UseGuards(DeviceAuthGuard)
export class PosController {
  constructor(private readonly pos: PosService) {}

  @Post("users")
  registerUser(
    @Req() request: AuthedRequest,
    @Body() body: { username: string; name: string; role: string; pin: string; currentPin?: string },
  ) {
    return this.pos.registerUser(requestDevice(request), body ?? ({} as never));
  }

  @Post("pins/verify")
  async verifyPin(@Body() body: { username: string; pin: string }) {
    return { ok: await this.pos.verifyPin(body?.username, body?.pin) };
  }

  @Post("approvals/verify")
  verifyApproval(
    @Req() request: AuthedRequest,
    @Body()
    body: {
      action: string;
      targetId: string;
      approverUsername: string;
      pin: string;
      requestedByUsername: string;
      reason?: string;
    },
  ) {
    return this.pos.verifyApproval(requestDevice(request), body ?? ({} as never));
  }

  @Post("shifts/open")
  openShift(
    @Req() request: AuthedRequest,
    @Body()
    body: { id?: string; registerCode: string; cashierUsername: string; cashierName: string; openingCash: number },
  ) {
    return this.pos.openShift(requestDevice(request), body ?? ({} as never));
  }

  @Post("shifts/:id/close")
  closeShift(
    @Req() request: AuthedRequest,
    @Param("id") id: string,
    @Body()
    body: {
      countedCash?: number | null;
      expectedCash?: number;
      variance?: number | null;
      approvalId?: string;
      closedByUsername?: string;
      forceClose?: boolean;
      forceClosePin?: string;
    },
  ) {
    return this.pos.closeShift(requestDevice(request), id, body ?? {});
  }

  @Post("shifts/:id/cash-movements")
  recordCashMovement(
    @Req() request: AuthedRequest,
    @Param("id") id: string,
    @Body() body: { id?: string; kind?: string; amount?: number; reason?: string; actorUsername?: string; at?: string },
  ) {
    return this.pos.recordCashMovement(requestDevice(request), id, body ?? {});
  }

  @Get("shifts")
  listShifts(@Query("status") status?: string, @Query("registerCode") registerCode?: string) {
    return this.pos.listShifts({ status, registerCode });
  }

  @Post("sales")
  submitSale(@Req() request: AuthedRequest, @Body() body: EntityRow) {
    return this.pos.submitSale(requestDevice(request), body ?? {});
  }

  @Post("sales/:id/status")
  updateSaleStatus(
    @Req() request: AuthedRequest,
    @Param("id") id: string,
    @Body() body: { status: string; approvalId?: string; refundShiftId?: string },
  ) {
    return this.pos.updateSaleStatus(
      requestDevice(request),
      id,
      body?.status,
      body?.approvalId,
      body?.refundShiftId,
    );
  }

  @Get("sales")
  listSales(@Query("registerCode") registerCode?: string) {
    return this.pos.listSales({ registerCode });
  }

  @Get("exceptions")
  listExceptions() {
    return this.pos.listExceptions();
  }

  @Get("settings")
  settings() {
    return this.pos.settings();
  }

  @Put("settings")
  updateSettings(
    @Req() request: AuthedRequest,
    @Body() body: { allowNegativeStock?: boolean; currencyFractionDigits?: number },
  ) {
    return this.pos.updateSettings(requestDevice(request), body ?? {});
  }
}
