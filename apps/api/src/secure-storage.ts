import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { readFile } from "node:fs/promises";

import { config } from "./config";

let encryptionKeyPromise: Promise<Buffer> | undefined;

async function encryptionKey() {
  if (!config.IMPORT_RESULT_ENCRYPTION_KEY_FILE) {
    throw new Error("IMPORT_RESULT_ENCRYPTION_KEY_FILE must be configured");
  }
  encryptionKeyPromise ??= readFile(config.IMPORT_RESULT_ENCRYPTION_KEY_FILE).then(
    (key) => {
      if (key.byteLength !== 32) {
        throw new Error("Import-result encryption key must contain 256 bits");
      }
      return key;
    },
  );
  return encryptionKeyPromise;
}

export async function encryptPayload(value: unknown) {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", await encryptionKey(), iv);
  const encrypted = Buffer.concat([
    cipher.update(JSON.stringify(value), "utf8"),
    cipher.final(),
  ]);
  return Buffer.concat([iv, cipher.getAuthTag(), encrypted]).toString("base64url");
}

export async function decryptPayload<T>(payload: string): Promise<T> {
  const encoded = Buffer.from(payload, "base64url");
  if (encoded.byteLength < 29) {
    throw new Error("Encrypted import payload is invalid");
  }
  const iv = encoded.subarray(0, 12);
  const tag = encoded.subarray(12, 28);
  const encrypted = encoded.subarray(28);
  const decipher = createDecipheriv("aes-256-gcm", await encryptionKey(), iv);
  decipher.setAuthTag(tag);
  const plaintext = Buffer.concat([
    decipher.update(encrypted),
    decipher.final(),
  ]).toString("utf8");
  return JSON.parse(plaintext) as T;
}
