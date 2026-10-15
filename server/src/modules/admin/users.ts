import { and, desc, eq, ilike, ne, or, sql } from "drizzle-orm";
import { Elysia, t } from "elysia";
import { db, schema } from "@/db";
import type { User } from "@/db/schema";
import { generateTemporaryPassword, hashPassword } from "@/lib/crypto";
import { AppError, validationError } from "@/lib/errors";
import {
  getRequestMeta,
  parsePagination,
  requireAdmin,
  requireFullSession,
} from "@/lib/http";
import { recordAudit } from "@/lib/audit";
import { revokeUserAuthorizationCodes, revokeUserSessions } from "@/lib/session";
import { isValidAccount, isValidEmail, normalizeAccount } from "@/lib/validation";

function userSummary(user: User) {
  return {
    id: user.id,
    account: user.account,
    name: user.name,
    email: user.email,
    isAdmin: user.isAdmin,
    status: user.status,
    mustChangePassword: user.mustChangePassword,
    createdAt: user.createdAt.toISOString(),
    updatedAt: user.updatedAt.toISOString(),
    lastLoginAt: user.lastLoginAt?.toISOString() ?? null,
  };
}

async function assertNotLastAdmin(target: User, action: "disable" | "demote"): Promise<void> {
  if (!target.isAdmin || target.status !== "active") return;

  const result = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(schema.users)
    .where(
      and(
        eq(schema.users.isAdmin, true),
        eq(schema.users.status, "active"),
        ne(schema.users.id, target.id),
      ),
    );

  const count = result[0]?.count ?? 0;
  if (count <= 0) {
    throw new AppError(
      "CONFLICT",
      action === "disable"
        ? "不能停用最后一个有效管理员"
        : "不能取消最后一个有效管理员的管理员权限",
    );
  }
}

async function findUser(userId: string): Promise<User> {
  const rows = await db.select().from(schema.users).where(eq(schema.users.id, userId)).limit(1);
  const user = rows[0];
  if (!user) throw new AppError("NOT_FOUND", "用户不存在");
  return user;
}

