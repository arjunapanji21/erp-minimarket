import Image from "next/image"
import Link from "next/link"
import { cookies } from "next/headers"
import { redirect } from "next/navigation"
import { OwnerLoginForm } from "@/components/owner-login-form"
import { OwnerLoginPreview } from "@/components/owner-login-preview"
import {
  OWNER_SESSION_COOKIE,
  ownerAuthConfigured,
  verifyOwnerSessionToken,
} from "@/lib/owner-auth"
import { getPublicSite } from "@/lib/public-site"
import { BRAND_NAME, OWNER_DASHBOARD_PATH } from "@/lib/site"
import { ownerShellThemeStyle, resolveStorefrontTheme } from "@/lib/storefront-theme"

export const metadata = {
  title: `Masuk — ${BRAND_NAME}`,
  robots: { index: false, follow: false },
}

export const dynamic = "force-dynamic"

const YEAR = new Date().getFullYear()
const LUNA_KERAS_URL = "https://www.lunakeras.com"

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ next?: string; error?: string }>
}) {
  const params = await searchParams
  const nextPath =
    params.next && params.next.startsWith("/") && !params.next.startsWith("//")
      ? params.next
      : OWNER_DASHBOARD_PATH

  const jar = await cookies()
  const session = await verifyOwnerSessionToken(jar.get(OWNER_SESSION_COOKIE)?.value)
  if (session.ok) {
    redirect(nextPath)
  }

  const configured = ownerAuthConfigured()
  const notConfigured = params.error === "not-configured" || !configured
  const site = await getPublicSite()
  const theme = resolveStorefrontTheme(site)

  return (
    <div
      className="min-h-svh bg-[var(--root-background)] text-primary-foreground"
      style={ownerShellThemeStyle(site)}
      data-theme-color={theme.themeColorId}
    >
      <div className="relative grid h-svh flex-col items-center justify-center lg:grid-cols-2 lg:px-0">
        <div className="flex h-full flex-col justify-center lg:p-8">
          <div className="mx-auto flex w-full flex-col justify-center space-y-2 py-8 sm:w-[30rem] sm:p-8">
            <div className="mb-4 flex items-center justify-center gap-2">
              {site.config.logoUrl ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={site.config.logoUrl}
                  alt=""
                  className="size-8 rounded-md object-contain"
                />
              ) : (
                <Image
                  src="/logo.png"
                  alt=""
                  width={32}
                  height={32}
                  className="size-8 rounded-md"
                />
              )}
              <h1 className="text-xl font-medium">{BRAND_NAME}</h1>
            </div>
          </div>

          <div className="mx-auto flex w-full max-w-sm flex-col justify-center space-y-2">
            <div className="flex flex-col space-y-2 text-start">
              <h2 className="text-lg font-semibold tracking-tight">Masuk</h2>
              <p className="text-sm text-primary-foreground/70">
                Pakai akun ERP (owner/admin/manager) yang sudah dipublish ke
                cloud.
              </p>
            </div>

            {notConfigured ? (
              <p className="rounded-md border border-amber-400/40 bg-amber-500/15 px-3 py-2 text-sm text-amber-50">
                Belum dikonfigurasi: set{" "}
                <code className="text-xs">PUBLIC_GAS_URL</code> +{" "}
                <code className="text-xs">PUBLIC_PUBLISH_SECRET</code>, lalu
                Publikasi Cloud dari ERP master agar akun ikut terkirim.
              </p>
            ) : (
              <OwnerLoginForm nextPath={nextPath} />
            )}

            <p className="px-8 text-center text-sm text-primary-foreground/70">
              Dengan mengklik masuk, Anda menyetujui{" "}
              <Link
                href="/layanan-pelanggan"
                className="underline underline-offset-4 hover:opacity-80"
              >
                Ketentuan Layanan
              </Link>{" "}
              dan{" "}
              <Link
                href="/layanan-pelanggan"
                className="underline underline-offset-4 hover:opacity-80"
              >
                Kebijakan Privasi
              </Link>
              .
            </p>

            <p className="pt-4 text-center text-xs text-primary-foreground/60">
              © {YEAR} {BRAND_NAME}. Developed by{" "}
              <a
                href={LUNA_KERAS_URL}
                target="_blank"
                rel="noopener noreferrer"
                className="underline underline-offset-4 hover:opacity-80"
              >
                www.lunakeras.com
              </a>
            </p>
          </div>
        </div>

        <OwnerLoginPreview />
      </div>
    </div>
  )
}
