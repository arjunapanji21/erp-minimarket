/**
 * Document printing (laporan A4 / nota / label).
 *
 * - **Tauri (native):** `invoke("print_html")` → jendela cetak visible + dialog OS
 *   (macOS NSPrintPanel, Windows ShowPrintUI SYSTEM, Linux GTK).
 *   Command Rust async — sync + jendela hidden membekukan app di Windows.
 * - **Fallback desktop:** iframe/`window.print()` bila native gagal.
 * - **Browser (web):** popup / iframe + `window.print()`.
 *
 * Struk thermal/dot-matrix tetap lewat `print-service` / `print_raw`.
 */

import { isDesktopRuntime } from "@/lib/save-blob"

export type BrowserPrintMode = "native" | "popup" | "iframe" | "same-window"

export type BrowserPrintResult =
  | { ok: true; mode: BrowserPrintMode }
  | { ok: false; error: string }

type PrintOptions = {
  title?: string
  /** Extra CSS injected into the print document (before app styles). */
  extraCss?: string
  /** Explicit root; default = first `[data-print-root]` in the document. */
  root?: Element | null
}

/** Inline linked stylesheets so the native print WebView (file://) renders correctly. */
async function collectStyleTags(): Promise<string> {
  const chunks: string[] = []
  document.querySelectorAll("style").forEach((node) => {
    chunks.push(node.outerHTML)
  })
  const links = Array.from(
    document.querySelectorAll('link[rel="stylesheet"]'),
  ) as HTMLLinkElement[]
  await Promise.all(
    links.map(async (link) => {
      const href = link.href
      if (!href) {
        chunks.push(link.outerHTML)
        return
      }
      try {
        const res = await fetch(href)
        if (!res.ok) throw new Error(String(res.status))
        const css = await res.text()
        chunks.push(`<style data-print-href="${escapeHtml(href)}">${css}</style>`)
      } catch {
        chunks.push(link.outerHTML)
      }
    }),
  )
  return chunks.join("\n")
}

/** Make a print-root clone visible in the print document (strip screen-only hide). */
function serializePrintRoot(root: Element): string {
  const clone = root.cloneNode(true) as HTMLElement
  clone.classList.remove("hidden")
  clone.removeAttribute("hidden")
  clone.style.display = "block"
  clone.style.width = "100%"
  clone.style.maxWidth = "none"
  clone.style.margin = "0"
  clone.style.padding = clone.style.padding || "0"
  clone.style.visibility = "visible"
  clone.style.position = "static"

  // Reveal Tailwind `hidden print:flex|block` sections for the print document
  // (we always treat this document as print-oriented).
  clone.querySelectorAll(".hidden").forEach((node) => {
    const el = node as HTMLElement
    const cls = el.className || ""
    if (
      cls.includes("print:flex") ||
      cls.includes("print:block") ||
      cls.includes("print:table") ||
      cls.includes("print:grid")
    ) {
      el.classList.remove("hidden")
      if (cls.includes("print:flex")) el.style.display = "flex"
      else if (cls.includes("print:grid")) el.style.display = "grid"
      else if (cls.includes("print:table")) el.style.display = "table"
      else el.style.display = "block"
    }
  })

  // Hide screen-only chrome marked print:hidden
  clone.querySelectorAll("*").forEach((node) => {
    const el = node as HTMLElement
    const cls = el.className || ""
    if (typeof cls === "string" && cls.includes("print:hidden")) {
      el.style.display = "none"
    }
  })

  return clone.outerHTML
}

