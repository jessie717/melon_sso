import { and, desc, eq, ilike, or, sql } from "drizzle-orm";
import { Elysia, t } from "elysia";
import { db, schema } from "@/db";
import { generateClientId, generateClientSecret, hashPassword } from "@/lib/crypto";
import { AppError, validationError } from "@/lib/errors";
import {
  getRequestMeta,
  parsePagination,
  requireAdmin,
  requireFullSession,
} from "@/lib/http";
import { recordAudit } from "@/lib/audit";

const ALLOWED_SCOPES = ["openid", "profile", "email"] as const;

function isValidHttpsUrl(value: string): boolean {
  try {
    return new URL(value).protocol === "https:";
  } catch {
    return false;
  }
}

function isLoopbackHttpUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return (
      url.protocol === "http:" &&
      ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)
    );
  } catch {
    return false;
  }
}

function validateRedirectUri(uri: string, fieldName: string, fieldErrors: Record<string, string>) {
  if (!uri) {
    fieldErrors[fieldName] = "回调地址不能为空";
    return;
  }
  if (uri.includes("*")) {
    fieldErrors[fieldName] = "回调地址禁止使用通配符";
    return;
  }
  if (!isValidHttpsUrl(uri) && !isLoopbackHttpUrl(uri)) {
    fieldErrors[fieldName] = "回调地址必须为 HTTPS（开发环境允许 loopback HTTP）";
  }
}

type ClientRow = {
  id: string;
  clientId: string;
  clientType: string;
  name: string;
  description: string | null;
  iconUrl: string | null;
  launchUrl: string;
  redirectUris: string[];
  postLogoutRedirectUris: string[];
  allowedScopes: string[];
  status: string;
  clientSecretHash: string | null;
  createdAt: Date;
  updatedAt: Date;
};

