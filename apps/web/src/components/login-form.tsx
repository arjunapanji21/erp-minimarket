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
import { setSession } from "@/lib/auth"
import { recordAudit } from "@/lib/audit-store"

function GitHubIcon({ className }: { className?: string }) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 24 24"
      className={className}
      aria-hidden
    >
      <path
        fill="currentColor"
        d="M12 .297c-6.63 0-12 5.373-12 12 0 5.303 3.438 9.8 8.205 11.385.6.113.82-.258.82-.577 0-.285-.01-1.04-.015-2.04-3.338.724-4.042-1.61-4.042-1.61C4.422 18.07 3.633 17.7 3.633 17.7c-1.087-.744.084-.729.084-.729 1.205.084 1.838 1.236 1.838 1.236 1.07 1.835 2.809 1.305 3.495.998.108-.776.417-1.305.76-1.605-2.665-.3-5.466-1.332-5.466-5.93 0-1.31.465-2.38 1.235-3.22-.135-.303-.54-1.523.105-3.176 0 0 1.005-.322 3.3 1.23.96-.267 1.98-.399 3-.405 1.02.006 2.04.138 3 .405 2.28-1.552 3.285-1.23 3.285-1.23.645 1.653.24 2.873.12 3.176.765.84 1.23 1.91 1.23 3.22 0 4.61-2.805 5.625-5.475 5.92.42.36.81 1.096.81 2.22 0 1.606-.015 2.896-.015 3.286 0 .315.21.69.825.57C20.565 22.092 24 17.592 24 12.297c0-6.627-5.373-12-12-12"
      />
    </svg>
  )
}

function FacebookIcon({ className }: { className?: string }) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 24 24"
      className={className}
      aria-hidden
    >
      <path
        fill="currentColor"
        d="M22.675 0h-21.35C.595 0 0 .593 0 1.326v21.348C0 23.406.595 24 1.325 24H12.82v-9.294H9.692V11.01h3.128V8.413c0-3.1 1.893-4.788 4.659-4.788 1.325 0 2.463.099 2.795.143v3.24h-1.918c-1.504 0-1.796.715-1.796 1.763v2.313h3.587l-.467 3.696h-3.12V24h6.116C23.406 24 24 23.406 24 22.674V1.326C24 .593 23.406 0 22.675 0"
      />
    </svg>
  )
}

export function LoginForm({
  className,
  ...props
}: React.ComponentProps<"form">) {
  const tx = useTx()
  const navigate = useNavigate()
  const [isLoading, setIsLoading] = useState(false)

  function completeLogin(email: string, name?: string) {
    setSession({
      email,
      name: name || email.split("@")[0] || "Demo User",
    })
    recordAudit({
      action: "login",
      module: "Auth",
      entity: `Session ${email}`,
      details: "Signed in.",
    })
    navigate("/dashboard", { replace: true })
  }

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    const email = String(form.get("email") || "").trim()
    const password = String(form.get("password") || "")

    if (!email) {
      toast.error(tx("Please enter your email.", "Masukkan email Anda."))
      return
    }
    if (!password) {
      toast.error(tx("Please enter your password.", "Masukkan kata sandi Anda."))
      return
    }
    if (password.length < 4) {
      toast.error(tx("Password must be at least 4 characters long.", "Kata sandi minimal 4 karakter."))
      return
    }

    setIsLoading(true)
    toast.promise(
      new Promise<string>((resolve) => {
        window.setTimeout(() => {
          completeLogin(email)
          resolve(email)
        }, 600)
      }),
      {
        loading: tx("Signing in...", "Sedang masuk..."),
        success: (value) => {
          setIsLoading(false)
          return `Welcome back, ${value}!`
        },
        error: () => {
          setIsLoading(false)
          return tx("Could not sign in", "Tidak dapat masuk")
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
        <Label htmlFor="email" className="text-primary-foreground">
          Email
        </Label>
        <Input
          id="email"
          name="email"
          type="email"
          placeholder="name@example.com"
          defaultValue="demo@starter.local"
          autoComplete="email"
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
              toast.message(tx("Password reset is not available in this starter.", "Reset kata sandi belum tersedia pada starter ini."))
            }}
          >
            {tx("Forgot password?", "Lupa kata sandi?")}
          </Link>
        </div>
        <PasswordInput
          id="password"
          name="password"
          placeholder="********"
          defaultValue="demo"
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

      <div className="relative my-2">
        <div className="absolute inset-0 flex items-center">
          <span className="w-full border-t border-white/20" />
        </div>
        <div className="relative flex justify-center text-xs uppercase">
          <span className="bg-[var(--root-background)] px-2 text-primary-foreground/70">
            {tx("Or continue with", "Atau lanjutkan dengan")}
          </span>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-2">
        <Button
          variant="outline"
          type="button"
          disabled={isLoading}
          className="border-white/25 bg-white/10 text-primary-foreground hover:bg-white/20 hover:text-primary-foreground"
          onClick={() => completeLogin("github@starter.local", "GitHub User")}
        >
          <GitHubIcon className="size-4" />
          GitHub
        </Button>
        <Button
          variant="outline"
          type="button"
          disabled={isLoading}
          className="border-white/25 bg-white/10 text-primary-foreground hover:bg-white/20 hover:text-primary-foreground"
          onClick={() =>
            completeLogin("facebook@starter.local", "Facebook User")
          }
        >
          <FacebookIcon className="size-4" />
          Facebook
        </Button>
      </div>
    </form>
  )
}
