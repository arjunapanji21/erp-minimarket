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
  Res,
  UnauthorizedException,
  UseGuards,
} from "@nestjs/common";
import {
  clearBrowserDeviceCookie,
  readBrowserDeviceCookie,
  serializeBrowserDeviceCookie,
} from "./browser-device-cookie";
import {
  assertManagerUser,
  assertMasterDevice,
  DEVICE_TOKEN_INVALID_CODE,
  DeviceAuthGuard,
  isLocalMasterRequest,
  isRemoteRequest,
  remoteAddressOf,
  requestDevice,
  requestUser,
  type AuthedRequest,
} from "./device-auth.guard";
import { DevicesService } from "./devices.service";

type CookieResponse = { setHeader(name: string, value: string): void };

function headerValue(request: AuthedRequest, name: string): string | undefined {
  const value = request.headers[name];
  return Array.isArray(value) ? value[0] : value;
}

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

  /** Master: bulk cleanup of claim codes that are used, expired or revoked (active ones stay). */
  @Post("browser-registers/cleanup")
  @UseGuards(DeviceAuthGuard)
  async cleanupBrowserRegisters(@Req() request: AuthedRequest) {
    assertMasterDevice(request, "Membersihkan kode klaim browser");
    const user = requestUser(request);
    assertManagerUser(user, "Membersihkan kode klaim browser");
    const removed = await this.devices.cleanupBrowserRegisters();
    if (removed.length > 0) {
      await this.devices.auditDeviceAction(
        user,
        requestDevice(request).id,
        "browser-register-cleanup",
        `Bersihkan ${removed.length} kode klaim browser (terpakai/kedaluwarsa/dicabut): ${removed.map((r) => r.registerCode).join(", ")}`,
        { removed: removed.map(({ id, registerCode, status }) => ({ id, registerCode, status })) },
      );
    }
    return { removed: removed.length };
  }

  /** Master: delete one claim code (revoke + remove from the list). */
  @Delete("browser-registers/:id")
  @UseGuards(DeviceAuthGuard)
  async deleteBrowserRegister(@Req() request: AuthedRequest, @Param("id") id: string) {
    assertMasterDevice(request, "Menghapus kode klaim browser");
    const user = requestUser(request);
    assertManagerUser(user, "Menghapus kode klaim browser");
    const removed = await this.devices.deleteBrowserRegister(id);
    if (!removed) throw new NotFoundException("Kode klaim tidak ditemukan");
    await this.devices.auditDeviceAction(
      user,
      requestDevice(request).id,
      "browser-register-delete",
      `Hapus kode klaim browser ${removed.registerCode} (${removed.label}, status ${removed.status})`,
      { id: removed.id, registerCode: removed.registerCode, status: removed.status },
    );
    return { deleted: true, id: removed.id };
  }

  /** Pairing HP/laptop browser — klaim saja; nama diambil dari label master. */
  @Post("pair-browser")
  async pairBrowser(
    @Req() request: AuthedRequest,
    @Body() body: { claimCode?: string; code?: string },
    @Res({ passthrough: true }) response: CookieResponse,
  ) {
    const address = remoteAddressOf(request);
    const paired = await this.devices.pairBrowser(body?.claimCode ?? body?.code ?? "", address);
    // #79 Safari: mirror the token in a first-party HttpOnly cookie (survives the ITP storage wipe).
    const cookie = serializeBrowserDeviceCookie(paired.token, isRemoteRequest(request));
    if (cookie) response.setHeader("set-cookie", cookie);
    return paired;
  }

  /**
   * #79 Safari: renew the browser device cookie, or restore a token that the browser
   * wiped from localStorage. Header token wins; the cookie is only read here.
   * Only browser clients (`clientKind: "browser"`) are accepted.
   */
  @Post("browser-session")
  async browserSession(@Req() request: AuthedRequest, @Res({ passthrough: true }) response: CookieResponse) {
    const remote = isRemoteRequest(request);
    const headerToken = headerValue(request, "x-device-token")?.trim() || null;
    const cookieToken = readBrowserDeviceCookie(request.headers.cookie, remote);
    let token: string | null = null;
    let device: Awaited<ReturnType<DevicesService["authenticateBrowserDevice"]>> = null;
    for (const candidate of new Set([headerToken, cookieToken])) {
      device = await this.devices.authenticateBrowserDevice(candidate);
      if (device) {
        token = candidate;
        break;
      }
    }
    if (!device || !token) {
      response.setHeader("set-cookie", clearBrowserDeviceCookie(remote));
      throw new UnauthorizedException({
        statusCode: 401,
        error: "Unauthorized",
        code: DEVICE_TOKEN_INVALID_CODE,
        message: "Perangkat browser belum dipasangkan",
      });
    }
    const cookie = serializeBrowserDeviceCookie(token, remote);
    if (cookie) response.setHeader("set-cookie", cookie);
    return {
      deviceId: device.id,
      registerCode: device.registerCode,
      role: "slave" as const,
      clientKind: "browser" as const,
      // The page already has the token when its header was valid; return it only on restore.
      ...(token === headerToken ? {} : { token }),
    };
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
