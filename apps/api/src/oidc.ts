import {
  createHash,
  createPrivateKey,
  createPublicKey,
  createSign,
  createVerify,
  randomBytes,
  randomUUID,
  timingSafeEqual,
} from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import { basename, join } from "node:path";

import { and, eq, gt, isNull, lt, sql } from "drizzle-orm";
import { Elysia } from "elysia";

import { schema } from "@melon-sso/database";

import {
  apiError,
  Database,
  findSession,
  jsonResponse,
  sourceIp,
} from "./auth";
import { config } from "./config";

const TRANSACTION_COOKIE = "sso_oidc_transaction";
const MAX_TOKEN_BODY_BYTES = 32 * 1024;
const SUPPORTED_SCOPES = ["openid", "profile", "email"];

class TokenRequestTooLarge extends Error {}

type AuthorizationRequest = {
  clientId: string;
  redirectUri: string;
  scopes: string[];
  state: string;
  nonce: string | null;
  codeChallenge: string;
};

function issuer() {
  return config.OIDC_ISSUER.replace(/\/+$/, "");
}

function hash(value: string) {
  return createHash("sha256").update(value).digest("hex");
}

function encodeJson(value: unknown) {
  return Buffer.from(JSON.stringify(value)).toString("base64url");
}

function decodeJson<T>(value: string): T {
  return JSON.parse(Buffer.from(value, "base64url").toString("utf8")) as T;
}

function constantTimeEqual(left: string, right: string) {
  const leftBuffer = Buffer.from(left);
  const rightBuffer = Buffer.from(right);
  return leftBuffer.length === rightBuffer.length && timingSafeEqual(leftBuffer, rightBuffer);
}

function cookieValue(request: Request, name: string) {
  const cookie = request.headers
    .get("cookie")
    ?.split(";")
    .map((part) => part.trim())
    .find((part) => part.startsWith(`${name}=`));
  return cookie?.slice(name.length + 1);
}

function transactionCookie(value: string, maxAge: number) {
  return [
    `${TRANSACTION_COOKIE}=${value}`,
    "Path=/",
    "HttpOnly",
    "SameSite=Lax",
    ...(config.APP_ENV === "production" ? ["Secure"] : []),
    `Max-Age=${maxAge}`,
  ].join("; ");
}

function redirect(location: string, cookie?: string) {
  const headers = new Headers({ Location: location, "Cache-Control": "no-store" });
  if (cookie) headers.append("Set-Cookie", cookie);
  return new Response(null, { status: 302, headers });
}

function oauthError(error: string, description: string, status = 400) {
  return jsonResponse({ error, error_description: description }, status);
}

function singleParameter(url: URL, name: string) {
  const values = url.searchParams.getAll(name);
  return values.length === 1 ? values[0] : null;
}

function authorizationErrorRedirect(
  redirectUri: string,
  error: string,
  description: string,
  state: string | null,
) {
  const target = new URL(redirectUri);
  target.searchParams.set("error", error);
  target.searchParams.set("error_description", description);
  if (state !== null) target.searchParams.set("state", state);
  return redirect(target.toString());
}

function parseAuthorizationRequest(
  url: URL,
): { authorization: AuthorizationRequest } | { error: string; description: string } {
  const responseType = singleParameter(url, "response_type");
  const clientId = singleParameter(url, "client_id");
  const redirectUri = singleParameter(url, "redirect_uri");
  const rawScope = singleParameter(url, "scope");
  const state = singleParameter(url, "state");
  const nonce = singleParameter(url, "nonce");
  const codeChallenge = singleParameter(url, "code_challenge");
  const method = singleParameter(url, "code_challenge_method");
  if (responseType !== "code") {
    return {
      error: responseType === null ? "invalid_request" : "unsupported_response_type",
      description: "授权请求的 response_type 无效。",
    };
  }
  if (
    !clientId ||
    !redirectUri ||
    !rawScope ||
    !state ||
    state.length > 512 ||
    (nonce !== null && (nonce.length === 0 || nonce.length > 512)) ||
    !codeChallenge ||
    !/^[A-Za-z0-9_-]{43,128}$/.test(codeChallenge) ||
    method !== "S256"
  ) {
    return { error: "invalid_request", description: "授权请求参数无效。" };
  }
  const scopes = [...new Set(rawScope.split(/\s+/).filter(Boolean))];
  if (
    !scopes.includes("openid") ||
    scopes.some((scope) => !SUPPORTED_SCOPES.includes(scope))
  ) {
    return { error: "invalid_scope", description: "请求的 Scope 无效。" };
  }
  return {
    authorization: { clientId, redirectUri, scopes, state, nonce, codeChallenge },
  };
}