async function buildDocumentHtml(bodyHtml: string, options?: PrintOptions): Promise<string> {
  const title = options?.title?.trim() || document.title || "Cetak"
  const styles = await collectStyleTags()
  // Paksa token terang: tanpa ini, --root-background gelap + warna
  // foreground tombol membuat popup/native print tetap gelap (sulit dibaca).
  const baseCss = `
    :root, html, body {
      --background: #ffffff !important;
      --foreground: #0a0a0a !important;
      --card: #ffffff !important;
      --card-foreground: #0a0a0a !important;
      --popover: #ffffff !important;
      --popover-foreground: #0a0a0a !important;
      --secondary: #f5f5f5 !important;
      --secondary-foreground: #171717 !important;
      --muted: #f5f5f5 !important;
      --muted-foreground: #525252 !important;
      --accent: #f5f5f5 !important;
      --accent-foreground: #171717 !important;
      --border: #d4d4d4 !important;
      --input: #d4d4d4 !important;
      --root-background: #ffffff !important;
      --primary-foreground: #0a0a0a !important;
      color-scheme: light !important;
    }
    html, body {
      margin: 0;
      padding: 12px;
      background: #fff !important;
      color: #0a0a0a !important;
      -webkit-print-color-adjust: exact;
      print-color-adjust: exact;
    }
    [data-print-root] {
      display: block !important;
      width: 100% !important;
      max-width: none !important;
      visibility: visible !important;
      background: #fff !important;
      color: #0a0a0a !important;
    }
    [data-print-root] table {
      width: 100%;
      border-collapse: collapse;
      table-layout: auto;
      font-size: 10pt;
      color: #0a0a0a !important;
    }
    [data-print-root] th,
    [data-print-root] td {
      border: 1px solid #a3a3a3 !important;
      padding: 4px 6px !important;
      vertical-align: top;
      color: #0a0a0a !important;
      background: #fff !important;
    }
    [data-print-root] th {
      font-weight: 600;
      background: #f5f5f5 !important;
    }
    [data-print-root] .text-muted-foreground,
    [data-print-root] .text-emerald-600,
    [data-print-root] .text-emerald-700,
    [data-print-root] .text-destructive {
      color: #0a0a0a !important;
    }
    img { max-width: 100%; }
    @media print {
      .print\\:hidden { display: none !important; }
      body { padding: 0; }
    }
  `
  return `<!DOCTYPE html>
<html lang="id">
<head>
<meta charset="utf-8"/>
<meta name="viewport" content="width=device-width, initial-scale=1"/>
<title>${escapeHtml(title)}</title>
${styles}
<style>${baseCss}${options?.extraCss ? `\n${options.extraCss}` : ""}</style>
</head>
<body>
${bodyHtml}
</body>
</html>`
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
}

function invokeErrorMessage(error: unknown): string {
  if (typeof error === "string" && error.trim()) return error
  if (error instanceof Error && error.message) return error.message
  if (error && typeof error === "object") {
    const o = error as { message?: unknown; error?: unknown }
    if (typeof o.message === "string" && o.message.trim()) return o.message
    if (typeof o.error === "string" && o.error.trim()) return o.error
  }
  try {
    return JSON.stringify(error)
  } catch {
    return "Gagal membuka dialog cetak"
  }
}

async function printViaNative(html: string, title?: string): Promise<BrowserPrintResult> {
  try {
    const { invoke } = await import("@tauri-apps/api/core")
    await invoke("print_html", { html, title: title?.trim() || undefined })
    return { ok: true, mode: "native" }
  } catch (error) {
    return { ok: false, error: invokeErrorMessage(error) }
  }
}

function triggerPrint(win: Window): void {
  const run = () => {
    try {
      win.focus()
      win.print()
    } catch {
      /* ignore */
    }
  }
  // Wait for styles/images to settle (esp. barcode SVG / logo).
  if (win.document.readyState === "complete") {
    window.setTimeout(run, 300)
  } else {
    win.addEventListener("load", () => window.setTimeout(run, 300), { once: true })
    window.setTimeout(run, 800)
  }
}

