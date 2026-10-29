// i18n self-check (R9-01): pastikan tidak ada teks UI berbahasa Inggris baru di layar yang
// terjangkau kit minimarket. Pemindai berbasis AST TypeScript (bukan regex) — melihat teks JSX,
// atribut/prop tampilan (label/title/description/...), toast/pesan galat, dan `new Error(...)`.
// String yang dibungkus tx()/t()/translateKnownLabel() dianggap sudah bilingual.
// Daftar kata Inggris disematkan agar tidak bergantung pada /usr/share/dict di CI.
import fs from "node:fs"
import path from "node:path"
import ts from "typescript"

const ROOT = path.resolve(import.meta.dirname, "..")
// Modul yang disembunyikan di kit (availableInKit:false) — tidak diwajibkan diterjemahkan.
const HIDDEN = /(^|\/)(components\/hr\/|pages\/(attendance-leaves|bill-of-materials|budgeting-expense|employees|files|material-issuance|payroll|performance|productions|project-detail|projects|quality-checks|reminders|timesheets|valuations-reports)-page\.tsx$|lib\/(attendance-geofence-store|attendance-store|bom-store|budgeting-store|employees-store|files-store|material-issuance-store|payroll-store|performance-store|projects|quality-check-store|reminders-store|timesheet-store|work-order-store|erp-modules|navigation)\.ts$|lib\/licensing\/)/

const SKIP_ATTR = /^(className|key|id|value|defaultValue|type|variant|href|to|htmlFor|name|form|src|size|side|align|role|data-.*|accept|autoComplete|inputMode|pattern|step|min|max|target|rel|method|orientation|sideOffset|asChild|mode|dir|lang|style|width|height|tabIndex|layout|icon)$/
const PROPS = new Set(["label", "title", "description", "message", "placeholder", "header", "emptyMessage", "searchPlaceholder", "subtitle", "helper", "hint", "text", "detail", "summary", "confirmLabel", "cancelLabel", "error", "reason", "submitLabel", "actionLabel", "tooltip", "caption", "body", "note"])
const CALL = /^(toast(\.\w+)?|notify\w*|commit|run|setError|setMessage|setFormError|setNotice|setStatusText|showError|alert|confirm|window\.confirm|window\.alert|fail)$/
const LANG_TEST = /\blang\b|language|isId|uiLang/
const BILINGUAL = /^(tx|t|translateKnownLabel|navItemTitle|navModuleLabel)$/

const EN = new Set(`a about above access account accounts action actions active add added address adjust adjustment after again all allow already also amount an and any app apply approve approved archive are as ask at attach available back balance be before below between bill bills by can cancel cancelled cannot change changes check choose clear click close closed code collect column columns complete completed confirm connect connected contact continue copy cost could count create created current customer customers date day days default delete deleted delivered description details device disable disabled discount do does done download draft due duplicate each edit empty enable enabled end enter entries entry error every expired export failed field file files filter filters find first for found from full get go has have here hide history if import in include info information invalid invoice invoices is it item items last later learn leave less level limit line lines link list load loading lock locked manage mark may method missing more move must my name new next no none not note nothing now number of off on once one only open optional or order orders other out over overdue page paid password pay payment payments pending period phone please pending post posted preview previous price print process product products quantity read ready receive received record records refresh reject rejected remove report reports required reset restore retry review role rows rule rules run sales save saved search see select selected send sent session set settings should show sign since some start status still stock store submit success summary supplier suppliers sync system table tax than that the their them then there these this those time to today total try turn type unable undo unit units unknown up update updated upload use used user users using valid value view want warning was we when which will with without you your yet week month year reason payment open close shift price cash change receipt print customer barcode scan scanner category categories brand vendor warehouse location locations transfer movement movements adjustment opening closing returned return returns refund approved approval workflow request requests purchase sale sold buy deliveries delivery toggle sidebar ago min just printing print cloud publish role roles today yesterday tomorrow general trading supplies packaging safety office blacklisted hold award awarded expire expires expired generated opening manage overview recent latest top best low high left right upcoming`.split(/\s+/))
const ID = new Set("yang dan untuk tidak dengan belum sudah baru simpan hapus batal di ke dari ini itu atau pada akan bisa tanpa harus per oleh sebagai saat jika bila kas stok nota toko barang harga jumlah tanggal nama cari tambah ubah buka tutup lihat pilih semua lain masuk keluar aktif nonaktif berhasil gagal wajib diisi dibuat disimpan dihapus diperbarui pemasok pelanggan lokasi akun pengguna peran tagihan faktur kata sandi lalu lagi atur sesuai".split(" "))
const LOAN = new Set("total status edit item items member promo voucher data sku po gr pr rfq email username online offline id ok pin pos qr qris csv pdf rp idr ppn npwp ar ap gl kpi sla url api lan ip master slave kasir owner admin manager supervisor draft hwid backup login logout shift refund void subtotal transfer label outlet debit memo sidebar min".split(" "))

// String Inggris yang disengaja (nama bahasa, istilah teknis, kode). Tambahkan hanya dengan alasan.
const ALLOW = new Set<string>(["English", "Bahasa Indonesia", "Set", "BILL-2009"]) // "Set" = satuan; BILL-2009 = contoh placeholder

