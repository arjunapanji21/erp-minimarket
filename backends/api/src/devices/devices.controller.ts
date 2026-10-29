import {
  Body,
  Controller,
  Delete,
  Get,
  ForbiddenException,
  NotFoundException,
  Param,
  Post,
  Req,
  UseGuards,
} from "@nestjs/common";
import {
  assertMasterDevice,
  DeviceAuthGuard,
  isLoopbackAddress,
  remoteAddressOf,
  requestDevice,
  requestUser,
  type AuthedRequest,
} from "./device-auth.guard";
import { isManagerUser } from "../auth/user-sessions.service";
import { DevicesService } from "./devices.service";

@Controller("devices")
export class DevicesController {
  constructor(private readonly devices: DevicesService) {}

  /** Tukar kode pairing menjadi token perangkat (kode slave sekali pakai). */
  @Post("pair")
  pair(
    @Req() request: AuthedRequest,
    @Body() body: { code?: string; name?: string; registerCode?: string },
  ) {
    const address = remoteAddressOf(request);
    return this.devices.pair(
      body?.code ?? "",
      body?.name ?? "Perangkat",
      address,
      isLoopbackAddress(address),
      body?.registerCode,
    );
  }

  /** Identitas perangkat pemanggil (peran + kode register dari master). */
  @Get("me")
  @UseGuards(DeviceAuthGuard)
  me(@Req() request: AuthedRequest) {
    return requestDevice(request);
  }

  /** Master membuat kode pairing slave sekali pakai (B17). */
  @Post("pairing-codes")
  @UseGuards(DeviceAuthGuard)
  createPairingCode(@Req() request: AuthedRequest) {
    assertMasterDevice(request, "Membuat kode pairing");
    return this.devices.createPairingCode(requestDevice(request).id);
  }

  @Get()
  @UseGuards(DeviceAuthGuard)
  list(@Req() request: AuthedRequest) {
    assertMasterDevice(request, "Melihat daftar perangkat");
    return this.devices.list();
  }

  @Delete(":id")
  @UseGuards(DeviceAuthGuard)
  async revoke(@Req() request: AuthedRequest, @Param("id") id: string) {
    assertMasterDevice(request, "Mencabut perangkat");
    // Login di PC master diverifikasi lokal; bila ada sesi pengguna, wajib owner/admin/manager.
    const user = requestUser(request);
    if (user && !isManagerUser(user)) {
      throw new ForbiddenException("Mencabut perangkat hanya untuk owner/admin/manager");
    }
    if (!(await this.devices.revoke(id, requestDevice(request).id))) {
      throw new NotFoundException("Perangkat tidak ditemukan");
    }
    return { revoked: true };
  }
}
