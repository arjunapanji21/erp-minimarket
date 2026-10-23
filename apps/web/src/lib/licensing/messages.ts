import type { LicenseFailureReason } from '@starter/license-core'

/** Pesan error aktivasi (Bahasa Indonesia) per reason dari verifyLicense. */
export const LICENSE_REASON_MESSAGES: Record<LicenseFailureReason | 'not-found', string> = {
  malformed: 'Format kunci lisensi tidak valid. Periksa kembali hasil salin-tempel Anda.',
  'bad-signature': 'Tanda tangan lisensi tidak valid. Kunci ini tidak diterbitkan oleh vendor atau telah diubah.',
  'hwid-mismatch': 'Kunci lisensi ini diterbitkan untuk perangkat lain. Kirim ID Perangkat Anda ke vendor untuk meminta kunci baru.',
  expired: 'Masa berlaku lisensi telah berakhir. Hubungi vendor untuk perpanjangan.',
  'product-mismatch': 'Kunci lisensi ini untuk produk yang berbeda.',
  'unsupported-version': 'Versi format lisensi tidak didukung oleh aplikasi ini. Perbarui aplikasi atau minta kunci baru.',
  'clock-rollback': 'Tanggal/jam perangkat terdeteksi mundur. Perbaiki jam sistem lalu coba lagi.',
  'not-found': 'Belum ada lisensi tersimpan di perangkat ini.',
}
