import { motion } from "framer-motion"
import { Link, Navigate } from "react-router-dom"
import { AppLogo } from "@/components/app-logo"
import { LoginDashboardPreview } from "@/components/login-dashboard-preview"
import { LoginForm } from "@/components/login-form"
import { SiteCredit } from "@/components/site-credit"
import { usePrefersReducedMotion } from "@/hooks/use-prefers-reduced-motion"
import { isAuthenticated } from "@/lib/auth"
import { useTx } from "@/lib/i18n"
import { entrance, motionTransition } from "@/lib/page-motion"

export function LoginPage() {
  const tx = useTx()
  const reducedMotion = usePrefersReducedMotion()

  if (isAuthenticated()) {
    return <Navigate to="/dashboard" replace />
  }

  return (
    <div className="min-h-svh bg-[var(--root-background)] text-primary-foreground">
      <div className="relative grid h-svh flex-col items-center justify-center lg:grid-cols-2 lg:px-0">
        {/* Left chrome wrapper — enters first (like sidebar) */}
        <motion.div
          className="flex h-full flex-col justify-center lg:p-8"
          initial={reducedMotion ? false : { opacity: 0, x: -28 }}
          animate={reducedMotion ? undefined : { opacity: 1, x: 0 }}
          transition={motionTransition(entrance.sidebarDuration, reducedMotion)}
        >
          <div className="mx-auto flex w-full flex-col justify-center space-y-2 py-8 sm:w-[30rem] sm:p-8">
            <div className="mb-4 flex items-center justify-center gap-2">
              <AppLogo className="size-8 rounded-md" alt="" decorative />
              <h1 className="text-xl font-medium">Tauri-Expo Kit</h1>
            </div>
          </div>

          <div className="mx-auto flex w-full max-w-sm flex-col justify-center space-y-2">
            <div className="flex flex-col space-y-2 text-start">
              <h2 className="text-lg font-semibold tracking-tight">{tx("Sign in", "Masuk")}</h2>
              <p className="text-sm text-primary-foreground/70">
                {tx("Enter your email and password below to log into your account. Don't have an account?", "Masukkan email dan kata sandi Anda untuk masuk ke akun. Belum punya akun?")}{" "}
                <Link
                  to="/login"
                  className="text-nowrap text-primary-foreground underline underline-offset-4 hover:opacity-80"
                  onClick={(event) => event.preventDefault()}
                >
                  {tx("Sign Up", "Daftar")}
                </Link>
              </p>
            </div>

            <LoginForm />

            <p className="px-8 text-center text-sm text-primary-foreground/70">
              {tx("By clicking sign in, you agree to our", "Dengan mengklik masuk, Anda menyetujui")}{" "}
              <a
                href="#"
                className="underline underline-offset-4 hover:opacity-80"
                onClick={(event) => event.preventDefault()}
              >
                {tx("Terms of Service", "Ketentuan Layanan")}
              </a>{" "}
              {tx("and", "dan")}{" "}
              <a
                href="#"
                className="underline underline-offset-4 hover:opacity-80"
                onClick={(event) => event.preventDefault()}
              >
                {tx("Privacy Policy", "Kebijakan Privasi")}
              </a>
              .
            </p>

            <SiteCredit tone="chrome" className="pt-4" />
          </div>
        </motion.div>

        {/* Right preview panel wrapper (rounded) — enters after left */}
        <LoginDashboardPreview />
      </div>
    </div>
  )
}
