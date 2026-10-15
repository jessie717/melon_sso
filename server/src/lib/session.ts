import { and, eq, lt, or, sql } from "drizzle-orm";
import { config } from "@/config";
import { db, schema } from "@/db";
import type { User } from "@/db/schema";
import { generateSecureToken, hashToken } from "@/lib/crypto";
import { AppError } from "@/lib/errors";

export type SessionUser = {
  id: string;
  account: string;
  name: string;
  email: string | null;
  isAdmin: boolean;
  mustChangePassword: boolean;
  status: string;
};

export type SessionContext = {
  sessionId: string;
  user: SessionUser;
  expiresAt: Date;
};

export type CreateSessionOptions = {
  userId: string;
  mustChangePassword: boolean;
};

function sessionMaxAgeSeconds(): number {
  return config.session.ttlSeconds;
}

export async function createSession(options: CreateSessionOptions): Promise<{
  token: string;
  sessionId: string;
  expiresAt: Date;
}> {
  const token = generateSecureToken(32);
  const tokenHash = await hashToken(token);
  const now = new Date();
  const expiresAt = new Date(now.getTime() + sessionMaxAgeSeconds() * 1000);

  const [row] = await db
    .insert(schema.sessions)
    .values({
      userId: options.userId,
      sessionTokenHash: tokenHash,
      expiresAt,
      lastSeenAt: now,
      mustChangePassword: options.mustChangePassword,
    })
    .returning({ id: schema.sessions.id });

  if (!row) {
    throw new AppError("INTERNAL_ERROR", "Failed to create session");
  }

  return { token, sessionId: row.id, expiresAt };
}

export async function revokeSessionByToken(token: string): Promise<void> {
  const tokenHash = await hashToken(token);
  await db.delete(schema.sessions).where(eq(schema.sessions.sessionTokenHash, tokenHash));
}

export async function revokeUserSessions(userId: string, exceptSessionId?: string): Promise<void> {
  const conditions = [eq(schema.sessions.userId, userId)];
  if (exceptSessionId) {
    conditions.push(sql`${schema.sessions.id} != ${exceptSessionId}`);
  }
  await db.delete(schema.sessions).where(and(...conditions));
}

export async function revokeUserAuthorizationCodes(userId: string): Promise<void> {
  await db
    .delete(schema.authorizationCodes)
    .where(
      and(
        eq(schema.authorizationCodes.userId, userId),
        sql`${schema.authorizationCodes.consumedAt} IS NULL`,
      ),
    );
}

export async function resolveSession(token: string | undefined | null): Promise<SessionContext | null> {
  if (!token) return null;

  const tokenHash = await hashToken(token);
  const now = new Date();

  const result = await db
    .select({
      sessionId: schema.sessions.id,
      expiresAt: schema.sessions.expiresAt,
      lastSeenAt: schema.sessions.lastSeenAt,
      sessionMustChangePassword: schema.sessions.mustChangePassword,
      user: {
        id: schema.users.id,
        account: schema.users.account,
        name: schema.users.name,
        email: schema.users.email,
        isAdmin: schema.users.isAdmin,
        mustChangePassword: schema.users.mustChangePassword,
        status: schema.users.status,
      },
    })
    .from(schema.sessions)
    .innerJoin(schema.users, eq(schema.sessions.userId, schema.users.id))
    .where(eq(schema.sessions.sessionTokenHash, tokenHash))
    .limit(1);

  const row = result[0];
  if (!row) return null;

  if (row.expiresAt <= now) {
    await db.delete(schema.sessions).where(eq(schema.sessions.id, row.sessionId));
    return null;
  }

  const idleLimitMs = config.session.idleTimeoutSeconds * 1000;
  if (now.getTime() - row.lastSeenAt.getTime() > idleLimitMs) {
    await db.delete(schema.sessions).where(eq(schema.sessions.id, row.sessionId));
    return null;
  }

  if (row.user.status !== "active") {
    await db.delete(schema.sessions).where(eq(schema.sessions.id, row.sessionId));
    return null;
  }

  await db
    .update(schema.sessions)
    .set({ lastSeenAt: now })
    .where(eq(schema.sessions.id, row.sessionId));

  return {
    sessionId: row.sessionId,
    expiresAt: row.expiresAt,
    user: {
      id: row.user.id,
      account: row.user.account,
      name: row.user.name,
      email: row.user.email,
      isAdmin: row.user.isAdmin,
      mustChangePassword: row.user.mustChangePassword || row.sessionMustChangePassword,
      status: row.user.status,
    },
  };
}

export function requireSession(ctx: SessionContext | null): SessionContext {
  if (!ctx) {
    throw new AppError("SESSION_EXPIRED", "Authentication required");
  }
  return ctx;
}

export function requireAdmin(ctx: SessionContext | null): SessionContext {
  const session = requireSession(ctx);
  if (!session.user.isAdmin) {
    throw new AppError("FORBIDDEN", "Administrator permission required");
  }
  return session;
}

export function requireFullSession(ctx: SessionContext | null): SessionContext {
  const session = requireSession(ctx);
  if (session.user.mustChangePassword) {
    throw new AppError("MUST_CHANGE_PASSWORD", "Password change required");
  }
  return session;
}

export function requirePasswordChangeSession(ctx: SessionContext | null): SessionContext {
  const session = requireSession(ctx);
  if (!session.user.mustChangePassword) {
    throw new AppError("FORBIDDEN", "Password change is not required for this session");
  }
  return session;
}

export async function purgeExpiredSessions(): Promise<void> {
  await db.delete(schema.sessions).where(lt(schema.sessions.expiresAt, new Date()));
  await db
    .delete(schema.authorizationCodes)
    .where(
      or(
        lt(schema.authorizationCodes.expiresAt, new Date()),
        sql`${schema.authorizationCodes.consumedAt} IS NOT NULL`,
      ),
    );
}

export function userToPublic(user: User | SessionUser) {
  return {
    id: user.id,
    account: user.account,
    name: user.name,
    email: "email" in user ? (user.email ?? null) : null,
    isAdmin: user.isAdmin,
    status: user.status,
    mustChangePassword: user.mustChangePassword,
  };
}
