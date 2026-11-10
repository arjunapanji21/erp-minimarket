import { useEffect, useState } from "react"
import { motion } from "framer-motion"
import { Navigate } from "react-router-dom"
import { toast } from "sonner"
import { AppLogo } from "@/components/app-logo"
import {
  LegalDocDialog,
  type LegalDocKind,
} from "@/components/legal-doc-dialog"
import { LoginDashboardPreview } from "@/components/login-dashboard-preview"
import { LoginForm } from "@/components/login-form"
import { SiteCredit } from "@/components/site-credit"
import { usePrefersReducedMotion } from "@/hooks/use-prefers-reduced-motion"
import { defaultHomePathForRole, resolveCurrentRole } from "@/lib/access-control"
import { getSession, isAuthenticated } from "@/lib/auth"
import { detectLoginSystemIssue } from "@/lib/login-system-issue"
import { needsBrowserPairing } from "@/lib/lan-role-store"
import { needsSetup } from "@/lib/setup-store"
import { useTx } from "@/lib/i18n"
import { entrance, motionTransition } from "@/lib/page-motion"

const LOGIN_ISSUE_TOAST_ID = "login-system-issue"

export function LoginPage() {
  const tx = useTx()
  const reducedMotion = usePrefersReducedMotion()
  const [legalKind, setLegalKind] = useState<LegalDocKind | null>(null)

  useEffect(() => {
    if (needsSetup() || isAuthenticated()) return
    let cancelled = false
    void (async () => {
      const issue = await detectLoginSystemIssue()
      if (cancelled) return
      if (!issue) {
        toast.dismiss(LOGIN_ISSUE_TOAST_ID)
        return
      }
      toast.warning(issue.title, {
        id: LOGIN_ISSUE_TOAST_ID,
        description: issue.description,
        duration: Infinity,
        closeButton: true,
        action: {
          label: "Cek & Perbaiki",
          onClick: () => {
            window.location.assign("/?cek-sistem=1")
          },
        },
      })
    })()
    return () => {
      cancelled = true
      toast.dismiss(LOGIN_ISSUE_TOAST_ID)
    }
  }, [])

  if (needsSetup()) {
    return <Navigate to="/setup" replace />
  }
  if (needsBrowserPairing()) {
    return <Navigate to="/pair-browser" replace />
  }

  if (isAuthenticated()) {
    return (
      <Navigate
        to={defaultHomePathForRole(resolveCurrentRole(getSession()))}
        replace
      />
    )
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
              <h1 className="text-xl font-medium">LUNAKERAS ERP - POS &amp; Back Office</h1>
            </div>
          </div>

          <div className="mx-auto flex w-full max-w-sm flex-col justify-center space-y-2">
            <div className="flex flex-col space-y-2 text-start">
              <h2 className="text-lg font-semibold tracking-tight">{tx("Sign in", "Masuk")}</h2>
              <p className="text-sm text-primary-foreground/70">
                {tx(
                  "Sign in with username or email, and your password.",
                  "Masuk dengan username atau email, plus kata sandi Anda.",
                )}
              </p>
            </div>

            <LoginForm />

            <p className="px-8 text-center text-sm text-primary-foreground/70">
              {tx("By clicking sign in, you agree to our", "Dengan mengklik masuk, Anda menyetujui")}{" "}
              <button
                type="button"
                className="underline underline-offset-4 hover:opacity-80"
                onClick={() => setLegalKind("terms")}
              >
                {tx("Terms of Service", "Ketentuan Layanan")}
              </button>{" "}
              {tx("and", "dan")}{" "}
              <button
                type="button"
                className="underline underline-offset-4 hover:opacity-80"
                onClick={() => setLegalKind("privacy")}
              >
                {tx("Privacy Policy", "Kebijakan Privasi")}
              </button>
              .
            </p>

            <SiteCredit tone="chrome" className="pt-4" />
          </div>
        </motion.div>

        {/* Right preview panel wrapper (rounded) — enters after left */}
        <LoginDashboardPreview />
      </div>

      <LegalDocDialog
        kind={legalKind}
        open={legalKind !== null}
        onOpenChange={(open) => {
          if (!open) setLegalKind(null)
        }}
      />
    </div>
  )
}
