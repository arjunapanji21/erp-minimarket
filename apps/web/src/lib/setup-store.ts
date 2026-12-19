/**
 * First-run setup — deteksi DB/instalasi fresh & terapkan hasil wizard.
 */

import { createAuthAccount, hasAnyAuthAccount } from "@/lib/auth-accounts"
import { validateOwner, validateStoreName } from "@/lib/setup-validation"
import { setSession } from "@/lib/auth"
import { saveCompanyProfile } from "@/lib/company-info"
import { createOutlet } from "@/lib/outlets-store"
import { syncStorageKeyToNest } from "@/lib/business-collections"
import { recordAudit } from "@/lib/audit-store"
import { ensureTrialStarted } from "@/lib/licensing/entitlements"
import {
  isBrowserServerOnly,
  isLanSlaveDevice,
  loadLanDeviceToken,
} from "@/lib/lan-role-store"
import { businessDate } from "@/lib/business-day"
import { seedAndPersistStandardChartOfAccounts } from "@/lib/gl-standard-coa"
import { configureAutorun } from "@/lib/desktop-prefs"

export const SETUP_COMPLETED_KEY = "starter.setup.completed"
export const TEAM_STORAGE_KEY = "starter.team"

export type SetupWizardInput = {
  companyName: string
  companyPhone?: string
  companyAddress?: string
  ownerName: string
  ownerEmail: string
  password: string
  outletName?: string
  /** Default true: siapkan bagan akun standard minimarket agar POS/pembelian bisa jurnal otomatis. */
  seedStandardCoa?: boolean
  /**
   * Default true (desktop): jalankan aplikasi saat login Windows/macOS.
   * Master → sidecar API hidup di background/tray agar slave bisa sync tanpa login UI.
   */
  autorun?: boolean
}

export function isSetupCompleted(): boolean {
  try {
    return localStorage.getItem(SETUP_COMPLETED_KEY) === "1"
  } catch {
    return false
  }
}

/** True bila belum ada akun pemilik — wizard wajib sebelum login. */
export function needsSetup(): boolean {
  // Browser server-only: cukup login (tanpa pairing), bukan wizard EXE (ADR-014).
  if (isBrowserServerOnly()) return false
  // Slave yang sudah pair (atau ditandai selesai) → login akun master, bukan wizard owner.
  if (isLanSlaveDevice()) {
    if (isSetupCompleted()) return false
    if (loadLanDeviceToken()) return false
    // Belum pair: tetap butuh wizard mode slave (bukan create owner).
    return true
  }
  if (isSetupCompleted() && hasAnyAuthAccount()) return false
  return !hasAnyAuthAccount()
}

/** Tandai instalasi slave selesai tanpa membuat akun owner lokal. */
export function markSlaveSetupCompleted(autorun = true): void {
  localStorage.setItem(SETUP_COMPLETED_KEY, "1")
  void configureAutorun(autorun !== false)
}

function writeOwnerTeamMember(input: {
  id: string
  name: string
  email: string
}): void {
  const username =
    input.email.split("@")[0]?.replace(/[^a-z0-9]/gi, "") || "owner"
  const member = {
    id: input.id,
    username: username.toLowerCase(),
    name: input.name,
    email: input.email,
    phone: "—",
    role: "superadmin",
    status: "active",
    joinedAt: businessDate(new Date()),
  }
  let existing: unknown[] = []
  try {
    const raw = localStorage.getItem(TEAM_STORAGE_KEY)
    if (raw) {
      const parsed = JSON.parse(raw) as unknown
      if (Array.isArray(parsed)) existing = parsed
    }
  } catch {
    existing = []
  }
  const next = [
    member,
    ...existing.filter(
      (row) =>
        !(
          row &&
          typeof row === "object" &&
          "id" in row &&
          (row as { id: string }).id === member.id
        ),
    ),
  ]
  localStorage.setItem(TEAM_STORAGE_KEY, JSON.stringify(next))
  syncStorageKeyToNest(TEAM_STORAGE_KEY, next)
}

export async function completeSetup(input: SetupWizardInput): Promise<void> {
  const companyName = input.companyName.trim()
  const nameError = validateStoreName(companyName)
  if (nameError) throw new Error(nameError)
  const ownerErrors = validateOwner({
    ownerName: input.ownerName,
    ownerEmail: input.ownerEmail,
    password: input.password,
    password2: input.password,
  })
  const firstOwnerError = Object.values(ownerErrors)[0]
  if (firstOwnerError) throw new Error(firstOwnerError)

  ensureTrialStarted()

  const ownerUsername =
    input.ownerEmail.split("@")[0]?.replace(/[^a-z0-9._-]/gi, "").toLowerCase() ||
    "owner"
  const account = await createAuthAccount({
    email: input.ownerEmail,
    username: ownerUsername,
    name: input.ownerName,
    password: input.password,
    role: "superadmin",
  })

  saveCompanyProfile({
    legalName: companyName,
    tradingName: companyName,
    taxId: "",
    email: account.email,
    phone: (input.companyPhone ?? "").trim(),
    ownerWhatsapp: "",
    address: (input.companyAddress ?? "").trim(),
    website: "",
  })

  writeOwnerTeamMember({
    id: account.id,
    name: account.name,
    email: account.email,
  })

  const outletName = (input.outletName ?? companyName).trim()
  if (outletName) {
    createOutlet({
      name: outletName,
      description: "Outlet utama",
      kind: "store",
    })
  }

  localStorage.setItem(SETUP_COMPLETED_KEY, "1")

  const seedCoa = input.seedStandardCoa !== false
  if (seedCoa) {
    seedAndPersistStandardChartOfAccounts("if-empty")
  }

  const autorun = input.autorun !== false
  await configureAutorun(autorun)

  setSession({ email: account.email, name: account.name, role: account.role })
  recordAudit({
    action: "activate",
    module: "Setup",
    entity: `Owner ${account.email}`,
    details: `First-run setup completed for ${companyName}${seedCoa ? " · COA standard seeded" : ""}${autorun ? " · autorun on" : " · autorun off"}.`,
  })
}
