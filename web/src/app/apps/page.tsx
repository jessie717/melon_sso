"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { api, errorMessage, type AppItem, type User } from "@/lib/api";

export default function AppsPortalPage() {
  const router = useRouter();
  const [user, setUser] = useState<User | null>(null);
  const [apps, setApps] = useState<AppItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  async function load() {
    setLoading(true);
    setError(null);
    try {
      const me = await api.me();
      if (me.data.mustChangePassword) {
        router.replace("/account/set-password");
        return;
      }
      setUser(me.data.user);
      const list = await api.apps();
      setApps(list.data);
    } catch (err) {
      if (
        err &&
        typeof err === "object" &&
        "status" in err &&
        (err as { status: number }).status === 401
      ) {
        router.replace("/login");
        return;
      }
      setError(errorMessage(err));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function logout() {
    try {
      await api.logout();
    } catch {
      // ignore
    }
    router.replace("/login");
  }

  return (
    <div className="min-h-svh bg-muted/30">
      <header className="border-b bg-background">
        <div className="mx-auto flex max-w-6xl items-center justify-between px-4 py-4">
          <div>
            <div className="text-lg font-semibold">Melon SSO</div>
            <div className="text-xs text-muted-foreground">应用门户</div>
          </div>
          <div className="flex items-center gap-3">
            <div className="text-right">
              <div className="text-sm font-medium">{user?.name ?? "-"}</div>
              <div className="text-xs text-muted-foreground">{user?.account ?? ""}</div>
            </div>
            {user?.isAdmin ? (
              <Button variant="outline" onClick={() => router.push("/admin/users")}>
                管理后台
              </Button>
            ) : null}
            <Button variant="ghost" onClick={logout}>
              退出登录
            </Button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-6xl px-4 py-8">
        <div className="mb-6">
          <h1 className="text-2xl font-semibold tracking-tight">我的应用</h1>
          <p className="text-sm text-muted-foreground">
            点击「打开应用」进入业务平台。业务平台将通过 OIDC 完成登录。
          </p>
        </div>

        {loading ? (
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {Array.from({ length: 6 }).map((_, i) => (
              <Skeleton key={i} className="h-36 rounded-xl" />
            ))}
          </div>
        ) : error ? (
          <Card>
            <CardHeader>
              <CardTitle>加载失败</CardTitle>
              <CardDescription>{error}</CardDescription>
            </CardHeader>
            <CardContent>
              <Button onClick={load}>重试</Button>
            </CardContent>
          </Card>
        ) : apps.length === 0 ? (
          <Card>
            <CardHeader>
              <CardTitle>暂无可用应用</CardTitle>
              <CardDescription>
                当前没有已启用的应用。如有需要，请联系管理员配置 OIDC 应用。
              </CardDescription>
            </CardHeader>
          </Card>
        ) : (
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {apps.map((app) => (
              <Card key={app.id} className="flex flex-col">
                <CardHeader>
                  <CardTitle className="flex items-center gap-2">
                    {app.iconUrl ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src={app.iconUrl} alt="" className="h-8 w-8 rounded-md" />
                    ) : (
                      <div className="flex h-8 w-8 items-center justify-center rounded-md bg-primary/10 text-sm font-semibold text-primary">
                        {app.name.slice(0, 1)}
                      </div>
                    )}
                    <span>{app.name}</span>
                  </CardTitle>
                  <CardDescription>{app.description || "暂无描述"}</CardDescription>
                </CardHeader>
                <CardContent className="mt-auto">
                  <Button
                    className="w-full"
                    onClick={() => window.open(app.launchUrl, "_blank", "noopener,noreferrer")}
                  >
                    打开应用
                  </Button>
                </CardContent>
              </Card>
            ))}
          </div>
        )}
      </main>
    </div>
  );
}
