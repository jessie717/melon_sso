import { afterAll, expect, test } from "bun:test";
import { createHash, randomBytes } from "node:crypto";
import { eq } from "drizzle-orm";

import { createDatabase, schema } from "@melon-sso/database";

import { adminRoutes } from "./admin";

const connectionString = process.env.DATABASE_URL;
if (!connectionString) {
  throw new Error("DATABASE_URL is required to run admin tests");
}

const database = createDatabase(connectionString);
const app = adminRoutes(database);
const origin = "http://localhost:3000";
const suffix = randomBytes(8).toString("hex");
const adminAccount = `admin-test-${suffix}`;
const userAccount = `created-test-${suffix}`;
const csrfToken = randomBytes(32).toString("base64url");
const sessionToken = randomBytes(32).toString("base64url");
let adminId: string | undefined;
let createdUserId: string | undefined;

async function adminRequest(
  path: string,
  method = "GET",
  body?: unknown,
) {
  const headers = new Headers({
    Cookie: `sso_session=${sessionToken}`,
  });
  if (method !== "GET") {
    headers.set("Origin", origin);
    headers.set("X-CSRF-Token", csrfToken);
  }
  if (body !== undefined) headers.set("Content-Type", "application/json");
  return app.handle(
    new Request(`http://localhost:4000${path}`, {
      method,
      headers,
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    }),
  );
}

afterAll(async () => {
  if (adminId) {
    await database.db.delete(schema.users).where(eq(schema.users.id, adminId));
  }
  if (createdUserId) {
    await database.db
      .delete(schema.users)
      .where(eq(schema.users.id, createdUserId));
  }
  await database.close();
});

test("admin user create, search, update, disable, and password reset work", async () => {
  const now = new Date();
  const [admin] = await database.db
    .insert(schema.users)
    .values({
      account: adminAccount,
      name: "用户管理测试管理员",
      isAdmin: true,
      passwordHash: await Bun.password.hash(randomBytes(24).toString("base64url"), {
        algorithm: "argon2id",
      }),
    })
    .returning({ id: schema.users.id });
  adminId = admin.id;
  await database.db.insert(schema.sessions).values({
    userId: admin.id,
    sessionTokenHash: createHash("sha256").update(sessionToken).digest("hex"),
    csrfToken,
    absoluteExpiresAt: new Date(now.getTime() + 60_000),
    idleExpiresAt: new Date(now.getTime() + 60_000),
    lastSeenAt: now,
  });

  const forbidden = await app.handle(
    new Request("http://localhost:4000/api/admin/users"),
  );
  expect(forbidden.status).toBe(401);

  const createResponse = await adminRequest("/api/admin/users", "POST", {
    account: userAccount,
    name: "新建员工",
    email: "new-user@example.com",
    isAdmin: false,
  });
  expect(createResponse.status).toBe(201);
  const created = (await createResponse.json()) as {
    data: {
      user: {
        id: string;
        account: string;
        mustChangePassword: boolean;
      };
      temporaryPassword: string;
    };
  };
  createdUserId = created.data.user.id;
  expect(created.data.user.account).toBe(userAccount);
  expect(created.data.user.mustChangePassword).toBe(true);
  expect(
    await Bun.password.verify(
      created.data.temporaryPassword,
      (
        await database.db
          .select({ hash: schema.users.passwordHash })
          .from(schema.users)
          .where(eq(schema.users.id, createdUserId))
      )[0].hash,
    ),
  ).toBe(true);

  const listResponse = await adminRequest(
    `/api/admin/users?query=${encodeURIComponent(userAccount)}&page=1&pageSize=20`,
  );
  expect(listResponse.status).toBe(200);
  const listing = (await listResponse.json()) as {
    data: { users: Array<{ id: string; account: string }> };
  };
  expect(listing.data.users).toHaveLength(1);
  expect(listing.data.users[0].id).toBe(createdUserId);

  const updateResponse = await adminRequest(
    `/api/admin/users/${createdUserId}`,
    "PATCH",
    { name: "更新后的姓名", email: "", isAdmin: false },
  );
  expect(updateResponse.status).toBe(200);

  const userSessionToken = randomBytes(32).toString("base64url");
  await database.db.insert(schema.sessions).values({
    userId: createdUserId,
    sessionTokenHash: createHash("sha256").update(userSessionToken).digest("hex"),
    csrfToken: randomBytes(32).toString("base64url"),
    absoluteExpiresAt: new Date(Date.now() + 60_000),
    idleExpiresAt: new Date(Date.now() + 60_000),
  });
  const resetResponse = await adminRequest(
    `/api/admin/users/${createdUserId}/reset-password`,
    "POST",
  );
  expect(resetResponse.status).toBe(200);
  const reset = (await resetResponse.json()) as {
    data: { temporaryPassword: string };
  };
  const [resetUser] = await database.db
    .select({
      passwordHash: schema.users.passwordHash,
      mustChangePassword: schema.users.mustChangePassword,
    })
    .from(schema.users)
    .where(eq(schema.users.id, createdUserId));
  expect(resetUser.mustChangePassword).toBe(true);
  expect(await Bun.password.verify(reset.data.temporaryPassword, resetUser.passwordHash)).toBe(true);
  expect(
    await database.db
      .select({ id: schema.sessions.id })
      .from(schema.sessions)
      .where(eq(schema.sessions.userId, createdUserId)),
  ).toHaveLength(0);

  const disableResponse = await adminRequest(
    `/api/admin/users/${createdUserId}/disable`,
    "POST",
  );
  expect(disableResponse.status).toBe(200);
  const [disabled] = await database.db
    .select({ status: schema.users.status })
    .from(schema.users)
    .where(eq(schema.users.id, createdUserId));
  expect(disabled.status).toBe("disabled");

  const invalidCsrf = await app.handle(
    new Request(`http://localhost:4000/api/admin/users/${createdUserId}/enable`, {
      method: "POST",
      headers: {
        Cookie: `sso_session=${sessionToken}`,
        Origin: origin,
        "X-CSRF-Token": "invalid",
      },
    }),
  );
  expect(invalidCsrf.status).toBe(403);
});
