import {
  createHash,
  createHmac,
  randomBytes,
  randomUUID,
  timingSafeEqual,
} from "node:crypto";
import { isIP } from "node:net";
import { readFile } from "node:fs/promises";

import { and, eq, lt, sql } from "drizzle-orm";
import { Elysia } from "elysia";

import { createDatabase, schema } from "@melon-sso/database";

import { config } from "./config";

export type Database = NonNullable<ReturnType<typeof createDatabase>>;
export type AuthUser = {
  id: string;
  account: string;
  name: string;
  isAdmin: boolean;
  mustChangePassword: boolean;
  passwordHash: string;
  status: string;
};
export type AuthSession = {
  id: string;
  userId: string;
  csrfToken: string;
  mustChangePassword: boolean;
  absoluteExpiresAt: Date;
  idleExpiresAt: Date;
  user: AuthUser;
};
type PreAuthContext = {
  id: string;
  csrfToken: string;
  expiresAt: Date;
};

const SESSION_COOKIE = "sso_session";
const PRE_AUTH_COOKIE = "sso_pre_auth";
const COMMON_PASSWORDS = new Set([
  "123456789012345",
  "1234567890123456",
  "passwordpassword",
  "password123456",
  "qwertyuiopasdf",
  "qwertyuiopasdfg",
  "letmeinletmein",
  "welcome1234567",
  "admin123456789",
  "iloveyou123456",
  "changeme123456",
]);

const dummyPasswordHash = await Bun.password.hash(randomBytes(24).toString("base64url"), {
  algorithm: "argon2id",
});
let rateLimitHmacKeyPromise: Promise<Buffer> | undefined;

function hashOpaqueToken(token: string) {
  return createHash("sha256").update(token).digest("hex");
}

async function hashRateLimitSubject(type: string, value: string) {
  const keyPath = config.RATE_LIMIT_HMAC_KEY_FILE;
  if (!keyPath) {
    if (config.APP_ENV !== "local" && config.APP_ENV !== "CI") {
      throw new Error("RATE_LIMIT_HMAC_KEY_FILE must be configured");
    }
    return createHash("sha256").update(`${type}:${value}`).digest("hex");
  }

  rateLimitHmacKeyPromise ??= readFile(keyPath).then((key) => {
    if (key.byteLength < 32) {
      throw new Error("Rate-limit HMAC key must contain at least 256 bits");
    }
    return key;
  });

  return createHmac("sha256", await rateLimitHmacKeyPromise)
    .update(`${type}:${value}`)
    .digest("hex");
}

function cookieValue(request: Request, name: string) {
  const pair = request.headers
    .get("cookie")
    ?.split(";")
    .map((part) => part.trim())
    .find((part) => part.startsWith(`${name}=`));

  return pair?.slice(name.length + 1);
}

function cookieHeader(name: string, value: string, maxAge?: number) {
  const parts = [
    `${name}=${value}`,
    "Path=/",
    "HttpOnly",
    "SameSite=Lax",
  ];
  if (config.APP_ENV === "production") {
    parts.push("Secure");
  }
  if (maxAge !== undefined) {
    parts.push(`Max-Age=${maxAge}`);
  }
  return parts.join("; ");
}

function clearedCookieHeader(name: string) {
  return cookieHeader(name, "", 0);
}

export function jsonResponse(
  body: unknown,
  status = 200,
  headers?: HeadersInit,
) {
  const responseHeaders = new Headers(headers);
  responseHeaders.set("Content-Type", "application/json; charset=utf-8");
  if (!responseHeaders.has("Cache-Control")) {
    responseHeaders.set("Cache-Control", "no-store");
  }
  return new Response(JSON.stringify(body), { status, headers: responseHeaders });
}

export function apiError(code: string, message: string, status: number) {
  return jsonResponse({ error: { code, message } }, status);
}

