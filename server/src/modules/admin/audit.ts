import { and, desc, eq, gte, lte, sql } from "drizzle-orm";
import { Elysia } from "elysia";
import { db, schema } from "@/db";
import { AppError } from "@/lib/errors";
import {
  getRequestMeta,
  parsePagination,
  requireAdmin,
  requireFullSession,
} from "@/lib/http";

function auditSummary(row: {
  id: string;
  occurredAt: Date;
  actorUserId: string | null;
  eventType: string;
  targetType: string | null;
  targetId: string | null;
  outcome: string;
  sourceIp: string | null;
  requestId: string | null;
  summary: string | null;
}) {
  return {
    id: row.id,
    occurredAt: row.occurredAt.toISOString(),
    actorUserId: row.actorUserId,
    eventType: row.eventType,
    targetType: row.targetType,
    targetId: row.targetId,
    outcome: row.outcome,
    sourceIp: row.sourceIp,
    requestId: row.requestId,
    summary: row.summary,
  };
}

function parseDate(value: string | undefined): Date | undefined {
  if (!value) return undefined;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? undefined : date;
}

export const auditRoutes = new Elysia({ prefix: "/api/admin/audit-logs" })
  .get("/", async (context) => {
    const { session } = await getRequestMeta(context);
    requireFullSession(requireAdmin(session));
    const q = context.query as Record<string, string | undefined>;
    const { page, pageSize, offset } = parsePagination(q, 50);

    const now = new Date();
    const from = parseDate(q.from) ?? new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
    const to = parseDate(q.to) ?? now;
    if (to.getTime() - from.getTime() > 90 * 24 * 60 * 60 * 1000) {
      throw new AppError("VALIDATION_ERROR", "单次查询时间范围不能超过 90 天");
    }

    const filters = [
      gte(schema.auditEvents.occurredAt, from),
      lte(schema.auditEvents.occurredAt, to),
    ];
    if (q.eventType?.trim()) filters.push(eq(schema.auditEvents.eventType, q.eventType.trim()));
    if (q.outcome === "success" || q.outcome === "failure") {
      filters.push(eq(schema.auditEvents.outcome, q.outcome));
    }
    if (q.actor?.trim()) filters.push(eq(schema.auditEvents.actorUserId, q.actor.trim()));
    if (q.target?.trim()) filters.push(eq(schema.auditEvents.targetId, q.target.trim()));

    const where = and(...filters);

    const [rows, totalRow] = await Promise.all([
      db
        .select()
        .from(schema.auditEvents)
        .where(where)
        .orderBy(desc(schema.auditEvents.occurredAt))
        .limit(pageSize)
        .offset(offset),
      db.select({ count: sql<number>`count(*)::int` }).from(schema.auditEvents).where(where),
    ]);

    return {
      data: rows.map(auditSummary),
      meta: {
        page,
        pageSize,
        total: totalRow[0]?.count ?? 0,
        from: from.toISOString(),
        to: to.toISOString(),
      },
    };
  })
  .get("/export.csv", async (context) => {
    const { session } = await getRequestMeta(context);
    requireFullSession(requireAdmin(session));
    const q = context.query as Record<string, string | undefined>;
    const now = new Date();
    const from = parseDate(q.from) ?? new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
    const to = parseDate(q.to) ?? now;

    const rows = await db
      .select()
      .from(schema.auditEvents)
      .where(and(gte(schema.auditEvents.occurredAt, from), lte(schema.auditEvents.occurredAt, to)))
      .orderBy(desc(schema.auditEvents.occurredAt))
      .limit(10001);

    if (rows.length > 10000) {
      throw new AppError("VALIDATION_ERROR", "导出超过 10000 条，请收窄时间范围");
    }

    const header =
      "id,occurredAt,eventType,targetType,targetId,outcome,sourceIp,requestId,summary";
    const lines = rows.map((row) =>
      [
        row.id,
        row.occurredAt.toISOString(),
        row.eventType,
        row.targetType ?? "",
        row.targetId ?? "",
        row.outcome,
        row.sourceIp ?? "",
        row.requestId ?? "",
        row.summary ?? "",
      ]
        .map((value) => `"${String(value).replaceAll('"', '""')}"`)
        .join(","),
    );

    context.set.headers["content-type"] = "text/csv; charset=utf-8";
    context.set.headers["content-disposition"] =
      `attachment; filename="audit-logs-${from.toISOString().slice(0, 10)}.csv"`;
    return [header, ...lines].join("\n");
  })
  .get("/:eventId", async (context) => {
    const { session } = await getRequestMeta(context);
    requireFullSession(requireAdmin(session));
    const rows = await db
      .select()
      .from(schema.auditEvents)
      .where(eq(schema.auditEvents.id, context.params.eventId))
      .limit(1);
    const row = rows[0];
    if (!row) throw new AppError("NOT_FOUND", "审计事件不存在");
    return {
      data: {
        ...auditSummary(row),
        safeMetadata: row.safeMetadata,
      },
    };
  });
