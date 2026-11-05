import { afterAll, expect, test } from "bun:test";
import {
  createHash,
  createPublicKey,
  randomBytes,
  verify,
} from "node:crypto";
import { eq, inArray } from "drizzle-orm";
import { Elysia } from "elysia";

import { createDatabase, schema } from "@melon-sso/database";

import { adminRoutes } from "./admin";
import { auditRoutes } from "./audit";
import { clientRoutes } from "./clients";
import { oidcRoutes } from "./oidc";
import { portalRoutes } from "./portal";
import { userImportRoutes } from "./user-import";

const connectionString = process.env.DATABASE_URL;
if (!connectionString) {
  throw new Error("DATABASE_URL is required to run management tests");
}

const database = createDatabase(connectionString);
const app = new Elysia()
  .use(adminRoutes(database))
  .use(userImportRoutes(database))
  .use(clientRoutes(database))
  .use(auditRoutes(database))
  .use(portalRoutes(database))
  .use(oidcRoutes(database));

const suffix = randomBytes(8).toString("hex");
const account = `management-${suffix}`;
const importedAccounts = [`imported-${suffix}`, `duplicate-${suffix}`];
const sessionToken = randomBytes(32).toString("base64url");
const csrfToken = randomBytes(32).toString("base64url");
const origin = "http://localhost:3000";
let userId: string | undefined;
let clientId: string | undefined;
let clientDbId: string | undefined;
let clientSecret: string | undefined;

function sessionCookie(extra = "") {
  return `sso_session=${sessionToken}${extra ? `; ${extra}` : ""}`;
}

async function request(
  path: string,
  method = "GET",
  body?: BodyInit | null,
  headers = new Headers(),
) {
  headers.set("Cookie", sessionCookie(headers.get("Cookie") ?? ""));
  if (method !== "GET") {
    headers.set("Origin", origin);
    headers.set("X-CSRF-Token", csrfToken);
  }
  return app.handle(
    new Request(`http://localhost:4000${path}`, {
      method,
      headers,
      ...(body === undefined ? {} : { body }),
    }),
  );
}

async function jsonRequest(path: string, method: string, body: unknown) {
  const headers = new Headers({ "Content-Type": "application/json" });
  return request(path, method, JSON.stringify(body), headers);
}

async function createClient() {
  const response = await jsonRequest("/api/admin/clients", "POST", {
    name: "Management OIDC Test",
    description: "Test client",
    iconKey: "analytics",
    launchUrl: "https://app.example.test/",
    clientType: "confidential",
    redirectUris: ["http://127.0.0.1:7777/callback"],
    postLogoutRedirectUris: ["https://app.example.test/logout"],
    allowedScopes: ["openid", "profile", "email"],
    enabled: true,
  });
  expect(response.status).toBe(201);
  const payload = (await response.json()) as {
    data: {
      client: { id: string; clientId: string; status: string };
      clientSecret: string;
    };
  };
  clientId = payload.data.client.clientId;
  clientDbId = payload.data.client.id;
  clientSecret = payload.data.clientSecret;
  return payload.data;
}

afterAll(async () => {
  if (clientDbId) {
    await database.db
      .delete(schema.oidcClients)
      .where(eq(schema.oidcClients.id, clientDbId));
  }
  const accountsToDelete = [account, ...importedAccounts];
  await database.db
    .delete(schema.users)
    .where(inArray(schema.users.account, accountsToDelete));
  await database.close();
});

