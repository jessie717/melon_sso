import { randomBytes } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { resolve } from "node:path";

const keyPath = resolve(".local-secrets/rate-limit-hmac.key");
await mkdir(resolve(".local-secrets"), { recursive: true });

try {
  await writeFile(keyPath, randomBytes(32), { flag: "wx", mode: 0o600 });
  console.info("Generated missing local rate-limit HMAC key.");
} catch (error) {
  if (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    error.code === "EEXIST"
  ) {
    console.info("Local rate-limit HMAC key already exists; left unchanged.");
  } else {
    throw error;
  }
}
