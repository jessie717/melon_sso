import { and, count, desc, eq, gte, ilike, lte, or, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { Elysia } from "elysia";

import { schema } from "@melon-sso/database";

import { requireAdmin } from "./admin";
import { apiError, Database, jsonResponse } from "./auth";
import { csvDocument } from "./csv";

const targetUser = alias(schema.users, "audit_target_user");
const MAX_RANGE_MS = 90 * 24 * 60 * 60 * 1000;
const MAX_EXPORT_ROWS = 10_000;

const EVENT_FIELDS = {
  id: schema.auditEvents.id,
  occurredAt: schema.auditEvents.occurredAt,
  eventType: schema.auditEvents.eventType,
  targetType: schema.auditEvents.targetType,
  targetId: schema.auditEvents.targetId,
  outcome: schema.auditEvents.outcome,
  sourceIp: schema.auditEvents.sourceIp,
  requestId: schema.auditEvents.requestId,
  summary: schema.auditEvents.summary,
  safeMetadata: schema.auditEvents.safeMetadata,
  actorAccount: schema.users.account,
  actorName: schema.users.name,
  targetAccount: targetUser.account,
  targetName: targetUser.name,
  targetClientId: schema.oidcClients.clientId,
};

function sanitizedMetadata(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.slice(0, 100).map(sanitizedMetadata);
  }
  if (typeof value !== "object" || value === null) {
    if (typeof value === "string") return value.slice(0, 500);
    if (
      typeof value === "number" ||
      typeof value === "boolean" ||
      value === null
    ) {
      return value;
    }
    return undefined;
  }
  return Object.fromEntries(
    Object.entries(value)
      .filter(([key]) => !/(password|secret|token|cookie|authorization|code)/i.test(key))
      .slice(0, 100)
      .map(([key, item]) => [key, sanitizedMetadata(item)])
      .filter((entry) => entry[1] !== undefined),
  );
}

function targetLabel(row: {
  targetType: string;
  targetId: string | null;
  targetAccount: string | null;
  targetName: string | null;
  targetClientId: string | null;
}) {
  if (row.targetAccount) return `${row.targetAccount} (${row.targetName ?? ""})`;
  if (row.targetClientId) return row.targetClientId;
  return row.targetId ?? row.targetType;
}

function queryFilters(params: URLSearchParams) {
  const toText = params.get("to");
  const fromText = params.get("from");
  const end = toText ? new Date(toText) : new Date();
  const start = fromText
    ? new Date(fromText)
    : new Date(end.getTime() - 7 * 24 * 60 * 60 * 1000);
  const eventType = params.get("eventType")?.trim() ?? "";
  const actor = params.get("actor")?.trim() ?? "";
  const target = params.get("target")?.trim() ?? "";
  const outcome = params.get("outcome") ?? "";
  const page = Number(params.get("page") ?? "1");
  const pageSize = Number(params.get("pageSize") ?? "50");

  if (
    Number.isNaN(start.getTime()) ||
    Number.isNaN(end.getTime()) ||
    start > end ||
    end.getTime() - start.getTime() > MAX_RANGE_MS ||
    end.getTime() > Date.now() + 60_000 ||
    eventType.length > 100 ||
    actor.length > 200 ||
    target.length > 200 ||
    !["", "success", "failure"].includes(outcome) ||
    !Number.isInteger(page) ||
    page < 1 ||
    ![50, 100].includes(pageSize)
  ) {
    return null;
  }

  const filters = [
    gte(schema.auditEvents.occurredAt, start),
    lte(schema.auditEvents.occurredAt, end),
  ];
  if (eventType) filters.push(eq(schema.auditEvents.eventType, eventType));
  if (outcome) filters.push(eq(schema.auditEvents.outcome, outcome));
  if (actor) filters.push(ilike(schema.users.account, `%${actor}%`));
  if (target) {
    const pattern = `%${target.replace(/[\\%_]/g, "\\$&")}%`;
    filters.push(
      or(
        ilike(schema.auditEvents.targetId, pattern),
        ilike(targetUser.account, pattern),
        ilike(schema.oidcClients.clientId, pattern),
      )!,
    );
  }
  return { start, end, page, pageSize, filters };
}

type AuditFilters = Exclude<ReturnType<typeof queryFilters>, null>;

type AuditEventRow = {
  id: string;
  occurredAt: Date;
  eventType: string;
  targetType: string;
  targetId: string | null;
  outcome: string;
  sourceIp: string | null;
  requestId: string;
  summary: string;
  safeMetadata: Record<string, unknown> | null;
  actorAccount: string | null;
  actorName: string | null;
  targetAccount: string | null;
  targetName: string | null;
  targetClientId: string | null;
};

