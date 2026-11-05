import { randomBytes, randomUUID } from "node:crypto";

import {
  and,
  count,
  desc,
  eq,
  ilike,
  or,
} from "drizzle-orm";
import { Elysia } from "elysia";

import { schema } from "@melon-sso/database";

import {
  apiError,
  csrfValid,
  Database,
  findSession,
  jsonResponse,
  sourceIp,
} from "./auth";

const ACCOUNT_PATTERN = /^[a-zA-Z0-9._-]{3,64}$/;
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const USER_SUMMARY = {
  id: schema.users.id,
  account: schema.users.account,
  name: schema.users.name,
  email: schema.users.email,
  isAdmin: schema.users.isAdmin,
  status: schema.users.status,
  mustChangePassword: schema.users.mustChangePassword,
  createdAt: schema.users.createdAt,
  lastLoginAt: schema.users.lastLoginAt,
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isUniqueViolation(error: unknown) {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    error.code === "23505"
  );
}

async function readJson(request: Request) {
  try {
    return await request.json();
  } catch {
    return null;
  }
}

export async function requireAdmin(
  database: Database,
  request: Request,
  write = false,
) {
  const session = await findSession(database, request);
  if (!session) {
    return {
      error: apiError("SESSION_EXPIRED", "登录已过期，请重新登录。", 401),
    };
  }
  if (
    session.mustChangePassword ||
    session.user.mustChangePassword ||
    !session.user.isAdmin
  ) {
    return {
      error: apiError("FORBIDDEN", "当前账号无权执行此操作。", 403),
    };
  }
  if (write && !csrfValid(request, session.csrfToken)) {
    return {
      error: apiError(
        "CSRF_VALIDATION_FAILED",
        "页面安全状态已过期，请刷新后重试。",
        403,
      ),
    };
  }
  return { session };
}

function userErrors(body: Record<string, unknown>, creating: boolean) {
  const errors: Record<string, string> = {};
  if (creating) {
    if (typeof body.account !== "string" || !ACCOUNT_PATTERN.test(body.account.trim())) {
      errors.account = "账号需为 3–64 位字母、数字、点、下划线或连字符。";
    }
  } else if ("account" in body) {
    errors.account = "账号创建后不可修改。";
  }

  if (
    typeof body.name !== "string" ||
    body.name.trim().length < 1 ||
    body.name.trim().length > 100
  ) {
    errors.name = "姓名为必填项，长度不能超过 100 个字符。";
  }
  if (
    body.email !== undefined &&
    body.email !== null &&
    body.email !== "" &&
    (typeof body.email !== "string" ||
      body.email.trim().length > 254 ||
      !EMAIL_PATTERN.test(body.email.trim()))
  ) {
    errors.email = "请输入有效邮箱地址。";
  }
  if (typeof body.isAdmin !== "boolean") {
    errors.isAdmin = "请选择是否设为管理员。";
  }
  return errors;
}

function validationError(fieldErrors: Record<string, string>) {
  return jsonResponse(
    {
      error: {
        code: "VALIDATION_ERROR",
        message: "请检查输入内容后重试。",
        fieldErrors,
      },
    },
    400,
  );
}

