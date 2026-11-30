"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { Menu, X } from "lucide-react";
import type { ReactNode } from "react";
import { useState } from "react";

import { useAuthSession } from "@/components/auth-gate";

const navigation = [
  { href: "/admin/users", label: "用户管理" },
  { href: "/admin/clients", label: "OIDC 应用" },
  { href: "/admin/audit-logs", label: "审计记录" },
];

export function AdminLayout({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const { user, logout, loggingOut } = useAuthSession();
  const [drawerOpen, setDrawerOpen] = useState(false);

  return (
    <div className="min-h-screen bg-slate-50 md:flex">
      <header className="sticky top-0 z-30 flex h-16 items-center justify-between border-b border-border bg-white px-4 md:hidden">
        <Link href="/apps" className="text-lg font-semibold" onClick={() => setDrawerOpen(false)}>
          云枢 <span className="text-primary">IDP</span>
        </Link>
        <button
          aria-expanded={drawerOpen}
          aria-label={drawerOpen ? "关闭导航菜单" : "打开导航菜单"}
          className="rounded-lg border border-border p-2"
          onClick={() => setDrawerOpen((open) => !open)}
          type="button"
        >
          {drawerOpen ? <X aria-hidden="true" size={20} /> : <Menu aria-hidden="true" size={20} />}
        </button>
      </header>

      {drawerOpen && (
        <button
          aria-label="关闭导航菜单"
          className="fixed inset-0 z-30 bg-slate-950/40 md:hidden"
          onClick={() => setDrawerOpen(false)}
          type="button"
        />
      )}

      <aside
        className={`fixed inset-y-0 left-0 z-40 flex w-72 flex-col border-r border-border bg-white px-5 py-6 transition-transform md:sticky md:top-0 md:z-10 md:h-screen md:w-64 md:translate-x-0 ${
          drawerOpen ? "translate-x-0" : "-translate-x-full"
        }`}
      >
        <Link href="/apps" className="hidden text-lg font-semibold md:block">
          云枢 <span className="text-primary">IDP</span>
        </Link>
        <p className="mt-1 text-xs text-muted">管理控制台</p>
        <div className="mt-6 rounded-xl bg-slate-50 px-3 py-3">
          <p className="truncate text-sm font-medium">{user.name}</p>
          <p className="mt-1 truncate text-xs text-muted">{user.account}</p>
          <p className="mt-2 text-xs text-primary">管理员</p>
        </div>
        <nav aria-label="管理后台" className="mt-6 flex flex-col gap-1">
          {navigation.map((item) => {
            const selected =
              pathname === item.href || pathname.startsWith(`${item.href}/`);
            return (
              <Link
                key={item.href}
                aria-current={selected ? "page" : undefined}
                href={item.href}
                className={`rounded-lg px-3 py-2.5 text-sm ${
                  selected
                    ? "bg-blue-50 font-medium text-primary"
                    : "text-slate-600 hover:bg-slate-100 hover:text-foreground"
                }`}
                onClick={() => setDrawerOpen(false)}
              >
                {item.label}
              </Link>
            );
          })}
        </nav>
        <div className="mt-auto space-y-2 border-t border-border pt-5">
          <Link
            className="block rounded-lg px-3 py-2 text-sm text-muted hover:bg-slate-100 hover:text-foreground"
            href="/apps"
            onClick={() => setDrawerOpen(false)}
          >
            返回应用门户
          </Link>
          <button
            className="w-full rounded-lg px-3 py-2 text-left text-sm text-red-700 hover:bg-red-50 disabled:opacity-50"
            disabled={loggingOut}
            onClick={() => void logout()}
            type="button"
          >
            {loggingOut ? "正在退出…" : "退出登录"}
          </button>
        </div>
      </aside>

      <main className="min-w-0 flex-1">{children}</main>
    </div>
  );
}
