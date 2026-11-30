/**
 * FIFO cost layers (owner policy, #253 follow-up): cost of goods sold, stock value and every
 * Persediaan journal use the ACTUAL purchase cost of the oldest units still on hand. The moving
 * average kept in `valuations/vc_<itemId>` is a UI helper only and is never read here except to
 * seed the single opening layer of legacy stock that has no receipt history.
 *
 * Pure (no I/O) so it can be tested without a database. Quantities are in the item's base unit.
 *
 * Rules:
 * - Receipt (GR `purchase_in`) → new layer at its own unit cost.
 * - Issue (sale, SO delivery, count shortage, adjustment −, production use) → oldest layers first.
 *   Purchase return / GR reversal prefer the layers of their own GR (`preferSource`), then FIFO.
 * - Return / void → the exact draws are put back at their original cost (same layer id, date and
 *   position), so a sale reversed later costs nothing differently.
 * - Count surplus / adjustment + / production output → layer at the latest purchase cost
 *   (`latestCost`), falling back to the last known cost, then the recorded cost.
 * - Issue beyond the layers (negative stock allowed) → a negative layer: `deficitQty` booked at the
 *   last known cost (`deficitValue` = what COGS was charged). The next units in (receipt or
 *   restore) fill the deficit before creating a layer. A RECEIPT that fills it reports
 *   `deficitCorrection` = actual cost of the filled units − cost already booked for them, so the
 *   caller can post a new correction journal (HPP vs Persediaan); history is never rewritten.
 *   A void / return whose real units fill another sale's deficit reports the same correction
 *   (see `restoreFifo`); reversing a sale's own deficit units does not.
 */

export const FIFO_COLLECTION = "valuations";
export const FIFO_KIND = "fifo";
export const DEFICIT_LAYER_ID = "deficit";

export type FifoLayer = {
  id: string;
  qty: number;
  unitCost: number;
  /** Event time of the receipt (ISO); layers are consumed by (at, seq). */
  at: string;
  /** Document number shown in the layer list (GR number, sale number, ...). */
  ref: string;
  /** Source document id used to prefer a GR's own layers (GR id). */
  source: string;
  /** "purchase" | "opening" | "surplus" | "return" | "trueup" */
  origin: string;
  seq: number;
};

export type FifoDraw = Omit<FifoLayer, "qty"> & { qty: number };

export type FifoState = {
  layers: FifoLayer[];
  /** Units issued beyond the layers (stock below zero). */
  deficitQty: number;
  /** Cost already booked (COGS) for the deficit units, at the last known cost when issued. */
  deficitValue: number;
  /** Cost of the most recent purchase/receipt; values the deficit and surplus fallbacks. */
  lastCost: number;
  /** Monotonic counter for layer ordering ties. */
  seq: number;
  /**
   * Deficit units already covered by later units (receipt or another sale's void/return), with the
   * actual cost they were re-costed at. Voiding the sale that went negative after that gives these
   * units back at that cost (most recent first). Bounded (`MAX_DEFICIT_FILLS`).
   */
  deficitFills?: DeficitFill[];
};

export type DeficitFill = { qty: number; unitCost: number };
const MAX_DEFICIT_FILLS = 50;

const EPS = 1e-9;
const roundQty = (n: number): number => Math.round(n * 1e6) / 1e6;
export const roundMoney = (n: number): number => Math.round(n * 100) / 100;

export function emptyFifoState(): FifoState {
  return { layers: [], deficitQty: 0, deficitValue: 0, lastCost: 0, seq: 0, deficitFills: [] };
}

function cloneState(state: FifoState): FifoState {
  return {
    layers: state.layers.map((l) => ({ ...l })),
    deficitQty: state.deficitQty,
    deficitValue: state.deficitValue,
    lastCost: state.lastCost,
    seq: state.seq,
    deficitFills: (state.deficitFills ?? []).map((f) => ({ ...f })),
  };
}

/** Remember that `qty` deficit units are now covered at `unitCost` (newest last). */
function rememberFill(state: FifoState, qty: number, unitCost: number): void {
  if (!(qty > EPS)) return;
  const fills = state.deficitFills ?? (state.deficitFills = []);
  fills.push({ qty: roundQty(qty), unitCost: Math.max(0, unitCost) });
  if (fills.length > MAX_DEFICIT_FILLS) fills.splice(0, fills.length - MAX_DEFICIT_FILLS);
}

/** Take up to `qty` covered deficit units back (most recent first). */
function takeFills(state: FifoState, qty: number): DeficitFill[] {
  const fills = state.deficitFills ?? [];
  const out: DeficitFill[] = [];
  let rest = qty;
  while (rest > EPS && fills.length > 0) {
    const last = fills[fills.length - 1]!;
    const take = Math.min(last.qty, rest);
    out.push({ qty: take, unitCost: last.unitCost });
    last.qty = roundQty(last.qty - take);
    rest = roundQty(rest - take);
    if (last.qty <= EPS) fills.pop();
  }
  return out;
}

