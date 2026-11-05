import { afterAll, expect, test } from "bun:test";
import { randomBytes } from "node:crypto";
import { eq } from "drizzle-orm";

import { createDatabase, schema } from "@melon-sso/database";

import { authRoutes } from "./auth";

const connectionString = process.env.DATABASE_URL;
if (!connectionString) {
  throw new Error("DATABASE_URL is required to run authentication tests");
}

const database = createDatabase(connectionString);
const app = authRoutes(database);
const origin = "http://localhost:3000";
const account = `auth-test-${randomBytes(8).toString("hex")}`;
let userId: string | undefined;

function cookieFrom(response: Response, name: string) {
  const cookie = response.headers
    .getSetCookie()
    .find((value) => value.startsWith(`${name}=`));
  expect(cookie).toBeDefined();
  return cookie!.split(";", 1)[0];
}

async function csrf(cookie = "") {
  const response = await app.handle(
    new Request("http://localhost:4000/api/auth/csrf", {
      headers: cookie ? { cookie } : {},
    }),
  );
  expect(response.status).toBe(200);
  const payload = (await response.json()) as {
    data: { csrfToken: string };
  };
  return {
    token: payload.data.csrfToken,
    cookie:
      response.headers.getSetCookie().find((value) => value.includes("sso_pre_auth=")) ??
      "",
  };
}

async function loginRequest(
  accountValue: string,
  password: string,
  csrfToken: string,
  cookie: string,
  originHeader: string | null = origin,
) {
  const headers = new Headers({
    "Content-Type": "application/json",
    Cookie: cookie,
    "X-CSRF-Token": csrfToken,
  });
  if (originHeader) {
    headers.set("Origin", originHeader);
  }
  return app.handle(
    new Request("http://localhost:4000/api/auth/login", {
      method: "POST",
      headers,
      body: JSON.stringify({ account: accountValue, password }),
    }),
  );
}

afterAll(async () => {
  if (userId) {
    await database.db.delete(schema.users).where(eq(schema.users.id, userId));
  }
  await database.close();
});

