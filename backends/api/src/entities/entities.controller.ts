import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  NotFoundException,
  Param,
  Post,
  Put,
  Query,
  Req,
  Res,
  UseGuards,
} from "@nestjs/common";
import { withRecordedBy } from "../access/write-attribution";
import {
  assertCollectionReadable,
  assertCollectionDeletable,
  assertCollectionWritable,
  isAppendOnlyForSlave,
  isSoftDeletePayload,
  mayReadSecrets,
} from "../access/collection-policy";
import { DeviceAuthGuard, requestDevice, requestUser, type AuthedRequest } from "../devices/device-auth.guard";
import { EntitiesService } from "./entities.service";

/**
 * REST generik per koleksi — cermin kontrak Repository (@starter/contracts):
 * POST   /collections/:name            create (field standar diisi server)
 * GET    /collections/:name            list (?search&includeDeleted&limit&offset)
 * GET    /collections/:name/:id        getById (termasuk tombstone)
 * PUT    /collections/:name/:id        update (versi naik; versi basi → 409)
 * DELETE /collections/:name/:id        remove (soft delete)
 * ACL per koleksi: lihat access/collection-policy.ts.
 */
@Controller("collections")
@UseGuards(DeviceAuthGuard)
export class EntitiesController {
  constructor(private readonly entities: EntitiesService) {}

  /**
   * Batch create/update/remove — satu round-trip untuk sync delta (perf).
   * Path lebih spesifik dari `:name/:id` agar tidak tertangkap sebagai id="batch".
   */
  @Post(":name/batch")
  async batch(
    @Req() request: AuthedRequest,
    @Param("name") name: string,
    @Body()
    body: {
      ops?: Array<{ kind?: string; id?: string; body?: Record<string, unknown> }>;
    },
  ) {
    const device = requestDevice(request);
    const user = requestUser(request);
    const raw = Array.isArray(body?.ops) ? body.ops : [];
    if (raw.length === 0) return { results: [] };
    if (raw.length > 100) {
      throw new BadRequestException("Maks. 100 op per batch");
    }
    await this.entities.assertClientEpoch(request.headers["x-db-epoch"]);
    // ACL kasar: bila ada remove → butuh delete; bila ada create/update → write.
    const kinds = new Set(raw.map((op) => String(op.kind ?? "")));
    if (kinds.has("remove")) {
      assertCollectionDeletable(name, device, user);
      await this.entities.assertSensitiveWrite(name, device, user, "delete");
    }
    // #184: check every kind that is present — a mixed create+update batch used to be checked as insert only.
    for (const [kind, op] of [["create", "insert"], ["update", "update"]] as const) {
      if (!kinds.has(kind)) continue;
      assertCollectionWritable(name, device, user, op);
      await this.entities.assertSensitiveWrite(name, device, user, op);
    }
    if (isAppendOnlyForSlave(name)) {
      // Slave tidak boleh batch-mutate log append-only lewat shortcut ini.
      assertCollectionWritable(name, device, user, "insert");
    }
    // A create for an id that already exists overwrites it (replay merge) → needs update rights
    // (same rule as POST :name), e.g. a cashier may add new items but not edit existing ones.
    const existingIds = new Set<string>();
    for (const op of raw) {
      if (op.kind !== "create") continue;
      const id = typeof op.body?.id === "string" ? op.body.id.trim() : "";
      if (id && (await this.entities.getById(name, id))) existingIds.add(id);
    }
    // Append-only logs are exempt: re-sending an existing row there is an idempotent no-op.
    if (existingIds.size > 0 && !isAppendOnlyForSlave(name)) {
      assertCollectionWritable(name, device, user, "update");
      await this.entities.assertSensitiveWrite(name, device, user, "update");
    }
    // A create/update that sets deletedAt is a delete (same rule as PUT and /sync/push).
    if (raw.some((op) => (op.kind === "create" || op.kind === "update") && isSoftDeletePayload(op.body))) {
      assertCollectionDeletable(name, device, user);
      await this.entities.assertSensitiveWrite(name, device, user, "delete");
    }
    const ops = raw
      .map((op) => {
        const kind = String(op.kind ?? "");
        if (kind !== "create" && kind !== "update" && kind !== "remove") return null;
        const opId = typeof op.body?.id === "string" ? op.body.id.trim() : "";
        // Who / which PC recorded a new stock or purchasing row (master stamp, not the client's).
        const body = kind === "remove" ? op.body : withRecordedBy(name, op.body, kind === "create" && !existingIds.has(opId), device, user);
        return { kind, id: op.id, body } as {
          kind: "create" | "update" | "remove";
          id?: string;
          body?: Record<string, unknown>;
        };
      })
      .filter(Boolean) as Array<{
      kind: "create" | "update" | "remove";
      id?: string;
      body?: Record<string, unknown>;
    }>;
    return this.entities.applyBatch(name, ops, device.id, { appendOnly: isAppendOnlyForSlave(name) });
  }

  @Post(":name")
  async create(
    @Req() request: AuthedRequest,
    @Param("name") name: string,
    @Body() body: Record<string, unknown>,
  ) {
    await this.entities.assertClientEpoch(request.headers["x-db-epoch"]);
    const device = requestDevice(request);
    const user = requestUser(request);
    const clientId = typeof body?.id === "string" ? body.id.trim() : "";
    const existing = clientId ? await this.entities.getById(name, clientId) : null;
    // POST dengan id yang sudah ada = overwrite → diperlakukan sebagai update (E14).
    if (existing && isAppendOnlyForSlave(name)) {
      assertCollectionWritable(name, device, user, "insert");
      return existing; // log append-only: kirim ulang baris lama = no-op (idempoten)
    }
    const op = existing ? "update" : "insert";
    assertCollectionWritable(name, device, user, op);
    await this.entities.assertSensitiveWrite(name, device, user, op);
    if (isSoftDeletePayload(body)) assertCollectionDeletable(name, device, user);
    return this.entities.create(name, withRecordedBy(name, body, !existing, device, user), device.id);
  }