/** Booked cost of `qty` deficit units (pro rata of `deficitValue`). */
function deficitBookedFor(state: FifoState, qty: number): number {
  if (!(state.deficitQty > EPS) || !(qty > EPS)) return 0;
  return roundMoney((state.deficitValue * Math.min(qty, state.deficitQty)) / state.deficitQty);
}

/** Fill `qty` units of the deficit; returns the booked cost released for them. */
function fillDeficit(state: FifoState, qty: number): number {
  const fill = Math.min(state.deficitQty, qty);
  if (!(fill > EPS)) return 0;
  const booked = deficitBookedFor(state, fill);
  state.deficitQty = roundQty(state.deficitQty - fill);
  state.deficitValue = state.deficitQty > EPS ? Math.max(0, roundMoney(state.deficitValue - booked)) : 0;
  return booked;
}

function sortLayers(layers: FifoLayer[]): void {
  layers.sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : a.seq - b.seq));
}

/** Parse a stored row (tolerant: unknown fields ignored, bad numbers dropped). */
export function fifoStateFromRow(row: Record<string, unknown> | null | undefined): FifoState | null {
  if (!row || typeof row !== "object" || !Array.isArray(row.layers)) return null;
  const layers: FifoLayer[] = [];
  for (const raw of row.layers as Array<Record<string, unknown>>) {
    const qty = Number(raw?.qty);
    const unitCost = Number(raw?.unitCost);
    if (!Number.isFinite(qty) || qty <= EPS || !Number.isFinite(unitCost) || unitCost < 0) continue;
    layers.push({
      id: String(raw.id ?? ""),
      qty,
      unitCost,
      at: String(raw.at ?? ""),
      ref: String(raw.ref ?? ""),
      source: String(raw.source ?? ""),
      origin: String(raw.origin ?? ""),
      seq: Number(raw.seq) || 0,
    });
  }
  sortLayers(layers);
  const deficitQty = Math.max(0, Number(row.deficitQty) || 0);
  const lastCost = Math.max(0, Number(row.lastCost) || 0);
  const storedDeficitValue = Number(row.deficitValue);
  return {
    layers,
    deficitQty,
    // Rows written before deficitValue existed: the deficit was booked at the last known cost.
    deficitValue:
      deficitQty > EPS
        ? Number.isFinite(storedDeficitValue) && storedDeficitValue >= 0
          ? storedDeficitValue
          : roundMoney(deficitQty * lastCost)
        : 0,
    lastCost,
    seq: Math.max(Number(row.seq) || 0, ...layers.map((l) => l.seq)),
    deficitFills: Array.isArray(row.deficitFills)
      ? (row.deficitFills as Array<Record<string, unknown>>)
          .map((f) => ({ qty: Number(f?.qty), unitCost: Number(f?.unitCost) }))
          .filter((f) => Number.isFinite(f.qty) && f.qty > EPS && Number.isFinite(f.unitCost) && f.unitCost >= 0)
          .slice(-MAX_DEFICIT_FILLS)
      : [],
  };
}

/** Units tracked by the layers (negative when in deficit). */
export function fifoQty(state: FifoState): number {
  return roundQty(state.layers.reduce((s, l) => s + l.qty, 0) - state.deficitQty);
}

/** Value of the units on hand at their actual layer cost (deficit not valued: stock ≤ 0). */
export function fifoValue(state: FifoState): number {
  return roundMoney(state.layers.reduce((s, l) => s + l.qty * l.unitCost, 0));
}

/** Count-surplus / adjustment-in cost: latest purchase layer, else last known cost, else fallback. */
export function latestCost(state: FifoState, fallback = 0): number {
  let best: FifoLayer | null = null;
  for (const l of state.layers) {
    if (l.origin !== "purchase") continue;
    if (!best || l.at > best.at || (l.at === best.at && l.seq > best.seq)) best = l;
  }
  if (best) return best.unitCost;
  if (state.lastCost > 0) return state.lastCost;
  return Math.max(0, fallback);
}

/**
 * Legacy stock without receipt history: one opening layer of the current quantity at the cost
 * already recorded (no invented cost). Negative stock seeds a deficit instead.
 */
