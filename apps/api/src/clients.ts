import { randomBytes, randomUUID } from "node:crypto";

import { and, count, desc, eq, ilike, or } from "drizzle-orm";
import { Elysia } from "elysia";

import { clientIcons, isClientIconKey } from "@melon-sso/database/client-icons";
import { schema } from "@melon-sso/database";

import { requireAdmin } from "./admin";
import {
  apiError,
  Database,
  jsonResponse,
  sourceIp,
} from "./auth";
import { config } from "./config";

const SCOPES = ["openid", "profile", "email"] as const;
const CLIENT_FIELDS = {
  id: schema.oidcClients.id,
  clientId: schema.oidcClients.clientId,
  clientType: schema.oidcClients.clientType,
  name: schema.oidcClients.name,
  description: schema.oidcClients.description,
  iconKey: schema.oidcClients.iconKey,
  launchUrl: schema.oidcClients.launchUrl,
  redirectUris: schema.oidcClients.redirectUris,
  postLogoutRedirectUris: schema.oidcClients.postLogoutRedirectUris,
  allowedScopes: schema.oidcClients.allowedScopes,
  status: schema.oidcClients.status,
  createdAt: schema.oidcClients.createdAt,
  updatedAt: schema.oidcClients.updatedAt,
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

async function readJson(request: Request) {
  try {
    return await request.json();
  } catch {
    return null;
  }
}

function validateUri(value: unknown, loopbackOnly: boolean) {
  if (
    typeof value !== "string" ||
    value.length > 2048 ||
    value.includes("*")
  ) {
    return false;
  }
  try {
    const url = new URL(value);
    if (url.username || url.password || url.hash) return false;
    if (url.protocol === "https:") return true;
    return (
      loopbackOnly &&
      config.APP_ENV === "local" &&
      url.protocol === "http:" &&
      ["localhost", "127.0.0.1", "[::1]", "::1"].includes(url.hostname)
    );
  } catch {
    return false;
  }
}

function validateClientBody(
  body: Record<string, unknown>,
  creating: boolean,
) {
  const errors: Record<string, string> = {};
  if (
    typeof body.name !== "string" ||
    body.name.trim().length < 1 ||
    body.name.trim().length > 100
  ) {
    errors.name = "应用名称必填且不能超过 100 个字符。";
  }
  if (
    body.description !== undefined &&
    body.description !== null &&
    (typeof body.description !== "string" || body.description.length > 500)
  ) {
    errors.description = "描述不能超过 500 个字符。";
  }
  if (
    body.iconKey !== undefined &&
    body.iconKey !== null &&
    body.iconKey !== "" &&
    !isClientIconKey(body.iconKey)
  ) {
    errors.iconKey = "请选择内置图标。";
  }
  if (
    typeof body.launchUrl !== "string" ||
    !validateUri(body.launchUrl, config.APP_ENV === "local")
  ) {
    errors.launchUrl = "门户启动地址必须是有效的 HTTPS URL（本地仅允许 loopback HTTP）。";
  }
  if (
    (creating || body.clientType !== undefined) &&
    !["confidential", "public"].includes(String(body.clientType))
  ) {
    errors.clientType = "客户端类型无效。";
  }
  if (!Array.isArray(body.redirectUris) || body.redirectUris.length === 0) {
    errors.redirectUris = "至少登记一个回调地址。";
  } else {
    if (body.redirectUris.length > 50) {
      errors.redirectUris = "回调地址最多 50 个。";
    } else if (
      body.redirectUris.some((uri) => !validateUri(uri, true)) ||
      new Set(body.redirectUris).size !== body.redirectUris.length
    ) {
      errors.redirectUris = "回调地址必须是有效、唯一且精确登记的 HTTPS URL（本地仅允许 loopback HTTP）。";
    }
  }
  if (body.postLogoutRedirectUris !== undefined) {
    if (
      !Array.isArray(body.postLogoutRedirectUris) ||
      body.postLogoutRedirectUris.length > 50 ||
      body.postLogoutRedirectUris.some((uri) => !validateUri(uri, true)) ||
      new Set(body.postLogoutRedirectUris).size !== body.postLogoutRedirectUris.length
    ) {
      errors.postLogoutRedirectUris = "登出回调地址必须是有效且唯一的 HTTPS URL。";
    }
  }
  if (
    !Array.isArray(body.allowedScopes) ||
    !body.allowedScopes.includes("openid") ||
    body.allowedScopes.some(
      (scope) => typeof scope !== "string" || !SCOPES.includes(scope as (typeof SCOPES)[number]),
    ) ||
    new Set(body.allowedScopes).size !== body.allowedScopes.length
  ) {
    errors.allowedScopes = "Scope 必须包含 openid，且仅支持 openid、profile、email。";
  }
  if (
    (creating || body.enabled !== undefined) &&
    typeof body.enabled !== "boolean"
  ) {
    errors.enabled = "请选择应用启用状态。";
  }
  return errors;
}

function invalid(fields: Record<string, string>) {
  return jsonResponse(
    {
      error: {
        code: "VALIDATION_ERROR",
        message: "请检查应用配置后重试。",
        fieldErrors: fields,
      },
    },
    400,
  );
}

function uniqueViolation(error: unknown) {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    error.code === "23505"
  );
}

