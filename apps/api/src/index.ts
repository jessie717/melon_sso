import { Elysia } from "elysia";

import { createDatabase } from "@melon-sso/database";

import { authRoutes } from "./auth";
import { adminRoutes } from "./admin";
import { auditRoutes } from "./audit";
import { clientRoutes } from "./clients";
import { config } from "./config";
import { checkReadiness } from "./readiness";
import { cleanupImportArtifacts, userImportRoutes } from "./user-import";
import { portalRoutes } from "./portal";
import { cleanupPendingAuthorizations, oidcRoutes } from "./oidc";

const database = config.DATABASE_URL
  ? createDatabase(config.DATABASE_URL)
  : null;

const app = new Elysia()
  .use(authRoutes(database))
  .use(adminRoutes(database))
  .use(userImportRoutes(database))
  .use(clientRoutes(database))
  .use(auditRoutes(database))
  .use(portalRoutes(database))
  .use(oidcRoutes(database))
  .get("/health/live", () => ({ status: "ok" }))
  .get("/health/ready", async ({ set }) => {
    const status = await checkReadiness(database);
    if (!status.ready) {
      set.status = 503;
    }
    return status;
  })
  .get("/", () => ({
    data: {
      name: "melon-sso-api",
      status: "initialized",
    },
  }))
  .listen(config.API_PORT);

if (database) {
  setInterval(() => {
    void Promise.all([
      cleanupImportArtifacts(database),
      cleanupPendingAuthorizations(database),
    ]).catch((error: unknown) => {
      console.error(
        JSON.stringify({
          event: "temporary_artifact_cleanup_failed",
          error: error instanceof Error ? error.name : "unknown",
        }),
      );
    });
  }, config.IMPORT_RESULT_CLEANUP_INTERVAL_SECONDS * 1000);
}

console.info(
  JSON.stringify({
    event: "api_started",
    port: app.server?.port,
    environment: config.APP_ENV,
  }),
);
