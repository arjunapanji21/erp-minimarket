/**
 * Efek nota pada member & voucher, diterapkan di master dari payload nota yang dikirim klien jarak jauh
 * (PC kasir slave / browser): poin member, voucher terbit. Idempoten per nota — hanya dijalankan saat nota
 * BARU masuk (kiriman ulang dengan id sama tidak menyentuh member lagi), dan dibalik saat void/refund/retur.
 * PC master mengurus efek notanya sendiri lewat UI-nya, sehingga tidak dihitung dua kali.
 *
 * Cermin: apps/web/src/lib/member-store.ts (`applySaleToMember`, `reverseSaleFromMember`) dan
 * apps/web/src/lib/pos-returns.ts (`memberReturnEffect`).
 */
import type { DataStore, EntityRow } from "../database";

const MEMBERS = "members";
const PROMOS = "promos";

export type SaveRow = (collection: string, row: EntityRow, operation: "insert" | "update") => Promise<void>;

/** Catatan efek yang tersimpan di nota: dasar pembalikan saat void/refund/retur. */
export type MemberEffectRecord = {
  applied: true;
  memberId: string;
  earned: number;
  redeemed: number;
  /** Poin diperoleh yang sudah dibalik oleh retur sebagian (kumulatif). */
  reversedEarned: number;
  reversedRedeemed: number;
  reversed: boolean;
};

function num(v: unknown): number {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
}
const money = (v: number) => Math.round(v * 100) / 100;

/** Berapa poin/total yang dibalik untuk satu retur (mirror `memberReturnEffect`). */
export function memberReturnEffect(input: {
  total: number;
  pointsEarned?: number;
  pointsRedeemed?: number;
  returnedBefore?: number;
  amount: number;
  fully: boolean;
}): { total: number; pointsEarned: number; pointsRedeemed: number; countVisit: boolean } {
  const earned = Math.max(0, Math.floor(num(input.pointsEarned)));
  const total = Math.max(0, num(input.total));
  const before = Math.max(0, num(input.returnedBefore));
  const amount = Math.max(0, num(input.amount));
  const reversedAt = (returned: number) =>
    total > 0 ? Math.min(earned, Math.floor((earned * Math.min(returned, total)) / total + 1e-9)) : earned;
  const after = input.fully ? earned : reversedAt(before + amount);
  return {
    total: amount,
    pointsEarned: Math.max(0, after - reversedAt(before)),
    pointsRedeemed: input.fully ? Math.max(0, Math.floor(num(input.pointsRedeemed))) : 0,
    countVisit: input.fully,
  };
}

/** Poin, belanja, dan kunjungan member bertambah karena nota baru. Mengembalikan catatan efek (null = tidak ada). */
export async function applySaleToMemberOnMaster(
  db: DataStore,
  save: SaveRow,
  sale: EntityRow,
  now: string,
): Promise<MemberEffectRecord | null> {
  const memberId = String(sale.memberId ?? "").trim();
  if (!memberId) return null;
  const member = await db.get(MEMBERS, memberId);
  if (!member || member.deletedAt) return null;
  const points = Math.max(0, num(member.points));
  const earned = Math.max(0, Math.floor(num(sale.pointsEarned)));
  // Tukar poin tidak boleh melebihi saldo di master (klien offline bisa menukar dua kali).
  const redeemed = Math.min(points, Math.max(0, Math.floor(num(sale.pointsRedeemed))));
  await save(
    MEMBERS,
    {
      ...member,
      points: points - redeemed + earned,
      lifetimePointsEarned: Math.max(0, num(member.lifetimePointsEarned)) + earned,
      lifetimeSpend: money(Math.max(0, num(member.lifetimeSpend)) + num(sale.total)),
      visits: Math.max(0, Math.floor(num(member.visits))) + 1,
      version: num(member.version ?? 1) + 1,
      updatedAt: now,
    },
    "update",
  );
  return { applied: true, memberId, earned, redeemed, reversedEarned: 0, reversedRedeemed: 0, reversed: false };
}

