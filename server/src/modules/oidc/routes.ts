import { createHash, timingSafeEqual } from "node:crypto";
import { and, eq, gt, isNull } from "drizzle-orm";
import { Elysia, t } from "elysia";
import { config } from "@/config";
import { db, schema } from "@/db";
import { generateSecureToken, hashToken, verifyPassword } from "@/lib/crypto";
import { AppError } from "@/lib/errors";
import {
  clearSessionCookie,
  getRequestMeta,
  getSessionTokenFromContext,
} from "@/lib/http";
import { getJwks, signJwt, verifyJwt } from "@/lib/jwt";
import { recordAudit } from "@/lib/audit";
import { revokeSessionByToken } from "@/lib/session";

const SUPPORTED_SCOPES = ["openid", "profile", "email"];

function b64url(input: string): string {
  return createHash("sha256").update(input).digest("base64url");
}

function verifyPkce(verifier: string, challenge: string, method: string): boolean {
  if (method === "S256") {
    const computed = b64url(verifier);
    return timingSafeEqual(Buffer.from(computed), Buffer.from(challenge));
  }
  return false;
}

function redirectWithParams(uri: string, params: Record<string, string>): string {
  const url = new URL(uri);
  for (const [key, value] of Object.entries(params)) {
    url.searchParams.set(key, value);
  }
  return url.toString();
}

async function findClient(clientId: string) {
  const rows = await db
    .select()
    .from(schema.oidcClients)
    .where(eq(schema.oidcClients.clientId, clientId))
    .limit(1);
  return rows[0] ?? null;
}

