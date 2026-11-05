import { createHash, randomBytes, randomUUID } from "node:crypto";

import { and, eq, inArray, isNull, lt, sql } from "drizzle-orm";
import { Elysia } from "elysia";

import { schema } from "@melon-sso/database";

import { apiError, Database, jsonResponse, sourceIp } from "./auth";
import { requireAdmin } from "./admin";
import { csvDocument, parseCsv } from "./csv";
import { config } from "./config";
import { decryptPayload, encryptPayload } from "./secure-storage";

const MAX_FILE_BYTES = 5 * 1024 * 1024;
const MAX_ROWS = 5_000;
const CREDENTIALS_TYPE = "user-import-credentials";
const ERRORS_TYPE = "user-import-errors";
const BATCH_TYPE = "user-import-batch";
const headers = ["account", "name", "email", "is_admin"];

class RequestBodyTooLarge extends Error {}

type ImportRow = {
  line: number;
  account: string;
  name: string;
  email: string;
  isAdmin: boolean;
  valid: boolean;
  errors: string[];
  errorCode: string;
};

type ImportBatch = { rows: ImportRow[] };
type CredentialRow = { account: string; temporaryPassword: string };
type ErrorRow = { line: number; account: string; code: string; reason: string };

function hashToken(token: string) {
  return createHash("sha256").update(token).digest("hex");
}

