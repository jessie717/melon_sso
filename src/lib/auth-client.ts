export type AuthUser = {
  id: string;
  account: string;
  name: string;
  isAdmin: boolean;
};

type ApiError = {
  error?: {
    code?: string;
    message?: string;
    fieldErrors?: Record<string, string>;
  };
};

export async function fetchCsrfToken() {
  const response = await fetch("/api/auth/csrf", {
    cache: "no-store",
    credentials: "same-origin",
  });
  const payload = (await response.json()) as
    | { data?: { csrfToken?: string } }
    | ApiError;

  if (!response.ok || !("data" in payload) || !payload.data?.csrfToken) {
    throw new Error(
      ("error" in payload && payload.error?.message) ||
        "安全验证初始化失败，请刷新页面重试。",
    );
  }
  return payload.data.csrfToken;
}

export async function fetchCurrentUser() {
  return fetch("/api/auth/me", {
    cache: "no-store",
    credentials: "same-origin",
  });
}

export async function readApiError(response: Response) {
  const payload = (await response.json().catch(() => null)) as ApiError | null;
  return {
    code: payload?.error?.code,
    message: payload?.error?.message ?? "服务暂不可用，请稍后重试。",
    fieldErrors: payload?.error?.fieldErrors ?? {},
  };
}
