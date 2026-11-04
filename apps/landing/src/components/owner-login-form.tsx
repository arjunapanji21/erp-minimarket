"use client"

import { useState, type FormEvent } from "react"
import { useRouter } from "next/navigation"
import { Loader2Icon, LogInIcon } from "lucide-react"
import { Button } from "@starter/ui/button"
import { Input } from "@starter/ui/input"
import { Label } from "@starter/ui/label"
import { OWNER_DASHBOARD_PATH } from "@/lib/site"
import { OwnerPasswordInput } from "./owner-password-input"

export function OwnerLoginForm({
  nextPath = OWNER_DASHBOARD_PATH,
}: {
  nextPath?: string
}) {
  const router = useRouter()
  const [isLoading, setIsLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [forgotHint, setForgotHint] = useState(false)

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setError(null)
    setForgotHint(false)
    const form = new FormData(event.currentTarget)
    const login = String(form.get("login") || "").trim()
    const password = String(form.get("password") || "")

    if (!login) {
      setError("Masukkan username atau email Anda.")
      return
    }
    if (!password) {
      setError("Masukkan kata sandi Anda.")
      return
    }

    setIsLoading(true)
    try {
      const res = await fetch("/api/owner/login", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ login, password }),
      })
      const data = (await res.json()) as { ok?: boolean; error?: string }
      if (!res.ok || !data.ok) {
        setError(data.error || "Tidak dapat masuk")
        return
      }
      router.replace(nextPath.startsWith("/") ? nextPath : OWNER_DASHBOARD_PATH)
      router.refresh()
    } catch {
      setError("Gagal menghubungi server. Coba lagi.")
    } finally {
      setIsLoading(false)
    }
  }

  const chromeField =
    "border-white/25 bg-white/10 text-primary-foreground placeholder:text-primary-foreground/50 focus-visible:border-white/50 focus-visible:ring-white/25"

  return (
    <form onSubmit={onSubmit} className="grid gap-3">
      <div className="grid gap-2">
        <Label htmlFor="login" className="text-primary-foreground">
          Username atau email
        </Label>
        <Input
          id="login"
          name="login"
          type="text"
          inputMode="email"
          placeholder="username atau nama@toko.com"
          autoComplete="username"
          disabled={isLoading}
          required
          className={chromeField}
        />
      </div>

      <div className="relative grid gap-2">
        <div className="flex items-center justify-between gap-2">
          <Label htmlFor="password" className="text-primary-foreground">
            Kata Sandi
          </Label>
          <button
            type="button"
            className="text-sm font-medium text-primary-foreground/70 hover:opacity-75"
            onClick={() => setForgotHint(true)}
          >
            Lupa kata sandi?
          </button>
        </div>
        <OwnerPasswordInput
          id="password"
          name="password"
          placeholder="********"
          autoComplete="current-password"
          disabled={isLoading}
          required
          className={chromeField}
        />
      </div>

      {forgotHint ? (
        <p className="rounded-md border border-white/20 bg-white/10 px-3 py-2 text-sm text-primary-foreground/90">
          Reset kata sandi di ERP (PC master), lalu Publikasi Cloud ulang agar
          kredensial terbaru masuk ke website.
        </p>
      ) : null}

      {error ? (
        <p className="rounded-md border border-rose-400/40 bg-rose-500/15 px-3 py-2 text-sm text-rose-100">
          {error}
        </p>
      ) : null}

      <Button
        type="submit"
        className="mt-2 w-full bg-white text-[var(--root-background)] hover:bg-white/90"
        disabled={isLoading}
      >
        {isLoading ? <Loader2Icon className="animate-spin" /> : <LogInIcon />}
        Masuk
      </Button>
    </form>
  )
}
