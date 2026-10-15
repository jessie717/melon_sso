import { createHash, generateKeyPairSync } from "node:crypto";
import { readFileSync, writeFileSync, mkdirSync, existsSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { exportJWK, exportPKCS8, exportSPKI, importPKCS8, importSPKI, SignJWT, jwtVerify } from "jose";
import { config } from "@/config";

export type KeyPair = {
  privateKeyPem: string;
  publicKeyPem: string;
  kid: string;
};

function keyPath(): string {
  return resolve(process.cwd(), config.oidc.jwtSigningPrivateKeyPath);
}

function ensureKeyPair(): KeyPair {
  const privatePath = keyPath();
  const publicPath = privatePath.replace(/private\.pem$/, "public.pem");

  if (existsSync(privatePath) && existsSync(publicPath)) {
    const privateKeyPem = readFileSync(privatePath, "utf8");
    const publicKeyPem = readFileSync(publicPath, "utf8");
    return {
      privateKeyPem,
      publicKeyPem,
      kid: createHash("sha256").update(publicKeyPem).digest("base64url").slice(0, 16),
    };
  }

  const { privateKey, publicKey } = generateKeyPairSync("rsa", {
    modulusLength: 2048,
    publicKeyEncoding: { type: "spki", format: "pem" },
    privateKeyEncoding: { type: "pkcs8", format: "pem" },
  });

  mkdirSync(dirname(privatePath), { recursive: true });
  writeFileSync(privatePath, privateKey, { mode: 0o600 });
  writeFileSync(publicPath, publicKey, { mode: 0o644 });

  return {
    privateKeyPem: privateKey,
    publicKeyPem: publicKey,
    kid: createHash("sha256").update(publicKey).digest("base64url").slice(0, 16),
  };
}

let cached: KeyPair | null = null;
let cachedPrivateKey: CryptoKey | null = null;
let cachedPublicKey: CryptoKey | null = null;
let cachedJwk: Record<string, unknown> | null = null;

export function getKeyPair(): KeyPair {
  if (!cached) {
    cached = ensureKeyPair();
  }
  return cached;
}

export async function getPrivateKey(): Promise<CryptoKey> {
  if (!cachedPrivateKey) {
    const pair = getKeyPair();
    cachedPrivateKey = await importPKCS8(pair.privateKeyPem, "RS256");
  }
  return cachedPrivateKey;
}

export async function getPublicKey(): Promise<CryptoKey> {
  if (!cachedPublicKey) {
    const pair = getKeyPair();
    cachedPublicKey = await importSPKI(pair.publicKeyPem, "RS256");
  }
  return cachedPublicKey;
}

export async function getJwks() {
  if (!cachedJwk) {
    const pair = getKeyPair();
    const publicKey = await getPublicKey();
    const jwk = await exportJWK(publicKey);
    cachedJwk = {
      ...jwk,
      kid: pair.kid,
      use: "sig",
      alg: "RS256",
    };
  }
  return { keys: [cachedJwk] };
}

export async function signJwt(
  payload: Record<string, unknown>,
  expiresInSeconds: number,
): Promise<string> {
  const pair = getKeyPair();
  const privateKey = await getPrivateKey();
  const now = Math.floor(Date.now() / 1000);

  return new SignJWT(payload as never)
    .setProtectedHeader({ alg: "RS256", kid: pair.kid, typ: "JWT" })
    .setIssuedAt(now)
    .setExpirationTime(now + expiresInSeconds)
    .setIssuer(config.issuer)
    .sign(privateKey);
}

export async function verifyJwt(token: string) {
  const publicKey = await getPublicKey();
  return jwtVerify(token, publicKey, {
    issuer: config.issuer,
    algorithms: ["RS256"],
  });
}

export async function getPublicKeyPem(): Promise<string> {
  return getKeyPair().publicKeyPem;
}

export async function getPublicKeySpki(): Promise<string> {
  return getKeyPair().publicKeyPem;
}

// keep export helpers referenced for future key rotation tooling
void exportPKCS8;
void exportSPKI;
