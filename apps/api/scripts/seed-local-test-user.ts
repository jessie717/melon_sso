import { randomBytes } from "node:crypto";

import { eq } from "drizzle-orm";

import { createDatabase, schema } from "@melon-sso/database";

if (process.env.APP_ENV !== "local") {
  throw new Error("The test account can only be created in APP_ENV=local.");
}

if (!process.env.DATABASE_URL) {
  throw new Error("DATABASE_URL must be configured before seeding the test account.");
}

const account = "test.admin";
const database = createDatabase(process.env.DATABASE_URL);

try {
  const [existingUser] = await database.db
    .select({ id: schema.users.id })
    .from(schema.users)
    .where(eq(schema.users.account, account))
    .limit(1);

  if (existingUser) {
    throw new Error(
      `The local test account "${account}" already exists. Its password is not recoverable; reset it through the account management flow.`,
    );
  }

  const temporaryPassword = randomBytes(24).toString("base64url");
  const passwordHash = await Bun.password.hash(temporaryPassword, {
    algorithm: "argon2id",
  });

  const [createdUser] = await database.db
    .insert(schema.users)
    .values({
      account,
      name: "本地测试管理员",
      passwordHash,
      isAdmin: true,
      status: "enabled",
      mustChangePassword: true,
    })
    .onConflictDoNothing()
    .returning({ id: schema.users.id });

  if (!createdUser) {
    throw new Error(
      `The local test account "${account}" already exists. Its password is not recoverable; reset it through the account management flow.`,
    );
  }

  console.info(
    JSON.stringify({
      event: "local_test_account_created",
      account,
      temporaryPassword,
      mustChangePassword: true,
    }),
  );
} finally {
  await database.close();
}
