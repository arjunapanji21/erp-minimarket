import { Body, Controller, Get, Param, Post, Query, UseGuards } from "@nestjs/common";
import { DeviceAuthGuard } from "../devices/device-auth.guard";
import type { EntityRow } from "../database";
import { PosService } from "./pos.service";

@Controller("pos")
@UseGuards(DeviceAuthGuard)
export class PosController {
  constructor(private readonly pos: PosService) {}

  @Post("users")
  registerUser(@Body() body: { username: string; name: string; role: string; pin: string }) {
    return this.pos.registerUser(body);
  }

  @Post("pins/verify")
  async verifyPin(@Body() body: { username: string; pin: string }) {
    return { ok: await this.pos.verifyPin(body.username, body.pin) };
  }

  @Post("approvals/verify")
  verifyApproval(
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
    return this.pos.verifyApproval(body);
  }

  @Post("shifts/open")
  openShift(
    @Body()
    body: { id?: string; registerCode: string; cashierUsername: string; cashierName: string; openingCash: number },
  ) {
    return this.pos.openShift(body);
  }

  @Post("shifts/:id/close")
  closeShift(
    @Param("id") id: string,
    @Body()
    body: {
      countedCash?: number;
      expectedCash?: number;
      variance?: number;
      approvalId?: string;
      closedByUsername?: string;
      forceClose?: boolean;
      forceClosePin?: string;
    },
  ) {
    return this.pos.closeShift(id, body);
  }

  @Get("shifts")
  listShifts(@Query("status") status?: string, @Query("registerCode") registerCode?: string) {
    return this.pos.listShifts({ status, registerCode });
  }

  @Post("sales")
  submitSale(@Body() body: EntityRow) {
    return this.pos.submitSale(body);
  }

  @Post("sales/:id/status")
  updateSaleStatus(
    @Param("id") id: string,
    @Body() body: { status: string; approvalId?: string },
  ) {
    return this.pos.updateSaleStatus(id, body.status, body.approvalId);
  }

  @Get("sales")
  listSales(@Query("registerCode") registerCode?: string) {
    return this.pos.listSales({ registerCode });
  }
}
