import {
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
  UseGuards,
} from "@nestjs/common";
import {
  assertCollectionReadable,
  assertCollectionDeletable,
  assertCollectionWritable,
  isSoftDeletePayload,
  mayReadSecrets,
} from "../access/collection-policy";
import { DeviceAuthGuard, requestDevice, type AuthedRequest } from "../devices/device-auth.guard";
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

  @Post(":name")
  create(
    @Req() request: AuthedRequest,
    @Param("name") name: string,
    @Body() body: Record<string, unknown>,
  ) {
    const device = requestDevice(request);
    assertCollectionWritable(name, device);
    return this.entities.create(name, body, device.id);
  }

  @Get(":name")
  list(
    @Req() request: AuthedRequest,
    @Param("name") name: string,
    @Query("search") search?: string,
    @Query("includeDeleted") includeDeleted?: string,
    @Query("limit") limit?: string,
    @Query("offset") offset?: string,
    @Query("includeSecrets") includeSecrets?: string,
  ) {
    assertCollectionReadable(name);
    return this.entities.list(name, {
      search,
      includeDeleted: includeDeleted === "true",
      limit: limit ? Number(limit) : undefined,
      offset: offset ? Number(offset) : undefined,
      includeSecrets: mayReadSecrets(requestDevice(request), includeSecrets === "true"),
    });
  }

  @Get(":name/:id")
  async getById(
    @Req() request: AuthedRequest,
    @Param("name") name: string,
    @Param("id") id: string,
    @Query("includeSecrets") includeSecrets?: string,
  ) {
    assertCollectionReadable(name);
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
    const device = requestDevice(request);
    assertCollectionWritable(name, device);
    if (isSoftDeletePayload(body)) assertCollectionDeletable(name, device);
    const result = await this.entities.update(name, id, body, device.id);
    if (!result) throw new NotFoundException("Entity not found");
    return result;
  }

  @Delete(":name/:id")
  async remove(
    @Req() request: AuthedRequest,
    @Param("name") name: string,
    @Param("id") id: string,
  ) {
    const device = requestDevice(request);
    assertCollectionDeletable(name, device);
    const result = await this.entities.remove(name, id, device.id);
    if (!result) throw new NotFoundException("Entity not found");
    return result;
  }
}