function isTrustedOrigin(request: Request) {
  const origin = request.headers.get("origin");
  if (!origin) {
    return false;
  }

  try {
    const parsedOrigin = new URL(origin).origin;
    if (parsedOrigin !== origin) {
      return false;
    }
    return config.TRUSTED_ORIGINS.some((trustedOrigin) => {
      try {
        return new URL(trustedOrigin).origin === parsedOrigin;
      } catch {
        return false;
      }
    });
  } catch {
    return false;
  }
}

function hasMatchingToken(supplied: string | null, expected: string) {
  if (!supplied) {
    return false;
  }
  const suppliedBuffer = Buffer.from(supplied);
  const expectedBuffer = Buffer.from(expected);
  return (
    suppliedBuffer.byteLength === expectedBuffer.byteLength &&
    timingSafeEqual(suppliedBuffer, expectedBuffer)
  );
}

export function csrfValid(request: Request, expectedToken: string) {
  return (
    isTrustedOrigin(request) &&
    hasMatchingToken(request.headers.get("x-csrf-token"), expectedToken)
  );
}

export async function findSession(database: Database, request: Request) {
  const sessionToken = cookieValue(request, SESSION_COOKIE);
  if (!sessionToken) {
    return null;
  }

  const [record] = await database.db
    .select({
      sessionId: schema.sessions.id,
      userId: schema.sessions.userId,
      csrfToken: schema.sessions.csrfToken,
      sessionMustChangePassword: schema.sessions.mustChangePassword,
      absoluteExpiresAt: schema.sessions.absoluteExpiresAt,
      idleExpiresAt: schema.sessions.idleExpiresAt,
      userAccount: schema.users.account,
      userName: schema.users.name,
      userIsAdmin: schema.users.isAdmin,
      userMustChangePassword: schema.users.mustChangePassword,
      passwordHash: schema.users.passwordHash,
      userStatus: schema.users.status,
    })
    .from(schema.sessions)
    .innerJoin(schema.users, eq(schema.sessions.userId, schema.users.id))
    .where(eq(schema.sessions.sessionTokenHash, hashOpaqueToken(sessionToken)))
    .limit(1);

  if (!record) {
    return null;
  }

  const now = new Date();
  if (
    record.userStatus !== "enabled" ||
    record.absoluteExpiresAt <= now ||
    record.idleExpiresAt <= now
  ) {
    await database.db
      .delete(schema.sessions)
      .where(eq(schema.sessions.id, record.sessionId));
    return null;
  }

  const nextIdleExpiry = new Date(
    Math.min(
      now.getTime() + config.SESSION_IDLE_TTL_SECONDS * 1000,
      record.absoluteExpiresAt.getTime(),
    ),
  );
  await database.db
    .update(schema.sessions)
    .set({ lastSeenAt: now, idleExpiresAt: nextIdleExpiry })
    .where(eq(schema.sessions.id, record.sessionId));

  return {
    id: record.sessionId,
    userId: record.userId,
    csrfToken: record.csrfToken,
    mustChangePassword: record.sessionMustChangePassword,
    absoluteExpiresAt: record.absoluteExpiresAt,
    idleExpiresAt: nextIdleExpiry,
    user: {
      id: record.userId,
      account: record.userAccount,
      name: record.userName,
      isAdmin: record.userIsAdmin,
      mustChangePassword: record.userMustChangePassword,
      passwordHash: record.passwordHash,
      status: record.userStatus,
    },
  } satisfies AuthSession;
}

async function findPreAuthContext(database: Database, request: Request) {
  const token = cookieValue(request, PRE_AUTH_COOKIE);
  if (!token) {
    return null;
  }

  const [record] = await database.db
    .select({
      id: schema.preAuthContexts.id,
      csrfToken: schema.preAuthContexts.csrfToken,
      expiresAt: schema.preAuthContexts.expiresAt,
    })
    .from(schema.preAuthContexts)
    .where(
      and(
        eq(schema.preAuthContexts.preAuthCookieHash, hashOpaqueToken(token)),
        sql`${schema.preAuthContexts.expiresAt} > now()`,
      ),
    )
    .limit(1);

  return record ?? null;
}