/** Voucher belanja berikutnya yang diterbitkan nota ini ikut tersimpan di master (sekali, idempoten per id promo). */
export async function upsertIssuedVoucherOnMaster(
  db: DataStore,
  save: SaveRow,
  voucher: unknown,
  baseFields: EntityRow,
  now: string,
): Promise<void> {
  if (!voucher || typeof voucher !== "object") return;
  const promo = voucher as EntityRow;
  const id = String(promo.id ?? "").trim();
  const code = String(promo.code ?? "").trim();
  if (!id || !code) return;
  if (await db.get(PROMOS, id)) return;
  await save(PROMOS, { ...baseFields, ...promo, id, usedCount: num(promo.usedCount), createdAt: now, updatedAt: now }, "insert");
}

async function adjustMember(
  db: DataStore,
  save: SaveRow,
  memberId: string,
  delta: { total: number; pointsEarned: number; pointsRedeemed: number; countVisit: boolean },
  now: string,
): Promise<void> {
  const member = await db.get(MEMBERS, memberId);
  if (!member || member.deletedAt) return;
  await save(
    MEMBERS,
    {
      ...member,
      points: Math.max(0, num(member.points) - delta.pointsEarned + delta.pointsRedeemed),
      lifetimePointsEarned: Math.max(0, num(member.lifetimePointsEarned) - delta.pointsEarned),
      lifetimeSpend: Math.max(0, money(num(member.lifetimeSpend) - delta.total)),
      visits: Math.max(0, Math.floor(num(member.visits)) - (delta.countVisit ? 1 : 0)),
      version: num(member.version ?? 1) + 1,
      updatedAt: now,
    },
    "update",
  );
}

/** Void / refund penuh: seluruh efek nota dibalik (sekali). Mengembalikan catatan efek terbaru. */
export async function reverseFullSaleOnMaster(
  db: DataStore,
  save: SaveRow,
  sale: EntityRow,
  now: string,
): Promise<MemberEffectRecord | null> {
  const effect = sale.memberEffect as MemberEffectRecord | undefined;
  if (effect?.applied && !effect.reversed) {
    await adjustMember(
      db,
      save,
      effect.memberId,
      {
        total: num(sale.total) - num(sale.returnedAmount),
        pointsEarned: Math.max(0, effect.earned - effect.reversedEarned),
        pointsRedeemed: Math.max(0, effect.redeemed - effect.reversedRedeemed),
        countVisit: true,
      },
      now,
    );
  }
  await deactivateUnusedVoucher(db, save, sale, now);
  return effect?.applied ? { ...effect, reversedEarned: effect.earned, reversedRedeemed: effect.redeemed, reversed: true } : null;
}

/** Retur: poin dibalik proporsional (retur penuh membalik sisanya + poin tukar). */
export async function reverseReturnOnMaster(
  db: DataStore,
  save: SaveRow,
  sale: EntityRow,
  input: { amount: number; fully: boolean },
  now: string,
): Promise<MemberEffectRecord | null> {
  const effect = sale.memberEffect as MemberEffectRecord | undefined;
  if (!effect?.applied || effect.reversed) return effect ?? null;
  const delta = memberReturnEffect({
    total: num(sale.total),
    pointsEarned: effect.earned,
    pointsRedeemed: effect.redeemed,
    returnedBefore: num(sale.returnedAmount),
    amount: input.amount,
    fully: input.fully,
  });
  if (delta.pointsEarned || delta.pointsRedeemed || delta.total) await adjustMember(db, save, effect.memberId, delta, now);
  if (input.fully) await deactivateUnusedVoucher(db, save, sale, now);
  return {
    ...effect,
    reversedEarned: effect.reversedEarned + delta.pointsEarned,
    reversedRedeemed: effect.reversedRedeemed + delta.pointsRedeemed,
    reversed: input.fully,
  };
}

/** Voucher yang diterbitkan nota yang dibatalkan dinonaktifkan bila belum pernah dipakai. */
async function deactivateUnusedVoucher(db: DataStore, save: SaveRow, sale: EntityRow, now: string): Promise<void> {
  const code = String(sale.issuedVoucherCode ?? "").trim();
  if (!code) return;
  const promos = await db.find(PROMOS, { code }, { includeDeleted: false, limit: 5 });
  for (const promo of promos) {
    if (num(promo.usedCount) !== 0 || promo.active === false) continue;
    await save(PROMOS, { ...promo, active: false, version: num(promo.version ?? 1) + 1, updatedAt: now }, "update");
  }
}