test("user CSV validation, import, and one-time artifact downloads work", async () => {
  const now = new Date();
  const [admin] = await database.db
    .insert(schema.users)
    .values({
      account,
      name: "管理功能测试管理员",
      isAdmin: true,
      passwordHash: await Bun.password.hash(randomBytes(24).toString("base64url"), {
        algorithm: "argon2id",
      }),
    })
    .returning({ id: schema.users.id });
  userId = admin.id;
  await database.db.insert(schema.sessions).values({
    userId: admin.id,
    sessionTokenHash: createHash("sha256").update(sessionToken).digest("hex"),
    csrfToken,
    absoluteExpiresAt: new Date(now.getTime() + 60 * 60 * 1000),
    idleExpiresAt: new Date(now.getTime() + 60 * 60 * 1000),
    lastSeenAt: now,
  });

  const csv = [
    "account,name,email,is_admin",
    `${importedAccounts[0]},新员工,,false`,
    `${importedAccounts[0]},重复账号,,true`,
    `invalid-mail-${suffix},无效邮箱,not-an-email,maybe`,
  ].join("\r\n");
  const form = new FormData();
  form.append("file", new File([csv], "users.csv", { type: "text/csv" }));
  const validateHeaders = new Headers({ "X-CSRF-Token": csrfToken });
  const validationResponse = await request(
    "/api/admin/users/import/validate",
    "POST",
    form,
    validateHeaders,
  );
  expect(validationResponse.status).toBe(200);
  const validation = (await validationResponse.json()) as {
    data: {
      batchId: string;
      rows: Array<{ valid: boolean; errors: string[] }>;
      validCount: number;
      invalidCount: number;
    };
  };
  expect(validation.data.validCount).toBe(1);
  expect(validation.data.invalidCount).toBe(2);
  expect(validation.data.rows[1].errors.join(" ")).toContain("文件中重复");

  const commit = await jsonRequest("/api/admin/users/import/commit", "POST", {
    batchId: validation.data.batchId,
  });
  expect(commit.status).toBe(200);
  const result = (await commit.json()) as {
    data: {
      createdCount: number;
      failedCount: number;
      credentialsDownloadToken?: string;
      errorsDownloadToken?: string;
    };
  };
  expect(result.data.createdCount).toBe(1);
  expect(result.data.failedCount).toBe(2);
  expect(result.data.credentialsDownloadToken).toBeDefined();
  expect(result.data.errorsDownloadToken).toBeDefined();

  const credentialsResponse = await request(
    `/api/admin/users/import/${validation.data.batchId}/credentials.csv`,
    "GET",
    undefined,
    new Headers({ "X-Download-Token": result.data.credentialsDownloadToken! }),
  );
  expect(credentialsResponse.status).toBe(200);
  expect(credentialsResponse.headers.get("cache-control")).toBe("no-store");
  const credentialsCsv = await credentialsResponse.text();
  expect(credentialsCsv).toContain(importedAccounts[0]);
  expect(credentialsCsv).toContain("temporary_password");

  const replay = await request(
    `/api/admin/users/import/${validation.data.batchId}/credentials.csv`,
    "GET",
    undefined,
    new Headers({ "X-Download-Token": result.data.credentialsDownloadToken! }),
  );
  expect(replay.status).toBe(401);

  const errorsResponse = await request(
    `/api/admin/users/import/${validation.data.batchId}/errors.csv`,
    "GET",
    undefined,
    new Headers({ "X-Download-Token": result.data.errorsDownloadToken! }),
  );
  expect(errorsResponse.status).toBe(200);
  const errorsCsv = await errorsResponse.text();
  expect(errorsCsv).toContain("INVALID_EMAIL");
  expect(errorsCsv).not.toContain("temporary_password");
});

test("OIDC client administration and portal catalog expose no secret", async () => {
  if (!userId) throw new Error("Test admin must be created by the prior test");
  const created = await createClient();
  const [storedClient] = await database.db
    .select({ clientSecretHash: schema.oidcClients.clientSecretHash })
    .from(schema.oidcClients)
    .where(eq(schema.oidcClients.id, clientDbId!));
  expect(storedClient.clientSecretHash).not.toBe(clientSecret);
  expect(await Bun.password.verify(clientSecret!, storedClient.clientSecretHash!)).toBe(true);

  const list = await request("/api/admin/clients");
  expect(list.status).toBe(200);
  expect(await list.text()).not.toContain(clientSecret!);

  const iconOptions = await request("/api/admin/clients/icon-options");
  expect(iconOptions.status).toBe(200);
  expect(await iconOptions.text()).toContain("/app-icons/analytics.svg");

  const invalidIcon = await jsonRequest("/api/admin/clients", "POST", {
    name: "Invalid icon",
    launchUrl: "https://app.example.test/",
    clientType: "public",
    redirectUris: ["https://app.example.test/callback"],
    postLogoutRedirectUris: [],
    allowedScopes: ["openid"],
    enabled: true,
    iconKey: "../../secret",
  });
  expect(invalidIcon.status).toBe(400);

  const portal = await request("/api/apps/me");
  expect(portal.status).toBe(200);
  const portalPayload = (await portal.json()) as {
    data: { apps: Array<{ clientSecret?: string; iconKey: string | null }> };
  };
  expect(portalPayload.data.apps.some((app) => app.iconKey === "analytics")).toBe(true);
  expect(JSON.stringify(portalPayload)).not.toContain(clientSecret!);

  const disable = await request(
    `/api/admin/clients/${encodeURIComponent(created.client.clientId)}/disable`,
    "POST",
  );
  expect(disable.status).toBe(200);
  const afterDisable = (await (await request("/api/apps/me")).json()) as {
    data: { apps: Array<{ id: string }> };
  };
  expect(afterDisable.data.apps.some((app) => app.id === created.client.id)).toBe(false);
  const enable = await request(
    `/api/admin/clients/${encodeURIComponent(created.client.clientId)}/enable`,
    "POST",
  );
  expect(enable.status).toBe(200);
});