function buildSession(
  userId: string,
  mustChangePassword: boolean,
) {
  const token = randomBytes(32).toString("base64url");
  const csrfToken = randomBytes(32).toString("base64url");
  const now = new Date();
  const record = {
    userId,
    sessionTokenHash: hashOpaqueToken(token),
    csrfToken,
    createdAt: now,
    absoluteExpiresAt: new Date(
      now.getTime() +
        (mustChangePassword
          ? config.TEMP_SESSION_TTL_SECONDS
          : config.SESSION_ABSOLUTE_TTL_SECONDS) *
          1000,
    ),
    idleExpiresAt: new Date(
      now.getTime() +
        Math.min(
          config.SESSION_IDLE_TTL_SECONDS,
          mustChangePassword
            ? config.TEMP_SESSION_TTL_SECONDS
            : config.SESSION_ABSOLUTE_TTL_SECONDS,
        ) *
          1000,
    ),
    lastSeenAt: now,
    mustChangePassword,
  };
  return { token, csrfToken, record };
}

export async function createAuditEvent(
  database: Database,
  values: {
    actorUserId?: string;
    eventType: string;
    targetType: string;
    targetId?: string;
    outcome: "success" | "failure";
    sourceIp: string;
    summary: string;
    safeMetadata?: Record<string, unknown>;
  },
) {
  await database.db.insert(schema.auditEvents).values({
    actorUserId: values.actorUserId ?? null,
    eventType: values.eventType,
    targetType: values.targetType,
    targetId: values.targetId ?? null,
    outcome: values.outcome,
    sourceIp: values.sourceIp,
    requestId: randomUUID(),
    summary: values.summary,
    safeMetadata: values.safeMetadata,
  });
}

function ipAsBigInt(address: string) {
  const version = isIP(address);
  if (version === 4) {
    return {
      version,
      value: address
        .split(".")
        .reduce((value, part) => (value << 8n) | BigInt(part), 0n),
    };
  }
  if (version !== 6) {
    return null;
  }

  let normalized = address.toLowerCase();
  const ipv4Tail = normalized.match(/(\d{1,3}(?:\.\d{1,3}){3})$/)?.[1];
  if (ipv4Tail) {
    const ipv4 = ipAsBigInt(ipv4Tail);
    if (!ipv4) {
      return null;
    }
    const high = Number((ipv4.value >> 16n) & 0xffffn).toString(16);
    const low = Number(ipv4.value & 0xffffn).toString(16);
    normalized = normalized.replace(ipv4Tail, `${high}:${low}`);
  }

  const halves = normalized.split("::");
  if (halves.length > 2) {
    return null;
  }
  const left = halves[0] ? halves[0].split(":") : [];
  const right = halves.length === 2 && halves[1] ? halves[1].split(":") : [];
  const missingGroups = 8 - left.length - right.length;
  if (
    (halves.length === 1 && missingGroups !== 0) ||
    (halves.length === 2 && missingGroups < 1)
  ) {
    return null;
  }
  const groups = [
    ...left,
    ...Array(Math.max(0, missingGroups)).fill("0"),
    ...right,
  ];
  if (groups.length !== 8 || groups.some((part) => !/^[0-9a-f]{1,4}$/.test(part))) {
    return null;
  }
  return {
    version,
    value: groups.reduce(
      (value, part) => (value << 16n) | BigInt(`0x${part}`),
      0n,
    ),
  };
}

function isTrustedProxy(address: string, cidr: string) {
  const [networkAddress, prefixText] = cidr.split("/");
  const addressValue = ipAsBigInt(address);
  const networkValue = ipAsBigInt(networkAddress);
  if (
    !addressValue ||
    !networkValue ||
    addressValue.version !== networkValue.version
  ) {
    return false;
  }
  const bitLength = addressValue.version === 4 ? 32 : 128;
  const prefix = prefixText === undefined ? bitLength : Number(prefixText);
  if (!Number.isInteger(prefix) || prefix < 0 || prefix > bitLength) {
    return false;
  }
  const shift = BigInt(bitLength - prefix);
  return (addressValue.value >> shift) === (networkValue.value >> shift);
}

