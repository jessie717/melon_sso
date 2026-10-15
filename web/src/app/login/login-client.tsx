"use client";

import { useEffect, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { api, errorMessage, type AuthResponse } from "@/lib/api";

export default function LoginPage() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const returnTo = searchParams.get("returnTo") ?? "";

  const [account, setAccount] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});

  useEffect(() => {
    api
      .me()
      .then((res) => {
        if (res.data.mustChangePassword) {
          router.replace("/account/set-password");
        } else {
          router.replace(returnTo && returnTo.startsWith("/") ? returnTo : "/apps");
        }
      })
      .catch(() => {});
  }, [router, returnTo]);

  async function onSubmit(event: React.FormEvent) {
    event.preventDefault();
    if (loading) return;

    const trimmedAccount = account.trim();
    if (!trimmedAccount || !password) {
      setFieldErrors({
        ...(trimmedAccount ? {} : { account: "请输入账号" }),
        ...(password ? {} : { password: "请输入密码" }),
      });
      return;
    }

    setLoading(true);
    setError(null);
    setFieldErrors({});

    try {
      const res = await api.login(trimmedAccount, password);
      handleAuthSuccess(res);
    } catch (err) {
      const message = errorMessage(err);
      const fields =
        err && typeof err === "object" && "fieldErrors" in err
          ? ((err as { fieldErrors?: Record<string, string> }).fieldErrors ?? {})
          : {};
      setFieldErrors(fields);
      setError(message);
      setPassword("");
    } finally {
      setLoading(false);
    }
  }

  function handleAuthSuccess(res: AuthResponse) {
    if (res.data.mustChangePassword) {
      router.replace("/account/set-password");
      return;
    }
    const target = returnTo && returnTo.startsWith("/") ? returnTo : "/apps";
    router.replace(target);
  }

  return (
    <div className="flex min-h-svh items-center justify-center bg-muted/40 p-4">
      <div className="w-full max-w-md space-y-6">
        <div className="space-y-2 text-center">
          <h1 className="text-2xl font-semibold tracking-tight">企业统一身份认证</h1>
          <p className="text-sm text-muted-foreground">Melon SSO 统一登录门户</p>
        </div>

        <Card>
          <CardHeader>
            <CardTitle>登录</CardTitle>
            <CardDescription>请使用管理员分配的账号登录</CardDescription>
          </CardHeader>
          <CardContent>
            <form className="space-y-4" onSubmit={onSubmit}>
              <div className="space-y-2">
                <Label htmlFor="account">账号</Label>
                <Input
                  id="account"
                  autoComplete="username"
                  value={account}
                  onChange={(e) => setAccount(e.target.value)}
                  placeholder="请输入账号"
                  disabled={loading}
                />
                {fieldErrors.account ? (
                  <p className="text-sm text-destructive">{fieldErrors.account}</p>
                ) : null}
              </div>

              <div className="space-y-2">
                <Label htmlFor="password">密码</Label>
                <div className="flex gap-2">
                  <Input
                    id="password"
                    type={showPassword ? "text" : "password"}
                    autoComplete="current-password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="请输入密码"
                    disabled={loading}
                  />
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => setShowPassword((v) => !v)}
                    disabled={loading}
                  >
                    {showPassword ? "隐藏" : "显示"}
                  </Button>
                </div>
                {fieldErrors.password ? (
                  <p className="text-sm text-destructive">{fieldErrors.password}</p>
                ) : null}
              </div>

              {error ? (
                <div className="rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm text-destructive">
                  {error}
                </div>
              ) : null}

              <Button type="submit" className="w-full" disabled={loading}>
                {loading ? "登录中..." : "登录"}
              </Button>

              <p className="text-center text-xs text-muted-foreground">
                忘记密码请联系管理员重置。首期不支持自助注册与邮件找回。
              </p>
            </form>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
