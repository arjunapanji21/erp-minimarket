/**
 * Siklus hidup sidecar (E02): API berhenti sendiri bila aplikasi desktop induknya
 * mati (crash, force-quit, logoff) sehingga port 8787 tidak dipegang proses yatim.
 * - `KIT_PARENT_STDIN=1`: stdin = pipe dari Tauri; pipe tertutup → induk mati.
 * - `KIT_PARENT_PID`: cadangan — cek berkala apakah PID induk masih hidup.
 * - `POST /admin/shutdown` (loopback + x-kit-admin): aplikasi baru mengambil alih port.
 */

type ShutdownHandler = () => Promise<void>;

let handler: ShutdownHandler | null = null;
let stopping = false;

export function registerShutdown(fn: ShutdownHandler): void {
  handler = fn;
}

export function requestShutdown(reason: string): void {
  if (stopping) return;
  stopping = true;
  // eslint-disable-next-line no-console
  console.log(`@starter/api berhenti: ${reason}`);
  const hardExit = setTimeout(() => process.exit(0), 5_000);
  hardExit.unref();
  void (handler ? handler() : Promise.resolve())
    .catch(() => undefined)
    .finally(() => process.exit(0));
}

export function isProcessAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    // EPERM = ada tetapi milik user lain → anggap hidup.
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
}

export function startParentWatchdog(env: NodeJS.ProcessEnv = process.env): void {
  if (env.KIT_PARENT_STDIN === "1") {
    const onGone = () => requestShutdown("pipe stdin induk tertutup (aplikasi desktop berhenti)");
    process.stdin.on("end", onGone);
    process.stdin.on("close", onGone);
    process.stdin.on("error", onGone);
    process.stdin.resume();
  }
  const parentPid = Number(env.KIT_PARENT_PID ?? "");
  if (Number.isInteger(parentPid) && parentPid > 0) {
    const timer = setInterval(() => {
      if (!isProcessAlive(parentPid)) requestShutdown(`proses induk ${parentPid} tidak ada`);
    }, Number(env.KIT_PARENT_POLL_MS ?? 2_000) || 2_000);
    timer.unref();
  }
}