export function sourceIp(
  server: { requestIP?: (request: Request) => { address: string } | null } | null,
  request: Request,
) {
  const remoteAddress = server?.requestIP?.(request)?.address;
  if (!remoteAddress) {
    return "unknown";
  }
  if (!config.TRUSTED_PROXY_CIDRS.some((cidr) => isTrustedProxy(remoteAddress, cidr))) {
    return remoteAddress;
  }
  const forwardedAddress = request.headers
    .get("x-forwarded-for")
    ?.split(",")[0]
    ?.trim();
  return forwardedAddress && isIP(forwardedAddress)
    ? forwardedAddress
    : remoteAddress;
}

async function consumeIpLoginRequest(
  database: Database,
  subjectHash: string,
) {
  const now = new Date();
  const nowIso = now.toISOString();
  const staleBeforeIso = new Date(
    now.getTime() - config.LOGIN_IP_WINDOW_SECONDS * 1000,
  ).toISOString();
  const [bucket] = await database.sql<{
    request_count: number;
    blocked_until: Date | null;
  }[]>`
    INSERT INTO login_rate_limit_buckets (
      subject_type, subject_hash, window_started_at, request_count, failure_count, updated_at
    )
    VALUES ('ip', ${subjectHash}, ${nowIso}, 1, 0, ${nowIso})
    ON CONFLICT (subject_type, subject_hash) DO UPDATE SET
      window_started_at = CASE
        WHEN login_rate_limit_buckets.window_started_at <= ${staleBeforeIso}
        THEN ${nowIso}
        ELSE login_rate_limit_buckets.window_started_at
      END,
      request_count = CASE
        WHEN login_rate_limit_buckets.window_started_at <= ${staleBeforeIso}
        THEN 1
        ELSE login_rate_limit_buckets.request_count + 1
      END,
      failure_count = CASE
        WHEN login_rate_limit_buckets.window_started_at <= ${staleBeforeIso}
        THEN 0
        ELSE login_rate_limit_buckets.failure_count
      END,
      blocked_until = CASE
        WHEN login_rate_limit_buckets.window_started_at <= ${staleBeforeIso}
        THEN NULL
        ELSE login_rate_limit_buckets.blocked_until
      END,
      updated_at = ${nowIso}
    RETURNING request_count, blocked_until
  `;

  if (bucket.blocked_until && bucket.blocked_until > now) {
    return false;
  }

  if (bucket.request_count > config.LOGIN_IP_REQUEST_LIMIT) {
    const blockedUntil = new Date(
      now.getTime() + config.LOGIN_IP_COOLDOWN_SECONDS * 1000,
    );
    await database.db
      .update(schema.loginRateLimitBuckets)
      .set({ blockedUntil })
      .where(
        and(
          eq(schema.loginRateLimitBuckets.subjectType, "ip"),
          eq(schema.loginRateLimitBuckets.subjectHash, subjectHash),
        ),
      );
    return false;
  }

  return true;
}

async function accountLoginBlocked(database: Database, subjectHash: string) {
  const [bucket] = await database.db
    .select({
      blockedUntil: schema.loginRateLimitBuckets.blockedUntil,
    })
    .from(schema.loginRateLimitBuckets)
    .where(
      and(
        eq(schema.loginRateLimitBuckets.subjectType, "account"),
        eq(schema.loginRateLimitBuckets.subjectHash, subjectHash),
      ),
    )
    .limit(1);
  return !!bucket?.blockedUntil && bucket.blockedUntil > new Date();
}

