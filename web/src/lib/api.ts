export type ApiError = {
  code: string;
  message: string;
  fieldErrors?: Record<string, string>;
};

export type User = {
  id: string;
  account: string;
  name: string;
  email: string | null;
  isAdmin: boolean;
  status: string;
  mustChangePassword: boolean;
  createdAt?: string;
  updatedAt?: string;
  lastLoginAt?: string | null;
};

export type AuthResponse = {
  data: {
    user: User;
    mustChangePassword: boolean;
    expiresAt?: string;
  };
};

export type AppItem = {
  id: string;
  name: string;
  description: string | null;
  iconUrl: string | null;
  launchUrl: string;
};

export type OidcClient = {
  id: string;
  clientId: string;
  clientType: string;
  name: string;
  description: string | null;
  iconUrl: string | null;
  launchUrl: string;
  redirectUris: string[];
  postLogoutRedirectUris: string[];
  allowedScopes: string[];
  status: string;
  hasClientSecret: boolean;
  createdAt: string;
  updatedAt: string;
};

export type AuditEvent = {
  id: string;
  occurredAt: string;
  actorUserId: string | null;
  eventType: string;
  targetType: string | null;
  targetId: string | null;
  outcome: string;
  sourceIp: string | null;
  requestId: string | null;
  summary: string | null;
  safeMetadata?: Record<string, unknown>;
};

// Same-origin by default so session cookies work through Next rewrites.
const API_BASE = process.env.NEXT_PUBLIC_API_BASE_URL ?? "";

export class ApiRequestError extends Error {
  status: number;
  code: string;
  fieldErrors: Record<string, string>;

  constructor(status: number, payload: ApiError) {
    super(payload.message);
    this.name = "ApiRequestError";
    this.status = status;
    this.code = payload.code;
    this.fieldErrors = payload.fieldErrors ?? {};
  }
}

export async function apiFetch<T>(
  path: string,
  options?: RequestInit & { json?: unknown },
): Promise<T> {
  const headers = new Headers(options?.headers);
  let body = options?.body;
  if (options?.json !== undefined) {
    headers.set("content-type", "application/json");
    body = JSON.stringify(options.json);
  }

  const res = await fetch(`${API_BASE}${path}`, {
    ...options,
    body,
    headers,
    credentials: "include",
    cache: "no-store",
  });

  const text = await res.text();
  let payload: unknown = null;
  if (text) {
    try {
      payload = JSON.parse(text);
    } catch {
      payload = text;
    }
  }

  if (!res.ok) {
    const err = (payload as { error?: ApiError } | null)?.error;
    throw new ApiRequestError(res.status, {
      code: err?.code ?? "INTERNAL_ERROR",
      message: err?.message ?? `请求失败（${res.status}）`,
      fieldErrors: err?.fieldErrors,
    });
  }

  return payload as T;
}

export const api = {
  login: (account: string, password: string) =>
    apiFetch<AuthResponse>("/api/auth/login", { method: "POST", json: { account, password } }),
  me: () => apiFetch<AuthResponse>("/api/auth/me"),
  logout: () => apiFetch<{ data: { ok: boolean } }>("/api/auth/logout", { method: "POST" }),
  completePassword: (newPassword: string, confirmPassword: string) =>
    apiFetch<AuthResponse>("/api/auth/password/complete", {
      method: "POST",
      json: { newPassword, confirmPassword },
    }),
  passwordPolicy: () =>
    apiFetch<{ data: { minLength: number; maxLength: number; requireLetter: boolean; requireNumber: boolean } }>(
      "/api/auth/password-policy",
    ),
  apps: () => apiFetch<{ data: AppItem[] }>("/api/apps/me"),
  listUsers: (params: Record<string, string | number | undefined>) => {
    const qs = new URLSearchParams();
    Object.entries(params).forEach(([k, v]) => {
      if (v !== undefined && v !== "") qs.set(k, String(v));
    });
    return apiFetch<{ data: User[]; meta: { page: number; pageSize: number; total: number } }>(
      `/api/admin/users?${qs.toString()}`,
    );
  },
  createUser: (body: {
    account: string;
    name: string;
    email?: string;
    isAdmin?: boolean;
  }) =>
    apiFetch<{ data: { user: User; temporaryPassword: string } }>("/api/admin/users", {
      method: "POST",
      json: body,
    }),
  updateUser: (
    userId: string,
    body: { name?: string; email?: string; isAdmin?: boolean },
  ) =>
    apiFetch<{ data: User }>(`/api/admin/users/${userId}`, {
      method: "PATCH",
      json: body,
    }),
  disableUser: (userId: string) =>
    apiFetch<{ data: User }>(`/api/admin/users/${userId}/disable`, { method: "POST" }),
  enableUser: (userId: string) =>
    apiFetch<{ data: User }>(`/api/admin/users/${userId}/enable`, { method: "POST" }),
  resetPassword: (userId: string) =>
    apiFetch<{ data: { temporaryPassword: string; account: string } }>(
      `/api/admin/users/${userId}/reset-password`,
      { method: "POST" },
    ),
  listClients: (params: Record<string, string | number | undefined>) => {
    const qs = new URLSearchParams();
    Object.entries(params).forEach(([k, v]) => {
      if (v !== undefined && v !== "") qs.set(k, String(v));
    });
    return apiFetch<{ data: OidcClient[]; meta: { page: number; pageSize: number; total: number } }>(
      `/api/admin/clients?${qs.toString()}`,
    );
  },
  getClient: (clientId: string) => apiFetch<{ data: OidcClient }>(`/api/admin/clients/${clientId}`),
  createClient: (body: Record<string, unknown>) =>
    apiFetch<{ data: { client: OidcClient; clientSecret: string | null } }>(
      "/api/admin/clients",
      { method: "POST", json: body },
    ),
  updateClient: (clientId: string, body: Record<string, unknown>) =>
    apiFetch<{ data: OidcClient }>(`/api/admin/clients/${clientId}`, {
      method: "PATCH",
      json: body,
    }),
  disableClient: (clientId: string) =>
    apiFetch<{ data: OidcClient }>(`/api/admin/clients/${clientId}/disable`, { method: "POST" }),
  enableClient: (clientId: string) =>
    apiFetch<{ data: OidcClient }>(`/api/admin/clients/${clientId}/enable`, { method: "POST" }),
  rotateSecret: (clientId: string) =>
    apiFetch<{ data: { clientId: string; clientSecret: string } }>(
      `/api/admin/clients/${clientId}/rotate-secret`,
      { method: "POST" },
    ),
  listAuditLogs: (params: Record<string, string | number | undefined>) => {
    const qs = new URLSearchParams();
    Object.entries(params).forEach(([k, v]) => {
      if (v !== undefined && v !== "") qs.set(k, String(v));
    });
    return apiFetch<{ data: AuditEvent[]; meta: { page: number; pageSize: number; total: number } }>(
      `/api/admin/audit-logs?${qs.toString()}`,
    );
  },
  getAuditLog: (eventId: string) =>
    apiFetch<{ data: AuditEvent }>(`/api/admin/audit-logs/${eventId}`),
  exportAuditCsvUrl: (params: Record<string, string | undefined>) => {
    const qs = new URLSearchParams();
    Object.entries(params).forEach(([k, v]) => {
      if (v !== undefined && v !== "") qs.set(k, v);
    });
    return `${API_BASE}/api/admin/audit-logs/export.csv?${qs.toString()}`;
  },
};

export function errorMessage(error: unknown): string {
  if (error instanceof ApiRequestError) return error.message;
  if (error instanceof Error) return error.message;
  return "操作失败，请稍后重试";
}