export function isEnglish(raw: string): boolean {
  const s = raw.replace(/\$\{[^}]*\}/g, " ").replace(/https?:\S+/g, " ").replace(/\s+/g, " ").trim()
  if (!/[A-Za-z]{3,}/.test(s) || ALLOW.has(s)) return false
  if (/^[a-z0-9_.:/-]+$/.test(s)) return false // kunci/kode/kelas CSS
  const words = (s.match(/[A-Za-z][A-Za-z']+/g) ?? []).map((w) => w.toLowerCase())
  if (!words.length || words.some((w) => ID.has(w))) return false
  const content = words.filter((w) => !LOAN.has(w))
  if (!content.length) return false
  const en = content.filter((w) => EN.has(w) || EN.has(w.replace(/s$/, "")) || EN.has(w.replace(/ed$/, "")) || EN.has(w.replace(/d$/, "")) || EN.has(w.replace(/ing$/, "")))
  return en.length >= 1 && en.length / content.length >= 0.6
}

type Hit = { file: string; line: number; text: string }
export function scanSource(file: string, src: string): Hit[] {
  const sf = ts.createSourceFile(file, src, ts.ScriptTarget.Latest, true, file.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS)
  const hits: Hit[] = []
  const strOf = (n: ts.Node): string | null =>
    ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n) ? n.text
    : ts.isTemplateExpression(n) ? n.head.text + n.templateSpans.map((s) => "${}" + s.literal.text).join("") : null
  const leaves = (n: ts.Node | undefined, out: ts.Node[] = []): ts.Node[] => {
    if (!n) return out
    if (ts.isParenthesizedExpression(n) || ts.isAsExpression(n)) return leaves(n.expression, out)
    if (ts.isConditionalExpression(n)) { if (!LANG_TEST.test(n.condition.getText(sf))) { leaves(n.whenTrue, out); leaves(n.whenFalse, out) } return out }
    if (ts.isBinaryExpression(n) && (n.operatorToken.kind === ts.SyntaxKind.QuestionQuestionToken || n.operatorToken.kind === ts.SyntaxKind.BarBarToken)) return leaves(n.right, out)
    if (strOf(n) != null) out.push(n)
    return out
  }
  const hit = (n: ts.Node, text: string) => {
    const t = text.replace(/\s+/g, " ").trim()
    if (isEnglish(t)) hits.push({ file, line: sf.getLineAndCharacterOfPosition(n.getStart(sf)).line + 1, text: t })
  }
  const hitExpr = (e: ts.Node | undefined) => { for (const l of leaves(e)) hit(l, strOf(l)!) }
  const visit = (n: ts.Node): void => {
    if (ts.isJsxText(n)) hit(n, n.text)
    else if (ts.isJsxAttribute(n) && n.initializer) {
      if (!SKIP_ATTR.test(n.name.getText(sf))) {
        const init = n.initializer
        if (ts.isJsxExpression(init)) hitExpr(init.expression)
        else if (ts.isStringLiteral(init)) hit(init, init.text)
      }
    } else if (ts.isJsxExpression(n) && n.expression && (ts.isJsxElement(n.parent) || ts.isJsxFragment(n.parent))) hitExpr(n.expression)
    else if (ts.isPropertyAssignment(n)) { if (PROPS.has(n.name.getText(sf).replace(/['"]/g, ""))) hitExpr(n.initializer) }
    else if (ts.isCallExpression(n)) {
      const callee = n.expression.getText(sf)
      if (BILINGUAL.test(callee)) return
      if (CALL.test(callee)) for (const a of n.arguments) hitExpr(a)
    } else if (ts.isNewExpression(n) && /Error$/.test(n.expression.getText(sf)) && n.arguments?.[0]) hitExpr(n.arguments[0])
    ts.forEachChild(n, visit)
  }
  visit(sf)
  return hits
}

function walk(dir: string, out: string[] = []): string[] {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name)
    if (e.isDirectory()) walk(p, out)
    else if (/\.(tsx|ts)$/.test(e.name) && !/\.d\.ts$/.test(e.name)) out.push(p)
  }
  return out
}

let pass = 0
// 1) Detektor sendiri harus benar.
const eq = (a: unknown, b: unknown, m: string) => { if (a !== b) { console.error("GAGAL:", m); process.exit(1) } pass++ }
eq(isEnglish("Save changes"), true, "Inggris terdeteksi")
eq(isEnglish("Simpan perubahan"), false, "Indonesia lolos")
eq(isEnglish("Total item"), false, "kata serapan lolos")
eq(isEnglish("text-muted-foreground"), false, "kelas CSS lolos")
eq(scanSource("x.tsx", `const a = <p>{tx("Save", "Simpan")}</p>`).length, 0, "tx() dianggap bilingual")
eq(scanSource("x.tsx", `const a = <Button>Delete selected</Button>`).length, 1, "JSX Inggris tertangkap")
eq(scanSource("x.ts", `throw new Error("Customer not found")`).length, 1, "pesan galat Inggris tertangkap")

// 2) Seluruh layar/lib kit tidak boleh punya teks Inggris baru.
const files = walk(path.join(ROOT, "src"))
  .filter((f) => !HIDDEN.test(path.relative(path.join(ROOT, "src"), f).split(path.sep).join("/")))
const all: Hit[] = []
for (const f of files) all.push(...scanSource(path.relative(ROOT, f), fs.readFileSync(f, "utf8")))
if (all.length) {
  console.error(`i18n self-check: ${all.length} teks Inggris di layar kit (bungkus dengan tx(en, id) atau terjemahkan):`)
  for (const h of (process.env.I18N_ALL ? all : all.slice(0, 50))) console.error(`  ${h.file}:${h.line}  ${JSON.stringify(h.text)}`)
  process.exit(1)
}
pass++
console.log(`i18n self-check: ${pass} lulus (${files.length} file dipindai)`)
