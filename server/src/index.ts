import { Elysia } from "elysia";
import { cors } from "@elysiajs/cors";
import { sql } from "drizzle-orm";
import { config } from "@/config";
import { db } from "@/db";
import { applyError } from "@/lib/http";
import { authRoutes } from "@/modules/auth/routes";
import { appsRoutes } from "@/modules/apps/routes";
import { userAdminRoutes } from "@/modules/admin/users";
import { clientAdminRoutes } from "@/modules/admin/clients";
import { auditRoutes } from "@/modules/admin/audit";
import { oidcRoutes } from "@/modules/oidc/routes";

const app = new Elysia()
  .use(
    cors({
      origin: true,
      credentials: true,
    }),
  )
  .onError((context) => applyError(context, context.error))
  .get("/health/live", () => ({
    data: {
      status: "ok" as const,
      service: "melon-sso-server",
      time: new Date().toISOString(),
    },
  }))
  .get("/health/ready", async ({ set }) => {
    try {
      await db.execute(sql`select 1`);
      set.status = 200;
      return {
        data: {
          status: "ready" as const,
          checks: {
            database: "ok" as const,
            config: "ok" as const,
          },
          time: new Date().toISOString(),
        },
      };
    } catch {
      set.status = 503;
      return {
        error: {
          code: "NOT_READY",
          message: "Service is not ready",
        },
      };
    }
  })
  .get("/", () => ({
    data: {
      name: "melon-sso-server",
      issuer: config.issuer,
    },
  }))
  .use(authRoutes)
  .use(appsRoutes)
  .use(userAdminRoutes)
  .use(clientAdminRoutes)
  .use(auditRoutes)
  .use(oidcRoutes)
  .listen({ port: config.port, hostname: config.host });

export type App = typeof app;

console.log(
  `[melon-sso-server] listening on http://${config.host}:${config.port} (issuer=${config.issuer})`,
);

export { app };
