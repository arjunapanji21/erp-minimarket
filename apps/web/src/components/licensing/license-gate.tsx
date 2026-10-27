import type { ReactNode } from "react"
import { LicenseAccessProvider } from "./license-access-context"

/**
 * Soft gate: silent window 30 hari tanpa kunci → akses penuh (outlet tunggal).
 * Setelah jendela habis tanpa lisensi → tetap masuk app, mode baca + banner.
 */
export function LicenseGate({ children }: { children: ReactNode }) {
  return <LicenseAccessProvider>{children}</LicenseAccessProvider>
}
