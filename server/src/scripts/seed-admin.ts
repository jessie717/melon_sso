import { eq } from "drizzle-orm";
import { db, schema } from "@/db";
import { generateTemporaryPassword, hashPassword } from "@/lib/crypto";

async function main() {
  const account = (process.env.SEED_ADMIN_ACCOUNT ?? "admin").toLowerCase();
  const name = process.env.SEED_ADMIN_NAME ?? "系统管理员";
  const providedPassword = process.env.SEED_ADMIN_PASSWORD;
  const password = providedPassword ?? generateTemporaryPassword();

  const existing = await db
    .select()
    .from(schema.users)
    .where(eq(schema.users.account, account))
    .limit(1);

  if (existing[0]) {
    console.log(`Admin user '${account}' already exists, skip seeding.`);
    return;
  }

  const passwordHash = await hashPassword(password);
  const now = new Date();
  await db.insert(schema.users).values({
    account,
    name,
    email: process.env.SEED_ADMIN_EMAIL ?? null,
    passwordHash,
    isAdmin: true,
    status: "active",
    mustChangePassword: !providedPassword,
    createdAt: now,
    updatedAt: now,
  });

  console.log("Seeded admin user:");
  console.log(`  account: ${account}`);
  console.log(`  temporary password: ${password}`);
  console.log(`  mustChangePassword: ${!providedPassword}`);
}

main()
  .then(() => process.exit(0))
  .catch((error) => {
    console.error(error);
    process.exit(1);
  });
