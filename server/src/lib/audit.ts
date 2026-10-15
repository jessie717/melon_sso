import type { NewAuditEvent } from "@/db/schema";
import { db, schema } from "@/db";

export type AuditOutcome = "success" | "failure";

export type AuditEventType =
  | "auth.login.success"
  | "auth.login.failure"
  | "auth.logout"
  | "auth.password.change"
  | "user.create"
  | "user.update"
  | "user.disable"
  | "user.enable"
  | "user.password.reset"
  | "user.import.validate"
  | "user.import.commit"
  | "oidc.client.create"
  | "oidc.client.update"
  | "oidc.client.disable"
  | "oidc.client.enable"
  | "oidc.client.rotate_secret"
  | "oidc.authorize.success"
  | "oidc.authorize.failure"
  | "oidc.token.issued";

export type AuditInput = {
  eventType: AuditEventType;
  outcome: AuditOutcome;
  actorUserId?: string | null;
  targetType?: string | null;
  targetId?: string | null;
  sourceIp?: string | null;
  requestId?: string | null;
  summary?: string | null;
  safeMetadata?: Record<string, unknown>;
};

const SENSITIVE_KEYS = [
  "password",
  "newPassword",
  "confirmPassword",
  "passwordHash",
  "clientSecret",
  "clientSecretHash",
  "token",
  "accessToken",
  "idToken",
  "refreshToken",
  "code",
  "authorizationCode",
  "cookie",
  "sessionToken",
  "temporaryPassword",
];

export function sanitizeMetadata(input: Record<string, unknown> | undefined): Record<string, unknown> {
  if (!input) return {};
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(input)) {
    if (SENSITIVE_KEYS.some((s) => key.toLowerCase().includes(s.toLowerCase()))) {
      continue;
    }
    if (value && typeof value === "object" && !Array.isArray(value)) {
      out[key] = sanitizeMetadata(value as Record<string, unknown>);
    } else {
      out[key] = value;
    }
  }
  return out;
}

export async function recordAudit(input: AuditInput): Promise<void> {
  const row: NewAuditEvent = {
    eventType: input.eventType,
    outcome: input.outcome,
    actorUserId: input.actorUserId ?? null,
    targetType: input.targetType ?? null,
    targetId: input.targetId ?? null,
    sourceIp: input.sourceIp ?? null,
    requestId: input.requestId ?? null,
    summary: input.summary ?? null,
    safeMetadata: sanitizeMetadata(input.safeMetadata),
  };

  try {
    await db.insert(schema.auditEvents).values(row);
  } catch (error) {
    console.error("[audit] failed to persist event", error);
  }
}
