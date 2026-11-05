import { generateKeyPairSync, randomBytes } from "node:crypto";
import { mkdir, stat, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";

const privateKeyPath = resolve(".local-secrets/oidc-signing-private.pem");
const publicKeyPath = resolve(".local-secrets/jwks/local-dev.pem");
const encryptionKeyPath = resolve(
  ".local-secrets/import-result-encryption.key",
);
const rateLimitKeyPath = resolve(".local-secrets/rate-limit-hmac.key");
const paths = [
  privateKeyPath,
  publicKeyPath,
  encryptionKeyPath,
  rateLimitKeyPath,
];

for (const path of paths) {
  try {
    await stat(path);
    throw new Error(
      `Refusing to overwrite an existing local key file: ${path}`,
    );
  } catch (error) {
    if (error instanceof Error && error.message.startsWith("Refusing")) {
      throw error;
    }
    if (
      typeof error === "object" &&
      error !== null &&
      "code" in error &&
      error.code !== "ENOENT"
    ) {
      throw error;
    }
  }
}

await mkdir(dirname(privateKeyPath), { recursive: true });
await mkdir(dirname(publicKeyPath), { recursive: true });

const { privateKey, publicKey } = generateKeyPairSync("rsa", {
  modulusLength: 3072,
  privateKeyEncoding: {
    type: "pkcs8",
    format: "pem",
  },
  publicKeyEncoding: {
    type: "spki",
    format: "pem",
  },
});

await writeFile(privateKeyPath, privateKey, { flag: "wx", mode: 0o600 });
await writeFile(publicKeyPath, publicKey, { flag: "wx", mode: 0o644 });
await writeFile(encryptionKeyPath, randomBytes(32), {
  flag: "wx",
  mode: 0o600,
});
await writeFile(rateLimitKeyPath, randomBytes(32), {
  flag: "wx",
  mode: 0o600,
});

console.info(
  "Generated local-only RSA-3072 signing, import encryption, and rate-limit keys.",
);