async function activePublicKeys() {
  const directory = config.OIDC_JWKS_PUBLIC_KEYS_DIR;
  if (!directory) throw new Error("OIDC_JWKS_PUBLIC_KEYS_DIR must be configured");
  const files = (await readdir(directory))
    .filter((name) => name.endsWith(".pem"))
    .sort();
  const keys = await Promise.all(
    files.map(async (file) => {
      const kid = basename(file, ".pem");
      if (!/^[A-Za-z0-9._-]{1,128}$/.test(kid)) return null;
      const publicKey = createPublicKey(await readFile(join(directory, file)));
      const jwk = publicKey.export({ format: "jwk" });
      return {
        kid,
        key: publicKey,
        jwk: { ...jwk, kid, use: "sig", alg: "RS256", key_ops: ["verify"] },
      };
    }),
  );
  return keys.filter((entry) => entry !== null);
}

async function signJwt(claims: Record<string, unknown>) {
  if (!config.OIDC_SIGNING_ACTIVE_KID || !config.OIDC_SIGNING_PRIVATE_KEY_FILE) {
    throw new Error("OIDC signing configuration is missing");
  }
  const header = encodeJson({
    alg: "RS256",
    typ: "JWT",
    kid: config.OIDC_SIGNING_ACTIVE_KID,
  });
  const payload = encodeJson(claims);
  const signingInput = `${header}.${payload}`;
  const signer = createSign("RSA-SHA256");
  signer.update(signingInput);
  signer.end();
  const signature = signer.sign(
    createPrivateKey(await readFile(config.OIDC_SIGNING_PRIVATE_KEY_FILE)),
  );
  return `${signingInput}.${signature.toString("base64url")}`;
}

async function verifyJwt(token: string) {
  if (token.length > 16_384) return null;
  const parts = token.split(".");
  if (parts.length !== 3) return null;
  let header: { alg?: string; kid?: string };
  let claims: Record<string, unknown>;
  try {
    header = decodeJson<{ alg?: string; kid?: string }>(parts[0]);
    claims = decodeJson<Record<string, unknown>>(parts[1]);
  } catch {
    return null;
  }
  if (header.alg !== "RS256" || !header.kid) return null;
  const keys = await activePublicKeys();
  const publicKey = keys.find((entry) => entry.kid === header.kid)?.key;
  if (!publicKey) return null;
  try {
    const verifier = createVerify("RSA-SHA256");
    verifier.update(`${parts[0]}.${parts[1]}`);
    verifier.end();
    if (!verifier.verify(publicKey, Buffer.from(parts[2], "base64url"))) {
      return null;
    }
    if (
      claims.iss !== issuer() ||
      typeof claims.sub !== "string" ||
      typeof claims.exp !== "number" ||
      claims.exp <= Math.floor(Date.now() / 1000) ||
      typeof claims.iat !== "number" ||
      claims.iat > Math.floor(Date.now() / 1000) + 60
    ) {
      return null;
    }
    return claims;
  } catch {
    return null;
  }
}

async function savePendingAuthorization(
  database: Database,
  request: AuthorizationRequest,
) {
  const token = randomBytes(32).toString("base64url");
  const expiresAt = new Date(Date.now() + config.PRE_AUTH_TTL_SECONDS * 1000);
  await database.db
    .delete(schema.pendingAuthorizations)
    .where(lt(schema.pendingAuthorizations.expiresAt, new Date()));
  await database.db.insert(schema.pendingAuthorizations).values({
    transactionTokenHash: hash(token),
    ...request,
    expiresAt,
  });
  return { token, expiresAt };
}

