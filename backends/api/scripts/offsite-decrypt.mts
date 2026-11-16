/**
 * Pemulihan manual (aplikasi tidak bisa jalan): dekripsi file backup S3 menjadi file .db.
 * Pakai:  OFFSITE_BACKUP_PASSPHRASE='…' node scripts/offsite-decrypt.mts <masuk.db.gz.enc> <keluar.db>
 * Passphrase lewat env agar tidak tertinggal di riwayat perintah/argumen proses.
 */
import { argv, env, exit } from "node:process";

const [src, dst] = argv.slice(2);
const passphrase = env.OFFSITE_BACKUP_PASSPHRASE ?? "";
if (!src || !dst || !passphrase) {
  console.error("Pakai: OFFSITE_BACKUP_PASSPHRASE='…' node scripts/offsite-decrypt.mts <masuk.db.gz.enc> <keluar.db>");
  exit(2);
}
const { decryptBackupFile } = await import(new URL("../dist/system/offsite-crypto.js", import.meta.url).href);
const { verifyBackupFile } = await import(new URL("../dist/system/backups.js", import.meta.url).href);
try {
  await decryptBackupFile(src, dst, passphrase);
} catch {
  console.error("Dekripsi gagal: passphrase salah atau file rusak.");
  exit(1);
}
const check = verifyBackupFile(dst);
console.log(check.ok ? `OK: ${dst} (${check.entities} entitas, integrity_check ok)` : `File terdekripsi tetapi tidak sehat: ${check.detail}`);
exit(check.ok ? 0 : 1);
