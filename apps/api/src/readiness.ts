import { createPrivateKey, createPublicKey, sign, verify } from "node:crypto";
import { readFile, stat } from "node:fs/promises";

import type { createDatabase } from "@melon-sso/database";

import { config } from "./config";

type Database = ReturnType<typeof createDatabase>;

export async function checkReadiness(database: Database | null) {
  const unavailable: string[] = [];

  if (!database) {
    unavailable.push("database_not_configured");
  } else {
    try {
      await database.sql`select 1`;
    } catch (error) {
      console.error(
        JSON.stringify({
          event: "readiness_check_failed",
          check: "database",
          error: error instanceof Error ? error.name : "unknown",
        }),
      );
      unavailable.push("database_unavailable");
    }
  }

  const signingKeyReady = await checkSigningKey();
  if (!signingKeyReady) {
    unavailable.push("signing_key_not_ready");
  }
  if (
    !(await checkSecretFile(config.RATE_LIMIT_HMAC_KEY_FILE, 32, "rate_limit_key"))
  ) {
    unavailable.push("rate_limit_key_not_ready");
  }
  if (
    !(await checkSecretFile(
      config.IMPORT_RESULT_ENCRYPTION_KEY_FILE,
      32,
      "import_encryption_key",
    ))
  ) {
    unavailable.push("import_encryption_key_not_ready");
  }

  return { ready: unavailable.length === 0, unavailable };
}

async function checkSecretFile(
  path: string | undefined,
  minimumBytes: number,
  check: string,
) {
  if (!path) {
    return false;
  }
  try {
    const key = await readFile(path);
    return key.byteLength >= minimumBytes;
  } catch (error) {
    console.error(
      JSON.stringify({
        event: "readiness_check_failed",
        check,
        error: error instanceof Error ? error.name : "unknown",
      }),
    );
    return false;
  }
}

async function checkSigningKey() {
  const { OIDC_JWKS_PUBLIC_KEYS_DIR, OIDC_SIGNING_ACTIVE_KID, OIDC_SIGNING_PRIVATE_KEY_FILE } =
    config;
  if (
    !OIDC_JWKS_PUBLIC_KEYS_DIR ||
    !OIDC_SIGNING_ACTIVE_KID ||
    !OIDC_SIGNING_PRIVATE_KEY_FILE
  ) {
    return false;
  }

  try {
    const [privatePem, publicPem] = await Promise.all([
      readFile(OIDC_SIGNING_PRIVATE_KEY_FILE),
      readFile(`${OIDC_JWKS_PUBLIC_KEYS_DIR}/${OIDC_SIGNING_ACTIVE_KID}.pem`),
      stat(OIDC_JWKS_PUBLIC_KEYS_DIR),
    ]);
    const privateKey = createPrivateKey(privatePem);
    const publicKey = createPublicKey(publicPem);
    const modulusLength = privateKey.asymmetricKeyDetails?.modulusLength ?? 0;
    if (
      privateKey.asymmetricKeyType !== "rsa" ||
      publicKey.asymmetricKeyType !== "rsa" ||
      modulusLength < 3072 ||
      privateKey.asymmetricKeyDetails?.modulusLength !==
        publicKey.asymmetricKeyDetails?.modulusLength
    ) {
      return false;
    }

    const probe = Buffer.from("melon-sso-readiness");
    const signature = sign("RSA-SHA256", probe, privateKey);
    return verify("RSA-SHA256", probe, publicKey, signature);
  } catch (error) {
    console.error(
      JSON.stringify({
        event: "readiness_check_failed",
        check: "signing_key",
        error: error instanceof Error ? error.name : "unknown",
      }),
    );
    return false;
  }
}