async function loadPendingAuthorization(database: Database, request: Request) {
  const token = cookieValue(request, TRANSACTION_COOKIE);
  if (!token || token.length > 256) return null;
  const [record] = await database.db
    .select()
    .from(schema.pendingAuthorizations)
    .where(
      and(
        eq(schema.pendingAuthorizations.transactionTokenHash, hash(token)),
        gt(schema.pendingAuthorizations.expiresAt, new Date()),
      ),
    )
    .limit(1);
  return record ?? null;
}

function authCodeRedirect(
  redirectUri: string,
  code: string,
  state: string,
) {
  const target = new URL(redirectUri);
  target.searchParams.set("code", code);
  target.searchParams.set("state", state);
  return target.toString();
}

async function issueAuthorizationCode(
  database: Database,
  request: Request,
  server: { requestIP?: (request: Request) => { address: string } | null } | null,
  userId: string,
  authorization: AuthorizationRequest,
  pendingId?: string,
) {
  const [client] = await database.db
    .select()
    .from(schema.oidcClients)
    .where(eq(schema.oidcClients.clientId, authorization.clientId))
    .limit(1);
  if (!client || !client.redirectUris.includes(authorization.redirectUri)) {
    await database.db.insert(schema.auditEvents).values({
      actorUserId: userId,
      eventType: "oidc_authorize",
      targetType: "oidc_client",
      targetId: authorization.clientId.slice(0, 128),
      outcome: "failure",
      sourceIp: sourceIp(server, request),
      requestId: randomUUID(),
      summary: "OIDC 授权请求被拒绝",
      safeMetadata: { reasonCode: "CLIENT_REDIRECT_OR_SCOPE_INVALID" },
    });
    return oauthError("invalid_request", "客户端、回调地址或 Scope 无效。");
  }
  if (client.status !== "enabled") {
    return authorizationErrorRedirect(
      authorization.redirectUri,
      "unauthorized_client",
      "客户端不存在或已停用。",
      authorization.state,
    );
  }
  if (authorization.scopes.some((scope) => !client.allowedScopes.includes(scope))) {
    return authorizationErrorRedirect(
      authorization.redirectUri,
      "invalid_scope",
      "客户端未获准请求此 Scope。",
      authorization.state,
    );
  }
  const code = randomBytes(32).toString("base64url");
  const now = new Date();
  await database.db.transaction(async (transaction) => {
    if (pendingId) {
      const consumed = await transaction
        .delete(schema.pendingAuthorizations)
        .where(
          and(
            eq(schema.pendingAuthorizations.id, pendingId),
            gt(schema.pendingAuthorizations.expiresAt, now),
          ),
        )
        .returning({ id: schema.pendingAuthorizations.id });
      if (!consumed.length) throw new Error("Pending OIDC authorization expired");
    }
    await transaction.insert(schema.authorizationCodes).values({
      codeHash: hash(code),
      clientId: client.id,
      userId,
      redirectUri: authorization.redirectUri,
      scopes: authorization.scopes,
      nonce: authorization.nonce,
      codeChallenge: authorization.codeChallenge,
      codeChallengeMethod: "S256",
      expiresAt: new Date(now.getTime() + config.OIDC_AUTH_CODE_TTL_SECONDS * 1000),
    });
    await transaction.insert(schema.auditEvents).values({
      actorUserId: userId,
      eventType: "oidc_authorize",
      targetType: "oidc_client",
      targetId: client.id,
      outcome: "success",
      sourceIp: sourceIp(server, request),
      requestId: randomUUID(),
      summary: "用户授权 OIDC 客户端",
      safeMetadata: { scopes: authorization.scopes },
    });
  });
  return redirect(authCodeRedirect(authorization.redirectUri, code, authorization.state));
}