async function recordAccountLoginFailure(
  database: Database,
  subjectHash: string,
) {
  const now = new Date();
  const nowIso = now.toISOString();
  const windowStartedAtIso = new Date(
    now.getTime() - config.LOGIN_ACCOUNT_WINDOW_SECONDS * 1000,
  ).toISOString();
  const blockedUntilIso = new Date(
    now.getTime() + config.LOGIN_ACCOUNT_COOLDOWN_SECONDS * 1000,
  ).toISOString();

  await database.sql`
    INSERT INTO login_rate_limit_buckets (
      subject_type, subject_hash, window_started_at, request_count, failure_count, updated_at
    )
    VALUES ('account', ${subjectHash}, ${nowIso}, 0, 1, ${nowIso})
    ON CONFLICT (subject_type, subject_hash) DO UPDATE SET
      window_started_at = CASE
        WHEN login_rate_limit_buckets.window_started_at <= ${windowStartedAtIso}
        THEN ${nowIso}
        ELSE login_rate_limit_buckets.window_started_at
      END,
      failure_count = CASE
        WHEN login_rate_limit_buckets.window_started_at <= ${windowStartedAtIso}
        THEN 1
        ELSE login_rate_limit_buckets.failure_count + 1
      END,
      blocked_until = CASE
        WHEN CASE
          WHEN login_rate_limit_buckets.window_started_at <= ${windowStartedAtIso}
          THEN 1
          ELSE login_rate_limit_buckets.failure_count + 1
        END >= ${config.LOGIN_ACCOUNT_FAILURE_LIMIT}
        THEN ${blockedUntilIso}
        ELSE login_rate_limit_buckets.blocked_until
      END,
      updated_at = ${nowIso}
  `;
}

async function resetAccountLoginFailures(database: Database, subjectHash: string) {
  await database.db
    .update(schema.loginRateLimitBuckets)
    .set({
      failureCount: 0,
      blockedUntil: null,
      windowStartedAt: new Date(),
      updatedAt: new Date(),
    })
    .where(
      and(
        eq(schema.loginRateLimitBuckets.subjectType, "account"),
        eq(schema.loginRateLimitBuckets.subjectHash, subjectHash),
      ),
    );
}

