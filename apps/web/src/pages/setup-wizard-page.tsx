import { useState, type FormEvent } from "react"
import { Navigate, useNavigate } from "react-router-dom"
import { Loader2Icon, ArrowRightIcon, ArrowLeftIcon, CheckIcon } from "lucide-react"
import { toast } from "sonner"
import { AppLogo } from "@/components/app-logo"
import { PasswordInput } from "@/components/password-input"
import { SiteCredit } from "@/components/site-credit"
import { Button } from "@starter/ui/button"
import { Input } from "@starter/ui/input"
import { Label } from "@starter/ui/label"
import { isAuthenticated } from "@/lib/auth"
import { refreshAuthAccountsFromMaster } from "@/lib/auth-accounts"
import {
  loadLanMasterHost,
  pairWithMaster,
  persistLanMasterHost,
  activateMasterRole,
} from "@/lib/lan-role-store"
import {
  completeSetup,
  markSlaveSetupCompleted,
  needsSetup,
} from "@/lib/setup-store"
import { validateOwner, validateStoreName } from "@/lib/setup-validation"
import { useTx } from "@/lib/i18n"
import { cn } from "@/lib/utils"

type DeviceMode = "choose" | "master" | "slave"
type Step = 1 | 2 | 3

const chromeField =
  "border-white/25 bg-white/10 text-primary-foreground placeholder:text-primary-foreground/50 focus-visible:border-white/50 focus-visible:ring-white/25"

function FieldError({ message }: { message?: string }) {
  if (!message) return null
  return (
    <p role="alert" data-testid="setup-field-error" className="text-xs font-medium text-amber-200">
      {message}
    </p>
  )
}