test("login, temporary password completion, CSRF, and logout work end to end", async () => {
  const temporaryPassword = randomBytes(24).toString("base64url");
  const [user] = await database.db
    .insert(schema.users)
    .values({
      account,
      name: "认证流程集成测试",
      passwordHash: await Bun.password.hash(temporaryPassword, {
        algorithm: "argon2id",
      }),
      isAdmin: true,
      mustChangePassword: true,
    })
    .returning({ id: schema.users.id });
  userId = user.id;

  const preAuth = await csrf();
  const preAuthCookie = preAuth.cookie.split(";", 1)[0];
  expect(preAuthCookie).toStartWith("sso_pre_auth=");
  const reusedPreAuth = await csrf(preAuthCookie);
  expect(reusedPreAuth.token).toBe(preAuth.token);

  const wrongPasswordResponse = await loginRequest(
    account,
    "Incorrect-test-password",
    preAuth.token,
    preAuthCookie,
  );
  expect(wrongPasswordResponse.status).toBe(401);
  const wrongPasswordError = (await wrongPasswordResponse.json()) as {
    error: { code: string; message: string };
  };
  expect(wrongPasswordError.error.code).toBe("INVALID_CREDENTIALS");

  const unknownAccountCsrf = await csrf();
  const unknownAccountResponse = await loginRequest(
    `${account}-unknown`,
    "Incorrect-test-password",
    unknownAccountCsrf.token,
    unknownAccountCsrf.cookie.split(";", 1)[0],
  );
  const unknownAccountError = (await unknownAccountResponse.json()) as {
    error: { code: string; message: string };
  };
  expect(unknownAccountResponse.status).toBe(wrongPasswordResponse.status);
  expect(unknownAccountError.error).toEqual(wrongPasswordError.error);

  const rejectedOrigin = await loginRequest(
    account,
    temporaryPassword,
    preAuth.token,
    preAuthCookie,
    "http://localhost:3000/login",
  );
  expect(rejectedOrigin.status).toBe(403);

  const loginResponse = await loginRequest(
    account.toUpperCase(),
    temporaryPassword,
    preAuth.token,
    preAuthCookie,
  );
  if (loginResponse.status !== 200) {
    throw new Error(await loginResponse.text());
  }
  const loginPayload = (await loginResponse.json()) as {
    data: { user: { account: string; isAdmin: boolean }; mustChangePassword: boolean };
  };
  expect(loginPayload.data.user.account).toBe(account);
  expect(loginPayload.data.user.isAdmin).toBe(true);
  expect(loginPayload.data.mustChangePassword).toBe(true);

  const sessionCookie = cookieFrom(loginResponse, "sso_session");
  const sessionCsrf = await csrf(sessionCookie);

  const meResponse = await app.handle(
    new Request("http://localhost:4000/api/auth/me", {
      headers: { Cookie: sessionCookie },
    }),
  );
  expect(meResponse.status).toBe(200);
  expect(
    (
      (await meResponse.json()) as {
        data: { mustChangePassword: boolean };
      }
    ).data.mustChangePassword,
  ).toBe(true);

  const badOriginResponse = await app.handle(
    new Request("http://localhost:4000/api/auth/password/complete", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: "https://attacker.example",
        Cookie: sessionCookie,
        "X-CSRF-Token": sessionCsrf.token,
      },
      body: JSON.stringify({
        newPassword: "A-new-secure-test-password-2026!",
        confirmPassword: "A-new-secure-test-password-2026!",
      }),
    }),
  );
  expect(badOriginResponse.status).toBe(403);

  const newPassword = "A-new-secure-test-password-2026!";
  const completionResponse = await app.handle(
    new Request("http://localhost:4000/api/auth/password/complete", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: origin,
        Cookie: sessionCookie,
        "X-CSRF-Token": sessionCsrf.token,
      },
      body: JSON.stringify({
        newPassword,
        confirmPassword: newPassword,
      }),
    }),
  );
  expect(completionResponse.status).toBe(200);
  const renewedSessionCookie = cookieFrom(completionResponse, "sso_session");

  const completedMeResponse = await app.handle(
    new Request("http://localhost:4000/api/auth/me", {
      headers: { Cookie: renewedSessionCookie },
    }),
  );
  const completedMe = (await completedMeResponse.json()) as {
    data: { mustChangePassword: boolean };
  };
  expect(completedMeResponse.status).toBe(200);
  expect(completedMe.data.mustChangePassword).toBe(false);

  const renewedCsrf = await csrf(renewedSessionCookie);
  const logoutResponse = await app.handle(
    new Request("http://localhost:4000/api/auth/logout", {
      method: "POST",
      headers: {
        Origin: origin,
        Cookie: renewedSessionCookie,
        "X-CSRF-Token": renewedCsrf.token,
      },
    }),
  );
  expect(logoutResponse.status).toBe(200);

  const loggedOutMeResponse = await app.handle(
    new Request("http://localhost:4000/api/auth/me", {
      headers: { Cookie: renewedSessionCookie },
    }),
  );
  expect(loggedOutMeResponse.status).toBe(401);
});

test("account failure threshold blocks the next login attempt", async () => {
  const throttledAccount = `throttle-test-${randomBytes(8).toString("hex")}`;
  let token = "";
  let cookie = "";

  for (let attempt = 0; attempt < 6; attempt += 1) {
    if (attempt === 0) {
      const preAuth = await csrf();
      token = preAuth.token;
      cookie = preAuth.cookie.split(";", 1)[0];
    }
    const response = await loginRequest(
      throttledAccount,
      "wrong-password",
      token,
      cookie,
    );
    expect(response.status).toBe(attempt < 5 ? 401 : 429);
  }
});