export function authRoutes(database: Database | null) {
  const app = new Elysia().onError(({ error, request }) => {
    console.error(
      JSON.stringify({
        event: "auth_request_failed",
        path: new URL(request.url).pathname,
        error: error instanceof Error ? error.name : "unknown",
      }),
    );
  });

  app.get("/api/auth/csrf", async ({ request }) => {
    if (!database) {
      return apiError("SERVICE_UNAVAILABLE", "认证服务暂不可用，请稍后重试。", 503);
    }

    const session = await findSession(database, request);
    if (session) {
      return jsonResponse(
        { data: { csrfToken: session.csrfToken } },
        200,
      );
    }

    const existing = await findPreAuthContext(database, request);
    if (existing) {
      return jsonResponse({ data: { csrfToken: existing.csrfToken } });
    }

    const token = randomBytes(32).toString("base64url");
    const csrfToken = randomBytes(32).toString("base64url");
    const expiresAt = new Date(
      Date.now() + config.PRE_AUTH_TTL_SECONDS * 1000,
    );
    await database.db
      .delete(schema.preAuthContexts)
      .where(lt(schema.preAuthContexts.expiresAt, new Date()));
    await database.db.insert(schema.preAuthContexts).values({
      preAuthCookieHash: hashOpaqueToken(token),
      csrfToken,
      expiresAt,
    });

    const responseHeaders = new Headers();
    responseHeaders.append(
      "Set-Cookie",
      cookieHeader(PRE_AUTH_COOKIE, token, config.PRE_AUTH_TTL_SECONDS),
    );
    responseHeaders.append("Set-Cookie", clearedCookieHeader(SESSION_COOKIE));
    return jsonResponse(
      { data: { csrfToken } },
      200,
      responseHeaders,
    );
  });

  app.post("/api/auth/login", async ({ request, server }) => {
    if (!database) {
      return apiError("SERVICE_UNAVAILABLE", "认证服务暂不可用，请稍后重试。", 503);
    }
    const preAuthContext = await findPreAuthContext(database, request);
    if (!preAuthContext || !csrfValid(request, preAuthContext.csrfToken)) {
      return apiError(
        "CSRF_VALIDATION_FAILED",
        "页面安全状态已过期，请刷新后重试。",
        403,
      );
    }

    const existingSession = await findSession(database, request);
    if (existingSession) {
      return apiError("ALREADY_AUTHENTICATED", "您已登录。", 409);
    }

    let body: unknown;
    try {
      body = await request.json();
    } catch {
      return apiError("VALIDATION_ERROR", "请检查输入内容后重试。", 400);
    }

    if (
      typeof body !== "object" ||
      body === null ||
      !("account" in body) ||
      !("password" in body) ||
      typeof body.account !== "string" ||
      typeof body.password !== "string"
    ) {
      return jsonResponse(
        {
          error: {
            code: "VALIDATION_ERROR",
            message: "请填写账号和密码。",
            fieldErrors: {
              account: "请输入账号。",
              password: "请输入密码。",
            },
          },
        },
        400,
      );
    }

    const account = body.account.trim();
    const password = body.password;
    if (account.length < 3 || account.length > 64 || password.length === 0) {
      return jsonResponse(
        {
          error: {
            code: "VALIDATION_ERROR",
            message: "请检查输入内容后重试。",
            fieldErrors: {
              ...(account.length < 3 || account.length > 64
                ? { account: "账号长度应为 3–64 个字符。" }
                : {}),
              ...(password.length === 0 ? { password: "请输入密码。" } : {}),
            },
          },
        },
        400,
      );
    }

    const normalizedAccount = account.toLocaleLowerCase("en-US");
    const accountHash = await hashRateLimitSubject(
      "account",
      normalizedAccount,
    );
    const ipHash = await hashRateLimitSubject(
      "ip",
      sourceIp(server, request),
    );
    const ipAllowed = await consumeIpLoginRequest(database, ipHash);
    if (!ipAllowed || (await accountLoginBlocked(database, accountHash))) {
      await createAuditEvent(database, {
        eventType: "login",
        targetType: "authentication",
        outcome: "failure",
        sourceIp: sourceIp(server, request),
        summary: "登录尝试触发频率限制",
      });
      return apiError(
        "RATE_LIMITED",
        "登录尝试过于频繁，请稍后重试。",
        429,
      );
    }

    const [user] = await database.db
      .select({
        id: schema.users.id,
        account: schema.users.account,
        name: schema.users.name,
        isAdmin: schema.users.isAdmin,
        mustChangePassword: schema.users.mustChangePassword,
        passwordHash: schema.users.passwordHash,
        status: schema.users.status,
      })
      .from(schema.users)
      .where(sql`lower(${schema.users.account}) = ${normalizedAccount}`)
      .limit(1);

    const verified = await Bun.password.verify(
      password,
      user?.passwordHash ?? dummyPasswordHash,
    );

    if (user && user.status !== "enabled") {
      await createAuditEvent(database, {
        actorUserId: user.id,
        eventType: "login",
        targetType: "user",
        targetId: user.id,
        outcome: "failure",
        sourceIp: sourceIp(server, request),
        summary: "停用账号尝试登录",
      });
      return apiError("ACCOUNT_DISABLED", "账号已停用，请联系管理员。", 403);
    }

    if (!user || !verified) {
      await recordAccountLoginFailure(database, accountHash);
      await createAuditEvent(database, {
        eventType: "login",
        targetType: "authentication",
        outcome: "failure",
        sourceIp: sourceIp(server, request),
        summary: "账号或密码验证失败",
      });
      return apiError(
        "INVALID_CREDENTIALS",
        "账号或密码错误，请重新输入。",
        401,
      );
    }

    await resetAccountLoginFailures(database, accountHash);
    const session = buildSession(user.id, user.mustChangePassword);
    const loggedInAt = new Date();
    await database.db.transaction(async (transaction) => {
      await transaction.insert(schema.sessions).values(session.record);
      await transaction
        .delete(schema.preAuthContexts)
        .where(eq(schema.preAuthContexts.id, preAuthContext.id));
      await transaction
        .update(schema.users)
        .set({ lastLoginAt: loggedInAt, updatedAt: loggedInAt })
        .where(eq(schema.users.id, user.id));
      await transaction.insert(schema.auditEvents).values({
        actorUserId: user.id,
        eventType: "login",
        targetType: "user",
        targetId: user.id,
        outcome: "success",
        sourceIp: sourceIp(server, request),
        requestId: randomUUID(),
        summary: "用户登录成功",
      });
    });

    const responseHeaders = new Headers();
    responseHeaders.append("Set-Cookie", clearedCookieHeader(PRE_AUTH_COOKIE));
    responseHeaders.append(
      "Set-Cookie",
      cookieHeader(SESSION_COOKIE, session.token),
    );
    return jsonResponse(
      {
        data: {
          user: {
            id: user.id,
            account: user.account,
            name: user.name,
            isAdmin: user.isAdmin,
          },
          mustChangePassword: user.mustChangePassword,
        },
      },
      200,
      responseHeaders,
    );
  });

  app.get("/api/auth/me", async ({ request }) => {
    if (!database) {
      return apiError("SERVICE_UNAVAILABLE", "认证服务暂不可用，请稍后重试。", 503);
    }
    const session = await findSession(database, request);
    if (!session) {
      return jsonResponse(
        { error: { code: "SESSION_EXPIRED", message: "登录已过期，请重新登录。" } },
        401,
        { "Set-Cookie": clearedCookieHeader(SESSION_COOKIE) },
      );
    }

    return jsonResponse({
      data: {
        user: {
          id: session.user.id,
          account: session.user.account,
          name: session.user.name,
          isAdmin: session.user.isAdmin,
        },
        mustChangePassword: session.mustChangePassword,
      },
    });
  });

  app.post("/api/auth/password/complete", async ({ request, server }) => {
    if (!database) {
      return apiError("SERVICE_UNAVAILABLE", "认证服务暂不可用，请稍后重试。", 503);
    }
    const session = await findSession(database, request);
    if (!session) {
      return apiError("SESSION_EXPIRED", "登录已过期，请重新登录。", 401);
    }
    if (
      !session.mustChangePassword ||
      !session.user.mustChangePassword
    ) {
      return apiError("FORBIDDEN", "当前账号不需要设置新密码。", 403);
    }
    if (!csrfValid(request, session.csrfToken)) {
      return apiError(
        "CSRF_VALIDATION_FAILED",
        "页面安全状态已过期，请刷新后重试。",
        403,
      );
    }

    let body: unknown;
    try {
      body = await request.json();
    } catch {
      return apiError("VALIDATION_ERROR", "请检查密码输入后重试。", 400);
    }
    if (
      typeof body !== "object" ||
      body === null ||
      !("newPassword" in body) ||
      !("confirmPassword" in body) ||
      typeof body.newPassword !== "string" ||
      typeof body.confirmPassword !== "string"
    ) {
      return jsonResponse(
        {
          error: {
            code: "VALIDATION_ERROR",
            message: "请填写新密码并确认。",
            fieldErrors: {
              newPassword: "请输入新密码。",
              confirmPassword: "请再次输入新密码。",
            },
          },
        },
        400,
      );
    }

    const newPassword = body.newPassword;
    const confirmPassword = body.confirmPassword;
    const length = [...newPassword].length;
    const fieldErrors: Record<string, string> = {};
    if (
      length < config.PASSWORD_MIN_LENGTH ||
      length > config.PASSWORD_MAX_LENGTH
    ) {
      fieldErrors.newPassword = `密码长度应为 ${config.PASSWORD_MIN_LENGTH}–${config.PASSWORD_MAX_LENGTH} 个字符。`;
    } else if (COMMON_PASSWORDS.has(newPassword.toLocaleLowerCase("en-US"))) {
      fieldErrors.newPassword = "该密码过于常见，请选择更难猜测的密码。";
    }
    if (newPassword !== confirmPassword) {
      fieldErrors.confirmPassword = "两次输入的密码不一致。";
    }
    if (Object.keys(fieldErrors).length > 0) {
      return jsonResponse(
        {
          error: {
            code: "VALIDATION_ERROR",
            message: "请检查密码要求后重试。",
            fieldErrors,
          },
        },
        400,
      );
    }

    const newPasswordHash = await Bun.password.hash(newPassword, {
      algorithm: "argon2id",
    });
    const newSessionToken = randomBytes(32).toString("base64url");
    const newCsrfToken = randomBytes(32).toString("base64url");
    const now = new Date();
    const newSession = {
      userId: session.userId,
      sessionTokenHash: hashOpaqueToken(newSessionToken),
      csrfToken: newCsrfToken,
      createdAt: now,
      absoluteExpiresAt: new Date(
        now.getTime() + config.SESSION_ABSOLUTE_TTL_SECONDS * 1000,
      ),
      idleExpiresAt: new Date(
        now.getTime() + config.SESSION_IDLE_TTL_SECONDS * 1000,
      ),
      lastSeenAt: now,
      mustChangePassword: false,
    };

    await database.db.transaction(async (transaction) => {
      const [updatedUser] = await transaction
        .update(schema.users)
        .set({
          passwordHash: newPasswordHash,
          mustChangePassword: false,
          updatedAt: now,
        })
        .where(
          and(
            eq(schema.users.id, session.userId),
            eq(schema.users.status, "enabled"),
            eq(schema.users.mustChangePassword, true),
          ),
        )
        .returning({ id: schema.users.id });
      if (!updatedUser) {
        throw new Error("Temporary password session is no longer valid");
      }

      await transaction
        .delete(schema.sessions)
        .where(eq(schema.sessions.userId, session.userId));
      await transaction
        .delete(schema.authorizationCodes)
        .where(eq(schema.authorizationCodes.userId, session.userId));
      await transaction.insert(schema.sessions).values(newSession);
      await transaction.insert(schema.auditEvents).values({
        actorUserId: session.userId,
        eventType: "password_change",
        targetType: "user",
        targetId: session.userId,
        outcome: "success",
        sourceIp: sourceIp(server, request),
        requestId: randomUUID(),
        summary: "首次登录设置新密码",
      });
    });

    return jsonResponse(
      { data: { completed: true } },
      200,
      { "Set-Cookie": cookieHeader(SESSION_COOKIE, newSessionToken) },
    );
  });

  app.post("/api/auth/logout", async ({ request, server }) => {
    if (!database) {
      return apiError("SERVICE_UNAVAILABLE", "认证服务暂不可用，请稍后重试。", 503);
    }
    const session = await findSession(database, request);
    const preAuthContext = session
      ? null
      : await findPreAuthContext(database, request);
    const csrfToken = session?.csrfToken ?? preAuthContext?.csrfToken;
    if (!csrfToken || !csrfValid(request, csrfToken)) {
      return apiError(
        "CSRF_VALIDATION_FAILED",
        "页面安全状态已过期，请刷新后重试。",
        403,
      );
    }

    if (session) {
      await database.db
        .delete(schema.sessions)
        .where(eq(schema.sessions.id, session.id));
      await createAuditEvent(database, {
        actorUserId: session.userId,
        eventType: "logout",
        targetType: "user",
        targetId: session.userId,
        outcome: "success",
        sourceIp: sourceIp(server, request),
        summary: "用户登出",
      });
    }
    if (preAuthContext) {
      await database.db
        .delete(schema.preAuthContexts)
        .where(eq(schema.preAuthContexts.id, preAuthContext.id));
    }

    const responseHeaders = new Headers();
    responseHeaders.append("Set-Cookie", clearedCookieHeader(SESSION_COOKIE));
    responseHeaders.append("Set-Cookie", clearedCookieHeader(PRE_AUTH_COOKIE));
    return jsonResponse({ data: { loggedOut: true } }, 200, responseHeaders);
  });

  return app;
}
