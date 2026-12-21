/**
 * Klasifikasi kunci penyimpanan lokal (`starter.*`). Master adalah sumber kebenaran:
 * - SYNCED: terdaftar sebagai binding di `business-collections.ts` (otomatis, tidak ditulis di sini).
 * - LOCAL_DEVICE: sengaja per perangkat (ergonomi/hardware), tidak boleh berbeda dari master.
 * - UNREVIEWED_BASELINE: kunci yang sudah ada sebelum kebijakan ini; WAJIB ditinjau satu per satu
 *   (pindah ke binding bila itu pengaturan toko, atau ke LOCAL_DEVICE bila memang per perangkat).
 * Kunci BARU yang tidak ada di salah satu daftar membuat `storage-key-policy-self-check` gagal.
 */
export const LOCAL_DEVICE_KEYS: readonly string[] = [
  "starter.theme-color", // cache terapan; sumbernya `starter.store-theme` (sinkron)
  "starter.runtime.force-browser-server-only", // flag dev
  "starter.sync.settings-bundle-etags", // cache etag bundle pengaturan (bukan data toko)
  "starter.procurement.doc-seq", // #229: high-water nomor GR/PO milik perangkat ini
  "starter.finance.fifo-journal-queue", // jurnal FIFO menunggu HPP dari master (antrean perangkat ini)
  "starter.label-print.settings", // ukuran label/kertas, kolom, geser cetak: kalibrasi printer label perangkat ini
  "starter.label-print.templates", // template desain label barcode milik perangkat ini
  "starter.pos.ledger-reconciled-v3", // penanda sekali: nota lokal versi lama sudah dimasukkan ke jurnal antrean (perangkat ini)
  "starter.pos.outbox.", // awalan seluruh jurnal antrean kirim POS (item/dead/sent)
  "starter.pos.outbox.item.", // jurnal antrean kirim POS: satu kunci per item yang menunggu dikirim (perangkat ini)
  "starter.pos.outbox.dead.", // jurnal antrean: ditolak permanen, ditahan untuk ditinjau (perangkat ini)
  "starter.pos.outbox.sent.", // jurnal antrean: sudah diterima master, disimpan 7 hari untuk pemulihan failover
  "starter.pos.outbox-failure-log", // diagnostik: alasan kiriman antrean POS perangkat ini gagal (bukan data toko)
  "starter.pos.shift-reconcile", // status rekonsiliasi shift yang ditutup master saat data masih di perangkat ini
  "starter.pos.shift-open-acks", // id shift yang sudah diakui terbuka oleh master (perangkat ini)
  "starter.license.last-verified", // slave: lisensi master terakhir yang terverifikasi di perangkat ini (lengket)
  "starter.license.publish-refused", // master: alasan publikasi license_status terakhir ditolak (diagnostik)
  "starter.sync.master-request-seen", // id permintaan "Sinkronkan sekarang" master terakhir yang sudah dijalankan perangkat ini
  "starter.stock-taking.count-queue", // antrean hitungan stok opname yang belum terkirim ke master (perangkat ini)
  "starter.bridge.pending-ledger", // slave: id baris koleksi yang belum dikonfirmasi master (antrean perangkat ini)
]

export const UNREVIEWED_BASELINE: readonly string[] = [
  "starter.account-avatar",
  "starter.active-outlet",
  "starter.ap",
  "starter.app-settings",
  "starter.approvals",
  "starter.ar",
  "starter.audit",
  "starter.auth.session",
  "starter.bom",
  "starter.bridge.base.",
  "starter.budgeting",
  "starter.cash",
  "starter.cloud.publish-fp",
  "starter.cloud.publish-status",
  "starter.cloud.relay",
  "starter.cloud.seen-shifts",
  "starter.customer",
  "starter.delivery",
  "starter.dev-device-id",
  "starter.dir",
  "starter.finance",
  "starter.finance.cash-posted-needles",
  "starter.finance.gl-posted-tags",
  "starter.finance.pos-cogs-returned",
  "starter.fixed-assets",
  "starter.gl",
  "starter.gr",
  "starter.hr",
  "starter.hr.attendance-geofence",
  "starter.inventory.meta",
  "starter.inventory.row.",
  "starter.inventory.stock-taking",
  "starter.lan.device-id",
  "starter.lan.browser-id",
  "starter.lan.device-token",
  "starter.lan.master-host",
  "starter.lan.pairing-code",
  "starter.lan.server-role",
  "starter.lan.user-session",
  "starter.last-app-error",
  "starter.layout.collapsible",
  "starter.layout.variant",
  "starter.lead",
  "starter.license",
  "starter.license.canAddOutlet",
  "starter.license.key",
  "starter.license.lastHwid",
  "starter.manufacturing.boms",
  "starter.manufacturing.material-issuances",
  "starter.manufacturing.quality-checks",
  "starter.manufacturing.work-orders",
  "starter.material",
  "starter.member",
  "starter.mfg",
  "starter.movement",
  "starter.notification-prefs",
  "starter.notifications",
  "starter.notifications-inbox",
  "starter.po",
  "starter.pos-cart",
  "starter.pos.",
  "starter.pos.ack-repair-v2",
  "starter.pos.cash-limits",
  "starter.pos.cash-movements",
  "starter.pos.exception-reviews",
  "starter.pos.held-bills",
  "starter.pos.master-outbox",
  "starter.pos.master-outbox-dead",
  "starter.pos.master-sale-acks",
  "starter.pos.outbox-close-exceptions",
  "starter.pos.pin-credentials",
  "starter.pos.register-code",
  "starter.pos.sale-sequence",
  "starter.pos.sales",
  "starter.pos.shift-conflict",
  "starter.pos.shift-history",
  "starter.pos.shift-v2",
  "starter.print.settings",
  "starter.procurement",
  "starter.procurement.gr",
  "starter.procurement.po",
  "starter.procurement.vendors",
  "starter.projects.timesheets",
  "starter.promo",
  "starter.quality",
  "starter.quotation",
  "starter.sales",
  "starter.sales.customers",
  "starter.sales.delivery-orders",
  "starter.sales.leads",
  "starter.sales.orders",
  "starter.sales.quotations",
  "starter.search-recent",
  "starter.seed-purged",
  "starter.settings.audit-logs.hidden",
  "starter.setup.completed",
  "starter.shellEntranceDone",
  "starter.stock",
  "starter.sync.cashier-cursor",
  "starter.sync.db-epoch",
  "starter.sync.live-collections-rev",
  "starter.sync.live-cursor",
  "starter.sync.live-full-at",
  "starter.sync.store-chunk",
  "starter.sync.store-chunk-cursor",
  "starter.theme",
  "starter.trial",
  "starter.trial.startedAt",
  "starter.ui-language",
  "starter.valuation",
  "starter.vendor",
  "starter.voucher",
  "starter.work-order",
]
