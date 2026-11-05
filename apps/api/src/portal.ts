import { eq } from "drizzle-orm";
import { Elysia } from "elysia";

import { isClientIconKey } from "@melon-sso/database/client-icons";
import { schema } from "@melon-sso/database";

import {
  apiError,
  Database,
  findSession,
  jsonResponse,
} from "./auth";

export function portalRoutes(database: Database | null) {
  return new Elysia().get("/api/apps/me", async ({ request }) => {
    if (!database) {
      return apiError("SERVICE_UNAVAILABLE", "服务暂不可用，请稍后重试。", 503);
    }
    const session = await findSession(database, request);
    if (!session) {
      return apiError("SESSION_EXPIRED", "登录已过期，请重新登录。", 401);
    }
    if (session.mustChangePassword || session.user.mustChangePassword) {
      return apiError("PASSWORD_CHANGE_REQUIRED", "请先设置新密码。", 403);
    }
    const apps = await database.db
      .select({
        id: schema.oidcClients.id,
        name: schema.oidcClients.name,
        description: schema.oidcClients.description,
        iconKey: schema.oidcClients.iconKey,
        launchUrl: schema.oidcClients.launchUrl,
      })
      .from(schema.oidcClients)
      .where(eq(schema.oidcClients.status, "enabled"))
      .orderBy(schema.oidcClients.name);
    return jsonResponse({
      data: {
        apps: apps.map((item) => ({
          ...item,
          iconKey: isClientIconKey(item.iconKey) ? item.iconKey : null,
        })),
      },
    });
  });
}