async function recordAuthorizationRejection(
  database: Database,
  request: Request,
  server: { requestIP?: (request: Request) => { address: string } | null } | null,
  reasonCode: string,
  clientId?: string | null,
) {
  await database.db.insert(schema.auditEvents).values({
    actorUserId: null,
    eventType: "oidc_authorize",
    targetType: clientId ? "oidc_client" : "authentication",
    targetId: clientId?.slice(0, 128) ?? null,
    outcome: "failure",
    sourceIp: sourceIp(server, request),
    requestId: randomUUID(),
    summary: "OIDC 授权请求被拒绝",
    safeMetadata: { reasonCode },
  });
}

function parseBasicAuthorization(header: string | null) {
  if (!header?.startsWith("Basic ")) return null;
  try {
    const decoded = Buffer.from(header.slice(6), "base64").toString("utf8");
    const separator = decoded.indexOf(":");
    if (separator <= 0) return null;
    return {
      clientId: decodeURIComponent(decoded.slice(0, separator)),
      clientSecret: decodeURIComponent(decoded.slice(separator + 1)),
    };
  } catch {
    return null;
  }
}

async function tokenRequest(request: Request, database: Database) {
  const length = Number(request.headers.get("content-length") ?? "0");
  if (length > MAX_TOKEN_BODY_BYTES) {
    return oauthError("invalid_request", "令牌请求过大。", 413);
  }
  let form: URLSearchParams;
  try {
    const reader = request.body?.getReader();
    const chunks: Uint8Array[] = [];
    let total = 0;
    if (reader) {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        total += value.byteLength;
        if (total > MAX_TOKEN_BODY_BYTES) {
          await reader.cancel();
          throw new TokenRequestTooLarge();
        }
        chunks.push(value);
      }
    }
    const body = new Uint8Array(total);
    let offset = 0;
    for (const chunk of chunks) {
      body.set(chunk, offset);
      offset += chunk.byteLength;
    }
    const text = new TextDecoder("utf-8", { fatal: true }).decode(body);
    const contentType = request.headers.get("content-type") ?? "";
    if (contentType.includes("application/x-www-form-urlencoded")) {
      form = new URLSearchParams(text);
    } else if (contentType.includes("application/json")) {
      const parsed = JSON.parse(text) as Record<string, unknown>;
      form = new URLSearchParams(
        Object.entries(parsed).flatMap(([key, value]) =>
          typeof value === "string" ? [[key, value]] : [],
        ),
      );
    } else {
      return oauthError("invalid_request", "请求格式必须为表单或 JSON。");
    }
  } catch (error) {
    if (error instanceof TokenRequestTooLarge) {
      return oauthError("invalid_request", "令牌请求过大。", 413);
    }
    return oauthError("invalid_request", "令牌请求格式无效。");
  }

  if (form.get("grant_type") !== "authorization_code") {
    return oauthError("unsupported_grant_type", "仅支持 authorization_code。");
  }
  const basic = parseBasicAuthorization(request.headers.get("authorization"));
  const clientId = basic?.clientId ?? form.get("client_id");
  const clientSecret = basic?.clientSecret ?? form.get("client_secret");
  const code = form.get("code");
  const redirectUri = form.get("redirect_uri");
  const verifier = form.get("code_verifier");
  if (!clientId || !code || !redirectUri || !verifier || !/^[A-Za-z0-9._~-]{43,128}$/.test(verifier)) {
    return oauthError("invalid_request", "令牌请求缺少必需参数。");
  }

  const [client] = await database.db
    .select()
    .from(schema.oidcClients)
    .where(
      and(
        eq(schema.oidcClients.clientId, clientId),
        eq(schema.oidcClients.status, "enabled"),
      ),
    )
    .limit(1);
  if (!client) return oauthError("invalid_client", "客户端身份验证失败。", 401);
  if (client.clientType === "confidential") {
    if (!client.clientSecretHash || !clientSecret) {
      return oauthError("invalid_client", "客户端身份验证失败。", 401);
    }
    const verified = await Bun.password.verify(clientSecret, client.clientSecretHash);
    if (!verified) return oauthError("invalid_client", "客户端身份验证失败。", 401);
  } else if (clientSecret) {
    return oauthError("invalid_client", "Public 客户端不得使用客户端密钥。", 401);
  }

  const [authorization] = await database.db
    .select({
      id: schema.authorizationCodes.id,
      userId: schema.authorizationCodes.userId,
      redirectUri: schema.authorizationCodes.redirectUri,
      scopes: schema.authorizationCodes.scopes,
      nonce: schema.authorizationCodes.nonce,
      codeChallenge: schema.authorizationCodes.codeChallenge,
      consumedAt: schema.authorizationCodes.consumedAt,
      expiresAt: schema.authorizationCodes.expiresAt,
    })
    .from(schema.authorizationCodes)
    .where(
      and(
        eq(schema.authorizationCodes.codeHash, hash(code)),
        eq(schema.authorizationCodes.clientId, client.id),
      ),
    )
    .limit(1);
  if (
    !authorization ||
    authorization.consumedAt ||
    authorization.expiresAt <= new Date() ||
    authorization.redirectUri !== redirectUri
  ) {
    return oauthError("invalid_grant", "授权码无效、已过期或已使用。");
  }
  const expectedChallenge = createHash("sha256")
    .update(verifier)
    .digest("base64url");
  if (!constantTimeEqual(expectedChallenge, authorization.codeChallenge)) {
    return oauthError("invalid_grant", "PKCE 校验失败。");
  }

  const now = new Date();
  const nowSeconds = Math.floor(now.getTime() / 1000);
  const idTokenExpiry = nowSeconds + config.OIDC_ID_TOKEN_TTL_SECONDS;
  const accessTokenExpiry = nowSeconds + config.OIDC_ACCESS_TOKEN_TTL_SECONDS;
  const tokens = await database.db.transaction(async (transaction) => {
    const [activeUser] = await transaction
      .select({
        id: schema.users.id,
        account: schema.users.account,
        name: schema.users.name,
        email: schema.users.email,
      })
      .from(schema.users)
      .where(
        and(
          eq(schema.users.id, authorization.userId),
          eq(schema.users.status, "enabled"),
          eq(schema.users.mustChangePassword, false),
        ),
      )
      .for("update")
      .limit(1);
    if (!activeUser) return null;
    const [consumed] = await transaction
      .update(schema.authorizationCodes)
      .set({ consumedAt: now })
      .where(
        and(
          eq(schema.authorizationCodes.id, authorization.id),
          isNull(schema.authorizationCodes.consumedAt),
          gt(schema.authorizationCodes.expiresAt, now),
        ),
      )
      .returning({ id: schema.authorizationCodes.id });
    if (!consumed) return null;
    const commonClaims = {
      iss: issuer(),
      sub: activeUser.id,
      aud: client.clientId,
      iat: nowSeconds,
      exp: idTokenExpiry,
    };
    const idToken = await signJwt({
      ...commonClaims,
      ...(authorization.nonce ? { nonce: authorization.nonce } : {}),
      ...(authorization.scopes.includes("profile")
        ? {
            name: activeUser.name,
            preferred_username: activeUser.account,
          }
        : {}),
      ...(authorization.scopes.includes("email") && activeUser.email
        ? { email: activeUser.email, email_verified: false }
        : {}),
    });
    const accessToken = await signJwt({
      ...commonClaims,
      exp: accessTokenExpiry,
      scope: authorization.scopes.join(" "),
      token_use: "access",
    });
    return { idToken, accessToken };
  });
  if (!tokens) return oauthError("invalid_grant", "用户已停用或授权码已使用。");
  return jsonResponse({
    access_token: tokens.accessToken,
    token_type: "Bearer",
    expires_in: config.OIDC_ACCESS_TOKEN_TTL_SECONDS,
    id_token: tokens.idToken,
    scope: authorization.scopes.join(" "),
  });
}