export function seedFifoState(input: { itemId: string; quantity: number; recordedCost: number; at: string }): FifoState {
  const state = emptyFifoState();
  const cost = Math.max(0, Number(input.recordedCost) || 0);
  state.lastCost = cost;
  const qty = roundQty(Number(input.quantity) || 0);
  if (qty > EPS) {
    state.seq = 1;
    state.layers.push({
      id: `open-${input.itemId}`,
      qty,
      unitCost: cost,
      at: input.at,
      ref: "SALDO-AWAL-FIFO",
      source: "",
      origin: "opening",
      seq: 1,
    });
  } else if (qty < -EPS) {
    state.deficitQty = -qty;
    state.deficitValue = roundMoney(-qty * cost);
  }
  return state;
}

/**
 * Bring the layers in line with the master quantity (stock written outside the movement ledger,
 * e.g. an item created with a starting quantity). Extra units → layer at the latest cost;
 * missing units → taken from the oldest layers. Never journaled (it is not an economic event).
 */
export function trueUpFifo(state: FifoState, quantity: number, at: string, fallbackCost = 0): FifoState {
  const diff = roundQty((Number(quantity) || 0) - fifoQty(state));
  if (Math.abs(diff) <= EPS) return state;
  if (diff > 0) {
    return receiveFifo(state, {
      id: `trueup-${state.seq + 1}`,
      qty: diff,
      unitCost: latestCost(state, fallbackCost),
      at,
      ref: "SELARAS-STOK",
      source: "",
      origin: "trueup",
    }).state;
  }
  return issueFifo(state, -diff).state;
}

/**
 * Put units in: first fill a deficit (negative layer), then add a layer for the rest.
 * `deficitCorrection` = actual cost of the units that filled the deficit − cost already booked
 * for them (+ → more HPP, − → less HPP). 0 when there was no deficit.
 */
export function receiveFifo(
  state: FifoState,
  input: { id: string; qty: number; unitCost: number; at: string; ref: string; source: string; origin: string },
): { state: FifoState; value: number; deficitCorrection: number } {
  const next = cloneState(state);
  const qty = roundQty(Number(input.qty) || 0);
  const unitCost = Math.max(0, Number(input.unitCost) || 0);
  if (!(qty > EPS)) return { state: next, value: 0, deficitCorrection: 0 };
  let rest = qty;
  let deficitCorrection = 0;
  if (next.deficitQty > EPS) {
    const fill = Math.min(next.deficitQty, rest);
    const booked = fillDeficit(next, fill);
    deficitCorrection = roundMoney(fill * unitCost - booked);
    rememberFill(next, fill, unitCost);
    rest = roundQty(rest - fill);
  }
  if (rest > EPS) {
    next.seq += 1;
    next.layers.push({
      id: input.id,
      qty: rest,
      unitCost,
      at: input.at,
      ref: input.ref,
      source: input.source,
      origin: input.origin,
      seq: next.seq,
    });
    sortLayers(next.layers);
  }
  if (input.origin === "purchase" && unitCost > 0) next.lastCost = unitCost;
  return { state: next, value: roundMoney(qty * unitCost), deficitCorrection };
}

/** Take units out, oldest first (optionally a source's own layers first). */
export function issueFifo(
  state: FifoState,
  qtyIn: number,
  opts: { preferSource?: string } = {},
): { state: FifoState; draws: FifoDraw[]; cost: number } {
  const next = cloneState(state);
  let rest = roundQty(Number(qtyIn) || 0);
  const draws: FifoDraw[] = [];
  if (!(rest > EPS)) return { state: next, draws, cost: 0 };
  const order = [...next.layers];
  if (opts.preferSource) {
    order.sort((a, b) => Number(b.source === opts.preferSource) - Number(a.source === opts.preferSource));
  }
  for (const layer of order) {
    if (rest <= EPS) break;
    const take = Math.min(layer.qty, rest);
    if (take <= EPS) continue;
    layer.qty = roundQty(layer.qty - take);
    rest = roundQty(rest - take);
    draws.push({ ...layer, qty: take });
  }
  next.layers = next.layers.filter((l) => l.qty > EPS);
  if (rest > EPS) {
    // Negative stock: cost the shortfall at the last known cost and remember the deficit.
    const cost = latestCost(state);
    next.deficitQty = roundQty(next.deficitQty + rest);
    next.deficitValue = roundMoney(next.deficitValue + rest * cost);
    draws.push({
      id: DEFICIT_LAYER_ID,
      qty: rest,
      unitCost: cost,
      at: "",
      ref: "",
      source: "",
      origin: "deficit",
      seq: 0,
    });
  }
  const cost = roundMoney(draws.reduce((s, d) => s + d.qty * d.unitCost, 0));
  return { state: next, draws, cost };
}

/** Value of a list of draws. */
export function drawsValue(draws: FifoDraw[]): number {
  return roundMoney(draws.reduce((s, d) => s + d.qty * d.unitCost, 0));
}

