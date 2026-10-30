/**
 * Jembatan master party ↔ modul keuangan / loyalti.
 * Sumber kebenaran:
 * - Pemasok: Manajemen Vendor (procurement)
 * - Pelanggan bisnis: Manajemen Pelanggan (sales)
 * - Member POS: loyalti retail — wajib juga ada di Manajemen Pelanggan
 * AP/AR menyimpan salinan ringan untuk FK tagihan; selalu disinkron dari master.
 */

import {
  createApVendor,
  loadApStore,
  persistApStore,
  type ApStore,
  type ApVendor,
} from "@/lib/ap-store"
import {
  createArCustomer,
  loadArStore,
  persistArStore,
  type ArCustomer,
  type ArStore,
} from "@/lib/ar-store"
import {
  createCustomer,
  loadCustomerStore,
  persistCustomerStore,
  type Customer,
  type CustomerStore,
} from "@/lib/customer-store"
import {
  createVendor,
  loadVendorStore,
  persistVendorStore,
  type Vendor,
  type VendorStore,
} from "@/lib/vendor-store"
import { loadMembers, type Member } from "@/lib/member-store"

function norm(value: string): string {
  return value.trim().toLowerCase()
}

function phonesEqual(a: string, b: string): boolean {
  const da = a.replace(/\D/g, "")
  const db = b.replace(/\D/g, "")
  if (!da || !db) return false
  return da === db || da.endsWith(db) || db.endsWith(da)
}

/* ─── Vendor master ↔ AP ─── */

export function findApVendorForMaster(
  store: ApStore,
  master: Pick<Vendor, "name" | "email">,
): ApVendor | undefined {
  const name = norm(master.name)
  return (
    store.vendors.find((v) => norm(v.name) === name) ??
    (master.email
      ? store.vendors.find((v) => norm(v.email || "") === norm(master.email!))
      : undefined)
  )
}

export function ensureApVendorFromMaster(
  master: Vendor,
  apStore = loadApStore(),
): { store: ApStore; vendor: ApVendor; created: boolean } {
  const existing = findApVendorForMaster(apStore, master)
  if (existing) {
    let next = apStore
    if (
      (!existing.email && master.email) ||
      (!existing.company && master.name)
    ) {
      next = {
        ...apStore,
        vendors: apStore.vendors.map((v) =>
          v.id === existing.id
            ? {
                ...v,
                email: v.email || master.email || undefined,
                company: v.company || master.name,
              }
            : v,
        ),
      }
      persistApStore(next)
      return {
        store: next,
        vendor: next.vendors.find((v) => v.id === existing.id)!,
        created: false,
      }
    }
    return { store: apStore, vendor: existing, created: false }
  }
  const vendor = createApVendor({
    name: master.name,
    email: master.email || undefined,
    company: master.name,
    status: master.status === "blacklisted" || master.status === "on-hold" ? "inactive" : "active",
  })
  const store: ApStore = {
    ...apStore,
    vendors: [vendor, ...apStore.vendors],
  }
  persistApStore(store)
  return { store, vendor, created: true }
}

export function ensureMasterVendorFromAp(
  apVendor: ApVendor,
  vendorStore = loadVendorStore(),
): { store: VendorStore; vendor: Vendor; created: boolean } {
  const existing = vendorStore.vendors.find(
    (v) =>
      norm(v.name) === norm(apVendor.name) ||
      (apVendor.company && norm(v.name) === norm(apVendor.company)),
  )
  if (existing) return { store: vendorStore, vendor: existing, created: false }

  const created = createVendor(vendorStore, {
    name: apVendor.name.trim() || apVendor.company || "Pemasok",
    category: "General Trading",
    email: apVendor.email,
    paymentTerms: "NET 30",
    status: apVendor.status === "inactive" ? "on-hold" : "active",
  })
  if ("error" in created) {
    // Nama bentrok — kembalikan yang ada
    const again = vendorStore.vendors.find((v) => norm(v.name) === norm(apVendor.name))
    if (again) return { store: vendorStore, vendor: again, created: false }
    throw new Error(created.error)
  }
  const store: VendorStore = { vendors: [created, ...vendorStore.vendors] }
  persistVendorStore(store)
  return { store, vendor: created, created: true }
}

