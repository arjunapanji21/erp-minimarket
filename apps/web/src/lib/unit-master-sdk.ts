/**
 * Pilot Fase B (ADR-004): mirror Unit Master ke ErpClient.
 * Sumber kebenaran UI tetap localStorage (`unit-master-store`); koleksi SDK
 * `unit_master` siap dipakai HttpRepository saat `VITE_API_BASE_URL` diset.
 */
import type { BaseEntity } from "@starter/contracts"
import { getKitDataClient } from "@/lib/kit-data-client"
import type { MasterUnit, UnitKind } from "@/lib/unit-master-store"

export const UNIT_MASTER_COLLECTION = "unit_master"

export type UnitMasterEntity = BaseEntity & {
  code: string
  label: string
  kind: UnitKind
  active: boolean
  system?: boolean
}

function domainFields(unit: MasterUnit) {
  return {
    code: unit.code,
    label: unit.label,
    kind: unit.kind,
    active: unit.active,
    ...(unit.system ? { system: true as const } : {}),
  }
}

/** Best-effort sync snapshot → repository (tidak memblokir UI). */
export async function mirrorUnitMasterToSdk(units: MasterUnit[]): Promise<void> {
  const repo = getKitDataClient().collection<UnitMasterEntity>(UNIT_MASTER_COLLECTION)
  const existing = await repo.list({ includeDeleted: false })
  const byCode = new Map(existing.map((row) => [row.code, row]))
  const nextCodes = new Set(units.map((u) => u.code))

  for (const unit of units) {
    const row = byCode.get(unit.code)
    const fields = domainFields(unit)
    if (row) {
      await repo.update(row.id, fields)
    } else {
      await repo.create(fields)
    }
  }

  for (const row of existing) {
    if (!nextCodes.has(row.code)) {
      await repo.remove(row.id)
    }
  }
}

export function scheduleUnitMasterSdkMirror(units: MasterUnit[]): void {
  void mirrorUnitMasterToSdk(units).catch(() => {
    /* pilot: gagal mirror tidak menggagalkan persist lokal */
  })
}
