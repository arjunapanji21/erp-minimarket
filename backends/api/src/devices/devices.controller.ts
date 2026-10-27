import { Body, Controller, Delete, Get, NotFoundException, Param, Post, UseGuards } from "@nestjs/common";
import { DeviceAuthGuard } from "./device-auth.guard";
import { DevicesService } from "./devices.service";

@Controller("devices")
export class DevicesController {
  constructor(private readonly devices: DevicesService) {}

  /** Pairing sekali pakai: tukar kode pairing menjadi token perangkat. */
  @Post("pair")
  pair(@Body() body: { code?: string; name?: string }) {
    return this.devices.pair(body.code ?? "", body.name ?? "Perangkat");
  }

  @Get()
  @UseGuards(DeviceAuthGuard)
  list() {
    return this.devices.list();
  }

  @Delete(":id")
  @UseGuards(DeviceAuthGuard)
  async revoke(
    @Param("id") id: string,
    @Body() body: { confirmCode?: string },
  ) {
    if (!(await this.devices.revoke(id, body?.confirmCode))) {
      throw new NotFoundException("Perangkat tidak ditemukan");
    }
    return { revoked: true };
  }
}