export const oidcRoutes = new Elysia()
  .get("/.well-known/openid-configuration", () => {
    const issuer = config.issuer.replace(/\/$/, "");
    return {
      issuer,
      authorization_endpoint: `${issuer}/oidc/authorize`,
      token_endpoint: `${issuer}/oidc/token`,
      userinfo_endpoint: `${issuer}/oidc/userinfo`,
      jwks_uri: `${issuer}/oidc/jwks`,
      end_session_endpoint: `${issuer}/oidc/logout`,
      response_types_supported: ["code"],
      grant_types_supported: ["authorization_code"],
      subject_types_supported: ["public"],
      id_token_signing_alg_values_supported: ["RS256"],
      scopes_supported: SUPPORTED_SCOPES,
      code_challenge_methods_supported: ["S256"],
      token_endpoint_auth_methods_supported: ["client_secret_post", "client_secret_basic", "none"],
      claims_supported: ["sub", "name", "email", "preferred_username"],
    };
  })
  .get("/oidc/jwks", async () => getJwks())
  .get("/oidc/authorize", async (context) => {
    const { session } = await getRequestMeta(context);
    const q = context.query as Record<string, string | undefined>;
    const responseType = q.response_type ?? "";
    const clientId = q.client_id ?? "";
    const redirectUri = q.redirect_uri ?? "";
    const scope = q.scope ?? "openid";
    const state = q.state ?? "";
    const nonce = q.nonce;
    const codeChallenge = q.code_challenge ?? "";
    const codeChallengeMethod = q.code_challenge_method ?? "S256";

    const client = await findClient(clientId);
    if (!client || client.status !== "active") {
      throw new AppError("INVALID_CLIENT", "无效的客户端");
    }

    if (!redirectUri || !client.redirectUris.includes(redirectUri)) {
      throw new AppError("INVALID_REDIRECT_URI", "redirect_uri 未登记或不合法");
    }

    if (responseType !== "code") {
      return context.redirect(
        redirectWithParams(redirectUri, {
          error: "unsupported_response_type",
          ...(state ? { state } : {}),
        }),
      );
    }

    if (!codeChallenge || codeChallengeMethod !== "S256") {
      return context.redirect(
        redirectWithParams(redirectUri, {
          error: "invalid_request",
          error_description: "PKCE code_challenge with S256 is required",
          ...(state ? { state } : {}),
        }),
      );
    }

    const scopes = scope
      .split(/[\s+]/)
      .map((s) => s.trim())
      .filter(Boolean);
    if (!scopes.includes("openid")) {
      return context.redirect(
        redirectWithParams(redirectUri, {
          error: "invalid_scope",
          ...(state ? { state } : {}),
        }),
      );
    }
    for (const s of scopes) {
      if (!client.allowedScopes.includes(s) || !SUPPORTED_SCOPES.includes(s)) {
        return context.redirect(
          redirectWithParams(redirectUri, {
            error: "invalid_scope",
            ...(state ? { state } : {}),
          }),
        );
      }
    }

    if (!session || session.user.mustChangePassword) {
      const returnTo = `/oidc/authorize?${new URLSearchParams({
        response_type: responseType,
        client_id: clientId,
        redirect_uri: redirectUri,
        scope: scopes.join(" "),
        ...(state ? { state } : {}),
        ...(nonce ? { nonce } : {}),
        code_challenge: codeChallenge,
        code_challenge_method: codeChallengeMethod,
      }).toString()}`;
      return context.redirect(`/login?returnTo=${encodeURIComponent(returnTo)}`);
    }

    const code = generateSecureToken(32);
    const codeHash = await hashToken(code);
    const now = new Date();

    await db.insert(schema.authorizationCodes).values({
      codeHash,
      clientId: client.clientId,
      userId: session.user.id,
      redirectUri,
      scopes,
      nonce: nonce ?? null,
      codeChallenge,
      codeChallengeMethod,
      createdAt: now,
      expiresAt: new Date(now.getTime() + config.oidc.authCodeTtlSeconds * 1000),
    });

    await recordAudit({
      eventType: "oidc.authorize.success",
      outcome: "success",
      actorUserId: session.user.id,
      targetType: "client",
      targetId: client.clientId,
      sourceIp: (await getRequestMeta(context)).ip,
      requestId: (await getRequestMeta(context)).requestId,
      summary: "authorization code issued",
    });

    return context.redirect(
      redirectWithParams(redirectUri, {
        code,
        ...(state ? { state } : {}),
      }),
    );
  })
  .post(
    "/oidc/token",
    async (context) => {
      const meta = await getRequestMeta(context);
      const body = context.body as Record<string, string | undefined>;
      const grantType = body.grant_type ?? "";
      const code = body.code ?? "";
      const redirectUri = body.redirect_uri ?? "";
      const clientId = body.client_id ?? "";
      const codeVerifier = body.code_verifier ?? "";

      let basicClientId = "";
      let basicClientSecret = "";
      const authHeader = context.request.headers.get("authorization");
      if (authHeader?.startsWith("Basic ")) {
        const decoded = Buffer.from(authHeader.slice(6), "base64").toString("utf8");
        const idx = decoded.indexOf(":");
        if (idx > 0) {
          basicClientId = decoded.slice(0, idx);
          basicClientSecret = decoded.slice(idx + 1);
        }
      }

      const effectiveClientId = clientId || basicClientId;
      const clientSecret = body.client_secret ?? basicClientSecret;

      if (grantType !== "authorization_code") {
        throw new AppError("INVALID_GRANT", "unsupported_grant_type");
      }

      const client = await findClient(effectiveClientId);
      if (!client || client.status !== "active") {
        throw new AppError("INVALID_CLIENT", "invalid client");
      }

      if (client.clientType === "confidential") {
        if (!clientSecret || !client.clientSecretHash) {
          throw new AppError("INVALID_CLIENT", "client authentication failed");
        }
        const ok = await verifyPassword(client.clientSecretHash, clientSecret);
        if (!ok) throw new AppError("INVALID_CLIENT", "client authentication failed");
      }

      const codeHash = await hashToken(code);
      const rows = await db
        .select()
        .from(schema.authorizationCodes)
        .where(
          and(
            eq(schema.authorizationCodes.codeHash, codeHash),
            isNull(schema.authorizationCodes.consumedAt),
            gt(schema.authorizationCodes.expiresAt, new Date()),
          ),
        )
        .limit(1);
      const authCode = rows[0];
      if (!authCode) throw new AppError("INVALID_GRANT", "invalid_grant");
      if (authCode.clientId !== client.clientId) {
        throw new AppError("INVALID_GRANT", "invalid_grant");
      }
      if (authCode.redirectUri !== redirectUri) {
        throw new AppError("INVALID_GRANT", "redirect_uri mismatch");
      }
      if (
        !codeVerifier ||
        !verifyPkce(codeVerifier, authCode.codeChallenge, authCode.codeChallengeMethod)
      ) {
        await recordAudit({
          eventType: "oidc.authorize.failure",
          outcome: "failure",
          actorUserId: authCode.userId,
          targetType: "client",
          targetId: client.clientId,
          sourceIp: meta.ip,
          requestId: meta.requestId,
          summary: "pkce verification failed",
        });
        throw new AppError("PKCE_VERIFICATION_FAILED", "PKCE verification failed");
      }

      const consumed = await db
        .update(schema.authorizationCodes)
        .set({ consumedAt: new Date() })
        .where(
          and(
            eq(schema.authorizationCodes.id, authCode.id),
            isNull(schema.authorizationCodes.consumedAt),
          ),
        )
        .returning({ id: schema.authorizationCodes.id });
      if (consumed.length === 0) {
        throw new AppError("INVALID_GRANT", "authorization code already used");
      }

      const userRows = await db
        .select()
        .from(schema.users)
        .where(eq(schema.users.id, authCode.userId))
        .limit(1);
      const user = userRows[0];
      if (!user || user.status !== "active") {
        throw new AppError("INVALID_GRANT", "user is not active");
      }

      const scopes = authCode.scopes;
      const accessToken = await signJwt(
        {
          sub: user.id,
          client_id: client.clientId,
          scope: scopes.join(" "),
          token_use: "access",
        },
        config.oidc.accessTokenTtlSeconds,
      );

      const idTokenClaims: Record<string, unknown> = {
        sub: user.id,
        aud: client.clientId,
        preferred_username: user.account,
      };
      if (authCode.nonce) idTokenClaims.nonce = authCode.nonce;
      if (scopes.includes("profile")) idTokenClaims.name = user.name;
      if (scopes.includes("email") && user.email) idTokenClaims.email = user.email;

      const idToken = await signJwt(idTokenClaims, config.oidc.idTokenTtlSeconds);

      await recordAudit({
        eventType: "oidc.token.issued",
        outcome: "success",
        actorUserId: user.id,
        targetType: "client",
        targetId: client.clientId,
        sourceIp: meta.ip,
        requestId: meta.requestId,
        summary: "tokens issued",
      });

      return {
        access_token: accessToken,
        token_type: "Bearer",
        expires_in: config.oidc.accessTokenTtlSeconds,
        id_token: idToken,
        scope: scopes.join(" "),
      };
    },
    { body: t.Any() },
  )
  .get("/oidc/userinfo", async (context) => {
    const authHeader = context.request.headers.get("authorization");
    if (!authHeader?.startsWith("Bearer ")) {
      throw new AppError("SESSION_EXPIRED", "missing access token");
    }
    const token = authHeader.slice(7);

    let payload: Record<string, unknown>;
    try {
      const result = await verifyJwt(token);
      payload = result.payload as unknown as Record<string, unknown>;
    } catch {
      throw new AppError("SESSION_EXPIRED", "invalid access token");
    }

    const sub = String(payload.sub ?? "");
    const scope = String(payload.scope ?? "");
    const rows = await db.select().from(schema.users).where(eq(schema.users.id, sub)).limit(1);
    const user = rows[0];
    if (!user) throw new AppError("NOT_FOUND", "user not found");

    const claims: Record<string, unknown> = { sub: user.id };
    if (scope.includes("profile")) {
      claims.name = user.name;
      claims.preferred_username = user.account;
    }
    if (scope.includes("email") && user.email) claims.email = user.email;
    return claims;
  })
  .get("/oidc/logout", async (context) => {
    const q = context.query as Record<string, string | undefined>;
    const postLogoutRedirectUri = q.post_logout_redirect_uri;
    const state = q.state;
    const clientId = q.client_id;

    const token = getSessionTokenFromContext(context);
    if (token) await revokeSessionByToken(token);

    context.set.headers["set-cookie"] = clearSessionCookie();

    if (postLogoutRedirectUri) {
      let allowed = false;
      if (clientId) {
        const client = await findClient(clientId);
        allowed = Boolean(
          client && client.postLogoutRedirectUris.includes(postLogoutRedirectUri),
        );
      }
      if (!allowed) {
        const clients = await db.select().from(schema.oidcClients);
        allowed = clients.some((c) => c.postLogoutRedirectUris.includes(postLogoutRedirectUri));
      }

      if (allowed) {
        return context.redirect(
          redirectWithParams(postLogoutRedirectUri, state ? { state } : {}),
        );
      }
      throw new AppError("INVALID_REDIRECT_URI", "post_logout_redirect_uri is not registered");
    }

    return context.redirect("/login");
  });