/** A slice of draws (partial return): each draw scaled by `fraction` (0..1]. */
export function scaleDraws(draws: FifoDraw[], fraction: number): FifoDraw[] {
  const f = Math.max(0, Math.min(1, Number(fraction) || 0));
  if (f <= 0) return [];
  return draws
    .map((d) => ({ ...d, qty: roundQty(d.qty * f) }))
    .filter((d) => d.qty > EPS);
}

/**
 * Put drawn units back at their original cost: into the same layer when it still exists,
 * otherwise re-created at its original position.
 *
 * Negative stock (B4 edge case, same rule as a receipt):
 * - The sale's OWN deficit draws are reversed first: they cancel the deficit units they created,
 *   at the cost they were booked with. No correction (nothing was re-costed).
 * - Real units coming back (layer draws) then fill any deficit left by OTHER sales. Those units
 *   are what now covers the units sold below zero, so the deficit is re-costed at the returned
 *   units' actual cost: `deficitCorrection` = returned cost − cost booked for the filled units
 *   (+ → more HPP, − → less HPP), posted by the caller as a new journal like a receipt's.
 */
export function restoreFifo(
  state: FifoState,
  draws: FifoDraw[],
): { state: FifoState; value: number; deficitCorrection: number } {
  let next = cloneState(state);
  let value = 0;
  let deficitCorrection = 0;
  // Own deficit draws first, so this sale's real units never fill its own negative layer.
  const ordered = [
    ...draws.filter((d) => d.id === DEFICIT_LAYER_ID),
    ...draws.filter((d) => d.id !== DEFICIT_LAYER_ID),
  ];
  for (const draw of ordered) {
    const qty = roundQty(Number(draw.qty) || 0);
    if (!(qty > EPS)) continue;
    const unitCost = Math.max(0, Number(draw.unitCost) || 0);
    value += qty * unitCost;
    let rest = qty;
    if (next.deficitQty > EPS) {
      const fill = Math.min(next.deficitQty, rest);
      if (draw.id === DEFICIT_LAYER_ID) {
        // Exact reversal of this sale's own negative units at their booked cost.
        next.deficitQty = roundQty(next.deficitQty - fill);
        next.deficitValue = next.deficitQty > EPS ? Math.max(0, roundMoney(next.deficitValue - fill * unitCost)) : 0;
      } else {
        const booked = fillDeficit(next, fill);
        deficitCorrection += fill * unitCost - booked;
        rememberFill(next, fill, unitCost);
      }
      rest = roundQty(rest - fill);
    }
    if (rest <= EPS) continue;
    if (draw.id === DEFICIT_LAYER_ID) {
      // This sale's negative units were covered meanwhile and re-costed at the covering cost (a
      // correction was posted then). They come back at that cost, and the correction is undone
      // for them: booked (this sale's reversal) − covering cost.
      for (const fill of takeFills(next, rest)) {
        next = receiveFifo(next, {
          id: `return-${next.seq + 1}`,
          qty: fill.qty,
          unitCost: fill.unitCost,
          at: new Date(0).toISOString(),
          ref: "",
          source: "",
          origin: "return",
        }).state;
        deficitCorrection += fill.qty * (unitCost - fill.unitCost);
        rest = roundQty(rest - fill.qty);
      }
      if (rest <= EPS) continue;
      next = receiveFifo(next, {
        id: `return-${next.seq + 1}`,
        qty: rest,
        unitCost: draw.unitCost,
        at: new Date(0).toISOString(),
        ref: "",
        source: "",
        origin: "return",
      }).state;
      continue;
    }
    const existing = next.layers.find((l) => l.id === draw.id && l.unitCost === draw.unitCost);
    if (existing) {
      existing.qty = roundQty(existing.qty + rest);
    } else {
      next.layers.push({
        id: draw.id,
        qty: rest,
        unitCost: draw.unitCost,
        at: draw.at,
        ref: draw.ref,
        source: draw.source,
        origin: draw.origin,
        seq: draw.seq,
      });
      sortLayers(next.layers);
    }
  }
  return { state: next, value: roundMoney(value), deficitCorrection: roundMoney(deficitCorrection) };
}

/** Stored row (collection `valuations`, id `fifo_<itemId>`); qty/value are read by UI and reports. */
export function fifoRowFields(itemId: string, state: FifoState): Record<string, unknown> {
  return {
    _kind: FIFO_KIND,
    itemId,
    layers: state.layers,
    deficitQty: state.deficitQty,
    deficitValue: state.deficitValue,
    lastCost: state.lastCost,
    seq: state.seq,
    deficitFills: state.deficitFills ?? [],
    qty: fifoQty(state),
    value: fifoValue(state),
  };
}

export function fifoRowId(itemId: string): string {
  return `fifo_${itemId}`;
}