export function adminRoutes(database: Database | null) {
  const app = new Elysia().onError(({ error, request }) => {
    console.error(
      JSON.stringify({
        event: "admin_request_failed",
        path: new URL(request.url).pathname,
        error: error instanceof Error ? error.name : "unknown",
      }),
    );
  });

  app.get("/api/admin/users", async ({ request }) => {
    if (!database) {
      return apiError("SERVICE_UNAVAILABLE", "服务暂不可用，请稍后重试。", 503);
    }
    const auth = await requireAdmin(database, request);
    if ("error" in auth) return auth.error;

    const params = new URL(request.url).searchParams;
    const query = params.get("query")?.trim() ?? "";
    const status = params.get("status") ?? "";
    const page = Number(params.get("page") ?? "1");
    const pageSize = Number(params.get("pageSize") ?? "20");
    if (
      !Number.isInteger(page) ||
      page < 1 ||
      !Number.isInteger(pageSize) ||
      ![20, 50, 100].includes(pageSize) ||
      !["", "enabled", "disabled"].includes(status) ||
      query.length > 200
    ) {
      return apiError("VALIDATION_ERROR", "查询条件无效。", 400);
    }

    const filters = [];
    if (status) filters.push(eq(schema.users.status, status));
    if (query) {
      const pattern = `%${query.replace(/[\\%_]/g, "\\$&")}%`;
      filters.push(
        or(
          ilike(schema.users.account, pattern),
          ilike(schema.users.name, pattern),
        )!,
      );
    }
    const where = filters.length ? and(...filters) : undefined;
    const [users, [totalRow]] = await Promise.all([
      database.db
        .select(USER_SUMMARY)
        .from(schema.users)
        .where(where)
        .orderBy(desc(schema.users.createdAt), schema.users.account)
        .limit(pageSize)
        .offset((page - 1) * pageSize),
      database.db
        .select({ total: count() })
        .from(schema.users)
        .where(where),
    ]);

    return jsonResponse({
      data: {
        users,
        pagination: {
          page,
          pageSize,
          total: totalRow.total,
          totalPages: Math.ceil(totalRow.total / pageSize),
        },
      },
    });
  });

  app.post("/api/admin/users", async ({ request, server }) => {
    if (!database) {
      return apiError("SERVICE_UNAVAILABLE", "服务暂不可用，请稍后重试。", 503);
    }
    const auth = await requireAdmin(database, request, true);
    if ("error" in auth) return auth.error;
    const body = await readJson(request);
    if (!isRecord(body)) {
      return validationError({ account: "请输入账号。", name: "请输入姓名。" });
    }
    const errors = userErrors(body, true);
    if (Object.keys(errors).length) return validationError(errors);

    const account = (body.account as string).trim();
    const name = (body.name as string).trim();
    const email =
      typeof body.email === "string" && body.email.trim()
        ? body.email.trim()
        : null;
    const temporaryPassword = randomBytes(24).toString("base64url");
    const passwordHash = await Bun.password.hash(temporaryPassword, {
      algorithm: "argon2id",
    });
    const now = new Date();
    try {
      const user = await database.db.transaction(async (transaction) => {
        const [createdUser] = await transaction
          .insert(schema.users)
          .values({
            account,
            name,
            email,
            isAdmin: body.isAdmin as boolean,
            passwordHash,
            mustChangePassword: true,
          })
          .returning(USER_SUMMARY);
        await transaction.insert(schema.auditEvents).values({
          actorUserId: auth.session.userId,
          eventType: "user_create",
          targetType: "user",
          targetId: createdUser.id,
          outcome: "success",
          sourceIp: sourceIp(server, request),
          requestId: randomUUID(),
          summary: "管理员创建用户",
          safeMetadata: { isAdmin: createdUser.isAdmin },
        });
        return createdUser;
      });
      return jsonResponse({ data: { user, temporaryPassword } }, 201);
    } catch (error) {
      if (isUniqueViolation(error)) {
        return apiError("ACCOUNT_ALREADY_EXISTS", "该账号已存在。", 409);
      }
      throw error;
    }
  });

  app.patch("/api/admin/users/:userId", async ({ request, params, server }) => {
    if (!database) {
      return apiError("SERVICE_UNAVAILABLE", "服务暂不可用，请稍后重试。", 503);
    }
    const auth = await requireAdmin(database, request, true);
    if ("error" in auth) return auth.error;
    const body = await readJson(request);
    if (!isRecord(body)) return validationError({ name: "请输入姓名。" });
    const errors = userErrors(body, false);
    if (Object.keys(errors).length) return validationError(errors);

    const nextIsAdmin = body.isAdmin as boolean;
    const now = new Date();
    const result = await database.db.transaction(async (transaction) => {
      if (!nextIsAdmin) {
        const admins = await transaction
          .select({ id: schema.users.id })
          .from(schema.users)
          .where(
            and(
              eq(schema.users.isAdmin, true),
              eq(schema.users.status, "enabled"),
            ),
          )
          .orderBy(schema.users.id)
          .for("update");
        const [target] = await transaction
          .select({ isAdmin: schema.users.isAdmin, status: schema.users.status })
          .from(schema.users)
          .where(eq(schema.users.id, params.userId))
          .limit(1);
        if (!target) return { kind: "not_found" as const };
        if (
          target.isAdmin &&
          target.status === "enabled" &&
          admins.length <= 1
        ) {
          return { kind: "last_admin" as const };
        }
      }
      const [user] = await transaction
        .update(schema.users)
        .set({
          name: (body.name as string).trim(),
          email:
            typeof body.email === "string" && body.email.trim()
              ? body.email.trim()
              : null,
          isAdmin: nextIsAdmin,
          updatedAt: now,
        })
        .where(eq(schema.users.id, params.userId))
        .returning(USER_SUMMARY);
      if (!user) return { kind: "not_found" as const };
      await transaction.insert(schema.auditEvents).values({
        actorUserId: auth.session.userId,
        eventType: "user_update",
        targetType: "user",
        targetId: user.id,
        outcome: "success",
        sourceIp: sourceIp(server, request),
        requestId: randomUUID(),
        summary: "管理员更新用户资料",
        safeMetadata: { isAdmin: user.isAdmin },
      });
      return { kind: "updated" as const, user };
    });
    if (result.kind === "not_found") {
      return apiError("USER_NOT_FOUND", "用户不存在。", 404);
    }
    if (result.kind === "last_admin") {
      return apiError("LAST_ADMIN_REQUIRED", "不能移除最后一个有效管理员。", 409);
    }

    return jsonResponse({ data: { user: result.user } });
  });

  for (const [action, nextStatus] of [
    ["disable", "disabled"],
    ["enable", "enabled"],
  ] as const) {
    app.post(
      `/api/admin/users/:userId/${action}`,
      async ({ request, params, server }) => {
        if (!database) {
          return apiError("SERVICE_UNAVAILABLE", "服务暂不可用，请稍后重试。", 503);
        }
        const auth = await requireAdmin(database, request, true);
        if ("error" in auth) return auth.error;

        const result = await database.db.transaction(async (transaction) => {
          const admins = await transaction
            .select({ id: schema.users.id })
            .from(schema.users)
            .where(
              and(
                eq(schema.users.isAdmin, true),
                eq(schema.users.status, "enabled"),
              ),
            )
            .orderBy(schema.users.id)
            .for("update");
          const [target] = await transaction
            .select({
              id: schema.users.id,
              status: schema.users.status,
              isAdmin: schema.users.isAdmin,
            })
            .from(schema.users)
            .where(eq(schema.users.id, params.userId))
            .limit(1);
          if (!target) return { kind: "not_found" as const };
          if (
            action === "disable" &&
            target.status === "enabled" &&
            target.isAdmin &&
            admins.length <= 1
          ) {
            return { kind: "last_admin" as const };
          }
          const [user] = await transaction
            .update(schema.users)
            .set({ status: nextStatus, updatedAt: new Date() })
            .where(eq(schema.users.id, params.userId))
            .returning(USER_SUMMARY);
          if (action === "disable") {
            await transaction
              .delete(schema.sessions)
              .where(eq(schema.sessions.userId, params.userId));
            await transaction
              .delete(schema.authorizationCodes)
              .where(eq(schema.authorizationCodes.userId, params.userId));
          }
          await transaction.insert(schema.auditEvents).values({
            actorUserId: auth.session.userId,
            eventType: `user_${action}`,
            targetType: "user",
            targetId: user.id,
            outcome: "success",
            sourceIp: sourceIp(server, request),
            requestId: randomUUID(),
            summary: action === "disable" ? "管理员停用用户" : "管理员启用用户",
          });
          return { kind: "updated" as const, user };
        });
        if (result.kind === "not_found") {
          return apiError("USER_NOT_FOUND", "用户不存在。", 404);
        }
        if (result.kind === "last_admin") {
          return apiError("LAST_ADMIN_REQUIRED", "不能停用最后一个有效管理员。", 409);
        }
        return jsonResponse({ data: { user: result.user } });
      },
    );
  }

  app.post(
    "/api/admin/users/:userId/reset-password",
    async ({ request, params, server }) => {
      if (!database) {
        return apiError("SERVICE_UNAVAILABLE", "服务暂不可用，请稍后重试。", 503);
      }
      const auth = await requireAdmin(database, request, true);
      if ("error" in auth) return auth.error;

      const temporaryPassword = randomBytes(24).toString("base64url");
      const passwordHash = await Bun.password.hash(temporaryPassword, {
        algorithm: "argon2id",
      });
      const result = await database.db.transaction(async (transaction) => {
        const [user] = await transaction
          .update(schema.users)
          .set({
            passwordHash,
            mustChangePassword: true,
            updatedAt: new Date(),
          })
          .where(eq(schema.users.id, params.userId))
          .returning({ id: schema.users.id });
        if (!user) return false;
        await transaction
          .delete(schema.sessions)
          .where(eq(schema.sessions.userId, user.id));
        await transaction
          .delete(schema.authorizationCodes)
          .where(eq(schema.authorizationCodes.userId, user.id));
        await transaction.insert(schema.auditEvents).values({
          actorUserId: auth.session.userId,
          eventType: "user_password_reset",
          targetType: "user",
          targetId: user.id,
          outcome: "success",
          sourceIp: sourceIp(server, request),
          requestId: randomUUID(),
          summary: "管理员重置用户密码",
        });
        return true;
      });
      if (!result) return apiError("USER_NOT_FOUND", "用户不存在。", 404);
      return jsonResponse({ data: { temporaryPassword } });
    },
  );

  return app;
}