function filteredQuery(database: Database, filters: AuditFilters) {
  const where = and(...filters.filters);
  return database.db
    .select(EVENT_FIELDS)
    .from(schema.auditEvents)
    .leftJoin(schema.users, eq(schema.auditEvents.actorUserId, schema.users.id))
    .leftJoin(
      targetUser,
      sql`${schema.auditEvents.targetId} = ${targetUser.id}::text`,
    )
    .leftJoin(
      schema.oidcClients,
      and(
        eq(schema.auditEvents.targetType, "oidc_client"),
        eq(schema.auditEvents.targetId, schema.oidcClients.clientId),
      ),
    )
    .where(where);
}

function safeRow(row: AuditEventRow) {
  return {
    ...row,
    summary: row.summary.slice(0, 500),
    safeMetadata: sanitizedMetadata(row.safeMetadata),
    target: targetLabel(row),
  };
}

function csvResponse(content: string) {
  return new Response(content, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": 'attachment; filename="audit-logs.csv"',
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}

export function auditRoutes(database: Database | null) {
  const app = new Elysia();

  app.get("/api/admin/audit-logs", async ({ request }) => {
    if (!database) return apiError("SERVICE_UNAVAILABLE", "服务暂不可用。", 503);
    const auth = await requireAdmin(database, request);
    if ("error" in auth) return auth.error;
    const filters = queryFilters(new URL(request.url).searchParams);
    if (!filters) {
      return apiError(
        "INVALID_AUDIT_FILTER",
        "筛选条件无效；时间范围最多为 90 天。",
        400,
      );
    }
    const [events, [totalRow]] = await Promise.all([
      filteredQuery(database, filters)
        .orderBy(desc(schema.auditEvents.occurredAt), desc(schema.auditEvents.id))
        .limit(filters.pageSize)
        .offset((filters.page - 1) * filters.pageSize),
      database.db
        .select({ total: count() })
        .from(schema.auditEvents)
        .leftJoin(schema.users, eq(schema.auditEvents.actorUserId, schema.users.id))
        .leftJoin(
          targetUser,
          sql`${schema.auditEvents.targetId} = ${targetUser.id}::text`,
        )
        .leftJoin(
          schema.oidcClients,
          and(
            eq(schema.auditEvents.targetType, "oidc_client"),
            eq(schema.auditEvents.targetId, schema.oidcClients.clientId),
          ),
        )
        .where(and(...filters.filters)),
    ]);
    return jsonResponse({
      data: {
        events: events.map(safeRow),
        pagination: {
          page: filters.page,
          pageSize: filters.pageSize,
          total: totalRow.total,
          totalPages: Math.ceil(totalRow.total / filters.pageSize),
        },
        range: { from: filters.start.toISOString(), to: filters.end.toISOString() },
      },
    });
  });

  app.get("/api/admin/audit-logs/export.csv", async ({ request }) => {
    if (!database) return apiError("SERVICE_UNAVAILABLE", "服务暂不可用。", 503);
    const auth = await requireAdmin(database, request);
    if ("error" in auth) return auth.error;
    const filters = queryFilters(new URL(request.url).searchParams);
    if (!filters) {
      return apiError(
        "INVALID_AUDIT_FILTER",
        "筛选条件无效；时间范围最多为 90 天。",
        400,
      );
    }
    const rows = await filteredQuery(database, filters)
      .orderBy(desc(schema.auditEvents.occurredAt), desc(schema.auditEvents.id))
      .limit(MAX_EXPORT_ROWS + 1);
    if (rows.length > MAX_EXPORT_ROWS) {
      return apiError(
        "AUDIT_EXPORT_LIMIT",
        "匹配记录超过 10,000 条，请收窄筛选范围后导出。",
        413,
      );
    }
    const events = rows.map(safeRow);
    return csvResponse(
      csvDocument([
        ["occurred_at", "actor_account", "event_type", "target", "outcome", "source_ip", "summary", "event_id", "request_id"],
        ...events.map((event) => [
          event.occurredAt.toISOString(),
          event.actorAccount ?? "",
          event.eventType,
          event.target,
          event.outcome,
          event.sourceIp ?? "",
          event.summary,
          event.id,
          event.requestId,
        ]),
      ]),
    );
  });

  app.get("/api/admin/audit-logs/:eventId", async ({ request, params }) => {
    if (!database) return apiError("SERVICE_UNAVAILABLE", "服务暂不可用。", 503);
    const auth = await requireAdmin(database, request);
    if ("error" in auth) return auth.error;
    const [event] = await database.db
      .select(EVENT_FIELDS)
      .from(schema.auditEvents)
      .leftJoin(schema.users, eq(schema.auditEvents.actorUserId, schema.users.id))
      .leftJoin(
        targetUser,
        sql`${schema.auditEvents.targetId} = ${targetUser.id}::text`,
      )
      .leftJoin(
        schema.oidcClients,
        and(
          eq(schema.auditEvents.targetType, "oidc_client"),
          eq(schema.auditEvents.targetId, schema.oidcClients.clientId),
        ),
      )
      .where(eq(schema.auditEvents.id, params.eventId))
      .limit(1);
    if (!event) return apiError("AUDIT_EVENT_NOT_FOUND", "审计记录不存在。", 404);
    return jsonResponse({ data: { event: safeRow(event) } });
  });

  return app;
}
