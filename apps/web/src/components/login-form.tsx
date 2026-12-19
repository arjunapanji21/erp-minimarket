import { useState, type FormEvent } from "react"
import { Link, useNavigate } from "react-router-dom"
import { Loader2Icon, LogInIcon } from "lucide-react"
import { toast } from "sonner"
import { cn } from "cn"
import { PasswordInput } from "@/components/password-input"
import { useTx } from "@/lib/i18n"
import { Button } from "@starter/ui/button"
import { Input } from "@starter/ui/input"
import { Label } from "@starter/ui/label"
import { defaultHomePathForRole, resolveCurrentRole } from "@/lib/access-control"
import { setSession } from "@/lib/auth"
import { refreshAuthAccountsFromMaster, verifyAuthPassword } from "@/lib/auth-accounts"
import { recordAudit } from "@/lib/audit-store"
import { isBrowserServerOnly } from "@/lib/lan-role-store"

function isTeamMemberAllowedToLogin(email: string): boolean {
  try {
    const raw = localStorage.getItem("starter.team")
    if (!raw) return true
    const team = JSON.parse(raw) as Array<{ email?: string; status?: string }>
    if (!Array.isArray(team) || team.length === 0) return true
    const needle = email.trim().toLowerCase()
    const member = team.find(
      (m) => typeof m.email === "string" && m.email.toLowerCase() === needle,
    )
    // Akun owner setup mungkin belum ada di team — izinkan.
    if (!member) return true
    return member.status !== "suspended" && member.status !== "inactive"
  } catch {
    return true
  }
}

export function LoginForm({
  className,
  ...props
}: React.ComponentProps<"form">) {
  const tx = useTx()
  const navigate = useNavigate()
  const [isLoading, setIsLoading] = useState(false)

  function completeLogin(email: string, name?: string, role?: string) {
    const session = {
      email,
      name: name || email.split("@")[0] || "User",
      role,
    }
    setSession(session)
    const effectiveRole = resolveCurrentRole(session)
    recordAudit({
      action: "login",
      module: "Auth",
      entity: `Session ${email}`,
      details: effectiveRole ? `Signed in as ${effectiveRole}.` : "Signed in.",
    })
    const home = defaultHomePathForRole(effectiveRole)
    // Browser: reload so boot hydrates data with the new login session (data needs a session).
    if (isBrowserServerOnly()) {
      window.location.replace(home)
      return
    }
    navigate(home, { replace: true })
  }

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    const login = String(form.get("login") || "").trim()
    const password = String(form.get("password") || "")

    if (!login) {
      toast.error(
        tx(
          "Please enter your username or email.",
          "Masukkan username atau email Anda.",
        ),
      )
      return
    }
    if (!password) {
      toast.error(tx("Please enter your password.", "Masukkan kata sandi Anda."))
      return
    }

    setIsLoading(true)
    toast.promise(
      (async () => {
        // Slave / LAN: pastikan hash akun terbaru dari master sebelum verifikasi.
        await refreshAuthAccountsFromMaster()
        const account = await verifyAuthPassword(login, password)
        if (!account) {
          throw new Error(
            tx(
              "Invalid username/email or password.",
              "Username/email atau kata sandi salah.",
            ),
          )
        }
        if (!isTeamMemberAllowedToLogin(account.email)) {
          throw new Error(
            tx(
              "This account is suspended or inactive.",
              "Akun ini ditangguhkan atau tidak aktif.",
            ),
          )
        }
        completeLogin(account.email, account.name, account.role)
        return account.username || account.email
      })(),
      {
        loading: tx("Signing in...", "Sedang masuk..."),
        success: (value) => {
          setIsLoading(false)
          return tx(`Welcome back, ${value}!`, `Selamat datang, ${value}!`)
        },
        error: (err) => {
          setIsLoading(false)
          return err instanceof Error
            ? err.message
            : tx("Could not sign in", "Tidak dapat masuk")
        },
      },
    )
  }

  const chromeField =
    "border-white/25 bg-white/10 text-primary-foreground placeholder:text-primary-foreground/50 focus-visible:border-white/50 focus-visible:ring-white/25 dark:bg-white/5 dark:disabled:bg-white/10"

  return (
    <form
      onSubmit={onSubmit}
      className={cn("grid gap-3", className)}
      {...props}
    >
      <div className="grid gap-2">
        <Label htmlFor="login" className="text-primary-foreground">
          {tx("Username or email", "Username atau email")}
        </Label>
        <Input
          id="login"
          name="login"
          type="text"
          inputMode="email"
          placeholder={tx("username or name@store.com", "username atau nama@toko.com")}
          autoComplete="username"
          disabled={isLoading}
          required
          className={chromeField}
        />
      </div>

      <div className="relative grid gap-2">
        <div className="flex items-center justify-between gap-2">
          <Label htmlFor="password" className="text-primary-foreground">
            {tx("Password", "Kata Sandi")}
          </Label>
          <Link
            to="/login"
            className="text-sm font-medium text-primary-foreground/70 hover:opacity-75"
            onClick={(event) => {
              event.preventDefault()
              toast.message(
                tx(
                  "Ask your admin to reset the password from Settings → Users.",
                  "Minta admin mereset kata sandi dari Pengaturan → Pengguna.",
                ),
              )
            }}
          >
            {tx("Forgot password?", "Lupa kata sandi?")}
          </Link>
        </div>
        <PasswordInput
          id="password"
          name="password"
          placeholder="********"
          autoComplete="current-password"
          disabled={isLoading}
          required
          className={chromeField}
        />
      </div>

      <Button
        type="submit"
        className="mt-2 w-full bg-white text-[var(--root-background)] hover:bg-white/90"
        disabled={isLoading}
      >
        {isLoading ? <Loader2Icon className="animate-spin" /> : <LogInIcon />}
        {tx("Sign in", "Masuk")}
      </Button>
    </form>
  )
}