export function SetupWizardPage() {
  const tx = useTx()
  const navigate = useNavigate()
  const [mode, setMode] = useState<DeviceMode>("choose")
  const [step, setStep] = useState<Step>(1)
  const [busy, setBusy] = useState(false)

  const [companyName, setCompanyName] = useState("")
  // E04: pesan validasi per kolom — dibersihkan saat pindah langkah.
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [companyPhone, setCompanyPhone] = useState("")
  const [companyAddress, setCompanyAddress] = useState("")
  const [ownerName, setOwnerName] = useState("")
  const [ownerEmail, setOwnerEmail] = useState("")
  const [password, setPassword] = useState("")
  const [password2, setPassword2] = useState("")
  const [outletName, setOutletName] = useState("")
  const [seedStandardCoa, setSeedStandardCoa] = useState(true)
  /** Default true: buka aplikasi otomatis saat PC menyala / user login OS. */
  const [autorun, setAutorun] = useState(true)

  const [masterHost, setMasterHost] = useState(() => loadLanMasterHost())
  const [pairingCode, setPairingCode] = useState("")
  const [deviceName, setDeviceName] = useState("Kasir")

  if (!needsSetup()) {
    if (isAuthenticated()) return <Navigate to="/dashboard" replace />
    return <Navigate to="/login" replace />
  }

  function changeStep(next: Step) {
    setErrors({})
    toast.dismiss()
    setStep(next)
  }

  function goNext() {
    if (step === 1) {
      const nameError = validateStoreName(companyName)
      if (nameError) {
        setErrors({ companyName: nameError })
        return
      }
      if (!outletName.trim()) setOutletName(companyName.trim())
      changeStep(2)
      return
    }
    if (step === 2) {
      const ownerErrors = validateOwner({ ownerName, ownerEmail, password, password2 })
      if (Object.keys(ownerErrors).length > 0) {
        setErrors(ownerErrors as Record<string, string>)
        return
      }
      changeStep(3)
    }
  }

  async function onFinishMaster(event: FormEvent) {
    event.preventDefault()
    if (busy) return
    setBusy(true)
    try {
      persistLanMasterHost("")
      // B09: sidecar baru dinyalakan setelah peran Master dipilih.
      const ready = await activateMasterRole()
      if (!ready) {
        toast.warning(
          tx(
            "Local server is still starting; data will sync once it is ready.",
            "Server lokal masih menyala; data akan tersinkron setelah siap.",
          ),
        )
      }
      await completeSetup({
        companyName,
        companyPhone,
        companyAddress,
        ownerName,
        ownerEmail,
        password,
        outletName: outletName.trim() || companyName,
        seedStandardCoa,
        autorun,
      })
      toast.success(tx("Setup complete. Welcome!", "Setup selesai. Selamat datang!"))
      navigate("/dashboard", { replace: true })
    } catch (error) {
      toast.error(error instanceof Error ? error.message : tx("Setup failed", "Setup gagal"))
    } finally {
      setBusy(false)
    }
  }

  async function onFinishSlave(event: FormEvent) {
    event.preventDefault()
    if (busy) return
    const host = masterHost.trim()
    const code = pairingCode.trim()
    if (!host) {
      toast.error(tx("Enter master IP / host.", "Masukkan IP / host master."))
      return
    }
    if (!/^\d{8}$/.test(code)) {
      toast.error(tx("Enter the 8-digit pairing code.", "Masukkan kode pairing 8 digit."))
      return
    }
    setBusy(true)
    try {
      if (!persistLanMasterHost(host)) {
        throw new Error(tx("Could not save master host", "Gagal menyimpan host master"))
      }
      await pairWithMaster({ code, name: deviceName.trim() || "Kasir" })
      await refreshAuthAccountsFromMaster()
      markSlaveSetupCompleted(autorun)
      toast.success(
        tx(
          "Paired with master. Sign in with a master account.",
          "Terpasang ke master. Masuk dengan akun dari master.",
        ),
      )
      navigate("/login", { replace: true })
    } catch (error) {
      toast.error(error instanceof Error ? error.message : tx("Pairing failed", "Pairing gagal"))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="min-h-svh bg-[var(--root-background)] text-primary-foreground">
      <div className="mx-auto flex min-h-svh w-full max-w-lg flex-col justify-center px-6 py-10">
        <div className="mb-8 flex items-center justify-center gap-2">
          <AppLogo className="size-8 rounded-md" alt="" decorative />
          <h1 className="text-xl font-medium">LUNAKERAS ERP - POS &amp; Back Office</h1>
        </div>

        {mode === "choose" ? (
          <div className="space-y-6">
            <div className="space-y-1 text-center">
              <h2 className="text-lg font-semibold tracking-tight">
                {tx("How will this PC be used?", "Bagaimana PC ini dipakai?")}
              </h2>
              <p className="text-sm text-primary-foreground/70">
                {tx(
                  "Master holds the database. Cashier PCs join as slaves over LAN.",
                  "Master menyimpan database. PC kasir bergabung sebagai slave di LAN.",
                )}
              </p>
            </div>
            <div className="grid gap-3">
              <Button
                type="button"
                className="h-auto flex-col items-start gap-1 bg-white px-4 py-4 text-left text-[var(--root-background)] hover:bg-white/90"
                onClick={() => setMode("master")}
              >
                <span className="font-semibold">
                  {tx("Master (main store PC)", "Master (PC toko utama)")}
                </span>
                <span className="text-xs font-normal opacity-80">
                  {tx(
                    "Create owner account and run Nest + SQLite here.",
                    "Buat akun pemilik dan jalankan Nest + SQLite di sini.",
                  )}
                </span>
              </Button>
              <Button
                type="button"
                variant="outline"
                className="h-auto flex-col items-start gap-1 border-white/25 bg-white/10 px-4 py-4 text-left text-primary-foreground hover:bg-white/20 hover:text-primary-foreground"
                onClick={() => setMode("slave")}
              >
                <span className="font-semibold">
                  {tx("Slave (cashier PC)", "Slave (PC kasir)")}
                </span>
                <span className="text-xs font-normal opacity-80">
                  {tx(
                    "Enter master IP and pairing code — no local owner setup.",
                    "Isi IP master dan kode pairing — tanpa setup pemilik lokal.",
                  )}
                </span>
              </Button>
            </div>
            <SiteCredit tone="chrome" className="pt-4" />
          </div>
        ) : null}

        {mode === "slave" ? (
          <form className="mt-2 grid gap-3" onSubmit={(e) => void onFinishSlave(e)}>
            <div className="space-y-1 text-center">
              <h2 className="text-lg font-semibold tracking-tight">
                {tx("Join LAN master", "Gabung ke master LAN")}
              </h2>
              <p className="text-sm text-primary-foreground/70">
                {tx(
                  "Ask the master PC for its LAN IP and a one-time pairing code (Settings → LAN Role → Create one-time code, valid 10 minutes).",
                  "Minta IP LAN dan kode pairing sekali pakai dari PC master (Pengaturan → Peran LAN → Buat kode pairing, berlaku 10 menit).",
                )}
              </p>
            </div>
            <div className="grid gap-2">
              <Label className="text-primary-foreground">
                {tx("Master IP / host", "IP / host master")}
              </Label>
              <Input
                value={masterHost}
                onChange={(e) => setMasterHost(e.target.value)}
                className={chromeField}
                placeholder="192.168.1.10"
                required
                autoFocus
              />
            </div>
            <div className="grid gap-2">
              <Label className="text-primary-foreground">
                {tx("Pairing code", "Kode pairing")}
              </Label>
              <Input
                value={pairingCode}
                onChange={(e) => setPairingCode(e.target.value.replace(/\D/g, "").slice(0, 8))}
                className={chromeField}
                inputMode="numeric"
                maxLength={8}
                placeholder="12345678"
                required
              />
            </div>
            <div className="grid gap-2">
              <Label className="text-primary-foreground">
                {tx("This device name", "Nama perangkat ini")}
              </Label>
              <Input
                value={deviceName}
                onChange={(e) => setDeviceName(e.target.value)}
                className={chromeField}
                placeholder="Kasir 2"
              />
            </div>
            <label
              className="mt-2 flex cursor-pointer items-start gap-3 rounded-lg border border-white/20 bg-white/10 px-3 py-3"
              data-testid="setup-autorun-slave"
            >
              <input
                type="checkbox"
                className="mt-1 size-4 accent-white"
                checked={autorun}
                onChange={(e) => setAutorun(e.target.checked)}
              />
              <span className="grid gap-0.5 text-sm">
                <span className="font-medium text-primary-foreground">
                  {tx("Start app when PC starts", "Jalankan aplikasi saat PC menyala")}
                </span>
                <span className="text-xs text-primary-foreground/70">
                  {tx(
                    "Recommended. Opens LUNAKERAS automatically after Windows/macOS login (can run in tray).",
                    "Disarankan. Membuka LUNAKERAS otomatis setelah login Windows/macOS (bisa di tray).",
                  )}
                </span>
              </span>
            </label>
            <div className="mt-4 flex gap-2">
              <Button
                type="button"
                variant="outline"
                className="border-white/25 bg-white/10 text-primary-foreground hover:bg-white/20 hover:text-primary-foreground"
                disabled={busy}
                onClick={() => setMode("choose")}
              >
                <ArrowLeftIcon />
                {tx("Back", "Kembali")}
              </Button>
              <Button
                type="submit"
                className="flex-1 bg-white text-[var(--root-background)] hover:bg-white/90"
                disabled={busy}
              >
                {busy ? <Loader2Icon className="animate-spin" /> : <CheckIcon />}
                {tx("Pair & continue to login", "Pasangkan & lanjut login")}
              </Button>
            </div>
            <SiteCredit tone="chrome" className="pt-8" />
          </form>
        ) : null}

        {mode === "master" ? (
          <>
            <div className="mb-6 flex items-center justify-center gap-2">
              {([1, 2, 3] as Step[]).map((n) => (
                <div
                  key={n}
                  className={cn(
                    "flex size-8 items-center justify-center rounded-full text-sm font-medium",
                    step === n
                      ? "bg-white text-[var(--root-background)]"
                      : step > n
                        ? "bg-white/30 text-primary-foreground"
                        : "bg-white/10 text-primary-foreground/60",
                  )}
                  aria-current={step === n ? "step" : undefined}
                >
                  {step > n ? <CheckIcon className="size-4" /> : n}
                </div>
              ))}
            </div>
            <div className="-mt-4 mb-6 flex items-center justify-center gap-2 text-[11px] text-primary-foreground/70">
              {[tx("Store", "Toko"), tx("Owner", "Pemilik"), tx("Outlet", "Outlet")].map((label, i) => (
                <span key={label} className={cn("w-16 text-center", step === i + 1 && "font-semibold text-primary-foreground")}>
                  {label}
                </span>
              ))}
            </div>

            <div className="space-y-1 text-center">
              <h2 className="text-lg font-semibold tracking-tight">
                {step === 1 && tx("Your store", "Toko Anda")}
                {step === 2 && tx("Owner account", "Akun pemilik")}
                {step === 3 && tx("First outlet", "Outlet pertama")}
              </h2>
              <p className="text-sm text-primary-foreground/70">
                {step === 1 &&
                  tx(
                    "Database is empty. Set up your business to get started.",
                    "Database masih kosong. Atur usaha Anda untuk memulai.",
                  )}
                {step === 2 &&
                  tx(
                    "This account can manage settings, team, and all modules.",
                    "Akun ini dapat mengelola pengaturan, tim, dan semua modul.",
                  )}
                {step === 3 &&
                  tx(
                    "Create your main location. You can add more later.",
                    "Buat lokasi utama. Anda bisa menambah lagi nanti.",
                  )}
              </p>
            </div>

            <form noValidate
              className="mt-6 grid gap-3"
              onSubmit={(e) => {
                e.preventDefault()
                if (step < 3) goNext()
                else void onFinishMaster(e)
              }}
            >
              {step === 1 && (
                <>
                  <div className="grid gap-2">
                    <Label className="text-primary-foreground">
                      {tx("Store name", "Nama usaha")}
                    </Label>
                    <Input
                      value={companyName}
                      onChange={(e) => setCompanyName(e.target.value)}
                      placeholder={tx("e.g. Toko Berkah Jaya", "mis. Toko Berkah Jaya")}
                      aria-invalid={errors.companyName ? true : undefined}
                      className={chromeField}
                      required
                      autoFocus
                    />
                    <FieldError message={errors.companyName} />
                  </div>
                  <div className="grid gap-2">
                    <Label className="text-primary-foreground">
                      {tx("Phone (optional)", "Telepon (opsional)")}
                    </Label>
                    <Input
                      value={companyPhone}
                      onChange={(e) => setCompanyPhone(e.target.value)}
                      className={chromeField}
                      placeholder="08…"
                    />
                  </div>
                  <div className="grid gap-2">
                    <Label className="text-primary-foreground">
                      {tx("Address (optional)", "Alamat (opsional)")}
                    </Label>
                    <Input
                      value={companyAddress}
                      onChange={(e) => setCompanyAddress(e.target.value)}
                      className={chromeField}
                    />
                  </div>
                </>
              )}

              {step === 2 && (
                <>
                  <div className="grid gap-2">
                    <Label className="text-primary-foreground">{tx("Full name", "Nama lengkap")}</Label>
                    <Input
                      value={ownerName}
                      onChange={(e) => setOwnerName(e.target.value)}
                      className={chromeField}
                      required
                      autoFocus
                    />
                    <FieldError message={errors.ownerName} />
                  </div>
                  <div className="grid gap-2">
                    <Label className="text-primary-foreground">Email</Label>
                    <Input
                      type="email"
                      value={ownerEmail}
                      onChange={(e) => setOwnerEmail(e.target.value)}
                      className={chromeField}
                      placeholder="nama@toko.com"
                      required
                      autoComplete="username"
                    />
                    <FieldError message={errors.ownerEmail} />
                  </div>
                  <div className="grid gap-2">
                    <Label className="text-primary-foreground">{tx("Password", "Kata sandi")}</Label>
                    <PasswordInput
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      className={chromeField}
                      required
                      autoComplete="new-password"
                      placeholder="••••••••"
                    />
                    <FieldError message={errors.password} />
                  </div>
                  <div className="grid gap-2">
                    <Label className="text-primary-foreground">
                      {tx("Confirm password", "Ulangi kata sandi")}
                    </Label>
                    <PasswordInput
                      value={password2}
                      onChange={(e) => setPassword2(e.target.value)}
                      className={chromeField}
                      required
                      autoComplete="new-password"
                      placeholder="••••••••"
                    />
                    <FieldError message={errors.password2} />
                  </div>
                </>
              )}

              {step === 3 && (
                <>
                  <div className="grid gap-2">
                    <Label className="text-primary-foreground">{tx("Outlet name", "Nama outlet")}</Label>
                    <Input
                      value={outletName}
                      onChange={(e) => setOutletName(e.target.value)}
                      className={chromeField}
                      required
                      autoFocus
                    />
                  </div>
                  <label
                    className="mt-2 flex cursor-pointer items-start gap-3 rounded-lg border border-white/20 bg-white/10 px-3 py-3"
                    data-testid="setup-seed-coa"
                  >
                    <input
                      type="checkbox"
                      className="mt-1 size-4 accent-white"
                      checked={seedStandardCoa}
                      onChange={(e) => setSeedStandardCoa(e.target.checked)}
                    />
                    <span className="grid gap-0.5 text-sm">
                      <span className="font-medium text-primary-foreground">
                        {tx(
                          "Seed standard chart of accounts",
                          "Siapkan bagan akun standard",
                        )}
                      </span>
                      <span className="text-xs text-primary-foreground/70">
                        {tx(
                          "Recommended. Creates Kas, Bank, Persediaan, Penjualan, HPP, Utang, Modal, etc. so POS sales and purchases can post to the ledger automatically.",
                          "Disarankan. Membuat Kas, Bank, Persediaan, Penjualan, HPP, Utang, Modal, dll. agar penjualan POS dan pembelian langsung terhubung ke buku besar.",
                        )}
                      </span>
                    </span>
                  </label>
                  <label
                    className="flex cursor-pointer items-start gap-3 rounded-lg border border-white/20 bg-white/10 px-3 py-3"
                    data-testid="setup-autorun"
                  >
                    <input
                      type="checkbox"
                      className="mt-1 size-4 accent-white"
                      checked={autorun}
                      onChange={(e) => setAutorun(e.target.checked)}
                    />
                    <span className="grid gap-0.5 text-sm">
                      <span className="font-medium text-primary-foreground">
                        {tx(
                          "Start app when PC starts (autorun)",
                          "Jalankan aplikasi saat PC menyala (autorun)",
                        )}
                      </span>
                      <span className="text-xs text-primary-foreground/70">
                        {tx(
                          "Recommended for the master PC. Starts in the tray so cashier PCs can sync even if nobody is logged into the ERP UI. Closing the window keeps the LAN service running; use tray → Quit to stop.",
                          "Disarankan untuk PC master. Mulai di tray agar PC kasir tetap bisa sync meskipun tidak ada yang login ke UI ERP. Menutup jendela tetap menjalankan layanan LAN; hentikan lewat tray → Keluar.",
                        )}
                      </span>
                    </span>
                  </label>
                </>
              )}

              <div className="mt-4 flex gap-2">
                <Button
                  type="button"
                  variant="outline"
                  className="border-white/25 bg-white/10 text-primary-foreground hover:bg-white/20 hover:text-primary-foreground"
                  disabled={busy}
                  onClick={() => {
                    if (step > 1) changeStep(step === 3 ? 2 : 1)
                    else setMode("choose")
                  }}
                >
                  <ArrowLeftIcon />
                  {tx("Back", "Kembali")}
                </Button>
                <Button
                  type="submit"
                  className="flex-1 bg-white text-[var(--root-background)] hover:bg-white/90"
                  disabled={busy}
                >
                  {busy ? (
                    <Loader2Icon className="animate-spin" />
                  ) : step < 3 ? (
                    <ArrowRightIcon />
                  ) : (
                    <CheckIcon />
                  )}
                  {step < 3
                    ? tx("Continue", "Lanjut")
                    : tx("Finish & open app", "Selesai & buka aplikasi")}
                </Button>
              </div>
            </form>
            <SiteCredit tone="chrome" className="pt-8" />
          </>
        ) : null}
      </div>
    </div>
  )
}
