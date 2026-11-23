/**
 * Cetak label barcode (Master Item): kolom numerik, ukuran label/kertas, desainer template,
 * pratinjau + geser posisi, dan isi dokumen cetak (@page, halaman, posisi label).
 * Desktop 1366x768 dan HP 390x844 (tanpa scroll horizontal). Printer fisik tidak diuji.
 */
import { expect, test, type Page } from "@playwright/test"
import { pairAndLogin, stack } from "./support/app.ts"

async function stubPrint(page: Page) {
  // Force the iframe path (no popup) and keep print() a no-op so the print HTML can be read.
  await page.addInitScript(() => {
    window.open = () => null
    window.print = () => undefined
  })
}

async function openLabelDialog(page: Page) {
  await page.goto(`${stack().base}/inventory`)
  const menu = page.getByRole("button", { name: "Buka menu" }).first()
  await menu.waitFor({ timeout: 30_000 })
  await menu.click()
  await page.getByRole("menuitem", { name: /Cetak label barcode/ }).click()
  const dialog = page.getByRole("dialog")
  await expect(dialog.getByRole("heading", { name: "Cetak label barcode" })).toBeVisible()
  return dialog
}

async function printHtml(page: Page): Promise<string> {
  const frame = page.locator("#starter-browser-print-frame")
  await frame.waitFor({ state: "attached", timeout: 10_000 })
  return page.evaluate(
    () =>
      (document.getElementById("starter-browser-print-frame") as HTMLIFrameElement).contentDocument!
        .documentElement.outerHTML,
  )
}

async function noHorizontalScroll(page: Page) {
  const overflow = await page.evaluate(() => {
    const dlg = document.querySelector("[role=dialog]") as HTMLElement | null
    return {
      doc: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      dialog: dlg ? dlg.scrollWidth - dlg.clientWidth : 0,
    }
  })
  expect(overflow.doc).toBeLessThanOrEqual(1)
  expect(overflow.dialog).toBeLessThanOrEqual(1)
}

test.describe("label barcode — desktop", () => {
  test("kolom numerik, offset, template, dan dokumen cetak", async ({ page }) => {
    const errors: string[] = []
    page.on("pageerror", (e) => errors.push(String(e).slice(0, 300)))
    await stubPrint(page)
    await pairAndLogin(page)
    let dialog = await openLabelDialog(page)

    // R1: Kolom bisa dikosongkan (tidak valid → tombol cetak mati), lalu diisi bebas.
    const cols = dialog.getByLabel("Kolom")
    await cols.fill("")
    await expect(dialog.getByText("Isi angka 1–10")).toBeVisible()
    await expect(dialog.getByRole("button", { name: /^Cetak \d+ label$/ })).toBeDisabled()
    await cols.fill("3")
    await expect(dialog.getByTestId("label-total")).toContainText("3 kolom")

    // R2: ukuran + jarak dapat diketik.
    await dialog.getByLabel("Jarak horizontal").fill("2")
    await dialog.getByLabel(/Qty label/).first().fill("4")
    await expect(dialog.getByRole("button", { name: "Cetak 4 label" })).toBeEnabled()
    await expect(dialog.getByTestId("label-total")).toContainText("2 halaman")

    // R4: geser posisi via panah + seret + reset.
    await dialog.getByRole("button", { name: "Geser ke kanan" }).click()
    await dialog.getByRole("button", { name: "Geser ke kanan" }).click()
    await dialog.getByRole("button", { name: "Geser ke atas" }).click()
    await expect(dialog.getByTestId("label-offset")).toHaveText("Geser X 1 mm · Y -0,5 mm")
    const preview = dialog.getByTestId("label-print-preview")
    const box = (await preview.boundingBox())!
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
    await page.mouse.down()
    await page.mouse.move(box.x + box.width / 2 + 30, box.y + box.height / 2, { steps: 4 })
    await page.mouse.up()
    await expect(dialog.getByTestId("label-offset")).not.toHaveText("Geser X 1 mm · Y -0,5 mm")
    await dialog.getByRole("button", { name: "Reset posisi" }).click()
    await expect(dialog.getByTestId("label-offset")).toHaveText("Geser X 0 mm · Y 0 mm")
    await dialog.getByRole("button", { name: "Geser ke kanan" }).click()

    // R3: desainer — tambah teks bebas, simpan template.
    await dialog.getByRole("tab", { name: "Desain label" }).click()
    await dialog.getByRole("button", { name: "Teks bebas" }).first().click()
    await expect(dialog.getByLabel("Teks", { exact: true })).toBeVisible()
    await dialog.getByLabel("Teks", { exact: true }).fill("PROMO")
    await dialog.getByLabel(/Nama template/).fill("E2E Rak")
    await dialog.getByRole("button", { name: "Simpan template" }).click()
    await expect(page.getByText('Template "E2E Rak" disimpan di perangkat ini')).toBeVisible()
    await page.screenshot({ path: "e2e/.results/label-designer-desktop.png" })

    // Cetak: dokumen cetak memakai @page roll 3 kolom (3×33 + 2×2 = 103 mm) dan offset 0,5 mm.
    await dialog.getByRole("button", { name: "Cetak 4 label" }).click()
    const html = await printHtml(page)
    expect(html).toContain("@page { size: 103mm 15mm; margin: 0; }")
    expect(html.match(/class="ibl-page"/g)?.length).toBe(2)
    expect(html).toContain("left: 0.5mm")
    expect(html).toContain("PROMO")

    // Pengaturan + template tersimpan per perangkat.
    const saved = await page.evaluate(() => ({
      settings: JSON.parse(localStorage.getItem("starter.label-print.settings") ?? "{}"),
      templates: JSON.parse(localStorage.getItem("starter.label-print.templates") ?? "[]"),
    }))
    expect(saved.settings.columns).toBe(3)
    expect(saved.settings.offsetXMm).toBe(0.5)
    expect(saved.templates[0].name).toBe("E2E Rak")
    expect(saved.settings.templateId).toBe(saved.templates[0].id)

    dialog = await openLabelDialog(page)
    await expect(dialog.getByLabel("Kolom")).toHaveValue("3")
    await expect(dialog.getByTestId("label-offset")).toHaveText("Geser X 0,5 mm · Y 0 mm")
    await page.screenshot({ path: "e2e/.results/label-dialog-desktop.png" })
    expect(errors).toEqual([])
  })
})

test.describe("label barcode — HP", () => {
  test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true })

  test("HP 390x844: form, desainer, pratinjau tanpa scroll horizontal", async ({ page }) => {
    const errors: string[] = []
    page.on("pageerror", (e) => errors.push(String(e).slice(0, 300)))
    await stubPrint(page)
    await pairAndLogin(page)
    const dialog = await openLabelDialog(page)
    await noHorizontalScroll(page)
    await dialog.getByLabel("Kolom").fill("2")
    await expect(dialog.getByTestId("label-total")).toContainText("2 kolom")
    await dialog.getByRole("tab", { name: "Desain label" }).click()
    await expect(dialog.getByRole("application", { name: "Kanvas desain label" })).toBeVisible()
    await noHorizontalScroll(page)
    await dialog.getByTestId("label-print-preview").scrollIntoViewIfNeeded()
    await expect(dialog.getByRole("button", { name: "Geser ke bawah" })).toBeVisible()
    await page.screenshot({ path: "e2e/.results/label-dialog-mobile.png", fullPage: false })
    expect(errors).toEqual([])
  })
})