/** Sinkron dua arah: master → AP, AP orphan → master. */
export function syncVendorsWithAccountsPayable(): {
  ap: ApStore
  vendors: VendorStore
  linked: number
} {
  let vendorStore = loadVendorStore()
  let apStore = loadApStore()
  let linked = 0

  for (const master of vendorStore.vendors) {
    const before = apStore.vendors.length
    const result = ensureApVendorFromMaster(master, apStore)
    apStore = result.store
    if (result.created || apStore.vendors.length !== before) linked += 1
  }

  for (const apVendor of apStore.vendors) {
    const result = ensureMasterVendorFromAp(apVendor, vendorStore)
    vendorStore = result.store
    if (result.created) linked += 1
  }

  return { ap: apStore, vendors: vendorStore, linked }
}

/* ─── Customer master ↔ AR ─── */

export function findArCustomerForMaster(
  store: ArStore,
  master: Pick<Customer, "name" | "email" | "phone">,
): ArCustomer | undefined {
  const name = norm(master.name)
  return (
    store.customers.find((c) => norm(c.name) === name) ??
    store.customers.find(
      (c) => master.email && norm(c.email || "") === norm(master.email),
    ) ??
    (master.phone
      ? store.customers.find((c) =>
          phonesEqual(c.company || "", master.phone) ||
          phonesEqual(c.name, master.phone),
        )
      : undefined)
  )
}

export function ensureArCustomerFromMaster(
  master: Customer,
  arStore = loadArStore(),
): { store: ArStore; customer: ArCustomer; created: boolean } {
  const existing = findArCustomerForMaster(arStore, master)
  if (existing) {
    let next = arStore
    if ((!existing.email && master.email) || (!existing.company && master.name)) {
      next = {
        ...arStore,
        customers: arStore.customers.map((c) =>
          c.id === existing.id
            ? {
                ...c,
                email: c.email || master.email || undefined,
                company: c.company || master.name,
              }
            : c,
        ),
      }
      persistArStore(next)
      return {
        store: next,
        customer: next.customers.find((c) => c.id === existing.id)!,
        created: false,
      }
    }
    return { store: arStore, customer: existing, created: false }
  }
  const customer = createArCustomer({
    name: master.name,
    email: master.email || undefined,
    company: master.name,
    status: master.status === "active" ? "active" : "inactive",
  })
  const store: ArStore = {
    ...arStore,
    customers: [customer, ...arStore.customers],
  }
  persistArStore(store)
  return { store, customer, created: true }
}

export function ensureMasterCustomerFromAr(
  arCustomer: ArCustomer,
  customerStore = loadCustomerStore(),
): { store: CustomerStore; customer: Customer; created: boolean } {
  const existing = customerStore.customers.find(
    (c) =>
      norm(c.name) === norm(arCustomer.name) ||
      (arCustomer.company && norm(c.name) === norm(arCustomer.company)),
  )
  if (existing) return { store: customerStore, customer: existing, created: false }

  const created = createCustomer(customerStore, {
    name: arCustomer.name.trim() || arCustomer.company || "Pelanggan",
    type: "retail",
    email: arCustomer.email,
    paymentTerms: "NET 30",
    status: arCustomer.status === "inactive" ? "inactive" : "active",
  })
  if ("error" in created) {
    const again = customerStore.customers.find((c) => norm(c.name) === norm(arCustomer.name))
    if (again) return { store: customerStore, customer: again, created: false }
    throw new Error(created.error)
  }
  const store: CustomerStore = { customers: [created, ...customerStore.customers] }
  persistCustomerStore(store)
  return { store, customer: created, created: true }
}

export function syncCustomersWithAccountsReceivable(): {
  ar: ArStore
  customers: CustomerStore
  linked: number
} {
  let customerStore = loadCustomerStore()
  let arStore = loadArStore()
  let linked = 0

  for (const master of customerStore.customers) {
    const result = ensureArCustomerFromMaster(master, arStore)
    arStore = result.store
    if (result.created) linked += 1
  }

  for (const arCustomer of arStore.customers) {
    const result = ensureMasterCustomerFromAr(arCustomer, customerStore)
    customerStore = result.store
    if (result.created) linked += 1
  }

  return { ar: arStore, customers: customerStore, linked }
}