function printViaPopup(html: string): BrowserPrintResult {
  // Do NOT pass `noopener` in features — many browsers then return `null`
  // from window.open, which made print appear to "do nothing".
  const win = window.open("about:blank", "_blank", "width=1024,height=768")
  if (!win) {
    return { ok: false, error: "Popup diblokir — izinkan jendela popup untuk mencetak." }
  }
  try {
    win.opener = null
  } catch {
    /* ignore */
  }
  win.document.open()
  win.document.write(html)
  win.document.close()
  const closeLater = () => {
    try {
      win.close()
    } catch {
      /* ignore */
    }
  }
  win.addEventListener("afterprint", closeLater)
  window.setTimeout(closeLater, 120_000)
  triggerPrint(win)
  return { ok: true, mode: "popup" }
}

function printViaIframe(html: string): BrowserPrintResult {
  const existing = document.getElementById("starter-browser-print-frame")
  if (existing) existing.remove()

  const iframe = document.createElement("iframe")
  iframe.id = "starter-browser-print-frame"
  iframe.setAttribute("aria-hidden", "true")
  iframe.style.cssText =
    "position:fixed;right:0;bottom:0;width:0;height:0;border:0;opacity:0;pointer-events:none;"
  document.body.appendChild(iframe)

  const doc = iframe.contentDocument
  const win = iframe.contentWindow
  if (!doc || !win) {
    iframe.remove()
    return { ok: false, error: "Gagal membuat frame cetak." }
  }

  doc.open()
  doc.write(html)
  doc.close()

  const cleanup = () => {
    window.setTimeout(() => {
      try {
        iframe.remove()
      } catch {
        /* ignore */
      }
    }, 1000)
  }
  win.addEventListener("afterprint", cleanup)
  window.setTimeout(cleanup, 120_000)
  triggerPrint(win)
  return { ok: true, mode: "iframe" }
}

async function printDocumentHtml(html: string, options?: PrintOptions): Promise<BrowserPrintResult> {
  if (isDesktopRuntime()) {
    const native = await printViaNative(html, options?.title)
    if (native.ok) return native
    // Jangan biarkan app stuck tanpa dialog: coba iframe lalu popup.
    const iframe = printViaIframe(html)
    if (iframe.ok) return iframe
    const popup = printViaPopup(html)
    if (popup.ok) return popup
    return {
      ok: false,
      error:
        native.error ||
        iframe.error ||
        popup.error ||
        "Dialog cetak tidak tersedia di lingkungan desktop ini.",
    }
  }

  const popup = printViaPopup(html)
  if (popup.ok) return popup
  const iframe = printViaIframe(html)
  if (iframe.ok) return iframe

  try {
    window.print()
    return { ok: true, mode: "same-window" }
  } catch {
    return {
      ok: false,
      error: popup.error || iframe.error || "Dialog cetak tidak tersedia di lingkungan ini.",
    }
  }
}

/**
 * Print the first (or provided) `[data-print-root]` via native (Tauri) or popup/iframe (web).
 */
export async function printPrintRoot(options?: PrintOptions): Promise<BrowserPrintResult> {
  const root =
    options?.root ??
    document.querySelector("[data-print-root]")
  if (!root) {
    return {
      ok: false,
      error: "Konten cetak belum siap. Coba lagi sebentar.",
    }
  }

  const html = await buildDocumentHtml(serializePrintRoot(root), options)
  return printDocumentHtml(html, options)
}

/**
 * Wait for the next paint(s), then print. Use after React state mounts a print root.
 */
export function printPrintRootAfterPaint(
  options?: PrintOptions & { getRoot?: () => Element | null },
): Promise<BrowserPrintResult> {
  return new Promise((resolve) => {
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        void (async () => {
          const root =
            options?.getRoot?.() ?? options?.root ?? document.querySelector("[data-print-root]")
          resolve(await printPrintRoot({ ...options, root }))
        })()
      })
    })
  })
}

/** Print arbitrary HTML body (already includes inline styles if needed). */
export async function printHtmlBody(
  bodyHtml: string,
  options?: PrintOptions,
): Promise<BrowserPrintResult> {
  const html = await buildDocumentHtml(bodyHtml, options)
  return printDocumentHtml(html, options)
}