async function readLimitedRequest(request: Request, limit: number) {
  const reader = request.body?.getReader();
  if (!reader) return new Uint8Array();
  const chunks: Uint8Array[] = [];
  let total = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > limit) {
      await reader.cancel();
      throw new RequestBodyTooLarge();
    }
    chunks.push(value);
  }
  const body = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    body.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return body;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function csvResponse(content: string, filename: string, status = 200) {
  return new Response(content, {
    status,
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${filename}"`,
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}

function validateCsvRows(rows: string[][], existingAccounts: Set<string>) {
  const parsed: ImportRow[] = [];
  const seenAccounts = new Set<string>();
  for (let index = 1; index < rows.length; index += 1) {
    const values = rows[index];
    const [accountValue = "", nameValue = "", emailValue = "", adminValue = ""] =
      values;
    const account = accountValue.trim();
    const name = nameValue.trim();
    const email = emailValue.trim();
    const adminText = adminValue.trim().toLowerCase();
    const normalized = account.toLocaleLowerCase("en-US");
    const errors: string[] = [];
    let errorCode = "";

    if (values.length !== 4) {
      errors.push("列数应为 4 列。");
      errorCode ||= "INVALID_COLUMN_COUNT";
    }
    if (!/^[a-zA-Z0-9._-]{3,64}$/.test(account)) {
      errors.push("账号格式无效（3–64 位字母、数字、点、下划线或连字符）。");
      errorCode ||= "INVALID_ACCOUNT";
    }
    if (!name || [...name].length > 100) {
      errors.push("姓名必填且不能超过 100 个字符。");
      errorCode ||= "INVALID_NAME";
    }
    if (email && (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))) {
      errors.push("邮箱格式无效。");
      errorCode ||= "INVALID_EMAIL";
    }
    let isAdmin = false;
    if (["true", "1", "yes"].includes(adminText)) {
      isAdmin = true;
    } else if (!["false", "0", "no"].includes(adminText)) {
      errors.push("管理员标记应为 true/false、1/0 或 yes/no。");
      errorCode ||= "INVALID_ADMIN_FLAG";
    }
    if (seenAccounts.has(normalized)) {
      errors.push("该账号在文件中重复。");
      errorCode ||= "DUPLICATE_IN_FILE";
    } else if (normalized) {
      seenAccounts.add(normalized);
    }
    if (existingAccounts.has(normalized)) {
      errors.push("账号已存在。");
      errorCode ||= "ACCOUNT_EXISTS";
    }

    parsed.push({
      line: index + 1,
      account,
      name,
      email,
      isAdmin,
      valid: errors.length === 0,
      errors,
      errorCode,
    });
  }
  return parsed;
}

async function createArtifact(
  database: Database,
  values: {
    batchId: string;
    userId: string;
    artifactType: string;
    payload: unknown;
    token: string;
    expiresAt: Date;
  },
) {
  await database.db.insert(schema.importArtifacts).values({
    batchId: values.batchId,
    createdByUserId: values.userId,
    artifactType: values.artifactType,
    encryptedPayload: await encryptPayload(values.payload),
    downloadTokenHash: hashToken(values.token),
    expiresAt: values.expiresAt,
  });
}

async function downloadArtifact(
  database: Database,
  request: Request,
  batchId: string,
  userId: string,
  artifactType: string,
) {
  const suppliedToken = request.headers.get("x-download-token");
  if (!suppliedToken || suppliedToken.length > 256) {
    return { error: apiError("DOWNLOAD_TOKEN_INVALID", "下载凭证无效或已过期。", 401) };
  }
  return database.db.transaction(async (transaction) => {
    const [artifact] = await transaction
      .select()
      .from(schema.importArtifacts)
      .where(
        and(
          eq(schema.importArtifacts.batchId, batchId),
          eq(schema.importArtifacts.createdByUserId, userId),
          eq(schema.importArtifacts.artifactType, artifactType),
          eq(schema.importArtifacts.downloadTokenHash, hashToken(suppliedToken)),
          isNull(schema.importArtifacts.consumedAt),
          sql`${schema.importArtifacts.expiresAt} > now()`,
        ),
      )
      .for("update")
      .limit(1);
    if (!artifact) {
      return {
        error: apiError("DOWNLOAD_TOKEN_INVALID", "下载凭证无效或已过期。", 401),
      };
    }

    const content = await decryptPayload<string>(artifact.encryptedPayload);
    await transaction
      .delete(schema.importArtifacts)
      .where(eq(schema.importArtifacts.id, artifact.id));
    return { content };
  });
}

export function userImportRoutes(database: Database | null) {
  const app = new Elysia().onError(({ error, request }) => {
    console.error(
      JSON.stringify({
        event: "user_import_request_failed",
        path: new URL(request.url).pathname,
        error: error instanceof Error ? error.name : "unknown",
      }),
    );
  });

  app.get("/api/admin/users/import/template", async ({ request }) => {
    if (!database) return apiError("SERVICE_UNAVAILABLE", "服务暂不可用。", 503);
    const auth = await requireAdmin(database, request);
    if ("error" in auth) return auth.error;
    return csvResponse(csvDocument([headers, ["employee001", "示例员工", "", "false"]]), "users-template.csv");
  });

  app.post("/api/admin/users/import/validate", async ({ request }) => {
    if (!database) return apiError("SERVICE_UNAVAILABLE", "服务暂不可用。", 503);
    const auth = await requireAdmin(database, request, true);
    if ("error" in auth) return auth.error;
    const contentLength = Number(request.headers.get("content-length") ?? "0");
    if (contentLength > MAX_FILE_BYTES + 64 * 1024) {
      return apiError("FILE_TOO_LARGE", "CSV 文件不能超过 5 MiB。", 413);
    }

    let form: FormData;
    try {
      const body = await readLimitedRequest(request, MAX_FILE_BYTES + 64 * 1024);
      form = await new Request(request.url, {
        method: "POST",
        headers: request.headers,
        body,
      }).formData();
    } catch (error) {
      if (error instanceof RequestBodyTooLarge) {
        return apiError("FILE_TOO_LARGE", "CSV 文件不能超过 5 MiB。", 413);
      }
      return apiError("INVALID_CSV", "请上传有效的 CSV 文件。", 400);
    }
    const file = form.get("file");
    if (!(file instanceof File) || !file.name.toLowerCase().endsWith(".csv")) {
      return apiError("INVALID_CSV", "请选择 CSV 文件。", 400);
    }
    if (file.size > MAX_FILE_BYTES) {
      return apiError("FILE_TOO_LARGE", "CSV 文件不能超过 5 MiB。", 413);
    }

    let text: string;
    let rows: string[][];
    try {
      text = new TextDecoder("utf-8", { fatal: true }).decode(
        await file.arrayBuffer(),
      );
      if (text.includes("\0")) throw new Error("NUL character in CSV");
      rows = parseCsv(text);
    } catch {
      return apiError("INVALID_CSV", "文件必须是格式正确的 UTF-8 CSV。", 400);
    }
    if (
      rows.length < 2 ||
      rows[0].length !== headers.length ||
      rows[0].some((header, index) => header.trim().toLowerCase() !== headers[index])
    ) {
      return apiError(
        "INVALID_CSV_HEADER",
        "CSV 首行必须是 account,name,email,is_admin。",
        400,
      );
    }
    if (rows.length - 1 > MAX_ROWS) {
      return apiError("TOO_MANY_ROWS", "CSV 最多支持 5,000 条数据。", 413);
    }

    const accounts = [
      ...new Set(
        rows
          .slice(1)
          .map((row) => row[0]?.trim().toLocaleLowerCase("en-US"))
          .filter(Boolean),
      ),
    ];
    const existingRows = accounts.length
      ? await database.db
          .select({ account: schema.users.account })
          .from(schema.users)
          .where(
            inArray(
              sql<string>`lower(${schema.users.account})`,
              accounts,
            ),
          )
      : [];
    const existingAccounts = new Set(
      existingRows.map((row) => row.account.toLocaleLowerCase("en-US")),
    );
    const validatedRows = validateCsvRows(rows, existingAccounts);
    const batchId = randomUUID();
    const batchToken = randomBytes(32).toString("base64url");
    const expiresAt = new Date(Date.now() + config.IMPORT_RESULT_TTL_SECONDS * 1000);
    await createArtifact(database, {
      batchId,
      userId: auth.session.userId,
      artifactType: BATCH_TYPE,
      payload: { rows: validatedRows } satisfies ImportBatch,
      token: batchToken,
      expiresAt,
    });

    return jsonResponse({
      data: {
        batchId,
        rows: validatedRows,
        validCount: validatedRows.filter((row) => row.valid).length,
        invalidCount: validatedRows.filter((row) => !row.valid).length,
        expiresAt,
      },
    });
  });

  app.post("/api/admin/users/import/commit", async ({ request, server }) => {
    if (!database) return apiError("SERVICE_UNAVAILABLE", "服务暂不可用。", 503);
    const auth = await requireAdmin(database, request, true);
    if ("error" in auth) return auth.error;
    const body = await request.json().catch(() => null);
    if (!isRecord(body) || typeof body.batchId !== "string") {
      return apiError("VALIDATION_ERROR", "批次 ID 无效。", 400);
    }

    const batchResult = await database.db.transaction(async (transaction) => {
      const [artifact] = await transaction
        .select()
        .from(schema.importArtifacts)
        .where(
          and(
            eq(schema.importArtifacts.batchId, body.batchId as string),
            eq(schema.importArtifacts.createdByUserId, auth.session.userId),
            eq(schema.importArtifacts.artifactType, BATCH_TYPE),
            isNull(schema.importArtifacts.consumedAt),
            sql`${schema.importArtifacts.expiresAt} > now()`,
          ),
        )
        .for("update")
        .limit(1);
      if (!artifact) return null;

      const batch = await decryptPayload<ImportBatch>(artifact.encryptedPayload);
      const validRows = batch.rows.filter((row) => row.valid);
      if (validRows.length === 0) return { empty: true as const };

      const priorAccounts = await transaction
        .select({ account: schema.users.account })
        .from(schema.users)
        .where(
          inArray(
            sql<string>`lower(${schema.users.account})`,
            validRows.map((row) => row.account.toLocaleLowerCase("en-US")),
          ),
        );
      const existing = new Set(
        priorAccounts.map((row) => row.account.toLocaleLowerCase("en-US")),
      );
      const credentials: CredentialRow[] = [];
      const errors: ErrorRow[] = batch.rows
        .filter((row) => !row.valid)
        .map((row) => ({
          line: row.line,
          account: row.account,
          code: row.errorCode,
          reason: row.errors.join(" "),
        }));
      const results: Array<{
        line: number;
        account: string;
        outcome: "success" | "failure";
        reason?: string;
      }> = errors.map((row) => ({
        line: row.line,
        account: row.account,
        outcome: "failure",
        reason: row.reason,
      }));

      for (const row of validRows) {
        const normalized = row.account.toLocaleLowerCase("en-US");
        if (existing.has(normalized)) {
          errors.push({
            line: row.line,
            account: row.account,
            code: "ACCOUNT_EXISTS",
            reason: "账号在校验后已被创建。",
          });
          results.push({
            line: row.line,
            account: row.account,
            outcome: "failure",
            reason: "账号在校验后已被创建。",
          });
          continue;
        }

        const temporaryPassword = randomBytes(24).toString("base64url");
        const passwordHash = await Bun.password.hash(temporaryPassword, {
          algorithm: "argon2id",
        });
        const [created] = await transaction
          .insert(schema.users)
          .values({
            account: row.account,
            name: row.name,
            email: row.email || null,
            isAdmin: row.isAdmin,
            passwordHash,
            mustChangePassword: true,
          })
          .onConflictDoNothing()
          .returning({ id: schema.users.id });
        if (!created) {
          errors.push({
            line: row.line,
            account: row.account,
            code: "ACCOUNT_EXISTS",
            reason: "账号已被其他请求创建。",
          });
          results.push({
            line: row.line,
            account: row.account,
            outcome: "failure",
            reason: "账号已被其他请求创建。",
          });
          continue;
        }
        existing.add(normalized);
        credentials.push({ account: row.account, temporaryPassword });
        results.push({
          line: row.line,
          account: row.account,
          outcome: "success",
        });
      }

      const expiresAt = new Date(
        Date.now() + config.IMPORT_RESULT_TTL_SECONDS * 1000,
      );
      let credentialsDownloadToken: string | undefined;
      let errorsDownloadToken: string | undefined;
      if (credentials.length) {
        credentialsDownloadToken = randomBytes(32).toString("base64url");
        await transaction.insert(schema.importArtifacts).values({
          batchId: body.batchId as string,
          createdByUserId: auth.session.userId,
          artifactType: CREDENTIALS_TYPE,
          encryptedPayload: await encryptPayload(
            csvDocument([
              ["account", "temporary_password"],
              ...credentials.map((credential) => [
                credential.account,
                credential.temporaryPassword,
              ]),
            ]),
          ),
          downloadTokenHash: hashToken(credentialsDownloadToken),
          expiresAt,
        });
      }
      if (errors.length) {
        errorsDownloadToken = randomBytes(32).toString("base64url");
        await transaction.insert(schema.importArtifacts).values({
          batchId: body.batchId as string,
          createdByUserId: auth.session.userId,
          artifactType: ERRORS_TYPE,
          encryptedPayload: await encryptPayload(
            csvDocument([
              ["line", "account", "error_code", "reason"],
              ...errors.map((error) => [
                error.line,
                error.account,
                error.code,
                error.reason,
              ]),
            ]),
          ),
          downloadTokenHash: hashToken(errorsDownloadToken),
          expiresAt,
        });
      }

      await transaction
        .delete(schema.importArtifacts)
        .where(eq(schema.importArtifacts.id, artifact.id));
      await transaction.insert(schema.auditEvents).values({
        actorUserId: auth.session.userId,
        eventType: "user_import",
        targetType: "user_import_batch",
        targetId: body.batchId as string,
        outcome: errors.length ? "failure" : "success",
        sourceIp: sourceIp(server, request),
        requestId: randomUUID(),
        summary: "管理员执行用户批量导入",
        safeMetadata: {
          createdCount: credentials.length,
          failedCount: errors.length,
        },
      });

      return {
        empty: false as const,
        results,
        createdCount: credentials.length,
        failedCount: errors.length,
        ...(credentialsDownloadToken ? { credentialsDownloadToken } : {}),
        ...(errorsDownloadToken ? { errorsDownloadToken } : {}),
        expiresAt,
      };
    });

    if (!batchResult) {
      return apiError("IMPORT_BATCH_EXPIRED", "导入批次不存在、已使用或已过期。", 410);
    }
    if (batchResult.empty) {
      return apiError("NO_VALID_ROWS", "批次中没有可导入的有效记录。", 400);
    }
    return jsonResponse({ data: batchResult });
  });

  for (const [kind, artifactType, filename] of [
    ["credentials", CREDENTIALS_TYPE, "user-credentials.csv"],
    ["errors", ERRORS_TYPE, "user-import-errors.csv"],
  ] as const) {
    app.get(
      `/api/admin/users/import/:batchId/${kind}.csv`,
      async ({ request, params }) => {
        if (!database) return apiError("SERVICE_UNAVAILABLE", "服务暂不可用。", 503);
        const auth = await requireAdmin(database, request);
        if ("error" in auth) return auth.error;
        const result = await downloadArtifact(
          database,
          request,
          params.batchId,
          auth.session.userId,
          artifactType,
        );
        if ("error" in result) return result.error;
        return csvResponse(result.content, filename);
      },
    );
  }

  return app;
}

export async function cleanupImportArtifacts(database: Database) {
  const expired = await database.db
    .delete(schema.importArtifacts)
    .where(lt(schema.importArtifacts.expiresAt, new Date()))
    .returning({ id: schema.importArtifacts.id });
  return expired.length;
}
