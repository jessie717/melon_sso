"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { api, type User } from "@/lib/api";

const navItems = [
  { href: "/admin/users", label: "用户管理" },
  { href: "/admin/clients", label: "OIDC 应用" },
  { href: "/admin/audit-logs", label: "审计记录" },
];

export default function AdminLayout({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const [user, setUser] = useState<User | null>(null);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    api
      .me()
      .then((res) => {
        if (res.data.mustChangePassword) {
          router.replace("/account/set-password");
          return;
        }
        if (!res.data.user.isAdmin) {
          router.replace("/apps");
          return;
        }
        setUser(res.data.user);
        setReady(true);
      })
      .catch(() => router.replace("/login"));
  }, [router]);

  async function logout() {
    try {
      await api.logout();
    } catch {
      // ignore
    }
    router.replace("/login");
  }

  if (!ready) {
    return (
      <div className="flex min-h-svh items-center justify-center text-sm text-muted-foreground">
        加载中...
      </div>
    );
  }

  return (
    <div className="flex min-h-svh bg-muted/30">
      <aside className="flex w-60 shrink-0 flex-col border-r bg-background">
        <div className="border-b px-4 py-4">
          <div className="text-lg font-semibold">Melon SSO</div>
          <div className="text-xs text-muted-foreground">管理后台</div>
          <div className="mt-2 text-sm">
            {user?.name}
            <div className="text-xs text-muted-foreground">{user?.account}</div>
          </div>
        </div>

        <nav className="flex-1 space-y-1 p-3">
          {navItems.map((item) => {
            const active = pathname.startsWith(item.href);
            return (
              <Link
                key={item.href}
                href={item.href}
                className={`block rounded-md px-3 py-2 text-sm transition-colors ${
                  active
                    ? "bg-primary text-primary-foreground"
                    : "text-muted-foreground hover:bg-muted hover:text-foreground"
                }`}
              >
                {item.label}
              </Link>
            );
          })}
        </nav>

        <div className="space-y-2 border-t p-3">
          <Button variant="outline" className="w-full" onClick={() => router.push("/apps")}>
            返回应用门户
          </Button>
          <Button variant="ghost" className="w-full" onClick={logout}>
            退出登录
          </Button>
        </div>
      </aside>

      <main className="flex-1 overflow-auto p-6">{children}</main>
    </div>
  );
}
