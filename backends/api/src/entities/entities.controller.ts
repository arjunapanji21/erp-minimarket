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
  UseGuards,
} from "@nestjs/common";
import { DeviceAuthGuard } from "../devices/device-auth.guard";
import { EntitiesService } from "./entities.service";

/**
 * REST generik per koleksi — cermin kontrak Repository (@starter/contracts):
 * POST   /collections/:name            create (field standar diisi server)
 * GET    /collections/:name            list (?search&includeDeleted&limit&offset)
 * GET    /collections/:name/:id        getById (termasuk tombstone)
 * PUT    /collections/:name/:id        update (versi naik)
 * DELETE /collections/:name/:id        remove (soft delete)
 */
@Controller("collections")
@UseGuards(DeviceAuthGuard)
export class EntitiesController {
  constructor(private readonly entities: EntitiesService) {}

  @Post(":name")
  create(@Param("name") name: string, @Body() body: Record<string, unknown>) {
    return this.entities.create(name, body);
  }

  @Get(":name")
  list(
    @Param("name") name: string,
    @Query("search") search?: string,
    @Query("includeDeleted") includeDeleted?: string,
    @Query("limit") limit?: string,
    @Query("offset") offset?: string,
    @Query("includeSecrets") includeSecrets?: string,
  ) {
    return this.entities.list(name, {
      search,
      includeDeleted: includeDeleted === "true",
      limit: limit ? Number(limit) : undefined,
      offset: offset ? Number(offset) : undefined,
      includeSecrets: includeSecrets === "true",
    });
  }

  @Get(":name/:id")
  async getById(
    @Param("name") name: string,
    @Param("id") id: string,
    @Query("includeSecrets") includeSecrets?: string,
  ) {
    const entity = await this.entities.getById(name, id, {
      includeSecrets: includeSecrets === "true",
    });
    if (!entity) throw new NotFoundException("Entity not found");
    return entity;
  }

  @Put(":name/:id")
  async update(
    @Param("name") name: string,
    @Param("id") id: string,
    @Body() body: Record<string, unknown>,
  ) {
    const result = await this.entities.update(name, id, body);
    if (!result) throw new NotFoundException("Entity not found");
    return result;
  }

  @Delete(":name/:id")
  async remove(@Param("name") name: string, @Param("id") id: string) {
    const result = await this.entities.remove(name, id);
    if (!result) throw new NotFoundException("Entity not found");
    return result;
  }
}
