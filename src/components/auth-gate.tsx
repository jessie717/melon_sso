"use client";

import { createContext, useContext } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ReactNode, useEffect, useState } from "react";

import {
  AuthUser,
  fetchCurrentUser,
  fetchCsrfToken,
} from "@/lib/auth-client";

type AuthSession = {
  user: AuthUser;
  logout: () => Promise<void>;
  loggingOut: boolean;
};

const AuthSessionContext = createContext<AuthSession | null>(null);

export function useAuthSession() {
  const session = useContext(AuthSessionContext);
  if (!session) throw new Error("useAuthSession must be used within AuthGate");
  return session;
}

export function AuthGate({
  children,
  adminOnly = false,
  passwordChangeOnly = false,
}: {
  children: ReactNode;
  adminOnly?: boolean;
  passwordChangeOnly?: boolean;
}) {
  const router = useRouter();
  const [user, setUser] = useState<AuthUser | null>(null);
  const [loading, setLoading] = useState(true);
  const [errorMessage, setErrorMessage] = useState("");
  const [loggingOut, setLoggingOut] = useState(false);
  const [accessDenied, setAccessDenied] = useState(false);

  useEffect(() => {
    let active = true;
    fetchCurrentUser()
      .then(async (response) => {
        if (!response.ok) {
          if (active) setUser(null);
          router.replace("/login");
          return;
        }

        const payload = (await response.json()) as {
          data?: {
            user?: AuthUser;
            mustChangePassword?: boolean;
          };
        };
        const currentUser = payload.data?.user;
        const mustChangePassword = payload.data?.mustChangePassword === true;
        if (!currentUser) {
          if (active) setUser(null);
          router.replace("/login");
          return;
        }
        if (mustChangePassword && !passwordChangeOnly) {
          if (active) setUser(null);
          router.replace("/account/set-password");
          return;
        }
        if (!mustChangePassword && passwordChangeOnly) {
          if (active) setUser(null);
          router.replace("/apps");
          return;
        }
        if (adminOnly && !currentUser.isAdmin) {
          if (active) {
            setAccessDenied(true);
            setLoading(false);
          }
          return;
        }
        if (active) {
          setUser(currentUser);
          setLoading(false);
        }
      })
      .catch(() => {
        if (active) {
          setErrorMessage("无法连接认证服务，请检查网络后重试。");
          setLoading(false);
        }
      });

    return () => {
      active = false;
    };
  }, [adminOnly, passwordChangeOnly, router]);

  async function logout() {
    if (loggingOut) return;
    setLoggingOut(true);
    try {
      const csrfToken = await fetchCsrfToken();
      const response = await fetch("/api/auth/logout", {
        method: "POST",
        credentials: "same-origin",
        headers: { "X-CSRF-Token": csrfToken },
      });
      if (!response.ok) {
        setUser(null);
        router.replace("/login?logout=failed");
        return;
      }
      setUser(null);
      router.replace("/login");
      router.refresh();
    } catch {
      setUser(null);
      router.replace("/login?logout=failed");
    } finally {
      setLoggingOut(false);
    }
  }

  if (loading) {
    return (
      <main
        aria-busy="true"
        className="flex min-h-screen items-center justify-center text-sm text-muted"
      >
        正在验证登录状态…
      </main>
    );
  }

  if (errorMessage && !user) {
    return (
      <main className="mx-auto flex min-h-screen max-w-lg flex-col justify-center px-6">
        <p className="text-sm text-red-700" role="alert">
          {errorMessage}
        </p>
        <button
          className="mt-4 w-fit text-sm font-medium text-primary underline"
          onClick={() => window.location.reload()}
          type="button"
        >
          重试
        </button>
      </main>
    );
  }

  if (accessDenied) {
    return (
      <main className="flex min-h-screen items-center justify-center px-6">
        <section className="max-w-md rounded-2xl border border-border bg-white p-8 text-center shadow-sm">
          <h1 className="text-xl font-semibold">无权访问管理后台</h1>
          <p className="mt-3 text-sm leading-6 text-muted">
            当前账号没有管理员权限。如需管理权限，请联系系统管理员。
          </p>
          <Link
            className="mt-6 inline-flex rounded-lg bg-primary px-4 py-2.5 text-sm font-medium text-white"
            href="/apps"
          >
            返回应用门户
          </Link>
        </section>
      </main>
    );
  }

  if (!user) {
    return null;
  }

  return (
    <AuthSessionContext.Provider value={{ user, logout, loggingOut }}>
      {children}
      {!adminOnly && !passwordChangeOnly && (
        <button
          className="fixed right-6 top-5 z-20 rounded-lg border border-border bg-white px-3 py-2 text-sm text-slate-600 shadow-sm hover:bg-slate-50 disabled:opacity-50"
          disabled={loggingOut}
          onClick={() => void logout()}
          type="button"
        >
          {loggingOut ? "正在退出…" : "退出登录"}
        </button>
      )}
      {errorMessage && (
        <div
          aria-live="polite"
          className="fixed bottom-4 right-4 rounded-lg border border-red-200 bg-white px-4 py-3 text-sm text-red-700 shadow-lg"
          role="alert"
        >
          {errorMessage}
        </div>
      )}
    </AuthSessionContext.Provider>
  );
}
