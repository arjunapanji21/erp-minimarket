"use client"

import { Button } from "@starter/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@starter/ui/dialog"
import { useTx } from "@/lib/i18n"

export type LegalDocKind = "terms" | "privacy"

type LegalDocDialogProps = {
  kind: LegalDocKind | null
  open: boolean
  onOpenChange: (open: boolean) => void
}

const TERMS = [
  {
    title: { en: "1. Acceptance", id: "1. Penerimaan" },
    body: {
      en: "By installing or signing in to LUNAKERAS ERP - POS & Back Office (“App”), you agree to these Terms. If you do not agree, do not use the App.",
      id: "Dengan menginstal atau masuk ke LUNAKERAS ERP - POS & Back Office (“Aplikasi”), Anda menyetujui Ketentuan Layanan ini. Jika Anda tidak setuju, jangan gunakan Aplikasi.",
    },
  },
  {
    title: { en: "2. License", id: "2. Lisensi penggunaan" },
    body: {
      en: "LUNAKERAS grants a limited, non-exclusive, non-transferable license to use the App according to your active edition/license (including any trial). You may not reverse engineer, rent, or redistribute the App without written permission.",
      id: "LUNAKERAS memberikan lisensi terbatas, non-eksklusif, dan tidak dapat dipindahtangankan untuk memakai Aplikasi sesuai edisi/lisensi yang aktif (termasuk masa uji coba). Anda tidak boleh merekayasa balik, menyewakan, atau mendistribusikan ulang Aplikasi tanpa izin tertulis.",
    },
  },
  {
    title: { en: "3. Accounts & devices", id: "3. Akun & perangkat" },
    body: {
      en: "You are responsible for passwords, PINs, and pairing codes. License activation is bound to device ID (HWID). Use beyond licensed outlets/devices is not permitted.",
      id: "Anda bertanggung jawab menjaga kerahasiaan kata sandi, PIN, dan kode pairing. Aktivasi lisensi terikat ID perangkat (HWID). Penggunaan di luar jumlah outlet/perangkat yang diizinkan lisensi tidak diperkenankan.",
    },
  },
  {
    title: { en: "4. Operational data", id: "4. Data operasional" },
    body: {
      en: "Sales, stock, and master data are stored locally (and/or on the LAN master PC) under your control. Backups and recovery are the store owner’s responsibility.",
      id: "Data penjualan, stok, dan master data disimpan secara lokal (dan/atau di PC master LAN) atas kendali Anda. Cadangan (backup) dan pemulihan menjadi tanggung jawab pemilik toko.",
    },
  },
  {
    title: { en: "5. Availability & support", id: "5. Ketersediaan & dukungan" },
    body: {
      en: "The App is provided “as is”. Support follows your purchased service agreement. We may update the App for security and functionality.",
      id: "Aplikasi disediakan “sebagaimana adanya”. Dukungan teknis mengikuti perjanjian layanan atau paket yang Anda beli. Kami dapat memperbarui Aplikasi untuk perbaikan keamanan dan fungsi.",
    },
  },
  {
    title: { en: "6. Limitation of liability", id: "6. Batasan tanggung jawab" },
    body: {
      en: "To the extent permitted by law, LUNAKERAS is not liable for lost profits, data, or indirect damages arising from use of the App.",
      id: "Sejauh diizinkan hukum, LUNAKERAS tidak bertanggung jawab atas kehilangan laba, data, atau kerusakan tidak langsung yang timbul dari penggunaan Aplikasi.",
    },
  },
  {
    title: { en: "7. Governing law", id: "7. Hukum yang berlaku" },
    body: {
      en: "These Terms are governed by the laws of the Republic of Indonesia.",
      id: "Ketentuan ini diatur oleh hukum Republik Indonesia. Sengketa diupayakan diselesaikan secara musyawarah.",
    },
  },
] as const

