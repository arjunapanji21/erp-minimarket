/**
 * Simpan blob ke disk: desktop Tauri → folder Downloads (invoke save_download);
 * browser → unduhan `<a download>`.
 *
 * WebView Tauri sering gagal unduh blob URL dengan NSURLErrorDomain -999
 * (request dibatalkan) — jalur invoke menghindari itu.
 */

export function isDesktopRuntime(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window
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
    return "Gagal menyimpan file"
  }
}

export async function saveBlob(blob: Blob, fileName: string): Promise<string> {
  if (isDesktopRuntime()) {
    try {
      const { invoke } = await import("@tauri-apps/api/core")
      const bytes = Array.from(new Uint8Array(await blob.arrayBuffer()))
      // Tauri 2: camelCase fileName → file_name di Rust.
      return await invoke<string>("save_download", { fileName, bytes })
    } catch (error) {
      throw new Error(invokeErrorMessage(error))
    }
  }
  const url = URL.createObjectURL(blob)
  const a = document.createElement("a")
  a.href = url
  a.download = fileName
  document.body.appendChild(a)
  a.click()
  a.remove()
  // Jangan revoke segera — WebKit membatalkan unduhan (error -999).
  setTimeout(() => URL.revokeObjectURL(url), 60_000)
  return fileName
}
