import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  NotFoundException,
  Param,
  Post,
  Req,
  UseGuards,
} from "@nestjs/common";
import {
  assertManagerUser,
  assertMasterDevice,
  DeviceAuthGuard,
  isLocalMasterRequest,
  remoteAddressOf,
  requestDevice,
  requestUser,
  type AuthedRequest,
} from "./device-auth.guard";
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
    // #77: kunci throttle = IP klien asli; peran master hanya untuk loopback di listener LAN.
    const address = remoteAddressOf(request);
    return this.devices.pair(
      body?.code ?? "",
      body?.name ?? "Perangkat",
      address,
      isLocalMasterRequest(request),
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
    assertManagerUser(requestUser(request), "Membuat kode pairing");
    return this.devices.createPairingCode(requestDevice(request).id);
  }

  @Get()
  @UseGuards(DeviceAuthGuard)
  list(@Req() request: AuthedRequest) {
    // Baca daftar: cukup token master (monitoring). Cabut/pairing tetap wajib sesi manager.
    assertMasterDevice(request, "Melihat daftar perangkat");
    return this.devices.list();
  }

  /** #116: tandai/lepas perangkat sebagai replika failover (boleh unduh snapshot DB). */
  @Post(":id/replica")
  @UseGuards(DeviceAuthGuard)
  async setReplica(@Req() request: AuthedRequest, @Param("id") id: string, @Body() body: { enabled?: unknown }) {
    assertMasterDevice(request, "Mengatur replika failover");
    assertManagerUser(requestUser(request), "Mengatur replika failover");
    if (typeof body?.enabled !== "boolean") throw new BadRequestException("enabled harus boolean");
    if (!(await this.devices.setReplica(id, body.enabled))) throw new NotFoundException("Perangkat tidak ditemukan");
    return { id, replica: body.enabled };
  }

  @Delete(":id")
  @UseGuards(DeviceAuthGuard)
  async revoke(@Req() request: AuthedRequest, @Param("id") id: string) {
    assertMasterDevice(request, "Mencabut perangkat");
    const user = requestUser(request);
    assertManagerUser(user, "Mencabut perangkat");
    if (!(await this.devices.revoke(id, requestDevice(request).id, user))) {
      throw new NotFoundException("Perangkat tidak ditemukan");
    }
    return { revoked: true };
  }
}