function clientValues(body: Record<string, unknown>) {
  return {
    name: (body.name as string).trim(),
    description:
      typeof body.description === "string" && body.description
        ? body.description.trim() || null
        : null,
    iconKey:
      typeof body.iconKey === "string" && body.iconKey
        ? body.iconKey
        : null,
    launchUrl: body.launchUrl as string,
    clientType: body.clientType as "confidential" | "public",
    redirectUris: body.redirectUris as string[],
    postLogoutRedirectUris:
      (body.postLogoutRedirectUris as string[] | undefined) ?? [],
    allowedScopes: body.allowedScopes as string[],
    status: body.enabled ? "enabled" : "disabled",
  };
}

export function clientRoutes(database: Database | null) {
  const app = new Elysia().onError(({ error, request }) => {
    console.error(
      JSON.stringify({
        event: "client_admin_request_failed",
        path: new URL(request.url).pathname,
        error: error instanceof Error ? error.name : "unknown",
      }),
    );
  });

  app.get("/api/admin/clients/icon-options", async ({ request }) => {
    if (!database) return apiError("SERVICE_UNAVAILABLE", "服务暂不可用。", 503);
    const auth = await requireAdmin(database, request);
    if ("error" in auth) return auth.error;
    return jsonResponse({ data: { icons: clientIcons } });
  });

  app.get("/api/admin/clients", async ({ request }) => {
    if (!database) return apiError("SERVICE_UNAVAILABLE", "服务暂不可用。", 503);
    const auth = await requireAdmin(database, request);
    if ("error" in auth) return auth.error;
    const params = new URL(request.url).searchParams;
    const query = params.get("query")?.trim() ?? "";
    const status = params.get("status") ?? "";
    const page = Number(params.get("page") ?? "1");
    const pageSize = Number(params.get("pageSize") ?? "20");
    if (
      query.length > 200 ||
      !["", "enabled", "disabled"].includes(status) ||
      !Number.isInteger(page) ||
      page < 1 ||
      ![20, 50, 100].includes(pageSize)
    ) {
      return apiError("VALIDATION_ERROR", "查询条件无效。", 400);
    }
    const filters = [];
    if (status) filters.push(eq(schema.oidcClients.status, status));
    if (query) {
      const pattern = `%${query.replace(/[\\%_]/g, "\\$&")}%`;
      filters.push(
        or(
          ilike(schema.oidcClients.name, pattern),
          ilike(schema.oidcClients.clientId, pattern),
        )!,
      );
    }
    const where = filters.length ? and(...filters) : undefined;
    const [clients, [totalRow]] = await Promise.all([
      database.db
        .select(CLIENT_FIELDS)
        .from(schema.oidcClients)
        .where(where)
        .orderBy(desc(schema.oidcClients.updatedAt), schema.oidcClients.name)
        .limit(pageSize)
        .offset((page - 1) * pageSize),
      database.db
        .select({ total: count() })
        .from(schema.oidcClients)
        .where(where),
    ]);
    return jsonResponse({
      data: {
        clients,
        pagination: {
          page,
          pageSize,
          total: totalRow.total,
          totalPages: Math.ceil(totalRow.total / pageSize),
        },
      },
    });
  });

  app.post("/api/admin/clients", async ({ request, server }) => {
    if (!database) return apiError("SERVICE_UNAVAILABLE", "服务暂不可用。", 503);
    const auth = await requireAdmin(database, request, true);
    if ("error" in auth) return auth.error;
    const body = await readJson(request);
    if (!isRecord(body)) return invalid({ name: "请输入应用名称。" });
    const errors = validateClientBody(body, true);
    if (Object.keys(errors).length) return invalid(errors);

    const clientId = `client_${randomBytes(24).toString("base64url")}`;
    const clientType = body.clientType as string;
    const clientSecret =
      clientType === "confidential"
        ? randomBytes(32).toString("base64url")
        : undefined;
    const clientSecretHash = clientSecret
      ? await Bun.password.hash(clientSecret, { algorithm: "argon2id" })
      : null;
    try {
      const client = await database.db.transaction(async (transaction) => {
        const [created] = await transaction
          .insert(schema.oidcClients)
          .values({
            clientId,
            clientSecretHash,
            ...clientValues(body),
          })
          .returning(CLIENT_FIELDS);
        await transaction.insert(schema.auditEvents).values({
          actorUserId: auth.session.userId,
          eventType: "oidc_client_create",
          targetType: "oidc_client",
          targetId: created.clientId,
          outcome: "success",
          sourceIp: sourceIp(server, request),
          requestId: randomUUID(),
          summary: "管理员创建 OIDC 客户端",
          safeMetadata: { clientType: created.clientType },
        });
        return created;
      });
      return jsonResponse(
        { data: { client, ...(clientSecret ? { clientSecret } : {}) } },
        201,
      );
    } catch (error) {
      if (uniqueViolation(error)) {
        return apiError("CLIENT_ID_CONFLICT", "Client ID 冲突，请重试。", 409);
      }
      throw error;
    }
  });

  app.get("/api/admin/clients/:clientId", async ({ request, params }) => {
    if (!database) return apiError("SERVICE_UNAVAILABLE", "服务暂不可用。", 503);
    const auth = await requireAdmin(database, request);
    if ("error" in auth) return auth.error;
    const [client] = await database.db
      .select({
        ...CLIENT_FIELDS,
        hasSecret: schema.oidcClients.clientSecretHash,
      })
      .from(schema.oidcClients)
      .where(eq(schema.oidcClients.clientId, params.clientId))
      .limit(1);
    if (!client) return apiError("CLIENT_NOT_FOUND", "应用不存在。", 404);
    const { hasSecret, ...configuration } = client;
    return jsonResponse({
      data: { client: { ...configuration, hasSecret: Boolean(hasSecret) } },
    });
  });

  app.patch(
    "/api/admin/clients/:clientId",
    async ({ request, params, server }) => {
      if (!database) return apiError("SERVICE_UNAVAILABLE", "服务暂不可用。", 503);
      const auth = await requireAdmin(database, request, true);
      if ("error" in auth) return auth.error;
      const body = await readJson(request);
      if (!isRecord(body)) return invalid({ name: "请输入应用名称。" });
      const errors = validateClientBody(body, false);
      if (Object.keys(errors).length) return invalid(errors);

      const result = await database.db.transaction(async (transaction) => {
        const [existing] = await transaction
          .select({
            id: schema.oidcClients.id,
            clientType: schema.oidcClients.clientType,
            clientId: schema.oidcClients.clientId,
          })
          .from(schema.oidcClients)
          .where(eq(schema.oidcClients.clientId, params.clientId))
          .for("update")
          .limit(1);
        if (!existing) return null;
        const nextValues = clientValues({
          ...body,
          clientType: body.clientType ?? existing.clientType,
          enabled:
            body.enabled ??
            (await transaction
              .select({ status: schema.oidcClients.status })
              .from(schema.oidcClients)
              .where(eq(schema.oidcClients.id, existing.id))
              .then(([row]) => row?.status === "enabled")),
        });
        let nextSecret: string | undefined;
        let nextSecretHash: string | null | undefined;
        if (existing.clientType !== nextValues.clientType) {
          if (nextValues.clientType === "public") {
            nextSecretHash = null;
          } else {
            nextSecret = randomBytes(32).toString("base64url");
            nextSecretHash = await Bun.password.hash(nextSecret, {
              algorithm: "argon2id",
            });
          }
        }
        const [updated] = await transaction
          .update(schema.oidcClients)
          .set({
            ...nextValues,
            ...(nextSecretHash !== undefined
              ? { clientSecretHash: nextSecretHash }
              : {}),
            updatedAt: new Date(),
          })
          .where(eq(schema.oidcClients.id, existing.id))
          .returning(CLIENT_FIELDS);
        await transaction.insert(schema.auditEvents).values({
          actorUserId: auth.session.userId,
          eventType: "oidc_client_update",
          targetType: "oidc_client",
          targetId: existing.clientId,
          outcome: "success",
          sourceIp: sourceIp(server, request),
          requestId: randomUUID(),
          summary: "管理员更新 OIDC 客户端",
          safeMetadata: { clientType: updated.clientType },
        });
        return { client: updated, ...(nextSecret ? { clientSecret: nextSecret } : {}) };
      });
      if (!result) return apiError("CLIENT_NOT_FOUND", "应用不存在。", 404);
      return jsonResponse({ data: result });
    },
  );

  for (const [action, status] of [
    ["disable", "disabled"],
    ["enable", "enabled"],
  ] as const) {
    app.post(
      `/api/admin/clients/:clientId/${action}`,
      async ({ request, params, server }) => {
        if (!database) return apiError("SERVICE_UNAVAILABLE", "服务暂不可用。", 503);
        const auth = await requireAdmin(database, request, true);
        if ("error" in auth) return auth.error;
        const result = await database.db.transaction(async (transaction) => {
          const [client] = await transaction
            .update(schema.oidcClients)
            .set({ status, updatedAt: new Date() })
            .where(eq(schema.oidcClients.clientId, params.clientId))
            .returning(CLIENT_FIELDS);
          if (!client) return null;
          await transaction.insert(schema.auditEvents).values({
            actorUserId: auth.session.userId,
            eventType: `oidc_client_${action}`,
            targetType: "oidc_client",
            targetId: client.clientId,
            outcome: "success",
            sourceIp: sourceIp(server, request),
            requestId: randomUUID(),
            summary: action === "disable" ? "管理员停用 OIDC 客户端" : "管理员启用 OIDC 客户端",
          });
          return client;
        });
        if (!result) return apiError("CLIENT_NOT_FOUND", "应用不存在。", 404);
        return jsonResponse({ data: { client: result } });
      },
    );
  }

  app.post(
    "/api/admin/clients/:clientId/rotate-secret",
    async ({ request, params, server }) => {
      if (!database) return apiError("SERVICE_UNAVAILABLE", "服务暂不可用。", 503);
      const auth = await requireAdmin(database, request, true);
      if ("error" in auth) return auth.error;
      const clientSecret = randomBytes(32).toString("base64url");
      const clientSecretHash = await Bun.password.hash(clientSecret, {
        algorithm: "argon2id",
      });
      const result = await database.db.transaction(async (transaction) => {
        const [client] = await transaction
          .update(schema.oidcClients)
          .set({ clientSecretHash, updatedAt: new Date() })
          .where(
            and(
              eq(schema.oidcClients.clientId, params.clientId),
              eq(schema.oidcClients.clientType, "confidential"),
            ),
          )
          .returning({ clientId: schema.oidcClients.clientId });
        if (!client) return false;
        await transaction.insert(schema.auditEvents).values({
          actorUserId: auth.session.userId,
          eventType: "oidc_client_secret_rotate",
          targetType: "oidc_client",
          targetId: client.clientId,
          outcome: "success",
          sourceIp: sourceIp(server, request),
          requestId: randomUUID(),
          summary: "管理员轮换 OIDC 客户端密钥",
        });
        return true;
      });
      if (!result) {
        return apiError(
          "CLIENT_NOT_FOUND_OR_PUBLIC",
          "应用不存在或不是 confidential 客户端。",
          404,
        );
      }
      return jsonResponse({ data: { clientSecret } });
    },
  );

  return app;
}