test("OIDC authorization, PKCE token exchange, userinfo, logout, and audit work", async () => {
  if (!userId || !clientId || !clientSecret) {
    throw new Error("Admin and confidential client tests must run first");
  }
  const client = clientId;
  const redirectUri = "http://127.0.0.1:7777/callback";
  const discovery = await app.handle(
    new Request("http://localhost:4000/.well-known/openid-configuration"),
  );
  expect(discovery.status).toBe(200);
  const discoveryPayload = (await discovery.json()) as {
    response_types_supported: string[];
    code_challenge_methods_supported: string[];
  };
  expect(discoveryPayload.response_types_supported).toEqual(["code"]);
  expect(discoveryPayload.code_challenge_methods_supported).toEqual(["S256"]);

  const verifier = randomBytes(32).toString("base64url");
  const challenge = createHash("sha256").update(verifier).digest("base64url");
  const authorizeUrl = new URL("http://localhost:4000/oidc/authorize");
  authorizeUrl.searchParams.set("response_type", "code");
  authorizeUrl.searchParams.set("client_id", client);
  authorizeUrl.searchParams.set("redirect_uri", redirectUri);
  authorizeUrl.searchParams.set("scope", "openid profile email");
  authorizeUrl.searchParams.set("state", "state-value");
  authorizeUrl.searchParams.set("nonce", "nonce-value");
  authorizeUrl.searchParams.set("code_challenge", challenge);
  authorizeUrl.searchParams.set("code_challenge_method", "S256");

  const badRedirect = new URL(authorizeUrl);
  badRedirect.searchParams.set("redirect_uri", "https://attacker.example/callback");
  const rejected = await app.handle(new Request(badRedirect));
  expect(rejected.status).toBe(400);
  expect(rejected.headers.get("location")).toBeNull();

  const unsupportedResponseType = new URL(authorizeUrl);
  unsupportedResponseType.searchParams.set("response_type", "token");
  unsupportedResponseType.searchParams.set("state", "state /+%");
  const unsupportedResponse = await app.handle(new Request(unsupportedResponseType));
  expect(unsupportedResponse.status).toBe(302);
  expect(unsupportedResponse.headers.get("cache-control")).toBe("no-store");
  const unsupportedTarget = new URL(unsupportedResponse.headers.get("location")!);
  expect(unsupportedTarget.origin + unsupportedTarget.pathname).toBe(redirectUri);
  expect(unsupportedTarget.searchParams.get("error")).toBe("unsupported_response_type");
  expect(unsupportedTarget.searchParams.get("state")).toBe("state /+%");

  const invalidScope = new URL(authorizeUrl);
  invalidScope.searchParams.set("scope", "openid admin");
  const invalidScopeResponse = await app.handle(new Request(invalidScope));
  expect(new URL(invalidScopeResponse.headers.get("location")!).searchParams.get("error"))
    .toBe("invalid_scope");

  const duplicateParameter = new URL(authorizeUrl);
  duplicateParameter.searchParams.append("state", "untrusted-state");
  const duplicateResponse = await app.handle(new Request(duplicateParameter));
  const duplicateTarget = new URL(duplicateResponse.headers.get("location")!);
  expect(duplicateTarget.searchParams.get("error")).toBe("invalid_request");
  expect(duplicateTarget.searchParams.has("state")).toBe(false);

  const unknownClient = new URL(authorizeUrl);
  unknownClient.searchParams.set("client_id", "unknown-client");
  const unknownClientResponse = await app.handle(new Request(unknownClient));
  expect(unknownClientResponse.status).toBe(400);
  expect(unknownClientResponse.headers.get("location")).toBeNull();

  const disabled = await request(
    `/api/admin/clients/${encodeURIComponent(client)}/disable`,
    "POST",
  );
  expect(disabled.status).toBe(200);
  const disabledResponse = await app.handle(new Request(authorizeUrl));
  const disabledTarget = new URL(disabledResponse.headers.get("location")!);
  expect(disabledTarget.searchParams.get("error")).toBe("unauthorized_client");
  expect(disabledTarget.searchParams.get("state")).toBe("state-value");
  const enabled = await request(
    `/api/admin/clients/${encodeURIComponent(client)}/enable`,
    "POST",
  );
  expect(enabled.status).toBe(200);

  const unauthenticated = await app.handle(new Request(authorizeUrl));
  expect(unauthenticated.status).toBe(302);
  expect(unauthenticated.headers.get("location")).toContain("/login?continue=oidc");
  const pendingCookie = unauthenticated.headers
    .getSetCookie()
    .find((cookie) => cookie.startsWith("sso_oidc_transaction="))!
    .split(";", 1)[0];
  const resumed = await app.handle(
    new Request("http://localhost:4000/oidc/authorize?resume=1", {
      headers: { Cookie: sessionCookie(pendingCookie) },
    }),
  );
  expect(resumed.status).toBe(302);
  const callback = new URL(resumed.headers.get("location")!);
  expect(callback.origin + callback.pathname).toBe(redirectUri);
  expect(callback.searchParams.get("state")).toBe("state-value");
  const code = callback.searchParams.get("code")!;

  const tokenForm = new URLSearchParams({
    grant_type: "authorization_code",
    code,
    redirect_uri: redirectUri,
    code_verifier: verifier,
  });
  const incorrectVerifierForm = new URLSearchParams(tokenForm);
  incorrectVerifierForm.set("code_verifier", randomBytes(32).toString("base64url"));
  const incorrectVerifierResponse = await app.handle(
    new Request("http://localhost:4000/oidc/token", {
      method: "POST",
      headers: {
        Authorization: `Basic ${Buffer.from(`${client}:${clientSecret}`).toString("base64")}`,
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body: incorrectVerifierForm,
    }),
  );
  expect(incorrectVerifierResponse.status).toBe(400);
  expect(((await incorrectVerifierResponse.json()) as { error: string }).error)
    .toBe("invalid_grant");

  const tokenResponse = await app.handle(
    new Request("http://localhost:4000/oidc/token", {
      method: "POST",
      headers: {
        Authorization: `Basic ${Buffer.from(`${client}:${clientSecret}`).toString("base64")}`,
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body: tokenForm,
    }),
  );
  expect(tokenResponse.status).toBe(200);
  const tokens = (await tokenResponse.json()) as {
    access_token: string;
    id_token: string;
    token_type: string;
    expires_in: number;
  };
  expect(tokens.token_type).toBe("Bearer");
  expect(tokens.expires_in).toBe(300);
  const idClaims = JSON.parse(Buffer.from(tokens.id_token.split(".")[1], "base64url").toString("utf8")) as {
    aud: string;
    nonce: string;
  };
  expect(idClaims.aud).toBe(client);
  expect(idClaims.nonce).toBe("nonce-value");

  const userInfo = await app.handle(
    new Request("http://localhost:4000/oidc/userinfo", {
      headers: { Authorization: `Bearer ${tokens.access_token}` },
    }),
  );
  expect(userInfo.status).toBe(200);
  const userInfoData = (await userInfo.json()) as { sub: string; preferred_username: string };
  expect(userInfoData.sub).toBe(userId);
  expect(userInfoData.preferred_username).toBe(account);

  const replay = await app.handle(
    new Request("http://localhost:4000/oidc/token", {
      method: "POST",
      headers: {
        Authorization: `Basic ${Buffer.from(`${client}:${clientSecret}`).toString("base64")}`,
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body: tokenForm,
    }),
  );
  expect(replay.status).toBe(400);
  expect(((await replay.json()) as { error: string }).error).toBe("invalid_grant");

  const secondAuthorization = await app.handle(
    new Request(authorizeUrl, { headers: { Cookie: sessionCookie() } }),
  );
  expect(secondAuthorization.status).toBe(302);
  const expiredCode = new URL(secondAuthorization.headers.get("location")!)
    .searchParams.get("code")!;
  await database.db
    .update(schema.authorizationCodes)
    .set({ expiresAt: new Date(Date.now() - 1000) })
    .where(
      eq(
        schema.authorizationCodes.codeHash,
        createHash("sha256").update(expiredCode).digest("hex"),
      ),
    );
  const expiredTokenResponse = await app.handle(
    new Request("http://localhost:4000/oidc/token", {
      method: "POST",
      headers: {
        Authorization: `Basic ${Buffer.from(`${client}:${clientSecret}`).toString("base64")}`,
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body: new URLSearchParams({
        grant_type: "authorization_code",
        code: expiredCode,
        redirect_uri: redirectUri,
        code_verifier: verifier,
      }),
    }),
  );
  expect(expiredTokenResponse.status).toBe(400);
  expect(((await expiredTokenResponse.json()) as { error: string }).error)
    .toBe("invalid_grant");

  const jwks = await app.handle(new Request("http://localhost:4000/oidc/jwks"));
  expect(jwks.status).toBe(200);
  expect(jwks.headers.get("cache-control")).toBe("public, max-age=300");
  const jwksPayload = (await jwks.json()) as { keys: Array<{ kid: string; n: string }> };
  expect(jwksPayload.keys.length).toBeGreaterThan(0);
  expect(jwksPayload.keys[0].n.length).toBeGreaterThan(100);
  const tokenParts = tokens.id_token.split(".");
  const publicKey = createPublicKey({
    key: jwksPayload.keys[0] as JsonWebKey,
    format: "jwk",
  });
  expect(
    verify(
      "RSA-SHA256",
      Buffer.from(`${tokenParts[0]}.${tokenParts[1]}`),
      publicKey,
      Buffer.from(tokenParts[2], "base64url"),
    ),
  ).toBe(true);

  const audit = await request("/api/admin/audit-logs?page=1&pageSize=50");
  expect(audit.status).toBe(200);
  const auditPayload = (await audit.json()) as {
    data: { events: Array<{ id: string; eventType: string; outcome: string; target: string }> };
  };
  expect(auditPayload.data.events.some((event) => event.eventType === "oidc_client_create")).toBe(true);
  expect(auditPayload.data.events.some((event) => event.target.includes(client))).toBe(true);
  expect(auditPayload.data.events.some(
    (event) => event.eventType === "oidc_authorize" && event.outcome === "failure",
  )).toBe(true);

  const auditDetail = await request(
    `/api/admin/audit-logs/${auditPayload.data.events[0].id}`,
  );
  expect(auditDetail.status).toBe(200);

  const exportResponse = await request("/api/admin/audit-logs/export.csv");
  expect(exportResponse.status).toBe(200);
  expect(exportResponse.headers.get("cache-control")).toBe("no-store");

  const rotated = await request(
    `/api/admin/clients/${encodeURIComponent(client)}/rotate-secret`,
    "POST",
  );
  expect(rotated.status).toBe(200);
  const rotatedPayload = (await rotated.json()) as { data: { clientSecret: string } };
  expect(rotatedPayload.data.clientSecret).not.toBe(clientSecret);
  const [updatedClient] = await database.db
    .select({ clientSecretHash: schema.oidcClients.clientSecretHash })
    .from(schema.oidcClients)
    .where(eq(schema.oidcClients.clientId, client));
  expect(await Bun.password.verify(rotatedPayload.data.clientSecret, updatedClient.clientSecretHash!)).toBe(true);

  const logout = await app.handle(
    new Request(
      `http://localhost:4000/oidc/logout?post_logout_redirect_uri=${encodeURIComponent("https://app.example.test/logout")}&state=logout-state`,
      { headers: { Cookie: sessionCookie() } },
    ),
  );
  expect(logout.status).toBe(302);
  expect(logout.headers.get("location")).toBe("https://app.example.test/logout?state=logout-state");
  const unregisteredLogout = await app.handle(
    new Request(
      `http://localhost:4000/oidc/logout?post_logout_redirect_uri=${encodeURIComponent("https://attacker.example/logout")}&state=logout-state`,
    ),
  );
  expect(unregisteredLogout.status).toBe(400);
  expect(unregisteredLogout.headers.get("location")).toBeNull();
});
