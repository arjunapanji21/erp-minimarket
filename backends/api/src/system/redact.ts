/**
 * R10: penyaring rahasia & data pribadi untuk paket support. Prinsip: lebih baik
 * terlalu banyak disensor daripada membocorkan PIN, token perangkat, kode pairing,
 * kunci lisensi, sandi, email, atau nomor telepon pelanggan.
 *
 * Jangan sensor flag boolean (`needsPin`) atau nama file backup (`backup_*.db`) —
 * itu merusak diagnosa paket support.
 */
const SECRET_KEY =
  /^(pin|pinHash|pinSalt|password|passwd|sandi|secret|token|deviceToken|hash|salt|licen[cs]eKey|licenseKey|pairing|pairingCode|apikey|api_key|authorization|cookie|session|x-kit-admin|approverPin|forceClosePin|ownerPin|currentPin)$/i;
const PII_KEY = /^(email|phone|telp|telepon|hp|whatsapp|wa|address|alamat|nik|ktp|npwp)$/i;

/** Nama file backup / path .db — jangan dipotong regex token panjang. */
function looksLikeBackupOrDbPath(s: string): boolean {
  return /backup[_-]/i.test(s) || /\.db$/i.test(s) || /kit-master/i.test(s);
}

const PATTERNS: Array<[RegExp, string]> = [
  // Kunci lisensi offline (LIC1.<payload>.<sig>) dan kode permintaan.
  [/\bLIC1\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/g, "[LISENSI-DISENSOR]"],
  // Header/JSON bernama rahasia: "pin":"1234", x-device-token: abc
  [
    /("?(?:pin|pinHash|pinSalt|password|token|deviceToken|pairingCode|code|secret|licenseKey|approverPin|forceClosePin|ownerPin|currentPin)"?\s*[:=]\s*)"[^"]*"/gi,
    '$1"[DISENSOR]"',
  ],
  [/((?:x-device-token|x-user-session|x-kit-admin|authorization|PAIRING_CODE)\s*[:=]\s*)[^\s,;"]+/gi, "$1[DISENSOR]"],
  // #79: browser device cookie (Cookie / Set-Cookie headers).
  [/((?:__Host-)?kit_device=)[^\s,;"]+/gi, "$1[DISENSOR]"],
  // #83: rahasia akses online (log frpc / env tunnel) — nilai apa pun setelah nama kunci.
  [/((?:KIT_TUNNEL_TOKEN|KIT_FRP_AUTH_TOKEN|KIT_FRPC_ADMIN_PW|privilege_key|metadatas?\.token|auth\.token)\s*[:=]\s*)"?[^\s,;"]+"?/gi, '$1"[DISENSOR]"'],
  // Email & nomor telepon Indonesia.
  [/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, "[EMAIL]"],
  [/(?<![\d.])(?:\+62|62|0)8\d{7,11}(?!\d)/g, "[TELEPON]"],
];

/** Token acak panjang — jangan cocokkan nama backup. */
const TOKEN_RE = /\b[A-Za-z0-9_-]{40,}\b/g;

export function redactText(text: string): string {
  let out = text;
  for (const [re, rep] of PATTERNS) out = out.replace(re, rep);
  out = out.replace(TOKEN_RE, (match) => (looksLikeBackupOrDbPath(match) ? match : "[TOKEN?]"));
  return out;
}

/** Daftar kunci rahasia/pribadi bawaan, untuk dicantumkan di header berkas yang diaudit. */
export function redactionKeyPatterns(): { rahasia: string; pribadi: string } {
  return { rahasia: SECRET_KEY.source, pribadi: PII_KEY.source };
}

/**
 * Tambahan per pemanggil: `piiKeys` = kunci tambahan yang nilainya selalu diganti `[DATA-PRIBADI]`;
 * `plainKeys` = kunci identitas sistem (id, nomor nota) yang nilai string-nya tidak disaring pola teks
 * (id panjang seperti `exc-late-cash-<uuid>` jangan dirusak jadi `[TOKEN?]`). Kunci rahasia tetap menang.
 */
export type RedactExtra = { piiKeys?: RegExp; plainKeys?: RegExp };

export function redactValue(value: unknown, depth = 0, extra?: RedactExtra): unknown {
  if (depth > 12) return "[…]";
  if (typeof value === "string") return redactText(value);
  if (typeof value === "boolean" || typeof value === "number" || value === null || value === undefined) {
    return value;
  }
  if (Array.isArray(value)) return value.map((v) => redactValue(v, depth + 1, extra));
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [key, v] of Object.entries(value as Record<string, unknown>)) {
      if (SECRET_KEY.test(key)) out[key] = v === null || v === undefined || v === "" ? v : "[DISENSOR]";
      else if (PII_KEY.test(key) || extra?.piiKeys?.test(key)) out[key] = v ? "[DATA-PRIBADI]" : v;
      else if ((typeof v === "string" || (Array.isArray(v) && v.every((x) => typeof x === "string"))) && extra?.plainKeys?.test(key)) out[key] = v;
      else out[key] = redactValue(v, depth + 1, extra);
    }
    return out;
  }
  return value;
}
