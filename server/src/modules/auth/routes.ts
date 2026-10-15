import { Elysia, t } from "elysia";
import { eq } from "drizzle-orm";
import { config } from "@/config";
import { db, schema } from "@/db";
import { hashPassword, verifyPassword } from "@/lib/crypto";
import { AppError } from "@/lib/errors";
import {
  clearSessionCookie,
  getRequestMeta,
  requirePasswordChangeSession,
  requireSession,
  setSessionCookie,
} from "@/lib/http";
import { recordAudit } from "@/lib/audit";
import {
  createSession,
  revokeSessionByToken,
  revokeUserAuthorizationCodes,
  revokeUserSessions,
} from "@/lib/session";
import { checkLoginRateLimits, clearLoginRateLimits } from "@/lib/rate-limit";
import { normalizeAccount, validatePasswordPolicy } from "@/lib/validation";

function publicUser(user: {
  id: string;
  account: string;
  name: string;
  email: string | null;
  isAdmin: boolean;
  mustChangePassword: boolean;
}) {
  return {
    id: user.id,
    account: user.account,
    name: user.name,
    email: user.email,
    isAdmin: user.isAdmin,
    mustChangePassword: user.mustChangePassword,
  };
}

export const authRoutes = new Elysia({ prefix: "/api/auth" })
  .post(
    "/login",
    async (context) => {
      const { ip, requestId } = await getRequestMeta(context);
      const account = normalizeAccount(String(context.body.account ?? ""));
      const password = String(context.body.password ?? "");

      if (!account || !password) {
        throw new AppError("VALIDATION_ERROR", "账号和密码为必填项", {
          fieldErrors: {
            ...(account ? {} : { account: "请输入账号" }),
            ...(password ? {} : { password: "请输入密码" }),
          },
        });
      }

      const rate = checkLoginRateLimits(account, ip);
      if (!rate.allowed) {
        await recordAudit({
          eventType: "auth.login.failure",
          outcome: "failure",
          sourceIp: ip,
          requestId,
          summary: "rate limited",
          safeMetadata: { account },
        });
        throw new AppError("RATE_LIMITED", "登录尝试过于频繁，请稍后再试");
      }

      const users = await db
        .select()
        .from(schema.users)
        .where(eq(schema.users.account, account))
        .limit(1);
      const user = users[0];

      const passwordOk = user ? await verifyPassword(user.passwordHash, password) : false;

      if (!user || !passwordOk) {
        await recordAudit({
          eventType: "auth.login.failure",
          outcome: "failure",
          sourceIp: ip,
          requestId,
          summary: "invalid credentials",
          safeMetadata: { account },
        });
        throw new AppError("INVALID_CREDENTIALS", "账号或密码错误");
      }

      if (user.status !== "active") {
        await recordAudit({
          eventType: "auth.login.failure",
          outcome: "failure",
          actorUserId: user.id,
          sourceIp: ip,
          requestId,
          summary: "account disabled",
          safeMetadata: { account: user.account },
        });
        throw new AppError("ACCOUNT_DISABLED", "账号已停用，请联系管理员");
      }

      clearLoginRateLimits(account, ip);

      const mustChangePassword = user.mustChangePassword;
      const session = await createSession({
        userId: user.id,
        mustChangePassword,
      });

      await db
        .update(schema.users)
        .set({ lastLoginAt: new Date() })
        .where(eq(schema.users.id, user.id));

      await recordAudit({
        eventType: "auth.login.success",
        outcome: "success",
        actorUserId: user.id,
        targetType: "user",
        targetId: user.id,
        sourceIp: ip,
        requestId,
        summary: "login success",
      });

      context.set.headers["set-cookie"] = setSessionCookie(session.token, config.session.ttlSeconds);

      return {
        data: {
          user: publicUser({
            id: user.id,
            account: user.account,
            name: user.name,
            email: user.email,
            isAdmin: user.isAdmin,
            mustChangePassword,
          }),
          mustChangePassword,
        },
      };
    },
    {
      body: t.Object({
        account: t.String(),
        password: t.String(),
      }),
    },
  )
  .get("/me", async (context) => {
    const { session } = await getRequestMeta(context);
    const auth = requireSession(session);
    return {
      data: {
        user: publicUser(auth.user),
        mustChangePassword: auth.user.mustChangePassword,
        expiresAt: auth.expiresAt.toISOString(),
      },
    };
  })
  .post("/logout", async (context) => {
    const { session, ip, requestId } = await getRequestMeta(context);
    const { getSessionTokenFromContext } = await import("@/lib/http");
    const token = getSessionTokenFromContext(context);

    if (token) {
      await revokeSessionByToken(token);
    }

    if (session) {
      await recordAudit({
        eventType: "auth.logout",
        outcome: "success",
        actorUserId: session.user.id,
        sourceIp: ip,
        requestId,
        summary: "logout",
      });
    }

    context.set.headers["set-cookie"] = clearSessionCookie();
    return { data: { ok: true } };
  })
  .post(
    "/password/complete",
    async (context) => {
      const { session, ip, requestId } = await getRequestMeta(context);
      const auth = requirePasswordChangeSession(session);
      const newPassword = String(context.body.newPassword ?? "");
      const confirmPassword = String(context.body.confirmPassword ?? "");

      const fieldErrors: Record<string, string> = {};
      const policyError = validatePasswordPolicy(newPassword);
      if (policyError) fieldErrors.newPassword = policyError;
      if (newPassword !== confirmPassword) fieldErrors.confirmPassword = "两次输入的密码不一致";
      if (newPassword && newPassword.toLowerCase() === auth.user.account.toLowerCase()) {
        fieldErrors.newPassword = "密码不能与账号相同";
      }

      if (Object.keys(fieldErrors).length > 0) {
        throw new AppError("VALIDATION_ERROR", "密码校验未通过", { fieldErrors });
      }

      const passwordHash = await hashPassword(newPassword);
      const now = new Date();

      await db
        .update(schema.users)
        .set({
          passwordHash,
          mustChangePassword: false,
          updatedAt: now,
        })
        .where(eq(schema.users.id, auth.user.id));

      await revokeUserSessions(auth.user.id);
      await revokeUserAuthorizationCodes(auth.user.id);

      const newSession = await createSession({
        userId: auth.user.id,
        mustChangePassword: false,
      });

      await recordAudit({
        eventType: "auth.password.change",
        outcome: "success",
        actorUserId: auth.user.id,
        targetType: "user",
        targetId: auth.user.id,
        sourceIp: ip,
        requestId,
        summary: "password changed",
      });

      context.set.headers["set-cookie"] = setSessionCookie(
        newSession.token,
        config.session.ttlSeconds,
      );

      return {
        data: {
          user: publicUser({
            id: auth.user.id,
            account: auth.user.account,
            name: auth.user.name,
            email: auth.user.email,
            isAdmin: auth.user.isAdmin,
            mustChangePassword: false,
          }),
          mustChangePassword: false,
        },
      };
    },
    {
      body: t.Object({
        newPassword: t.String(),
        confirmPassword: t.String(),
      }),
    },
  )
  .get("/password-policy", () => ({
    data: {
      minLength: 8,
      maxLength: 128,
      requireLetter: true,
      requireNumber: true,
    },
  }));