  /**
   * Jumlah baris banyak koleksi sekaligus (satu request menggantikan puluhan `?limit=1`, #147).
   * Koleksi yang tidak boleh dibaca perangkat ini dilewati (bukan error).
   * Dideklarasikan sebelum `:name` agar tidak tertangkap rute itu.
   */
  @Get("_counts")
  async counts(@Req() request: AuthedRequest, @Query("names") names?: string) {
    const wanted = [...new Set((names ?? "").split(",").map((n) => n.trim()).filter(Boolean))].slice(0, 60);
    const counts: Record<string, number> = {};
    for (const name of wanted) {
      try {
        assertCollectionReadable(name, requestDevice(request), requestUser(request));
      } catch {
        continue;
      }
      counts[name] = await this.entities.count(name, { includeDeleted: false });
    }
    return { counts };
  }

  @Get(":name")
  async list(
    @Req() request: AuthedRequest,
    @Res({ passthrough: true }) response: { setHeader(name: string, value: string): void },
    @Param("name") name: string,
    @Query("search") search?: string,
    @Query("includeDeleted") includeDeleted?: string,
    @Query("limit") limit?: string,
    @Query("offset") offset?: string,
    @Query("order") order?: string,
    @Query("includeSecrets") includeSecrets?: string,
    /** Wave 3: `_kind` (journal / movement / account / …). */
    @Query("kind") kind?: string,
    /** Wave 3: YYYY-MM-DD (inklusif) pada `dateField` (default `date`). */
    @Query("from") from?: string,
    @Query("to") to?: string,
    @Query("dateField") dateField?: string,
    /** `count=0`: lewati COUNT(*) (hydrate berhalaman, #133). */
    @Query("count") countFlag?: string,
  ) {
    assertCollectionReadable(name, requestDevice(request), requestUser(request));
    // Selalu berhalaman (default limit di service) agar X-Total-Count tersedia.
    const filter = {
      search,
      includeDeleted: includeDeleted === "true",
      limit: limit ? Number(limit) : undefined,
      offset: offset ? Number(offset) : undefined,
      order: (order === "desc" ? "desc" : "asc") as "asc" | "desc",
      includeSecrets: mayReadSecrets(requestDevice(request), includeSecrets === "true"),
      kind,
      from,
      to,
      dateField,
    };
    const rows = await this.entities.list(name, filter);
    if (countFlag === "0") return rows;
    const total = await this.entities.count(name, {
      search,
      includeDeleted: includeDeleted === "true",
      kind,
      from,
      to,
      dateField,
    });
    response.setHeader("X-Total-Count", String(total));
    return rows;
  }

  @Get(":name/:id")
  async getById(
    @Req() request: AuthedRequest,
    @Param("name") name: string,
    @Param("id") id: string,
    @Query("includeSecrets") includeSecrets?: string,
  ) {
    assertCollectionReadable(name, requestDevice(request), requestUser(request));
    const entity = await this.entities.getById(name, id, {
      includeSecrets: mayReadSecrets(requestDevice(request), includeSecrets === "true"),
    });
    if (!entity) throw new NotFoundException("Entity not found");
    return entity;
  }

  @Put(":name/:id")
  async update(
    @Req() request: AuthedRequest,
    @Param("name") name: string,
    @Param("id") id: string,
    @Body() body: Record<string, unknown>,
  ) {
    await this.entities.assertClientEpoch(request.headers["x-db-epoch"]);
    const device = requestDevice(request);
    const user = requestUser(request);
    // Log append-only (audit) dari slave: isi lama tidak boleh berubah, tetapi
    // sinkron UI yang mengirim ulang baris (mis. beda normalisasi) jangan
    // gagal berulang → no-op idempoten yang mengembalikan baris asli (E14).
    if (isAppendOnlyForSlave(name) && !isSoftDeletePayload(body)) {
      assertCollectionWritable(name, device, user, "insert");
      const existing = await this.entities.getById(name, id);
      if (!existing) throw new NotFoundException("Entity not found");
      return existing;
    }
    assertCollectionWritable(name, device, user, "update");
    await this.entities.assertSensitiveWrite(name, device, user, "update");
    if (isSoftDeletePayload(body)) assertCollectionDeletable(name, device, user);
    const result = await this.entities.update(name, id, withRecordedBy(name, body, false, device, user), device.id);
    if (!result) throw new NotFoundException("Entity not found");
    return result;
  }

  @Delete(":name/:id")
  async remove(
    @Req() request: AuthedRequest,
    @Param("name") name: string,
    @Param("id") id: string,
  ) {
    await this.entities.assertClientEpoch(request.headers["x-db-epoch"]);
    const device = requestDevice(request);
    const user = requestUser(request);
    assertCollectionDeletable(name, device, user);
    await this.entities.assertSensitiveWrite(name, device, user, "delete");
    const result = await this.entities.remove(name, id, device.id);
    if (!result) throw new NotFoundException("Entity not found");
    return result;
  }
}
