import { stringifySetCookie } from "cookie";
import { config } from "@/config";
import { AppError, toErrorPayload } from "@/lib/errors";
import {
  requireAdmin,
  requireFullSession,
  requirePasswordChangeSession,
  requireSession,
  resolveSession,
  type SessionContext,
} from "@/lib/session";

// biome-ignore lint/suspicious/noExplicitAny: Elysia context shapes vary by route schema
export type HttpContextLike = {
  request: Request;
  // biome-ignore lint/suspicious/noExplicitAny: headers typing is loose across Elysia versions
  set: { status?: unknown; headers: any };
  // biome-ignore lint/suspicious/noExplicitAny: cookie plugin shape varies
  cookie?: any;
};

export type RequestMeta = {
  session: SessionContext | null;
  ip: string;
  requestId: string;
};

export function getRequestIp(context: HttpContextLike): string {
  const forwarded = context.request.headers.get("x-forwarded-for");
  if (forwarded) {
    const first = forwarded.split(",")[0]?.trim();
    if (first) return first;
  }
  return context.request.headers.get("x-real-ip") ?? "127.0.0.1";
}

export function getRequestId(context: HttpContextLike): string {
  return context.request.headers.get("x-request-id") ?? crypto.randomUUID();
}

export function getSessionTokenFromContext(context: HttpContextLike): string | undefined {
  const fromCookiePlugin = context.cookie?.[config.session.cookieName];
  if (typeof fromCookiePlugin === "string") return fromCookiePlugin;
  if (fromCookiePlugin && typeof fromCookiePlugin === "object" && "value" in fromCookiePlugin) {
    return fromCookiePlugin.value as string | undefined;
  }

  const raw = context.request.headers.get("cookie");
  if (!raw) return undefined;
  for (const part of raw.split(";")) {
    const [key, ...rest] = part.trim().split("=");
    if (key === config.session.cookieName) {
      return decodeURIComponent(rest.join("="));
    }
  }
  return undefined;
}

export function setSessionCookie(token: string, maxAgeSeconds: number): string {
  return stringifySetCookie({
    name: config.session.cookieName,
    value: token,
    httpOnly: true,
    secure: config.cookieSecure && config.isProduction,
    sameSite: "lax",
    path: "/",
    maxAge: maxAgeSeconds,
  });
}

export function clearSessionCookie(): string {
  return stringifySetCookie({
    name: config.session.cookieName,
    value: "",
    httpOnly: true,
    secure: config.cookieSecure && config.isProduction,
    sameSite: "lax",
    path: "/",
    maxAge: 0,
  });
}

export async function getRequestMeta(context: HttpContextLike): Promise<RequestMeta> {
  const token = getSessionTokenFromContext(context);
  const session = await resolveSession(token);
  return {
    session,
    ip: getRequestIp(context),
    requestId: getRequestId(context),
  };
}

export { requireAdmin, requireFullSession, requirePasswordChangeSession, requireSession, AppError };

export function parsePagination(query: Record<string, string | undefined>, defaultPageSize = 20) {
  const page = Math.max(1, Number.parseInt(query.page ?? "1", 10) || 1);
  const pageSizeRaw = Number.parseInt(query.pageSize ?? String(defaultPageSize), 10) || defaultPageSize;
  const pageSize = Math.min(100, Math.max(1, pageSizeRaw));
  return { page, pageSize, offset: (page - 1) * pageSize };
}

export function applyError(context: HttpContextLike, error: unknown) {
  const { status, body } = toErrorPayload(error);
  context.set.status = status;
  return body;
}
