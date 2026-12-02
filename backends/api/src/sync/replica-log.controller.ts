import { Body, Controller, ForbiddenException, Get, HttpCode, Inject, NotFoundException, Post, Query, Req, UseGuards } from "@nestjs/common";
import { DATA_STORE, type DataStore } from "../database";
import { DeviceAuthGuard, isLocalMasterRequest, requestUser, type AuthedRequest } from "../devices/device-auth.guard";
import { normalizeRole } from "../auth/user-sessions.service";
import { ReplicaPushService } from "./replica-push";

/** Feed rows include password/PIN hashes (owner decision) → owner/admin only, never manager or cashier. */
const REPLICA_ADMIN_ROLES = new Set(["owner", "superadmin", "admin"]);

/**
 * Cloud replica feed v2 (pilot). NOT public: master PC itself (loopback) + owner/admin session, and
 * `/system/replica-log` is on the tunnel deny list. The legacy `/sync/pull` (slaves) is unchanged.
 */
@Controller("system/replica-log")
@UseGuards(DeviceAuthGuard)
export class ReplicaLogController {
  constructor(
    @Inject(DATA_STORE) private readonly db: DataStore,
    private readonly push: ReplicaPushService,
  ) {}

  private assertAllowed(req: AuthedRequest): void {
    if (!isLocalMasterRequest(req)) throw new ForbiddenException("Umpan replika hanya dari PC master");
    const user = requestUser(req);
    if (!user || !REPLICA_ADMIN_ROLES.has(normalizeRole(user.role))) {
      throw new ForbiddenException("Umpan replika memerlukan sesi owner/admin");
    }
    if (!this.db.replicaPull) throw new NotFoundException("Pencatat replika tidak didukung store ini");
  }

  @Get("status")
  async status(@Req() req: AuthedRequest) {
    this.assertAllowed(req);
    return { status: await this.db.replicaStatus!(), push: this.push.status() };
  }

  @Get("pull")
  async pull(@Req() req: AuthedRequest, @Query("afterSeq") afterSeq?: string, @Query("maxBytes") maxBytes?: string) {
    this.assertAllowed(req);
    return this.db.replicaPull!(Number(afterSeq) || 0, Number(maxBytes) || undefined);
  }

  @Post("ack")
  @HttpCode(200)
  async ack(@Req() req: AuthedRequest, @Body() body: { seq?: number }) {
    this.assertAllowed(req);
    return this.db.replicaAck!(Number(body?.seq) || 0);
  }

  @Post("resnapshot")
  @HttpCode(200)
  async resnapshot(@Req() req: AuthedRequest) {
    this.assertAllowed(req);
    return this.db.replicaResnapshot!();
  }

  /** Operator: resync condition handled (manual resnapshot + receiver reset) → resume sending. */
  @Post("push/clear-resync")
  @HttpCode(200)
  async clearResync(@Req() req: AuthedRequest) {
    this.assertAllowed(req);
    this.push.pusher?.clearResync();
    return { push: this.push.status() };
  }
}