function clientSummary(row: ClientRow) {
  return {
    id: row.id,
    clientId: row.clientId,
    clientType: row.clientType,
    name: row.name,
    description: row.description,
    iconUrl: row.iconUrl,
    launchUrl: row.launchUrl,
    redirectUris: row.redirectUris,
    postLogoutRedirectUris: row.postLogoutRedirectUris,
    allowedScopes: row.allowedScopes,
    status: row.status,
    hasClientSecret: Boolean(row.clientSecretHash),
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

async function findClient(clientId: string): Promise<ClientRow> {
  const rows = await db
    .select()
    .from(schema.oidcClients)
    .where(eq(schema.oidcClients.clientId, clientId))
    .limit(1);
  const row = rows[0];
  if (!row) throw new AppError("NOT_FOUND", "应用不存在");
  return row;
}

export const clientAdminRoutes = new Elysia({ prefix: "/api/admin/clients" })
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
      filters.push(
        or(ilike(schema.oidcClients.name, like), ilike(schema.oidcClients.clientId, like)),
      );
    }
    if (status === "active" || status === "disabled") {
      filters.push(eq(schema.oidcClients.status, status));
    }
    const where = filters.length ? and(...filters) : undefined;

    const [rows, totalRow] = await Promise.all([
      db
        .select()
        .from(schema.oidcClients)
        .where(where)
        .orderBy(desc(schema.oidcClients.updatedAt))
        .limit(pageSize)
        .offset(offset),
      db.select({ count: sql<number>`count(*)::int` }).from(schema.oidcClients).where(where),
    ]);

    return {
      data: rows.map(clientSummary),
      meta: { page, pageSize, total: totalRow[0]?.count ?? 0 },
    };
  })
  .post(
    "/",
    async (context) => {
      const { session, ip, requestId } = await getRequestMeta(context);
      requireFullSession(requireAdmin(session));
      const body = context.body;

      const fieldErrors: Record<string, string> = {};
      const name = String(body.name ?? "").trim();
      const description = body.description ? String(body.description).trim() : "";
      const iconUrl = body.iconUrl ? String(body.iconUrl).trim() : "";
      const launchUrl = String(body.launchUrl ?? "").trim();
      const clientType = String(body.clientType ?? "confidential");
      const redirectUris = [
        ...new Set((body.redirectUris ?? []).map((v) => String(v).trim()).filter(Boolean)),
      ];
      const postLogoutRedirectUris = [
        ...new Set(
          (body.postLogoutRedirectUris ?? []).map((v) => String(v).trim()).filter(Boolean),
        ),
      ];
      const allowedScopes = [...new Set((body.allowedScopes ?? ["openid"]).map(String))];
      const enabled = body.enabled !== false;

      if (!name || name.length > 100) fieldErrors.name = "应用名称必填，1–100 字符";
      if (description.length > 500) fieldErrors.description = "描述最多 500 字符";
      if (iconUrl && !isValidHttpsUrl(iconUrl) && !iconUrl.startsWith("/")) {
        fieldErrors.iconUrl = "图标 URL 仅允许 HTTPS 或站内静态路径";
      }
      if (!launchUrl || !isValidHttpsUrl(launchUrl)) {
        fieldErrors.launchUrl = "门户启动地址必须为 HTTPS URL";
      }
      if (clientType !== "confidential" && clientType !== "public") {
        fieldErrors.clientType = "客户端类型必须为 confidential 或 public";
      }
      if (redirectUris.length === 0) fieldErrors.redirectUris = "至少需要一个 Redirect URI";
      redirectUris.forEach((uri, index) =>
        validateRedirectUri(uri, `redirectUris.${index}`, fieldErrors),
      );
      postLogoutRedirectUris.forEach((uri, index) =>
        validateRedirectUri(uri, `postLogoutRedirectUris.${index}`, fieldErrors),
      );
      if (!allowedScopes.includes("openid")) {
        fieldErrors.allowedScopes = "Allowed Scopes 必须包含 openid";
      }
      for (const scope of allowedScopes) {
        if (!(ALLOWED_SCOPES as readonly string[]).includes(scope)) {
          fieldErrors.allowedScopes = `不支持的 scope: ${scope}`;
        }
      }
      if (Object.keys(fieldErrors).length > 0) throw validationError(fieldErrors);

      const clientId = generateClientId();
      const rawSecret = clientType === "confidential" ? generateClientSecret() : null;
      const clientSecretHash = rawSecret ? await hashPassword(rawSecret) : null;
      const now = new Date();

      const row = (
        await db
          .insert(schema.oidcClients)
          .values({
            clientId,
            clientSecretHash,
            clientType,
            name,
            description: description || null,
            iconUrl: iconUrl || null,
            launchUrl,
            redirectUris,
            postLogoutRedirectUris,
            allowedScopes,
            status: enabled ? "active" : "disabled",
            createdAt: now,
            updatedAt: now,
          })
          .returning()
      )[0]!;

      await recordAudit({
        eventType: "oidc.client.create",
        outcome: "success",
        actorUserId: session!.user.id,
        targetType: "client",
        targetId: row.clientId,
        sourceIp: ip,
        requestId,
        summary: `create client ${name}`,
      });

      return {
        data: {
          client: clientSummary(row),
          clientSecret: rawSecret,
        },
      };
    },
    {
      body: t.Object({
        name: t.String(),
        description: t.Optional(t.String()),
        iconUrl: t.Optional(t.String()),
        launchUrl: t.String(),
        clientType: t.String(),
        redirectUris: t.Array(t.String()),
        postLogoutRedirectUris: t.Optional(t.Array(t.String())),
        allowedScopes: t.Optional(t.Array(t.String())),
        enabled: t.Optional(t.Boolean()),
      }),
    },
  )
  .get("/:clientId", async (context) => {
    const { session } = await getRequestMeta(context);
    requireFullSession(requireAdmin(session));
    const row = await findClient(context.params.clientId);
    return { data: clientSummary(row) };
  })
  .patch(
    "/:clientId",
    async (context) => {
      const { session, ip, requestId } = await getRequestMeta(context);
      requireFullSession(requireAdmin(session));
      const row = await findClient(context.params.clientId);

      const fieldErrors: Record<string, string> = {};
      const name = context.body.name !== undefined ? String(context.body.name).trim() : row.name;
      const description =
        context.body.description !== undefined
          ? String(context.body.description).trim()
          : (row.description ?? "");
      const iconUrl =
        context.body.iconUrl !== undefined
          ? String(context.body.iconUrl).trim()
          : (row.iconUrl ?? "");
      const launchUrl =
        context.body.launchUrl !== undefined
          ? String(context.body.launchUrl).trim()
          : row.launchUrl;
      const redirectUris =
        context.body.redirectUris !== undefined
          ? [...new Set(context.body.redirectUris.map((v) => String(v).trim()).filter(Boolean))]
          : row.redirectUris;
      const postLogoutRedirectUris =
        context.body.postLogoutRedirectUris !== undefined
          ? [
              ...new Set(
                context.body.postLogoutRedirectUris.map((v) => String(v).trim()).filter(Boolean),
              ),
            ]
          : row.postLogoutRedirectUris;
      const allowedScopes =
        context.body.allowedScopes !== undefined
          ? [...new Set(context.body.allowedScopes.map(String))]
          : row.allowedScopes;
      const enabled =
        context.body.enabled !== undefined ? Boolean(context.body.enabled) : row.status === "active";

      if (!name || name.length > 100) fieldErrors.name = "应用名称必填，1–100 字符";
      if (description.length > 500) fieldErrors.description = "描述最多 500 字符";
      if (iconUrl && !isValidHttpsUrl(iconUrl) && !iconUrl.startsWith("/")) {
        fieldErrors.iconUrl = "图标 URL 仅允许 HTTPS 或站内静态路径";
      }
      if (!launchUrl || !isValidHttpsUrl(launchUrl)) {
        fieldErrors.launchUrl = "门户启动地址必须为 HTTPS URL";
      }
      if (redirectUris.length === 0) fieldErrors.redirectUris = "至少需要一个 Redirect URI";
      redirectUris.forEach((uri, index) =>
        validateRedirectUri(uri, `redirectUris.${index}`, fieldErrors),
      );
      if (!allowedScopes.includes("openid")) {
        fieldErrors.allowedScopes = "Allowed Scopes 必须包含 openid";
      }
      if (Object.keys(fieldErrors).length > 0) throw validationError(fieldErrors);

      const updated = (
        await db
          .update(schema.oidcClients)
          .set({
            name,
            description: description || null,
            iconUrl: iconUrl || null,
            launchUrl,
            redirectUris,
            postLogoutRedirectUris,
            allowedScopes,
            status: enabled ? "active" : "disabled",
            updatedAt: new Date(),
          })
          .where(eq(schema.oidcClients.clientId, row.clientId))
          .returning()
      )[0]!;

      await recordAudit({
        eventType: "oidc.client.update",
        outcome: "success",
        actorUserId: session!.user.id,
        targetType: "client",
        targetId: row.clientId,
        sourceIp: ip,
        requestId,
        summary: `update client ${name}`,
      });

      return { data: clientSummary(updated) };
    },
    {
      body: t.Object({
        name: t.Optional(t.String()),
        description: t.Optional(t.String()),
        iconUrl: t.Optional(t.String()),
        launchUrl: t.Optional(t.String()),
        redirectUris: t.Optional(t.Array(t.String())),
        postLogoutRedirectUris: t.Optional(t.Array(t.String())),
        allowedScopes: t.Optional(t.Array(t.String())),
        enabled: t.Optional(t.Boolean()),
      }),
    },
  )
  .post("/:clientId/disable", async (context) => {
    const { session, ip, requestId } = await getRequestMeta(context);
    requireFullSession(requireAdmin(session));
    const row = await findClient(context.params.clientId);

    const updated = (
      await db
        .update(schema.oidcClients)
        .set({ status: "disabled", updatedAt: new Date() })
        .where(eq(schema.oidcClients.clientId, row.clientId))
        .returning()
    )[0]!;

    await recordAudit({
      eventType: "oidc.client.disable",
      outcome: "success",
      actorUserId: session!.user.id,
      targetType: "client",
      targetId: row.clientId,
      sourceIp: ip,
      requestId,
      summary: `disable client ${row.name}`,
    });

    return { data: clientSummary(updated) };
  })
  .post("/:clientId/enable", async (context) => {
    const { session, ip, requestId } = await getRequestMeta(context);
    requireFullSession(requireAdmin(session));
    const row = await findClient(context.params.clientId);

    const updated = (
      await db
        .update(schema.oidcClients)
        .set({ status: "active", updatedAt: new Date() })
        .where(eq(schema.oidcClients.clientId, row.clientId))
        .returning()
    )[0]!;

    await recordAudit({
      eventType: "oidc.client.enable",
      outcome: "success",
      actorUserId: session!.user.id,
      targetType: "client",
      targetId: row.clientId,
      sourceIp: ip,
      requestId,
      summary: `enable client ${row.name}`,
    });

    return { data: clientSummary(updated) };
  })
  .post("/:clientId/rotate-secret", async (context) => {
    const { session, ip, requestId } = await getRequestMeta(context);
    requireFullSession(requireAdmin(session));
    const row = await findClient(context.params.clientId);
    if (row.clientType !== "confidential") {
      throw new AppError("VALIDATION_ERROR", "public 客户端不支持轮换密钥");
    }

    const rawSecret = generateClientSecret();
    const clientSecretHash = await hashPassword(rawSecret);

    await db
      .update(schema.oidcClients)
      .set({ clientSecretHash, updatedAt: new Date() })
      .where(eq(schema.oidcClients.clientId, row.clientId));

    await recordAudit({
      eventType: "oidc.client.rotate_secret",
      outcome: "success",
      actorUserId: session!.user.id,
      targetType: "client",
      targetId: row.clientId,
      sourceIp: ip,
      requestId,
      summary: `rotate secret for ${row.name}`,
    });

    return {
      data: {
        clientId: row.clientId,
        clientSecret: rawSecret,
      },
    };
  });
