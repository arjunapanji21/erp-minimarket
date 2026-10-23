import type { Metadata } from "next"
import localFont from "next/font/local"
import { Archivo, Syne } from "next/font/google"
import { BRAND_NAME } from "@/lib/site"
import "./globals.css"

const syne = Syne({
  subsets: ["latin"],
  variable: "--font-syne",
  display: "swap",
  weight: ["500", "600", "700", "800"],
})

/** Studioix-parity body face for Template 2 */
const archivo = Archivo({
  subsets: ["latin"],
  variable: "--font-archivo",
  display: "swap",
  weight: ["300", "400", "500", "600", "700"],
})

/** Studioix-parity display face (Cabinet Grotesk via Fontshare, self-hosted) */
const cabinetGrotesk = localFont({
  src: [
    { path: "../../public/fonts/cabinet-400.woff2", weight: "400", style: "normal" },
    { path: "../../public/fonts/cabinet-500.woff2", weight: "500", style: "normal" },
    { path: "../../public/fonts/cabinet-700.woff2", weight: "700", style: "normal" },
    { path: "../../public/fonts/cabinet-800.woff2", weight: "800", style: "normal" },
  ],
  variable: "--font-cabinet",
  display: "swap",
})

export const metadata: Metadata = {
  title: `${BRAND_NAME} — Offline-first web, desktop & mobile`,
  description:
    "Ship an offline-first starter across Vite web, Tauri desktop, and Expo mobile with shared UI, SQLite, and ElectricSQL sync.",
  icons: {
    icon: "/favicon.png",
  },
}

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode
}>) {
  return (
    <html
      lang="en"
      className={`${syne.variable} ${archivo.variable} ${cabinetGrotesk.variable}`}
      data-scroll-behavior="smooth"
    >
      <body>{children}</body>
    </html>
  )
}