export const userAdminRoutes = new Elysia({ prefix: "/api/admin/users" })
  .get("/", async (context) => {
    const { session } = await getRequestMeta(context);
    requireFullSession(requireAdmin(session));
    const { page, pageSize, offset } = parsePagination(
      context.query as Record<string, string | undefined>,
    );
    const query = String((context.query as Record<string, string | undefined>).query ?? "").trim();
    const status = String((context.query as Record<string, string | undefined>).status ?? "").trim();

    const filters = [];
    if (query) {
      const like = `%${query}%`;
      filters.push(or(ilike(schema.users.account, like), ilike(schema.users.name, like)));
    }
    if (status === "active" || status === "disabled") {
      filters.push(eq(schema.users.status, status));
    }
    const where = filters.length ? and(...filters) : undefined;

    const [rows, totalRow] = await Promise.all([
      db
        .select()
        .from(schema.users)
        .where(where)
        .orderBy(desc(schema.users.createdAt))
        .limit(pageSize)
        .offset(offset),
      db.select({ count: sql<number>`count(*)::int` }).from(schema.users).where(where),
    ]);

    return {
      data: rows.map(userSummary),
      meta: { page, pageSize, total: totalRow[0]?.count ?? 0 },
    };
  })
  .post(
    "/",
    async (context) => {
      const { session, ip, requestId } = await getRequestMeta(context);
      requireFullSession(requireAdmin(session));
      const account = normalizeAccount(String(context.body.account ?? ""));
      const name = String(context.body.name ?? "").trim();
      const emailRaw = context.body.email ? String(context.body.email).trim() : "";
      const isAdmin = Boolean(context.body.isAdmin);

      const fieldErrors: Record<string, string> = {};
      if (!account) fieldErrors.account = "请输入账号";
      else if (!isValidAccount(account)) {
        fieldErrors.account = "账号仅允许字母、数字、点、下划线和连字符，长度 3–64";
      }
      if (!name || name.length > 100) fieldErrors.name = "姓名必填，长度 1–100";
      if (emailRaw && !isValidEmail(emailRaw)) fieldErrors.email = "邮箱格式不正确";
      if (Object.keys(fieldErrors).length > 0) throw validationError(fieldErrors);

      const existing = await db
        .select({ id: schema.users.id })
        .from(schema.users)
        .where(eq(schema.users.account, account))
        .limit(1);
      if (existing[0]) {
        throw validationError({ account: "账号已存在" }, "账号已存在");
      }

      const temporaryPassword = generateTemporaryPassword();
      const passwordHash = await hashPassword(temporaryPassword);
      const now = new Date();

      const user = (
        await db
          .insert(schema.users)
          .values({
            account,
            name,
            email: emailRaw || null,
            passwordHash,
            isAdmin,
            status: "active",
            mustChangePassword: true,
            createdAt: now,
            updatedAt: now,
          })
          .returning()
      )[0];

      if (!user) throw new AppError("INTERNAL_ERROR", "Failed to create user");

      await recordAudit({
        eventType: "user.create",
        outcome: "success",
        actorUserId: session!.user.id,
        targetType: "user",
        targetId: user.id,
        sourceIp: ip,
        requestId,
        summary: `create user ${user.account}`,
        safeMetadata: { account: user.account, isAdmin: user.isAdmin },
      });

      return {
        data: {
          user: userSummary(user),
          temporaryPassword,
        },
      };
    },
    {
      body: t.Object({
        account: t.String(),
        name: t.String(),
        email: t.Optional(t.String()),
        isAdmin: t.Optional(t.Boolean()),
      }),
    },
  )
  .patch(
    "/:userId",
    async (context) => {
      const { session, ip, requestId } = await getRequestMeta(context);
      requireFullSession(requireAdmin(session));
      const user = await findUser(context.params.userId);

      const fieldErrors: Record<string, string> = {};
      const name =
        context.body.name !== undefined ? String(context.body.name).trim() : user.name;
      const emailRaw =
        context.body.email !== undefined ? String(context.body.email).trim() : (user.email ?? "");
      const isAdmin =
        context.body.isAdmin !== undefined ? Boolean(context.body.isAdmin) : user.isAdmin;

      if (!name || name.length > 100) fieldErrors.name = "姓名必填，长度 1–100";
      if (emailRaw && !isValidEmail(emailRaw)) fieldErrors.email = "邮箱格式不正确";
      if (Object.keys(fieldErrors).length > 0) throw validationError(fieldErrors);

      if (user.isAdmin && !isAdmin) {
        await assertNotLastAdmin(user, "demote");
      }

      const updated = (
        await db
          .update(schema.users)
          .set({ name, email: emailRaw || null, isAdmin, updatedAt: new Date() })
          .where(eq(schema.users.id, user.id))
          .returning()
      )[0];

      await recordAudit({
        eventType: "user.update",
        outcome: "success",
        actorUserId: session!.user.id,
        targetType: "user",
        targetId: user.id,
        sourceIp: ip,
        requestId,
        summary: `update user ${user.account}`,
        safeMetadata: { account: user.account, isAdmin },
      });

      return { data: userSummary(updated!) };
    },
    {
      body: t.Object({
        name: t.Optional(t.String()),
        email: t.Optional(t.String()),
        isAdmin: t.Optional(t.Boolean()),
      }),
    },
  )
  .post("/:userId/disable", async (context) => {
    const { session, ip, requestId } = await getRequestMeta(context);
    requireFullSession(requireAdmin(session));
    const user = await findUser(context.params.userId);
    await assertNotLastAdmin(user, "disable");

    const updated = (
      await db
        .update(schema.users)
        .set({ status: "disabled", updatedAt: new Date() })
        .where(eq(schema.users.id, user.id))
        .returning()
    )[0];

    await revokeUserSessions(user.id);
    await revokeUserAuthorizationCodes(user.id);

    await recordAudit({
      eventType: "user.disable",
      outcome: "success",
      actorUserId: session!.user.id,
      targetType: "user",
      targetId: user.id,
      sourceIp: ip,
      requestId,
      summary: `disable user ${user.account}`,
    });

    return { data: userSummary(updated!) };
  })
  .post("/:userId/enable", async (context) => {
    const { session, ip, requestId } = await getRequestMeta(context);
    requireFullSession(requireAdmin(session));
    const user = await findUser(context.params.userId);

    const updated = (
      await db
        .update(schema.users)
        .set({ status: "active", updatedAt: new Date() })
        .where(eq(schema.users.id, user.id))
        .returning()
    )[0];

    await recordAudit({
      eventType: "user.enable",
      outcome: "success",
      actorUserId: session!.user.id,
      targetType: "user",
      targetId: user.id,
      sourceIp: ip,
      requestId,
      summary: `enable user ${user.account}`,
    });

    return { data: userSummary(updated!) };
  })
  .post("/:userId/reset-password", async (context) => {
    const { session, ip, requestId } = await getRequestMeta(context);
    requireFullSession(requireAdmin(session));
    const user = await findUser(context.params.userId);

    const temporaryPassword = generateTemporaryPassword();
    const passwordHash = await hashPassword(temporaryPassword);

    await db
      .update(schema.users)
      .set({ passwordHash, mustChangePassword: true, updatedAt: new Date() })
      .where(eq(schema.users.id, user.id));

    await revokeUserSessions(user.id);
    await revokeUserAuthorizationCodes(user.id);

    await recordAudit({
      eventType: "user.password.reset",
      outcome: "success",
      actorUserId: session!.user.id,
      targetType: "user",
      targetId: user.id,
      sourceIp: ip,
      requestId,
      summary: `reset password for ${user.account}`,
    });

    return {
      data: {
        temporaryPassword,
        account: user.account,
      },
    };
  });