/* ─── Member POS ↔ Customer master ─── */

export function findCustomerForMember(
  store: CustomerStore,
  member: Member,
): Customer | undefined {
  const byPhone = store.customers.find((c) => phonesEqual(c.phone, member.phone))
  if (byPhone) return byPhone
  const byTag = store.customers.find((c) =>
    c.tags.some((t) => t === `member:${member.id}` || t === member.code),
  )
  if (byTag) return byTag
  return store.customers.find((c) => norm(c.name) === norm(member.name))
}

/** Pastikan member POS ada di Manajemen Pelanggan (tipe eceran). */
export function ensureCustomerFromMember(
  member: Member,
  customerStore = loadCustomerStore(),
): { store: CustomerStore; customer: Customer; created: boolean } {
  const existing = findCustomerForMember(customerStore, member)
  if (existing) {
    const needsPhone = !existing.phone && member.phone
    const needsEmail = !existing.email && member.email
    const needsTag = !existing.tags.includes(`member:${member.id}`)
    if (!needsPhone && !needsEmail && !needsTag) {
      return { store: customerStore, customer: existing, created: false }
    }
    const store: CustomerStore = {
      customers: customerStore.customers.map((c) =>
        c.id === existing.id
          ? {
              ...c,
              phone: c.phone || member.phone,
              email: c.email || member.email,
              tags: needsTag
                ? Array.from(new Set([...c.tags, "pos-member", `member:${member.id}`, member.code]))
                : c.tags,
              updatedAt: new Date().toISOString(),
            }
          : c,
      ),
    }
    persistCustomerStore(store)
    return {
      store,
      customer: store.customers.find((c) => c.id === existing.id)!,
      created: false,
    }
  }

  const created = createCustomer(customerStore, {
    name: member.name.trim(),
    type: "retail",
    contactPerson: member.name.trim(),
    phone: member.phone,
    email: member.email,
    paymentTerms: "COD",
    status: member.status === "active" ? "active" : "inactive",
    tags: ["pos-member", `member:${member.id}`, member.code],
    notes: `Disinkron dari Member POS ${member.code}`,
  })
  if ("error" in created) {
    // Nama bentrok — tautkan ke pelanggan yang sudah ada
    const again = customerStore.customers.find((c) => norm(c.name) === norm(member.name))
    if (again) {
      const store: CustomerStore = {
        customers: customerStore.customers.map((c) =>
          c.id === again.id
            ? {
                ...c,
                phone: c.phone || member.phone,
                email: c.email || member.email,
                tags: Array.from(
                  new Set([...c.tags, "pos-member", `member:${member.id}`, member.code]),
                ),
                updatedAt: new Date().toISOString(),
              }
            : c,
        ),
      }
      persistCustomerStore(store)
      return {
        store,
        customer: store.customers.find((c) => c.id === again.id)!,
        created: false,
      }
    }
    throw new Error(created.error)
  }
  const store: CustomerStore = { customers: [created, ...customerStore.customers] }
  persistCustomerStore(store)
  // Juga pastikan ada di AR agar piutang bisa memilih pelanggan yang sama.
  ensureArCustomerFromMaster(created)
  return { store, customer: created, created: true }
}

export function syncCustomersFromMembers(
  members: Member[] = loadMembers(),
): { customers: CustomerStore; created: number } {
  let customerStore = loadCustomerStore()
  let created = 0
  for (const member of members) {
    const result = ensureCustomerFromMember(member, customerStore)
    customerStore = result.store
    if (result.created) created += 1
  }
  return { customers: customerStore, created }
}

/** Satu kali sinkron penuh untuk halaman terkait party. */
export function syncAllPartyMasters(): {
  vendorsLinked: number
  customersLinked: number
  membersLinked: number
} {
  const vendors = syncVendorsWithAccountsPayable()
  const fromMembers = syncCustomersFromMembers()
  const customers = syncCustomersWithAccountsReceivable()
  return {
    vendorsLinked: vendors.linked,
    customersLinked: customers.linked,
    membersLinked: fromMembers.created,
  }
}