export function oidcRoutes(database: Database | null) {
  const app = new Elysia().onError(({ error, request }) => {
    console.error(
      JSON.stringify({
        event: "oidc_request_failed",
        path: new URL(request.url).pathname,
        error: error instanceof Error ? error.name : "unknown",
      }),
    );
  });

  app.get("/.well-known/openid-configuration", () => {
    const base = issuer();
    return jsonResponse({
      issuer: base,
      authorization_endpoint: `${base}/oidc/authorize`,
      token_endpoint: `${base}/oidc/token`,
      userinfo_endpoint: `${base}/oidc/userinfo`,
      jwks_uri: `${base}/oidc/jwks`,
      end_session_endpoint: `${base}/oidc/logout`,
      response_types_supported: ["code"],
      grant_types_supported: ["authorization_code"],
      subject_types_supported: ["public"],
      id_token_signing_alg_values_supported: ["RS256"],
      scopes_supported: SUPPORTED_SCOPES,
      token_endpoint_auth_methods_supported: [
        "client_secret_basic",
        "client_secret_post",
        "none",
      ],
      code_challenge_methods_supported: ["S256"],
      claims_supported: [
        "iss",
        "sub",
        "aud",
        "exp",
        "iat",
        "nonce",
        "name",
        "email",
        "preferred_username",
      ],
    });
  });

  app.get("/oidc/jwks", async () => {
    try {
      const keys = await activePublicKeys();
      return jsonResponse(
        { keys: keys.map((entry) => entry.jwk) },
        200,
        {
          "Cache-Control": `public, max-age=${config.OIDC_JWKS_CACHE_MAX_AGE_SECONDS}`,
        },
      );
    } catch {
      return oauthError("server_error", "公钥暂不可用。", 503);
    }
  });

  app.get("/oidc/authorize", async ({ request, server }) => {
    if (!database) return oauthError("server_error", "认证服务暂不可用。", 503);
    const url = new URL(request.url);
    const reject = async (
      code: string,
      description: string,
      status = 400,
      clientId?: string | null,
      safeRedirectUri?: string,
      state: string | null = null,
    ) => {
      await recordAuthorizationRejection(
        database,
        request,
        server,
        code,
        clientId,
      );
      if (safeRedirectUri) {
        return authorizationErrorRedirect(
          safeRedirectUri,
          code,
          description,
          state,
        );
      }
      return oauthError(code, description, status);
    };
    let authorization: AuthorizationRequest;
    let client: typeof schema.oidcClients.$inferSelect | undefined;
    let pendingId: string | undefined;
    let pendingCookie: string | undefined;

    if (url.searchParams.get("resume") === "1") {
      const pending = await loadPendingAuthorization(database, request);
      if (!pending) {
        await recordAuthorizationRejection(
          database,
          request,
          server,
          "PENDING_TRANSACTION_EXPIRED",
        );
        return redirect(`${config.PUBLIC_BASE_URL}/login`, transactionCookie("", 0));
      }
      authorization = {
        clientId: pending.clientId,
        redirectUri: pending.redirectUri,
        scopes: pending.scopes,
        state: pending.state,
        nonce: pending.nonce,
        codeChallenge: pending.codeChallenge,
      };
      pendingId = pending.id;
      pendingCookie = transactionCookie("", 0);
    } else {
      const clientId = singleParameter(url, "client_id");
      const redirectUri = singleParameter(url, "redirect_uri");
      const stateValue = singleParameter(url, "state");
      const state = stateValue !== null && stateValue.length <= 512
        ? stateValue
        : null;
      if (!clientId) {
        return reject("invalid_request", "授权请求缺少唯一的 client_id。");
      }
      [client] = await database.db
        .select()
        .from(schema.oidcClients)
        .where(eq(schema.oidcClients.clientId, clientId))
        .limit(1);
      if (!client) {
        return reject(
          "unauthorized_client",
          "客户端不存在或已停用。",
          400,
          clientId,
        );
      }
      if (!redirectUri || !client.redirectUris.includes(redirectUri)) {
        return reject(
          "invalid_request",
          "回调地址未登记或不唯一。",
          400,
          clientId,
        );
      }
      if (client.status !== "enabled") {
        return reject(
          "unauthorized_client",
          "客户端不存在或已停用。",
          400,
          clientId,
          redirectUri,
          state,
        );
      }
      const recognizedParameters = [
        "response_type",
        "client_id",
        "redirect_uri",
        "scope",
        "state",
        "nonce",
        "code_challenge",
        "code_challenge_method",
      ];
      if (recognizedParameters.some((name) => url.searchParams.getAll(name).length > 1)) {
        return reject(
          "invalid_request",
          "授权请求包含重复参数。",
          400,
          clientId,
          redirectUri,
          state,
        );
      }
      const parsed = parseAuthorizationRequest(url);
      if ("error" in parsed) {
        return reject(
          parsed.error,
          parsed.description,
          400,
          clientId,
          redirectUri,
          state,
        );
      }
      authorization = parsed.authorization;
    }

    if (!client) {
      [client] = await database.db
        .select()
        .from(schema.oidcClients)
        .where(eq(schema.oidcClients.clientId, authorization.clientId))
        .limit(1);
    }
    if (!client) {
      return reject(
        "unauthorized_client",
        "客户端不存在或已停用。",
        400,
        authorization.clientId,
      );
    }
    if (!client.redirectUris.includes(authorization.redirectUri)) {
      return reject(
        "invalid_request",
        "回调地址未登记。",
        400,
        authorization.clientId,
      );
    }
    if (client.status !== "enabled") {
      return reject(
        "unauthorized_client",
        "客户端不存在或已停用。",
        400,
        authorization.clientId,
        authorization.redirectUri,
        authorization.state,
      );
    }
    if (authorization.scopes.some((scope) => !client.allowedScopes.includes(scope))) {
      return reject(
        "invalid_scope",
        "客户端未获准请求此 Scope。",
        400,
        authorization.clientId,
        authorization.redirectUri,
        authorization.state,
      );
    }

    try {
      const session = await findSession(database, request);
      if (!session || session.mustChangePassword || session.user.mustChangePassword) {
        let token: string;
        if (pendingId) {
          const existing = cookieValue(request, TRANSACTION_COOKIE);
          if (!existing) {
            await recordAuthorizationRejection(
              database,
              request,
              server,
              "PENDING_COOKIE_MISSING",
              authorization.clientId,
            );
            return redirect(`${config.PUBLIC_BASE_URL}/login`);
          }
          token = existing;
        } else {
          const pending = await savePendingAuthorization(database, authorization);
          token = pending.token;
        }
        const destination = session
          ? `${config.PUBLIC_BASE_URL}/account/set-password?continue=oidc`
          : `${config.PUBLIC_BASE_URL}/login?continue=oidc`;
        return redirect(
          destination,
          pendingId ? undefined : transactionCookie(token, config.PRE_AUTH_TTL_SECONDS),
        );
      }

      const response = await issueAuthorizationCode(
        database,
        request,
        server,
        session.userId,
        authorization,
        pendingId,
      );
      if (pendingCookie && response instanceof Response) {
        response.headers.append("Set-Cookie", pendingCookie);
      }
      return response;
    } catch (error) {
      console.error(
        JSON.stringify({
          event: "oidc_authorization_code_issue_failed",
          error: error instanceof Error ? error.name : "unknown",
        }),
      );
      try {
        const [currentClient] = await database.db
          .select({ redirectUris: schema.oidcClients.redirectUris })
          .from(schema.oidcClients)
          .where(eq(schema.oidcClients.clientId, authorization.clientId))
          .limit(1);
        if (currentClient?.redirectUris.includes(authorization.redirectUri)) {
          return authorizationErrorRedirect(
            authorization.redirectUri,
            "server_error",
            "授权暂时无法完成。",
            authorization.state,
          );
        }
      } catch (validationError) {
        console.error(
          JSON.stringify({
            event: "oidc_authorization_error_redirect_validation_failed",
            error: validationError instanceof Error ? validationError.name : "unknown",
          }),
        );
      }
      return oauthError("server_error", "授权暂时无法完成。", 500);
    }
  });

  app.post("/oidc/token", async ({ request }) => {
    if (!database) return oauthError("server_error", "认证服务暂不可用。", 503);
    return tokenRequest(request, database);
  });

  app.get("/oidc/userinfo", async ({ request }) => {
    if (!database) return oauthError("server_error", "认证服务暂不可用。", 503);
    const authorization = request.headers.get("authorization") ?? "";
    const match = authorization.match(/^Bearer ([A-Za-z0-9_.-]+)$/);
    if (!match) return oauthError("invalid_token", "需要有效的 Bearer Access Token。", 401);
    const claims = await verifyJwt(match[1]);
    if (
      !claims ||
      claims.token_use !== "access" ||
      typeof claims.aud !== "string" ||
      typeof claims.scope !== "string"
    ) {
      return oauthError("invalid_token", "Access Token 无效或已过期。", 401);
    }
    const [user] = await database.db
      .select({
        id: schema.users.id,
        account: schema.users.account,
        name: schema.users.name,
        email: schema.users.email,
      })
      .from(schema.users)
      .where(
        and(
          eq(schema.users.id, claims.sub as string),
          eq(schema.users.status, "enabled"),
          eq(schema.users.mustChangePassword, false),
        ),
      )
      .limit(1);
    if (!user) return oauthError("invalid_token", "用户不可用。", 401);
    const scopes = new Set(claims.scope.split(" "));
    return jsonResponse({
      sub: user.id,
      ...(scopes.has("profile")
        ? { name: user.name, preferred_username: user.account }
        : {}),
      ...(scopes.has("email") && user.email
        ? { email: user.email, email_verified: false }
        : {}),
    });
  });

  app.get("/oidc/logout", async ({ request, server }) => {
    if (!database) return oauthError("server_error", "认证服务暂不可用。", 503);
    const url = new URL(request.url);
    const redirectUri = url.searchParams.get("post_logout_redirect_uri");
    const state = url.searchParams.get("state");
    if (state !== null && state.length > 512) {
      return oauthError("invalid_request", "state 参数过长。");
    }
    let redirectTarget = `${config.PUBLIC_BASE_URL}/login`;
    if (redirectUri) {
      const [client] = await database.db
        .select({ id: schema.oidcClients.id })
        .from(schema.oidcClients)
        .where(
          and(
            eq(schema.oidcClients.status, "enabled"),
            sql`${schema.oidcClients.postLogoutRedirectUris} @> ARRAY[${redirectUri}]::text[]`,
          ),
        )
        .limit(1);
      if (!client) return oauthError("invalid_request", "登出回调地址未登记。");
      const target = new URL(redirectUri);
      if (state !== null) target.searchParams.set("state", state);
      redirectTarget = target.toString();
    }

    const session = await findSession(database, request);
    if (session) {
      await database.db.transaction(async (transaction) => {
        await transaction
          .delete(schema.sessions)
          .where(eq(schema.sessions.id, session.id));
        await transaction.insert(schema.auditEvents).values({
          actorUserId: session.userId,
          eventType: "logout",
          targetType: "user",
          targetId: session.userId,
          outcome: "success",
          sourceIp: sourceIp(server, request),
          requestId: randomUUID(),
          summary: "OIDC 登出",
        });
      });
    }
    const response = redirect(redirectTarget);
    response.headers.append(
      "Set-Cookie",
      `sso_session=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${config.APP_ENV === "production" ? "; Secure" : ""}`,
    );
    return response;
  });

  return app;
}

export async function cleanupPendingAuthorizations(database: Database) {
  const expired = await database.db
    .delete(schema.pendingAuthorizations)
    .where(lt(schema.pendingAuthorizations.expiresAt, new Date()))
    .returning({ id: schema.pendingAuthorizations.id });
  return expired.length;
}
