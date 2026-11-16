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

  /** Master: terbitkan register tetap + klaim untuk browser server-only (#68). */
  @Post("browser-registers")
  @UseGuards(DeviceAuthGuard)
  createBrowserRegister(
    @Req() request: AuthedRequest,
    @Body() body: { label?: string; registerCode?: string },
  ) {
    assertMasterDevice(request, "Menerbitkan register browser");
    assertManagerUser(requestUser(request), "Menerbitkan register browser");
    return this.devices.createBrowserRegister({
      createdBy: requestDevice(request).id,
      label: body?.label,
      registerCode: body?.registerCode,
    });
  }

  @Get("browser-registers")
  @UseGuards(DeviceAuthGuard)
  listBrowserRegisters(@Req() request: AuthedRequest) {
    assertMasterDevice(request, "Melihat register browser");
    return this.devices.listBrowserRegisters();
  }

  /** Pairing HP/laptop browser — klaim saja; nama diambil dari label master. */
  @Post("pair-browser")
  pairBrowser(
    @Req() request: AuthedRequest,
    @Body() body: { claimCode?: string; code?: string },
  ) {
    const address = remoteAddressOf(request);
    return this.devices.pairBrowser(body?.claimCode ?? body?.code ?? "", address);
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
    assertManagerUser(requestUser(request), "Mencabut perangkat");
    if (!(await this.devices.revoke(id, requestDevice(request).id))) {
      throw new NotFoundException("Perangkat tidak ditemukan");
    }
    return { revoked: true };
  }
}
