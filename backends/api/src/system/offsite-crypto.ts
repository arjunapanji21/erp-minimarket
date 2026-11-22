/**
 * Enkripsi file backup untuk offsite (S3): gzip → AES-256-GCM.
 *
 * Format berkas:
 *   [magic 6B "LKBK1\0"] [salt 16B] [iv 12B] [ciphertext…] [auth tag 16B]
 * Kunci = scrypt(passphrase, salt). Passphrase TIDAK disimpan di berkas/objek S3;
 * kehilangan passphrase = backup tidak bisa dibuka.
 */
import { createCipheriv, createDecipheriv, randomBytes, scryptSync } from "node:crypto";
import { appendFile, open, rm, stat } from "node:fs/promises";
import { createReadStream, createWriteStream } from "node:fs";
import { createGunzip, createGzip } from "node:zlib";
import { pipeline } from "node:stream/promises";

const MAGIC = Buffer.from("LKBK1\0", "binary");
const SALT_LEN = 16;
const IV_LEN = 12;
const TAG_LEN = 16;
const HEADER_LEN = MAGIC.length + SALT_LEN + IV_LEN;

function deriveKey(passphrase: string, salt: Buffer): Buffer {
  return scryptSync(passphrase, salt, 32, { N: 16384, r: 8, p: 1 });
}

export async function encryptBackupFile(srcFile: string, dstFile: string, passphrase: string): Promise<void> {
  if (!passphrase) throw new Error("passphrase backup offsite kosong");
  const salt = randomBytes(SALT_LEN);
  const iv = randomBytes(IV_LEN);
  const cipher = createCipheriv("aes-256-gcm", deriveKey(passphrase, salt), iv);
  const out = createWriteStream(dstFile);
  await new Promise<void>((resolve, reject) => {
    out.write(Buffer.concat([MAGIC, salt, iv]), (err) => (err ? reject(err) : resolve()));
  });
  await pipeline(createReadStream(srcFile), createGzip(), cipher, out);
  await appendFile(dstFile, cipher.getAuthTag());
}

/**
 * Streaming decrypt: plaintext is written before the GCM tag is checked at the end of the stream,
 * so on any failure the partial/unauthenticated output is removed — callers only ever see a file
 * that passed tag verification.
 */
export async function decryptBackupFile(srcFile: string, dstFile: string, passphrase: string): Promise<void> {
  const { size } = await stat(srcFile);
  if (size < HEADER_LEN + TAG_LEN) throw new Error("berkas backup terlalu kecil");
  const fh = await open(srcFile, "r");
  try {
    const header = Buffer.alloc(HEADER_LEN);
    const tag = Buffer.alloc(TAG_LEN);
    await fh.read(header, 0, HEADER_LEN, 0);
    await fh.read(tag, 0, TAG_LEN, size - TAG_LEN);
    if (!header.subarray(0, MAGIC.length).equals(MAGIC)) throw new Error("format backup tidak dikenali");
    const salt = header.subarray(MAGIC.length, MAGIC.length + SALT_LEN);
    const iv = header.subarray(MAGIC.length + SALT_LEN, HEADER_LEN);
    const decipher = createDecipheriv("aes-256-gcm", deriveKey(passphrase, salt), iv);
    decipher.setAuthTag(tag);
    try {
      await pipeline(
        createReadStream(srcFile, { start: HEADER_LEN, end: size - TAG_LEN - 1 }),
        decipher,
        createGunzip(),
        createWriteStream(dstFile),
      );
    } catch (error) {
      await rm(dstFile, { force: true });
      throw error;
    }
  } finally {
    await fh.close();
  }
}