const PRIVACY = [
  {
    title: { en: "1. Overview", id: "1. Ringkasan" },
    body: {
      en: "This policy explains how data is handled when you use LUNAKERAS ERP - POS & Back Office. The primary model is offline-first: operational data stays on your devices / store master PC.",
      id: "Kebijakan ini menjelaskan bagaimana data diproses saat Anda memakai LUNAKERAS ERP - POS & Back Office. Model utama adalah offline-first: data operasional tinggal di perangkat / PC master toko Anda.",
    },
  },
  {
    title: { en: "2. On-device data", id: "2. Data di perangkat" },
    body: {
      en: "Login accounts (email/username, password hashes), POS data, inventory, customers, settings, HWID for licensing, and local audit logs. Passwords are not stored in plain text.",
      id: "Akun login (email/username, hash kata sandi), data POS, inventaris, pelanggan, pengaturan, HWID untuk lisensi, serta log audit lokal. Kata sandi tidak disimpan dalam teks polos.",
    },
  },
  {
    title: { en: "3. Optional outbound data", id: "3. Data keluar (opsional)" },
    body: {
      en: "If you enable Cloud Publish / relay (e.g. GAS), catalog or sales summaries may be sent to services you configure. Without that, the App does not upload business data to LUNAKERAS servers.",
      id: "Jika Anda mengaktifkan Cloud Publish / relay (mis. GAS), ringkasan katalog atau omzet dapat dikirim ke layanan yang Anda konfigurasi. Tanpa itu, Aplikasi tidak mengunggah data bisnis ke server LUNAKERAS.",
    },
  },
  {
    title: { en: "4. Licensing & HWID", id: "4. Lisensi & HWID" },
    body: {
      en: "HWID (hashed device id) is used to issue and verify license keys. You may copy and send HWID to a LUNAKERAS admin. Raw device identifiers are not sent automatically.",
      id: "HWID (hash ID perangkat) dipakai untuk menerbitkan dan memverifikasi kunci lisensi. Anda dapat menyalin dan mengirim HWID ke admin LUNAKERAS. Raw ID perangkat tidak dikirim secara otomatis.",
    },
  },
  {
    title: { en: "5. Retention & control", id: "5. Retensi & kontrol Anda" },
    body: {
      en: "You control deletion by uninstalling, clearing app data, or restoring/replacing the database file.",
      id: "Anda mengendalikan penghapusan data dengan menghapus instalasi, membersihkan data aplikasi, atau memulihkan/mengganti file database.",
    },
  },
  {
    title: { en: "6. Security", id: "6. Keamanan" },
    body: {
      en: "We use reasonable practices (password hashing, LAN device tokens, license signature verification). Protect physical access to the master PC and store LAN.",
      id: "Kami menerapkan praktik wajar (hash kata sandi, token perangkat LAN, verifikasi tanda tangan lisensi). Amankan akses fisik PC master dan jaringan LAN toko.",
    },
  },
  {
    title: { en: "7. Contact", id: "7. Kontak" },
    body: {
      en: "Privacy questions: www.lunakeras.com. This policy may update with App releases.",
      id: "Pertanyaan privasi: www.lunakeras.com. Kebijakan ini dapat diperbarui seiring rilis Aplikasi.",
    },
  },
] as const

export function LegalDocDialog({ kind, open, onOpenChange }: LegalDocDialogProps) {
  const tx = useTx()
  const isTerms = kind === "terms"
  const title = isTerms
    ? tx("Terms of Service", "Ketentuan Layanan")
    : tx("Privacy Policy", "Kebijakan Privasi")
  const description = isTerms
    ? tx(
        "Please read these terms before using the application.",
        "Harap baca ketentuan berikut sebelum memakai aplikasi.",
      )
    : tx(
        "How we handle data for this offline-first ERP / POS.",
        "Bagaimana data ditangani pada ERP / POS offline-first ini.",
      )
  const source = isTerms ? TERMS : PRIVACY

  return (
    <Dialog
      open={open && kind !== null}
      onOpenChange={(next) => {
        onOpenChange(next)
      }}
    >
      <DialogContent className="flex max-h-[min(85vh,720px)] flex-col gap-0 overflow-hidden sm:max-w-lg">
        <DialogHeader className="shrink-0 text-start">
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto py-2 pr-1 text-sm">
          {source.map((section) => (
            <section key={section.title.id} className="space-y-1">
              <h3 className="text-foreground font-medium">
                {tx(section.title.en, section.title.id)}
              </h3>
              <p className="text-muted-foreground leading-relaxed">
                {tx(section.body.en, section.body.id)}
              </p>
            </section>
          ))}
          <p className="text-muted-foreground text-xs">
            {tx("Last updated", "Terakhir diperbarui")}: 25 Okt 2026 · LUNAKERAS
          </p>
        </div>
        <DialogFooter className="shrink-0 border-t pt-4 sm:justify-end">
          <Button type="button" onClick={() => onOpenChange(false)}>
            {tx("Close", "Tutup")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
