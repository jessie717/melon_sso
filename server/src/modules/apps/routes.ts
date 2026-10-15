import { eq } from "drizzle-orm";
import { Elysia } from "elysia";
import { db, schema } from "@/db";
import { AppError } from "@/lib/errors";
import { getRequestMeta, requireFullSession } from "@/lib/http";

export const appsRoutes = new Elysia({ prefix: "/api/apps" }).get("/me", async (context) => {
  const { session } = await getRequestMeta(context);
  requireFullSession(session);

  const rows = await db
    .select({
      id: schema.oidcClients.id,
      name: schema.oidcClients.name,
      description: schema.oidcClients.description,
      iconUrl: schema.oidcClients.iconUrl,
      launchUrl: schema.oidcClients.launchUrl,
    })
    .from(schema.oidcClients)
    .where(eq(schema.oidcClients.status, "active"))
    .orderBy(schema.oidcClients.name);

  return {
    data: rows.map((row) => ({
      id: row.id,
      name: row.name,
      description: row.description,
      iconUrl: row.iconUrl,
      launchUrl: row.launchUrl,
    })),
    meta: { total: rows.length },
  };
});
